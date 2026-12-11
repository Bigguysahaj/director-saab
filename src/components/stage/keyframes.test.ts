import { describe, expect, it } from "vitest";
import { deleteKeyframeNear, interpolateTransform, objectAfterKeyframeDelete, objectAfterPoseEdit, upsertKeyframe } from "./keyframes";
import { DEFAULT_POSE, type Keyframe, type SceneObject } from "./types";
const frames: Keyframe[] = [
  { time: 0, position: [0, 0, 0], rotation: [0, 0, 0] },
  { time: 2, position: [2, 4, 6], rotation: [0.2, 0.4, 0.6] },
];
it("interpolates and holds the ends without modifying input order", () => {
  const reversed = [...frames].reverse();
  expect(interpolateTransform(reversed, 1)?.position).toEqual([1, 2, 3]);
  expect(reversed[0].time).toBe(2);
  expect(interpolateTransform(frames, -1)?.position).toEqual(frames[0].position);
  expect(interpolateTransform(frames, 3)?.position).toEqual(frames[1].position);
  expect(interpolateTransform([], 1)).toBeNull();
});
it("snaps and replaces a nearby keyframe without duplicate timestamps", () => {
  const result = upsertKeyframe(frames, 2.01, [5, 5, 5], [0, 0, 0]);
  expect(result).toHaveLength(2); expect(result[1].position).toEqual([5, 5, 5]);
  expect(frames[1].position).toEqual([2, 4, 6]);
});
it("deletes only a keyframe within the selection tolerance", () => {
  expect(deleteKeyframeNear(frames, 1).removed).toBeNull();
  expect(deleteKeyframeNear(frames, 2.01).keyframes).toEqual([frames[0]]);
});

const figure = (keyframes?: Keyframe[]): SceneObject => ({
  id: 9,
  kind: "mannequin",
  position: [9, 9, 9],
  rotation: [1, 1, 1],
  pose: DEFAULT_POSE,
  keyframes,
});

describe("objectAfterKeyframeDelete", () => {
  it("freezes on the last key and keeps that pose, without touching the original", () => {
    const pose = { ...DEFAULT_POSE, head: [0.2, 0, 0] as [number, number, number] };
    const object = figure([{ time: 1.2, position: [1, 2, 3], rotation: [0.1, 0.2, 0.3], pose }]);

    const next = objectAfterKeyframeDelete(object, 1.2);

    expect(next).toMatchObject({ keyframes: undefined, position: [1, 2, 3], rotation: [0.1, 0.2, 0.3] });
    expect(next?.pose?.head).toEqual([0.2, 0, 0]);
    expect(next?.pose).not.toBe(pose);
    pose.head[0] = 1;
    expect(next?.pose?.head[0]).toBe(0.2);
    expect(object.position).toEqual([9, 9, 9]);
    expect(object.keyframes).toHaveLength(1);
  });

  it("keeps a remaining position key and copies the pose only when it was the last one", () => {
    const bent = { ...DEFAULT_POSE, spine: [0.6, 0, 0] as [number, number, number] };
    const object = figure([
      { time: 0, position: [0, 0, 0], rotation: [0, 0, 0] },
      { time: 4, position: [4, 0, 0], rotation: [0, 1, 0], pose: bent },
    ]);

    const next = objectAfterKeyframeDelete(object, 4);

    expect(next?.keyframes).toEqual([object.keyframes![0]]);
    expect(next?.position).toEqual([9, 9, 9]);
    expect(next?.pose?.spine).toEqual([0.6, 0, 0]);
    expect(object.pose).toBe(DEFAULT_POSE);
  });

  it("leaves the static pose alone while another pose key remains", () => {
    const object = figure([
      { time: 0, position: [0, 0, 0], rotation: [0, 0, 0], pose: { ...DEFAULT_POSE, spine: [0.2, 0, 0] } },
      { time: 4, position: [4, 0, 0], rotation: [0, 0, 0], pose: DEFAULT_POSE },
    ]);

    const next = objectAfterKeyframeDelete(object, 4);

    expect(next?.keyframes).toHaveLength(1);
    expect(next?.pose).toBe(DEFAULT_POSE);
    expect(next?.position).toEqual([9, 9, 9]);
  });

  it("returns null when no key is close enough", () => {
    const object = figure([{ time: 0, position: [0, 0, 0], rotation: [0, 0, 0] }]);
    expect(objectAfterKeyframeDelete(object, 1)).toBeNull();
    expect(objectAfterKeyframeDelete(figure(), 0)).toBeNull();
  });
});

describe("objectAfterPoseEdit", () => {
  it("writes the static pose when no key carries one", () => {
    const object = figure([{ time: 0, position: [1, 0, 0], rotation: [0, 0, 0] }]);

    const next = objectAfterPoseEdit(object, 0, (pose) => ({ ...pose, head: [0.4, 0, 0] }));

    expect(next.keyframes).toBe(object.keyframes);
    expect(next.pose?.head).toEqual([0.4, 0, 0]);
    expect(next.position).toEqual([9, 9, 9]);
  });

  it("keys the edit at the playhead and leaves the stored pose and the move untouched", () => {
    const start = { ...DEFAULT_POSE, spine: [0, 0, 0] as [number, number, number] };
    const object = figure([
      { time: 0, position: [0, 0, 0], rotation: [0, 0, 0], pose: start },
      { time: 4, position: [4, 0, 0], rotation: [0, 1, 0], pose: DEFAULT_POSE },
    ]);

    const next = objectAfterPoseEdit(object, 2, (pose) => {
      pose.spine[0] = 9;
      return pose;
    });

    expect(start.spine[0]).toBe(0);
    expect(object.keyframes).toHaveLength(2);
    expect(object.position).toEqual([9, 9, 9]);
    expect(next.position).toEqual([9, 9, 9]);
    expect(next.keyframes?.map((k) => k.time)).toEqual([0, 2, 4]);
    expect(next.keyframes?.[1].position).toEqual([2, 0, 0]);
    expect(next.keyframes?.[1].rotation).toEqual([0, 0.5, 0]);
    expect(next.keyframes?.[1].pose?.spine[0]).toBe(9);
    expect(next.keyframes?.[0].pose?.spine[0]).toBe(0);
  });

  it("replaces a key near the playhead instead of adding another stop", () => {
    const object = figure([
      { time: 0, position: [0, 0, 0], rotation: [0, 0, 0], pose: DEFAULT_POSE },
      { time: 2, position: [2, 0, 0], rotation: [0, 0, 0], pose: DEFAULT_POSE },
    ]);

    const next = objectAfterPoseEdit(object, 2.04, (pose) => ({ ...pose, head: [0.3, 0, 0] }));

    expect(next.keyframes).toHaveLength(2);
    expect(next.keyframes?.[1].time).toBe(2);
    expect(next.keyframes?.[1].position).toEqual([2, 0, 0]);
    expect(next.keyframes?.[1].pose?.head).toEqual([0.3, 0, 0]);
  });
});
