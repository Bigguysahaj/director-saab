import { describe, expect, it } from "vitest";
import purseHook from "../../../docs/scenes/purse-hook.json";
import { parseScene } from "./scene";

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
    expect(() => parseScene([{ ...wind, strength: Number.NaN }])).toThrow(/strength/);
    expect(() => parseScene([null])).toThrow(/id/);
    for (const bad of [{ strength: -1 }, { strength: "high" }, { at: -1 }, { at: 99 }, { gust: "yes" }]) {
      expect(() => parseScene([{ ...wind, ...bad }])).toThrow(/strength|gust|\bat\b/);
    }
  });

  it("keeps id 0 and wind times that sit on the timeline ends", () => {
    expect(parseScene([{ ...camera, id: 0 }])[0].id).toBe(0);
    expect(parseScene([{ ...wind, at: 0 }])[0].at).toBe(0);
    expect(parseScene([{ ...wind, at: 8 }])[0].at).toBe(8);
  });

  it("loads the purse-hook shot", () => {
    expect(parseScene(purseHook).some((o) => o.kind === "camera" && o.keyframes?.length)).toBe(true);
  });
});
