import { describe, expect, it } from "vitest";
import { castColourPatches, pickFreeColour } from "./stageCast";
import { STAGE_PALETTE } from "./stageColors";

const P = STAGE_PALETTE.map((c) => c.hex);
const man = (id: number, color: string, castId?: string) => ({ id, kind: "mannequin", color, castId });
const member = (id: string, stageColor: string | null) => ({ id, stageColor });

describe("pickFreeColour", () => {
  it("skips colours other mannequins already use", () => {
    expect(pickFreeColour([man(1, P[0]), man(2, P[1])], 6)).toBe(P[2]);
  });
  it("avoids the id%palette clash (ids 6 and 11)", () => {
    expect(pickFreeColour([man(6, P[1])], 11)).not.toBe(P[1]);
  });
  it("falls back to the id-based colour when the palette is exhausted", () => {
    const all = P.map((c, i) => man(i, c));
    expect(pickFreeColour(all, 7)).toBe(P[7 % P.length]);
  });
});

describe("castColourPatches", () => {
  it("clears the previous member when a mannequin is reassigned", () => {
    const patches = castColourPatches([member("a", P[0]), member("b", null)], [man(1, P[0], "b")]);
    expect(patches).toEqual([{ id: "a", stageColor: null }, { id: "b", stageColor: P[0] }]);
  });
  it("clears members no longer on any mannequin (reset, import, delete)", () => {
    expect(castColourPatches([member("a", P[0])], [man(1, P[0])])).toEqual([{ id: "a", stageColor: null }]);
    expect(castColourPatches([member("a", P[0])], [])).toEqual([{ id: "a", stageColor: null }]);
  });
  it("makes no change when everything already matches", () => {
    expect(castColourPatches([member("a", P[0]), member("b", null)], [man(1, P[0], "a")])).toEqual([]);
  });
});
