import "server-only";

// The last change queued per file, so two changes at once take turns.
const queue = new Map<string, Promise<unknown>>();

/** Runs `work` once every earlier change queued under `key` has finished. */
export function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const turn = (queue.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
  queue.set(key, turn);
  const done = () => {
    if (queue.get(key) === turn) queue.delete(key);
  };
  turn.then(done, done);
  return turn;
}
