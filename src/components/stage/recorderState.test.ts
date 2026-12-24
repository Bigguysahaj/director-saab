import { describe, expect, it } from "vitest";
import { IDLE, recorderReducer, type RecorderState } from "./recorderState";

describe("recorder state (ENG-069)", () => {
  it("starts idle", () => {
    expect(IDLE).toEqual({ phase: "idle" });
  });

  it("walks idle -> arming -> recording -> idle, carrying mode and autoEntered", () => {
    let s: RecorderState = IDLE;
    s = recorderReducer(s, { type: "arm", mode: "take", autoEntered: true });
    expect(s).toEqual({ phase: "arming", mode: "take", autoEntered: true });
    s = recorderReducer(s, { type: "start" });
    expect(s).toEqual({ phase: "recording", mode: "take", autoEntered: true });
    s = recorderReducer(s, { type: "finish" });
    expect(s).toEqual(IDLE);
  });

  it("ignores a second arm while arming or recording (no double start)", () => {
    const arming = recorderReducer(IDLE, { type: "arm", mode: "clip", autoEntered: false });
    expect(recorderReducer(arming, { type: "arm", mode: "take", autoEntered: true })).toBe(arming);
    const rec = recorderReducer(arming, { type: "start" });
    expect(recorderReducer(rec, { type: "arm", mode: "clip", autoEntered: false })).toBe(rec);
  });

  it("start only applies while arming; finish aborts arming", () => {
    expect(recorderReducer(IDLE, { type: "start" })).toBe(IDLE);
    const arming = recorderReducer(IDLE, { type: "arm", mode: "clip", autoEntered: false });
    expect(recorderReducer(arming, { type: "finish" })).toEqual(IDLE);
  });
});
