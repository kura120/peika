// The start-up: what Peika does when it launches. About 2.3 s, never in the
// way: a click or a key jumps to the end (the click still does what it does).
//
//   0 ms      the orb wakes at the top centre: a point of warm light
//   150 ms    it breathes in to full size (a small overshoot), its colours
//             swirling in as the white fades
//   450 ms    the glass forms around it, a bubble, and from 500 ms draws
//             itself out to the bar's full width (to 1250 ms); the orb rides
//             its left end to its place, a light runs along the rim ahead of
//             the growing right end, then fades
//   1100 ms   a greeting rises into the bar where you type
//   1900 ms   it goes; "Ask Peika anything" and Ctrl K come, and the status
//             chip drops in under the bar (2000 ms)
//   2300 ms   the resting bar
//
// Reduced motion (the dev switch, ?reduced): no movement at all; the bar and
// the orb fade in where they rest, the greeting fades in and out.
//
// The bar's box stays the resting bar's throughout (the desktop shell's
// click-through shape is reported once); the glass inside it is what grows
// (proto.css, #bar.boot). Everything is drawn by one tween of the animation
// loop (loop.ts), which stops at the end.

import { want, easeOut, easeInOut } from "./loop";
import type { Orb } from "./orb";

/**
 * What the start-up says: the words in order, the last one held longest.
 * The one place to change for the ten-language hello of the real app.
 */
export function greeting(o: { hellos?: boolean; now?: Date } = {}): string[] {
  const h = (o.now ?? new Date()).getHours();
  const day = h >= 5 && h < 12 ? "Good morning" : h >= 12 && h < 18 ? "Good afternoon" : h >= 18 && h < 23 ? "Good evening" : "Hi";
  // Inter draws these; a script it lacks would fall back to another font.
  return o.hellos ? ["Hello", "Bonjour", "Hola", "Ciao", "Hallo", day] : [day];
}

export interface BootParts {
  bar: HTMLElement;
  barSh: HTMLElement;
  orb: Orb;
  /** The greeting's line, in the bar (proto.css, .boot-greet). */
  greet: HTMLElement;
  /** The orb's resting place in the bar: centre x, y and box. */
  rest: readonly [number, number, number];
  /** The bar's resting width and height. */
  size: readonly [number, number];
  /** The status chip may show now. */
  chip(): void;
  /** The start-up is over (played out or skipped). */
  end(): void;
}

export interface Boot {
  /** Jumps to the end. */
  finish(): void;
  /** Dev: stops the clock at `ms` and shows that moment (a click or key still ends it). */
  hold(ms: number): void;
}

const clamp = (v: number): number => Math.max(0, Math.min(1, v));
/** Where `t` is between a and b, 0 to 1. */
const seg = (t: number, a: number, b: number): number => clamp((t - a) / (b - a));
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const easeOut4 = (t: number): number => 1 - Math.pow(1 - t, 4);
/** Out, with a small overshoot (about 8 %) that settles: the orb's breath in. */
const easeOutBack = (t: number): number => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2);

/** How long each word shows when there are several, and the last one. */
const WORD = 380;
const LAST = 800;

export function playStartup(p: BootParts, o: { reduced: boolean; words: string[] }): Boot {
  const { bar, barSh, orb, greet } = p;
  const [W, H] = p.size;
  const [rx, ry, rs] = p.rest;
  const words = o.words.length ? o.words : greeting();
  const R = o.reduced;
  // The timeline (ms): the greeting starts at G0, each word but the last
  // takes WORD, the last LAST; then the hand-over to the resting bar.
  const G0 = R ? 350 : 1100;
  const lastAt = G0 + (words.length - 1) * WORD;
  const OUT = lastAt + LAST;
  const CHIP = OUT + 100;
  const END = OUT + (R ? 300 : 400);

  bar.classList.add("boot");
  barSh.classList.add("boot");
  // The rim light ahead of the growing end (proto.css, #bar.lit).
  if (!R) bar.classList.add("lit");
  greet.textContent = "";
  let word = -1;
  let chipped = false;
  let over = false;

  const vars = (el: HTMLElement, v: Record<string, string>): void => {
    for (const [k, x] of Object.entries(v)) el.style.setProperty(k, x);
  };

  const frame = (t: number): void => {
    // ── The orb ──
    let size: number;
    let ox: number;
    let glass: number;
    let w: number;
    if (R) {
      const a = easeInOut(seg(t, 0, 450));
      size = rs;
      ox = rx;
      w = W;
      glass = a;
      orb.wake.alpha = a;
      orb.wake.white = 0;
      orb.wake.twirl = 0;
      orb.wake.glow = 1;
    } else {
      // A point of light (a fifth of the orb), then a breath in to full size.
      size = rs * (0.2 * easeOut(seg(t, 0, 160)) + 0.8 * easeOutBack(seg(t, 150, 800)));
      orb.wake.alpha = easeOut(seg(t, 0, 160));
      orb.wake.white = 1 - easeOut(seg(t, 250, 850));
      orb.wake.twirl = 2.2 * Math.PI * (1 - easeOut(seg(t, 0, 1250)));
      orb.wake.glow = 1 + 0.9 * (1 - easeInOut(seg(t, 250, 1350)));
      // ── The glass: a bubble round the orb, drawn out to the full bar ──
      const grow = easeOut4(seg(t, 500, 1250));
      w = lerp(H, W, grow);
      glass = easeOut(seg(t, 450, 800));
      // The orb rides the left end, from the bubble's centre to its place.
      ox = W / 2 - w / 2 + lerp(H / 2, rx, grow);
    }
    orb.place(ox, ry, Math.max(0, size), 0);
    // The glow may spill past the bar while the orb wakes; the clip closes in
    // to the bar's own (overflow: hidden) as the glass forms.
    const clip = R ? 0 : 64 * (1 - easeInOut(seg(t, 800, 1400)));
    const v: Record<string, string> = {
      "--bl": `${((W - w) / 2).toFixed(2)}px`,
      "--ba": glass.toFixed(3),
      "--bk": `${clip.toFixed(1)}px`,
    };
    if (!R) {
      // The light runs at the right end as it grows, then fades there.
      const la = easeOut(seg(t, 550, 750)) * (1 - easeInOut(seg(t, 1150, 1600)));
      v["--mx"] = `${(w - 6).toFixed(1)}px`;
      v["--my"] = `${(H / 2).toFixed(1)}px`;
      v["--la"] = (0.95 * la).toFixed(3);
    }

    // ── The greeting ──
    const i = Math.min(words.length - 1, Math.floor((t - G0) / WORD));
    if (t >= G0 && i !== word) {
      word = i;
      greet.textContent = words[i];
    }
    const start = G0 + Math.max(0, word) * WORD;
    const isLast = word === words.length - 1;
    const inMs = R ? 300 : word > 0 ? 160 : 300;
    const a = seg(t, start, start + inMs);
    const b = isLast ? seg(t, OUT, OUT + (R ? 250 : 220)) : seg(t, start + WORD - 110, start + WORD);
    const ga = t < G0 ? 0 : easeOut(a) * (1 - b);
    greet.style.opacity = ga.toFixed(3);
    greet.style.transform = R ? "" : `translateY(${(5 * (1 - easeOut(a)) - 3 * b).toFixed(2)}px)`;
    greet.style.filter = R ? "" : `blur(${(4 * (1 - easeOut(a)) + 2 * b).toFixed(2)}px)`;
    // The resting bar's words come as the greeting goes.
    v["--bp"] = easeOut(seg(t, OUT + 100, OUT + (R ? 350 : 380))).toFixed(3);
    vars(bar, v);
    vars(barSh, { "--bl": v["--bl"], "--ba": v["--ba"] });

    if (!chipped && t >= CHIP) {
      chipped = true;
      p.chip();
    }
  };

  const finish = (): void => {
    if (over) return;
    over = true;
    stop();
    removeEventListener("pointerdown", skip, true);
    removeEventListener("keydown", skip, true);
    for (const k of ["--bl", "--ba", "--bk", "--bp"]) {
      bar.style.removeProperty(k);
      barSh.style.removeProperty(k);
    }
    bar.style.setProperty("--la", "0");
    bar.classList.remove("boot", "lit");
    barSh.classList.remove("boot");
    greet.textContent = "";
    greet.style.cssText = "";
    Object.assign(orb.wake, { twirl: 0, white: 0, alpha: 1, glow: 1 });
    orb.place(rx, ry, rs, 0);
    if (!chipped) {
      chipped = true;
      p.chip();
    }
    p.end();
  };
  const skip = (): void => finish();

  frame(0);
  let t0 = -1;
  const stop = want((now) => {
    if (over) return false;
    if (t0 < 0) t0 = now;
    const t = now - t0;
    frame(t);
    if (t >= END) {
      finish();
      return false;
    }
    return true;
  });
  addEventListener("pointerdown", skip, true);
  addEventListener("keydown", skip, true);
  return {
    finish,
    hold: (ms) => {
      stop();
      frame(ms);
    },
  };
}
