import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGeneration, type GenerationState } from "./useGeneration";
import type { GenerateTakeRequest } from "./types";

type Bag = {
  submit: (body: GenerateTakeRequest) => Promise<void>;
  state: GenerationState;
};

// The latest hook result, so a test can await submit and read state without
// writing through a component prop.
let current: Bag;

function Harness({ onSettled }: { onSettled: (state: GenerationState) => void }) {
  const gen = useGeneration(onSettled);
  useEffect(() => {
    current = { submit: gen.submit, state: gen.state };
  });
  return null;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const body: GenerateTakeRequest = { model: "m", prompt: "a dog" };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("useGeneration", () => {
  it("settles a finished take once, keeping a zero cost", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ id: "job-1", status: "pending" }, 202))
      .mockResolvedValueOnce(json({ status: "completed", usage: { cost: 0 } }));
    vi.stubGlobal("fetch", fetchMock);
    const settled = vi.fn();
    render(<Harness onSettled={settled} />);

    await act(async () => {
      await current.submit(body);
    });
    expect(settled).not.toHaveBeenCalled();
    expect(current.state.status).toBe("pending");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(settled).toHaveBeenCalledTimes(1);
    expect(current.state).toMatchObject({
      jobId: "job-1",
      status: "completed",
      cost: 0,
      error: null,
      videoUrl: "/api/generate/job-1/content?index=0",
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("keeps a cancelled reason and does not invent a video URL", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(json({ id: "job-2", status: "pending" }, 202))
      .mockResolvedValueOnce(json({ status: "cancelled", error: "content policy" })));
    const settled = vi.fn();
    render(<Harness onSettled={settled} />);

    await act(async () => {
      await current.submit(body);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(current.state).toMatchObject({ status: "cancelled", error: "content policy", videoUrl: null, cost: null });
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled.mock.calls[0][0].videoUrl).toBeNull();
  });

  it("does not settle an in-progress poll, and never waits longer than 10s", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return json({ id: "job-3", status: "pending" }, 202);
      return json({ status: "in_progress" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const settled = vi.fn();
    render(<Harness onSettled={settled} />);

    await act(async () => {
      await current.submit(body);
    });
    // 3000, then ×1.3, until the next wait is the 10s cap rather than ~11.1s.
    for (const gap of [3000, 3900, 5070, 6591, 8569]) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(gap);
      });
    }
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(current.state.status).toBe("in_progress");
    expect(current.state.videoUrl).toBeNull();
    expect(settled).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(9998);
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(7);
    expect(settled).not.toHaveBeenCalled();
  });

  it("does not settle a rejected submit", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: "OPENROUTER_API_KEY is not configured on the server." }, 501)));
    const settled = vi.fn();
    render(<Harness onSettled={settled} />);

    await act(async () => {
      await current.submit(body);
    });

    expect(current.state).toMatchObject({ status: "failed", jobId: null, videoUrl: null });
    expect(current.state.error).toContain("OPENROUTER_API_KEY");
    expect(settled).not.toHaveBeenCalled();
  });
});
