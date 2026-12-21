// What the dog does while he is up, as poses over time: he listens, thinks,
// speaks, tells an answer, is puzzled, asks for attention, yawns and sleeps;
// a file held over the bar perks him up, and he is glad when it lands.
// Pure: no clock, no DOM. dog.ts plays them.
//
// A mood that ends leaves him still. Only the ones that show something live
// (listening, thinking, speaking) go on, and only while that lasts.

import { seg } from "./loop";
import { STILL, type DogAct } from "./dog-draw";

export type Mood = "rest" | "listen" | "think" | "speak" | "tell" | "puzzled" | "attend" | "yawn" | "sleep" | "perk" | "glad";

export interface Play {
  /** How long it plays (ms); Infinity: while the mood lasts. */
  readonly ms: number;
  /** He at `t` ms into it. `level`: how loud the voice is now, 0 to 1. */
  at(t: number, level: number): DogAct;
  /** With motion reduced: one picture that says the same. */
  readonly still: DogAct;
  /** It plays again after this long (ms). */
  readonly again?: number;
}

const DEG = Math.PI / 180;
const wave = (t: number, period: number, from = 0): number => Math.sin((2 * Math.PI * (t - from)) / period);
/** Up and down once between `a` and `b`. */
const hump = (t: number, a: number, b: number): number => Math.sin(Math.PI * seg(t, a, b));
/** A soft step from 0 to 1 between `a` and `b`. */
const soft = (t: number, a: number, b: number): number => {
  const u = seg(t, a, b);
  return u * u * (3 - 2 * u);
};
/** There between `a` and `b`, going in and out over `edge`. */
const during = (t: number, a: number, b: number, edge: number): number => soft(t, a, a + edge) * (1 - soft(t, b - edge, b));
/** A quick blink at `at`. */
const blink = (t: number, at: number): number => 1 - hump(t, at, at + 170);

/** The mouth when no loudness is told: uneven, as words are, with a breath now and then. */
export const wordsAt = (t: number): number => {
  const beat = 0.5 + 0.5 * Math.sin(t / 47);
  const word = 0.5 + 0.5 * Math.sin(t / 173 + 1.3);
  const breath = soft(0.5 + 0.5 * Math.sin(t / 610), 0.06, 0.2);
  return (0.12 + 0.88 * beat * (0.35 + 0.65 * word)) * breath;
};

const speaking = (t: number, mouth: number): DogAct => ({
  ...STILL,
  lift: 33 + 4 * wave(t, 460) + 4 * mouth,
  tilt: 2.2 * DEG * wave(t, 1840),
  earL: (5 + 4 * wave(t, 920)) * DEG,
  earR: (5 + 4 * wave(t, 920, 120)) * DEG,
  eyes: blink(t % 3400, 2600),
  mouth,
});

/** One round of asking for attention: up, his head to one side and the other, each ear flicks, each paw taps twice. */
export const ATTEND_MS = 2600;
export const YAWN_MS = 1000;
const TELL_MS = 1900;
export const GLAD_MS = 1000;

export const PLAYS: Readonly<Record<Mood, Play>> = {
  rest: { ms: 0, at: () => STILL, still: STILL },
  listen: {
    ms: Infinity,
    // The louder you are, the higher his ears.
    at: (t, level) => ({
      ...STILL,
      lift: 30 + 4 * wave(t, 1600) + 6 * level,
      tilt: 5 * DEG * wave(t, 3200),
      earL: (20 + 5 * wave(t, 1600) + 12 * level) * DEG,
      earR: (20 + 5 * wave(t, 1600, 260) + 12 * level) * DEG,
      eyes: blink(t % 4300, 3300),
    }),
    still: { ...STILL, lift: 30, earL: 24 * DEG, earR: 24 * DEG },
  },
  think: {
    ms: Infinity,
    at: (t) => {
      // He looks up to one side, then to the other, and drums with a paw.
      const side = soft(t % 4400, 1900, 2300) - soft(t % 4400, 4000, 4400);
      const drum = t % 1500;
      return {
        ...STILL,
        lift: 24 + 3 * wave(t, 2200),
        tilt: (-7 + 14 * side) * DEG,
        earL: 5 * DEG * (1 - side),
        earR: 5 * DEG * side,
        eyes: blink(t % 4400, 2010) * blink(t % 4400, 4110),
        lookX: -11 + 22 * side,
        lookY: -13,
        tapR: 0.5 * (hump(drum, 0, 170) + hump(drum, 190, 360) + hump(drum, 380, 550)),
      };
    },
    still: { ...STILL, lift: 24, tilt: -7 * DEG, lookX: -11, lookY: -13 },
  },
  speak: {
    ms: Infinity,
    // Most of speech is far below its loudest: the quieter parts open his mouth too.
    at: (t, level) => speaking(t, Math.pow(level, 0.7)),
    still: { ...STILL, lift: 33, mouth: 0.6 },
  },
  // An answer without a sound: he says a word or two, nods, and is still.
  tell: {
    ms: TELL_MS,
    at: (t) => {
      const on = 1 - soft(t, 1150, 1450);
      const say = speaking(t, wordsAt(t) * on);
      return { ...say, lift: say.lift * on - 14 * hump(t, 1450, TELL_MS), tilt: say.tilt * on, earL: say.earL * on, earR: say.earR * on, eyes: 1 - hump(t, 1480, TELL_MS) };
    },
    still: STILL,
  },
  // Heard nothing, or it did not work: his head to one side, one ear up, and he stays so.
  puzzled: {
    ms: 900,
    at: (t) => ({ ...STILL, lift: 22 * soft(t, 0, 300), tilt: 11 * DEG * soft(t, 0, 380), earL: (28 * soft(t, 160, 480) + 10 * hump(t, 480, 820)) * DEG, eyes: blink(t, 560) }),
    still: { ...STILL, lift: 22, tilt: 11 * DEG, earL: 28 * DEG },
  },
  attend: {
    ms: ATTEND_MS * 2,
    again: 14000,
    at: (all) => {
      const t = all >= ATTEND_MS * 2 ? ATTEND_MS : all % ATTEND_MS;
      const up = during(t, 0, ATTEND_MS, 300);
      return {
        ...STILL,
        lift: 14 + 28 * up,
        tilt: 9 * DEG * (during(t, 1250, 2300, 320) - during(t, 150, 1250, 320)),
        earL: (12 + 26 * (hump(t, 180, 420) + hump(t, 430, 670))) * DEG,
        earR: (12 + 26 * (hump(t, 1330, 1570) + hump(t, 1580, 1820))) * DEG,
        tapL: hump(t, 620, 820) + hump(t, 860, 1060),
        tapR: hump(t, 1740, 1940) + hump(t, 1980, 2180),
      };
    },
    still: { ...STILL, lift: 40, earL: 24 * DEG, earR: 24 * DEG },
  },
  yawn: {
    ms: YAWN_MS,
    at: (t) => {
      const wide = during(t, 60, YAWN_MS - 40, 300);
      return { ...STILL, lift: 42 * wide, tilt: -5 * DEG * wide, earL: 5 * DEG * wide, earR: 5 * DEG * wide, eyes: 1 - soft(t, 40, 260), mouth: 1.25 * wide };
    },
    still: STILL,
  },
  sleep: { ms: 0, at: () => ({ ...STILL, eyes: 0 }), still: { ...STILL, eyes: 0 } },
  // A file over the bar: up, ears high, eyes on it, a small sway while it stays.
  perk: {
    ms: Infinity,
    at: (t) => ({
      ...STILL,
      lift: 34 * soft(t, 0, 240) + 2 * wave(t, 1400),
      tilt: 3 * DEG * wave(t, 2800),
      earL: (30 * soft(t, 60, 300) + 3 * wave(t, 1400)) * DEG,
      earR: (30 * soft(t, 100, 340) + 3 * wave(t, 1400, 200)) * DEG,
      lookY: 12 * soft(t, 0, 300),
      eyes: blink(t % 3600, 2700),
    }),
    still: { ...STILL, lift: 34, earL: 30 * DEG, earR: 30 * DEG, lookY: 12 },
  },
  // It landed: a hop, a small squash, and a nod.
  glad: {
    ms: GLAD_MS,
    at: (t) => ({
      ...STILL,
      lift: 30 + 22 * hump(t, 0, 380) - 6 * hump(t, 560, 760) - 30 * soft(t, 800, GLAD_MS),
      squash: 0.06 * hump(t, 380, 540),
      earL: (24 + 10 * hump(t, 0, 380)) * DEG * (1 - soft(t, 800, GLAD_MS)),
      earR: (24 + 10 * hump(t, 40, 420)) * DEG * (1 - soft(t, 800, GLAD_MS)),
      lookY: 10 * hump(t, 540, 800),
      eyes: 1 - 0.6 * hump(t, 560, 800),
      mouth: 0.3 * hump(t, 100, 700),
    }),
    still: STILL,
  },
};

/** From one to the other, `k` from 0 to 1. */
export function mixActs(a: DogAct, b: DogAct, k: number): DogAct {
  const of = (key: keyof DogAct): number => a[key] + (b[key] - a[key]) * k;
  return { lift: of("lift"), tilt: of("tilt"), earL: of("earL"), earR: of("earR"), eyes: of("eyes"), lookX: of("lookX"), lookY: of("lookY"), mouth: of("mouth"), tapL: of("tapL"), tapR: of("tapR"), squash: of("squash") };
}
