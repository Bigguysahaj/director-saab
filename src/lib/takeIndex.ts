import "server-only";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { dataRoot } from "./dataRoot";
import { inTurn } from "./inTurn";
import { writeJson } from "./writeJson";

/**
 * Each project's take ids and highest take number, in
 * .data/takes/.index/<project>.json, so numbering a take or deleting a
 * project doesn't read every take.json. A project without an index yet
 * (takes logged before it existed) gets one from a single scan.
 */

type TakeIndex = { last: number; ids: string[] };

const takesRoot = () => path.join(dataRoot(), "takes");

// Take ids can't start with a dot, so .index never clashes with a take, and
// project ids have no underscore, so _none never clashes with a project.
function indexPath(project: string | null): string {
  const name = project ?? "_none";
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error(`Invalid project id: ${name}`);
  return path.join(takesRoot(), ".index", `${name}.json`);
}

async function scanTakes(project: string | null): Promise<TakeIndex> {
  const entries = await readdir(takesRoot(), { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  const index: TakeIndex = { last: 0, ids: [] };
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    // Skip a missing or broken take.json rather than fail on it.
    const take = await readFile(path.join(takesRoot(), entry.name, "take.json"), "utf-8").then(JSON.parse).catch(() => null);
    if (!take || take.project !== project) continue;
    index.ids.push(entry.name);
    index.last = Math.max(index.last, take.takeNumber ?? 0);
  }
  return index;
}

async function readIndex(project: string | null): Promise<TakeIndex> {
  try {
    return JSON.parse(await readFile(indexPath(project), "utf-8")) as TakeIndex;
  } catch (err) {
    // Missing or unreadable: rebuild it from the takes themselves.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT" && !(err instanceof SyntaxError)) throw err;
    return scanTakes(project);
  }
}

/** Adds the take to its project's index and returns its number: 1, 2, … */
export async function reserveTakeNumber(project: string | null, id: string): Promise<number> {
  return inTurn(indexPath(project), async () => {
    const { last, ids } = await readIndex(project);
    await mkdir(path.dirname(indexPath(project)), { recursive: true });
    await writeJson(indexPath(project), { last: last + 1, ids: [...ids, id] });
    return last + 1;
  });
}

export async function projectTakeIds(project: string): Promise<string[]> {
  return (await readIndex(project)).ids;
}

/** Removes every take sent from the project, then its index. */
export async function deleteProjectTakes(project: string): Promise<void> {
  await inTurn(indexPath(project), async () => {
    for (const id of (await readIndex(project)).ids) {
      await rm(path.join(takesRoot(), id), { recursive: true, force: true });
    }
    await rm(indexPath(project), { force: true });
  });
}
