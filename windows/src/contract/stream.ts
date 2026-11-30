// A stream is not state. The voice's loudness comes up to 60 times a second,
// far past the ten a second the normal change notices are limited to, so it
// has its own door: never in `snapshot()`, never in `subscribe`, and nothing
// is sent while the voice is not open. A host starts no timer for it unless a
// listener exists and the voice is open.

export interface LevelSample {
  /** 0 to 1, two decimals. */
  readonly level: number;
  readonly who: "you" | "peika" | "unknown";
}

export interface ThemeStreams {
  /** Returns the function that stops listening. */
  voiceLevel(listener: (sample: LevelSample) => void): () => void;
}

/**
 * Says whether a sample may pass: the gap between two passes is at least
 * `1000 / perSecond` ms. A clock that goes back lets nothing pass until it
 * has gone forward again.
 */
export const createRateLimit = (perSecond: number, now: () => number): (() => boolean) => {
  if (!(perSecond > 0) || !Number.isFinite(perSecond)) return () => false;
  const gap = 1000 / perSecond;
  let last = Number.NEGATIVE_INFINITY;
  return () => {
    const at = now();
    if (!Number.isFinite(at)) return false;
    if (at - last >= gap) {
      last = at;
      return true;
    }
    return false;
  };
};
