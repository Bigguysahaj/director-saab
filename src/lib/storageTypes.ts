import type { StoredCastMember } from "./castStore";
import type { Project, ProjectList } from "./projects";
import type { ScreenTestEntry } from "./screenTestStore";
import type { LoggedTake } from "./takeLog";

/** What to change on a cast member. Fields left out stay as they are. */
export type MemberChange = {
  set?: Partial<Omit<StoredCastMember, "id" | "candidates">>;
  // One entry at a time, never the whole list, so parallel adds can't undo each other.
  addCandidates?: string[];
  removeCandidates?: string[];
};

/**
 * Where records are kept: projects, cast, takes and screen tests. Media files
 * are not part of it (see mediaStore.ts). Every change is applied to the
 * record as it is when the write happens and touches only what it names, so
 * two changes at once both survive.
 */
export interface RecordStorage {
  /** Creates the Default project on first use. */
  listProjects(): Promise<ProjectList>;
  /** Creates a project and makes it active. Fails if the name is taken. */
  createProject(name: string): Promise<Project>;
  /** Fails if another project has the name. */
  renameProject(id: string, name: string): Promise<Project>;
  setActiveProject(id: string): Promise<Project>;
  /** Removes the project and every record in it; the last one is replaced by a new Default. */
  deleteProject(id: string): Promise<ProjectList>;

  getRoster(projectId: string): Promise<StoredCastMember[]>;
  addMember(projectId: string, member: StoredCastMember): Promise<void>;
  /** Makes the whole change in one write and returns the member after it. */
  updateMember(projectId: string, id: string, change: MemberChange): Promise<StoredCastMember>;
  removeMember(projectId: string, id: string): Promise<void>;

  /** Numbers the take within its project and saves it. */
  addTake(take: Omit<LoggedTake, "takeNumber">): Promise<void>;
  getTake(id: string): Promise<LoggedTake>;
  updateTake(id: string, fields: Partial<Omit<LoggedTake, "id">>): Promise<void>;
  /** Oldest first. */
  listTakesByProject(projectId: string): Promise<LoggedTake[]>;

  listScreenTests(projectId: string): Promise<ScreenTestEntry[]>;
  addScreenTest(projectId: string, entry: ScreenTestEntry): Promise<void>;
}

export class ProjectNotFoundError extends Error {
  constructor(id: string) {
    super(`Project ${id} not found`);
  }
}

export class CastMemberNotFoundError extends Error {
  constructor(id: string) { super(`Cast member ${id} not found`); }
}
