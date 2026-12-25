import { expect, it } from "vitest";
import { STAGE_PALETTE, colorLabel } from "./stageColors";

// Screen Test tells the image model which mannequin becomes whom by this name.
it("names each palette colour differently and leaves other colours as they are", () => {
  const labels = STAGE_PALETTE.map((c) => colorLabel(c.hex.toUpperCase()));
  expect(labels).toEqual(STAGE_PALETTE.map((c) => c.label));
  expect(new Set(labels).size).toBe(STAGE_PALETTE.length);
  expect(colorLabel("#c9b8a0")).toBe("#c9b8a0");
});
