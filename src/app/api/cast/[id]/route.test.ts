// @vitest-environment node
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createMember, readMemberFile, readRoster } from "@/lib/castStore";
import { listProjects, projectDir } from "@/lib/projectStore";
import { DELETE, PATCH } from "./route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-cast-route-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const png = (text: string) => `data:image/png;base64,${Buffer.from(text).toString("base64")}`;

function call(method: "PATCH" | "DELETE", projectId: string, id: string, body?: unknown) {
  const handler = method === "PATCH" ? PATCH : DELETE;
  return handler(
    new Request(`http://x/api/cast/${id}?project=${projectId}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("PATCH /api/cast/[id]", () => {
  it("stores a sheet, shots and color under the member's project and returns their URLs", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    const model = "google/gemini-3.1-flash-lite-image";

    const res = await call("PATCH", activeId, member.id, {
      name: "Ana Singh",
      photo: png("face"),
      sheet: png("sheet"),
      closeup: png("close"),
      shots: { "angle-front": { image: png("front"), cost: 0.034, model } },
      stageColor: "#c65d3b",
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      name: "Ana Singh",
      stageColor: "#c65d3b",
      shots: { "angle-front": { cost: 0.034, model } },
    });
    for (const url of [body.photo, body.sheet, body.closeup, body.shots["angle-front"].image]) {
      expect(url).toContain(`/api/cast/${member.id}/file/`);
      expect(url).toContain(`?project=${activeId}`);
    }
    const saved = (await readRoster(activeId))[0];
    expect((await readMemberFile(activeId, member.id, saved.photo!)).toString()).toBe("face");
    expect((await readMemberFile(activeId, member.id, saved.sheet!)).toString()).toBe("sheet");
    expect((await readMemberFile(activeId, member.id, saved.shots["angle-front"].file)).toString()).toBe("front");
  });

  it("keeps shots sent with a new photo, instead of the clear that photo replacement does first", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    await call("PATCH", activeId, member.id, {
      photo: png("old-face"),
      shots: { "angle-front": { image: png("old-front"), cost: 0.2 } },
    });

    const res = await call("PATCH", activeId, member.id, {
      photo: png("new-face"),
      shots: { "angle-front": { image: png("new-front"), cost: 0.01, model: "m" } },
    });

    expect(res.status).toBe(200);
    const saved = (await readRoster(activeId))[0];
    expect((await readMemberFile(activeId, member.id, saved.photo!)).toString()).toBe("new-face");
    expect(saved.shots["angle-front"]).toMatchObject({ cost: 0.01, model: "m" });
    expect((await readMemberFile(activeId, member.id, saved.shots["angle-front"].file)).toString()).toBe("new-front");
  });

  it("rejects a bad photo and an unknown member without rewriting the roster", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    await call("PATCH", activeId, member.id, { photo: png("face") });
    const before = await readRoster(activeId);

    const bad = await call("PATCH", activeId, member.id, { photo: "https://example.com/a.png" });
    expect(bad.status).toBe(404);
    expect((await readMemberFile(activeId, member.id, before[0].photo!)).toString()).toBe("face");

    const missing = await call("PATCH", activeId, "cast-missing", { name: "Nope" });
    expect(missing.status).toBe(404);
    expect(await readRoster(activeId)).toEqual(before);
  });
});

describe("DELETE /api/cast/[id]", () => {
  it("removes one member's files and leaves the sibling on the roster", async () => {
    const { activeId } = await listProjects();
    const ana = await createMember(activeId, "Ana");
    const ben = await createMember(activeId, "Ben");
    await call("PATCH", activeId, ana.id, { photo: png("ana") });
    await call("PATCH", activeId, ben.id, { photo: png("ben") });

    const res = await call("DELETE", activeId, ana.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect((await readRoster(activeId)).map((m) => m.name)).toEqual(["Ben"]);
    await expect(stat(path.join(projectDir(activeId), "cast", ana.id))).rejects.toThrow();
    expect((await readMemberFile(activeId, ben.id, (await readRoster(activeId))[0].photo!)).toString()).toBe("ben");
  });
});
