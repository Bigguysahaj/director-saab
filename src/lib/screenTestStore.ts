import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { parseDataUrl } from "./dataUrl";
import { screenTestDir } from "./projectStore";
import { writeJson } from "./writeJson";

/**
 * Each project's Screen Test history on disk (gitignored; see screenTestDir
 * in projectStore.ts): one image file per result plus history.json listing them. Input images aren't
 * kept, only a description of what made each result. A result saved before
 * history existed (latest.json + latest.<ext>) shows up as the oldest entry.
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
  const { buffer, ext } = parsed;
  const dir = screenTestDir(projectId);
  await mkdir(dir, { recursive: true });
  const id = `st-${randomUUID()}`;
  const entry: ScreenTestEntry = { ...meta, id, file: `${id}.${ext}`, cost, createdAt: Date.now() };
  await writeFile(path.join(dir, entry.file), buffer);
  await writeJson(historyPath(projectId), [...(await readHistory(projectId)), entry]);
  return entry;
}

export async function readScreenTestFile(projectId: string, filename: string): Promise<Buffer> {
  return readFile(path.join(screenTestDir(projectId), filename));
}

export function toClientScreenTest(projectId: string, e: ScreenTestEntry) {
  // Image URLs name their project, so they keep working after a switch.
  return { id: e.id, image: `/api/screen-test/file/${e.file}?project=${projectId}`, cost: e.cost, createdAt: e.createdAt, prompt: e.prompt, model: e.model, inputs: e.inputs };
}
