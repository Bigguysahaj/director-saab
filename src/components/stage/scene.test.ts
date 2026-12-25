import { describe, expect, it } from "vitest";
import purseHook from "../../../docs/scenes/purse-hook.json";
import { parseScene, removeObject } from "./scene";
import type { SceneObject } from "./types";

const camera = { id: 1, kind: "camera", position: [0, 1, 2], rotation: [0, 0, 0] };
const wind = { id: 2, kind: "wind", position: [1, 0, 0], rotation: [0, 1.2, 0], strength: 0.6, gust: true, at: 2 };

describe("parseScene", () => {
  it("accepts a bare array or a { schema, objects } wrapper", () => {
    expect(parseScene([camera])).toHaveLength(1);
    expect(parseScene({ schema: "director-stage-scene/v1", objects: [camera] })).toHaveLength(1);
    expect(parseScene([camera, wind])[1]).toEqual(wind);
  });

  it("rejects unknown kinds, bad vectors, duplicate ids and out-of-range keyframes", () => {
    expect(() => parseScene([{ ...camera, kind: "dragon" }])).toThrow(/unknown kind/);
    expect(() => parseScene([{ ...camera, position: [0, 1] }])).toThrow(/position/);
    expect(() => parseScene([camera, { ...camera, kind: "box" }])).toThrow(/duplicate id/);
    expect(() =>
      parseScene([{ ...camera, keyframes: [{ time: 99, position: [0, 0, 0], rotation: [0, 0, 0] }] }])
    ).toThrow(/keyframe/);
    expect(() => parseScene([camera, { ...camera, id: 2 }])).toThrow(/one camera/);
    for (const bad of [{ strength: -1 }, { strength: "high" }, { at: -1 }, { at: 99 }, { gust: "yes" }]) {
      expect(() => parseScene([{ ...wind, ...bad }])).toThrow(/strength|gust|\bat\b/);
    }
  });

  it("rejects an empty layout, missing ids and positions that aren't real numbers", () => {
    for (const empty of [[], null, { objects: [] }]) expect(() => parseScene(empty)).toThrow(/no objects/);
    for (const bad of [null, { ...camera, id: "1" }, { ...camera, id: undefined }]) expect(() => parseScene([bad])).toThrow(/id/);
    for (const position of [[NaN, 0, 0], [Infinity, 0, 0], [0, 0, "1"]]) expect(() => parseScene([{ ...camera, position }])).toThrow(/position/);
    expect(() => parseScene([{ ...camera, keyframes: [{ time: 1, position: [0, 0, 0], rotation: [0, 0, 0], pose: [] }] }])).toThrow(/pose/);
  });

  it("keeps id 0, a switched-off fan, and times at both ends of the timeline", () => {
    const key = { time: 8, position: [0, 0, 0], rotation: [0, 0, 0] };
    const objects = [{ ...camera, id: 0, keyframes: [key] }, { ...wind, strength: 0, at: 0 }, { ...wind, id: 3, at: 8 }];
    expect(parseScene(objects)).toEqual(objects);
  });

  it("loads the purse-hook shot", () => {
    expect(parseScene(purseHook).some((o) => o.kind === "camera" && o.keyframes?.length)).toBe(true);
  });

  it("keeps a second wind and a key at 0s, and does not invent missing fan fields", () => {
    const bare = { id: 3, kind: "wind", position: [0, 0, 0], rotation: [0, 0, 0] };
    const keyed = {
      ...camera,
      id: 4,
      kind: "box",
      keyframes: [{ time: 0, position: [0, 0, 0], rotation: [0, 0, 0] }],
    };
    const objects = parseScene([camera, wind, bare, keyed]);
    expect(objects.filter((o) => o.kind === "wind")).toHaveLength(2);
    expect(objects[2]).toEqual(bare);
    expect(objects[3].keyframes).toEqual(keyed.keyframes);
  });

  it("rejects a negative key time, a non-finite rotation, and a non-finite pose joint", () => {
    const key = (patch: object) => [{ ...camera, id: 4, kind: "box", keyframes: [{ time: 0, position: [0, 0, 0], rotation: [0, 0, 0], ...patch }] }];
    expect(() => parseScene(key({ time: -0.001 }))).toThrow(/keyframe/);
    expect(() => parseScene(key({ rotation: [0, Number.NaN, 0] }))).toThrow(/keyframe/);
    expect(() => parseScene(key({ pose: { head: [Number.POSITIVE_INFINITY, 0, 0] } }))).toThrow(/joint/);
  });
});

describe("removeObject", () => {
  const objects = [
    { id: 1, kind: "box", position: [0, 0, 0], rotation: [0, 0, 0] },
    { id: 2, kind: "ball", position: [1, 0, 0], rotation: [0, 0, 0] },
    { id: 8, kind: "camera", position: [0, 1, 2], rotation: [0, 0, 0] },
  ] as SceneObject[];

  it("drops only the given id without mutating the input", () => {
    expect(removeObject(objects, 2).map((o) => o.id)).toEqual([1, 8]);
    expect(objects.map((o) => o.id)).toEqual([1, 2, 8]);
  });

  it("refuses the camera and ignores unknown ids", () => {
    expect(removeObject(objects, 8)).toBe(objects);
    expect(removeObject(objects, 99)).toBe(objects);
  });
});
