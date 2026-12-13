import type { SceneObject } from "./types";

/** A ctrl-drag copy. The clone keeps the source's size, keys, and pose, but
 * none of its arrays: a later drag or key edit on one must not move the other. */
export function duplicateSceneObject(source: SceneObject, id: number): SceneObject {
  const copy = structuredClone(source);
  copy.id = id;
  return copy;
}
