import { STAGE_PALETTE } from "@/lib/stageColors";
import type { SceneObject } from "./types";

export const PURSE_SIZE = { height: 0.3, length: 0.45, breadth: 0.2 };

const PALETTE = STAGE_PALETTE.map((c) => c.hex);

export type InventoryKind = "box" | "ball" | "purse" | "mannequin" | "wind";

/** A prop dropped in from the inventory. Boxes and balls sit on the floor
 * (y is half the height, or the radius). The purse uses a fixed handbag
 * size on the floor's top face. Wind is not a colored prop. */
export function inventoryItem(
  kind: InventoryKind,
  id: number,
  size: { size: number; length: number; breadth: number },
): SceneObject {
  const base: SceneObject = {
    id,
    kind,
    position: [0, 0, 2],
    rotation: [0, 0, 0],
    color: PALETTE[id % PALETTE.length],
  };
  if (kind === "box") {
    base.position = [0, size.size / 2, 2];
    base.size = size.size;
    base.length = size.length;
    base.breadth = size.breadth;
  } else if (kind === "ball") {
    base.position = [0, size.size, 2];
    base.size = size.size;
  } else if (kind === "purse") {
    base.position = [0, 0.1, 2];
    base.size = PURSE_SIZE.height;
    base.length = PURSE_SIZE.length;
    base.breadth = PURSE_SIZE.breadth;
  } else if (kind === "wind") {
    delete base.color;
    base.strength = 0.5;
    base.gust = false;
    base.at = 0;
  }
  return base;
}
