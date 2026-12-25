import * as THREE from "three";
import { interpolatePose, interpolateTransform } from "@/components/stage/keyframes";
import { parseScene } from "@/components/stage/scene";
import { DEFAULT_FOV } from "@/components/stage/sceneDefaults";
import { TIMELINE_DURATION, type SceneObject, type Vec3 } from "@/components/stage/types";
import { JOINTS, RIG, resolvePose, type JointKey } from "./poses/model";
import { project, worldKeypoints, type KeypointName } from "./stageKeypoints";

/**
 * Where the camera and every mannequin's joints are in each frame of a take,
 * worked out from its stage.json without rendering. Same positions as the
 * photo export (stageKeypoints.ts), for a whole clip.
 */

const STAGE_FRAMES_SCHEMA = "director-stage-frames/v1";
// A recording rarely stops exactly on the end of the timeline.
const LENGTH_TOLERANCE = 0.25; // seconds

type StageFrame = {
  index: number;
  time: number; // seconds
  camera: { position: Vec3; rotation: Vec3; fov: number }; // radians XYZ; vertical degrees
  figures: {
    id: number;
    castId: string | null;
    inFrame: boolean; // at least one joint is in front of the camera and inside the picture
    keypoints: Partial<Record<KeypointName, [number, number]>>; // joints behind the camera are left out
  }[];
};

export type StageFrames =
  | { schema: typeof STAGE_FRAMES_SCHEMA; fps: number; frameCount: number; aspect: number; frames: StageFrame[] }
  | { schema: typeof STAGE_FRAMES_SCHEMA; frames: null; reason: string };

const cantTell = (reason: string): StageFrames => ({ schema: STAGE_FRAMES_SCHEMA, frames: null, reason });

const transformAt = (o: SceneObject, time: number) => interpolateTransform(o.keyframes, time) ?? { position: o.position, rotation: o.rotation };

function place(node: THREE.Object3D, position: Vec3, rotation: Vec3) {
  node.position.set(...position);
  node.rotation.set(...rotation);
}

/** The mannequin's joints as bare nodes, standing and posed as at `time`. */
function rigAt(o: SceneObject, time: number): Record<JointKey, THREE.Object3D> {
  const root = new THREE.Object3D();
  const { position, rotation } = transformAt(o, time);
  place(root, position, rotation);
  const pose = interpolatePose(o.keyframes, time) ?? resolvePose(o.pose);
  const joints = Object.fromEntries(JOINTS.map((j) => [j, new THREE.Object3D()])) as Record<JointKey, THREE.Object3D>;
  for (const j of JOINTS) {
    const { parent, offset } = RIG[j];
    place(joints[j], offset, pose[j]);
    (parent ? joints[parent] : root).add(joints[j]);
  }
  return joints;
}

/** `stage` is the take's parsed stage.json (null when it has none); `clip`
 * describes the recording that was sent with it, not the take that came back. */
export function stageFrames({ stage, clip, cameraMovedByHand = false, fps = 24 }: {
  stage: unknown;
  clip: { seconds: number; aspect: number };
  cameraMovedByHand?: boolean;
  fps?: number;
}): StageFrames {
  if (stage == null) return cantTell("This take has no stage.json.");
  if (cameraMovedByHand) return cantTell("The camera was moved by hand while filming, and stage.json doesn't hold that move.");
  if (Math.abs(clip.seconds - TIMELINE_DURATION) > LENGTH_TOLERANCE) {
    return cantTell(`The clip is ${clip.seconds.toFixed(1)} s but the stage timeline is ${TIMELINE_DURATION} s, so it was trimmed or isn't a full take.`);
  }
  let objects: SceneObject[];
  try {
    objects = parseScene(stage);
  } catch (err) {
    return cantTell(`stage.json can't be used: ${(err as Error).message}.`);
  }
  const camera = objects.find((o) => o.kind === "camera");
  if (!camera) return cantTell("stage.json has no camera.");

  const fov = camera.fov ?? DEFAULT_FOV;
  const view = new THREE.PerspectiveCamera(fov, clip.aspect);
  const mannequins = objects.filter((o) => o.kind === "mannequin");
  const frameCount = Math.round(clip.seconds * fps);

  const frames = Array.from({ length: frameCount }, (_, index): StageFrame => {
    const time = index / fps;
    const { position, rotation } = transformAt(camera, time);
    place(view, position, rotation);
    view.updateMatrixWorld();
    const figures = mannequins.map((o) => {
      const keypoints: StageFrame["figures"][number]["keypoints"] = {};
      for (const [name, world] of Object.entries(worldKeypoints(rigAt(o, time))) as [KeypointName, THREE.Vector3][]) {
        // The camera looks down its own -Z. Projecting a point behind it gives a
        // mirrored position that can land inside the picture.
        if (world.clone().applyMatrix4(view.matrixWorldInverse).z < 0) keypoints[name] = project(world, view);
      }
      const inFrame = Object.values(keypoints).some(([u, v]) => u >= 0 && u <= 1 && v >= 0 && v <= 1);
      return { id: o.id, castId: o.castId ?? null, inFrame, keypoints };
    });
    return { index, time, camera: { position, rotation, fov }, figures };
  });
  return { schema: STAGE_FRAMES_SCHEMA, fps, frameCount, aspect: clip.aspect, frames };
}
