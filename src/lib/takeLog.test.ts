// @vitest-environment node
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const store = vi.hoisted(() => ({ delete: vi.fn(), deleteAll: vi.fn() }));
vi.mock("./mediaStore", async (original) => ({ ...(await original<typeof import("./mediaStore")>()), mediaStore: () => store }));
// Every path the store reads, so a test can check what it didn't read.
const reads = vi.hoisted(() => [] as string[]);
// Runs before each "does the video exist?" check, so a test can hold one there.
const videoCheck = vi.hoisted(() => ({ before: async () => {} }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  const readFile = (...args: Parameters<typeof fs.readFile>) => {
    reads.push(String(args[0]));
    return fs.readFile(...args);
  };
  const stat = async (file: string) => {
    if (file.endsWith(".mp4")) await videoCheck.before();
    return fs.stat(file);
  };
  return { ...fs, readFile, stat };
});

import { logSubmittedTake, readTake, recordTakeResult, setKept } from "./takeLog";
import type { GenerateRequest } from "./types";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-takes-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const b64 = (s: string) => Buffer.from(s).toString("base64");
const takeDir = (id: string) => path.join(root, "takes", id);

const request: GenerateRequest = {
  model: "bytedance/seedance-2.0-mini",
  prompt: "Use @Video1 for camera motion and blocking.",
  duration: 5,
  resolution: "480p",
  aspect_ratio: "9:16",
  generate_audio: true,
  input_references: [
    { type: "video_url", video_url: { url: `data:video/mp4;base64,${b64("mp4-bytes")}` } },
    { type: "image_url", image_url: { url: `data:image/png;base64,${b64("png-bytes")}` } },
    { type: "audio_url", audio_url: { url: `data:audio/mpeg;base64,${b64("mp3-bytes")}` } },
  ],
};

const stage = { schema: "director-stage-scene/v1", objects: [{ id: 1, kind: "box", position: [0, 0, 0], rotation: [0, 0, 0] }] };

describe("takeLog", () => {
  it("leaves published reference files alone after completed and failed takes", async () => {
    const url = "https://media.example.com/proj/00000000-0000-4000-8000-000000000001.mp4";
    const published: GenerateRequest = {
      model: "m", prompt: "p",
      input_references: [{ type: "video_url", video_url: { url } }],
    };
    for (const status of ["completed", "failed"] as const) {
      const id = `manual-cleanup-${status}`;
      await logSubmittedTake({ id, request: published, project: "proj" });
      await recordTakeResult(id, { status }, async () => new Response("video-out"));
      expect(await readTake(id)).toMatchObject({ status, references: [{ type: "video_url", file: url }] });
      expect(store.delete).not.toHaveBeenCalled();
      expect(store.deleteAll).not.toHaveBeenCalled();
    }
  });

  it("records which project the take was sent from", async () => {
    await logSubmittedTake({ id: "job-p", request, project: "gini-first-vid" });
    expect((await readTake("job-p")).project).toBe("gini-first-vid");
  });

  it("logs a submitted take with settings, pending status and media as files", async () => {
    await logSubmittedTake({ id: "job-1", request });

    const take = await readTake("job-1");
    expect(take).toMatchObject({
      id: "job-1",
      model: request.model,
      prompt: request.prompt,
      settings: { duration: 5, resolution: "480p", aspect_ratio: "9:16", generate_audio: true },
      status: "pending",
      kept: null,
      output: null,
    });
    expect(typeof take.createdAt).toBe("number");

    const files = await readdir(takeDir("job-1"));
    const refFiles = take.references.map((r: { file: string }) => r.file);
    expect(take.references.map((r: { type: string }) => r.type)).toEqual(["video_url", "image_url", "audio_url"]);
    for (const f of refFiles) expect(files).toContain(f);
    expect((await readFile(path.join(takeDir("job-1"), refFiles[0]))).toString()).toBe("mp4-bytes");

    const raw = await readFile(path.join(takeDir("job-1"), "take.json"), "utf-8");
    expect(raw).not.toContain("base64");
  });

  it("saves the stage spec when given, and null when not", async () => {
    await logSubmittedTake({ id: "job-stage", request, stage });
    expect((await readTake("job-stage")).stage).toBe("stage.json");
    expect(JSON.parse(await readFile(path.join(takeDir("job-stage"), "stage.json"), "utf-8"))).toEqual(stage);

    await logSubmittedTake({ id: "job-plain", request: { model: "m", prompt: "a dog" } });
    expect((await readTake("job-plain")).stage).toBeNull();
  });

  it("records completion with cost and saves the output only once", async () => {
    await logSubmittedTake({ id: "job-done", request });
    const fetchOutput = vi.fn(async () => new Response("video-out"));

    await recordTakeResult("job-done", { status: "completed", cost: 0.21 }, fetchOutput);
    await recordTakeResult("job-done", { status: "completed", cost: 0.21 }, fetchOutput);

    expect(fetchOutput).toHaveBeenCalledTimes(1);
    const take = await readTake("job-done");
    expect(take).toMatchObject({ status: "completed", cost: 0.21 });
    expect((await readFile(path.join(takeDir("job-done"), take.output!))).toString()).toBe("video-out");
  });

  it("keeps a recorded cost when a later result omits one", async () => {
    await logSubmittedTake({ id: "job-cost", request });
    const fetchOutput = vi.fn(async () => new Response("video-out"));
    await recordTakeResult("job-cost", { status: "completed", cost: 0.21 }, fetchOutput);
    await recordTakeResult("job-cost", { status: "completed" }, fetchOutput);
    expect(fetchOutput).toHaveBeenCalledTimes(1);
    expect(await readTake("job-cost")).toMatchObject({ status: "completed", cost: 0.21, output: expect.stringMatching(/\.mp4$/) });
  });

  it("downloads once when two completed polls arrive together", async () => {
    await logSubmittedTake({ id: "job-race", request });
    // Slow download, so both polls are past the "file exists?" check before it lands.
    const fetchOutput = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 50));
      return new Response("video-out");
    });

    await Promise.all([
      recordTakeResult("job-race", { status: "completed" }, fetchOutput),
      recordTakeResult("job-race", { status: "completed" }, fetchOutput),
    ]);

    expect(fetchOutput).toHaveBeenCalledTimes(1);
    const output = (await readTake("job-race")).output!;
    expect((await readFile(path.join(takeDir("job-race"), output))).toString()).toBe("video-out");
    // Written via a temp file; nothing half-written is left behind.
    expect((await readdir(takeDir("job-race"))).filter((f) => f.includes("tmp"))).toEqual([]);
  });

  it("a second completed poll doesn't erase the saved video name", async () => {
    await logSubmittedTake({ id: "job-late", request });
    const fetchOutput = async () => new Response("video-out");
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const late = await new Promise<{ done: Promise<void> }>((atCheck) => {
      videoCheck.before = () => {
        videoCheck.before = async () => {};
        atCheck({ done });
        return held;
      };
      const done = recordTakeResult("job-late", { status: "completed" }, fetchOutput);
    });

    // The late poll has read the take, and now waits while another one finishes.
    await recordTakeResult("job-late", { status: "completed" }, fetchOutput);
    const { output } = await readTake("job-late");
    expect(output).toMatch(/\.mp4$/);
    release();
    await late.done;
    expect((await readTake("job-late")).output).toBe(output);
  });

  it("leaves no output after a failed download, and the next poll retries", async () => {
    await logSubmittedTake({ id: "job-retry", request });
    const broken = vi.fn(async () => {
      throw new Error("network");
    });

    const before = await readdir(takeDir("job-retry"));
    await expect(recordTakeResult("job-retry", { status: "completed" }, broken)).rejects.toThrow("network");
    expect(await readdir(takeDir("job-retry"))).toEqual(before);

    await recordTakeResult("job-retry", { status: "completed" }, async () => new Response("video-out"));
    expect((await readTake("job-retry")).output).toMatch(/\.mp4$/);
  });

  it("records a zero cost over an earlier one", async () => {
    await logSubmittedTake({ id: "job-free", request });
    await recordTakeResult("job-free", { status: "in_progress", cost: 1.5 }, vi.fn());
    await recordTakeResult("job-free", { status: "completed", cost: 0 }, async () => new Response("video-out"));
    expect((await readTake("job-free")).cost).toBe(0);
  });

  it("clears the error when a take that looked failed completes", async () => {
    await logSubmittedTake({ id: "job-recover", request });
    await recordTakeResult("job-recover", { status: "failed", error: "timed out" }, vi.fn());
    await recordTakeResult("job-recover", { status: "completed" }, async () => new Response("video-out"));
    expect(await readTake("job-recover")).toMatchObject({ status: "completed", error: null, output: expect.stringMatching(/\.mp4$/) });
  });

  it("records a failed take with its error and no output", async () => {
    await logSubmittedTake({ id: "job-fail", request });
    const fetchOutput = vi.fn();

    await recordTakeResult("job-fail", { status: "failed", error: "content policy" }, fetchOutput);

    expect(fetchOutput).not.toHaveBeenCalled();
    expect(await readTake("job-fail")).toMatchObject({ status: "failed", error: "content policy", output: null });
    expect(await readdir(takeDir("job-fail"))).not.toContain("output.mp4");
  });

  it("persists kept / discarded and throws for an unknown take", async () => {
    await logSubmittedTake({ id: "job-keep", request });
    await setKept("job-keep", true);
    expect((await readTake("job-keep")).kept).toBe(true);
    await setKept("job-keep", false);
    expect((await readTake("job-keep")).kept).toBe(false);

    await expect(setKept("nope", true)).rejects.toThrow();
  });

  it("a keep mark and a result saved at the same instant both survive", async () => {
    await logSubmittedTake({ id: "job-both", request });
    await Promise.all([
      setKept("job-both", true),
      recordTakeResult("job-both", { status: "failed", error: "x" }, vi.fn()),
    ]);
    expect(await readTake("job-both")).toMatchObject({ kept: true, status: "failed", error: "x" });
  });

  it("rejects ids that could escape the takes folder", async () => {
    await expect(logSubmittedTake({ id: "../evil", request })).rejects.toThrow();
    await expect(logSubmittedTake({ id: "job/1", request })).rejects.toThrow(/invalid take id/i);
    await expect(readTake("..")).rejects.toThrow(/invalid take id/i);
    expect(await readdir(root)).toEqual([]);
  });

  it("saves first and last frames, and keeps an https frame URL as-is", async () => {
    const httpsFrame = "https://media.example.com/last.png";
    await logSubmittedTake({
      id: "job-frames",
      request: {
        model: "m",
        prompt: "p",
        frame_images: [
          { type: "image_url", frame_type: "first_frame", image_url: { url: `data:image/png;base64,${b64("first")}` } },
          { type: "image_url", frame_type: "last_frame", image_url: { url: httpsFrame } },
        ],
      },
    });

    const take = await readTake("job-frames");
    expect(take.frameImages).toEqual([
      { type: "image_url", frame_type: "first_frame", file: "first_frame.png" },
      { type: "image_url", frame_type: "last_frame", file: httpsFrame },
    ]);
    expect((await readFile(path.join(takeDir("job-frames"), "first_frame.png"))).toString()).toBe("first");
    expect(await readdir(takeDir("job-frames"))).not.toContain("last_frame.png");
    expect(await readFile(path.join(takeDir("job-frames"), "take.json"), "utf-8")).not.toContain("base64");
  });

  it("refuses a frame type that would write outside the take folder", async () => {
    const outside = path.join(root, "outside.png");
    await expect(logSubmittedTake({
      id: "job-escape",
      request: {
        model: "m",
        prompt: "p",
        frame_images: [{ type: "image_url", frame_type: "../../outside" as "first_frame", image_url: { url: `data:image/png;base64,${b64("x")}` } }],
      },
    })).rejects.toThrow(/frame type/i);
    await expect(readFile(outside)).rejects.toThrow();
    expect(await readdir(root)).not.toContain("outside.png");
  });

  it("refuses an unknown reference type", async () => {
    await expect(logSubmittedTake({
      id: "job-bad-ref",
      request: {
        model: "m",
        prompt: "p",
        input_references: [{ type: "model_url", image_url: { url: `data:image/png;base64,${b64("x")}` } } as never],
      },
    })).rejects.toThrow(/invalid reference type/i);
    expect(await readdir(takeDir("job-bad-ref"))).toEqual([]);
  });

  it("numbers the next take when a sibling take.json cannot be read", async () => {
    await mkdir(path.join(root, "takes", "broken"), { recursive: true });
    await writeFile(path.join(root, "takes", "broken", "take.json"), "{");
    await logSubmittedTake({ id: "job-next", request: { model: "m", prompt: "p" }, project: "gini" });
    expect((await readTake("job-next")).takeNumber).toBe(1);
  });

  describe("video names", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("numbers takes per project", async () => {
      await logSubmittedTake({ id: "g1", request, project: "gini-first-vid" });
      await logSubmittedTake({ id: "d1", request, project: "default" });
      await logSubmittedTake({ id: "g2", request, project: "gini-first-vid" });

      expect((await readTake("g1")).takeNumber).toBe(1);
      expect((await readTake("g2")).takeNumber).toBe(2);
      expect((await readTake("d1")).takeNumber).toBe(1);
    });

    it("numbering a take doesn't read other takes", async () => {
      for (const n of [1, 2, 3]) {
        await logSubmittedTake({ id: `a${n}`, request, project: "a" });
        await logSubmittedTake({ id: `b${n}`, request, project: "b" });
      }
      reads.length = 0;
      await logSubmittedTake({ id: "a4", request, project: "a" });
      expect(reads.filter((p) => p.endsWith("take.json"))).toEqual([]);
      expect((await readTake("a4")).takeNumber).toBe(4);
    });

    it("two submits at once get different numbers", async () => {
      await Promise.all(["x", "y"].map((id) => logSubmittedTake({ id, request, project: "a" })));
      const numbers = [(await readTake("x")).takeNumber, (await readTake("y")).takeNumber];
      expect(numbers.sort()).toEqual([1, 2]);
    });

    it("numbering continues from takes logged before the counter existed", async () => {
      for (const n of [1, 2]) {
        await mkdir(takeDir(`old${n}`), { recursive: true });
        await writeFile(path.join(takeDir(`old${n}`), "take.json"), JSON.stringify({ id: `old${n}`, project: "a", takeNumber: n }));
      }
      await logSubmittedTake({ id: "new", request, project: "a" });
      expect((await readTake("new")).takeNumber).toBe(3);
    });

    it("names the video <project>_take-<NN>_<YYYYMMDD-HHMM>.mp4", async () => {
      // Only Date is faked; local time, so the name matches the user's clock.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 9, 9, 14, 32));
      await logSubmittedTake({ id: "g1", request, project: "gini-first-vid" });
      await logSubmittedTake({ id: "g2", request, project: "gini-first-vid" });

      await recordTakeResult("g2", { status: "completed" }, async () => new Response("video-out"));

      const name = "gini-first-vid_take-02_20261009-1432.mp4";
      expect((await readTake("g2")).output).toBe(name);
      expect((await readFile(path.join(takeDir("g2"), name))).toString()).toBe("video-out");
    });

    it("names a take with no project untitled and numbers it apart from named projects", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 9, 9, 14, 32));
      await logSubmittedTake({ id: "bare", request: { model: "m", prompt: "p" } });
      await logSubmittedTake({ id: "named", request: { model: "m", prompt: "p" }, project: "gini" });
      await logSubmittedTake({ id: "bare-2", request: { model: "m", prompt: "p" } });

      expect((await readTake("bare")).takeNumber).toBe(1);
      expect((await readTake("bare-2")).takeNumber).toBe(2);
      expect((await readTake("named")).takeNumber).toBe(1);
      await recordTakeResult("bare", { status: "completed" }, async () => new Response("video-out"));
      expect((await readTake("bare")).output).toBe("untitled_take-01_20261009-1432.mp4");
    });

    it("keeps takes saved before naming working as output.mp4", async () => {
      await logSubmittedTake({ id: "old", request });
      // A record from before take numbers existed, its video already saved.
      const record = JSON.parse(await readFile(path.join(takeDir("old"), "take.json"), "utf-8"));
      delete record.takeNumber;
      await writeFile(path.join(takeDir("old"), "take.json"), JSON.stringify({ ...record, status: "completed", output: "output.mp4" }));
      await writeFile(path.join(takeDir("old"), "output.mp4"), "old-video");
      const fetchOutput = vi.fn(async () => new Response("new-video"));

      await recordTakeResult("old", { status: "completed" }, fetchOutput);

      expect(fetchOutput).not.toHaveBeenCalled();
      expect((await readTake("old")).output).toBe("output.mp4");
    });
  });
});
