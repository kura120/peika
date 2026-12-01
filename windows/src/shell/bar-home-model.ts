// What Home decides, as pure functions: no DOM, no clock, no ask. The one
// sentence it says first, where its plates go on a screen, which rows Today
// combines, which section is open in a wing, which sections a wing has, and
// the geometry Home tells Peika. bar-home.ts only draws what these say.

import type { AgentQuestion, BarMode, Feed, Job, Label, Point, Rect, RequestRoom, Snapshot, TimerItem, TodayCard } from "../contract/index";
import { feedWords, modeOf, pressAreas, requestRect } from "./bar-model";

// ------------------------------------------------------------ the sentence

export type HomeSentence =
  | { readonly kind: "request" }
  | { readonly kind: "question"; readonly question: AgentQuestion }
  | { readonly kind: "needs"; readonly job: Job }
  | { readonly kind: "running"; readonly count: number }
  | { readonly kind: "quiet" }
  | { readonly kind: "unknown"; readonly words: Label };

/**
 * The first thing Home says: the first of these that holds. A request held in
 * Peika's window; a question; a job that needs the user; jobs running; all
 * quiet, but only when every area read is live; else the first feed that is
 * down says its own words. Never claims quiet when it is not known.
 */
export function homeSentence(snap: Pick<Snapshot, "requestRoom" | "questions" | "jobs">): HomeSentence {
  const room = snap.requestRoom;
  if (room.feed.state === "live" && room.count > 0) return { kind: "request" };
  const asked = snap.questions.feed.state === "live" ? snap.questions.questions[0] : undefined;
  if (asked) return { kind: "question", question: asked };
  const jobs = snap.jobs.feed.state === "live" ? snap.jobs.jobs : [];
  const needing = jobs.find((one) => one.needsYou);
  if (needing) return { kind: "needs", job: needing };
  const running = jobs.filter((one) => one.state === "running").length;
  if (running > 0) return { kind: "running", count: running };
  for (const feed of [room.feed, snap.questions.feed, snap.jobs.feed] as const) {
    const words = feedWords(feed);
    if (words) return { kind: "unknown", words };
  }
  return { kind: "quiet" };
}

// ------------------------------------------------------------------ layout

export interface Screen {
  readonly width: number;
  readonly height: number;
}

export const HOME_CENTRE = 480;
export const HOME_WING = 290;
export const HOME_WING_FLOOR = 190;
export const HOME_GAP = 12;
export const HOME_WING_TOP = 34;
export const HOME_NARROW_BELOW = 900;
export const HOME_EDGE = 16;
/** Where the big dot's centre is below the top of the centre plate. */
export const HOME_DOT_Y = 46;

export interface HomeLayout {
  readonly mode: "wide" | "narrow";
  /** Where Home starts: 0, or below Peika's request window. */
  readonly top: number;
  /** Below the request window: the plates no longer hang from the edge. */
  readonly shifted: boolean;
  /** x, y, width of the plate, and the most height it may take; its real height is its content's. */
  readonly centre: Rect;
  /** The first wing (on the inline-start side), then the second. */
  readonly wings: readonly [Rect, Rect];
  /** The tallest the whole of Home may be in the narrow mode, else 0. */
  readonly scrollHeight: number;
}

/**
 * Where the plates of Home go. Wide from 900 px: a 480 px centre hanging from
 * the top edge and two 290 px wings 12 px away and 34 px down; the wings shrink
 * together to 190 before Home goes narrow. Narrow: one column of at most
 * 480 px, never wider than the screen minus 16. With a request shown Home starts
 * 8 below it. The first wing is on the inline-start side, so in a right-to-left
 * language the two mirror.
 */
export function homeLayout(screen: Screen, room: RequestRoom | null, rtl: boolean): HomeLayout {
  const request = requestRect(room, screen.width);
  const shifted = request !== null;
  const top = request ? request.y + request.height + 8 : 0;
  const heightBelow = (y: number): number => Math.max(0, screen.height - y - 8);
  const wingWidth = Math.min(HOME_WING, Math.floor((screen.width - HOME_EDGE - HOME_CENTRE - 2 * HOME_GAP) / 2));
  if (screen.width >= HOME_NARROW_BELOW && wingWidth >= HOME_WING_FLOOR) {
    const x = Math.round((screen.width - HOME_CENTRE) / 2);
    const y = top;
    const wy = top + HOME_WING_TOP;
    const startX = x - HOME_GAP - wingWidth;
    const endX = x + HOME_CENTRE + HOME_GAP;
    const first: Rect = { x: rtl ? endX : startX, y: wy, width: wingWidth, height: heightBelow(wy) };
    const second: Rect = { x: rtl ? startX : endX, y: wy, width: wingWidth, height: heightBelow(wy) };
    return { mode: "wide", top, shifted, centre: { x, y, width: HOME_CENTRE, height: heightBelow(y) }, wings: [first, second], scrollHeight: 0 };
  }
  const width = Math.max(0, Math.min(HOME_CENTRE, screen.width - HOME_EDGE));
  const x = Math.round((screen.width - width) / 2);
  const column = (): Rect => ({ x, y: top, width, height: heightBelow(top) });
  return { mode: "narrow", top, shifted, centre: column(), wings: [column(), column()], scrollHeight: heightBelow(top) };
}

/** The centre of the big dot. */
export const homeDot = (layout: HomeLayout): Point => ({ x: layout.centre.x + layout.centre.width / 2, y: layout.centre.y + HOME_DOT_Y });

/** The press areas of Home: the plates that are there, never the request window, never the dim. */
export const homeAreas = (plates: readonly Rect[], room: RequestRoom | null, screenWidth: number): Rect[] => pressAreas(plates, room, screenWidth);

// ------------------------------------------------------------------- folds

export type Wing = "first" | "second";
export type SectionId = "running" | "who" | "usage" | "today" | "happened" | "shelf" | "conversations";

export const WING_OF: Readonly<Record<SectionId, Wing>> = { running: "first", who: "first", usage: "first", today: "second", happened: "second", shelf: "second", conversations: "second" };

export interface FoldState {
  readonly first: SectionId | null;
  readonly second: SectionId | null;
}

/** One section is open per wing: opening one closes the other, a press on the open one closes it. */
export function openFold(state: FoldState, wing: Wing, id: SectionId): FoldState {
  return { ...state, [wing]: state[wing] === id ? null : id };
}

// ------------------------------------------------------------------- today

export type TodayRow =
  | { readonly kind: "card"; readonly card: TodayCard }
  | { readonly kind: "timer"; readonly item: TimerItem }
  | { readonly kind: "music" };

export const TODAY_ROWS = 4;

/**
 * One list for the day: cards that need you, then timers soonest first, then
 * the track that plays, then the other cards. At most four; `more` counts the
 * rest. An area that is not live contributes nothing.
 */
export function todayRows(snap: Pick<Snapshot, "today" | "timers" | "music">): { rows: TodayRow[]; more: number } {
  const cards = snap.today.feed.state === "live" ? snap.today.cards : [];
  const timers = snap.timers.feed.state === "live" ? snap.timers.items.filter((one) => one.state === "running" || one.state === "done") : [];
  const playing = snap.music.feed.state === "live" && snap.music.track !== null && snap.music.playing;
  const all: TodayRow[] = [
    ...cards.filter((one) => one.attention).map((card): TodayRow => ({ kind: "card", card })),
    ...[...timers].sort((a, b) => a.endsAt - b.endsAt).map((item): TodayRow => ({ kind: "timer", item })),
    ...(playing ? [{ kind: "music" } as const] : []),
    ...cards.filter((one) => !one.attention).map((card): TodayRow => ({ kind: "card", card })),
  ];
  return { rows: all.slice(0, TODAY_ROWS), more: Math.max(0, all.length - TODAY_ROWS) };
}

/** A running timer is on show: the only reason the ticker runs for Today. */
export const todayTicks = (rows: readonly TodayRow[]): boolean => rows.some((one) => one.kind === "timer" && one.item.state === "running");

// ------------------------------------------------------------------- wings

export type Summary =
  | { readonly kind: "none" }
  | { readonly kind: "count"; readonly count: number }
  | { readonly kind: "percent"; readonly percent: number }
  | { readonly kind: "rosettes"; readonly ids: readonly string[] }
  | { readonly kind: "label"; readonly label: Label };

export interface Section {
  readonly id: SectionId;
  readonly wing: Wing;
  /** "live": a heading you can press; "feed": one muted line with the feed's words, not pressable. */
  readonly how: "live" | "feed";
  readonly words: Label | null;
  readonly summary: Summary;
}

export const FIRST_WING: readonly SectionId[] = ["running", "who", "usage"];
export const SECOND_WING: readonly SectionId[] = ["today", "happened", "shelf", "conversations"];

/** The bar's part for a section, for the owner's choice (conversations has none). */
const PART_OF: Readonly<Record<SectionId, "running" | "who" | "usage" | "today" | "happened" | "shelf" | null>> = {
  running: "running",
  who: "who",
  usage: "usage",
  today: "today",
  happened: "happened",
  shelf: "shelf",
  conversations: null,
};

const modeFor = (snap: Snapshot, id: SectionId): BarMode => {
  const part = PART_OF[id];
  return part === null ? "never" : modeOf(snap.bar.choices, part);
};

/**
 * The sections each wing has: one with something to show (live), or one muted
 * line with the feed's words when the area is down and the owner's choice for
 * its bar part is Always. A section with nothing is absent, and a wing with no
 * section is empty.
 */
export function homeWings(snap: Snapshot): { first: Section[]; second: Section[] } {
  const section = (id: SectionId, feed: Feed, has: boolean, summary: Summary): Section | null => {
    if (feed.state === "unavailable") return modeFor(snap, id) === "always" ? { id, wing: WING_OF[id], how: "feed", words: feed.words, summary: { kind: "none" } } : null;
    return has ? { id, wing: WING_OF[id], how: "live", words: null, summary } : null;
  };
  const count = (n: number): Summary => ({ kind: "count", count: n });
  const jobsAsked = snap.jobs.feed.state === "live" ? snap.jobs.jobs.length : 0;
  const questions = snap.questions.feed.state === "live" ? snap.questions.questions.length : 0;
  const meters = snap.usage.meters.map((one) => Math.max(0, Math.min(100, Math.round(one.usedPercent))));
  const people = snap.people.people;
  const last = [...snap.conversations.items].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const today = todayRows(snap);
  const keep = (list: (Section | null)[]): Section[] => list.filter((one): one is Section => one !== null);
  return {
    first: keep([
      section("running", snap.jobs.feed, jobsAsked + questions > 0, count(jobsAsked)),
      section("who", snap.people.feed, people.length > 0, { kind: "rosettes", ids: people.map((one) => one.modelId ?? one.id) }),
      section("usage", snap.usage.feed, meters.length > 0, { kind: "percent", percent: Math.max(0, ...meters) }),
    ]),
    second: keep([
      section("today", snap.today.feed, today.rows.length > 0, count(today.rows.length + today.more)),
      section("happened", snap.happened.feed, snap.happened.items.length > 0, count(snap.happened.items.length)),
      section("shelf", snap.shelf.feed, snap.shelf.items.length > 0, count(snap.shelf.items.length)),
      section("conversations", snap.conversations.feed, snap.conversations.items.length > 0, last ? { kind: "label", label: last.title } : { kind: "none" }),
    ]),
  };
}

/** What is open to begin with: Running in the first wing, Today in the second, when they are there. */
export function defaultFolds(wings: { first: readonly Section[]; second: readonly Section[] }): FoldState {
  const live = (list: readonly Section[], id: SectionId): SectionId | null => (list.some((one) => one.id === id && one.how === "live") ? id : null);
  return { first: live(wings.first, "running"), second: live(wings.second, "today") };
}

/** Keeps the open sections that are still there and live; a section that lost its data closes. */
export function keepFolds(state: FoldState, wings: { first: readonly Section[]; second: readonly Section[] }): FoldState {
  const still = (list: readonly Section[], id: SectionId | null): SectionId | null => (id !== null && list.some((one) => one.id === id && one.how === "live") ? id : null);
  return { first: still(wings.first, state.first), second: still(wings.second, state.second) };
}

/** The mode that follows `mode` in Look: follow, light, dark, follow. */
export const nextMode = (mode: "follow" | "light" | "dark"): "follow" | "light" | "dark" => (mode === "follow" ? "light" : mode === "light" ? "dark" : "follow");
