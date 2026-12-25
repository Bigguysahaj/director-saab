// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("aws4fetch", async () => ({ AwsClient: (await import("./testR2")).AwsClient }));

import { bucket, keysOf, mediaOnDisk, useR2 } from "./testR2";

// takeLog.test.ts replaces mediaStore.ts whole; these run the real one.
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-takes-r2-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
  useR2();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const request = { model: "m", prompt: "p" };

describe("takeLog with R2 set", () => {
  it("the output video is copied once and recorded", async () => {
    const fetchOutput = vi.fn(async () => new Response("video-out"));
    const first = await import("./takeLog");
    await first.logSubmittedTake({ id: "job-1", request, project: "film-a" });
    await first.recordTakeResult("job-1", { status: "completed", cost: 0.2 }, fetchOutput);
    const puts = keysOf("PUT");

    // A second server instance: none of the first one's memory.
    vi.resetModules();
    const second = await import("./takeLog");
    expect(second).not.toBe(first);
    await second.recordTakeResult("job-1", { status: "completed", cost: 0.2 }, fetchOutput);

    expect(fetchOutput).toHaveBeenCalledTimes(1);
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatch(/^film-a\/takes\/job-1\/.+\.mp4$/);
    expect(await second.readTake("job-1")).toMatchObject({ output: puts[0], status: "completed", cost: 0.2 });
    expect(bucket.get(puts[0])).toBe("video-out");
    expect(await mediaOnDisk(root)).toEqual([]);
  });

  it("a failed copy leaves output empty, and the next poll retries", async () => {
    const { logSubmittedTake, readTake, recordTakeResult } = await import("./takeLog");
    await logSubmittedTake({ id: "job-1", request, project: "film-a" });
    const broken = async () => { throw new Error("network"); };
    await expect(recordTakeResult("job-1", { status: "completed" }, broken)).rejects.toThrow("network");
    expect((await readTake("job-1")).output).toBeNull();
    await recordTakeResult("job-1", { status: "completed" }, async () => new Response("video-out"));
    expect([...bucket.keys()]).toEqual([(await readTake("job-1")).output]);
  });

  it("a keep mark made while the video copies survives", async () => {
    const { logSubmittedTake, readTake, recordTakeResult, setKept } = await import("./takeLog");
    await logSubmittedTake({ id: "job-1", request, project: "film-a" });
    await recordTakeResult("job-1", { status: "completed" }, async () => {
      await setKept("job-1", true);
      return new Response("video-out");
    });
    expect(await readTake("job-1")).toMatchObject({ kept: true, status: "completed" });
  });

  it("a cost saved while the video copies isn't cleared by a result without one", async () => {
    const { logSubmittedTake, readTake, recordTakeResult } = await import("./takeLog");
    await logSubmittedTake({ id: "job-1", request, project: "film-a" });
    await recordTakeResult("job-1", { status: "completed" }, async () => {
      await recordTakeResult("job-1", { status: "in_progress", cost: 0.2 }, async () => new Response());
      return new Response("video-out");
    });
    expect(await readTake("job-1")).toMatchObject({ cost: 0.2, status: "completed" });
  });
});
