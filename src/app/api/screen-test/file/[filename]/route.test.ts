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
  root = await mkdtemp(path.join(tmpdir(), "director-screen-file-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const dataUrl = (mime: string, text: string) => `data:${mime};base64,${Buffer.from(text).toString("base64")}`;
const meta = { prompt: "p", model: "m", inputs: { kind: "edit" as const, cast: [], image: true } };

function get(filename: string) {
  return GET(new Request("http://localhost/api/screen-test/file/x"), {
    params: Promise.resolve({ filename }),
  });
}

describe("GET /api/screen-test/file/[filename]", () => {
  it("serves a saved result with its image type and a private cache", async () => {
    const png = await saveScreenTest(dataUrl("image/png", "png-bytes"), 0.03, meta);
    const pngRes = await get(png.file);
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get("Content-Type")).toBe("image/png");
    expect(pngRes.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(Buffer.from(await pngRes.arrayBuffer()).toString()).toBe("png-bytes");

    const jpg = await saveScreenTest(dataUrl("image/jpeg", "jpg-bytes"), null, meta);
    const jpgRes = await get(jpg.file);
    expect(jpgRes.status).toBe(200);
    expect(jpgRes.headers.get("Content-Type")).toBe("image/jpeg");
    expect(Buffer.from(await jpgRes.arrayBuffer()).toString()).toBe("jpg-bytes");
  });

  it("404s when that file is not in screen-test storage", async () => {
    const res = await get("st-missing.png");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });
});
