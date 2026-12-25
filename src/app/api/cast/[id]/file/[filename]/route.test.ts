// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createMember, updateMember } from "@/lib/castStore";
import { createProject, projectDir } from "@/lib/projectStore";
import { GET } from "./route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-cast-file-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const get = (id: string, filename: string, project: string) =>
  GET(new Request(`http://localhost/api/cast/x/file/y?project=${project}`), { params: Promise.resolve({ id, filename }) });

describe("GET /api/cast/[id]/file/[filename]", () => {
  it("serves a member's photo from its own project only", async () => {
    const film = await createProject("Film");
    await createProject("Other");
    const { id } = await createMember(film.id, "Ana");
    const { photo } = await updateMember(film.id, id, { photoDataUrl: "data:image/png;base64,cGhvdG8=" });

    const res = await get(id, photo!, film.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toContain("private");
    expect(await res.text()).toBe("photo");

    expect((await get(id, photo!, "other")).status).toBe(404);
    expect((await get(id, photo!, "no-such-project")).status).toBe(404);
    expect((await get(id, "missing.png", film.id)).status).toBe(404);
  });

  it("does not serve a file outside the member's folder", async () => {
    const film = await createProject("Film");
    const { id } = await createMember(film.id, "Ana");
    await updateMember(film.id, id, { photoDataUrl: "data:image/png;base64,cGhvdG8=" });
    await writeFile(path.join(projectDir(film.id), "cast", "secret.txt"), "do-not-serve");
    await writeFile(path.join(projectDir(film.id), "secret.txt"), "do-not-serve");

    for (const [memberId, filename, status] of [
      [id, "../secret.txt", 400],
      [id, "a/b.png", 400],
      ["..", "secret.txt", 404],
      [".", "secret.txt", 404],
    ] as const) {
      const res = await get(memberId, filename, film.id);
      expect(res.status, `${memberId}/${filename}`).toBe(status);
      expect(await res.text()).not.toContain("do-not-serve");
    }
  });
});
