// One animation loop for the whole prototype. Something that moves asks for
// frames with `want`; when nothing wants one the loop stops, so a still screen
// costs no frame at all. `frames` counts every frame drawn, for the dev panel.

type Tick = (now: number, dt: number) => boolean;

const ticks = new Set<Tick>();
let raf = 0;
let last = 0;
export const stats = { frames: 0 };

function frame(now: number): void {
  raf = 0;
  const dt = last ? Math.min(64, now - last) : 16;
  last = now;
  stats.frames++;
  for (const t of [...ticks]) {
    if (!t(now, dt)) ticks.delete(t);
  }
  if (ticks.size) raf = requestAnimationFrame(frame);
  else last = 0;
}

/** Calls `t` every frame until it returns false. Returns a function that stops it. */
export function want(t: Tick): () => void {
  ticks.add(t);
  if (!raf) raf = requestAnimationFrame(frame);
  return () => ticks.delete(t);
}

export const running = (): number => ticks.size;

/** Reduced motion: every tween ends at once. */
export const motion = { reduced: false };

export type Ease = (t: number) => number;
export const easeOut: Ease = (t) => 1 - Math.pow(1 - t, 3);
export const easeInOut: Ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** A spring-like ease: a small overshoot that settles. */
export const springy: Ease = (t) => {
  if (t >= 1) return 1;
  return 1 - Math.exp(-7 * t) * Math.cos(7.2 * t * 0.92);
};

/** A tween from 0 to 1; `on` gets the eased value. Returns a cancel function. */
export function tween(ms: number, on: (v: number) => void, ease: Ease = easeOut, done?: () => void): () => void {
  if (motion.reduced || ms <= 0) {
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
      done?.();
      return false;
    }
    return true;
  });
  return () => {
    live = false;
    stop();
  };
}

/** A plain timer (no frame while it waits). */
export function after(ms: number, fn: () => void): () => void {
  const id = window.setTimeout(fn, ms);
  return () => window.clearTimeout(id);
}
