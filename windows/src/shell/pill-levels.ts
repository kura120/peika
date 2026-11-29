// The dictation pill's pure parts: the nine bars that show the voice. No DOM.

/** How many bars the pill draws. */
export const BARS = 9;
/** Levels kept: the middle bar is the newest, each one out is older. */
export const HISTORY = Math.ceil(BARS / 2);
/** A bar's smallest height, as a fraction of its largest. */
export const REST = 0.14;

/** `history` (newest first) with `level` (0 to 1) in front, kept to HISTORY. NaN counts as 0. */
export function pushLevel(history: readonly number[], level: number): number[] {
  const v = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
  return [v, ...history].slice(0, HISTORY);
}

/** The bars' heights, left to right: the newest level in the middle, older ones out to the edges. */
export function targets(history: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < BARS; i++) {
    const age = Math.abs(i - Math.floor(BARS / 2));
    out.push(REST + (1 - REST) * (history[age] ?? 0));
  }
  return out;
}
