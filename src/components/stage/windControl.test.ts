import { describe, expect, it } from "vitest";
import { TIMELINE_DURATION } from "./types";
import { parseScene } from "./scene";
import { windAt, windStrength } from "./windControl";

describe("wind toolbar values", () => {
  it("keeps a typed strength and drops negatives and junk to 0", () => {
    expect(windStrength("1.25")).toBe(1.25);
    expect(windStrength("0")).toBe(0);
    expect(windStrength("-4")).toBe(0);
    expect(windStrength("")).toBe(0);
    expect(windStrength("high")).toBe(0);
  });

  it("clamps the gust time to the timeline", () => {
    expect(windAt("2.5")).toBe(2.5);
    expect(windAt("0")).toBe(0);
    expect(windAt(String(TIMELINE_DURATION))).toBe(TIMELINE_DURATION);
    expect(windAt("99")).toBe(TIMELINE_DURATION);
    expect(windAt("-1")).toBe(0);
    expect(windAt("")).toBe(0);
    expect(windAt("nope")).toBe(0);
  });

  it("stores only values a saved stage can load", () => {
    const wind = {
      id: 2,
      kind: "wind" as const,
      position: [0, 0, 2] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      strength: windStrength("-4"),
      gust: false,
      at: windAt("99"),
    };
    expect(parseScene([wind])[0]).toMatchObject({ strength: 0, at: TIMELINE_DURATION });
  });
});
