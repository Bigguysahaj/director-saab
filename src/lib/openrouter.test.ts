// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { createVideoJob, fetchVideoContent, generateImage, pollVideoJob } from "./openrouter";

const KEY = "sk-test-key";
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv("OPENROUTER_API_KEY", KEY);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(async () => Response.json({ id: "job-1", status: "pending" }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("openrouter", () => {
  it("posts a video job and an image request once each, to their own endpoints", async () => {
    const video = { model: "m", prompt: "a dog", duration: 4, resolution: "480p" };
    const image = { model: "image/m", prompt: "a portrait" };
    await createVideoJob(video);
    await generateImage(image);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://openrouter.ai/api/v1/videos",
      "https://openrouter.ai/api/v1/images",
    ]);
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([video, image]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({ method: "POST", headers: { Authorization: `Bearer ${KEY}` } });
    }
  });

  it("encodes a job id so it can't change which OpenRouter endpoint is called", async () => {
    await pollVideoJob("../a?b#c");
    await fetchVideoContent("../a?b#c", 2);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://openrouter.ai/api/v1/videos/..%2Fa%3Fb%23c",
      "https://openrouter.ai/api/v1/videos/..%2Fa%3Fb%23c/content?index=2",
    ]);
  });

  it("says what failed and why", async () => {
    fetchMock.mockImplementation(async () => new Response("payment required", { status: 402 }));
    await expect(createVideoJob({ model: "m", prompt: "a dog" })).rejects.toThrow(
      "OpenRouter create video job failed (402): payment required"
    );
    // Without this, an error page would be served as the take's video.
    await expect(fetchVideoContent("job-1", 0)).rejects.toThrow("OpenRouter content fetch failed (402)");
  });
});
