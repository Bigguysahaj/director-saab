import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { parseDataUrl } from "./dataUrl";
import { isR2Key, mediaStore, r2Url } from "./mediaStore";
import { screenTestDir } from "./projectStore";
import { writeJson } from "./writeJson";

/**
 * Each project's Screen Test history on disk (gitignored; see screenTestDir
 * in projectStore.ts): one image file per result plus history.json listing them. Input images aren't
 * kept, only a description of what made each result. A result saved before
 * history existed (latest.json + latest.<ext>) shows up as the oldest entry.
 * With R2 set, new images go to R2 instead and `file` holds the key.
 */

export type ScreenTestInputs = { kind: "edit" | "cast" | "stage"; cast: string[]; image: boolean };
export type ScreenTestMeta = { prompt: string; model: string; inputs: ScreenTestInputs };
export type ScreenTestEntry = ScreenTestMeta & { id: string; file: string; cost: number | null; createdAt: number };

const historyPath = (projectId: string) => path.join(screenTestDir(projectId), "history.json");

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf-8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function readHistory(projectId: string): Promise<ScreenTestEntry[]> {
  return (await readJson<ScreenTestEntry[]>(historyPath(projectId))) ?? [];
}

/** Newest first. */
export async function listScreenTests(projectId: string): Promise<ScreenTestEntry[]> {
  const history = await readHistory(projectId);
  const legacy = await readJson<{ file: string; cost: number; createdAt: number }>(path.join(screenTestDir(projectId), "latest.json"));
  if (legacy) {
    history.push({ ...legacy, id: "latest", prompt: "", model: "", inputs: { kind: "stage", cast: [], image: true } });
  }
  return history.sort((a, b) => b.createdAt - a.createdAt);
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
  await writeJson(historyPath(projectId), [...(await readHistory(projectId)), entry]);
  return entry;
}

export async function readScreenTestFile(projectId: string, filename: string): Promise<Buffer> {
  return readFile(path.join(screenTestDir(projectId), filename));
}

/** The public link for a result's image by filename, or null when it isn't in R2. */
export async function screenTestFileUrl(projectId: string, filename: string): Promise<string | null> {
  const entry = (await readHistory(projectId)).find((e) => isR2Key(e.file) && path.posix.basename(e.file) === filename);
  return entry ? r2Url(entry.file) : null;
}

export function toClientScreenTest(projectId: string, e: ScreenTestEntry) {
  // Image URLs name their project, so they keep working after a switch.
  const image = isR2Key(e.file) ? r2Url(e.file) : `/api/screen-test/file/${e.file}?project=${projectId}`;
  return { id: e.id, image, cost: e.cost, createdAt: e.createdAt, prompt: e.prompt, model: e.model, inputs: e.inputs };
}
