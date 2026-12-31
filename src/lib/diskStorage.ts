import "server-only";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { StoredCastMember } from "./castStore";
import { dataRoot } from "./dataRoot";
import { castDir, DEFAULT_PROJECT_ID, projectDir, projectsRoot, screenTestDir, takeDir } from "./diskPaths";
import { inTurn } from "./inTurn";
import type { Project, ProjectList } from "./projects";
import type { ScreenTestEntry } from "./screenTestStore";
import { CastMemberNotFoundError, ProjectNotFoundError, type RecordStorage } from "./storageTypes";
import { deleteProjectTakes, projectTakeIds, reserveTakeNumber } from "./takeIndex";
import type { LoggedTake } from "./takeLog";
import { writeJson } from "./writeJson";

/**
 * Records as JSON files under the data folder. Each read-change-write of a
 * file runs inTurn under its path, so parallel changes can't overwrite each
 * other. That holds within one server process only.
 */

const projectsPath = () => path.join(projectsRoot(), "projects.json");
const rosterPath = (projectId: string) => path.join(castDir(projectId), "roster.json");
const historyPath = (projectId: string) => path.join(screenTestDir(projectId), "history.json");
const takePath = (id: string) => path.join(takeDir(id), "take.json");

/** The parsed file, or null when there isn't one. A broken file throws, so it's never replaced. */
async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf-8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function saveJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeJson(file, value);
}

/* ---- projects ---- */

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** The trimmed name and its slug; throws when the name is empty or another project has it. */
function checkName(rawName: string, others: Project[]): { name: string; slug: string } {
  const name = rawName.trim();
  const slug = slugify(name);
  if (!name || !slug) throw new Error("Project name is required");
  if (others.some((p) => slugify(p.name) === slug)) throw new Error(`A project called "${name}" already exists`);
  return { name, slug };
}

/**
 * First run creates Default and moves the pre-projects roster (.data/cast/)
 * into it as-is, so existing cast keeps its ids and files. Call it inside
 * the project list's turn.
 */
async function readOrCreateProjects(): Promise<ProjectList> {
  const existing = await readJson<ProjectList>(projectsPath());
  if (existing) return existing;

  await mkdir(projectDir(DEFAULT_PROJECT_ID), { recursive: true });
  const legacyCast = path.join(dataRoot(), "cast");
  const target = castDir(DEFAULT_PROJECT_ID);
  const exists = (p: string) => stat(p).then(() => true, () => false);
  if ((await exists(legacyCast)) && !(await exists(target))) await rename(legacyCast, target);

  const list = { projects: [newDefault()], activeId: DEFAULT_PROJECT_ID };
  await saveJson(projectsPath(), list);
  return list;
}

const newDefault = (): Project => ({ id: DEFAULT_PROJECT_ID, name: "Default", createdAt: Date.now() });

/** Runs `change` on the current list in its turn and saves the list it returns. */
function changeProjects<T>(change: (list: ProjectList) => Promise<{ list: ProjectList; result: T }>): Promise<T> {
  return inTurn(projectsPath(), async () => {
    const { list, result } = await change(await readOrCreateProjects());
    await saveJson(projectsPath(), list);
    return result;
  });
}

function findProject(list: ProjectList, id: string): Project {
  const project = list.projects.find((p) => p.id === id);
  if (!project) throw new ProjectNotFoundError(id);
  return project;
}

/* ---- cast ---- */

async function getRoster(projectId: string): Promise<StoredCastMember[]> {
  return (await readJson<StoredCastMember[]>(rosterPath(projectId))) ?? [];
}

async function changeRoster(projectId: string, change: (roster: StoredCastMember[]) => StoredCastMember[]): Promise<void> {
  const file = rosterPath(projectId);
  await inTurn(file, async () => saveJson(file, change(await getRoster(projectId))));
}

/* ---- takes ---- */

async function getTake(id: string): Promise<LoggedTake> {
  return JSON.parse(await readFile(takePath(id), "utf-8")) as LoggedTake;
}

export const diskStorage: RecordStorage = {
  async listProjects() {
    return (await readJson<ProjectList>(projectsPath())) ?? inTurn(projectsPath(), readOrCreateProjects);
  },

  createProject(rawName) {
    return changeProjects(async (list) => {
      const { name, slug } = checkName(rawName, list.projects);
      // A renamed project keeps its old slug as id, so number the new one past it.
      let id = slug;
      for (let n = 2; list.projects.some((p) => p.id === id); n++) id = `${slug}-${n}`;
      const project: Project = { id, name, createdAt: Date.now() };
      await mkdir(projectDir(id), { recursive: true });
      return { list: { projects: [...list.projects, project], activeId: id }, result: project };
    });
  },

  renameProject(id, rawName) {
    return changeProjects(async (list) => {
      const project = findProject(list, id);
      const { name } = checkName(rawName, list.projects.filter((p) => p.id !== id));
      const renamed = { ...project, name };
      return { list: { ...list, projects: list.projects.map((p) => (p.id === id ? renamed : p)) }, result: renamed };
    });
  },

  setActiveProject(id) {
    return changeProjects(async (list) => ({ result: findProject(list, id), list: { ...list, activeId: id } }));
  },

  async deleteProject(id) {
    // Take logs are stored separately, under .data/takes/.
    await deleteProjectTakes(id);
    await rm(projectDir(id), { recursive: true, force: true });
    await rm(screenTestDir(id), { recursive: true, force: true });
    // Off the list last, so a delete that failed above can be run again.
    return changeProjects(async (list) => {
      let projects = list.projects.filter((p) => p.id !== id);
      if (!projects.length) {
        projects = [newDefault()];
        await mkdir(projectDir(DEFAULT_PROJECT_ID), { recursive: true });
      }
      const next = { projects, activeId: list.activeId === id ? projects[0].id : list.activeId };
      return { list: next, result: next };
    });
  },

  getRoster,

  async addMember(projectId, member) {
    await changeRoster(projectId, (roster) => [...roster, member]);
  },

  async updateMember(projectId, id, { set, addCandidates = [], removeCandidates = [] }) {
    let updated: StoredCastMember | undefined;
    await changeRoster(projectId, (roster) => roster.map((m) => {
      if (m.id !== id) return m;
      const candidates = [...(m.candidates ?? []).filter((f) => !removeCandidates.includes(f)), ...addCandidates];
      return (updated = { ...m, ...set, candidates });
    }));
    if (!updated) throw new CastMemberNotFoundError(id);
    return updated;
  },

  async removeMember(projectId, id) {
    await changeRoster(projectId, (roster) => roster.filter((m) => m.id !== id));
  },

  async addTake(take) {
    const file = takePath(take.id);
    const takeNumber = await reserveTakeNumber(take.project, take.id);
    await saveJson(file, { ...take, takeNumber });
  },

  getTake,

  async updateTake(id, fields) {
    const file = takePath(id);
    await inTurn(file, async () => writeJson(file, { ...(await getTake(id)), ...fields }));
  },

  async listTakesByProject(projectId) {
    const takes = await Promise.all((await projectTakeIds(projectId)).map((id) =>
      // Skip one that is still being logged, or whose file is broken.
      getTake(id).catch(() => null)
    ));
    return takes.filter((t) => t !== null);
  },

  async listScreenTests(projectId) {
    const history = (await readJson<ScreenTestEntry[]>(historyPath(projectId))) ?? [];
    // A result saved before history existed (latest.json + latest.<ext>).
    const legacy = await readJson<{ file: string; cost: number; createdAt: number }>(path.join(screenTestDir(projectId), "latest.json"));
    if (legacy) {
      history.push({ ...legacy, id: "latest", prompt: "", model: "", inputs: { kind: "stage", cast: [], image: true } });
    }
    return history;
  },

  async addScreenTest(projectId, entry) {
    const file = historyPath(projectId);
    await inTurn(file, async () => saveJson(file, [...((await readJson<ScreenTestEntry[]>(file)) ?? []), entry]));
  },
};
