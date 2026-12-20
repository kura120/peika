// The resting bar's three forms and the morph between the full bar and its
// small form, as numbers only (no DOM, no clock), so they can be tested as
// tables. bar-rest.ts draws them.
//
// - full: the 500 x 52 pill you type in.
// - small: as small as Quiet's dot, the orb dimmed and the number of what runs
//   beside it (just the orb when nothing runs; the full bar has no orb, the dog
//   looks over it instead: dog.ts). Nothing happening on the bar
//   for a while (auto-shrink) or hiding Peika for an hour folds it there.
// - quiet: only Quiet's dot; the bar goes.
// Hovering the small form or Quiet's dot peeks at the full bar.

export type RestForm = "full" | "small" | "quiet";

export interface FormInput {
  /** Quiet mode is on. */
  readonly quiet: boolean;
  /** Hidden for a while ("Hide Peika for 1 hour"). */
  readonly hidden: boolean;
  /** Shrunk after a while with nothing happening. */
  readonly shrunk: boolean;
  /** The pointer is over the small form or Quiet's dot, or Ctrl K brought the bar back for a moment. */
  readonly peek: boolean;
}

/** Quiet without a peek: only the dot. Hidden, or shrunk (and not quiet): the small form, unless peeked at. */
export function restForm(i: FormInput): RestForm {
  if (i.quiet && !i.peek && !i.hidden) return "quiet";
  if (!i.peek && (i.hidden || (i.shrunk && !i.quiet))) return "small";
  return "full";
}

export interface ShrinkInput {
  /** Seconds; 0 is never. */
  readonly shrinkAfter: number;
  /** The bar is at rest (not the toolbar, not Home, no voice). */
  readonly atRest: boolean;
  readonly form: RestForm;
  readonly hidden: boolean;
  readonly quiet: boolean;
  readonly menuOpen: boolean;
  readonly suggestOpen: boolean;
  readonly hovered: boolean;
  readonly focusInside: boolean;
  /** Words are typed in the bar. */
  readonly typed: boolean;
  /** Something waits for the user (the bar does not fold away from it). */
  readonly needsYou: boolean;
}

/** Whether the bar may shrink now: at rest, full, with nothing under way on it. */
export function mayShrink(i: ShrinkInput): boolean {
  if (i.shrinkAfter <= 0 || !i.atRest || i.form !== "full" || i.hidden || i.quiet || i.needsYou) return false;
  if (i.menuOpen || i.suggestOpen) return false;
  return !i.hovered && !i.focusInside && !i.typed;
}

/**
 * How long is left before the bar may shrink, `after` seconds after it was last
 * used (ms; 0 or less: now). The pointer near the bar counts as use, as does
 * anything done on it: the rim lights up there, so the bar has seen you.
 */
export function idleLeft(lastUsed: number, after: number, now: number): number {
  return lastUsed + after * 1000 - now;
}

// ---------------------------------------------------------------- geometry

/** A box: width, height, radius, top (px). */
export interface Shape {
  readonly w: number;
  readonly h: number;
  readonly r: number;
  readonly top: number;
}
export const FULL: Shape = { w: 500, h: 52, r: 28, top: 40 };
/** The small form with a count beside the orb, and without one (nothing runs). */
export const SMALL: Shape = { w: 50, h: 30, r: 15, top: 10 };
export const DOT: Shape = { w: 30, h: 30, r: 15, top: 10 };
/** The orb: its centre in the box and its sphere's size. */
export interface OrbPlace {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}
/** The size the orb is drawn at; the forms show it smaller. */
const ORB_SIZE = 30;
export const ORB_SMALL: OrbPlace = { x: 16, y: 15, size: 9 };
/** In the dot the orb is in the middle. */
export const ORB_DOT: OrbPlace = { x: 15, y: 15, size: 9 };

export const smallShape = (running: number): Shape => (running > 0 ? SMALL : DOT);
export const smallOrb = (running: number): OrbPlace => (running > 0 ? ORB_SMALL : ORB_DOT);

// ------------------------------------------------------------------- morph

export const WAKE_MS = 640;
export const SHRINK_MS = 520;
/** Quiet and a hide play the same two morphs a little quicker: someone asked for them, or waits under the pointer. */
export const ASKED_MS = 420;
/** Turning back in the middle of a morph. */
export const TURN_BACK_MS = 260;

const seg = (t: number, a: number, b: number): number => Math.max(0, Math.min(1, (t - a) / (b - a)));
const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);
const easeOut4 = (t: number): number => 1 - Math.pow(1 - t, 4);
const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Gentler in the middle than easeInOut: the glass draws in 450 px, and a steep middle reads as a jump. */
const soft = (t: number): number => (1 - Math.cos(Math.PI * t)) / 2;

/** One moment of the morph, each from 0 to 1 except the twirl (radians). */
export interface MorphFrame {
  /** From the small box (0) to the full one (1). */
  readonly grow: number;
  /** From the small form's grey (0) to the glass's own colour (1). */
  readonly colour: number;
  /** The bar's words. */
  readonly words: number;
  /** The light along the growing end. */
  readonly light: number;
  /** A soft glow under the colour coming back. */
  readonly glow: number;
  /** Added to the orb's turn: its colours swirl in. */
  readonly twirl: number;
  /** The small form's count. */
  readonly count: number;
}

/**
 * Waking, `t` ms in (about 640 ms): the dot and its orb colour up first, then
 * the glass draws out to the full width with a light along its growing end,
 * then the words fade in. The count goes at once.
 */
export function wakeFrame(t: number): MorphFrame {
  return {
    colour: easeOut(seg(t, 0, 240)),
    grow: easeOut4(seg(t, 170, 540)),
    words: easeOut(seg(t, 430, WAKE_MS)),
    light: easeOut(seg(t, 200, 320)) * (1 - easeInOut(seg(t, 430, WAKE_MS))),
    glow: Math.sin(Math.PI * seg(t, 0, 560)),
    twirl: 1.8 * Math.PI * (1 - easeOut(seg(t, 0, 560))),
    count: 1 - easeOut(seg(t, 0, 140)),
  };
}

/** Shrinking, `t` ms in (about 520 ms): the words go, the glass draws in, the colour drains, the count comes. */
export function shrinkFrame(t: number): MorphFrame {
  return {
    words: 1 - easeOut(seg(t, 0, 130)),
    grow: 1 - soft(seg(t, 40, 400)),
    colour: 1 - soft(seg(t, 200, SHRINK_MS)),
    count: easeOut(seg(t, 380, SHRINK_MS)),
    light: 0,
    glow: 0,
    twirl: 0,
  };
}

/** A morph turned back: from the moment on show straight to the end, `u` from 0 to 1, so nothing jumps. */
export function turnBack(from: MorphFrame, to: MorphFrame, u: number): MorphFrame {
  const e = easeOut(Math.max(0, Math.min(1, u)));
  const mix = (a: number, b: number): number => a + (b - a) * e;
  return {
    grow: mix(from.grow, to.grow),
    colour: mix(from.colour, to.colour),
    words: mix(from.words, to.words),
    light: mix(from.light, to.light),
    glow: mix(from.glow, to.glow),
    twirl: mix(from.twirl, to.twirl),
    count: mix(from.count, to.count),
  };
}

/**
 * The custom properties of one moment, in the full box's own px: how far the
 * glass is in from each side (--bl, --bt, --bb), the words (--bp), the colour
 * (--bc), how see-through (--bo), the count (--bn), the shadow (--ba), the
 * glow (--bg), the light (--mx, --my, --la) and the orb (--ox, --oy, --os, --od).
 */
export function morphVars(f: MorphFrame, small: Shape, orbSmall: OrbPlace): Record<string, string> {
  const gw = small.w + (FULL.w - small.w) * f.grow;
  const gh = small.h + (FULL.h - small.h) * f.grow;
  const gt = small.top + (FULL.top - small.top) * f.grow;
  const left = (FULL.w - gw) / 2;
  const top = gt - FULL.top;
  const bottom = FULL.top + FULL.h - (gt + gh);
  // The small orb, in the full box's own px.
  const ox0 = (FULL.w - small.w) / 2 + orbSmall.x;
  // It stays where it is, in the middle of the glass as that comes down, and is gone before the words come.
  const oy = top + gh / 2 + (orbSmall.y - small.h / 2);
  const px = (n: number): string => `${n.toFixed(2)}px`;
  return {
    "--bl": px(left),
    "--bt": px(top),
    "--bb": px(bottom),
    "--br": px(small.r + (FULL.r - small.r) * f.grow),
    "--bp": f.words.toFixed(3),
    "--bc": f.colour.toFixed(3),
    "--bo": (0.85 + 0.15 * f.colour).toFixed(3),
    "--bn": f.count.toFixed(3),
    "--ba": f.grow.toFixed(3),
    "--bg": (0.34 * f.glow).toFixed(3),
    // In the rim's own box (inset like the glass): its growing end.
    "--mx": px(gw - 6),
    "--my": px(gh / 2),
    "--la": (0.9 * f.light).toFixed(3),
    "--ox": px(ox0),
    "--oy": px(oy),
    "--os": (orbSmall.size / ORB_SIZE).toFixed(4),
    "--od": Math.max(0, 1 - 1.8 * f.grow).toFixed(3),
  };
}

export const MORPH_VARS = ["--bl", "--bt", "--bb", "--br", "--bp", "--bc", "--bo", "--bn", "--ba", "--bg", "--mx", "--my", "--la", "--ox", "--oy", "--os", "--od"] as const;
