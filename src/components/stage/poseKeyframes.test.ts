// Acceptance spec for pose keyframes — see docs/handoffs/2026-10-07-pose-keyframes.md.
// Written before the implementation: these fail until it lands.
import { describe, expect, it } from "vitest";
import purseHook from "../../../docs/scenes/purse-hook.json";
import { deleteKeyframeNear, interpolatePose, interpolateTransform, upsertKeyframe } from "./keyframes";
import { parseScene } from "./scene";
import { DEFAULT_POSE, KEYFRAME_EPSILON, type Keyframe } from "./types";

const bent = { ...DEFAULT_POSE, spine: [0.6, 0, 0] as [number, number, number], head: [0.4, 0, 0] as [number, number, number] };
const frames: Keyframe[] = [
  { time: 0, position: [0, 0, 0], rotation: [0, 0, 0], pose: bent },
  { time: 4, position: [0, 0, 0], rotation: [0, 0, 0], pose: DEFAULT_POSE },
];

describe("interpolatePose", () => {
  it("lerps every joint between the bracketing pose keyframes", () => {
    const mid = interpolatePose(frames, 2)!;
    expect(mid.spine[0]).toBeCloseTo(0.3);
    expect(mid.head[0]).toBeCloseTo(0.2);
    expect(mid.leftArm).toEqual(DEFAULT_POSE.leftArm);
  });

  it("holds the first/last pose outside the keyed range", () => {
    expect(interpolatePose(frames, -1)!.spine[0]).toBeCloseTo(0.6);
    expect(interpolatePose(frames, 99)!.spine[0]).toBeCloseTo(0);
  });

  it("returns null when no keyframe carries a pose (static pose applies)", () => {
    expect(interpolatePose([{ time: 0, position: [0, 0, 0], rotation: [0, 0, 0] }], 1)).toBeNull();
    expect(interpolatePose(undefined, 1)).toBeNull();
  });

  it("skips pose-less keyframes instead of snapping to the default pose", () => {
    const mixed: Keyframe[] = [frames[0], { time: 2, position: [1, 0, 0], rotation: [0, 0, 0] }, frames[1]];
    expect(interpolatePose(mixed, 2)!.spine[0]).toBeCloseTo(0.3);
  });

  it("fills joints missing from a partial pose with DEFAULT_POSE", () => {
    const partial: Keyframe[] = [{ time: 0, position: [0, 0, 0], rotation: [0, 0, 0], pose: { spine: [0.5, 0, 0] } as never }];
    expect(interpolatePose(partial, 0)!.leftLeg).toEqual(DEFAULT_POSE.leftLeg);
  });

  it("lerps the later interval once a third pose key exists", () => {
    const posed = (spine: number, time: number): Keyframe => ({
      time, position: [time, 0, 0], rotation: [time / 10, 0, 0], pose: { ...DEFAULT_POSE, spine: [spine, 0, 0] },
    });
    // Unsorted on purpose: playback must bracket 6s between 4s and 8s, not the first pair.
    const keys = [posed(0.8, 8), posed(0, 0), posed(0.4, 4)];
    const mid = interpolatePose(keys, 6)!;
    expect(mid.spine[0]).toBeCloseTo(0.6);
    const transform = interpolateTransform(keys, 6)!;
    expect(transform.position).toEqual([6, 0, 0]);
    expect(transform.rotation[0]).toBeCloseTo(0.6);
    expect(keys.map((k) => k.time)).toEqual([8, 0, 4]);
  });
});

describe("deleteKeyframeNear", () => {
  const key = (time: number): Keyframe => ({ time, position: [time, 0, 0], rotation: [0, 0, 0] });

  it("keeps a key exactly at the tolerance and removes one just inside it", () => {
    // Distance is compared to the constant itself; 2.05 is slightly under 0.05 in binary and still counts as inside.
    expect(deleteKeyframeNear([key(0)], KEYFRAME_EPSILON).removed).toBeNull();
    expect(deleteKeyframeNear([key(0)], KEYFRAME_EPSILON - 0.001).removed?.time).toBe(0);
    expect(deleteKeyframeNear([key(2)], 2.06).removed).toBeNull();
    expect(deleteKeyframeNear(undefined, 1)).toEqual({ keyframes: [], removed: null });
  });

  it("removes the earlier key when the playhead is equally near two stops", () => {
    const keys = [key(1), key(1.08)];
    const result = deleteKeyframeNear(keys, 1.04);
    expect(result.removed?.time).toBe(1);
    expect(result.keyframes.map((k) => k.time)).toEqual([1.08]);
    expect(keys).toHaveLength(2);
  });
});

describe("upsertKeyframe with a pose", () => {
  it("stores the pose and replaces it on a nearby re-key", () => {
    const once = upsertKeyframe([], 1, [0, 0, 0], [0, 0, 0], bent);
    expect(once[0].pose?.spine[0]).toBeCloseTo(0.6);
    const again = upsertKeyframe(once, 1.01, [0, 0, 0], [0, 0, 0], DEFAULT_POSE);
    expect(again).toHaveLength(1);
    expect(again[0].pose?.spine[0]).toBeCloseTo(0);
  });

  it("keeps working without a pose (props, camera)", () => {
    expect(upsertKeyframe([], 1, [1, 2, 3], [0, 0, 0])[0].pose).toBeUndefined();
  });
});

describe("scene JSON", () => {
  const mannequin = { id: 1, kind: "mannequin", position: [0, 0, 0], rotation: [0, 0, 0] };

  it("accepts keyframes with a (partial) pose", () => {
    const kf = { time: 1, position: [0, 0, 0], rotation: [0, 0, 0], pose: { spine: [0.4, 0, 0] } };
    expect(parseScene([{ ...mannequin, keyframes: [kf] }])[0].keyframes?.[0].pose).toBeDefined();
  });

  it("rejects unknown joints and non-[x, y, z] joint values", () => {
    const bad = (pose: unknown) => [{ ...mannequin, keyframes: [{ time: 1, position: [0, 0, 0], rotation: [0, 0, 0], pose }] }];
    expect(() => parseScene(bad({ tail: [0, 0, 0] }))).toThrow(/joint/);
    expect(() => parseScene(bad({ spine: [0, 0] }))).toThrow(/joint/);
  });

  it("purse-hook: she starts bent into the purse and is upright by the end", () => {
    const her = parseScene(purseHook).find((o) => o.kind === "mannequin")!;
    expect(interpolatePose(her.keyframes, 0)!.spine[0]).toBeGreaterThan(0.3);
    expect(interpolatePose(her.keyframes, 8)!.spine[0]).toBeLessThan(0.1);
  });
});
