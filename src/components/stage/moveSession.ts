/**
 * Whether a camera-move button or key is allowed to take over the live camera.
 *
 * A hold that is already running must be ignored: keyboard auto-repeat would
 * otherwise grab a new dolly-zoom size constant every few dozen milliseconds,
 * and the Vertigo move depends on that constant staying fixed for the whole
 * hold. A whip that is already playing runs to its own timer, so a second
 * click waits. Starting the other kind cancels the one in progress — they
 * both write the same camera node.
 */

export function holdPressed<H extends string, W extends string>(
  session: { hold: H | null; whip: W | null },
  kind: H,
): { hold: H; whip: null } | null {
  if (session.hold === kind) return null;
  return { hold: kind, whip: null };
}

export function whipPressed<H extends string, W extends string>(
  session: { hold: H | null; whip: W | null },
  kind: W,
): { hold: null; whip: W } | null {
  if (session.whip !== null) return null;
  return { hold: null, whip: kind };
}
