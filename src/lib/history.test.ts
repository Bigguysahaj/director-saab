import { beforeEach, describe, expect, it } from "vitest";
import { loadTakes, removeTake, saveTakes, upsertTake } from "./history";
import type { Take } from "./types";

const take = (id: string): Take => ({ id, prompt: id, model: "m", modelLabel: "Model", createdAt: 1, status: "pending" });
const ids = (projectId: string) => loadTakes(projectId).map((t) => t.id);

beforeEach(() => localStorage.clear());

describe("saved Dailies", () => {
  it("keeps each project's takes apart, and still finds Default's from before projects", () => {
    localStorage.setItem("director.dailies.v1", JSON.stringify([take("old")]));
    saveTakes("gini", [take("b")]);
    expect(ids("default")).toEqual(["old"]);
    expect(ids("gini")).toEqual(["b"]);
    expect(ids("other")).toEqual([]);
  });

  it("opens empty when the saved list cannot be read", () => {
    localStorage.setItem("director.dailies.v1", "{");
    expect(loadTakes("default")).toEqual([]);
  });

  it("past 60 takes, drops the oldest", () => {
    const newestFirst = Array.from({ length: 61 }, (_, i) => take(`t${i}`));
    saveTakes("default", newestFirst);
    expect(ids("default")).toEqual(newestFirst.slice(0, 60).map((t) => t.id));
  });

  it("updates a take in its place, adds a new one first, and removes only the one asked for", () => {
    const updated = upsertTake([take("a"), take("b")], { ...take("b"), status: "completed" });
    expect(updated.map((t) => [t.id, t.status])).toEqual([["a", "pending"], ["b", "completed"]]);
    const added = upsertTake(updated, take("c"));
    expect(added.map((t) => t.id)).toEqual(["c", "a", "b"]);
    expect(removeTake(added, "a").map((t) => t.id)).toEqual(["c", "b"]);
  });
});
