import { DEFAULT_MANNEQUIN_COLOR, STAGE_PALETTE } from "./stageColors";

type StageObj = { id: number; kind: string; color?: string; castId?: string };
type CastColour = { id: string; stageColor?: string | null };

const PALETTE = STAGE_PALETTE.map((c) => c.hex);

/** A palette colour no mannequin in `objects` uses; falls back to the
 * id-based colour only once every palette colour is taken. */
export function pickFreeColour(objects: StageObj[], id: number): string {
  const used = new Set(objects.filter((o) => o.kind === "mannequin").map((o) => o.color?.toLowerCase()));
  return PALETTE.find((c) => !used.has(c)) ?? PALETTE[id % PALETTE.length];
}

/** The stageColor writes needed so each cast member's colour matches the
 * mannequin they stand on (null when they are on none). */
export function castColourPatches(cast: CastColour[], objects: StageObj[]): { id: string; stageColor: string | null }[] {
  const wanted = new Map<string, string>();
  for (const o of objects) {
    if (o.kind === "mannequin" && o.castId && !wanted.has(o.castId)) wanted.set(o.castId, o.color ?? DEFAULT_MANNEQUIN_COLOR);
  }
  const patches: { id: string; stageColor: string | null }[] = [];
  for (const m of cast) {
    const want = wanted.get(m.id) ?? null;
    if ((m.stageColor ?? null) !== want) patches.push({ id: m.id, stageColor: want });
  }
  return patches;
}
