// One ask, as pure functions: no DOM, no clock of its own, no ask. Which face
// the box shows (Listening, Thinking or Done), the words as runs that settle,
// the steps as the contract lists them, the voice's wave as two strands, the
// pause's ring and Done's fold. bar-voice.ts, bar-thinking.ts and bar-done.ts
// draw what this computes; the prototype's numbers (dev/proto/main.ts and
// icons.ts) are here.

import type { AgentQuestion, Snapshot, TurnStep, VoiceState } from "../contract/index";

// ------------------------------------------------------------------ faces

export type Face = "rest" | "listening" | "question" | "thinking" | "done";
/** The foot of Listening: listening, the pause before it sends, or nothing heard. */
export type Foot = "listen" | "send" | "miss";

/** Each face's box: width, height, radius. All are as wide as the pill at rest, which grows downwards into them. */
export const BOX: Readonly<Record<Face, readonly [number, number, number]>> = {
  rest: [500, 52, 28],
  listening: [500, 136, 30],
  // Thinking has four steps here and is lower with fewer. A question's height is its answers' (bar-question.ts); this is two of them.
  question: [500, 230, 30],
  thinking: [500, 265, 30],
  done: [500, 212, 30],
};

export interface AskLocal {
  /** Nothing was heard, and the user has not let it go yet. */
  readonly missed: boolean;
  /** The turn whose Done folded away: it is not shown again. */
  readonly folded: string | null;
}

/** Voice's own question, when it asks one now. */
export const voiceQuestion = (snap: Pick<Snapshot, "voice"> & Partial<Pick<Snapshot, "questions">>): AgentQuestion | null =>
  snap.voice.feed.state === "live" && snap.voice.state === "listening" && snap.questions?.feed.state === "live" ? (snap.questions.questions.find((one) => one.from.kind === "peika" && one.answerHere.ok) ?? null) : null;

/**
 * The face from the snapshot and what the user did here. A question voice asks
 * comes before all, for it waits for an answer. Then a voice that listens
 * comes first (a new ask over an old answer); then nothing heard; then a turn
 * under way or answered; then a voice that thinks with no turn to show.
 */
export function askFace(snap: Pick<Snapshot, "voice" | "turn"> & Partial<Pick<Snapshot, "questions">>, local: AskLocal): { readonly face: Face; readonly foot: Foot } {
  const voice = snap.voice;
  const turn = snap.turn;
  const voiceLive = voice.feed.state === "live";
  if (voiceQuestion(snap) !== null) return { face: "question", foot: "listen" };
  if (voiceLive && voice.state === "listening") return { face: "listening", foot: voice.sending === null ? "listen" : "send" };
  if (local.missed) return { face: "listening", foot: "miss" };
  if (turn.feed.state === "live" && turn.id !== null) {
    if (turn.answer === null) return { face: "thinking", foot: "listen" };
    if (local.folded !== turn.id) return { face: "done", foot: "listen" };
  }
  if (voiceLive && voice.state === "thinking") return { face: "thinking", foot: "listen" };
  return { face: "rest", foot: "listen" };
}

/** Nothing was heard just now: the voice says so where it did not before. */
export const heardNothing = (before: VoiceState | null, after: VoiceState): boolean =>
  after.feed.state === "live" && after.heard !== null && (before === null || before.heard === null || before.heard.text !== after.heard.text || before.state === "listening");

// ------------------------------------------------------------------ words

/** The last few words stay pale until later ones (or the end) confirm them. */
export const PALE = 4;

export interface WordRun {
  readonly text: string;
  /** Confirmed: drawn in full ink. */
  readonly firm: boolean;
}

export const splitWords = (text: string): string[] => text.split(/\s+/u).filter((word) => word !== "");

/** The words heard so far, the newest `pale` of them pale unless the voice says they are final. */
export function wordRuns(text: string, final: boolean, pale = PALE): WordRun[] {
  const words = splitWords(text);
  return words.map((word, at) => ({ text: word, firm: final || at < words.length - pale }));
}

/** How many words at the start are the same: the rest arrived (or were heard again differently). */
export function sameStart(before: readonly string[], after: readonly string[]): number {
  let at = 0;
  while (at < before.length && at < after.length && before[at] === after[at]) at += 1;
  return at;
}

// ------------------------------------------------------------------ steps

/** The step rows Thinking has room for. */
export const STEP_ROWS = 4;
export type StepLook = "wait" | "work" | "done" | "failed";

/** How a step is drawn: a state the theme does not know is drawn as one still to come. */
export const stepLook = (step: TurnStep): StepLook => (step.state === "working" ? "work" : step.state === "done" ? "done" : step.state === "failed" ? "failed" : "wait");

/**
 * The steps on show, in the contract's order: the newest STEP_ROWS of them.
 * Steps are only ever added at the end, so the window slides by one and the
 * order never changes.
 */
export const shownSteps = (steps: readonly TurnStep[]): readonly TurnStep[] => steps.slice(Math.max(0, steps.length - STEP_ROWS));

// ------------------------------------------------------------------ the wave

/** The voice wave of Listening (proto icons.ts, wave(true)): 240 x 28, two strands. */
export const WAVE = { width: 240, height: 28, mid: 14, x0: 2, span: 236, points: 72, amp: 12 } as const;
/** The still wave, as the file draws it: teal and violet. */
export const WAVE_STILL = [
  "M2 14C22 2 38 26 60 14C82 2 98 2 120 14C142 26 158 26 180 14C202 2 218 2 238 14",
  "M2 14C22 24 38 4 60 14C82 24 98 24 120 14C142 4 158 4 180 14C202 24 218 24 238 14",
] as const;
const TAU = Math.PI * 2;

/** The still wave with its height scaled by `k` (1 is the drawing). */
export function stillStrand(strand: 0 | 1, k: number): string {
  let at = 0;
  return WAVE_STILL[strand].replace(/-?\d+(\.\d+)?/g, (n) => (at++ % 2 === 1 ? (WAVE.mid + (Number(n) - WAVE.mid) * k).toFixed(2) : n));
}

/** The bands at u (0 to 1 along the strand), smoothly between their centres. */
export function bandAt(bands: readonly number[], u: number): number {
  const n = bands.length;
  if (n === 0) return 0;
  const x = Math.max(0, Math.min(n - 1, u * n - 0.5));
  const i = Math.floor(x);
  const f = x - i;
  const g = f * f * (3 - 2 * f);
  return (bands[i] ?? 0) * (1 - g) + (bands[Math.min(n - 1, i + 1)] ?? 0) * g;
}

/**
 * One live strand: a sine under an envelope that tapers to the ends and swells
 * where a bulge travels along it. With bands, each stretch also follows its own
 * band (low on the left for teal, on the right for violet); the louder the
 * voice, the more they lead.
 */
export function strand(level: number, t: number, s: 0 | 1, bands: readonly number[] | null): string {
  const dir = s === 0 ? 1 : -1;
  const mix = bands !== null && bands.length > 0 ? Math.min(0.8, level * 0.95) : 0;
  const phase = dir * t * 0.0042 + (s === 0 ? 0 : Math.PI);
  const travel = t * 0.0016 + s * 1.7;
  let d = "";
  for (let i = 0; i <= WAVE.points; i += 1) {
    const u = i / WAVE.points;
    const taper = Math.pow(Math.sin(Math.PI * u), 0.85);
    let bulge = 0.72 + 0.28 * Math.sin(TAU * (u * 0.8) - travel) * Math.sin(TAU * (u * 0.33) + travel * 0.6);
    if (mix > 0 && bands !== null) bulge = bulge * (1 - mix) + mix * (0.25 + 1.05 * bandAt(bands, s === 0 ? u : 1 - u));
    const y = WAVE.mid - WAVE.amp * level * taper * bulge * Math.sin(TAU * u * 2 + phase);
    d += `${i ? "L" : "M"}${(WAVE.x0 + WAVE.span * u).toFixed(2)} ${y.toFixed(2)}`;
  }
  return d;
}

/** A voice meter's ballistics: fast up, quick but smooth down (ms). */
export const follow = (value: number, goal: number, dt: number, up: number, down: number): number => value + (goal - value) * Math.min(1, dt / (goal > value ? up : down));

/** Below this the voice is the room's hiss: the wave has settled. */
export const QUIET_LEVEL = 0.035;

// ------------------------------------------------------------------ the pause

/** How much of the pause is left, 1 to 0, at `now`. */
export function sendLeft(sending: { readonly since: number; readonly until: number }, now: number): number {
  const span = sending.until - sending.since;
  if (!(span > 0)) return 0;
  return Math.max(0, Math.min(1, (sending.until - now) / span));
}

// ------------------------------------------------------------------ the fold

/** Done's fold: how long is left, and since when it runs (null: held by a hover or the focus). */
export interface Fold {
  readonly total: number;
  readonly left: number;
  readonly since: number | null;
}

export const foldStart = (ms: number, now: number, held: boolean): Fold => ({ total: ms, left: ms, since: held ? null : now });
export const foldLeft = (fold: Fold, now: number): number => (fold.since === null ? fold.left : Math.max(0, fold.left - (now - fold.since)));
/** Held where it stands. */
export const foldHold = (fold: Fold, now: number): Fold => (fold.since === null ? fold : { ...fold, left: foldLeft(fold, now), since: null });
/** Runs again from where it stood. */
export const foldResume = (fold: Fold, now: number): Fold => (fold.since === null ? { ...fold, since: now } : fold);
/** The seconds the line says: never 0 while it is on show. */
export const foldSeconds = (fold: Fold, now: number): number => Math.max(1, Math.ceil(foldLeft(fold, now) / 1000));
/** A long answer's card grows by whole lines of 17 px, up to this many past the first. */
export const MORE_LINES = 12;
export const LINE_PX = 21;
/** About how many letters a line of the card takes. */
const LINE_CHARS = 54;
/** How many px Done grows for an answer that takes more than its one line; 0 for one that fits. */
export function moreFor(text: string): number {
  const lines = text.split("\n").reduce((sum, line) => sum + (line.trim() === "" ? 0.5 : Math.ceil(line.length / LINE_CHARS)), 0);
  return lines <= 1 ? 0 : LINE_PX * Math.min(MORE_LINES, Math.ceil(lines));
}
/** How long Done stays, in seconds: as long as chosen, or as long as a long answer takes to read (about four words a second), a minute at most. */
export const foldFor = (chosen: number, text: string): number => Math.max(chosen, moreFor(text) === 0 ? 0 : Math.min(60, 3 + Math.ceil(splitWords(text).length / 4)));
/** The track's fill (9:454): from 200 of 554 px to all of it, as a scale. */
export const FOLD_TRACK = 554;
export const FOLD_FROM = 200;
export const foldScale = (fold: Fold, now: number): number => (FOLD_FROM + ((FOLD_TRACK - FOLD_FROM) * (fold.total - foldLeft(fold, now))) / Math.max(1, fold.total)) / FOLD_TRACK;

// ------------------------------------------------------------------ the timer ring

/** The ring of Done's timer (9:436): the part left, as the arc's length out of 100 (48 when full, as Figma draws it). */
export const ringLength = (left: number): number => Math.max(0, Math.min(1, left)) * 48;

/** A follow-up's placeholder keeps the question short. */
export const shortQuestion = (text: string, max = 34): string => {
  const chars = Array.from(text.trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
};
