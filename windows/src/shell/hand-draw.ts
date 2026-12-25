// Your hand over Home's cards: its bones, the brackets that glide from card to
// card, the dots around it and the cards leaning towards it. Drawn on every
// frame of Home's loop, between the camera's pictures, and only while the
// camera is on; stopped, it leaves nothing behind. The colours are the look's
// own (glass-tokens.css), read once at each start.

import { joint, type Mark } from "./hand-aim";
import { h } from "./dom";
import type { Loop } from "./loop";

export interface Spot {
  x: number;
  y: number;
}
export interface Ghost {
  readonly id: number;
  /** Where the hand points on the page. */
  readonly at: Spot;
  readonly points: readonly Mark[];
  /** The spot in the picture, mirrored, that is drawn there. */
  readonly spot: Spot;
  readonly gap: number;
  /** How far it is pulled towards you, 0 where it took control: closer is bigger. */
  readonly pulled: number;
  /** Only this one does anything; the other is there to be seen. */
  readonly lead: boolean;
  /** 0 to 1: how far it is towards taking control. */
  readonly ready: number;
}
export interface Scene {
  readonly hands: readonly Ghost[];
  /** The camera picture's width over its height. */
  readonly ratio: number;
  /** The leading hand holds a card or a button. */
  readonly pinch: boolean;
  readonly target: HTMLElement | null;
  /** The brackets sit on the target instead of gliding to it. */
  readonly snap: boolean;
  /** 0 to 1: how long a pinch has been held on a button that wants it held. */
  readonly hold: number;
  readonly tag: string;
  readonly cards: readonly HTMLElement[];
  readonly open: boolean;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Drawn {
  x: number;
  y: number;
  pts: Spot[];
  shown: number;
  lit: number;
  squeeze: number;
  ready: number;
  big: number;
  seen: boolean;
}

const FINGERS = [[0, 5, 9, 13, 17, 0], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
const GRIPPERS = [[0, 1, 2, 3, 4], [5, 6, 7, 8]];
const SPAN = 80; // your palm on the page, px
const GRID = 22;
const REACH = 210;
const EDGE = "#0C0E11"; // the dark edge under the light lines, so they read on any card
const FULL = Math.PI * 2;

export interface HandLayer {
  readonly canvas: HTMLCanvasElement;
  start(): void;
  stop(): void;
}

/** `each` runs first on every frame, with the seconds since the last one; then `scene` is drawn. */
export function createHandLayer(loop: Loop, scene: () => Scene, each: (dt: number) => void): HandLayer {
  const canvas = h("canvas", "pk-hand-layer");
  canvas.setAttribute("aria-hidden", "true");
  const g = canvas.getContext("2d");
  const leans = new Map<HTMLElement, { x: number; y: number; s: number }>();
  const drawn = new Map<number, Drawn>();
  let end: (() => void) | null = null;
  let hand: Drawn | null = null; // the leading one
  let box: Box | null = null;
  let squeeze = 0;
  let ripple = 1;
  let was = false;
  let shown = 0;
  let paper = "";
  let blue = "";
  let red = "";
  let fill = "";

  /** The colour and the strength of what is drawn next. */
  const ink = (c: CanvasRenderingContext2D, color: string, alpha: number): void => {
    c.strokeStyle = c.fillStyle = color;
    c.globalAlpha = Math.max(0, Math.min(1, alpha));
  };

  function lean(s: Scene, dt: number): Box[] {
    const k = 1 - Math.exp(-14 * dt);
    // Every card is read first and moved after, so the page is laid out once.
    const rects = s.cards.map((card) => {
      const r = card.getBoundingClientRect();
      const l = leans.get(card) ?? { x: 0, y: 0, s: 1 };
      const w = r.width / l.s;
      const height = r.height / l.s;
      return { x: r.left + r.width / 2 - l.x - w / 2, y: r.top + r.height / 2 - l.y - height / 2, w, h: height };
    });
    s.cards.forEach((card, i) => {
      const r = rects[i];
      if (!r) return;
      const l = leans.get(card) ?? { x: 0, y: 0, s: 1 };
      let to = { x: 0, y: 0, s: 1 };
      if (hand && !s.open && !loop.reduced()) {
        const dx = hand.x - (r.x + r.w / 2);
        const dy = hand.y - (r.y + r.h / 2);
        const near = Math.exp(-((dx / 260) ** 2) - (dy / 170) ** 2);
        to = { x: Math.max(-1, Math.min(1, dx / 160)) * near * 2, y: Math.max(-1, Math.min(1, dy / 120)) * near * 2, s: card === s.target ? 1.02 - squeeze * 0.045 : 1 - near * 0.015 };
      }
      l.x += (to.x - l.x) * k;
      l.y += (to.y - l.y) * k;
      l.s += (to.s - l.s) * k;
      leans.set(card, l);
      card.style.translate = `${l.x.toFixed(2)}px ${l.y.toFixed(2)}px`;
      card.style.scale = l.s.toFixed(4);
    });
    return rects;
  }

  function dots(c: CanvasRenderingContext2D, rects: readonly Box[], at: Spot): void {
    const x0 = Math.ceil((at.x - REACH) / GRID) * GRID;
    const y0 = Math.ceil((at.y - REACH) / GRID) * GRID;
    ink(c, blue, 0.7 * shown);
    c.beginPath();
    for (let y = y0; y < at.y + REACH; y += GRID) {
      for (let x = x0; x < at.x + REACH; x += GRID) {
        const d = Math.hypot(x - at.x, y - at.y) / REACH;
        if (d >= 1 || rects.some((r) => x > r.x - 5 && x < r.x + r.w + 5 && y > r.y - 5 && y < r.y + r.h + 5)) continue;
        const r = 4.6 * (1 - d) ** 1.4 * (1 + squeeze * 0.5);
        c.moveTo(x + r, y);
        c.arc(x, y, r, 0, FULL);
      }
    }
    c.fill();
  }

  function brackets(c: CanvasRenderingContext2D, s: Scene, dt: number): void {
    const el = shown > 0.02 ? s.target : null;
    if (!el) {
      box = null;
      return;
    }
    const r = el.getBoundingClientRect();
    const to: Box = { x: r.left, y: r.top, w: r.width, h: r.height };
    box ??= to;
    // In your hand the brackets are on the card; free, they glide to the next one.
    const k = s.snap ? 1 : 1 - Math.exp(-20 * dt);
    for (const i of ["x", "y", "w", "h"] as const) box[i] += (to[i] - box[i]) * k;
    const small = Math.min(1, box.h / 90); // round a button they are smaller and closer
    const out = (11 - squeeze * 7) * (0.45 + 0.55 * small);
    const left = box.x - out;
    const top = box.y - out;
    const right = box.x + box.w + out;
    const bottom = box.y + box.h + out;
    const arm = 4 + 12 * small;
    const bend = 5 + 3 * small;
    ink(c, paper, (s.pinch ? 0.95 : 0.75) * shown);
    c.lineWidth = s.pinch ? 2.5 : 1.75;
    c.beginPath();
    for (const [x, y, sx, sy] of [[left, top, 1, 1], [right, top, -1, 1], [right, bottom, -1, -1], [left, bottom, 1, -1]] as const) {
      c.moveTo(x, y + sy * (arm + bend));
      c.lineTo(x, y + sy * bend);
      c.quadraticCurveTo(x, y, x + sx * bend, y);
      c.lineTo(x + sx * (arm + bend), y);
    }
    c.stroke();
    if (s.tag === "") return;
    c.font = '600 11px ui-monospace, "Cascadia Mono", Consolas, monospace';
    c.textAlign = "right";
    const w = c.measureText(s.tag).width;
    ink(c, fill, 0.92 * shown);
    c.beginPath();
    c.roundRect(right - 30 - w - 16, top - 11, w + 16, 21, 7);
    c.fill();
    ink(c, paper, shown);
    c.fillText(s.tag, right - 38, top + 4);
  }

  function bones(c: CanvasRenderingContext2D, one: Drawn, pinch: boolean): void {
    const at = (i: number): [number, number] => {
      const q = one.pts[i] ?? { x: 0, y: 0 };
      return [one.x + q.x * SPAN * one.big, one.y + q.y * SPAN * one.big];
    };
    const lines = (all: readonly number[][], width: number): void => {
      c.lineWidth = width * (0.5 + 0.5 * one.big);
      c.beginPath();
      for (const bone of all) bone.forEach((i, n) => (n ? c.lineTo(...at(i)) : c.moveTo(...at(i))));
      c.stroke();
    };
    const ring = (x: number, y: number, r: number): void => {
      c.beginPath();
      c.arc(x, y, r, 0, FULL);
    };
    const { lit } = one;
    c.lineCap = c.lineJoin = "round";
    // A hand that is only there to be seen is blue and thinner.
    const tint = lit > 0.5 ? paper : blue;
    ink(c, EDGE, (0.25 + 0.45 * lit) * one.shown);
    lines([...FINGERS, ...GRIPPERS], 5 + 2 * lit);
    ink(c, tint, (0.45 + 0.27 * lit) * one.shown);
    lines(FINGERS, 1.75 + 0.75 * lit);
    ink(c, tint, (0.55 + 0.45 * lit) * one.shown);
    lines(GRIPPERS, 2 + 1.5 * lit);
    ink(c, blue, (0.5 + 0.5 * lit) * one.shown);
    for (let i = 0; i < 21; i += 1) {
      if (i === 4 || i === 8) continue;
      ring(...at(i), (2 + 0.75 * lit) * one.big);
      c.fill();
    }
    const thumb = at(4);
    const index = at(8);
    const mid: [number, number] = [(thumb[0] + index[0]) / 2, (thumb[1] + index[1]) / 2];
    if (one.ready > 0.02 && lit < 0.95) {
      // Taking control: the ring closes, then the hand lights up.
      ink(c, paper, 0.9 * one.shown * (1 - lit));
      c.lineWidth = 3;
      c.beginPath();
      c.arc(...mid, 34, -Math.PI / 2, -Math.PI / 2 + FULL * one.ready);
      c.stroke();
    }
    if (lit > 0.05) {
      // The thread between the fingers gets brighter as they close.
      ink(c, blue, (0.25 + one.squeeze * 0.75) * one.shown * lit);
      c.lineWidth = 1.5 + one.squeeze * 2;
      c.beginPath();
      c.moveTo(...thumb);
      c.lineTo(...index);
      c.stroke();
    }
    ink(c, pinch ? blue : tint, (0.55 + 0.45 * lit) * one.shown);
    for (const tip of [thumb, index]) {
      ring(...tip, (pinch ? 8 : 4 + 2 * lit) * one.big);
      c.fill();
    }
    if (one === hand && ripple < 1) {
      ink(c, blue, (1 - ripple) * one.shown);
      c.lineWidth = 2;
      ring(...mid, 8 + 40 * (1 - (1 - ripple) ** 3));
      c.stroke();
    }
  }

  /** Brings the drawn hands towards where they are now; one that is gone fades. */
  function move(s: Scene, dt: number): void {
    const ease = (k: number): number => 1 - Math.exp(-k * dt);
    hand = null;
    for (const one of drawn.values()) one.seen = false;
    for (const { id, at, spot, points: p, lead, gap, pulled, ready } of s.hands) {
      const cx = 1 - spot.x / s.ratio;
      const size = Math.max(1e-4, Math.hypot((joint(p, 0).x - joint(p, 9).x) * s.ratio, joint(p, 0).y - joint(p, 9).y), Math.hypot((joint(p, 5).x - joint(p, 17).x) * s.ratio, joint(p, 5).y - joint(p, 17).y) * 1.3);
      const pts = p.map((q) => ({ x: ((cx - q.x) * s.ratio) / size, y: (q.y - spot.y) / size }));
      let one = drawn.get(id);
      if (!one) drawn.set(id, (one = { x: at.x, y: at.y, pts, shown: 0, lit: 0, squeeze: 0, ready: 0, big: 1, seen: true }));
      Object.assign(one, { x: at.x, y: at.y, seen: true });
      one.pts.forEach((q, i) => {
        const to = pts[i] ?? q;
        q.x += (to.x - q.x) * ease(24);
        q.y += (to.y - q.y) * ease(24);
      });
      one.lit += ((lead ? 1 : 0) - one.lit) * ease(12);
      one.big += (Math.min(1.8, Math.max(0.8, Math.exp(pulled))) - one.big) * ease(16);
      one.ready += (ready - one.ready) * ease(30);
      one.squeeze += ((lead ? (s.pinch ? 1 : Math.min(1, Math.max(0, (0.75 - gap) / 0.45))) : 0) - one.squeeze) * ease(26);
      if (lead) hand = one;
    }
    for (const [id, one] of drawn) {
      one.shown += ((one.seen ? 1 : 0) - one.shown) * ease(10);
      if (!one.seen && one.shown < 0.02) drawn.delete(id);
    }
    squeeze = hand?.squeeze ?? 0;
    shown += ((hand ? 1 : 0) - shown) * ease(10);
    if (s.pinch && !was) ripple = 0;
    was = s.pinch;
    ripple = Math.min(1, ripple + dt * 2.4);
  }

  function frame(ms: number): boolean {
    const dt = Math.min(0.05, ms / 1000);
    each(dt);
    // `each` may have ended it: a press can close Home.
    if (!end || !g) return false;
    const s = scene();
    const room = canvas.getBoundingClientRect();
    const dpr = globalThis.devicePixelRatio || 1;
    const W = Math.round(room.width * dpr);
    const H = Math.round(room.height * dpr);
    if (canvas.width !== W || canvas.height !== H) [canvas.width, canvas.height] = [W, H];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    // From here on in the page's own pixels, wherever Home is on it.
    g.setTransform(dpr, 0, 0, dpr, -room.left * dpr, -room.top * dpr);
    move(s, dt);
    const rects = lean(s, dt);
    if (hand && !s.open) dots(g, rects, hand);
    brackets(g, s, dt);
    for (const one of drawn.values()) if (one !== hand) bones(g, one, false);
    if (hand) bones(g, hand, s.pinch);
    if (hand && s.hold > 0) {
      g.lineCap = "round";
      g.lineWidth = 6;
      for (const [color, alpha, part] of [[EDGE, 0.55, 1], [red, 1, s.hold]] as const) {
        ink(g, color, alpha);
        g.beginPath();
        g.arc(hand.x, hand.y, 34, -Math.PI / 2, -Math.PI / 2 + FULL * part);
        g.stroke();
      }
    }
    return true;
  }

  return {
    canvas,
    start() {
      if (end) return;
      const style = getComputedStyle(canvas);
      const read = (name: string): string => style.getPropertyValue(name).trim();
      paper = read("--look-primary");
      blue = read("--look-accent");
      red = read("--look-failed");
      fill = read("--look-fill-hex");
      end = loop.want((_now, ms) => frame(ms));
    },
    stop() {
      end?.();
      end = null;
      g?.setTransform(1, 0, 0, 1, 0, 0);
      g?.clearRect(0, 0, canvas.width, canvas.height);
      for (const card of leans.keys()) card.style.translate = card.style.scale = "";
      leans.clear();
      drawn.clear();
      hand = box = null;
      shown = squeeze = 0;
    },
  };
}
