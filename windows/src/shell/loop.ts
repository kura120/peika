// One frame loop for the resting bar (the rim light and the wake). Something
// that moves asks for frames with `want`; when nothing wants one the loop
// stops, so a still bar costs no frame at all. Frames come through the theme's
// Disposer, so dispose stops everything. A tween always ends: under reduced
// motion it jumps to its end at once.

import type { Disposer } from "./dispose";

/** Called every frame with the time and the time since the last frame (ms); returns whether it wants another. */
export type Tick = (now: number, dt: number) => boolean;
export type Ease = (t: number) => number;

export const easeOut: Ease = (t) => 1 - Math.pow(1 - t, 3);
export const easeOut4: Ease = (t) => 1 - Math.pow(1 - t, 4);
export const easeInOut: Ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const linear: Ease = (t) => t;
/** Where `t` is between `a` and `b`, from 0 to 1. */
export const seg = (t: number, a: number, b: number): number => Math.max(0, Math.min(1, (t - a) / (b - a)));

export interface Loop {
  /** Calls `tick` every frame until it returns false. Returns a function that stops it. */
  want(tick: Tick): () => void;
  /** A tween from 0 to 1 over `ms`; `on` gets the eased value, `done` runs once at the end. Returns a cancel function (no `done`). */
  tween(ms: number, on: (value: number) => void, ease?: Ease, done?: () => void): () => void;
  /** Whether motion is reduced now: tweens end at once. */
  reduced(): boolean;
  /** Whether a frame is pending. */
  running(): boolean;
  /** Frames drawn so far, for a development page. */
  frames(): number;
}

export interface LoopDeps {
  readonly own: Disposer;
  readonly reduced: () => boolean;
  /** Tests: a clock in ms. */
  readonly clock?: () => number;
}

/** A frame is about 16 ms; a callback that comes back at once (a fake page) waits this long on a timer instead. */
const FALLBACK_MS = 16;
const MAX_DT = 64;

export function createLoop(deps: LoopDeps): Loop {
  const own = deps.own;
  const clock = deps.clock ?? ((): number => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const ticks = new Set<Tick>();
  let cancel: (() => void) | null = null;
  let last = 0;
  let count = 0;

  function frame(): void {
    cancel = null;
    const now = clock();
    const dt = last ? Math.min(MAX_DT, Math.max(0, now - last)) : 16;
    last = now;
    count += 1;
    for (const tick of [...ticks]) {
      let again = false;
      try {
        again = tick(now, dt);
      } catch {
        again = false;
      }
      if (!again) ticks.delete(tick);
    }
    if (ticks.size > 0) ask();
    else last = 0;
  }

  function ask(): void {
    if (cancel || own.disposed) return;
    // A page whose frames come back at once would recurse here: that one waits on a timer instead.
    let inside = true;
    let early = false;
    const stop = own.frame(() => {
      if (inside) {
        early = true;
        return;
      }
      frame();
    });
    inside = false;
    cancel = early ? own.timeout(frame, FALLBACK_MS) : stop;
  }

  const want = (tick: Tick): (() => void) => {
    if (own.disposed) return () => {};
    ticks.add(tick);
    ask();
    return () => {
      ticks.delete(tick);
      if (ticks.size === 0 && cancel) {
        cancel();
        cancel = null;
        last = 0;
      }
    };
  };

  return {
    want,
    tween(ms, on, ease = easeOut, done) {
      if (deps.reduced() || ms <= 0 || own.disposed) {
        on(1);
        done?.();
        return () => {};
      }
      let start = -1;
      let live = true;
      const stop = want((now) => {
        if (!live) return false;
        if (start < 0) start = now;
        const t = Math.min(1, (now - start) / ms);
        on(ease(t));
        if (t >= 1) {
          live = false;
          done?.();
          return false;
        }
        return true;
      });
      return () => {
        live = false;
        stop();
      };
    },
    reduced: deps.reduced,
    running: () => cancel !== null,
    frames: () => count,
  };
}
