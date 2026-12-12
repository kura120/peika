// The light on the glass rims, eased (round 9). The pointer sets where each
// rim's light is (--mx, --my: the point of the rim nearest it, at once) and
// how bright it should be there; the brightness (--la) eases towards that, a
// little fast going up, slower coming down. When the pointer goes away (out of
// reach, out of the window, the shell's cursor feed ending, a state the light
// does not belong to) the light fades out where it last was: it never jumps
// to a corner or to a fixed brightness. The lit rim with no light is drawn
// exactly as the resting rim (proto.css), so `.lit` comes off once every light
// is out without anything changing on screen, and the loop stops: no frame
// while nothing moves.

import { rimPoint } from "./dom";
import { want, motion } from "./loop";

/** How fast the light comes and goes (ms, an exponential's time constant). */
const UP = 45;
const DOWN = 200;

interface Light {
  cur: number;
  goal: number;
}

export class RimGlow {
  private readonly lights = new Map<HTMLElement, Light>();
  private stop: (() => void) | null = null;

  /** `host` carries `.lit` while any light shows; `reach` is the rim light's reach (px). */
  constructor(
    private readonly host: HTMLElement,
    private readonly reach: number,
  ) {}

  /** The pointer at `p`: each rim's light moves there and heads for its strength. */
  aim(els: Iterable<HTMLElement>, p: { clientX: number; clientY: number }): void {
    for (const c of els) {
      const { x, y, a } = rimPoint(c, p, this.reach);
      let l = this.lights.get(c);
      if (!l) this.lights.set(c, (l = { cur: 0, goal: 0 }));
      c.style.setProperty("--mx", `${x.toFixed(1)}px`);
      c.style.setProperty("--my", `${y.toFixed(1)}px`);
      l.goal = a;
    }
    // Far from every rim and nothing lit: nothing to draw, not even a frame.
    if (!this.busy) return;
    this.host.classList.add("lit");
    this.run();
  }

  /** The pointer gone: every light fades out where it is. */
  release(): void {
    for (const l of this.lights.values()) l.goal = 0;
    this.run();
  }

  /** Out at once (the start-up takes the bar's rim over). */
  reset(): void {
    this.stop?.();
    this.stop = null;
    for (const [c, l] of this.lights) {
      l.cur = l.goal = 0;
      c.style.setProperty("--la", "0");
    }
    this.host.classList.remove("lit");
  }

  /** Whether a light still shows or moves. */
  get busy(): boolean {
    for (const l of this.lights.values()) if (l.cur > 0 || l.goal > 0) return true;
    return false;
  }

  private run(): void {
    if (motion.reduced) {
      for (const [c, l] of this.lights) {
        l.cur = l.goal;
        c.style.setProperty("--la", l.cur.toFixed(3));
      }
      this.settle();
      return;
    }
    if (this.stop) return;
    this.stop = want((_now, dt) => {
      let moving = false;
      for (const [c, l] of this.lights) {
        if (l.cur === l.goal) continue;
        l.cur += (l.goal - l.cur) * (1 - Math.exp(-dt / (l.goal > l.cur ? UP : DOWN)));
        if (Math.abs(l.goal - l.cur) < 0.004) l.cur = l.goal;
        c.style.setProperty("--la", l.cur.toFixed(3));
        if (l.cur !== l.goal) moving = true;
      }
      if (!moving) {
        this.stop = null;
        this.settle();
      }
      return moving;
    });
  }

  private settle(): void {
    if (!this.busy) this.host.classList.remove("lit");
  }
}
