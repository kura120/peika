// What the bar decides, as pure functions: no DOM, no clock, no ask. Which
// parts show, which are dropped on a small screen, where a panel goes, what
// counts as a press elsewhere, what Esc closes, where the arrows move, and the
// geometry the bar tells Peika. bar.ts only draws what these say.

import type { BarMode, BarPart, Feed, Label, LightId, MusicState, Point, Rect, RequestRoom, Snapshot, TimerItem } from "../contract/index";
import { MAX_AREAS, MAX_COORD, MAX_NAME, MAX_TIMER_MINUTES } from "../contract/index";

// ------------------------------------------------------------------ parts

/** What the bar needs of a snapshot. */
export type BarInput = Pick<Snapshot, "bar" | "people" | "jobs" | "questions" | "lights" | "music" | "timers" | "usage" | "today" | "happened" | "shelf">;

/** How a part is drawn: not at all, as itself, or as the words of its unavailable feed. */
export type How = "hidden" | "live" | "feed";

export interface Visible {
  readonly who: How;
  readonly running: How;
  readonly lights: How;
  /** The lights to draw when `lights` is "live". */
  readonly lightIds: readonly LightId[];
  readonly music: How;
  readonly timers: How;
  readonly usage: How;
  readonly today: How;
  readonly happened: How;
  readonly shelf: How;
  readonly ask: true;
  readonly quick: true;
}

/** The six parts that sit after the ask field, in bar order. */
export const EXTRA_PARTS = ["music", "timers", "usage", "today", "happened", "shelf"] as const;
export type ExtraPart = (typeof EXTRA_PARTS)[number];

/** The mode in effect: `ask` and `quick` always show; a missing or unknown row acts as "when in use". */
export function modeOf(choices: readonly { readonly part: BarPart; readonly mode: BarMode }[], part: BarPart): "always" | "when-in-use" | "never" {
  if (part === "ask" || part === "quick") return "always";
  const found = choices.find((one) => one.part === part)?.mode;
  return found === "always" || found === "never" ? found : "when-in-use";
}

export const feedWords = (feed: Feed): Label | null => (feed.state === "unavailable" ? feed.words : null);

/** A job or a question needs the user. Only live areas count: an unavailable feed has no rows. */
export function needsYou(snap: Pick<Snapshot, "jobs" | "questions">): boolean {
  const jobs = snap.jobs.feed.state === "live" && snap.jobs.jobs.some((one) => one.needsYou);
  const asked = snap.questions.feed.state === "live" && snap.questions.questions.length > 0;
  return jobs || asked;
}

/** A plan meter at or above this percent is "in use": it shows in the bar by itself. */
export const USAGE_HIGH = 90;

const decide = (mode: "always" | "when-in-use" | "never", feed: Feed, inUse: boolean): How => {
  if (mode === "never") return "hidden";
  if (feed.state !== "live") return mode === "always" ? "feed" : "hidden";
  return mode === "always" || inUse ? "live" : "hidden";
};

/** Which parts show, from the choices and what is in use. Never a zero, never an invented row. */
export function visibleParts(snap: BarInput): Visible {
  const choices = snap.bar.choices;
  const inUseLights = snap.lights.lights.filter((one) => one.feed.state === "live" && one.state === "in-use").map((one) => one.id);
  const who = decide(modeOf(choices, "who"), snap.people.feed, snap.people.people.some((one) => one.current));
  const running = decide(
    modeOf(choices, "running"),
    snap.jobs.feed,
    snap.jobs.jobs.length > 0 || (snap.questions.feed.state === "live" && snap.questions.questions.length > 0),
  );
  const lightsMode = modeOf(choices, "lights");
  const lights = decide(lightsMode, snap.lights.feed, inUseLights.length > 0);
  const lightIds = lightsMode === "always" ? snap.lights.lights.map((one) => one.id) : inUseLights;
  const part = (name: ExtraPart, feed: Feed, inUse: boolean): How => decide(modeOf(choices, name), feed, inUse);
  return {
    who,
    running,
    lights,
    lightIds: lights === "live" ? lightIds : [],
    music: part("music", snap.music.feed, snap.music.track !== null && snap.music.playing),
    timers: part("timers", snap.timers.feed, snap.timers.items.length > 0),
    usage: part("usage", snap.usage.feed, snap.usage.meters.some((one) => one.usedPercent >= USAGE_HIGH)),
    today: part("today", snap.today.feed, snap.today.cards.some((one) => one.attention)),
    // History, not need: it shows by itself never, only with the owner's "Always".
    happened: part("happened", snap.happened.feed, false),
    shelf: part("shelf", snap.shelf.feed, snap.shelf.items.some((one) => one.heldFor !== null)),
    ask: true,
    quick: true,
  };
}

/**
 * How wide each part typically is in the bar, in rem, measured on the preview
 * at 16 px (an item with its text and padding). `fixed` is what is always
 * there: the dot, the ask field, the dividers and "more". A light is
 * `lightEach` wide. A model only: the bar measures the real cells.
 */
export const NOMINAL_REM = {
  fixed: 20.25,
  who: 10.75,
  running: 6.5,
  lightEach: 2.5,
  music: 6.5,
  timers: 4.75,
  usage: 5.5,
  today: 5.5,
  happened: 5.5,
  shelf: 4.25,
} as const;

/** The typical width, in rem, of the bar with these parts showing (before any is dropped for room). Pure. */
export function nominalWidth(visible: Visible): number {
  const shown = (how: How): boolean => how !== "hidden";
  let total = NOMINAL_REM.fixed;
  if (shown(visible.who)) total += NOMINAL_REM.who;
  if (shown(visible.running)) total += NOMINAL_REM.running;
  if (visible.lights === "live") total += NOMINAL_REM.lightEach * visible.lightIds.length;
  for (const part of EXTRA_PARTS) if (shown(visible[part])) total += NOMINAL_REM[part];
  return total;
}

// ------------------------------------------------------------- everything

/** The parts "Everything" can list, in the order it lists them. */
export const EVERYTHING_PARTS = ["running", "who", "lights", "music", "timers", "usage", "today", "happened", "shelf"] as const;
export type EverythingPart = (typeof EVERYTHING_PARTS)[number];

/** What a row says after the part's name; the panel draws it. Never a number the host did not give. */
export type EverythingState =
  | { readonly kind: "none" }
  | { readonly kind: "feed"; readonly words: Label }
  | { readonly kind: "count"; readonly count: number }
  | { readonly kind: "percent"; readonly percent: number }
  | { readonly kind: "label"; readonly label: Label };

export interface EverythingRow {
  readonly part: EverythingPart;
  readonly state: EverythingState;
}

const countOf = (count: number): EverythingState => (count > 0 ? { kind: "count", count } : { kind: "none" });

/**
 * One row for each part that can open a panel and is not drawn as an item in
 * the bar now: hidden by the owner or not in use. A part dropped for lack of
 * room is already in the dropped rows, so it is not repeated here.
 */
export function everythingRows(snap: BarInput, visible: Visible, droppedParts: readonly string[]): EverythingRow[] {
  const state = (part: EverythingPart): EverythingState => {
    const feed = { running: snap.jobs.feed, who: snap.people.feed, lights: snap.lights.feed, music: snap.music.feed, timers: snap.timers.feed, usage: snap.usage.feed, today: snap.today.feed, happened: snap.happened.feed, shelf: snap.shelf.feed }[part];
    if (feed.state === "unavailable") return { kind: "feed", words: feed.words };
    switch (part) {
      case "running": return countOf(snap.jobs.jobs.length);
      case "who": {
        const current = snap.people.people.find((one) => one.current);
        return current ? { kind: "label", label: current.name } : { kind: "none" };
      }
      case "lights": return countOf(snap.lights.lights.filter((one) => one.feed.state === "live" && one.state === "in-use").length);
      case "music": return snap.music.track ? { kind: "label", label: snap.music.track.title } : { kind: "none" };
      case "timers": return countOf(snap.timers.items.length);
      case "usage": return snap.usage.meters.length > 0 ? { kind: "percent", percent: Math.max(...snap.usage.meters.map((one) => Math.max(0, Math.min(100, Math.round(one.usedPercent))))) } : { kind: "none" };
      case "today": return countOf(snap.today.cards.length);
      case "happened": return countOf(snap.happened.items.length);
      case "shelf": return countOf(snap.shelf.items.length);
    }
  };
  return EVERYTHING_PARTS.filter((part) => visible[part] === "hidden" && !droppedParts.includes(part)).map((part) => ({ part, state: state(part) }));
}

export type RosetteKind = "claude" | "gemini" | "codex" | "local" | "other";

/** The rosette for an id by its prefix; anything else gets the seven-lobed one. */
export function rosetteFor(id: string | null | undefined): RosetteKind {
  const lower = String(id ?? "").toLowerCase();
  for (const kind of ["claude", "gemini", "codex", "local"] as const) if (lower.startsWith(kind)) return kind;
  return "other";
}

// -------------------------------------------------------------------- fit

/** Lowest is dropped first; of two equals the later one goes first, so the shelf goes before music. */
export const PRIORITY = { music: 0, timers: 0, usage: 0, today: 0, happened: 0, shelf: 0, lights: 1, who: 2, running: 3 } as const;

export interface FitItem {
  readonly id: string;
  /** The natural width of the cell, with its divider. */
  readonly width: number;
  readonly priority: number;
  /** Never dropped: the dot, the ask field and "more". */
  readonly fixed?: boolean;
  /** Needs the user (a dropped one shows a ring on "more"). */
  readonly needs?: boolean;
  /** Lights in use (a dropped one shows a small light each on "more"). */
  readonly lights?: readonly LightId[];
}

export interface Fit {
  readonly kept: readonly string[];
  /** In bar order. */
  readonly dropped: readonly string[];
  readonly needs: boolean;
  readonly lights: readonly LightId[];
}

/** Drops items, lowest priority first (the later one of two equals), until the bar fits `available`. */
export function fitBar(items: readonly FitItem[], available: number): Fit {
  let total = items.reduce((sum, one) => sum + one.width, 0);
  const order = items
    .map((one, index) => ({ one, index }))
    .filter(({ one }) => one.fixed !== true)
    .sort((a, b) => a.one.priority - b.one.priority || b.index - a.index);
  const gone = new Set<string>();
  for (const { one } of order) {
    if (total <= available) break;
    gone.add(one.id);
    total -= one.width;
  }
  const dropped = items.filter((one) => gone.has(one.id));
  return {
    kept: items.filter((one) => !gone.has(one.id)).map((one) => one.id),
    dropped: dropped.map((one) => one.id),
    needs: dropped.some((one) => one.needs === true),
    lights: [...new Set(dropped.flatMap((one) => one.lights ?? []))],
  };
}

// ------------------------------------------------------------------ place

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The item a panel hangs from: its left edge, its width, and the bottom of the bar. */
export interface PanelAnchor {
  readonly x: number;
  readonly width: number;
  readonly barBottom: number;
}

const EDGE = 8;
const GAP_BELOW_BAR = 10;
const GAP_BELOW_REQUEST = 12;

const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Where Peika's request window is, in the theme's window (centred at the top), or null. */
export function requestRect(room: RequestRoom | null, screenWidth: number): Rect | null {
  if (!room || !room.shown || !room.place) return null;
  const { width, height, top } = room.place;
  return { x: (screenWidth - width) / 2, y: top, width, height };
}

export type Align = "edge" | "centre";

/**
 * The top-left of a panel. With `align: "centre"` it is centred on the item
 * and then kept 8 from each edge. Otherwise, on the start half of the screen its start edge is
 * the item's start edge minus 8, else its end edge is the item's end edge plus
 * 8 (so a right-to-left bar mirrors), then it is kept 8 from each edge. It sits
 * 10 below the bar, and 12 below Peika's request window if it would cover it.
 */
export function placePanel(item: PanelAnchor, size: Size, screen: Size, room: RequestRoom | null, rtl = false, align: Align = "edge"): Point {
  const centre = item.x + item.width / 2;
  const onStart = rtl ? centre > screen.width / 2 : centre < screen.width / 2;
  let x: number;
  if (align === "centre") x = centre - size.width / 2;
  else if (onStart) x = rtl ? item.x + item.width + EDGE - size.width : item.x - EDGE;
  else x = rtl ? item.x - EDGE : item.x + item.width + EDGE - size.width;
  x = Math.max(EDGE, Math.min(x, screen.width - size.width - EDGE));
  let y = item.barBottom + GAP_BELOW_BAR;
  const request = requestRect(room, screen.width);
  if (request && overlaps({ x, y, width: size.width, height: size.height }, request)) y = request.y + request.height + GAP_BELOW_REQUEST;
  return { x, y };
}

/** The tallest a panel may be from `y`: the screen minus 8 below it. */
export const roomBelow = (y: number, screenHeight: number): number => Math.max(0, screenHeight - y - EDGE);

// ------------------------------------------------------- presses and keys

const inside = (point: Point, rect: Rect): boolean =>
  point.x >= rect.x && point.x < rect.x + rect.width && point.y >= rect.y && point.y < rect.y + rect.height;

/** A press in the theme's window outside the final rectangles of the bar and the open panel. */
export const isElsewhere = (point: Point, rects: readonly Rect[]): boolean => !rects.some((rect) => inside(point, rect));

export interface EscState {
  /** The voice is open and can be stopped, and Esc has not stopped it yet. */
  readonly voice?: boolean;
  /** A form inside the open panel (or inside Home) is open. */
  readonly form: boolean;
  readonly panel: boolean;
  readonly bar: boolean;
  /** Home is open: after a form, Esc goes back to the bar. */
  readonly home?: boolean;
}

/** What Esc does, one step at a time: it stops the voice, then closes a form, then Home, then a panel, then the bar. */
export function escStep(state: EscState): "voice" | "form" | "panel" | "home" | "bar" | "none" {
  if (state.voice === true) return "voice";
  if (state.form) return "form";
  if (state.home === true) return "home";
  if (state.panel) return "panel";
  return state.bar ? "bar" : "none";
}

/** The index the arrow keys, Home and End lead to. No wrap; Left and Right swap in a right-to-left bar. Any other key stays. */
export function moveFocus(key: string, index: number, count: number, rtl: boolean): number {
  if (count <= 0) return 0;
  const last = count - 1;
  const step = key === "ArrowRight" ? (rtl ? -1 : 1) : key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
  if (key === "Home") return 0;
  if (key === "End") return last;
  return Math.max(0, Math.min(last, index + step));
}

// --------------------------------------------------------------- geometry

const whole = (value: number): number => Math.max(0, Math.min(MAX_COORD, Math.round(value)));

/** Cuts `hole` out of `rect`: up to four rectangles. */
function without(rect: Rect, hole: Rect): Rect[] {
  if (!overlaps(rect, hole)) return [rect];
  const out: Rect[] = [];
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const hr = hole.x + hole.width;
  const hb = hole.y + hole.height;
  if (hole.y > rect.y) out.push({ x: rect.x, y: rect.y, width: rect.width, height: hole.y - rect.y });
  if (hb < bottom) out.push({ x: rect.x, y: hb, width: rect.width, height: bottom - hb });
  const top = Math.max(rect.y, hole.y);
  const low = Math.min(bottom, hb);
  if (hole.x > rect.x) out.push({ x: rect.x, y: top, width: hole.x - rect.x, height: low - top });
  if (hr < right) out.push({ x: hr, y: top, width: right - hr, height: low - top });
  return out;
}

/**
 * The press areas of one size, in whole logical pixels: each rectangle grown to
 * whole pixels, kept in 0 to MAX_COORD, never empty, never over Peika's request
 * window, at most MAX_AREAS of them.
 */
export function pressAreas(rects: readonly Rect[], room: RequestRoom | null, screenWidth: number): Rect[] {
  const request = requestRect(room, screenWidth);
  const out: Rect[] = [];
  for (const rect of rects) {
    const x = Math.max(0, Math.floor(rect.x));
    const y = Math.max(0, Math.floor(rect.y));
    const grown: Rect = { x, y, width: Math.ceil(rect.x + rect.width) - x, height: Math.ceil(rect.y + rect.height) - y };
    for (const piece of request ? without(grown, request) : [grown]) {
      const px = whole(piece.x);
      const py = whole(piece.y);
      const width = Math.min(whole(piece.x + piece.width), MAX_COORD) - px;
      const height = Math.min(whole(piece.y + piece.height), MAX_COORD) - py;
      if (width > 0 && height > 0) out.push({ x: px, y: py, width, height });
    }
  }
  return out.slice(0, MAX_AREAS);
}

export const sameAreas = (a: readonly Rect[], b: readonly Rect[]): boolean =>
  a.length === b.length && a.every((one, i) => one.x === b[i]?.x && one.y === b[i]?.y && one.width === b[i]?.width && one.height === b[i]?.height);

/** The dot's centre in each size. `home` is the bar's unless Home gives its big dot. */
export function dotPlaces(rest: Point, bar: Point, home: Point = bar): { rest: Point; bar: Point; home: Point } {
  const rounded = (point: Point): Point => ({ x: whole(point.x), y: whole(point.y) });
  return { rest: rounded(rest), bar: rounded(bar), home: rounded(home) };
}

export const sameDots = (a: { rest: Point; bar: Point; home: Point } | null, b: { rest: Point; bar: Point; home: Point }): boolean =>
  a !== null && (["rest", "bar", "home"] as const).every((key) => a[key].x === b[key].x && a[key].y === b[key].y);

// ------------------------------------------------------------------ clock

/** A clock time in Latin digits, whatever the language. */
export function clockTime(ms: number, locale: string, timeZone?: string): string {
  const base = locale.length > 0 ? locale : "en";
  const format = new Intl.DateTimeFormat(`${base}-u-nu-latn`, { hour: "2-digit", minute: "2-digit", ...(timeZone ? { timeZone } : {}) });
  return format.format(new Date(ms));
}

/** Seconds as m:ss, or h:mm:ss from one hour; never negative; Latin digits whatever the language. */
export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const two = (n: number): string => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** The time left until `endsAt` (ms since 1970), rounded up to a whole second and never below 0:00. */
export const formatLeft = (endsAt: number, now: number): string => formatDuration(Math.ceil((endsAt - now) / 1000));

/** The timer the bar names: the soonest running one, else the first that is done. Unknown ones are not shown. */
export function soonestTimer(items: readonly TimerItem[]): TimerItem | null {
  let best: TimerItem | null = null;
  for (const item of items) if (item.state === "running" && (best === null || item.endsAt < best.endsAt)) best = item;
  return best ?? items.find((item) => item.state === "done") ?? null;
}

/** Whether any timer is counting down: the only thing the ticker is for besides a playing track. */
export const anyRunning = (items: readonly TimerItem[]): boolean => items.some((item) => item.state === "running");

/** Where the track is now: the snapshot's position run on while playing, never past the duration, never below 0. */
export function musicPosition(music: Pick<MusicState, "position" | "playing" | "duration">, now: number): number | null {
  const at = music.position;
  if (at === null) return null;
  const run = music.playing ? Math.max(0, now - at.at) / 1000 : 0;
  const ceiling = music.duration ?? Number.POSITIVE_INFINITY;
  return Math.max(0, Math.min(ceiling, at.seconds + run));
}

/** A whole number of minutes from 1 to 1440 typed in Latin digits, else null. */
export function parseMinutes(text: string): number | null {
  const trimmed = text.trim();
  if (!/^[0-9]{1,5}$/.test(trimmed)) return null;
  const minutes = Number(trimmed);
  return minutes >= 1 && minutes <= MAX_TIMER_MINUTES ? minutes : null;
}

/** A timer's name, trimmed and cut at MAX_NAME without splitting a character; empty gives undefined. */
export function cutName(text: string): string | undefined {
  let name = text.trim().slice(0, MAX_NAME);
  const last = name.charCodeAt(name.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) name = name.slice(0, -1);
  return name === "" ? undefined : name;
}

/** The active result after an arrow key: none at first (-1); Down goes on, Up goes back and ends on none. */
export function moveActive(key: string, active: number, count: number): number {
  if (count <= 0) return -1;
  if (key === "ArrowDown") return Math.min(count - 1, active + 1);
  if (key === "ArrowUp") return Math.max(-1, Math.min(count - 1, active) - 1);
  return Math.min(active, count - 1);
}

/** KB below a megabyte, else MB with one decimal; Latin digits; null when the size is not known. */
export function formatBytes(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const dayKey = (ms: number, timeZone?: string): string =>
  new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(new Date(ms));

/** A clock time when it is today, else the weekday and the time; the language's own format, Latin digits. */
export function formatClock(ms: number, now: number, locale: string, timeZone?: string): string {
  if (dayKey(ms, timeZone) === dayKey(now, timeZone)) return clockTime(ms, locale, timeZone);
  const base = locale.length > 0 ? locale : "en";
  return new Intl.DateTimeFormat(`${base}-u-nu-latn`, { weekday: "short", hour: "2-digit", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(new Date(ms));
}
