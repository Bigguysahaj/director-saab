import "server-only";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { parseDataUrl } from "./dataUrl";
import { writeJson } from "./writeJson";
import { projectDir, resolveProjectId } from "./projectStore";

/**
 * Cast persistence on disk under .data/projects/<project>/cast/ (gitignored;
 * see projectStore.ts), not the browser —
 * reference photos and generated character-sheet shots are real image
 * files, not something to keep re-encoding into localStorage/IndexedDB.
 * roster.json holds metadata (name, filenames, per-shot cost); each
 * member's images live in their own subfolder.
 */

export type StoredShot = { file: string; cost: number; model?: string };

export type StoredCastMember = {
  id: string;
  name: string;
  photo: string | null; // filename within the member's folder, e.g. "photo.png"
  shots: Record<string, StoredShot>; // shotId -> filename + cost
  stageColor?: string | null; // hex of the /stage mannequin this member is currently assigned to, if any
  // Ready-made sheets added whole (no cropping) and sent as take references.
  sheet?: string | null;
  closeup?: string | null;
  candidates?: string[]; // alternate sheets kept from edits; filenames within the member's folder
};

function castDir(projectId: string): string {
  return path.join(projectDir(projectId), "cast");
}

function rosterPath(projectId: string): string {
  return path.join(castDir(projectId), "roster.json");
}

// Member ids and filenames end up in paths, and both can arrive from a URL.
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function safeSegment(kind: string, value: string): string {
  if (!SAFE_SEGMENT.test(value) || value.includes("..")) throw new InvalidCastInputError(`Invalid ${kind}: ${value}`);
  return value;
}

function memberDir(projectId: string, id: string): string {
  return path.join(castDir(projectId), safeSegment("cast member id", id));
}

export async function readRoster(projectId: string): Promise<StoredCastMember[]> {
  try {
    const raw = await readFile(rosterPath(projectId), "utf-8");
    return JSON.parse(raw) as StoredCastMember[];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

async function writeRoster(projectId: string, roster: StoredCastMember[]): Promise<void> {
  await mkdir(castDir(projectId), { recursive: true });
  await writeJson(rosterPath(projectId), roster);
}

async function saveMemberImage(projectId: string, id: string, baseName: string, dataUrl: string): Promise<string> {
  const parsed = parseDataUrl(dataUrl, "");
  if (!parsed) throw new InvalidCastInputError("Not a base64 data URL");
  const { mime, buffer, ext } = parsed;
  if (!ext || !mime.toLowerCase().startsWith("image/")) throw new InvalidCastInputError(`Unsupported image type: ${mime}`);
  const dir = memberDir(projectId, id);
  await mkdir(dir, { recursive: true });
  const filename = safeSegment("filename", `${baseName}.${ext}`);
  await writeFile(path.join(dir, filename), buffer);
  return filename;
}

export async function createMember(projectId: string, name: string): Promise<StoredCastMember> {
  const roster = await readRoster(projectId);
  const member: StoredCastMember = {
    id: `cast-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    name,
    photo: null,
    shots: {},
    stageColor: null,
  };
  await writeRoster(projectId, [...roster, member]);
  return member;
}

/**
 * Setting a new photo clears any previously generated shots — they were
 * generated from the old photo, so they'd no longer match.
 */
export async function updateMember(
  projectId: string,
  id: string,
  patch: {
    name?: string;
    photoDataUrl?: string;
    shots?: Record<string, { image: string; cost: number; model?: string }>;
    stageColor?: string | null;
    sheetDataUrl?: string;
    closeupDataUrl?: string;
    addCandidateDataUrl?: string;
    promoteCandidate?: string;
    deleteCandidate?: string;
  }
): Promise<StoredCastMember> {
  const roster = await readRoster(projectId);
  const idx = roster.findIndex((m) => m.id === id);
  if (idx === -1) throw new CastMemberNotFoundError(id);
  const member = { ...roster[idx] };

  if (patch.name !== undefined) member.name = patch.name;

  if (patch.photoDataUrl !== undefined) {
    const oldPhoto = member.photo;
    member.photo = await saveMemberImage(projectId, id, "photo", patch.photoDataUrl);
    // A re-upload with a different extension (png -> jpg, say) writes a new
    // filename rather than overwriting the old one — clean it up so it
    // doesn't just sit there unreferenced.
    if (oldPhoto && oldPhoto !== member.photo) {
      await rm(path.join(memberDir(projectId, id), oldPhoto), { force: true });
    }
    // Old shots were generated from the photo being replaced, so they're
    // being invalidated (member.shots = {} below) — remove their files too
    // rather than leaving them orphaned on disk.
    await Promise.all(
      Object.values(member.shots).map((shot) =>
        rm(path.join(memberDir(projectId, id), shot.file), { force: true })
      )
    );
    member.shots = {};
  }

  const oldShots = Object.values(member.shots);
  if (patch.shots) {
    const shots: Record<string, StoredShot> = {};
    for (const [shotId, shot] of Object.entries(patch.shots)) {
      shots[shotId] = { file: await saveMemberImage(projectId, id, shotId, shot.image), cost: shot.cost, model: shot.model };
    }
    member.shots = shots;
  }

  if (patch.stageColor !== undefined) member.stageColor = patch.stageColor;

  const dir = memberDir(projectId, id);
  let candidates = [...(member.candidates ?? [])];
  const findCandidate = (filename: string) => {
    if (!candidates.includes(safeSegment("filename", filename))) throw new CandidateNotFoundError(filename);
    return filename;
  };

  if (patch.sheetDataUrl !== undefined && member.sheet) {
    // Replacing the main sheet keeps the old one as a candidate. Copy, not rename, so a failed save below leaves the roster's sheet intact.
    const kept = `candidate-${randomUUID()}${path.extname(member.sheet)}`;
    await copyFile(path.join(dir, member.sheet), path.join(dir, kept));
    candidates.push(kept);
  }

  for (const key of ["sheet", "closeup"] as const) {
    const dataUrl = patch[`${key}DataUrl`];
    if (dataUrl === undefined) continue;
    const old = member[key];
    member[key] = await saveMemberImage(projectId, id, key, dataUrl);
    if (old && old !== member[key]) await rm(path.join(dir, old), { force: true });
  }

  if (patch.addCandidateDataUrl !== undefined) {
    candidates.push(await saveMemberImage(projectId, id, `candidate-${randomUUID()}`, patch.addCandidateDataUrl));
  }
  if (patch.promoteCandidate !== undefined) {
    const promoted = findCandidate(patch.promoteCandidate);
    candidates = candidates.filter((f) => f !== promoted);
    if (member.sheet) candidates.push(member.sheet);
    member.sheet = promoted;
  }
  if (patch.deleteCandidate !== undefined) {
    const deleted = findCandidate(patch.deleteCandidate);
    candidates = candidates.filter((f) => f !== deleted);
    await rm(path.join(dir, deleted), { force: true });
  }
  member.candidates = candidates;

  roster[idx] = member;
  await writeRoster(projectId, roster);
  // Old shots the new set doesn't reuse go last, so the roster on disk never
  // points at a file that's already gone.
  const kept = new Set(Object.values(member.shots).map((shot) => shot.file));
  await Promise.all(
    oldShots.filter((shot) => !kept.has(shot.file)).map((shot) => rm(path.join(dir, shot.file), { force: true }))
  );
  return member;
}

export async function deleteMember(projectId: string, id: string): Promise<void> {
  const roster = await readRoster(projectId);
  await writeRoster(projectId, roster.filter((m) => m.id !== id));
  await rm(memberDir(projectId, id), { recursive: true, force: true });
}

export async function readMemberFile(projectId: string, id: string, filename: string): Promise<Buffer> {
  return readFile(path.join(memberDir(projectId, id), safeSegment("filename", filename)));
}

/** Maps a stored member (filenames on disk) to the client-facing shape (servable URLs). */
export function toClientMember(projectId: string, m: StoredCastMember) {
  // Image URLs name their project, so they keep working after a switch.
  const file = (name: string) => `/api/cast/${m.id}/file/${name}?project=${projectId}`;
  return {
    id: m.id,
    name: m.name,
    photo: m.photo ? file(m.photo) : "",
    shots: Object.fromEntries(
      Object.entries(m.shots).map(([shotId, s]) => [
        shotId,
        { image: file(s.file), cost: s.cost, model: s.model },
      ])
    ),
    stageColor: m.stageColor ?? null,
    sheet: m.sheet ? file(m.sheet) : "",
    closeup: m.closeup ? file(m.closeup) : "",
    candidates: (m.candidates ?? []).map(file),
  };
}

export class CastMemberNotFoundError extends Error {
  constructor(id: string) { super(`Cast member ${id} not found`); }
}

export class CandidateNotFoundError extends Error {
  constructor(filename: string) { super(`Candidate ${filename} not found`); }
}

/** The request itself is wrong: a bad data URL, image type or filename. */
export class InvalidCastInputError extends Error {}

/** Save a complete independent copy before removing anything from the source. */
export async function transferMember(
  sourceProjectId: string, id: string, targetProjectId: string, mode: "copy" | "move",
): Promise<StoredCastMember> {
  if (mode !== "copy" && mode !== "move") throw new Error("Choose copy or move");
  await resolveProjectId(sourceProjectId);
  await resolveProjectId(targetProjectId);
  if (sourceProjectId === targetProjectId) throw new Error("Choose a different destination project");
  const source = await readRoster(sourceProjectId);
  const member = source.find((m) => m.id === id);
  if (!member) throw new CastMemberNotFoundError(id);
  const target = await readRoster(targetProjectId);
  const transferred = { ...member, id: `cast-${randomUUID()}`, stageColor: null };
  const dir = memberDir(targetProjectId, transferred.id);
  const files = new Set([member.photo, member.sheet, member.closeup, ...(member.candidates ?? []), ...Object.values(member.shots).map((s) => s.file)].filter((f): f is string => !!f));
  await mkdir(dir, { recursive: true });
  try {
    for (const filename of files) {
      const safe = safeSegment("filename", filename);
      await copyFile(path.join(memberDir(sourceProjectId, id), safe), path.join(dir, safe));
    }
    await writeRoster(targetProjectId, [...target, transferred]);
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  if (mode === "move") await deleteMember(sourceProjectId, id);
  return transferred;
}
