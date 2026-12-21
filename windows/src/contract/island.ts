// What the new island is told, as seven more areas of a snapshot. Every free
// text is a `Label`, every list is bounded (bounds.ts), every enum has
// "unknown" for a value a newer host may send, and every area says in `feed`
// whether the real app can fill it. No path, URL, key or full request text
// is carried, and nothing here can answer a permission.

import type { Feed, Label, Support } from "./label";
import type { PermissionGroup, PermissionLevel } from "./types";

export type PresenceKind = "model" | "agent" | "unknown";

export interface Who {
  readonly kind: "you" | "model" | "agent" | "driver" | "peika" | "unknown";
  readonly id: string | null;
  readonly name: Label;
}

// (a) the three lights: who uses the screen, the microphone and the hands
export type LightId = "see" | "hear" | "act";

export interface LightUse {
  readonly id: string;
  readonly who: Who;
  /** For example "Reads the Fares table". */
  readonly what: Label;
  readonly job: { readonly id: string; readonly title: Label } | null;
  /** Milliseconds since 1970. */
  readonly since: number;
  /** May this use be stopped alone. */
  readonly stop: Support;
}

export interface Light {
  readonly id: LightId;
  readonly feed: Feed;
  readonly state: "idle" | "in-use" | "off-by-you" | "unknown";
  /** Empty unless in use. */
  readonly uses: readonly LightUse[];
  /** For everyone. */
  readonly turnOff: Support;
}

/** Always the three lights, see, hear and act, in that order. */
export interface LightsState {
  readonly feed: Feed;
  readonly lights: readonly Light[];
}

// (b) running jobs
export interface Job {
  readonly id: string;
  readonly kind: "agent" | "doing" | "watch" | "timer" | "voice" | "unknown";
  /** The model or agent. */
  readonly owner: { readonly id: string; readonly name: Label } | null;
  readonly startedBy: Who;
  readonly startedAt: number;
  /** The session row it belongs to, if any. */
  readonly sessionId: string | null;
  /** For example "Summer pages", then "Building the pages". */
  readonly title: Label;
  readonly doing: Label;
  /** 0 <= done <= of, of >= 1. */
  readonly progress: { readonly done: number; readonly of: number } | null;
  readonly state: "running" | "paused" | "stopping" | "unknown";
  readonly needsYou: boolean;
  readonly stop: Support;
  readonly pause: Support;
}

export interface JobsState {
  readonly feed: Feed;
  readonly jobs: readonly Job[];
  readonly stopEverything: Support;
}

// (c) questions from agents. Never a permission request.
export interface Choice {
  readonly id: string;
  readonly label: Label;
  readonly note: Label | null;
}

export interface AgentQuestion {
  readonly id: string;
  readonly from: Who;
  readonly sessionId: string | null;
  readonly jobId: string | null;
  readonly text: Label;
  readonly choices: readonly Choice[];
  readonly multi: boolean;
  readonly freeText: boolean;
  readonly at: number;
  /** Not ok: it is answered in Peika's own window, and this says why. */
  readonly answerHere: Support;
}

export interface QuestionsState {
  readonly feed: Feed;
  readonly questions: readonly AgentQuestion[];
}

// (d) the room a request takes. Nothing here answers, and no id could.
export interface RequestNote {
  /** The id of the `RequestInfo` it describes. */
  readonly id: string;
  readonly kind: "command" | "edit" | "question" | "other" | "unknown";
  readonly at: number;
}

export interface RequestRoom {
  readonly feed: Feed;
  readonly shown: boolean;
  /** Requests held, 0 to 16. */
  readonly count: number;
  readonly notes: readonly RequestNote[];
  /** Where Peika's own request window is, so a theme leaves room. */
  readonly place: {
    readonly edge: "top";
    readonly align: "center";
    readonly top: number;
    readonly width: number;
    readonly height: number;
  } | null;
}

// (e) who is here
export interface Presence {
  readonly id: string;
  readonly kind: PresenceKind;
  readonly modelId: string | null;
  readonly name: Label;
  readonly place: "this-computer" | "online" | "unknown";
  readonly state: "ready" | "answering" | "working" | "needs-you" | "off" | "unknown";
  /** Answers the user's words now. */
  readonly current: boolean;
  readonly job: Label | null;
  /** A summary: one row per group. */
  readonly mayDo: readonly { readonly group: PermissionGroup; readonly level: PermissionLevel }[];
}

export interface PeopleState {
  readonly feed: Feed;
  readonly people: readonly Presence[];
}

// (f) what happened
export type UndoState =
  | { readonly state: "undoable" }
  | { readonly state: "undone" }
  | { readonly state: "none"; readonly reason: Label };

export interface Happened {
  /** The same as the `HistoryEntry` id of the same event. */
  readonly id: string;
  readonly at: number;
  readonly who: Who;
  readonly text: Label;
  readonly undo: UndoState;
}

/** Newest first. */
export interface HappenedState {
  readonly feed: Feed;
  readonly items: readonly Happened[];
}

// (g) the shelf
export interface ShelfItem {
  readonly id: string;
  /** A name, never a path. */
  readonly name: Label;
  readonly kind: "file" | "picture" | "text" | "unknown";
  readonly from: "dropped" | "captured" | "unknown";
  readonly at: number;
  readonly bytes: number | null;
  /** Goes with the user's next words. */
  readonly heldFor: "next-words" | null;
  readonly send: Support;
  readonly dragOut: Support;
}

export interface ShelfState {
  readonly feed: Feed;
  readonly items: readonly ShelfItem[];
  /** Places left. */
  readonly room: number;
  /** An item just removed that `shelf-undo-remove` can still put back, until `until` (ms); Koro's copy is deleted then. */
  readonly undo?: { readonly name: Label; readonly until: number };
  /** A screenshot just taken, not on the shelf yet: the capture card shows it until a `capture-*` ask is done. */
  readonly taken?: TakenPicture;
}

/** A screenshot as the theme sees it: its size in pixels and a small preview, never its file. */
export interface TakenPicture {
  /** Stable while the same picture waits; a new one has a new id. */
  readonly id: string;
  readonly width: number;
  readonly height: number;
  /** A PNG or JPEG data URL, at most MAX_THUMB characters. */
  readonly thumb: string;
}
