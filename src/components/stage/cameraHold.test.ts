import { describe, expect, it } from "vitest";
import {
  MAX_FOV,
  MIN_FOV,
  MOVE_RATES,
  advancePlayhead,
  frameDelta,
  stepFov,
  stepPitch,
  stepRoll,
  stepYaw,
  whipPanTarget,
} from "./cameraHold";

const deg = (degrees: number) => (degrees * Math.PI) / 180;

describe("held camera moves", () => {
  it("zooms in degrees and stops at the lens limits", () => {
    const rate = MOVE_RATES["zoom-in"];
    expect(rate).toBe(MOVE_RATES["zoom-out"]);
    expect(stepFov(40, "zoom-in", rate, 1)).toBe(26);
    expect(stepFov(40, "zoom-out", rate, 0.5)).toBe(47);
    expect(stepFov(10, "zoom-in", rate, 1)).toBe(MIN_FOV);
    expect(stepFov(MIN_FOV, "zoom-in", rate, 1)).toBe(MIN_FOV);
    expect(stepFov(95, "zoom-out", rate, 1)).toBe(MAX_FOV);
    expect(stepFov(MAX_FOV, "zoom-out", rate, 1)).toBe(MAX_FOV);
    expect(stepFov(40, "zoom-in", rate, 0)).toBe(40);
  });

  it("pans, tilts, and rolls in the labeled direction", () => {
    const rate = MOVE_RATES["pan-right"];
    expect(rate).toBe(24);
    expect(MOVE_RATES["pan-left"]).toBe(rate);
    expect(MOVE_RATES["pan-top"]).toBe(rate);
    expect(MOVE_RATES["roll-right"]).toBe(rate);
    // Half a second at 24°/s is 12°, applied in radians on top of the current angle.
    expect(stepYaw(0.2, "pan-right", rate, 0.5)).toBeCloseTo(0.2 + deg(12));
    expect(stepYaw(0.2, "pan-left", rate, 0.5)).toBeCloseTo(0.2 - deg(12));
    expect(stepPitch(0.1, "pan-top", rate, 0.5)).toBeCloseTo(0.1 + deg(12));
    expect(stepPitch(0.1, "pan-bottom", rate, 0.5)).toBeCloseTo(0.1 - deg(12));
    expect(stepRoll(-0.3, "roll-right", rate, 0.5)).toBeCloseTo(-0.3 + deg(12));
    expect(stepRoll(-0.3, "roll-left", rate, 0.5)).toBeCloseTo(-0.3 - deg(12));
  });

  it("aims a whip pan 45 degrees off the yaw it started from", () => {
    expect(whipPanTarget(0.4, "whip-pan-right")).toBeCloseTo(0.4 + deg(45));
    expect(whipPanTarget(-0.2, "whip-pan-left")).toBeCloseTo(-0.2 - deg(45));
  });
});

describe("timeline playback", () => {
  it("steps the playhead and stops at the end, including after a stalled frame", () => {
    expect(frameDelta(0.016, 8)).toBeCloseTo(0.016);
    expect(frameDelta(30, 8)).toBe(8);
    expect(advancePlayhead(3, 0.4, 8)).toBeCloseTo(3.4);
    expect(advancePlayhead(7.6, 0.5, 8)).toBe(8);
    expect(advancePlayhead(8, 0.2, 8)).toBe(8);
    expect(advancePlayhead(0, frameDelta(30, 8), 8)).toBe(8);
  });
});
