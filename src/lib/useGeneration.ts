"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { pollJob, type JobResult } from "./pollJob";
import type { GenerateTakeRequest, GenerationStatus } from "./types";

export type GenerationState = {
  jobId: string | null;
  status: GenerationStatus | "idle";
  error: string | null;
  videoUrl: string | null;
  cost: number | null;
};

export function useGeneration(onSettled?: (result: JobResult) => void) {
  const [state, setState] = useState<GenerationState>({
    jobId: null,
    status: "idle",
    error: null,
    videoUrl: null,
    cost: null,
  });
  const stopPolling = useRef<(() => void) | null>(null);

  // Held in a ref so a poll always calls the latest onSettled. Assigned in an
  // effect (not during render) since ref writes are a side effect.
  const onSettledRef = useRef(onSettled);
  useEffect(() => {
    onSettledRef.current = onSettled;
  });

  /** Resolves to the job's id once it is created, or null if that failed. */
  const submit = useCallback(async (body: GenerateTakeRequest): Promise<string | null> => {
    stopPolling.current?.();
    setState({ jobId: null, status: "pending", error: null, videoUrl: null, cost: null });
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Generation request failed");
      setState((s) => ({ ...s, jobId: data.id, status: data.status ?? "pending" }));
      const settle = (next: JobResult) => {
        setState(next);
        onSettledRef.current?.(next);
      };
      stopPolling.current = pollJob(data.id, {
        onProgress: (status) => setState((s) => ({ ...s, status })),
        onSettled: settle,
        onGiveUp: (error) => settle({ jobId: data.id, status: "failed", error, videoUrl: null, cost: null }),
      });
      return data.id;
    } catch (err) {
      setState({
        jobId: null,
        status: "failed",
        error: err instanceof Error ? err.message : "Generation request failed",
        videoUrl: null,
        cost: null,
      });
      return null;
    }
  }, []);

  const reset = useCallback(() => {
    stopPolling.current?.();
    setState({ jobId: null, status: "idle", error: null, videoUrl: null, cost: null });
  }, []);

  return { state, submit, reset };
}
