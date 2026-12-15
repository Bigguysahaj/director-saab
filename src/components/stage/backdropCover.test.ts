import { describe, expect, it } from "vitest";
import { BACKDROP_WALL, backdropCover } from "./backdropCover";

const wallAspect = BACKDROP_WALL.width / BACKDROP_WALL.height;

describe("backdropCover", () => {
  it("crops a wider image on the left and right and leaves the height intact", () => {
    const cover = backdropCover(1920, 1080);
    expect(cover.repeat[1]).toBe(1);
    expect(cover.offset[1]).toBe(0);
    expect(cover.repeat[0]).toBeCloseTo(wallAspect / (1920 / 1080));
    expect(cover.offset[0]).toBeCloseTo((1 - cover.repeat[0]) / 2);
    expect(cover.repeat[0]).toBeLessThan(1);
  });

  it("crops a taller image on the top and bottom and leaves the width intact", () => {
    const cover = backdropCover(1080, 1920);
    expect(cover.repeat[0]).toBe(1);
    expect(cover.offset[0]).toBe(0);
    expect(cover.repeat[1]).toBeCloseTo((1080 / 1920) / wallAspect);
    expect(cover.offset[1]).toBeCloseTo((1 - cover.repeat[1]) / 2);
    expect(cover.repeat[1]).toBeLessThan(1);
  });

  it("shows an image that already matches the wall, including a square cropped vertically", () => {
    expect(backdropCover(BACKDROP_WALL.width * 100, BACKDROP_WALL.height * 100)).toEqual({
      repeat: [1, 1],
      offset: [0, 0],
    });
    const square = backdropCover(1000, 1000);
    expect(square.repeat[0]).toBe(1);
    expect(square.repeat[1]).toBeCloseTo(1 / wallAspect);
    expect(square.offset[1]).toBeCloseTo((1 - square.repeat[1]) / 2);
  });
});
