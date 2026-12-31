import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { parseDataUrl } from "./dataUrl";
import { isR2Key, mediaStore, r2Url } from "./mediaStore";
import { screenTestDir } from "./diskPaths";
import { storage } from "./storage";

/**
 * Each project's Screen Test history on disk (gitignored; see screenTestDir
 * in diskPaths.ts): one image file per result, listed in storage.ts. Input images aren't
 * kept, only a description of what made each result. A result saved before
 * history existed (latest.json + latest.<ext>) shows up as the oldest entry.
 * With R2 set, new images go to R2 instead and `file` holds the key.
 */

export type ScreenTestInputs = { kind: "edit" | "cast" | "stage"; cast: string[]; image: boolean };
export type ScreenTestMeta = { prompt: string; model: string; inputs: ScreenTestInputs };
export type ScreenTestEntry = ScreenTestMeta & { id: string; file: string; cost: number | null; createdAt: number };

/** Newest first. */
export async function listScreenTests(projectId: string): Promise<ScreenTestEntry[]> {
  return (await storage().listScreenTests(projectId)).sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveScreenTest(projectId: string, imageDataUrl: string, cost: number | null, meta: ScreenTestMeta): Promise<ScreenTestEntry> {
  const parsed = parseDataUrl(imageDataUrl, "jpg");
  if (!parsed) throw new Error("Not a base64 data URL");
  const { buffer, ext, mime } = parsed;
  const dir = screenTestDir(projectId);
  await mkdir(dir, { recursive: true });
  const id = `st-${randomUUID()}`;
  const store = mediaStore();
  const filename = `${id}.${ext}`;
  const file = store.r2 ? `${projectId}/screen-test/${filename}` : filename;
  const entry: ScreenTestEntry = { ...meta, id, file, cost, createdAt: Date.now() };
  if (store.r2) await store.putKey(file, buffer, mime);
  else await writeFile(path.join(dir, filename), buffer);
  await storage().addScreenTest(projectId, entry);
  return entry;
}

export async function readScreenTestFile(projectId: string, filename: string): Promise<Buffer> {
  return readFile(path.join(screenTestDir(projectId), filename));
}

/** The public link for a result's image by filename, or null when it isn't in R2. */
export async function screenTestFileUrl(projectId: string, filename: string): Promise<string | null> {
  const entry = (await storage().listScreenTests(projectId)).find((e) => isR2Key(e.file) && path.posix.basename(e.file) === filename);
  return entry ? r2Url(entry.file) : null;
}

export function toClientScreenTest(projectId: string, e: ScreenTestEntry) {
  // Image URLs name their project, so they keep working after a switch.
  const image = isR2Key(e.file) ? r2Url(e.file) : `/api/screen-test/file/${e.file}?project=${projectId}`;
  return { id: e.id, image, cost: e.cost, createdAt: e.createdAt, prompt: e.prompt, model: e.model, inputs: e.inputs };
}
