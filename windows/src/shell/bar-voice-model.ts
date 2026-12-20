// One ask, as pure functions: no DOM, no clock of its own, no ask. Which face
// the box shows (Listening, Thinking or Done), the words as runs that settle,
// the steps as the contract lists them, the voice's wave as bars, the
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
  // With one line of words; each further line adds its own height (heardHeight).
  listening: [500, 124, 30],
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

/** Listening's words: a line's height, the most lines the box grows for (then the newest stay in view), and all but the words. */
export const HEARD_LINE = 26;
export const HEARD_LINES = 7;
const HEARD_REST = 88;
/** How tall Listening is for words that take `lines` lines. */
export const heardHeight = (lines: number): number => HEARD_REST + Math.max(36, HEARD_LINE * Math.min(HEARD_LINES, Math.max(1, lines)));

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

/** The voice wave of Listening: bars on one middle line, the voice now in the middle and what it was a moment ago going outwards on both sides. */
export const WAVE = { width: 320, height: 28, mid: 14, half: 22, gap: 7, amp: 12.5 } as const;
/** How long the voice takes from one bar to the next (ms). */
export const WAVE_STEP = 26;

/** How tall bar `d` (0 is the middle) stands for a level: lower towards the ends, and uneven as speech is, the same on both sides. */
export function barReach(level: number, d: number): number {
  const taper = Math.pow(Math.cos((Math.PI / 2) * (d / (WAVE.half + 1))), 0.8);
  const uneven = 0.74 + 0.26 * Math.sin(d * 2.4 + 1.2);
  return WAVE.amp * Math.min(1, Math.max(0, level) * 1.2) * taper * uneven;
}

/**
 * The bars as one path. `past` is the level at each step back from the newest,
 * `now` the level now and `part` how far the next step is under way (0 to 1),
 * so the bars flow outwards without a jump. With no voice each bar is a dot.
 */
export function wavePath(past: readonly number[], now: number, part: number): string {
  const centre = WAVE.width / 2;
  let d = "";
  for (let at = -WAVE.half; at <= WAVE.half; at += 1) {
    const out = Math.abs(at);
    const newer = out === 0 ? now : (past[out - 1] ?? 0);
    const reach = barReach(newer * part + (past[out] ?? 0) * (1 - part), out);
    d += `M${centre + at * WAVE.gap} ${(WAVE.mid - reach).toFixed(2)}v${Math.max(0.01, 2 * reach).toFixed(2)}`;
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
