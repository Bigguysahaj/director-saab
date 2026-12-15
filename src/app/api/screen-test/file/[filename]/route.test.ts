// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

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

const get = (filename: string) =>
  GET(new Request("http://localhost/api/screen-test/file/" + encodeURIComponent(filename)), {
    params: Promise.resolve({ filename }),
  });

describe("GET /api/screen-test/file/[filename]", () => {
  it("serves a saved png and refuses a filename that can leave the folder", async () => {
    const saved = await saveScreenTest(
      `data:image/png;base64,${Buffer.from("pixels").toString("base64")}`,
      0.034,
      { prompt: "night", model: "m", inputs: { kind: "edit", cast: [], image: true } },
    );
    const res = await get(saved.file);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("pixels");

    await writeFile(path.join(root, "secret.txt"), "secret-bytes");
    for (const name of ["../secret.txt", "..", "nested/shot.png", "a..b.png"]) {
      const blocked = await get(name);
      expect(blocked.status, name).toBe(400);
      expect(await blocked.text()).not.toContain("secret-bytes");
    }
    expect((await get("missing.png")).status).toBe(404);
  });
});
