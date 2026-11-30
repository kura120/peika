// Checks for data from outside (the real app, later) and for what a theme
// written in plain JavaScript sends. Pure functions: they never throw, do no
// I/O, copy known keys only, and walk no list further than its bound plus a
// small margin. A value that cannot be read becomes the safest thing that
// says so: an unavailable area, a refused Support, "unknown".

import type { Ask } from "./asks";
import {
  MAX_CHOICE_LABEL,
  MAX_CHOICE_NOTE,
  MAX_CHOICES,
  MAX_HAPPENED,
  MAX_ID,
  MAX_JOBS,
  MAX_LINE,
  MAX_NAME,
  MAX_PEOPLE,
  MAX_QUESTION_TEXT,
  MAX_QUESTIONS,
  MAX_REASON,
  MAX_REQUEST_NOTES,
  MAX_SENT_WORDS,
  MAX_SHELF,
  MAX_USES,
} from "./bounds";
import type {
  AgentQuestion,
  Choice,
  Happened,
  HappenedState,
  Job,
  JobsState,
  Light,
  LightId,
  LightsState,
  LightUse,
  PeopleState,
  Presence,
  QuestionsState,
  RequestNote,
  RequestRoom,
  ShelfItem,
  ShelfState,
  UndoState,
  Who,
} from "./island";
import type { Feed, Label, Support } from "./label";
import { ours, outside, unavailable } from "./label";
import type { PermissionGroup, Snapshot } from "./types";

export type IslandAreas = Pick<Snapshot, "lights" | "jobs" | "questions" | "requestRoom" | "people" | "happened" | "shelf">;

/** A list is walked this far past its bound, so a bad item cannot make the walk long. */
const MARGIN = 8;
const NOTHING_YET = "Peika has nothing to say about this yet.";
const NO_WHY = "Peika does not say why.";
const MAX_LEVEL = 4000;

// ---- safe reading -----------------------------------------------------------

type Rec = { readonly [key: string]: unknown };

/** An object that is not a list, or null. */
const rec = (value: unknown): Rec | null => {
  try {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    return value as Rec;
  } catch {
    return null;
  }
};

/** One property, or undefined when reading it throws. */
const get = (from: Rec | null, key: string): unknown => {
  if (from === null) return undefined;
  try {
    return from[key];
  } catch {
    return undefined;
  }
};

/** At most `bound` read items of a list, walking at most `bound` plus a margin of entries. */
const items = <T>(value: unknown, bound: number, read: (item: unknown) => T | null): T[] => {
  const out: T[] = [];
  try {
    if (!Array.isArray(value)) return out;
    const length = value.length;
    const walk = Math.min(typeof length === "number" && length > 0 ? length : 0, bound + MARGIN);
    for (let at = 0; at < walk && out.length < bound; at += 1) {
      let item: T | null = null;
      try {
        item = read(value[at]);
      } catch {
        item = null;
      }
      if (item !== null) out.push(item);
    }
  } catch {
    return out;
  }
  return out;
};

const CONTROL = /[\u0000-\u001F\u007F-\u009F]/g;
const BIDI = /[\u202A-\u202E\u2066-\u2069]/g;
const ID = /^[A-Za-z0-9._:-]+$/;

const isHigh = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;

/** Cuts to `max` units, ending with "…" and never inside a surrogate pair. */
export const clip = (text: string, max: number): string => {
  if (text.length <= max) return text;
  let end = max - 1;
  if (end > 0 && isHigh(text.charCodeAt(end - 1))) end -= 1;
  return `${text.slice(0, Math.max(0, end))}…`;
};

/** Control characters become a space, bidirectional overrides go, then the text is cut. */
const clean = (text: string, max: number): string => {
  let cut = text.slice(0, max + 64);
  if (cut.length > 0 && isHigh(cut.charCodeAt(cut.length - 1))) cut = cut.slice(0, -1);
  const read = cut.replace(CONTROL, " ").replace(BIDI, "");
  // What was left out is said, even when what was taken away made room for it.
  if (cut.length < text.length) return clip(read + "…", max);
  return clip(read, max);
};

export const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 1 && value.length <= MAX_ID && ID.test(value);

/** `value` when it is one of `allowed`, else "unknown". */
export const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | "unknown" => {
  for (const one of allowed) if (value === one) return one;
  return "unknown";
};

/** `value` when it is one of `allowed`, else null. */
const only = <T extends string>(value: unknown, allowed: readonly T[]): T | null => {
  for (const one of allowed) if (value === one) return one;
  return null;
};

const finite = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const flag = (value: unknown): boolean => value === true;

/** What follows the last slash or backslash: a path never reaches a theme. */
const nameOf = (text: string): string => text.slice(Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\")) + 1);

const readLabel = (value: unknown, max: number, asName = false): Label | null => {
  if (typeof value === "string") return outside(asName ? clean(nameOf(value), max) : clean(value, max));
  const box = rec(value);
  const text = get(box, "text");
  if (typeof text !== "string") return null;
  const source = get(box, "source") === "peika" ? "peika" : "outside";
  return { text: asName ? clean(nameOf(text), max) : clean(text, max), source };
};

const labelOr = (value: unknown, max: number, fallback: string, asName = false): Label => readLabel(value, max, asName) ?? outside(fallback);

const readFeed = (value: unknown): Feed => {
  const box = rec(value);
  if (get(box, "state") === "live") return { state: "live" };
  return { state: "unavailable", words: readLabel(get(box, "words"), MAX_LINE) ?? ours(NO_WHY) };
};

const readSupport = (value: unknown): Support => {
  const box = rec(value);
  if (get(box, "ok") === true) return { ok: true };
  return { ok: false, reason: readLabel(get(box, "reason"), MAX_REASON) ?? ours(NO_WHY) };
};

const readWho = (value: unknown): Who => {
  const box = rec(value);
  const id = get(box, "id");
  return {
    kind: oneOf(get(box, "kind"), ["you", "model", "agent", "driver", "peika"]),
    id: isId(id) ? id : null,
    name: labelOr(get(box, "name"), MAX_NAME, "", true),
  };
};

const ownerOf = (value: unknown): { readonly id: string; readonly name: Label } | null => {
  const box = rec(value);
  const id = get(box, "id");
  return isId(id) ? { id, name: labelOr(get(box, "name"), MAX_NAME, "", true) } : null;
};

const maybeId = (value: unknown): string | null => (isId(value) ? value : null);

// ---- the areas ---------------------------------------------------------------

const LIGHT_IDS = ["see", "hear", "act"] as const;

const readUse = (value: unknown): LightUse | null => {
  const box = rec(value);
  const id = get(box, "id");
  if (box === null || !isId(id)) return null;
  const job = rec(get(box, "job"));
  const jobId = get(job, "id");
  return {
    id,
    who: readWho(get(box, "who")),
    what: labelOr(get(box, "what"), MAX_LINE, "", true),
    job: isId(jobId) ? { id: jobId, title: labelOr(get(job, "title"), MAX_NAME, "", true) } : null,
    since: finite(get(box, "since"), 0),
    stop: readSupport(get(box, "stop")),
  };
};

const emptyLight = (id: LightId, feed: Feed, turnOff: Support): Light => ({ id, feed, state: "unknown", uses: [], turnOff });

const readLight = (id: LightId, value: unknown, areaFeed: Feed): Light => {
  const box = rec(value);
  if (box === null) return emptyLight(id, areaFeed.state === "live" ? unavailable(NOTHING_YET) : areaFeed, readSupport(undefined));
  const feed = areaFeed.state === "live" ? readFeed(get(box, "feed")) : areaFeed;
  if (feed.state !== "live") return emptyLight(id, feed, readSupport(get(box, "turnOff")));
  const state = oneOf(get(box, "state"), ["idle", "in-use", "off-by-you"]);
  return {
    id,
    feed,
    state,
    uses: state === "in-use" ? items(get(box, "uses"), MAX_USES, readUse) : [],
    turnOff: readSupport(get(box, "turnOff")),
  };
};

export const readLights = (value: unknown): LightsState => {
  const box = rec(value);
  const feed = box === null ? unavailable(NOTHING_YET) : readFeed(get(box, "feed"));
  const given = box === null ? [] : items(get(box, "lights"), LIGHT_IDS.length, (one) => one);
  const lights = LIGHT_IDS.map((id) => {
    const found = given.find((one) => get(rec(one), "id") === id);
    return readLight(id, found, feed);
  });
  return { feed, lights };
};

const readProgress = (value: unknown): { readonly done: number; readonly of: number } | null => {
  const box = rec(value);
  const done = get(box, "done");
  const of = get(box, "of");
  if (typeof done !== "number" || typeof of !== "number" || !Number.isFinite(done) || !Number.isFinite(of)) return null;
  if (of < 1 || done < 0 || done > of) return null;
  return { done, of };
};

const readJob = (value: unknown): Job | null => {
  const box = rec(value);
  const id = get(box, "id");
  if (box === null || !isId(id)) return null;
  return {
    id,
    kind: oneOf(get(box, "kind"), ["agent", "doing", "watch", "timer", "voice"]),
    owner: ownerOf(get(box, "owner")),
    startedBy: readWho(get(box, "startedBy")),
    startedAt: finite(get(box, "startedAt"), 0),
    sessionId: maybeId(get(box, "sessionId")),
    title: labelOr(get(box, "title"), MAX_NAME, "", true),
    doing: labelOr(get(box, "doing"), MAX_LINE, ""),
    progress: readProgress(get(box, "progress")),
    state: oneOf(get(box, "state"), ["running", "paused", "stopping"]),
    needsYou: flag(get(box, "needsYou")),
    stop: readSupport(get(box, "stop")),
    pause: readSupport(get(box, "pause")),
  };
};

export const readJobs = (value: unknown): JobsState => {
  const box = rec(value);
  const feed = box === null ? unavailable(NOTHING_YET) : readFeed(get(box, "feed"));
  return {
    feed,
    jobs: feed.state === "live" ? items(get(box, "jobs"), MAX_JOBS, readJob) : [],
    stopEverything: readSupport(get(box, "stopEverything")),
  };
};

const readChoice = (value: unknown): Choice | null => {
  const box = rec(value);
  const id = get(box, "id");
  const label = readLabel(get(box, "label"), MAX_CHOICE_LABEL);
  if (box === null || !isId(id) || label === null) return null;
  return { id, label, note: readLabel(get(box, "note"), MAX_CHOICE_NOTE) };
};

const readQuestion = (value: unknown): AgentQuestion | null => {
  const box = rec(value);
  const id = get(box, "id");
  const text = readLabel(get(box, "text"), MAX_QUESTION_TEXT);
  if (box === null || !isId(id) || text === null) return null;
  return {
    id,
    from: readWho(get(box, "from")),
    sessionId: maybeId(get(box, "sessionId")),
    jobId: maybeId(get(box, "jobId")),
    text,
    choices: items(get(box, "choices"), MAX_CHOICES, readChoice),
    multi: flag(get(box, "multi")),
    freeText: flag(get(box, "freeText")),
    at: finite(get(box, "at"), 0),
    answerHere: readSupport(get(box, "answerHere")),
  };
};

export const readQuestions = (value: unknown): QuestionsState => {
  const box = rec(value);
  const feed = box === null ? unavailable(NOTHING_YET) : readFeed(get(box, "feed"));
  return { feed, questions: feed.state === "live" ? items(get(box, "questions"), MAX_QUESTIONS, readQuestion) : [] };
};

const NOTE_KINDS = ["command", "edit", "question", "other"] as const;

const readNote = (value: unknown): RequestNote | null => {
  const box = rec(value);
  const id = get(box, "id");
  if (box === null || !isId(id)) return null;
  return { id, kind: oneOf(get(box, "kind"), NOTE_KINDS), at: finite(get(box, "at"), 0) };
};

const readPlace = (value: unknown): RequestRoom["place"] => {
  const box = rec(value);
  if (box === null) return null;
  const top = get(box, "top");
  const width = get(box, "width");
  const height = get(box, "height");
  for (const number of [top, width, height]) {
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > MAX_LEVEL) return null;
  }
  if (get(box, "edge") !== "top" || get(box, "align") !== "center") return null;
  return { edge: "top", align: "center", top: top as number, width: width as number, height: height as number };
};

export const readRequestRoom = (value: unknown): RequestRoom => {
  const box = rec(value);
  const feed = box === null ? unavailable(NOTHING_YET) : readFeed(get(box, "feed"));
  if (feed.state !== "live") return { feed, shown: false, count: 0, notes: [], place: null };
  const count = Math.floor(finite(get(box, "count"), 0));
  return {
    feed,
    shown: flag(get(box, "shown")),
    count: Math.min(MAX_REQUEST_NOTES, Math.max(0, count)),
    notes: items(get(box, "notes"), MAX_REQUEST_NOTES, readNote),
    place: readPlace(get(box, "place")),
  };
};

const GROUPS = ["see-screen", "type-and-click", "read-memory", "your-folders"] as const;
const LEVELS = ["allow", "ask", "never"] as const;

const readMayDo = (value: unknown): Presence["mayDo"] => {
  const seen = new Set<PermissionGroup>();
  return items(value, GROUPS.length, (one) => {
    const box = rec(one);
    const group = only(get(box, "group"), GROUPS);
    const level = only(get(box, "level"), LEVELS);
    if (group === null || level === null || seen.has(group)) return null;
    seen.add(group);
    return { group, level };
  });
};

const readPresence = (value: unknown): Presence | null => {
  const box = rec(value);
  const id = get(box, "id");
  if (box === null || !isId(id)) return null;
  return {
    id,
    kind: oneOf(get(box, "kind"), ["model", "agent"]),
    modelId: maybeId(get(box, "modelId")),
    name: labelOr(get(box, "name"), MAX_NAME, "", true),
    place: oneOf(get(box, "place"), ["this-computer", "online"]),
    state: oneOf(get(box, "state"), ["ready", "answering", "working", "needs-you", "off"]),
    current: flag(get(box, "current")),
    job: readLabel(get(box, "job"), MAX_LINE),
    mayDo: readMayDo(get(box, "mayDo")),
  };
};

export const readPeople = (value: unknown): PeopleState => {
  const box = rec(value);
  const feed = box === null ? unavailable(NOTHING_YET) : readFeed(get(box, "feed"));
  return { feed, people: feed.state === "live" ? items(get(box, "people"), MAX_PEOPLE, readPresence) : [] };
};

const readUndo = (value: unknown): UndoState => {
  const box = rec(value);
  const state = get(box, "state");
  if (state === "undoable") return { state: "undoable" };
  if (state === "undone") return { state: "undone" };
  return { state: "none", reason: readLabel(get(box, "reason"), MAX_REASON) ?? ours(NO_WHY) };
};

const readHappened = (value: unknown): Happened | null => {
  const box = rec(value);
  const id = get(box, "id");
  const text = readLabel(get(box, "text"), MAX_LINE);
  if (box === null || !isId(id) || text === null) return null;
  return { id, at: finite(get(box, "at"), 0), who: readWho(get(box, "who")), text, undo: readUndo(get(box, "undo")) };
};

export const readHappenedState = (value: unknown): HappenedState => {
  const box = rec(value);
  const feed = box === null ? unavailable(NOTHING_YET) : readFeed(get(box, "feed"));
  return { feed, items: feed.state === "live" ? items(get(box, "items"), MAX_HAPPENED, readHappened) : [] };
};

const readShelfItem = (value: unknown): ShelfItem | null => {
  const box = rec(value);
  const id = get(box, "id");
  const name = readLabel(get(box, "name"), MAX_NAME, true);
  if (box === null || !isId(id) || name === null) return null;
  const bytes = get(box, "bytes");
  return {
    id,
    name,
    kind: oneOf(get(box, "kind"), ["file", "picture", "text"]),
    from: oneOf(get(box, "from"), ["dropped", "captured"]),
    at: finite(get(box, "at"), 0),
    bytes: typeof bytes === "number" && Number.isFinite(bytes) && bytes >= 0 ? bytes : null,
    heldFor: get(box, "heldFor") === "next-words" ? "next-words" : null,
    send: readSupport(get(box, "send")),
    dragOut: readSupport(get(box, "dragOut")),
  };
};

export const readShelf = (value: unknown): ShelfState => {
  const box = rec(value);
  const feed = box === null ? unavailable(NOTHING_YET) : readFeed(get(box, "feed"));
  if (feed.state !== "live") return { feed, items: [], room: 0 };
  const room = Math.floor(finite(get(box, "room"), 0));
  return { feed, items: items(get(box, "items"), MAX_SHELF, readShelfItem), room: Math.min(MAX_SHELF, Math.max(0, room)) };
};

/** The seven new areas of a snapshot, read from anything. Never throws. */
export const readIsland = (value: unknown): IslandAreas => {
  const box = rec(value);
  return {
    lights: readLights(get(box, "lights")),
    jobs: readJobs(get(box, "jobs")),
    questions: readQuestions(get(box, "questions")),
    requestRoom: readRequestRoom(get(box, "requestRoom")),
    people: readPeople(get(box, "people")),
    happened: readHappenedState(get(box, "happened")),
    shelf: readShelf(get(box, "shelf")),
  };
};

// ---- asks --------------------------------------------------------------------

const idOf = (box: Rec, key: string): string | null => {
  const value = get(box, key);
  return isId(value) ? value : null;
};

const readTarget = (value: unknown): Extract<Ask, { type: "shelf-send" }>["to"] | null => {
  const box = rec(value);
  const kind = get(box, "kind");
  if (box === null) return null;
  if (kind === "next-words") return { kind: "next-words" };
  const id = idOf(box, "id");
  if (id !== null && (kind === "model" || kind === "session")) return { kind, id };
  return null;
};

/** An ask, copied by known keys, or null for anything that is not one. Never throws. */
export const readAsk = (value: unknown): Ask | null => {
  try {
    const box = rec(value);
    if (box === null) return null;
    const type = get(box, "type");
    switch (type) {
      case "show":
      case "hide":
      case "open-settings":
      case "clear-marks":
      case "stop-everything":
      case "shelf-take-drop":
        return { type };
      case "resize": {
        const width = get(box, "width");
        const height = get(box, "height");
        const fine = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 10000;
        return fine(width) && fine(height) ? { type, width, height } : null;
      }
      case "send-words": {
        const text = get(box, "text");
        const to = rec(get(box, "to"));
        if (typeof text !== "string" || text.length > MAX_SENT_WORDS || to === null) return null;
        const kind = get(to, "kind");
        if (kind === "peika") return { type, text, to: { kind: "peika" } };
        const id = idOf(to, "id");
        return kind === "session" && id !== null ? { type, text, to: { kind: "session", id } } : null;
      }
      case "open-session":
      case "stop-job":
      case "shelf-remove":
      case "shelf-drag-out": {
        const id = idOf(box, "id");
        return id === null ? null : { type, id };
      }
      case "set-permission": {
        const modelId = idOf(box, "modelId");
        const group = only(get(box, "group"), GROUPS);
        const level = only(get(box, "level"), LEVELS);
        return modelId !== null && group !== null && level !== null ? { type, modelId, group, level } : null;
      }
      case "set-driver": {
        const id = idOf(box, "id");
        const on = get(box, "on");
        return id !== null && typeof on === "boolean" ? { type, id, on } : null;
      }
      case "undo":
      case "forget": {
        const entryId = idOf(box, "entryId");
        return entryId === null ? null : { type, entryId };
      }
      case "stop-use": {
        const light = only(get(box, "light"), LIGHT_IDS);
        const useId = idOf(box, "useId");
        return light !== null && useId !== null ? { type, light, useId } : null;
      }
      case "set-light": {
        const light = only(get(box, "light"), LIGHT_IDS);
        const on = get(box, "on");
        return light !== null && typeof on === "boolean" ? { type, light, on } : null;
      }
      case "pause-job": {
        const id = idOf(box, "id");
        const paused = get(box, "paused");
        return id !== null && typeof paused === "boolean" ? { type, id, paused } : null;
      }
      case "answer-question": {
        const id = idOf(box, "id");
        const given = get(box, "choiceIds");
        if (id === null || !Array.isArray(given) || given.length > MAX_CHOICES) return null;
        const choiceIds: string[] = [];
        for (const one of items(given, MAX_CHOICES, (item) => (isId(item) ? item : null))) choiceIds.push(one);
        if (choiceIds.length !== given.length) return null;
        const text = get(box, "text");
        if (text === undefined) return { type, id, choiceIds };
        return typeof text === "string" && text.length <= MAX_SENT_WORDS ? { type, id, choiceIds, text } : null;
      }
      case "shelf-send": {
        const id = idOf(box, "id");
        const to = readTarget(get(box, "to"));
        return id !== null && to !== null ? { type, id, to } : null;
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
};
