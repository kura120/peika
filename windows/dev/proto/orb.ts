// Peika's orb on a 2D canvas, from the numbers in the Figma component set
// "Peika orb" (7:16): an angular aurora, a glow (drop shadow behind the node),
// two inner shadows, and per state the rings (Listening) or the arc (Thinking).
// Geometry scales with the instance like Figma's does (the core is half the
// box); stroke widths and shadow radii do not, as in Figma.

import { want, motion, easeOut, springy } from "./loop";

export type OrbState = "resting" | "listening" | "thinking" | "needs" | "quiet" | "home";

type RGBA = readonly [number, number, number, number];
interface Shadow {
  readonly c: RGBA;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}
interface Look {
  readonly stops: ReadonlyArray<readonly [string, number]>;
  /** The gradient transform's rotation (atan2(c, a) of Figma's matrix). */
  readonly phi: number;
  readonly glow: { c: RGBA; r: number } | null;
  readonly inner: readonly Shadow[];
  readonly alpha: number;
}

const VIOLET = "#8B7CFF";
const TEAL = "#5EEAD4";
const PEACH = "#FDBA8C";
const AURORA = [[VIOLET, 0], [TEAL, 0.35], [PEACH, 0.7], [VIOLET, 1]] as const;
const INNER: readonly Shadow[] = [
  { c: [255, 255, 255, 0.65], x: -3, y: -4, r: 6 },
  { c: [26, 13, 77, 0.45], x: 4, y: 6, r: 10 },
];
const rot = (a: number, c: number): number => Math.atan2(c, a);

/** Figma's 7:3 … 7:15, and the hand-drawn orb of Home (10:776, 10:843). */
const LOOKS: Record<OrbState, Look> = {
  resting: { stops: AURORA, phi: 0, glow: { c: [140, 125, 255, 0.55], r: 22 }, inner: INNER, alpha: 1 },
  listening: { stops: AURORA, phi: rot(0.362, 0.932), glow: { c: [94, 235, 212, 0.65], r: 26 }, inner: INNER, alpha: 1 },
  thinking: { stops: AURORA, phi: rot(-0.737, 0.675), glow: { c: [140, 125, 255, 0.7], r: 30 }, inner: INNER, alpha: 1 },
  needs: {
    stops: [["#FDBA74", 0], ["#FB7185", 0.4], ["#FDD98C", 0.75], ["#FDBA74", 1]],
    phi: rot(0.825, 0.565),
    glow: { c: [252, 153, 89, 0.7], r: 28 },
    inner: INNER,
    alpha: 1,
  },
  quiet: {
    stops: [["#6B669E", 0], ["#4D737A", 0.5], ["#6B669E", 1]],
    phi: 0,
    glow: null,
    inner: [{ c: [255, 255, 255, 0.65], x: -3, y: -4, r: 6 }],
    alpha: 0.55,
  },
  home: { stops: AURORA, phi: 0, glow: { c: [140, 125, 255, 0.7], r: 18 }, inner: [{ c: [255, 255, 255, 0.6], x: 0, y: 1, r: 2 }], alpha: 1 },
};

/** Where Figma's angular gradient starts (canvas radians, 0 = 3 o'clock, clockwise). */
const BASE = 0;
const TAU = Math.PI * 2;
const css = (c: RGBA, k = 1): string => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, c[3] * k)).toFixed(3)})`;

export interface OrbOptions {
  /** The largest box the orb takes (Figma instance size). */
  readonly max: number;
  /** Room around the box for the glow. */
  readonly margin?: number;
  /** Home's glow radius (18 in the bar, 28 in the card). */
  readonly homeGlow?: number;
}

export class Orb {
  readonly el: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly side: number;
  private readonly off: [HTMLCanvasElement, HTMLCanvasElement];
  private k = 0;
  private from: OrbState = "resting";
  private to: OrbState = "resting";
  private mix = 1;
  private readonly homeGlow: number;
  // Geometry (parent px): centre and box size, each with where it is heading.
  private cx = 0;
  private cy = 0;
  private s = 0;
  private g0 = { cx: 0, cy: 0, s: 0 };
  private g1 = { cx: 0, cy: 0, s: 0 };
  private gt = 1;
  private gms = 300;
  private mixMs = 320;
  /** Shows the state as drawn in the file, without movement (for comparing). */
  frozen = false;
  /** The voice level (0 to 1), read every frame while listening. */
  voice: () => number = () => 0;
  private l1 = 0;
  private l2 = 0;
  private spin = 0;
  private breath = 0;
  private breathLeft = 0;
  private amp = 0;
  private stop: (() => void) | null = null;
  /**
   * The start-up (startup.ts) wakes the orb with these; at rest they change
   * nothing. twirl: radians added to the aurora's turn (the colours swirl in);
   * white: 0 to 1, the orb as a point of light; alpha: how present it is;
   * glow: a factor on the glow's strength and reach.
   */
  readonly wake = { twirl: 0, white: 0, alpha: 1, glow: 1 };

  constructor(o: OrbOptions) {
    this.side = o.max + 2 * (o.margin ?? 48);
    this.homeGlow = o.homeGlow ?? 18;
    this.el = document.createElement("canvas");
    this.el.className = "orb";
    this.el.style.width = this.el.style.height = `${this.side}px`;
    this.ctx = this.el.getContext("2d")!;
    this.off = [document.createElement("canvas"), document.createElement("canvas")];
  }

  get state(): OrbState {
    return this.to;
  }

  /** Device px per CSS px of the parent; the canvas is redrawn crisp at it. */
  scale(k: number): void {
    if (Math.abs(k - this.k) < 1e-3) return;
    this.k = k;
    const px = Math.round(this.side * k);
    for (const c of [this.el, ...this.off]) {
      c.width = px;
      c.height = px;
    }
    this.draw();
  }

  /** Moves the orb: its centre in the parent and its box size. */
  place(cx: number, cy: number, s: number, ms = 300): void {
    if (ms <= 0 || motion.reduced || this.s === 0) {
      this.cx = cx;
      this.cy = cy;
      this.s = s;
      this.g1 = { cx, cy, s };
      this.gt = 1;
      this.layout();
      this.draw();
      return;
    }
    this.g0 = { cx: this.cx, cy: this.cy, s: this.s };
    this.g1 = { cx, cy, s };
    this.gt = 0;
    this.gms = ms;
    this.run();
  }

  set(state: OrbState, ms = 320): void {
    if (state === this.to && this.mix >= 1) return;
    this.from = this.mix >= 0.5 ? this.to : this.from;
    this.to = state;
    this.mix = ms <= 0 || motion.reduced ? 1 : 0;
    this.mixMs = ms;
    // Four breaths, in step with the bar (main.ts, breathe), then still.
    if (state === "needs") this.breathLeft = 4;
    this.run();
    this.draw();
  }

  /** Stops every movement and shows the state as Figma draws it. */
  still(): void {
    this.l1 = this.l2 = 0;
    this.breath = 0;
    this.breathLeft = 0;
    this.amp = 0;
    this.spin = 0;
    this.draw();
  }

  private live(): boolean {
    if (motion.reduced || this.frozen) return false;
    return this.to === "listening" || this.to === "thinking" || (this.to === "needs" && this.breathLeft > 0);
  }

  private run(): void {
    if (this.stop) return;
    this.stop = want((_now, dt) => {
      let busy = false;
      if (this.gt < 1) {
        this.gt = Math.min(1, this.gt + dt / this.gms);
        const e = springy(this.gt);
        this.cx = this.g0.cx + (this.g1.cx - this.g0.cx) * e;
        this.cy = this.g0.cy + (this.g1.cy - this.g0.cy) * e;
        this.s = Math.max(1, this.g0.s + (this.g1.s - this.g0.s) * e);
        this.layout();
        busy = this.gt < 1 || busy;
      }
      if (this.mix < 1) {
        this.mix = Math.min(1, this.mix + dt / this.mixMs);
        busy = busy || this.mix < 1;
      }
      const alive = this.live();
      this.amp += ((alive ? 1 : 0) - this.amp) * Math.min(1, dt / 320);
      if (alive || this.amp > 0.01 || this.l1 > 0.003 || this.l2 > 0.003) {
        busy = true;
        // The inner ring follows the voice quickly, the outer one a little later.
        const v = alive && this.to === "listening" ? this.voice() : 0;
        this.l1 += (v - this.l1) * Math.min(1, dt / 70);
        this.l2 += (v - this.l2) * Math.min(1, dt / 180);
        if (this.to === "thinking" && alive) this.spin = (this.spin + dt * 0.0042) % TAU;
        const period = this.to === "needs" ? 1800 : 2600;
        const before = this.breath;
        this.breath = (this.breath + dt / period) % 1;
        if (this.to === "needs" && this.breath < before) this.breathLeft--;
      } else {
        this.amp = 0;
        this.l1 = this.l2 = 0;
      }
      this.draw();
      if (!busy) this.stop = null;
      return busy;
    });
  }

  private layout(): void {
    const h = this.side / 2;
    this.el.style.transform = `translate(${(this.cx - h).toFixed(2)}px, ${(this.cy - h).toFixed(2)}px)`;
  }

  /** Paints one look into an offscreen canvas. */
  private layer(c: HTMLCanvasElement, look: Look, state: OrbState): void {
    const x = c.getContext("2d")!;
    const k = this.k;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, c.width, c.height);
    x.setTransform(k, 0, 0, k, 0, 0);
    const m = this.side / 2;
    const R = this.s / 4;
    if (R <= 0) return;
    const fill = x.createConicGradient(BASE - look.phi + this.wake.twirl, m, m);
    for (const [hex, at] of look.stops) fill.addColorStop(at, hex);
    // The glow, breathing a little while the orb is alive.
    if (look.glow) {
      const swell = state === "listening" ? 0.25 * this.l2 : state === "thinking" || state === "needs" ? 0.18 * this.amp * Math.sin(this.breath * TAU) : 0;
      const r = state === "home" ? this.homeGlow : look.glow.r;
      x.save();
      const wg = this.wake.glow;
      x.shadowColor = css(look.glow.c, (1 + swell) * wg);
      x.shadowBlur = r * (1 + swell * 0.6) * wg * k;
      x.fillStyle = fill;
      x.beginPath();
      x.arc(m, m, R, 0, TAU);
      x.fill();
      x.restore();
    }
    x.fillStyle = fill;
    x.beginPath();
    x.arc(m, m, R, 0, TAU);
    x.fill();
    // Inner shadows: a ring around the circle, drawn far away, whose shadow
    // is moved back over the circle and clipped to it.
    for (const sh of look.inner) {
      const far = this.side * 2;
      x.save();
      x.beginPath();
      x.arc(m, m, R, 0, TAU);
      x.clip();
      x.shadowColor = css(sh.c);
      x.shadowBlur = sh.r * k;
      x.shadowOffsetX = (sh.x + far) * k;
      x.shadowOffsetY = sh.y * k;
      x.fillStyle = "#000";
      x.beginPath();
      x.rect(m - far - R - 60, m - R - 60, 2 * R + 120, 2 * R + 120);
      x.arc(m - far, m, R, 0, TAU, true);
      x.fill("evenodd");
      x.restore();
    }
  }

  private weight(s: OrbState): number {
    return (this.to === s ? this.mix : 0) + (this.from === s && this.to !== s ? 1 - this.mix : 0);
  }

  draw(): void {
    if (!this.k || this.s <= 0) return;
    const x = this.ctx;
    const k = this.k;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, this.el.width, this.el.height);
    x.setTransform(k, 0, 0, k, 0, 0);
    const m = this.side / 2;
    const S = this.s;

    // The rings (Listening, 7:6 and 7:7): 1.5 px inside strokes.
    const wl = this.weight("listening");
    if (wl > 0) {
      x.lineWidth = 1.5;
      const r1 = (S * 92) / 96 / 2 - 0.75;
      const r2 = (S * 74) / 96 / 2 - 0.75;
      x.strokeStyle = `rgba(94,234,212,${(0.25 * wl * (1 + 1.2 * this.l2)).toFixed(3)})`;
      x.beginPath();
      x.arc(m, m, r1 * (1 + 0.12 * this.l2), 0, TAU);
      x.stroke();
      x.strokeStyle = `rgba(94,234,212,${(Math.min(1, 0.5 * wl * (1 + 0.8 * this.l1))).toFixed(3)})`;
      x.beginPath();
      x.arc(m, m, r2 * (1 + 0.09 * this.l1), 0, TAU);
      x.stroke();
    }
    // The arc (Thinking, 7:10): an annulus sector, inner radius 93 %.
    const wt = this.weight("thinking");
    if (wt > 0) {
      const Ro = (S * 70) / 96 / 2;
      const Ri = Ro * 0.93;
      const a0 = -1.2 + this.spin;
      const a1 = 1.4 + this.spin;
      x.fillStyle = `rgba(191,178,255,${wt.toFixed(3)})`;
      x.beginPath();
      x.arc(m, m, Ro, a0, a1);
      x.arc(m, m, Ri, a1, a0, true);
      x.closePath();
      x.fill();
    }
    // The core, as a cross-fade of the two looks.
    const pairs: Array<[OrbState, number]> = [];
    if (this.mix < 1 && this.from !== this.to) pairs.push([this.from, 1 - easeOut(this.mix)]);
    pairs.push([this.to, this.mix < 1 && this.from !== this.to ? easeOut(this.mix) : 1]);
    x.setTransform(1, 0, 0, 1, 0, 0);
    // "lighter" adds the two pictures, so w and 1 - w sum to a full orb
    // (source-over would dip to 75 % half-way). The rings and the arc are
    // drawn first, like the layer order of the component.
    const core = this.off[1];
    const cx = core.getContext("2d")!;
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.clearRect(0, 0, core.width, core.height);
    pairs.forEach(([st, w]) => {
      const look = LOOKS[st];
      const c = this.off[0];
      this.layer(c, look, st);
      cx.globalCompositeOperation = "lighter";
      cx.globalAlpha = w * look.alpha * this.wake.alpha;
      cx.drawImage(c, 0, 0);
    });
    // Waking: a point of light first, the colours under it as it fades.
    if (this.wake.white > 0) {
      cx.globalCompositeOperation = "source-atop";
      cx.globalAlpha = Math.min(1, this.wake.white);
      cx.fillStyle = "#fffaf2";
      cx.fillRect(0, 0, core.width, core.height);
    }
    cx.globalCompositeOperation = "source-over";
    cx.globalAlpha = 1;
    x.drawImage(core, 0, 0);
  }
}
