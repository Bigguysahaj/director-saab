import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { POSE_LIBRARY_KEY, saveLibrary, type PoseAsset } from "./library";
import { resolvePose } from "./model";
import { POSE_LIBRARY_CHANGED, usePoseLibrary } from "./usePoseLibrary";

const wave: PoseAsset = { id: "wave", name: "Wave", pose: resolvePose({ rightArm: [0, 0, 1] }) };

beforeEach(() => localStorage.clear());

describe("usePoseLibrary", () => {
  it("starts empty and picks up a library saved in this tab", () => {
    const { result } = renderHook(() => usePoseLibrary());
    expect(result.current).toEqual({ saved: [], ready: true, error: "" });

    act(() => {
      saveLibrary(localStorage, [wave]);
      window.dispatchEvent(new Event(POSE_LIBRARY_CHANGED));
    });

    expect(result.current).toEqual({ saved: [wave], ready: true, error: "" });
  });

  it("reports a corrupt library without replacing what is stored", () => {
    localStorage.setItem(POSE_LIBRARY_KEY, "{");
    const { result } = renderHook(() => usePoseLibrary());

    expect(result.current.saved).toEqual([]);
    expect(result.current.ready).toBe(false);
    expect(result.current.error).toMatch(/could not be read/);
    expect(localStorage.getItem(POSE_LIBRARY_KEY)).toBe("{");
  });
});
