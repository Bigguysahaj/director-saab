// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Holds the work Next runs after the response, so a test decides when it runs.
const later = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (work: () => unknown) => { later.push(work); },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/openrouter", () => ({ pollVideoJob: vi.fn(), fetchVideoContent: vi.fn() }));

import { fetchVideoContent, pollVideoJob } from "@/lib/openrouter";
import { logSubmittedTake, readTake, readTakeOutput, recordTakeResult } from "@/lib/takeLog";
import type { PollJobResponse } from "@/lib/types";
import { GET } from "./route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-poll-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
  later.length = 0;
  await logSubmittedTake({ id: "job-1", request: { model: "m", prompt: "a dog" }, project: "default" });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const get = (id = "job-1") => GET(new Request(`http://x/api/generate/${id}`), { params: Promise.resolve({ id }) });
const answer = (poll: Partial<PollJobResponse>) =>
  vi.mocked(pollVideoJob).mockResolvedValue({ id: "job-1", ...poll } as PollJobResponse);
const runLater = async () => {
  for (const work of later.splice(0)) await work();
};

describe("GET /api/generate/[id]", () => {
  it("answers a finished poll before downloading, then saves the cost and the video", async () => {
    answer({ status: "completed", usage: { cost: 0.42 } });
    vi.mocked(fetchVideoContent).mockResolvedValue(new Response("video"));

    const res = await get();
    expect(await res.json()).toMatchObject({ status: "completed", usage: { cost: 0.42 } });
    expect(fetchVideoContent).not.toHaveBeenCalled();

    await runLater();
    expect(await readTake("job-1")).toMatchObject({ status: "completed", cost: 0.42 });
    expect(await readTakeOutput("job-1")).toMatchObject({ video: Buffer.from("video") });
  });

  it.each(["failed", "cancelled", "expired"] as const)("records a %s job and its reason without downloading", async (status) => {
    answer({ status, error: "provider stopped" });
    expect((await get()).status).toBe(200);
    await runLater();
    expect(await readTake("job-1")).toMatchObject({ status, error: "provider stopped", output: null });
    expect(fetchVideoContent).not.toHaveBeenCalled();
  });

  it("leaves the take pending while the job runs and when a poll fails", async () => {
    answer({ status: "in_progress" });
    expect(await (await get()).json()).toMatchObject({ status: "in_progress" });

    vi.mocked(pollVideoJob).mockRejectedValue(new Error("OpenRouter poll video job failed (500)"));
    const res = await get();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("500");

    await runLater();
    expect((await readTake("job-1")).status).toBe("pending");
  });

  it("a saved take still loads when OpenRouter no longer has the job", async () => {
    await recordTakeResult("job-1", { status: "completed", cost: 0.42 }, async () => new Response("video"));
    vi.mocked(pollVideoJob).mockRejectedValue(new Error("OpenRouter poll video job failed (404)"));
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "job-1", status: "completed", usage: { cost: 0.42 } });
  });

  it("still asks OpenRouter when the record can't answer", async () => {
    answer({ status: "completed", usage: { cost: 0.42 } });
    vi.mocked(fetchVideoContent).mockImplementation(async () => new Response("video"));

    // Completed, but its video was never saved.
    const file = path.join(root, "takes", "job-1", "take.json");
    await writeFile(file, JSON.stringify({ ...(await readTake("job-1")), status: "completed" }));
    expect(await (await get()).json()).toMatchObject({ status: "completed", usage: { cost: 0.42 } });
    await runLater();
    expect(await readTakeOutput("job-1")).toMatchObject({ video: Buffer.from("video") });

    const unlogged = await get("job-unlogged");
    expect(unlogged.status).toBe(200);
    expect(await unlogged.json()).toMatchObject({ status: "completed", usage: { cost: 0.42 } });
  });
});
