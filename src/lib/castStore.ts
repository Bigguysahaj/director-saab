import "server-only";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { parseDataUrl } from "./dataUrl";
import { inTurn } from "./inTurn";
import { isR2Key, mediaStore, r2Url } from "./mediaStore";
import { writeJson } from "./writeJson";
import { projectDir, resolveProjectId } from "./projectStore";

/**
 * Cast persistence on disk under .data/projects/<project>/cast/ (gitignored;
 * see projectStore.ts), not the browser —
 * reference photos and generated character-sheet shots are real image
 * files, not something to keep re-encoding into localStorage/IndexedDB.
 * roster.json holds metadata (name, filenames, per-shot cost); each
 * member's images live in their own subfolder. With R2 set, new images go to
 * R2 under <project>/cast/<id>/ instead, and the roster holds their keys.
 */

export type StoredShot = { file: string; cost: number; model?: string };

export type StoredCastMember = {
  id: string;
  name: string;
  photo: string | null; // filename within the member's folder, e.g. "photo.png", or an R2 key
  shots: Record<string, StoredShot>; // shotId -> filename + cost
  stageColor?: string | null; // hex of the /stage mannequin this member is currently assigned to, if any
  // Ready-made sheets added whole (no cropping) and sent as take references.
  sheet?: string | null;
  closeup?: string | null;
  candidates?: string[]; // alternate sheets kept from edits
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
  const store = mediaStore();
  if (store.r2) {
    // A new name each time: these links are public and cached by browsers, and
    // the old image stays until the roster stops pointing at it.
    const name = safeSegment("filename", `${baseName}-${randomUUID()}.${ext}`);
    return store.putKey(`${projectId}/cast/${safeSegment("cast member id", id)}/${name}`, buffer, mime);
  }
  const dir = memberDir(projectId, id);
  await mkdir(dir, { recursive: true });
  const filename = safeSegment("filename", `${baseName}.${ext}`);
  await writeFile(path.join(dir, filename), buffer);
  return filename;
}

/** Every image a member points at: filenames on disk, or R2 keys. */
function filesOf(m: StoredCastMember): string[] {
  const files = [m.photo, m.sheet, m.closeup, ...(m.candidates ?? []), ...Object.values(m.shots).map((s) => s.file)];
  return [...new Set(files.filter((f): f is string => !!f))];
}

async function removeMemberFile(projectId: string, id: string, file: string): Promise<void> {
  if (isR2Key(file)) await mediaStore().delete(file);
  else await rm(path.join(memberDir(projectId, id), file), { force: true });
}

export async function createMember(projectId: string, name: string): Promise<StoredCastMember> {
  const member: StoredCastMember = {
    id: `cast-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    name,
    photo: null,
    shots: {},
    stageColor: null,
  };
  await inTurn(rosterPath(projectId), async () => writeRoster(projectId, [...(await readRoster(projectId)), member]));
  return member;
}

type MemberPatch = {
  name?: string;
  photoDataUrl?: string;
  shots?: Record<string, { image: string; cost: number; model?: string }>;
  stageColor?: string | null;
  sheetDataUrl?: string;
  closeupDataUrl?: string;
  addCandidateDataUrl?: string;
  promoteCandidate?: string;
  deleteCandidate?: string;
};

type SavedImages = { photo?: string; shots?: Record<string, StoredShot>; sheet?: string; closeup?: string; candidate?: string };

/** Saves the patch's images. Each one is added to `written` as it's saved, so a failure can be cleaned up. */
async function savePatchImages(projectId: string, id: string, patch: MemberPatch, written: string[] = []): Promise<SavedImages> {
  const save = async (baseName: string, dataUrl: string) => {
    const file = await saveMemberImage(projectId, id, baseName, dataUrl);
    written.push(file);
    return file;
  };
  const saved: SavedImages = {};
  if (patch.photoDataUrl !== undefined) saved.photo = await save("photo", patch.photoDataUrl);
  if (patch.shots) {
    saved.shots = {};
    for (const [shotId, shot] of Object.entries(patch.shots)) {
      saved.shots[shotId] = { file: await save(shotId, shot.image), cost: shot.cost, model: shot.model };
    }
  }
  if (patch.sheetDataUrl !== undefined) saved.sheet = await save("sheet", patch.sheetDataUrl);
  if (patch.closeupDataUrl !== undefined) saved.closeup = await save("closeup", patch.closeupDataUrl);
  if (patch.addCandidateDataUrl !== undefined) saved.candidate = await save(`candidate-${randomUUID()}`, patch.addCandidateDataUrl);
  return saved;
}

/**
 * Setting a new photo clears any previously generated shots — they were
 * generated from the old photo, so they'd no longer match.
 */
export async function updateMember(projectId: string, id: string, patch: MemberPatch): Promise<StoredCastMember> {
  const hasImages = [patch.photoDataUrl, patch.shots, patch.sheetDataUrl, patch.closeupDataUrl, patch.addCandidateDataUrl].some((v) => v !== undefined);
  if (!hasImages || !mediaStore().r2) {
    // Disk filenames are reused, so writing them waits its turn too.
    return inTurn(rosterPath(projectId), () => applyPatch(projectId, id, patch, () => savePatchImages(projectId, id, patch)));
  }
  // An upload can take seconds, so it runs before this change's turn. The
  // roster is read after it, which keeps edits made in the meantime.
  if (!(await readRoster(projectId)).some((m) => m.id === id)) throw new CastMemberNotFoundError(id);
  const written: string[] = [];
  try {
    const saved = await savePatchImages(projectId, id, patch, written);
    return await inTurn(rosterPath(projectId), () => applyPatch(projectId, id, patch, async () => saved));
  } catch (err) {
    // The roster never got these, and they're public by link.
    await Promise.allSettled(written.map((key) => mediaStore().delete(key)));
    throw err;
  }
}

/** Reads the roster, changes only what the patch names, and writes it back. Call it inside inTurn. */
async function applyPatch(projectId: string, id: string, patch: MemberPatch, images: () => Promise<SavedImages>): Promise<StoredCastMember> {
  const roster = await readRoster(projectId);
  const idx = roster.findIndex((m) => m.id === id);
  if (idx === -1) throw new CastMemberNotFoundError(id);
  const member = { ...roster[idx] };

  if (patch.name !== undefined) member.name = patch.name;
  if (patch.stageColor !== undefined) member.stageColor = patch.stageColor;

  const dir = memberDir(projectId, id);
  let candidates = [...(member.candidates ?? [])];
  const findCandidate = (filename: string) => {
    safeSegment("filename", filename);
    const found = candidates.find((f) => path.posix.basename(f) === filename);
    if (!found) throw new CandidateNotFoundError(filename);
    return found;
  };

  if (patch.sheetDataUrl !== undefined && member.sheet) {
    // Replacing the main sheet keeps the old one as a candidate.
    if (isR2Key(member.sheet)) {
      candidates.push(member.sheet);
    } else {
      // Copy, not rename, so a failed save below leaves the roster's sheet intact.
      const kept = `candidate-${randomUUID()}${path.extname(member.sheet)}`;
      await copyFile(path.join(dir, member.sheet), path.join(dir, kept));
      candidates.push(kept);
    }
  }

  const saved = await images();
  if (saved.photo) {
    member.photo = saved.photo;
    // Old shots were generated from the photo being replaced.
    member.shots = {};
  }
  if (saved.shots) member.shots = saved.shots;
  if (saved.sheet) member.sheet = saved.sheet;
  if (saved.closeup) member.closeup = saved.closeup;
  if (saved.candidate) candidates.push(saved.candidate);
  if (patch.promoteCandidate !== undefined) {
    const promoted = findCandidate(patch.promoteCandidate);
    candidates = candidates.filter((f) => f !== promoted);
    if (member.sheet) candidates.push(member.sheet);
    member.sheet = promoted;
  }
  if (patch.deleteCandidate !== undefined) {
    const deleted = findCandidate(patch.deleteCandidate);
    candidates = candidates.filter((f) => f !== deleted);
  }
  member.candidates = candidates;

  const before = filesOf(roster[idx]);
  roster[idx] = member;
  await writeRoster(projectId, roster);
  // Images nothing points at any more go last, so the roster never points at
  // one that's already gone. The change is saved by now, so a failed delete
  // leaves a stray file rather than failing the request.
  const kept = new Set(filesOf(member));
  await Promise.all(before.filter((file) => !kept.has(file)).map((file) =>
    removeMemberFile(projectId, id, file).catch((err) => console.error(`Couldn't delete ${file}:`, err))
  ));
  return member;
}

export async function deleteMember(projectId: string, id: string): Promise<void> {
  await inTurn(rosterPath(projectId), () => removeMember(projectId, id));
}

/** Call it inside inTurn. */
async function removeMember(projectId: string, id: string): Promise<void> {
  const roster = await readRoster(projectId);
  // R2 images are public by link, so they go first: if R2 fails, the member
  // is still listed and the delete can be retried.
  const member = roster.find((m) => m.id === id);
  if (member) await Promise.all(filesOf(member).filter(isR2Key).map((key) => mediaStore().delete(key)));
  await writeRoster(projectId, roster.filter((m) => m.id !== id));
  await rm(memberDir(projectId, id), { recursive: true, force: true });
}

export async function readMemberFile(projectId: string, id: string, filename: string): Promise<Buffer> {
  return readFile(path.join(memberDir(projectId, id), safeSegment("filename", filename)));
}

/** The public link for one of a member's images by filename, or null when it isn't in R2. */
export async function memberFileUrl(projectId: string, id: string, filename: string): Promise<string | null> {
  const member = (await readRoster(projectId)).find((m) => m.id === id);
  const key = member && filesOf(member).find((f) => isR2Key(f) && path.posix.basename(f) === filename);
  return key ? r2Url(key) : null;
}

/** Maps a stored member (filenames or R2 keys) to the client-facing shape (servable URLs). */
export function toClientMember(projectId: string, m: StoredCastMember) {
  // Image URLs name their project, so they keep working after a switch.
  const file = (name: string) => isR2Key(name) ? r2Url(name) : `/api/cast/${m.id}/file/${name}?project=${projectId}`;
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
  // Both rosters stay put until the copy is done. Always queued in the same
  // order, so two transfers in opposite directions can't wait on each other.
  const [first, second] = [rosterPath(sourceProjectId), rosterPath(targetProjectId)].sort();
  return inTurn(first, () => inTurn(second, () => moveOrCopy(sourceProjectId, id, targetProjectId, mode)));
}

async function moveOrCopy(
  sourceProjectId: string, id: string, targetProjectId: string, mode: "copy" | "move",
): Promise<StoredCastMember> {
  const source = await readRoster(sourceProjectId);
  const member = source.find((m) => m.id === id);
  if (!member) throw new CastMemberNotFoundError(id);
  const target = await readRoster(targetProjectId);
  const transferred = { ...member, id: `cast-${randomUUID()}`, stageColor: null };
  const dir = memberDir(targetProjectId, transferred.id);
  // The copy's own name for each image: the same filename, or a key of its own.
  const own = (file: string) => isR2Key(file) ? `${targetProjectId}/cast/${transferred.id}/${path.posix.basename(file)}` : file;
  transferred.photo = member.photo && own(member.photo);
  transferred.shots = Object.fromEntries(Object.entries(member.shots).map(([shotId, s]) => [shotId, { ...s, file: own(s.file) }]));
  if (member.sheet) transferred.sheet = own(member.sheet);
  if (member.closeup) transferred.closeup = own(member.closeup);
  if (member.candidates) transferred.candidates = member.candidates.map(own);
  await mkdir(dir, { recursive: true });
  try {
    for (const filename of filesOf(member)) {
      if (isR2Key(filename)) {
        await mediaStore().copy(filename, own(filename));
        continue;
      }
      const safe = safeSegment("filename", filename);
      await copyFile(path.join(memberDir(sourceProjectId, id), safe), path.join(dir, safe));
    }
    await writeRoster(targetProjectId, [...target, transferred]);
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    await Promise.allSettled(filesOf(transferred).filter(isR2Key).map((key) => mediaStore().delete(key)));
    throw err;
  }
  if (mode === "move") await removeMember(sourceProjectId, id);
  return transferred;
}
