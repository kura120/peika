// The light on the bar's glass rim. The pointer, or Peika's cursor feed while
// the window lets clicks through, sets where the light is (--mx, --my: the
// point of the rim nearest it, at once) and how bright it should be there; the
// brightness (--la) eases towards that, a little fast going up and slower
// coming down. When the pointer goes away the light fades out where it last
// was, never jumping. Once it is out, `data-lit` comes off (the lit rim with no
// light is drawn exactly as the resting rim) and the loop stops: no frame
// while nothing moves.

import type { Loop } from "./loop";

/** How fast the light comes and goes: an exponential's time constant, ms. */
export const RIM_UP_MS = 45;
export const RIM_DOWN_MS = 200;
/** How far from the rim the pointer still lights it, px. */
export const RIM_REACH = 160;

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The point of a box's rim nearest `p` (in the box's own px) and how strong the
 * light is there: 1 on the rim, easing to 0 at `reach` away. Inside the box the
 * nearest edge is taken.
 */
export function rimPoint(box: Box, p: { readonly x: number; readonly y: number }, reach: number): { x: number; y: number; a: number } {
  const w = box.width;
  const h = box.height;
  let x = p.x - box.left;
  let y = p.y - box.top;
  let d: number;
  if (x >= 0 && x <= w && y >= 0 && y <= h) {
    d = Math.min(x, w - x, y, h - y);
    if (d === x) x = 0;
    else if (d === w - x) x = w;
    else if (d === y) y = 0;
    else y = h;
  } else {
    const cx = Math.max(0, Math.min(w, x));
    const cy = Math.max(0, Math.min(h, y));
    d = Math.hypot(x - cx, y - cy);
    x = cx;
    y = cy;
  }
  const t = reach > 0 ? Math.max(0, 1 - d / reach) : 0;
  return { x, y, a: t * t * (3 - 2 * t) };
}

/** One step of the eased brightness: `dt` ms towards `goal`. Settles exactly once close. */
export function easeLight(current: number, goal: number, dt: number): number {
  if (current === goal) return goal;
  const next = current + (goal - current) * (1 - Math.exp(-dt / (goal > current ? RIM_UP_MS : RIM_DOWN_MS)));
  return Math.abs(goal - next) < 0.004 ? goal : next;
}

export interface Rim {
  /** The pointer at `p` (page px). */
  aim(p: { readonly x: number; readonly y: number }): void;
  /** The pointer gone: the light fades out where it is. */
  release(): void;
  /** Out at once (the wake takes the rim over). */
  reset(): void;
  /** Whether a light still shows or moves. */
  busy(): boolean;
  /** The brightness now, for tests. */
  level(): number;
}

/** The rim light of `el`: `box()` is where it is on the page. Writes only custom properties and `data-lit`. */
export function createRim(loop: Loop, el: HTMLElement, box: () => Box, reach = RIM_REACH): Rim {
  let cur = 0;
  let goal = 0;
  let stop: (() => void) | null = null;
  const put = (): void => {
    el.style.setProperty("--la", cur.toFixed(3));
  };
  const settle = (): void => {
    if (cur === 0 && goal === 0) delete el.dataset["lit"];
  };
  const run = (): void => {
    if (loop.reduced()) {
      cur = goal;
      put();
      settle();
      return;
    }
    if (stop) return;
    stop = loop.want((_now, dt) => {
      cur = easeLight(cur, goal, dt);
      put();
      if (cur !== goal) return true;
      stop = null;
      settle();
      return false;
    });
  };
  return {
    aim(p) {
      const at = rimPoint(box(), p, reach);
      el.style.setProperty("--mx", `${at.x.toFixed(1)}px`);
      el.style.setProperty("--my", `${at.y.toFixed(1)}px`);
      goal = at.a;
      // Far from the rim and nothing lit: nothing to draw, not even a frame.
      if (cur === 0 && goal === 0) return;
      el.dataset["lit"] = "true";
      run();
    },
    release() {
      goal = 0;
      if (cur === 0) {
        settle();
        return;
      }
      run();
    },
    reset() {
      stop?.();
      stop = null;
      cur = goal = 0;
      put();
      delete el.dataset["lit"];
    },
    busy: () => cur > 0 || goal > 0,
    level: () => cur,
  };
}
