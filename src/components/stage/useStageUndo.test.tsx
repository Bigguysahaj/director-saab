import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { SceneObject } from "./types";
import { useStageUndo } from "./useStageUndo";

const box = (id: number, x = 0): SceneObject => ({ id, kind: "box", position: [x, 0, 0], rotation: [0, 0, 0] });

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** A stage holding box 1, with box 2 added as one recorded edit. */
function setup() {
  const { result } = renderHook(() => useStageUndo(() => [box(1)]));
  fireEvent.pointerDown(window);
  act(() => result.current.edit((prev) => [...prev, box(2)]));
  return { result, ids: () => result.current.objects.map((o) => o.id) };
}

function focusedInput(type: string) {
  const input = document.createElement("input");
  input.type = type;
  document.body.append(input);
  input.focus();
  return input;
}

const UNDO = [{ key: "z", ctrlKey: true }, { key: "z", metaKey: true }];
const REDO = [{ key: "Z", ctrlKey: true, shiftKey: true }, { key: "Z", metaKey: true, shiftKey: true }, { key: "y", ctrlKey: true }];

it("Ctrl+Z restores previous objects; ignored when typing in an input", () => {
  for (const combo of UNDO) {
    const { ids } = setup();
    fireEvent.keyDown(focusedInput("number"), combo);
    expect(ids()).toEqual([1, 2]);
    fireEvent.keyDown(window, combo);
    expect(ids()).toEqual([1]);
    cleanup();
  }
});

it("Ctrl+Shift+Z / Ctrl+Y re-apply an undone edit; ignored when typing in an input", () => {
  for (const combo of REDO) {
    const { ids } = setup();
    fireEvent.keyDown(window, UNDO[0]);
    fireEvent.keyDown(focusedInput("text"), combo);
    expect(ids()).toEqual([1]);
    fireEvent.keyDown(window, combo);
    expect(ids()).toEqual([1, 2]);
    cleanup();
  }
});

it("one press is one step, and an edit that changes nothing is none", () => {
  const { result } = setup();
  const moveTo = (x: number) => act(() => result.current.edit((prev) => prev.map((o) => (o.id === 1 ? box(1, x) : o))));
  // Two drags of several frames each, then a press that moves nothing.
  for (const frames of [[1, 2, 3], [4, 5]]) {
    fireEvent.pointerDown(window);
    frames.forEach(moveTo);
  }
  fireEvent.pointerDown(window);
  moveTo(5);

  const xs = [0, 1, 2].map(() => {
    // A focused slider isn't text entry, so undo still works right after using it.
    fireEvent.keyDown(focusedInput("range"), UNDO[0]);
    return result.current.objects.map((o) => o.position[0]);
  });
  expect(xs).toEqual([[3, 0], [0, 0], [0]]);
});
