// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/openrouter", () => ({ fetchVideoContent: vi.fn() }));

import { fetchVideoContent } from "@/lib/openrouter";
import { logSubmittedTake, recordTakeResult } from "@/lib/takeLog";
import { GET } from "./route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-content-api-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
  vi.mocked(fetchVideoContent).mockImplementation(async () => new Response("upstream"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const get = (id: string, index: string) =>
  GET(new Request(`http://x/api/generate/${id}/content?index=${index}`), { params: Promise.resolve({ id }) });

describe("GET /api/generate/[id]/content", () => {
  it("serves the saved video without calling OpenRouter", async () => {
    await logSubmittedTake({ id: "job-1", request: { model: "m", prompt: "p" }, project: "default" });
    await recordTakeResult("job-1", { status: "completed" }, async () => new Response("saved"));
    const res = await get("job-1", "0");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(await res.text()).toBe("saved");
    expect(fetchVideoContent).not.toHaveBeenCalled();
  });

  it("falls back to OpenRouter when no video is saved", async () => {
    const res = await get("job-2", "0");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("upstream");
    expect(fetchVideoContent).toHaveBeenCalledWith("job-2", 0);
  });

  it("fetches a later clip from OpenRouter instead of serving the saved first one", async () => {
    await logSubmittedTake({ id: "job-1", request: { model: "m", prompt: "p" }, project: "default" });
    await recordTakeResult("job-1", { status: "completed" }, async () => new Response("saved"));
    vi.mocked(fetchVideoContent).mockResolvedValue(new Response("clip 3", { headers: { "content-type": "video/webm" } }));
    const res = await get("job-1", "2");
    expect(fetchVideoContent).toHaveBeenCalledWith("job-1", 2);
    expect(res.headers.get("content-type")).toBe("video/webm");
    expect(await res.text()).toBe("clip 3");
  });

  it("returns 502 with the reason when OpenRouter no longer has the video", async () => {
    vi.mocked(fetchVideoContent).mockRejectedValue(new Error("OpenRouter content fetch failed (404)"));
    const res = await get("job-2", "0");
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("404");
  });

  it("rejects a bad index", async () => {
    for (const index of ["abc", "-1"]) expect((await get("job-1", index)).status, index).toBe(400);
    expect(fetchVideoContent).not.toHaveBeenCalled();
  });
});
