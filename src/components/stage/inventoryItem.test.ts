import { describe, expect, it } from "vitest";
import { STAGE_PALETTE } from "@/lib/stageColors";
import { inventoryItem, PURSE_SIZE } from "./inventoryItem";

const size = { size: 0.8, length: 1.2, breadth: 0.4 };

describe("inventoryItem", () => {
  it("sits a box on the floor by its half height and a ball by its radius", () => {
    const box = inventoryItem("box", 1000, size);
    const ball = inventoryItem("ball", 1001, { size: 0.5, length: 1, breadth: 1 });

    expect(box.position).toEqual([0, 0.4, 2]);
    expect(box).toMatchObject({ size: 0.8, length: 1.2, breadth: 0.4 });
    expect(ball.position).toEqual([0, 0.5, 2]);
    expect(ball.size).toBe(0.5);
    box.position[1] = 5;
    expect(ball.position[1]).toBe(0.5);
  });

  it("drops a purse at the fixed handbag size on the floor top, ignoring the box size", () => {
    const purse = inventoryItem("purse", 1002, { size: 9, length: 9, breadth: 9 });

    expect(purse.position).toEqual([0, 0.1, 2]);
    expect(purse.size).toBe(PURSE_SIZE.height);
    expect(purse.length).toBe(PURSE_SIZE.length);
    expect(purse.breadth).toBe(PURSE_SIZE.breadth);
  });

  it("stands a mannequin at y=0 and cycles its color from the stage palette", () => {
    const first = inventoryItem("mannequin", 1000, size);
    const wrapped = inventoryItem("mannequin", 1005, size);

    expect(first.position).toEqual([0, 0, 2]);
    expect(first.size).toBeUndefined();
    expect(first.color).toBe(STAGE_PALETTE[0].hex);
    expect(wrapped.color).toBe(STAGE_PALETTE[0].hex);
    expect(inventoryItem("mannequin", 1001, size).color).toBe(STAGE_PALETTE[1].hex);
  });

  it("adds a wind machine with no color and the default breeze", () => {
    const wind = inventoryItem("wind", 1003, size);

    expect(wind.position).toEqual([0, 0, 2]);
    expect(wind).not.toHaveProperty("color");
    expect(wind).toMatchObject({ strength: 0.5, gust: false, at: 0 });
  });
});
