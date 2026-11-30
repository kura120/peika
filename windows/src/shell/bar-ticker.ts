// The one ticker. A countdown or a playing position has to move once a second,
// and nothing else in the bar moves on a clock. So there is exactly one
// interval, and it exists only while something that shows a moving time
// retains it: a timer in the bar, the timers panel, the music panel with a
// track playing. The last release stops it; at rest it is not there.
//
// A holder gives the ticker the function that rewrites its own text nodes.
// The ticker never builds, labels or announces anything.

import type { Disposer } from "./dispose";

export interface Ticker {
  /** Starts the interval if it is not running. `update` is called each second with the time. The release is safe to call twice. */
  retain(update?: (now: number) => void): () => void;
  /** How many holders there are: 0 means no interval. */
  readonly holders: number;
}

export function createTicker(own: Disposer, now: () => number): Ticker {
  const holders = new Set<{ readonly update: ((now: number) => void) | undefined }>();
  let stop: (() => void) | null = null;
  const tick = (): void => {
    const at = now();
    for (const holder of [...holders]) holder.update?.(at);
  };
  return {
    retain(update) {
      const holder = { update };
      holders.add(holder);
      stop ??= own.interval(tick, 1000);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holders.delete(holder);
        if (holders.size === 0 && stop !== null) {
          stop();
          stop = null;
        }
      };
    },
    get holders() {
      return holders.size;
    },
  };
}
