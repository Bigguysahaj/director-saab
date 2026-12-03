// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { saveScreenTest } from "@/lib/screenTestStore";
import { GET } from "./route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-screen-test-get-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const png = (text: string) => `data:image/png;base64,${Buffer.from(text).toString("base64")}`;

describe("GET /api/screen-test", () => {
  it("returns paid results newest first, with image URLs and a null cost left as null", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T00:00:00Z"));
    await saveScreenTest(png("one"), 0.034, {
      prompt: "make it night",
      model: "a/model",
      inputs: { kind: "edit", cast: [], image: true },
    });
    vi.setSystemTime(new Date("2026-03-02T00:00:00Z"));
    await saveScreenTest(png("two"), null, {
      prompt: "Ana and Ben",
      model: "b/model",
      inputs: { kind: "cast", cast: ["Ana", "Ben"], image: false },
    });
    vi.useRealTimers();

    const body = await (await GET()).json();

    expect(body.map((entry: { prompt: string }) => entry.prompt)).toEqual(["Ana and Ben", "make it night"]);
    expect(body[0].cost).toBeNull();
    expect(body[0].image).toMatch(/^\/api\/screen-test\/file\/st-.*\.png$/);
    expect(body[0].inputs).toEqual({ kind: "cast", cast: ["Ana", "Ben"], image: false });
    expect(body[1].cost).toBe(0.034);
    expect(body[0]).not.toHaveProperty("file");
  });
});
