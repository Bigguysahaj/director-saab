import { NextResponse } from "next/server";
import { MediaConfigError, publishDataReferences } from "@/lib/mediaReference";
import { mediaStore } from "@/lib/mediaStore";
import { createVideoJob, isConfigured } from "@/lib/openrouter";
import { resolveProjectId } from "@/lib/projectStore";
import { logSubmittedTake } from "@/lib/takeLog";
import type { GenerateTakeRequest } from "@/lib/types";

export async function POST(req: Request) {
  if (!isConfigured()) {
    return NextResponse.json(
      { error: "OPENROUTER_API_KEY is not configured on the server." },
      { status: 501 }
    );
  }

  // `stage` (the /stage spec the take was recorded from) and `project` go
  // into the take log, never to OpenRouter.
  const { stage, project, ...body } = (await req.json()) as GenerateTakeRequest;
  if (!body.model || !body.prompt?.trim()) {
    return NextResponse.json(
      { error: "model and prompt are required" },
      { status: 400 }
    );
  }

  // An unknown project still gets the take logged, just without one.
  const projectId = await resolveProjectId(project ?? null).catch(() => null);
  let job;
  let sent;
  try {
    sent = await publishDataReferences(body, projectId);
    job = await createVideoJob(sent);
  } catch (err) {
    if (err instanceof MediaConfigError) {
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Generation request failed" },
      { status: 502 }
    );
  }

  // The job is already paid for, so a log failure mustn't fail the request.
  try {
    // On disk, the original body, so the log keeps the media as files, not
    // tunnel URLs. R2 links last, so the log points at what was sent.
    await logSubmittedTake({ id: job.id, request: mediaStore().r2 ? sent : body, stage, project: projectId });
  } catch (err) {
    console.error(`Couldn't log take ${job.id}:`, err);
  }
  return NextResponse.json(job, { status: 202 });
}
