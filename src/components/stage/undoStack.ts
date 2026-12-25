const UNDO_LIMIT = 100;

/** Bounded undo/redo history of whole snapshots. `undo`/`redo` take the
 * current state (kept for the opposite direction) and return the one to
 * restore, or undefined when there is nothing left. */
export function createUndoStack<T>(limit = UNDO_LIMIT) {
  const past: T[] = [];
  const future: T[] = [];
  const move = (from: T[], to: T[], current: T): T | undefined => {
    if (from.length === 0) return undefined;
    to.push(current);
    return from.pop();
  };
  return {
    /** Records the state from just before a new edit. */
    push(snapshot: T) {
      past.push(snapshot);
      if (past.length > limit) past.shift();
      future.length = 0;
    },
    undo: (current: T) => move(past, future, current),
    redo: (current: T) => move(future, past, current),
  };
}
