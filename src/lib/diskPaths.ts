import "server-only";
import path from "node:path";
import { dataRoot } from "./dataRoot";
import { PROJECT_RE } from "./mediaStore";

/** Where each project and take lives under the data folder, for records and media files alike. */

export const DEFAULT_PROJECT_ID = "default";

export function projectsRoot(): string {
  return path.join(dataRoot(), "projects");
}

/** The project's folder; throws on any id that could step outside projects/. */
export function projectDir(id: string): string {
  if (!PROJECT_RE.test(id)) throw new Error(`Invalid project id: ${id}`);
  return path.join(projectsRoot(), id);
}

export function castDir(projectId: string): string {
  return path.join(projectDir(projectId), "cast");
}

/**
 * The project's Screen Test folder. Default keeps the one from before screen
 * tests were per project (.data/screen-test/), so its history carries over.
 */
export function screenTestDir(id: string): string {
  return path.join(id === DEFAULT_PROJECT_ID ? dataRoot() : projectDir(id), "screen-test");
}

const TAKE_ID_RE = /^[A-Za-z0-9_-]+$/;

export function takeDir(id: string): string {
  if (!TAKE_ID_RE.test(id)) throw new Error(`Invalid take id: ${id}`);
  return path.join(dataRoot(), "takes", id);
}
