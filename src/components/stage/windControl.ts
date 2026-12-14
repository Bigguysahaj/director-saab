import { TIMELINE_DURATION } from "./types";

/** Wind fields typed into the stage toolbar. Blank or non-numeric text becomes
 * 0, and the result stays inside the range parseScene will load again. */
export function windStrength(raw: string): number {
  return Math.max(0, Number(raw) || 0);
}

export function windAt(raw: string): number {
  return Math.min(TIMELINE_DURATION, Math.max(0, Number(raw) || 0));
}
