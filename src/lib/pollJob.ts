import { TERMINAL_STATUSES, type GenerationStatus, type PollJobResponse } from "./types";

export type JobResult = {
  jobId: string;
  status: GenerationStatus;
  error: string | null;
  videoUrl: string | null;
  cost: number | null;
};

// Failed polls in a row to retry before giving up. The job upstream keeps
// running (and stays billed) whatever happens to one poll.
const MAX_RETRIES = 3;
const FIRST_DELAY = 3000;
const MAX_DELAY = 10000;

/** Polls a video job until it finishes, backing off as it goes. Returns a function that stops it. */
export function pollJob(
  id: string,
  {
    firstDelay = FIRST_DELAY,
    onProgress,
    onSettled,
    onGiveUp,
  }: {
    firstDelay?: number;
    onProgress?: (status: GenerationStatus) => void;
    onSettled: (result: JobResult) => void;
    onGiveUp: (error: string) => void; // too many polls failed in a row; the job itself may still finish
  }
): () => void {
  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout>;

  async function fetchStatus(): Promise<PollJobResponse> {
    const res = await fetch(`/api/generate/${id}`, { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Poll failed");
    return data;
  }

  async function poll(delay: number) {
    let job: PollJobResponse | null = null;
    let error = "";
    try {
      job = await fetchStatus();
    } catch (err) {
      error = err instanceof Error ? err.message : "Poll failed";
    }
    if (stopped) return;

    if (job && TERMINAL_STATUSES.includes(job.status)) {
      const completed = job.status === "completed";
      onSettled({
        jobId: id,
        status: job.status,
        error: completed ? null : job.error ?? "Generation did not complete",
        videoUrl: completed ? `/api/generate/${id}/content?index=0` : null,
        cost: job.usage?.cost ?? null,
      });
      return;
    }
    if (job) {
      failures = 0;
      onProgress?.(job.status);
    } else if (++failures > MAX_RETRIES) {
      onGiveUp(error);
      return;
    }
    schedule(Math.min(Math.max(delay, FIRST_DELAY) * 1.3, MAX_DELAY));
  }

  function schedule(delay: number) {
    timer = setTimeout(() => void poll(delay), delay);
  }

  schedule(firstDelay);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
