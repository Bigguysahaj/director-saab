import "server-only";
import { stat } from "node:fs/promises";
import { dataRoot } from "./dataRoot";
import { projectDir, screenTestDir } from "./diskPaths";
import { mediaStore } from "./mediaStore";
import type { Project, ProjectList } from "./projects";
import { storage } from "./storage";
import { ProjectNotFoundError } from "./storageTypes";

export { dataRoot, projectDir, ProjectNotFoundError, screenTestDir };
export type { Project };

/**
 * The project list and which one is active, kept in storage.ts. The active
 * project is kept on the server rather than in the browser so /, /stage and
 * /audition all agree on it without passing it around.
 */

export async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false
  );
}

/** The first read creates the Default project. */
export async function listProjects(): Promise<ProjectList> {
  return storage().listProjects();
}

/** Creates a project and makes it the active one. */
export async function createProject(name: string): Promise<Project> {
  return storage().createProject(name);
}

export async function setActiveProject(id: string): Promise<Project> {
  return storage().setActiveProject(id);
}

/** Renames the label only, preserving paths and take references. */
export async function renameProject(id: string, name: string): Promise<Project> {
  return storage().renameProject(id, name);
}

/** Removes the project with its records and media, then selects a surviving project. */
export async function deleteProject(id: string): Promise<ProjectList> {
  await resolveProjectId(id);
  // Reference media is public by URL, so it goes first: if the store fails,
  // the delete fails with the project untouched and can be retried.
  await mediaStore().deleteAll(id);
  return storage().deleteProject(id);
}

/**
 * The project a request is about: the one named in ?project=, or the
 * active one when it's left out. Throws ProjectNotFoundError for an
 * unknown id.
 */
export async function resolveProjectId(requested: string | null): Promise<string> {
  const file = await listProjects();
  const id = requested ?? file.activeId;
  if (!file.projects.some((p) => p.id === id)) throw new ProjectNotFoundError(id);
  return id;
}

/** Runs a handler against the request's project, or answers 404 for an unknown one. */
export async function withProject(req: Request, handler: (projectId: string) => Promise<Response>): Promise<Response> {
  let projectId: string;
  try {
    projectId = await resolveProjectId(new URL(req.url).searchParams.get("project"));
  } catch (err) {
    if (err instanceof ProjectNotFoundError) return Response.json({ error: err.message }, { status: 404 });
    throw err;
  }
  return handler(projectId);
}
