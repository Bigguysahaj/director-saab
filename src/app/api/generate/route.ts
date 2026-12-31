import { NextResponse } from "next/server";
import { MediaConfigError, publishDataReferences } from "@/lib/mediaReference";
import { mediaStore } from "@/lib/mediaStore";
import { createVideoJob, isConfigured } from "@/lib/openrouter";
import { resolveProjectId } from "@/lib/projectStore";
import { logSubmittedTake } from "@/lib/takeLog";
import { FRAME_TYPES, REFERENCE_TYPES, type GenerateRequest, type GenerateTakeRequest } from "@/lib/types";

/** What's wrong with the frames or references, or null. */
function badMedia({ frame_images, input_references }: GenerateRequest): string | null {
  for (const frame of frame_images ?? []) {
    if (!FRAME_TYPES.includes(frame?.frame_type)) return `frame_type must be ${FRAME_TYPES.join(" or ")}`;
    if (typeof frame.image_url?.url !== "string") return "every frame needs an image_url.url";
  }
  for (const ref of input_references ?? []) {
    if (!REFERENCE_TYPES.includes(ref?.type)) return `input_references type must be one of ${REFERENCE_TYPES.join(", ")}`;
    const media = (ref as unknown as Partial<Record<string, { url?: unknown }>>)[ref.type];
    if (typeof media?.url !== "string") return `a ${ref.type} reference needs ${ref.type}.url`;
  }
  return null;
}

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

  const bad = badMedia(body);
  if (bad) return NextResponse.json({ error: bad }, { status: 400 });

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
