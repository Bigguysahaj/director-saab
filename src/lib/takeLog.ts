import "server-only";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseDataUrl } from "./dataUrl";
import { isR2Key, mediaStore, r2Url } from "./mediaStore";
import { takeDir } from "./diskPaths";
import { exists } from "./projectStore";
import { storage } from "./storage";
import { FRAME_TYPES, REFERENCE_TYPES, type GenerateRequest, type GenerationStatus } from "./types";

/**
 * Every take sent to a video model, on disk under .data/takes/<jobId>/
 * (gitignored): take.json with the prompt, settings, status and kept flag,
 * the reference media and stage spec as real files, and the rendered video
 * (named by videoName below) once the job completes. These are the (spec, proxy clip, output, kept?) pairs any
 * later model work would train on, so they're kept even if Dailies is cleared.
 * With R2 set, the video goes to R2 and the references are the R2 links that
 * were sent to the model; only take.json and stage.json stay here.
 */

type LoggedReference = { type: string; file: string };

export type LoggedTake = {
  id: string;
  project: string | null; // the project the take was sent from
  takeNumber?: number; // 1, 2, … per project; missing on takes logged before numbering
  createdAt: number;
  model: string;
  prompt: string;
  settings: {
    duration?: number;
    resolution?: string;
    aspect_ratio?: string;
    seed?: number;
    generate_audio?: boolean;
  };
  references: LoggedReference[];
  frameImages: (LoggedReference & { frame_type: string })[];
  stage: string | null; // "stage.json" when a stage spec came with the take
  status: GenerationStatus;
  cost: number | null;
  error: string | null;
  output: string | null; // the video's filename, or its R2 key, once saved
  kept: boolean | null;
};

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * <project>_take-<NN>_<YYYYMMDD-HHMM>.mp4, so a video copied out of
 * .data/ still says where it came from. Local time, since it's for the
 * person reading it. Takes from before numbering keep output.mp4.
 */
function videoName(take: LoggedTake): string {
  if (take.takeNumber == null) return "output.mp4";
  const d = new Date(take.createdAt);
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  return `${take.project ?? "untitled"}_take-${pad(take.takeNumber)}_${stamp}.mp4`;
}

/** Writes a data URL out as a file; a plain https URL is kept as-is in the
 * record instead (nothing to save locally). */
async function saveMedia(dir: string, baseName: string, url: string): Promise<string> {
  const parsed = parseDataUrl(url, "bin");
  if (!parsed) return url;
  const filename = `${baseName}.${parsed.ext}`;
  await writeFile(path.join(dir, filename), parsed.buffer);
  return filename;
}

export async function logSubmittedTake({
  id,
  request,
  stage,
  project = null,
}: {
  id: string;
  request: GenerateRequest;
  stage?: unknown;
  project?: string | null;
}): Promise<void> {
  const dir = takeDir(id);
  await mkdir(dir, { recursive: true });

  const references: LoggedReference[] = [];
  for (const [i, ref] of (request.input_references ?? []).entries()) {
    // The type ends up in a filename. A second guard behind the route's check.
    if (!REFERENCE_TYPES.includes(ref.type)) throw new Error(`Invalid reference type: ${ref.type}`);
    const url =
      ref.type === "video_url" ? ref.video_url.url : ref.type === "audio_url" ? ref.audio_url.url : ref.image_url.url;
    references.push({ type: ref.type, file: await saveMedia(dir, `ref-${i + 1}-${ref.type.replace("_url", "")}`, url) });
  }
  const frameImages: LoggedTake["frameImages"] = [];
  for (const frame of request.frame_images ?? []) {
    // The type is a filename. Only the two known names may be written.
    if (!FRAME_TYPES.includes(frame.frame_type)) {
      throw new Error(`Invalid frame type: ${frame.frame_type}`);
    }
    frameImages.push({ type: frame.type, frame_type: frame.frame_type, file: await saveMedia(dir, frame.frame_type, frame.image_url.url) });
  }

  if (stage != null) await writeFile(path.join(dir, "stage.json"), JSON.stringify(stage, null, 2));

  await storage().addTake({
    id,
    project,
    createdAt: Date.now(),
    model: request.model,
    prompt: request.prompt,
    settings: {
      duration: request.duration,
      resolution: request.resolution,
      aspect_ratio: request.aspect_ratio,
      seed: request.seed,
      generate_audio: request.generate_audio,
    },
    references,
    frameImages,
    stage: stage != null ? "stage.json" : null,
    status: "pending",
    cost: null,
    error: null,
    output: null,
    kept: null,
  });
}

export async function readTake(id: string): Promise<LoggedTake> {
  return storage().getTake(id);
}

/** Every take sent from the project, oldest first. */
export async function listTakesByProject(projectId: string): Promise<LoggedTake[]> {
  return storage().listTakesByProject(projectId);
}

/** The take's saved video, as bytes from disk or a link to R2; null when there isn't one (or no such take). */
export async function readTakeOutput(id: string): Promise<{ filename: string; video: Buffer } | { url: string } | null> {
  try {
    const { output } = await readTake(id);
    if (!output) return null;
    if (isR2Key(output)) return { url: r2Url(output) };
    return { filename: output, video: await readFile(path.join(takeDir(id), output)) };
  } catch {
    return null;
  }
}

// Output downloads in progress, by take id, so two "completed" polls that
// arrive together share one download instead of racing.
const savingOutput = new Map<string, Promise<void>>();

async function saveOutput(outputPath: string, fetchOutput: () => Promise<Response>): Promise<void> {
  // Written under a temp name and renamed into place, so a half-written
  // video never sits under the final name.
  const tmp = `${outputPath}.${process.pid}.tmp`;
  try {
    const res = await fetchOutput();
    await writeFile(tmp, Buffer.from(await res.arrayBuffer()));
    await rename(tmp, outputPath);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/** Records a job's final status. On completion the rendered video is saved
 * once; polling the same finished job again doesn't download it twice. */
export async function recordTakeResult(
  id: string,
  result: { status: GenerationStatus; cost?: number; error?: string },
  fetchOutput: () => Promise<Response>
): Promise<void> {
  const take = await readTake(id);
  const store = mediaStore();
  let saved: string | undefined;
  if (result.status === "completed" && !(take.output && isR2Key(take.output))) {
    const name = take.output ?? videoName(take);
    const outputPath = path.join(takeDir(id), name);
    if (!(await exists(outputPath))) {
      // One key per take, so two server instances copying the same video write
      // the same object. The map only saves this one a second download.
      const key = `${take.project ?? "untitled"}/takes/${id}/${name}`;
      let saving = savingOutput.get(id);
      if (!saving) {
        saving = (store.r2
          ? fetchOutput().then(async (res) => { await store.putKey(key, Buffer.from(await res.arrayBuffer()), "video/mp4"); })
          : saveOutput(outputPath, fetchOutput)
        ).finally(() => savingOutput.delete(id));
        savingOutput.set(id, saving);
      }
      await saving;
      saved = store.r2 ? key : name;
    }
  }
  await storage().updateTake(id, {
    status: result.status,
    error: result.error ?? null,
    // Left alone when unknown: another poll may have saved them during the copy.
    ...(result.cost !== undefined && { cost: result.cost }),
    ...(saved && { output: saved }),
  });
}

export async function setKept(id: string, kept: boolean): Promise<void> {
  await storage().updateTake(id, { kept });
}
