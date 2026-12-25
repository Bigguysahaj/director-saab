// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createProject } from "@/lib/projectStore";
import { saveScreenTest } from "@/lib/screenTestStore";
import { GET } from "./route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-screen-test-get-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

// route.test.ts replaces the store; this reads real saved results.
describe("GET /api/screen-test", () => {
  it("returns the named project's results newest first, with image URLs and an unknown cost left as null", async () => {
    const film = await createProject("Film");
    await createProject("Other");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-01T00:00:00Z"));
    await saveScreenTest(film.id, "data:image/png;base64,eA==", 0.034, {
      prompt: "make it night", model: "a/model", inputs: { kind: "edit", cast: [], image: true },
    });
    vi.setSystemTime(new Date("2026-03-02T00:00:00Z"));
    const inputs = { kind: "cast" as const, cast: ["Ana", "Ben"], image: false };
    const { file } = await saveScreenTest(film.id, "data:image/png;base64,eQ==", null, { prompt: "Ana and Ben", model: "b/model", inputs });
    const get = async (project: string) => (await GET(new Request(`http://x/api/screen-test?project=${project}`))).json();

    const body = await get(film.id);
    expect(body).toHaveLength(2);
    expect(body[0]).toMatchObject({ prompt: "Ana and Ben", cost: null, inputs, image: `/api/screen-test/file/${file}?project=film` });
    expect(body[1]).toMatchObject({ prompt: "make it night", cost: 0.034 });
    expect(await get("other")).toEqual([]);
  });
});
