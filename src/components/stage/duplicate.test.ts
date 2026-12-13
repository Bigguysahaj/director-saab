import { describe, expect, it } from "vitest";
import { resolvePose } from "../../lib/poses/model";
import { duplicateSceneObject } from "./duplicate";
import type { SceneObject } from "./types";

const box: SceneObject = {
  id: 4,
  kind: "box",
  position: [1, 0.4, 2],
  rotation: [0, 0.3, 0],
  color: "#c65d3b",
  size: 0.8,
  length: 1.2,
  breadth: 0.5,
  keyframes: [
    { time: 0, position: [1, 0.4, 2], rotation: [0, 0, 0] },
    { time: 4, position: [2, 0.4, 2], rotation: [0, 1, 0] },
  ],
};

describe("duplicateSceneObject", () => {
  it("copies a prop under a new id and leaves the original in place", () => {
    const copy = duplicateSceneObject(box, 1000);
    expect(copy.id).toBe(1000);
    expect(box.id).toBe(4);
    expect(copy).toMatchObject({
      kind: "box",
      color: "#c65d3b",
      size: 0.8,
      length: 1.2,
      breadth: 0.5,
      position: [1, 0.4, 2],
      rotation: [0, 0.3, 0],
    });
    expect(copy.keyframes?.map((k) => k.time)).toEqual([0, 4]);
  });

  it("does not share position, rotation, or keyframe arrays with the source", () => {
    const copy = duplicateSceneObject(box, 1001);
    copy.position[0] = 9;
    copy.rotation[1] = 9;
    copy.keyframes![1].position[0] = 9;
    copy.keyframes!.push({ time: 8, position: [0, 0, 0], rotation: [0, 0, 0] });

    expect(box.position).toEqual([1, 0.4, 2]);
    expect(box.rotation).toEqual([0, 0.3, 0]);
    expect(box.keyframes).toHaveLength(2);
    expect(box.keyframes![1].position).toEqual([2, 0.4, 2]);
  });

  it("copies a mannequin pose without sharing joint rotations", () => {
    const source: SceneObject = {
      id: 7,
      kind: "mannequin",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      pose: resolvePose({ head: [0.2, 0, 0] }),
      keyframes: [{ time: 1, position: [0, 0, 0], rotation: [0, 0, 0], pose: resolvePose({ spine: [0.4, 0, 0] }) }],
    };
    const copy = duplicateSceneObject(source, 1002);
    copy.pose!.head[0] = 1;
    copy.keyframes![0].pose!.spine[0] = 1;

    expect(source.pose!.head).toEqual([0.2, 0, 0]);
    expect(source.keyframes![0].pose!.spine).toEqual([0.4, 0, 0]);
    expect(copy.castId).toBeUndefined();
  });
});
