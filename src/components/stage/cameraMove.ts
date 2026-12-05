import * as THREE from "three";

/**
 * Dolly zoom (the Vertigo / trombone move). Apparent size of the focus point
 * is proportional to 1 / (distance · tan(fov/2)), so `k` is fixed when the
 * move starts and fov is solved from the new distance.
 *
 * The camera must travel along the line through the focus, not along its
 * facing direction. The lens is almost never aimed exactly at the focus;
 * sliding along facing lets the camera pass the closest point on that ray,
 * after which "dolly in" increases distance while the loop keeps pushing —
 * a runaway on a long hold.
 */
export const MIN_FOV = 8;
export const MAX_FOV = 100;
export const MIN_DOLLY_DIST = 0.5;
export const MAX_DOLLY_DIST = 10;
export const WHIP_DOLLY_FACTOR = 2;

export function apparentSizeConstant(distance: number, fovDeg: number): number {
  return distance * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
}

export function fovForApparentSize(k: number, distance: number): number {
  return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(k / distance)), MIN_FOV, MAX_FOV);
}

export function nextDollyDistance(distance: number, kind: "in" | "out", rate: number, delta: number): number {
  const sign = kind === "in" ? -1 : 1;
  return THREE.MathUtils.clamp(distance + sign * rate * delta, MIN_DOLLY_DIST, MAX_DOLLY_DIST);
}

/** Moves `position` along the focus line. `dir` is a scratch vector so the per-frame path allocates nothing. */
export function stepDollyTowardFocus(
  position: THREE.Vector3,
  focus: THREE.Vector3,
  dir: THREE.Vector3,
  kind: "in" | "out",
  rate: number,
  delta: number,
): number {
  const dist = position.distanceTo(focus);
  const newDist = nextDollyDistance(dist, kind, rate, delta);
  dir.subVectors(focus, position).normalize();
  position.addScaledVector(dir, dist - newDist);
  return newDist;
}

/** Whip-in halves the distance to the focus; whip-out doubles it. Both stop at the dolly limits. */
export function whipDollyDistance(distance: number, kind: "in" | "out"): number {
  const factor = kind === "in" ? 1 / WHIP_DOLLY_FACTOR : WHIP_DOLLY_FACTOR;
  return THREE.MathUtils.clamp(distance * factor, MIN_DOLLY_DIST, MAX_DOLLY_DIST);
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
