// What the voice looks like, as pure functions: no DOM, no clock, no ask. The
// weights that blend the states, the ring that holds the last second of
// loudness, the threads as points, where the veil and its card go, and the
// words the card says. bar-voice-draw.ts strokes what this computes;
// bar-voice-loop.ts steps it.

import type { Label, Point, Rect, RequestRoom, VoiceState } from "../contract/index";
import { placePanel, requestRect, type Size } from "./bar-model";

// ------------------------------------------------------------------ states

export const VEIL_STATES = ["listening", "thinking", "speaking", "stopped", "muted", "error"] as const;
export type VeilState = (typeof VEIL_STATES)[number];
export const isVeil = (state: string): state is VeilState => (VEIL_STATES as readonly string[]).includes(state);
/** Listening, thinking or speaking: the picture moves. */
const isLive = (state: VeilState | "ready"): boolean => state === "listening" || state === "thinking" || state === "speaking";
/** The states the loudness is for. */
export const hears = (state: string): boolean => state === "listening" || state === "speaking";

/** Per state, in the order of VEIL_STATES. A blended value is the sum over the weights. */
export const TABLE = {
  span: [4.5, 5.7, 5.2, 4.6, 6, 4.6],
  radius: [46, 54, 52, 20, 9, 42],
  amp: [56, 0, 58, 0, 0, 0],
  twist: [0.95, 2.9, 1.3, 0.05, 0.1, 0.9],
  length: [150, 150, 154, 150, 92, 132],
  drag: [34, 0, 34, 0, 0, 0],
  base: [0.42, 0.5, 0.42, 0.6, 0.8, 0.5],
} as const satisfies Record<string, readonly number[]>;

export const RING = 128;
export const RING_AGE = 74;
const TICK = 1 / 60;
export const OPEN_S = 0.85;
export const CLOSE_S = 0.6;

export interface Veil {
  state: VeilState | "ready";
  /** 0 to 1. */
  open: number;
  /** The newest sample; `level` follows it. */
  target: number;
  level: number;
  live: number;
  /** Time of the sway, and of the turn of thinking. Both stand still when `live` is 0. */
  time: number;
  spin: number;
  readonly w: number[];
  readonly ring: Float32Array;
  head: number;
  acc: number;
  /** Reduced motion: the picture is one still shape per state. */
  reduced: boolean;
}

export const newVeil = (): Veil => ({ state: "ready", open: 0, target: 0, level: 0, live: 0, time: 0, spin: 0, w: VEIL_STATES.map(() => 0), ring: new Float32Array(RING), head: 0, acc: 0, reduced: false });

const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const smooth = (a: number, b: number, x: number): number => {
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const outCubic = (x: number): number => 1 - (1 - clamp(x)) ** 3;
const hash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
export const weight = (v: Veil, state: VeilState): number => v.w[VEIL_STATES.indexOf(state)] ?? 0;
const blend = (v: Veil, row: readonly number[]): number => {
  let sum = 0;
  for (let i = 0; i < row.length; i++) sum += (v.w[i] ?? 0) * (row[i] ?? 0);
  return sum;
};

/** The state changed. From closed, the weights are set at once and the ring is empty; returns whether that was an opening. */
export function setVeilState(v: Veil, state: VeilState | "ready"): boolean {
  const opening = state !== "ready" && v.open === 0;
  if (opening) {
    v.ring.fill(0);
    v.level = 0;
    v.target = 0;
    v.acc = 0;
    VEIL_STATES.forEach((one, i) => (v.w[i] = one === state ? 1 : 0));
  }
  v.state = state;
  if (!hears(state)) v.target = 0;
  return opening;
}

/** A sample of the stream: it only sets the target. NaN is silence. */
export const setLevel = (v: Veil, level: number): void => {
  v.target = hears(v.state) && !Number.isNaN(level) ? clamp(level) : 0;
};

/** Moves everything on by `dt` seconds. */
export function stepVeil(v: Veil, dt: number): void {
  const shown = v.state !== "ready";
  const live = isLive(v.state);
  if (v.reduced) {
    v.open = shown ? 1 : 0;
    if (shown) VEIL_STATES.forEach((one, i) => (v.w[i] = one === v.state ? 1 : 0));
    v.level = v.target;
    v.live = live ? 1 : 0;
    return;
  }
  v.open = shown ? Math.min(1, v.open + dt / OPEN_S) : Math.max(0, v.open - dt / CLOSE_S);
  if (shown) {
    const k = 1 - Math.exp(-dt / 0.16);
    VEIL_STATES.forEach((one, i) => {
      const goal = one === v.state ? 1 : 0;
      const next = (v.w[i] ?? 0) + (goal - (v.w[i] ?? 0)) * k;
      v.w[i] = Math.abs(goal - next) < 0.003 ? goal : next;
    });
  }
  v.level += (v.target - v.level) * (1 - Math.exp(-dt / (v.target > v.level ? 0.03 : 0.15)));
  if (v.level < 0.003 && v.target === 0) v.level = 0;
  const to = live ? 1 : 0;
  v.live += (to - v.live) * (1 - Math.exp(-dt / 0.25));
  if (Math.abs(to - v.live) < 0.004) v.live = to;
  v.time += dt * v.live;
  v.spin += dt * v.live * (0.16 + 0.75 * weight(v, "thinking"));
  // The ring has its own clock, so it does not depend on the frame rate.
  v.acc += dt;
  while (v.acc >= TICK - 1e-9) {
    v.acc -= TICK;
    if (!live) continue;
    v.head = (v.head + 1) % RING;
    v.ring[v.head] = v.level;
  }
}

/** The ring read between two slots; age 0 is the newest. */
export function ringAt(v: Veil, age: number): number {
  const at = clamp(Number.isNaN(age) ? 0 : age, 0, RING - 2);
  const whole = Math.floor(at);
  const part = at - whole;
  return (v.ring[(v.head - whole + RING * 2) % RING] ?? 0) * (1 - part) + (v.ring[(v.head - whole - 1 + RING * 2) % RING] ?? 0) * part;
}

const settled = (v: Veil): boolean => v.w.every((one) => one === 0 || one === 1);

/** Whether another frame would draw another picture. */
export function isMoving(v: Veil): boolean {
  if (v.reduced) return false;
  if (v.state === "ready") return v.open > 0;
  if (v.open < 1 || isLive(v.state)) return true;
  return v.live > 0 || v.level > 0 || !settled(v);
}

/** Listening to silence: only the slow sway moves, so half the frames are enough. */
export const isSilent = (v: Veil): boolean => v.state === "listening" && v.open === 1 && v.live === 1 && v.level === 0 && v.target === 0 && settled(v) && v.ring.every((one) => one === 0);

// ---------------------------------------------------------------- threads

export const POINTS = 10;
export const LADDER = [92, 60, 36] as const;
const THREADS = LADDER[0];
const CAM = 420;
const TILT = 0.13;

/** One picture: reused from frame to frame, so drawing makes no garbage. */
export interface Shape {
  count: number;
  /** x, y, z of each point of each thread. */
  readonly points: Float32Array;
  readonly strength: Float32Array;
  readonly near: Float32Array;
  /** 1, or less where threads bunch at the edge of the shape: light adds up there, and an edge must not become an outline. */
  readonly thin: Float32Array;
  /** The last point before the break, or 99 for none. */
  readonly cut: Uint8Array;
  /** Far threads first. */
  readonly order: number[];
  un: number;
  length: number;
}

export const newShape = (): Shape => ({ count: 0, points: new Float32Array(THREADS * POINTS * 3), strength: new Float32Array(THREADS), near: new Float32Array(THREADS), thin: new Float32Array(THREADS), cut: new Uint8Array(THREADS), order: [], un: 0, length: 0 });

/** How far apart two threads have to be, in px, to shine fully. */
const EVEN_GAP = 2.4;

/** The gap from a thread to the one before it (the first, to the one after) where they are closest, of three heights. */
function gapAt(shape: Shape, i: number): number {
  const other = i === 0 ? 1 : i - 1;
  let least = Number.POSITIVE_INFINITY;
  for (const j of [2, 4, 6]) {
    const a = (i * POINTS + j) * 3;
    const b = (other * POINTS + j) * 3;
    least = Math.min(least, Math.hypot((shape.points[a] ?? 0) - (shape.points[b] ?? 0), (shape.points[a + 1] ?? 0) - (shape.points[b + 1] ?? 0)));
  }
  return least;
}

/** The veil as `count` threads. Pure but for `out`, which it fills. Closed, there are none. `boost` is the extra brightness of more contrast. */
export function shapeVeil(v: Veil, count: number, out: Shape, boost = 0): Shape {
  out.order.length = 0;
  out.count = v.open <= 0 ? 0 : Math.min(count, THREADS);
  if (out.count === 0) return out;
  const un = outCubic((v.open - 0.22) / 0.78);
  const fall = outCubic(smooth(0, 0.8, v.open));
  const think = weight(v, "thinking");
  const speak = weight(v, "speaking");
  const stop = weight(v, "stopped");
  const mute = weight(v, "muted");
  const error = weight(v, "error");
  const heard = weight(v, "listening") + speak;
  const span = blend(v, TABLE.span);
  const radius = blend(v, TABLE.radius) * un;
  const amp = blend(v, TABLE.amp) * un;
  const twist = blend(v, TABLE.twist);
  const length = blend(v, TABLE.length) * fall;
  const drag = blend(v, TABLE.drag);
  const base = clamp(blend(v, TABLE.base) + boost);
  const T = v.reduced ? 0 : v.time;
  out.un = un;
  out.length = length;
  for (let i = 0; i < out.count; i++) {
    const s = i / (out.count - 1);
    const a = Math.PI * 0.5 + 0.55 - s * span + think * (v.reduced ? 0 : v.spin) * 1.5 + 0.1 * Math.sin(T * 0.6);
    const lv = v.reduced ? heard * (0.28 + 0.5 * Math.abs(Math.sin(i * 0.21)) * (1 - s * 0.6)) : heard > 0.01 ? ringAt(v, s * RING_AGE) : 0;
    const lvp = lv * (1 - 0.35 * s);
    const rest = think * 0.08 * Math.sin(s * 12.6 - T * 4);
    const R = radius * (1 + rest) + amp * lvp;
    const L = length * (1 + rest * 0.5) + drag * lvp + (error * (hash(i + 3) * 18 - 6) + stop * hash(i) * 8) * fall;
    const cut = error > 0.4 && i % 3 !== 1 ? 4 + Math.floor(hash(i * 3.1) * 2) : 99;
    const at = i * POINTS * 3;
    for (let j = 0; j < POINTS; j++) {
      const u = j / (POINTS - 1);
      const b0 = Math.max(0, Math.sin(Math.min(1, u * 1.04) * (stop > 0.5 ? 1.5 : 2.02))) ** 0.86;
      const tied = u < 0.34 ? Math.sin((u / 0.34) * Math.PI) : u < 0.4 ? 0 : ((u - 0.4) / 0.6) ** 0.55 * 2.1;
      const rip = v.reduced ? 0 : speak * lvp * 8 * Math.sin(u * 7 - T * 7);
      const aa = a + u * twist;
      const r = R * lerp(b0, tied, mute) + rip * u;
      const z = -Math.sin(aa) * r;
      let x = Math.cos(aa) * r * (CAM / (CAM + z));
      let y = u * L - z * TILT * u;
      if (j > cut) {
        x += 5 * error;
        y += 13 * error;
      }
      out.points[at + j * 3] = x;
      out.points[at + j * 3 + 1] = y;
      out.points[at + j * 3 + 2] = z;
    }
    out.near[i] = clamp((104 - (out.points[at + 6 * 3 + 2] ?? 0)) / 190);
    out.strength[i] = clamp(base + 0.75 * lvp + (s < 0.04 ? 0.25 * un : 0));
    out.cut[i] = cut;
    out.order.push(i);
  }
  const wide = clamp(heard + think * 0.35) * un;
  for (let i = 0; i < out.count; i++) out.thin[i] = lerp(1, clamp(gapAt(out, i) / EVEN_GAP, 0.35, 1), wide);
  out.order.sort((p, q) => (out.near[p] ?? 0) - (out.near[q] ?? 0));
  return out;
}

/** The middle of a list; the loop steps down by it. */
export function median(list: readonly number[]): number {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

// ----------------------------------------------------------------- colours

export type Colour = readonly [number, number, number];
type Pair = readonly [Colour, Colour];
export interface VeilColours {
  readonly dark: boolean;
  readonly you: Pair;
  readonly tint: Pair;
  readonly ash: Pair;
}

export const FALLBACK: Readonly<Record<"dark" | "light", { readonly you: Pair; readonly ash: Pair }>> = {
  dark: { you: [[134, 160, 255], [250, 252, 255]], ash: [[120, 130, 160], [196, 204, 224]] },
  light: { you: [[62, 84, 168], [18, 30, 84]], ash: [[126, 134, 152], [84, 92, 112]] },
};

export const mix = (a: Colour, b: Colour, k: number): Colour => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

export function parseColour(text: string): Colour | null {
  const found = /^\s*#([0-9a-f]{6})\s*$/i.exec(text);
  if (!found) return null;
  const n = Number.parseInt(found[1] ?? "0", 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The token of who answers, for the four that have one. Never a model's colour for one that is not known. */
export const tintToken = (answerer: string | null): string | null => (answerer !== null && ["claude", "gemini", "local", "codex"].includes(answerer) ? `--look-${answerer}` : null);

/** The colours of the veil from the look's tokens; what does not parse is the design's own. */
export function veilColours(token: (name: string) => string, answerer: string | null, darkGuess: boolean): VeilColours {
  const text = parseColour(token("--look-text"));
  const dark = text ? text[0] + text[1] + text[2] > 382 : darkGuess;
  const own = dark ? FALLBACK.dark : FALLBACK.light;
  const you: Pair = [own.you[0], text ?? own.you[1]];
  const name = tintToken(answerer);
  const tint = name === null ? null : parseColour(token(name));
  return {
    dark,
    you,
    tint: tint ? [tint, mix(tint, you[1], dark ? 0.55 : 0.45)] : you,
    ash: [own.ash[0], parseColour(token("--look-muted")) ?? own.ash[1]],
  };
}

/** The pair a picture is drawn in: yours while listening, the answerer's otherwise, ash for what does not go on. */
export function veilPair(v: Veil, c: VeilColours): Pair {
  const you = weight(v, "listening");
  const ash = Math.max(weight(v, "error"), weight(v, "stopped") * 0.55, weight(v, "muted") * 0.8);
  return [mix(mix(c.tint[0], c.you[0], you), c.ash[0], ash), mix(mix(c.tint[1], c.you[1], you), c.ash[1], ash)];
}

// ------------------------------------------------------------------ layout

/** The canvas in logical px, and where the dot's centre is in it. */
export const VEIL = { width: 400, height: 236, x: 200, y: 6 } as const;
export const CARD_WIDTH = 384;
/** How far the drawing reaches to each side. */
const REACH = 140;
/** Half of the dot tab: a card under the dot starts below it. */
const TAB_HALF = 23;

const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Where the veil and its card go when the voice hangs from the dot at `dot`.
 * The card sits under the veil, or below Peika's request window if it would
 * cover it. A veil that would cover that window, or leave the card no room, is
 * dropped (null), and so is one that is not drawn (`veiled` false): the card
 * and its words stay, under the dot.
 */
export function voiceLayout(dot: Point, screen: Size, room: RequestRoom | null, rtl: boolean, card: Size = { width: CARD_WIDTH, height: 150 }, veiled = true): { veil: Rect | null; card: Rect } {
  const put = (bottom: number): Rect => {
    const at = placePanel({ x: dot.x, width: 0, barBottom: bottom }, card, screen, room, rtl, "centre");
    return { x: at.x, y: at.y, width: card.width, height: card.height };
  };
  const x = clamp(dot.x - VEIL.x, 0, Math.max(0, screen.width - VEIL.width));
  const veil: Rect = { x, y: dot.y - VEIL.y, width: VEIL.width, height: VEIL.height };
  const under = put(veil.y + veil.height);
  const request = requestRect(room, screen.width);
  const covers = request !== null && overlaps(veil, request);
  const fits = screen.height <= 0 || under.y + under.height <= screen.height - 8;
  if (veiled && !covers && fits) return { veil, card: under };
  return { veil: null, card: put(dot.y + TAB_HALF) };
}

/** Near an edge of the screen the threads lean in as they fall, so none is cut: px per px of fall. `origin` is the dot's x in the canvas. */
export const leanFor = (origin: number): number => (clamp(origin, REACH, VEIL.width - REACH) - origin) / 130;

// ------------------------------------------------------------------- words

export type VoiceLine = VeilState | "thinkingBy" | "speakingBy";

/** Which words say the state: with a name when it is known who answers. */
export const voiceLine = (state: VeilState, named: boolean): VoiceLine => (named && state === "thinking" ? "thinkingBy" : named && state === "speaking" ? "speakingBy" : state);

export type VoiceWords =
  | { readonly kind: "label"; readonly label: Label; readonly final: boolean }
  | { readonly kind: "hint"; readonly state: "listening" | "stopped" | "muted" | "error" }
  | { readonly kind: "none" };

/** What is under the state: the words so far, else the reason, else a plain sentence. */
export function voiceWords(voice: Pick<VoiceState, "words" | "reason">, state: VeilState): VoiceWords {
  if (state === "thinking" || state === "speaking" || state === "listening") {
    if (voice.words) return { kind: "label", label: voice.words.text, final: voice.words.final };
    return state === "listening" ? { kind: "hint", state } : { kind: "none" };
  }
  return voice.reason ? { kind: "label", label: voice.reason, final: true } : { kind: "hint", state };
}

const PARTS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

/** Whether there is enough new to read aloud: a whole word more, or the words became final. A script without spaces counts its signs. */
export function worthSaying(before: { readonly text: string; readonly final: boolean }, next: { readonly text: string; readonly final: boolean }): boolean {
  if (next.text === "" || (before.text === next.text && before.final === next.final)) return false;
  const count = (text: string): number => (text.match(PARTS) ?? []).length;
  return next.final !== before.final || count(before.text) !== count(next.text) || !next.text.startsWith(before.text);
}

/** What is new in the words since they were last read aloud. */
export const newPart = (before: string, next: string): string => (next.startsWith(before) ? next.slice(before.length).trim() || next : next);
