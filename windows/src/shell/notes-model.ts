// The notification cards, as data: what a snapshot says happened, how notes
// stack and group, which cards show, how long one stays, and what a flick is.
// Pure: no DOM, no clock, no random, and the snapshots are only read. The view
// (notes.ts) draws it. A note is drawn from what a snapshot shows and from
// nothing else: a feed that is not live never makes one.

import type { Snapshot } from "../contract/index";

export type NoteKind = "finished" | "failed" | "timer" | "mail" | "shelf" | "peika";

export interface Note {
  /** What it is about: a waiting item, a timer or a card, so that one thing is never two cards. */
  readonly id: string;
  readonly kind: NoteKind;
  /** Cards of one source group into one card. */
  readonly source: string;
  /** The line over the title. */
  readonly from: string;
  readonly title: string;
  readonly body?: string;
  /** The mark of an agent, when the note is about one. */
  readonly agentId?: string;
  /** Where a click goes: a session, a card of the host, or Home. */
  readonly open: { readonly kind: "session"; readonly id: string } | { readonly kind: "card"; readonly id: string } | { readonly kind: "home" };
}

/** Cards of one source: the newest note is the last. */
export interface Group {
  readonly source: string;
  readonly notes: readonly Note[];
}

/** Cards shown at once; the rest fold into "+N more". */
export const MAX_CARDS = 3;
/** The most notes a group keeps. */
const MAX_NOTES = 30;

/** How long a card stays, by kind (ms): what needs a look stays longer. */
export const LIFE_MS: Readonly<Record<NoteKind, number>> = { finished: 7000, failed: 11000, timer: 14000, mail: 6000, shelf: 5000, peika: 9000 };

/** A flick: this far (px), or a little way and this fast (px per ms). */
export const FLICK_PX = 90;
export const FLICK_SLOW_PX = 24;
export const FLICK_SPEED = 0.55;

/** Whether a drag of `dx` px that took `ms` is a flick away. */
export function isFlick(dx: number, ms: number): boolean {
  const far = Math.abs(dx);
  return far > FLICK_PX || (far > FLICK_SLOW_PX && far / Math.max(1, ms) > FLICK_SPEED);
}

/** A drag that moved less than this is a click. */
export const CLICK_PX = 4;

export interface NoteWords {
  readonly timerDone: (name: string) => string;
  readonly timers: string;
  readonly agents: string;
}

const live = <T extends { readonly feed: { readonly state: string } }>(area: T): boolean => area.feed.state === "live";

/**
 * The notes between two snapshots, oldest first: an agent that finished or
 * failed (a new waiting item of that kind), a timer that ended, a new mail card.
 * The first snapshot after a mount (`prev === null`) makes none.
 */
export function notesBetween(prev: Snapshot | null, next: Snapshot, words: NoteWords): Note[] {
  if (prev === null) return [];
  const out: Note[] = [];

  const had = new Set(prev.waiting.map((one) => one.id));
  for (const item of next.waiting) {
    if (had.has(item.id) || (item.kind !== "finished" && item.kind !== "failed")) continue;
    // The session whose name the line starts with ("api finished"), for the agent's name and its page.
    const session = next.sessions.find((one) => one.title !== "" && item.text.startsWith(one.title));
    out.push({
      id: `waiting:${item.id}`,
      kind: item.kind,
      source: session?.agent.name ?? words.agents,
      from: session?.title ?? words.agents,
      title: item.text,
      ...(item.detail === undefined ? {} : { body: item.detail }),
      ...(session === undefined ? {} : { agentId: session.agent.id }),
      open: session === undefined ? { kind: "home" } : { kind: "session", id: session.id },
    });
  }

  if (live(prev.timers) && live(next.timers)) {
    const before = new Map(prev.timers.items.map((one) => [one.id, one.state] as const));
    for (const one of next.timers.items) {
      if (one.state === "done" && before.get(one.id) === "running") {
        out.push({ id: `timer:${one.id}`, kind: "timer", source: words.timers, from: words.timers, title: words.timerDone(one.name.text), open: { kind: "home" } });
      }
    }
  }

  if (live(prev.today) && live(next.today)) {
    const seen = new Set(prev.today.cards.map((one) => one.id));
    for (const card of next.today.cards) {
      if (seen.has(card.id) || card.kind !== "mail") continue;
      out.push({
        id: `card:${card.id}`,
        kind: "mail",
        source: card.where.text,
        from: card.where.text,
        title: card.title.text,
        open: card.action === null ? { kind: "home" } : { kind: "card", id: card.id },
      });
    }
  }
  return out;
}

/** The groups with `note` added: its source's group takes it and goes to the top; else a new group is first. Newest first. */
export function addNote(groups: readonly Group[], note: Note): Group[] {
  if (groups.some((one) => one.notes.some((n) => n.id === note.id))) return [...groups];
  const same = groups.find((one) => one.source === note.source);
  const rest = groups.filter((one) => one !== same);
  const notes = [...(same?.notes ?? []), note].slice(-MAX_NOTES);
  return [{ source: note.source, notes }, ...rest];
}

/** The groups without `source`. */
export const dropGroup = (groups: readonly Group[], source: string): Group[] => groups.filter((one) => one.source !== source);

/** The cards that show (the newest `MAX_CARDS` groups) and how many notes the others hold. */
export function shownGroups(groups: readonly Group[]): { readonly shown: readonly Group[]; readonly more: number } {
  const shown = groups.slice(0, MAX_CARDS);
  const more = groups.slice(MAX_CARDS).reduce((sum, one) => sum + one.notes.length, 0);
  return { shown, more };
}

/**
 * Whether a card may show now: never while a request is up or the bar is not at
 * rest, and in Quiet or hidden nothing drops in.
 */
export function mayShow(state: { readonly request: boolean; readonly atRest: boolean; readonly quiet: boolean; readonly hidden: boolean }): boolean {
  return !state.request && state.atRest && !state.quiet && !state.hidden;
}
