import { expect, it } from "vitest";
import { applyCameraMove, deleteKeyframeNear, interpolateTransform, upsertKeyframe } from "./keyframes";
import type { Keyframe } from "./types";
const frames: Keyframe[] = [
  { time: 0, position: [0, 0, 0], rotation: [0, 0, 0] },
  { time: 2, position: [2, 4, 6], rotation: [0.2, 0.4, 0.6] },
];
it("interpolates and holds the ends without modifying input order", () => {
  const reversed = [...frames].reverse();
  expect(interpolateTransform(reversed, 1)?.position).toEqual([1, 2, 3]);
  expect(interpolateTransform(reversed, 1)?.rotation).toEqual([0.1, 0.2, 0.3]);
  expect(reversed[0].time).toBe(2);
  expect(interpolateTransform(frames, -1)?.position).toEqual(frames[0].position);
  expect(interpolateTransform(frames, 3)?.position).toEqual(frames[1].position);
  expect(interpolateTransform([], 1)).toBeNull();
});
it("snaps and replaces a nearby keyframe without duplicate timestamps", () => {
  const result = upsertKeyframe(frames, 2.01, [5, 5, 5], [0, 0, 0]);
  expect(result).toHaveLength(2); expect(result[1].position).toEqual([5, 5, 5]);
  expect(frames[1].position).toEqual([2, 4, 6]);
  const grid = upsertKeyframe([{ time: 1.1, position: [0, 0, 0], rotation: [0, 0, 0] }], 1.16, [1, 0, 0], [0, 0, 0]);
  expect(grid.map((k) => k.time)).toEqual([1.1, 1.2]);
  const replaced = upsertKeyframe(grid, 1.14, [9, 0, 0], [0, 0, 0]);
  expect(replaced.map((k) => k.time)).toEqual([1.1, 1.2]);
  expect(replaced[0].position).toEqual([9, 0, 0]);
});
it("deletes only a keyframe within the selection tolerance", () => {
  expect(deleteKeyframeNear(frames, 1).removed).toBeNull();
  expect(deleteKeyframeNear(frames, 2.01).keyframes).toEqual([frames[0]]);
});

it("saves a camera move as a keyframe at the playhead when the camera is keyframed", () => {
  const cam = { id: 1, kind: "camera" as const, position: [9, 9, 9] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], fov: 50, keyframes: frames };
  const moved = applyCameraMove(cam, [5, 5, 5], [0.1, 0.2, 0.3], 40, 1);
  expect(moved.position).toEqual([9, 9, 9]);
  expect(moved.fov).toBe(40);
  expect(interpolateTransform(moved.keyframes, 1)?.position).toEqual([5, 5, 5]);
  expect(moved.keyframes).toHaveLength(3);
});

it("writes the base transform when the camera has no keyframes", () => {
  const cam = { id: 1, kind: "camera" as const, position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], fov: 50 };
  const moved = applyCameraMove(cam, [5, 5, 5], [0, 0, 0], 40, 1);
  expect(moved).toMatchObject({ position: [5, 5, 5], fov: 40 });
  expect(moved.keyframes).toBeUndefined();
});
