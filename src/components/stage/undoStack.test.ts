import { expect, it } from "vitest";
import { createUndoStack } from "./undoStack";

it("undo: returns previous snapshots in LIFO order", () => {
  const stack = createUndoStack<string>();
  for (const s of ["A", "B", "C"]) stack.push(s);
  expect(stack.undo("D")).toBe("C");
  expect(stack.undo("C")).toBe("B");
  expect(stack.undo("B")).toBe("A");
  expect(stack.undo("A")).toBeUndefined();
});

it("undo: caps history and drops oldest", () => {
  const stack = createUndoStack<number>(3);
  for (let i = 0; i < 8; i++) stack.push(i);
  expect([stack.undo(8), stack.undo(7), stack.undo(6), stack.undo(5)]).toEqual([7, 6, 5, undefined]);
});

it("redo: re-applies undone snapshots in order", () => {
  const stack = createUndoStack<string>();
  stack.push("A");
  stack.push("B");
  stack.undo("C");
  stack.undo("B");
  expect(stack.redo("A")).toBe("B");
  expect(stack.redo("B")).toBe("C");
  expect(stack.redo("C")).toBeUndefined();
});

it("redo: a new edit clears redo history", () => {
  const stack = createUndoStack<string>();
  stack.push("A");
  stack.undo("B");
  stack.push("A");
  expect(stack.redo("D")).toBeUndefined();
});
