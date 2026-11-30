// What the bar decides, as pure functions: no DOM, no clock, no ask. Which
// parts show, which are dropped on a small screen, where a panel goes, what
// counts as a press elsewhere, what Esc closes, where the arrows move, and the
// geometry the bar tells Peika. bar.ts only draws what these say.

import type { BarMode, BarPart, Feed, Label, LightId, Point, Rect, RequestRoom, Snapshot } from "../contract/index";
import { MAX_AREAS, MAX_COORD } from "../contract/index";

// ------------------------------------------------------------------ parts

/** What the bar needs of a snapshot. */
export type BarInput = Pick<Snapshot, "bar" | "people" | "jobs" | "questions" | "lights">;

/** How a part is drawn: not at all, as itself, or as the words of its unavailable feed. */
export type How = "hidden" | "live" | "feed";

export interface Visible {
  readonly who: How;
  readonly running: How;
  readonly lights: How;
  /** The lights to draw when `lights` is "live". */
  readonly lightIds: readonly LightId[];
  readonly ask: true;
  readonly quick: true;
}

/** The parts whose panels come with the second issue: their choices are kept, nothing is drawn. */
export const LATER_PARTS: readonly BarPart[] = ["music", "timers", "usage", "today", "happened", "shelf"];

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

const decide = (mode: "always" | "when-in-use" | "never", feed: Feed, inUse: boolean): How => {
  if (mode === "never") return "hidden";
  if (feed.state !== "live") return mode === "always" ? "feed" : "hidden";
  return mode === "always" || inUse ? "live" : "hidden";
};

/** Which of the three drawn parts show, from the choices and what is in use. Never a zero, never an invented row. */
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
  return { who, running, lights, lightIds: lights === "live" ? lightIds : [], ask: true, quick: true };
}

export type RosetteKind = "claude" | "gemini" | "codex" | "local" | "other";

/** The rosette for an id by its prefix; anything else gets the seven-lobed one. */
export function rosetteFor(id: string | null | undefined): RosetteKind {
  const lower = String(id ?? "").toLowerCase();
  for (const kind of ["claude", "gemini", "codex", "local"] as const) if (lower.startsWith(kind)) return kind;
  return "other";
}

// -------------------------------------------------------------------- fit

/** Lowest is dropped first. The later parts are not drawn here; their number is for the second issue. */
export const PRIORITY = { later: 0, lights: 1, who: 2, running: 3 } as const;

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

/**
 * The top-left of a panel. On the start half of the screen its start edge is
 * the item's start edge minus 8, else its end edge is the item's end edge plus
 * 8 (so a right-to-left bar mirrors), then it is kept 8 from each edge. It sits
 * 10 below the bar, and 12 below Peika's request window if it would cover it.
 */
export function placePanel(item: PanelAnchor, size: Size, screen: Size, room: RequestRoom | null, rtl = false): Point {
  const centre = item.x + item.width / 2;
  const onStart = rtl ? centre > screen.width / 2 : centre < screen.width / 2;
  let x: number;
  if (onStart) x = rtl ? item.x + item.width + EDGE - size.width : item.x - EDGE;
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
  /** A form inside the open panel is open. */
  readonly form: boolean;
  readonly panel: boolean;
  readonly bar: boolean;
}

/** What Esc closes, one step at a time. */
export function escStep(state: EscState): "form" | "panel" | "bar" | "none" {
  if (state.form) return "form";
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

/** The dot's centre in each size. `home` is the bar's for now. */
export function dotPlaces(rest: Point, bar: Point): { rest: Point; bar: Point; home: Point } {
  const rounded = (point: Point): Point => ({ x: whole(point.x), y: whole(point.y) });
  return { rest: rounded(rest), bar: rounded(bar), home: rounded(bar) };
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
