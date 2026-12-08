import * as THREE from "three";

/** Lens and move rates for the held camera controls. Dolly zoom stays in
 * StageScene; these cover optical zoom, pan, tilt, roll, and whip pan. */
export const MIN_FOV = 8;
export const MAX_FOV = 100;

export const MOVE_RATES = {
  "dolly-zoom-in": 2,
  "dolly-zoom-out": 2,
  "zoom-in": 14,
  "zoom-out": 14,
  "pan-left": 24,
  "pan-right": 24,
  "pan-top": 24,
  "pan-bottom": 24,
  "roll-left": 24,
  "roll-right": 24,
} as const;

export const WHIP_PAN_ANGLE_DEG = 45;

type ZoomKind = "zoom-in" | "zoom-out";
type YawKind = "pan-left" | "pan-right";
type PitchKind = "pan-top" | "pan-bottom";
type RollKind = "roll-left" | "roll-right";
type WhipPanKind = "whip-pan-left" | "whip-pan-right";

/** Optical zoom only. FOV is degrees; zoom-in narrows it. */
export function stepFov(fov: number, kind: ZoomKind, rate: number, delta: number): number {
  const sign = kind === "zoom-in" ? -1 : 1;
  return THREE.MathUtils.clamp(fov + sign * rate * delta, MIN_FOV, MAX_FOV);
}

/** Yaw, in radians. Pan-right increases rotation.y; pan-left decreases it. */
export function stepYaw(yaw: number, kind: YawKind, rate: number, delta: number): number {
  const sign = kind === "pan-right" ? 1 : -1;
  return yaw + sign * THREE.MathUtils.degToRad(rate * delta);
}

/** Local pitch, in radians. Pan-top increases rotation.x; pan-bottom decreases it. */
export function stepPitch(pitch: number, kind: PitchKind, rate: number, delta: number): number {
  const sign = kind === "pan-top" ? 1 : -1;
  return pitch + sign * THREE.MathUtils.degToRad(rate * delta);
}

/** Local roll, in radians. Roll-right increases rotation.z; roll-left decreases it. */
export function stepRoll(roll: number, kind: RollKind, rate: number, delta: number): number {
  const sign = kind === "roll-right" ? 1 : -1;
  return roll + sign * THREE.MathUtils.degToRad(rate * delta);
}

/** One-shot pan target, 45° off the yaw the whip started from. */
export function whipPanTarget(yaw: number, kind: WhipPanKind): number {
  const sign = kind === "whip-pan-right" ? 1 : -1;
  return yaw + sign * THREE.MathUtils.degToRad(WHIP_PAN_ANGLE_DEG);
}

/** Longest step a stalled frame may ask the timeline to take. */
export function frameDelta(delta: number, duration: number): number {
  return Math.min(delta, duration);
}

/** Next playhead. Reaching `duration` is what stops a recorded take. */
export function advancePlayhead(playhead: number, delta: number, duration: number): number {
  return Math.min(playhead + delta, duration);
}
