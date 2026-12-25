// @vitest-environment node
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("aws4fetch", async () => ({ AwsClient: (await import("@/lib/testR2")).AwsClient }));
vi.mock("@/lib/openrouter", () => ({
  isConfigured: () => Boolean(process.env.OPENROUTER_API_KEY),
  createVideoJob: vi.fn(async () => ({ id: "job-1", polling_url: "x", status: "pending" })),
}));

import { createVideoJob } from "@/lib/openrouter";
import { readTake } from "@/lib/takeLog";
import { keysOf, mediaOnDisk, R2_PUBLIC, useR2 } from "@/lib/testR2";
import type { GenerateRequest } from "@/lib/types";
import { POST } from "./route";

let root: string;
const b64 = (s: string) => Buffer.from(s).toString("base64");

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-generate-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
  vi.stubEnv("OPENROUTER_API_KEY", "test");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const body: GenerateRequest = {
  model: "bytedance/seedance-2.0-mini",
  prompt: "Use @Video1.",
  input_references: [
    { type: "video_url", video_url: { url: `data:video/mp4;base64,${b64("mp4")}` } },
    { type: "image_url", image_url: { url: `data:image/png;base64,${b64("png")}` } },
    { type: "audio_url", audio_url: { url: `data:audio/mpeg;base64,${b64("mp3")}` } },
    { type: "image_url", image_url: { url: "https://cdn.example.com/a.png" } },
  ],
};
const post = (b: unknown) =>
  POST(new Request("http://localhost/api/generate", { method: "POST", body: JSON.stringify(b) }));

describe("POST /api/generate", () => {
  it("returns a clear error when PUBLIC_MEDIA_BASE_URL is unset and a data URL is present", async () => {
    vi.stubEnv("PUBLIC_MEDIA_BASE_URL", "");
    const res = await post(body);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await res.json()).error).toContain("PUBLIC_MEDIA_BASE_URL");
    expect(createVideoJob).not.toHaveBeenCalled();
  });

  it("does not start a paid job without a model and a non-blank prompt", async () => {
    for (const bad of [{ prompt: "a dog" }, { model: "", prompt: "a dog" }, { model: "m" }, { model: "m", prompt: "   " }]) {
      expect((await post(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(createVideoJob).not.toHaveBeenCalled();
  });

  it("says the key is missing instead of calling OpenRouter", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    const res = await post({ model: "m", prompt: "a dog" });
    expect(res.status).toBe(501);
    expect((await res.json()).error).toContain("OPENROUTER_API_KEY");
    expect(createVideoJob).not.toHaveBeenCalled();
  });

  it("returns the provider's reason and logs no take when the job is refused", async () => {
    vi.mocked(createVideoJob).mockRejectedValueOnce(new Error("OpenRouter create video job failed (402)"));
    const res = await post({ model: "m", prompt: "a dog" });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("402");
    await expect(readdir(path.join(root, "takes"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("logs a take from an unknown project without one, and keeps project and stage from OpenRouter", async () => {
    const res = await post({ model: "m", prompt: "a dog", project: "no-such-project", stage: { objects: [] } });
    expect(res.status).toBe(202);
    expect(vi.mocked(createVideoJob).mock.calls[0][0]).toEqual({ model: "m", prompt: "a dog" });
    const take = JSON.parse(await readFile(path.join(root, "takes", "job-1", "take.json"), "utf-8"));
    expect(take).toMatchObject({ project: null, prompt: "a dog", stage: "stage.json" });
  });

  it("still returns the paid job when it can't be logged", async () => {
    // A file where the takes folder should be makes every log write fail.
    await writeFile(path.join(root, "takes"), "");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post({ model: "m", prompt: "a dog" });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ id: "job-1", status: "pending" });
    expect(error).toHaveBeenCalledWith(expect.stringContaining("job-1"), expect.any(Error));
  });

  it("refuses an unknown frame or reference type before anything is uploaded or sent", async () => {
    vi.stubEnv("PUBLIC_MEDIA_BASE_URL", "https://director.example.ngrok.app");
    const url = `data:image/png;base64,${b64("x")}`;
    for (const [bad, field] of [
      [{ frame_images: [{ type: "image_url", frame_type: "middle_frame", image_url: { url } }] }, "frame_type"],
      [{ input_references: [{ type: "model_url", image_url: { url } }] }, "input_references"],
      [{ input_references: [{ type: "video_url" }] }, "video_url"],
    ] as const) {
      const res = await post({ model: "m", prompt: "a dog", ...bad });
      expect(res.status, field).toBe(400);
      expect((await res.json()).error).toContain(field);
    }
    expect(createVideoJob).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual([]);
  });

  it("sends and logs every valid frame and reference type", async () => {
    vi.stubEnv("PUBLIC_MEDIA_BASE_URL", "https://director.example.ngrok.app");
    const frame = (frame_type: "first_frame" | "last_frame") =>
      ({ type: "image_url", frame_type, image_url: { url: `data:image/png;base64,${b64(frame_type)}` } }) as const;
    const references = body.input_references!.slice(0, 3);
    const res = await post({ ...body, input_references: references, frame_images: [frame("first_frame"), frame("last_frame")] });
    expect(res.status).toBe(202);
    const sent = vi.mocked(createVideoJob).mock.calls[0][0];
    expect(sent.input_references!.map((r) => r.type)).toEqual(["video_url", "image_url", "audio_url"]);
    expect(sent.frame_images!.map((f) => f.frame_type)).toEqual(["first_frame", "last_frame"]);
    const take = await readTake("job-1");
    expect(take.references).toHaveLength(3);
    expect(take.frameImages).toHaveLength(2);
  });

  it("sends only https references to OpenRouter", async () => {
    vi.stubEnv("PUBLIC_MEDIA_BASE_URL", "https://director.example.ngrok.app");
    const res = await post(body);
    expect(res.status).toBe(202);
    const sent = vi.mocked(createVideoJob).mock.calls[0][0];
    const urls = sent.input_references!.map((r) =>
      r.type === "video_url" ? r.video_url.url : r.type === "audio_url" ? r.audio_url.url : r.image_url.url
    );
    expect(urls).toHaveLength(4);
    for (const url of urls) expect(url.startsWith("https://")).toBe(true);
  });
});

describe("POST /api/generate with R2 set", () => {
  it("stores each data reference once", async () => {
    useR2();
    const res = await post({ ...body, input_references: body.input_references!.slice(0, 2) });
    expect(res.status).toBe(202);
    const puts = keysOf("PUT");
    expect(puts).toHaveLength(2);
    expect((await readTake("job-1")).references.map((r) => r.file).sort()).toEqual(puts.map((key) => `${R2_PUBLIC}/${key}`).sort());
    expect(await mediaOnDisk(root)).toEqual([]);
  });
});
