import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  MAX_DOLLY_DIST,
  MAX_FOV,
  MIN_DOLLY_DIST,
  MIN_FOV,
  apparentSizeConstant,
  easeInOutCubic,
  fovForApparentSize,
  stepDollyTowardFocus,
  whipDollyDistance,
} from "./cameraMove";

const focus = new THREE.Vector3(0, 1, 0);

function offAxisCamera(distance: number) {
  // Sitting on +Z, but the lens looks along +X, not at the focus.
  const position = new THREE.Vector3(0, 1, distance);
  const facing = new THREE.Vector3(1, 0, 0);
  return { position, facing };
}

describe("dolly zoom", () => {
  it("moves along the focus line, not the camera's facing direction", () => {
    const { position, facing } = offAxisCamera(4);
    const start = position.clone();
    const dir = new THREE.Vector3();

    const next = stepDollyTowardFocus(position, focus, dir, "in", 2, 0.1);

    expect(next).toBeCloseTo(3.8);
    expect(position.distanceTo(focus)).toBeCloseTo(3.8);
    expect(position.x).toBeCloseTo(0);
    expect(position.y).toBeCloseTo(1);
    // A facing-direction slide would have walked +X and missed the focus ray.
    expect(position.clone().sub(start).dot(facing)).toBeCloseTo(0);
    const along = start.clone().sub(focus).normalize();
    const now = position.clone().sub(focus).normalize();
    expect(now.dot(along)).toBeCloseTo(1);
  });

  it("stops at the near limit and does not pass the focus on a long dolly in", () => {
    const { position } = offAxisCamera(1);
    const next = stepDollyTowardFocus(position, focus, new THREE.Vector3(), "in", 2, 10);

    expect(next).toBe(MIN_DOLLY_DIST);
    expect(position.distanceTo(focus)).toBeCloseTo(MIN_DOLLY_DIST);
    expect(position.z).toBeGreaterThan(focus.z);
    expect(position.x).toBeCloseTo(0);
  });

  it("stops at the far limit on a long dolly out", () => {
    const { position } = offAxisCamera(9);
    const next = stepDollyTowardFocus(position, focus, new THREE.Vector3(), "out", 2, 10);

    expect(next).toBe(MAX_DOLLY_DIST);
    expect(position.distanceTo(focus)).toBeCloseTo(MAX_DOLLY_DIST);
    expect(position.z).toBeCloseTo(MAX_DOLLY_DIST);
  });

  it("holds the focus at the same apparent size until fov hits its clamp", () => {
    const distance = 4;
    const fov = 40;
    const k = apparentSizeConstant(distance, fov);
    const closer = fovForApparentSize(k, 2);

    expect(apparentSizeConstant(2, closer)).toBeCloseTo(k);
    expect(closer).toBeGreaterThan(fov);
    expect(fovForApparentSize(0, distance)).toBe(MIN_FOV);
    expect(fovForApparentSize(1e9, MIN_DOLLY_DIST)).toBe(MAX_FOV);
  });

  it("halves or doubles whip distance and clamps both ends", () => {
    expect(whipDollyDistance(4, "in")).toBeCloseTo(2);
    expect(whipDollyDistance(0.6, "in")).toBe(MIN_DOLLY_DIST);
    expect(whipDollyDistance(3, "out")).toBeCloseTo(6);
    expect(whipDollyDistance(8, "out")).toBe(MAX_DOLLY_DIST);
  });
});

describe("easeInOutCubic", () => {
  it("starts and ends at rest and is slower than linear at the ends", () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
    expect(easeInOutCubic(0.25)).toBeLessThan(0.25);
    expect(easeInOutCubic(0.75)).toBeGreaterThan(0.75);
  });
});
