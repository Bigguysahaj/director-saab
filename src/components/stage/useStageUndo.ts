import { useCallback, useEffect, useRef, useState } from "react";
import type { SceneObject } from "./types";
import { createUndoStack } from "./undoStack";

const MODIFIERS = ["Control", "Shift", "Meta", "Alt"];

/** Fields with their own text undo. Sliders and checkboxes keep focus after
 * use but have none, so the stage's undo still applies there. */
function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !["range", "checkbox"].includes(target.type);
  return target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable;
}

/** Owns the stage's objects and their undo history. Every change goes through
 * `edit`; Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z and Ctrl+Y redo.
 *
 * All edits made during one press (pointer or key) are one step, so a gizmo or
 * slider drag that writes every frame undoes in one go. */
export function useStageUndo(initial: () => SceneObject[]) {
  const [objects, setObjects] = useState(initial);
  // Latest objects, ahead of the render, for edits made between two renders.
  const latest = useRef(objects);
  const stack = useRef(createUndoStack<SceneObject[]>());
  const press = useRef(0);
  const recordedPress = useRef(-1);

  const edit = useCallback((update: (prev: SceneObject[]) => SceneObject[]) => {
    const prev = latest.current;
    const next = update(prev);
    if (JSON.stringify(next) === JSON.stringify(prev)) return;
    if (recordedPress.current !== press.current) {
      stack.current.push(prev);
      recordedPress.current = press.current;
    }
    latest.current = next;
    setObjects(next);
  }, []);

  useEffect(() => {
    const onPress = () => {
      press.current++;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // A modifier pressed mid-drag must not split the drag in two.
      if (!e.repeat && !MODIFIERS.includes(e.key)) onPress();
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTextEntry(e.target)) return;
      const key = e.key.toLowerCase();
      const redo = (key === "z" && e.shiftKey) || (key === "y" && e.ctrlKey && !e.shiftKey);
      if (!redo && key !== "z") return;
      e.preventDefault();
      const restored = redo ? stack.current.redo(latest.current) : stack.current.undo(latest.current);
      if (!restored) return;
      recordedPress.current = -1;
      latest.current = restored;
      setObjects(restored);
    };
    // Capture phase: a press has to count before the handlers that edit on it.
    // `click` covers buttons activated without a pointer (assistive tech).
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("click", onPress, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("click", onPress, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  return { objects, edit };
}
