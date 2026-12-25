// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createProject, projectDir } from "@/lib/projectStore";
import { saveScreenTest } from "@/lib/screenTestStore";
import { GET } from "./route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-screen-file-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const get = (filename: string, project: string) =>
  GET(new Request(`http://localhost/api/screen-test/file/x?project=${project}`), { params: Promise.resolve({ filename }) });

describe("GET /api/screen-test/file/[filename]", () => {
  it("serves a result from its own project only, and nothing outside its folder", async () => {
    const film = await createProject("Film");
    await createProject("Other");
    const { file } = await saveScreenTest(film.id, "data:image/jpeg;base64,cGl4ZWxz", 0.034, {
      prompt: "night", model: "m", inputs: { kind: "edit", cast: [], image: true },
    });

    const res = await get(file, film.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Cache-Control")).toContain("private");
    expect(await res.text()).toBe("pixels");

    expect((await get(file, "other")).status).toBe(404);
    expect((await get("missing.png", film.id)).status).toBe(404);

    await writeFile(path.join(projectDir(film.id), "secret.txt"), "do-not-serve");
    for (const filename of ["../secret.txt", "..", "nested/shot.png"]) {
      const blocked = await get(filename, film.id);
      expect(blocked.status, filename).toBe(400);
      expect(await blocked.text()).not.toContain("do-not-serve");
    }
  });
});
