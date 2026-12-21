// What Home decides, as pure functions: no DOM, no clock of its own, no ask.
// How wide it is and in which form, the greeting's counts, what each card
// shows (full, empty or not available), which click is a slip and which is
// away, and the order and the delays in which the cards surface and leave.
// bar-home.ts and the cards only draw what these say.

import type { Feed, Label, Point, Rect, RequestRoom, Snapshot, Support } from "../contract/index";
import { clockTime, requestRect, rosetteFor, type RosetteKind } from "./bar-model";

// ------------------------------------------------------------------ layout

export const HOME_WIDTH = 1120;
export const HOME_SIDE = 290;
export const HOME_CENTRE = 500;
export const HOME_CENTRE_MIN = 340;
export const HOME_GAP = 20;
export const HOME_CARD_GAP = 14;
export const HOME_NARROW_BELOW = 900;
export const HOME_NARROW_WIDTH = 500;
export const HOME_EDGE = 16;
/** A click this far from the greeting and the columns is away; nearer, and not on a control, it is a slip. */
export const HOME_MARGIN = 56;
/** The greeting's line, from the top of the window, 47 px under the bar, as the prototype puts it (the bar is 40 + 52 above it). */
export const HOME_TOP = 139;

export interface HomeLayout {
  readonly mode: "wide" | "narrow";
  /** The greeting's and the columns' width. */
  readonly width: number;
  /** The left and right columns' width (the one column's, in the narrow form). */
  readonly side: number;
  /** The middle column's width (the one column's, in the narrow form). */
  readonly centre: number;
}

/**
 * Wide from 900 px: three columns of 290, 500 and 290, 20 apart, 1120 in all.
 * Below 1136 the middle column gives way first (to 340) and then the sides
 * share what is left. Narrow: one column of at most 500, never wider than the
 * screen minus 16.
 */
export function homeLayout(screenWidth: number): HomeLayout {
  if (screenWidth < HOME_NARROW_BELOW) {
    const width = Math.max(0, Math.min(HOME_NARROW_WIDTH, screenWidth - 2 * HOME_EDGE));
    return { mode: "narrow", width, side: width, centre: width };
  }
  const width = Math.min(HOME_WIDTH, screenWidth - 2 * HOME_EDGE);
  const free = width - 2 * HOME_GAP;
  const centre = Math.max(HOME_CENTRE_MIN, Math.min(HOME_CENTRE, free - 2 * HOME_SIDE));
  const side = Math.floor((free - centre) / 2);
  return { mode: "wide", width: 2 * side + centre + 2 * HOME_GAP, side, centre };
}

/** Where the greeting's line is: the prototype's place, or just under Peika's request window when one is shown. */
export function homeTop(room: RequestRoom | null, screenWidth: number): number {
  const request = requestRect(room, screenWidth);
  return request === null ? HOME_TOP : Math.max(HOME_TOP, Math.round(request.y + request.height + 24));
}

// ---------------------------------------------------------------- greeting

export type DayPart = "morning" | "afternoon" | "evening";

export const dayPart = (hour: number): DayPart => (hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "afternoon" : "evening");

/** The hour of `ms` on the clock of `timeZone` (this computer's without one). */
export function hourOf(ms: number, timeZone?: string): number {
  if (timeZone === undefined) return new Date(ms).getHours();
  const part = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).formatToParts(ms).find((one) => one.type === "hour");
  return Number(part?.value ?? 0);
}

export interface RunningRow {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly agentName: string;
  readonly kind: RosetteKind;
  /** A colour the host gave for an agent the theme has no colour of its own for, or null. */
  readonly color: string | null;
  /** Its request waits: the row says so and its mark opens it. */
  readonly needs: boolean;
  readonly requestId: string | null;
  /** The job a Stop would stop: the host's own, and only one it says it can stop. */
  readonly jobId: string | null;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * The sessions that run now, in the host's order: working, or waiting for the
 * user. A row needs you only while its request waits. Stop is there only for
 * a row with a job that the host says it can stop.
 */
export function runningRows(snap: Pick<Snapshot, "sessions" | "requests" | "jobs">): RunningRow[] {
  const jobs = snap.jobs.feed.state === "live" ? snap.jobs.jobs : [];
  return snap.sessions
    .filter((one) => one.state === "working" || one.state === "needs-you")
    .map((one) => {
      const request = snap.requests.find((r) => r.sessionId === one.id) ?? null;
      const job = request === null ? (jobs.find((j) => j.sessionId === one.id && j.stop.ok) ?? null) : null;
      const kind = rosetteFor(one.agent.id);
      return {
        id: one.id,
        title: one.title,
        detail: one.detail ?? "",
        agentName: one.agent.name,
        kind,
        color: kind === "other" && HEX.test(one.agent.color) ? one.agent.color : null,
        needs: request !== null,
        requestId: request?.id ?? null,
        jobId: job?.id ?? null,
      };
    });
}

/** Stop everything: it can be pressed when the host feeds jobs, says it can, and some run. */
export function stopAllSupport(snap: Pick<Snapshot, "jobs">): Support {
  const jobs = snap.jobs;
  if (jobs.feed.state === "unavailable") return { ok: false, reason: jobs.feed.words };
  if (!jobs.stopEverything.ok) return jobs.stopEverything;
  return jobs.jobs.some((one) => one.stop.ok) ? { ok: true } : { ok: false, reason: { text: "", source: "peika" } };
}

/** The agents that wait for the user, once each, in the order they asked: a request's, then a question's. */
export function whoWaits(snap: Pick<Snapshot, "requests" | "questions">): string[] {
  const names = snap.requests.map((one) => one.from);
  if (snap.questions.feed.state === "live") names.push(...snap.questions.questions.map((one) => one.from.name.text));
  return [...new Set(names.filter((one) => one !== ""))];
}

export interface Greeting {
  readonly part: DayPart;
  /** How many run (the running card's rows). */
  readonly running: number;
  readonly waiting: readonly string[];
}

/** From real counts only: what runs and who waits. With neither it says all is quiet. */
export const greetingOf = (snap: Pick<Snapshot, "sessions" | "requests" | "jobs" | "questions">, hour: number): Greeting => ({
  part: dayPart(hour),
  running: runningRows(snap).length,
  waiting: whoWaits(snap),
});

export type GreetingPart =
  | { readonly kind: "part"; readonly part: DayPart }
  | { readonly kind: "running"; readonly count: number }
  | { readonly kind: "quiet" }
  | { readonly kind: "needs"; readonly name: string }
  | { readonly kind: "waiting"; readonly names: readonly string[] };

/** The sentences of the greeting, in order. No sentence for zero things; one agent is named, more are listed. */
export function greetingParts(greeting: Greeting): GreetingPart[] {
  const out: GreetingPart[] = [{ kind: "part", part: greeting.part }];
  const first = greeting.waiting[0];
  if (greeting.running > 0) out.push({ kind: "running", count: greeting.running });
  else if (first === undefined) out.push({ kind: "quiet" });
  if (greeting.waiting.length === 1 && first !== undefined) out.push({ kind: "needs", name: first });
  else if (greeting.waiting.length > 1) out.push({ kind: "waiting", names: greeting.waiting });
  return out;
}

// ------------------------------------------------------------------- cards

export type CardState =
  | { readonly kind: "full" }
  | { readonly kind: "empty" }
  | { readonly kind: "down"; readonly words: Label };

/** A card with something to show is full; one with nothing folds to a line; one the host cannot feed says so in its own words. */
export const cardState = (feed: Feed, has: boolean): CardState => (feed.state === "unavailable" ? { kind: "down", words: feed.words } : has ? { kind: "full" } : { kind: "empty" });

/** The rows a capabilities card shows and how many it leaves behind "+N more". */
export const capsShown = (total: number, max: number): { shown: number; more: number } => ({ shown: Math.min(total, max), more: Math.max(0, total - max) });

export const CAPS_MAX = 4;
export const LIST_MAX = 4;

export interface PlanView {
  readonly percent: number;
  readonly resetsAt: number | null;
}

/** The meter nearest its limit: the card says one number. */
export function planOf(snap: Pick<Snapshot, "usage">): PlanView | null {
  if (snap.usage.feed.state !== "live") return null;
  let best: PlanView | null = null;
  for (const meter of snap.usage.meters) {
    const percent = Math.max(0, Math.min(100, Math.round(meter.usedPercent)));
    if (best === null || percent > best.percent) best = { percent, resetsAt: meter.resetsAt };
  }
  return best;
}

const dayKey = (ms: number, timeZone?: string): string => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(ms);

/** When the plan resets: the time today ("14:30"), else the day's name ("Friday"). */
export function resetWhen(resetsAt: number, now: number, locale: string, timeZone?: string): string {
  if (dayKey(resetsAt, timeZone) === dayKey(now, timeZone)) return clockTime(resetsAt, locale, timeZone);
  return new Intl.DateTimeFormat(locale, { weekday: "long", ...(timeZone ? { timeZone } : {}) }).format(resetsAt);
}


/** One of the three covers a song gets, from its title: drawn, never an image. */
export const COVERS = 3;
export function coverOf(title: string): number {
  let sum = 0;
  for (const ch of title) sum = (sum * 31 + ch.codePointAt(0)!) % 9973;
  return sum % COVERS;
}

// ------------------------------------------------------------- a slip, away

/**
 * A click counts as away only when it is clearly away: more than `margin` px
 * from the greeting and the columns, and not on something that stays when
 * Home goes (the bar and its menu, `keep`). A slip between cards, or in the
 * margin around them, keeps Home open.
 */
export function awayFromHome(point: Point, content: readonly Rect[], keep: readonly Rect[], margin: number = HOME_MARGIN): boolean {
  const within = (r: Rect, m: number): boolean => point.x >= r.x - m && point.x <= r.x + r.width + m && point.y >= r.y - m && point.y <= r.y + r.height + m;
  return !content.some((one) => within(one, margin)) && !keep.some((one) => within(one, 0));
}

// -------------------------------------------------------- surfacing, leaving

/** The cards surface this far apart, in the order of x + y. */
export const STAGGER_MS = 30;
/** The greeting goes first; the first card follows after this. */
export const FIRST_MS = 60;
export const CARD_IN_MS = 220;
export const GREET_IN_MS = 280;
export const SCRIM_MS = 220;
/** The way out: the same order backwards, each card 20 ms after the one before it. */
export const LEAVE_STAGGER_MS = 20;
export const LEAVE_CARD_MS = 160;
export const LEAVE_GREET_MS = 180;
/** The greeting starts fading this long before the last card is gone. */
export const LEAVE_OVERLAP_MS = 120;
/** The most a fade is in the reduced form. */
export const REDUCED_MS = 160;

/** The indices of `boxes`, top left first (by left + top; a tie keeps its order). */
export function surfaceOrder(boxes: readonly { readonly left: number; readonly top: number }[]): number[] {
  return boxes
    .map((box, index) => ({ index, at: box.left + box.top }))
    .sort((a, b) => a.at - b.at || a.index - b.index)
    .map((one) => one.index);
}

export interface Timing {
  /** Per card, in the given order: the delay before it surfaces. */
  readonly enter: readonly number[];
  /** Per card: the delay before it leaves (bottom right first). */
  readonly leave: readonly number[];
  /** The greeting leaves after this. */
  readonly greetOut: number;
  /** About 700 ms with fifteen cards. */
  readonly openMs: number;
  /** About 500 ms with fifteen cards. */
  readonly closeMs: number;
}

/** `order` is `surfaceOrder`'s answer: `enter[i]` and `leave[i]` are for the card at index i of the boxes. */
export function homeTiming(order: readonly number[], reduced: boolean): Timing {
  const n = order.length;
  const enter = new Array<number>(n).fill(0);
  const leave = new Array<number>(n).fill(0);
  order.forEach((index, rank) => {
    enter[index] = reduced ? 0 : FIRST_MS + rank * STAGGER_MS;
    leave[index] = reduced ? 0 : (n - 1 - rank) * LEAVE_STAGGER_MS;
  });
  if (reduced) return { enter, leave, greetOut: 0, openMs: REDUCED_MS, closeMs: REDUCED_MS };
  const cardsOut = Math.max(0, n - 1) * LEAVE_STAGGER_MS + LEAVE_CARD_MS;
  const closeMs = Math.max(LEAVE_GREET_MS, cardsOut - LEAVE_OVERLAP_MS + LEAVE_GREET_MS);
  return { enter, leave, greetOut: closeMs - LEAVE_GREET_MS, openMs: FIRST_MS + Math.max(0, n - 1) * STAGGER_MS + CARD_IN_MS, closeMs };
}
