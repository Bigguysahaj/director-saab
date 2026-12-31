import { after, NextResponse } from "next/server";
import { fetchVideoContent, pollVideoJob } from "@/lib/openrouter";
import { readTake, recordTakeResult } from "@/lib/takeLog";
import { TERMINAL_STATUSES, type PollJobResponse } from "@/lib/types";

/**
 * The answer from the take's own record once nothing about it can change, so
 * a finished take loads even if OpenRouter no longer has the job. Null when
 * OpenRouter has to be asked: the job is running, its video isn't saved yet
 * (asking again retries the save), or the take was never logged.
 */
async function settledFromRecord(id: string): Promise<PollJobResponse | null> {
  const take = await readTake(id).catch(() => null);
  if (!take || !TERMINAL_STATUSES.includes(take.status)) return null;
  if (take.status === "completed" && !take.output) return null;
  return {
    id,
    status: take.status,
    ...(take.error != null && { error: take.error }),
    ...(take.cost != null && { usage: { cost: take.cost } }),
  };
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const settled = await settledFromRecord(id);
  if (settled) return NextResponse.json(settled);

  let status;
  try {
    status = await pollVideoJob(id);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Poll failed" },
      { status: 502 }
    );
  }

  if (TERMINAL_STATUSES.includes(status.status)) {
    const result = { status: status.status, cost: status.usage?.cost, error: status.error };
    // Saving the output means downloading the whole video; do it after the
    // response so the Studio isn't kept waiting on the log.
    after(async () => {
      try {
        await recordTakeResult(id, result, () => fetchVideoContent(id, 0));
      } catch (err) {
        // Takes from before logging existed have no record; that's fine.
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error(`Couldn't log result for take ${id}:`, err);
      }
    });
  }
  return NextResponse.json(status);
}
