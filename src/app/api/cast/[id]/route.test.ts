// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createMember, readMemberFile, readRoster, updateMember } from "@/lib/castStore";
import { createProject, listProjects, projectDir } from "@/lib/projectStore";
import { PATCH, POST } from "./route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-cast-api-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const png = (text: string) => `data:image/png;base64,${Buffer.from(text).toString("base64")}`;
const patch = (id: string, body: unknown) =>
  PATCH(new Request(`http://x/api/cast/${id}`, { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });

describe("PATCH /api/cast/[id]", () => {
  it("PATCH with a bad image returns 400", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    for (const photo of ["not a data url", "data:text/html;base64,PGI+"]) {
      const res = await patch(member.id, { photo });
      expect(res.status, photo).toBe(400);
      expect((await res.json()).error).toBeTruthy();
    }
    expect((await readRoster(activeId))[0].photo).toBeNull();
  });

  it("PATCH an unknown member returns 404", async () => {
    await listProjects();
    expect((await patch("cast-missing", { name: "x" })).status).toBe(404);
  });

  it("saves each image in its own slot and returns URLs for the member's project", async () => {
    const { activeId } = await listProjects();
    const { id } = await createMember(activeId, "Ana");
    const res = await patch(id, {
      name: "Ana Singh", photo: png("face"), sheet: png("sheet"), closeup: png("close"), stageColor: "#c65d3b",
      shots: { front: { image: png("front"), cost: 0.034, model: "m" } },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ name: "Ana Singh", stageColor: "#c65d3b", shots: { front: { cost: 0.034, model: "m" } } });

    const [saved] = await readRoster(activeId);
    for (const [url, file, text] of [
      [body.photo, saved.photo, "face"],
      [body.sheet, saved.sheet, "sheet"],
      [body.closeup, saved.closeup, "close"],
      [body.shots.front.image, saved.shots.front.file, "front"],
    ]) {
      expect(url).toBe(`/api/cast/${id}/file/${file}?project=${activeId}`);
      expect((await readMemberFile(activeId, id, file)).toString()).toBe(text);
    }
  });

  it("keeps shots sent together with a new photo", async () => {
    const { activeId } = await listProjects();
    const { id } = await createMember(activeId, "Ana");
    await patch(id, { photo: png("old-face"), shots: { front: { image: png("old-front"), cost: 0.2 } } });
    const res = await patch(id, { photo: png("new-face"), shots: { front: { image: png("new-front"), cost: 0.01, model: "m" } } });
    expect(res.status).toBe(200);
    const [saved] = await readRoster(activeId);
    expect(saved.shots.front).toMatchObject({ cost: 0.01, model: "m" });
    expect((await readMemberFile(activeId, id, saved.shots.front.file)).toString()).toBe("new-front");
  });
});

describe("POST /api/cast/[id]", () => {
  it("a move that fails part way keeps the member and doesn't show a server path", async () => {
    const target = await createProject("Target");
    const { id } = await createMember("default", "Asha");
    const { photo } = await updateMember("default", id, { photoDataUrl: png("photo") });
    await rm(path.join(projectDir("default"), "cast", id, photo!));

    const res = await POST(
      new Request(`http://x/api/cast/${id}?project=default`, { method: "POST", body: JSON.stringify({ targetProjectId: target.id, mode: "move" }) }),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Transfer failed" });
    expect((await readRoster("default")).map((m) => m.id)).toEqual([id]);
    expect(await readRoster(target.id)).toEqual([]);
  });
});
