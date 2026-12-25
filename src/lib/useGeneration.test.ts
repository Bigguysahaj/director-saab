import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGeneration } from "./useGeneration";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const badPoll = () => json({ error: "Poll failed" }, 502);
const poll = (status: string) => () => json({ id: "job-1", status });

/** Submits a job whose polls answer in order (the last one repeats), then lets a minute pass. */
async function run(polls: (() => Response)[]) {
  const onSettled = vi.fn();
  let n = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) =>
    init?.method === "POST" ? json({ id: "job-1", status: "pending" }) : polls[Math.min(n++, polls.length - 1)]()
  );
  const { result } = renderHook(() => useGeneration(onSettled));
  await act(() => result.current.submit({ model: "m", prompt: "p" }));
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  return { onSettled, state: result.current.state, polled: n };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useGeneration polling", () => {
  it("keeps polling after one failed poll and settles when the job completes", async () => {
    const { onSettled } = await run([badPoll, poll("in_progress"), poll("completed")]);
    expect(onSettled).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ status: "completed", videoUrl: expect.any(String) }));
  });

  it("keeps polling after a network error", async () => {
    const offline = () => {
      throw new TypeError("Failed to fetch");
    };
    const { onSettled } = await run([offline, poll("in_progress"), poll("completed")]);
    expect(onSettled).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ status: "completed", videoUrl: expect.any(String) }));
  });

  it("fails the take after several polls in a row fail", async () => {
    const { onSettled, state, polled } = await run([badPoll]);
    expect(state).toMatchObject({ status: "failed", error: "Poll failed" });
    expect(onSettled).toHaveBeenCalledOnce();
    expect(polled).toBeLessThan(10);
  });

  it("gives a failed take a reason even when the provider sends none", async () => {
    const { state } = await run([poll("failed")]);
    expect(state).toMatchObject({ status: "failed", error: "Generation did not complete", videoUrl: null });
  });
});
