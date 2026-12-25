import { act, createElement } from "react";
import { createRoot, extend } from "@react-three/fiber";
import * as THREE from "three";
import { beforeAll, expect, it, vi } from "vitest";
import { SceneContents } from "@/components/stage/SceneContents";
import type { SceneObject } from "@/components/stage/types";
import { resolvePose, type JointKey } from "./poses/model";
import { stageFrames } from "./stageFrames";
import { projectStageKeypoints } from "./stageKeypoints";

const ASPECT = 9 / 16;
const clip = { seconds: 8, aspect: ASPECT };
const spec = (objects: SceneObject[]) => ({ schema: "director-stage-scene/v1", objects });

beforeAll(() => {
  extend(THREE as unknown as Parameters<typeof extend>[0]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

/** What the photo export saves for these moments: the real /stage scene is
 * mounted (only the drawing is stubbed) and its live joints and camera are read. */
async function photoExports(objects: SceneObject[], times: number[]) {
  const joints = new Map<number, Partial<Record<JointKey, THREE.Object3D>>>();
  const camera: { current: THREE.PerspectiveCamera | null } = { current: null };
  const root = createRoot(document.createElement("canvas"));
  const gl = { render() {}, setPixelRatio() {}, setSize() {}, dispose() {}, shadowMap: {}, xr: { addEventListener() {}, removeEventListener() {} } };
  await root.configure({ gl: gl as unknown as THREE.WebGLRenderer, frameloop: "never", size: { width: 900, height: 1600, top: 0, left: 0 } });
  const noop = () => {};
  const photos = [];
  for (const playheadTime of times) {
    await act(async () => {
      root.render(createElement(SceneContents, {
        objects, playheadTime, selectedId: null, onSelect: noop, objRef: noop,
        lookingThroughId: objects.find((o) => o.kind === "camera")!.id, cameraRef: camera,
        poseModeId: null, activeJoint: null, onSelectJoint: noop, backdrop: { kind: "plain" as const },
        jointRef: (id, joint, obj) => {
          if (obj) joints.set(id, { ...joints.get(id), [joint]: obj });
        },
      }));
    });
    const cam = camera.current!;
    cam.updateWorldMatrix(true, false);
    const mannequins = objects.filter((o) => o.kind === "mannequin").map((o) => ({ color: o.color ?? "", castId: o.castId, joints: joints.get(o.id)! }));
    photos.push(projectStageKeypoints(cam, mannequins, [900, 1600]));
  }
  await act(async () => root.unmount());
  return photos;
}

it("gives every frame its own camera and joints", async () => {
  const objects: SceneObject[] = [
    { id: 8, kind: "camera", position: [9, 9, 9], rotation: [0, 0, 0], fov: 40, keyframes: [
      { time: 0, position: [-0.6, 1.5, 6], rotation: [-0.05, -0.1, 0.02] },
      { time: 4, position: [0.8, 1.2, 4.5], rotation: [0.02, 0.15, 0] },
    ] },
    { id: 9, kind: "mannequin", position: [0, 0, 0], rotation: [0, 0, 0], castId: "asha", keyframes: [
      { time: 0, position: [-0.4, 0, 0], rotation: [0, 0.2, 0], pose: resolvePose() },
      { time: 4, position: [0.3, 0, 0.5], rotation: [0, -0.6, 0], pose: resolvePose({ spine: [0.2, 0.1, 0], head: [0, 0.5, 0.1], leftArm: [-1.2, 0, -0.3], leftElbow: [-0.8, 0, 0], rightLeg: [-0.5, 0, 0], rightKnee: [0.7, 0, 0] }) },
    ] },
  ];
  const result = stageFrames({ stage: spec(objects), clip });

  expect(result).toMatchObject({ schema: "director-stage-frames/v1", fps: 24, frameCount: 192, aspect: ASPECT });
  const frames = result.frames!;
  expect(frames).toHaveLength(192);
  expect(frames[48]).toMatchObject({ index: 48, time: 2, camera: { fov: 40 } });
  [0.1, 1.35, 5.25].forEach((v, i) => expect(frames[48].camera.position[i]).toBeCloseTo(v));
  [-0.015, 0.025, 0.01].forEach((v, i) => expect(frames[48].camera.rotation[i]).toBeCloseTo(v));

  // First, middle of the move, middle of the clip, last.
  const picked = [0, 48, 96, 191];
  const photos = await photoExports(objects, picked.map((i) => i / 24));
  picked.forEach((index, n) => {
    const [figure] = frames[index].figures;
    expect(figure).toMatchObject({ id: 9, castId: "asha", inFrame: true });
    const expected = photos[n].figures[0].keypoints;
    expect(Object.keys(expected)).toHaveLength(14);
    expect(Object.keys(figure.keypoints).sort()).toEqual(Object.keys(expected).sort());
    for (const [name, point] of Object.entries(expected)) {
      const got = figure.keypoints[name as keyof typeof expected]!;
      expect(Math.abs(got[0] - point![0]), `frame ${index} ${name} u`).toBeLessThan(0.001);
      expect(Math.abs(got[1] - point![1]), `frame ${index} ${name} v`).toBeLessThan(0.001);
    }
  });
});

it("marks people who are out of frame", () => {
  const person = (id: number, x: number, z: number): SceneObject => ({ id, kind: "mannequin", position: [x, 0, z], rotation: [0, 0, 0] });
  const { frames } = stageFrames({
    stage: spec([
      { id: 8, kind: "camera", position: [0, 1, 5], rotation: [0, 0, 0], fov: 50 },
      person(1, 0, 0), // in view
      person(2, 5, 0), // off to the side
      person(3, 0, 10), // behind the camera, where a plain projection still lands inside 0..1
    ]),
    clip,
  });
  expect(frames![0].figures.map((f) => [f.id, f.inFrame])).toEqual([[1, true], [2, false], [3, false]]);
});

it("says when the stage can't explain the clip", () => {
  const stage = spec([{ id: 8, kind: "camera", position: [0, 1, 5], rotation: [0, 0, 0] }]);
  expect(stageFrames({ stage, clip }).frames).toHaveLength(192);

  const cases = [
    [stageFrames({ stage: null, clip }), /no stage\.json/],
    [stageFrames({ stage, clip: { ...clip, seconds: 5 } }), /trimmed/],
    [stageFrames({ stage, clip, cameraMovedByHand: true }), /by hand/],
  ] as const;
  for (const [result, reason] of cases) {
    expect(result).toEqual({ schema: "director-stage-frames/v1", frames: null, reason: expect.stringMatching(reason) });
  }
});
