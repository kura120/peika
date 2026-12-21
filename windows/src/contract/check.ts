// Checks for data from outside (the real app, later) and for what a theme
// written in plain JavaScript sends. Pure functions: they never throw, do no
// I/O, copy known keys only, and walk no list further than its bound plus a
// small margin. A value that cannot be read becomes the safest thing that
// says so: an unavailable area, a refused Support, "unknown".

import type { Ask } from "./asks";
import { HOTKEY_IDS, isCombo } from "./hotkeys";
import { MAX_SECRET, isFieldId, readFieldNote, readFieldValue, readGroups, readReview } from "./fields";
import { AGENT_KEYS, SETTING_KEYS, isSettingKey, settingValue, type PrefLists, type SettingKey, type SettingValue } from "./settings-spec";
import {
  MAX_AREAS,
  MAX_BAR,
  MAX_CARDS,
  MAX_CHOICE_LABEL,
  MAX_CHOICE_NOTE,
  MAX_CHOICES,
  MAX_CONVERSATIONS,
  MAX_COORD,
  MAX_FOUND,
  MAX_GOES_WITH,
  MAX_HAPPENED,
  MAX_HIDE_MINUTES,
  MAX_ID,
  MAX_JOBS,
  MAX_LINE,
  MAX_LOOKS,
  MAX_METERS,
  MAX_NAME,
  MAX_PEOPLE,
  MAX_QUESTION_TEXT,
  MAX_QUESTIONS,
  MAX_REASON,
  MAX_REQUEST_NOTES,
  MAX_SENT_WORDS,
  MAX_SHELF,
  MAX_THUMB,
  MAX_TIMER_MINUTES,
  MAX_TIMERS,
  MAX_USES,
  MAX_WORDS,
  SHRINK_CHOICES,
  NEEDS_SOUNDS,
  NOTE_SOURCES,
  QUIET_HOURS,
  SIZE_MAX,
  SIZE_MIN,
  SIZE_STEP,
  VOLUME_MAX,
  FOLD_DEFAULT,
  FOLD_MAX,
  FOLD_MIN,
  LEVEL_BANDS,
  MAX_ANSWER,
  MAX_SAID,
  MAX_STEPS,
  MAX_CHATS,
  MAX_DETAILS,
  MAX_DIFF_LINES,
  MAX_DIFF_TEXT,
  MAX_EDITS,
  MAX_FOLDERS,
  MAX_MODELS,
  MAX_PARTS,
  MAX_PART_TEXT,
  MAX_PATH,
  MAX_PROVIDERS,
  MAX_PULLS,
  MAX_TOOL_LABEL,
  MAX_TOOL_OUTPUT,
  MAX_TOUCHED,
} from "./bounds";
import type {
  ChatClaude,
  ChatFolder,
  ChatModel,
  ChatPull,
  ChatProvider,
  ChatRow,
  ChatsState,
  ConversationPart,
  DetailsState,
  DiffRow,
  SessionDetail,
  TouchedFile,
} from "./island-chats";
import type {
  BarChoice,
  BarPart,
  BarState,
  ConversationRow,
  ConversationsState,
  FindResult,
  Found,
  GoesWith,
  IslandSize,
  LineState,
  LookChoice,
  MusicState,
  Point,
  PrefsState,
  QuickState,
  Rect,
  TimerItem,
  TimersState,
  TodayCard,
  TodayState,
  GoesTo,
  TurnAnswer,
  TurnState,
  TurnStep,
  UsageMeter,
  UsageState,
  VoiceState,
} from "./island-more";
import type { CursorSample, LevelSample } from "./stream";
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
  TakenPicture,
  UndoState,
  Who,
} from "./island";
import type { Feed, Label, Support } from "./label";
import { ours, outside, unavailable } from "./label";
import type { PermissionGroup, Snapshot } from "./types";

export type IslandAreas = Pick<
  Snapshot,
  | "lights"
  | "jobs"
  | "questions"
  | "requestRoom"
  | "people"
  | "happened"
  | "shelf"
  | "music"
  | "timers"
  | "usage"
  | "today"
  | "conversations"
  | "line"
  | "voice"
  | "turn"
  | "quick"
  | "bar"
  | "prefs"
  | "details"
  | "chats"
>;

/** A list is walked this far past its bound, so a bad item cannot make the walk long. */
const MARGIN = 8;
const NOTHING_YET = "Koro has nothing to say about this yet.";
const NO_WHY = "Koro does not say why.";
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

const sidePx = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 100_000 ? value : null);

/** A screenshot's preview: only a PNG or JPEG data URL, and not too long. */
const readTaken = (value: unknown): TakenPicture | null => {
  const box = rec(value);
  const id = get(box, "id");
  const width = sidePx(get(box, "width"));
  const height = sidePx(get(box, "height"));
  const thumb = get(box, "thumb");
  if (box === null || !isId(id) || width === null || height === null || typeof thumb !== "string" || thumb.length > MAX_THUMB) return null;
  if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(thumb)) return null;
  return { id, width, height, thumb };
};

export const readShelf = (value: unknown): ShelfState => {
  const box = rec(value);
  const feed = box === null ? unavailable(NOTHING_YET) : readFeed(get(box, "feed"));
  if (feed.state !== "live") return { feed, items: [], room: 0 };
  const room = Math.floor(finite(get(box, "room"), 0));
  const shelf: ShelfState = { feed, items: items(get(box, "items"), MAX_SHELF, readShelfItem), room: Math.min(MAX_SHELF, Math.max(0, room)) };
  const undo = rec(get(box, "undo"));
  const name = readLabel(get(undo, "name"), MAX_NAME, true);
  const until = get(undo, "until");
  const kept = name === null || typeof until !== "number" || !Number.isFinite(until) ? shelf : { ...shelf, undo: { name, until } };
  const taken = readTaken(get(box, "taken"));
  return taken === null ? kept : { ...kept, taken };
};

// ---- the rest of the new island -----------------------------------------------

const clamp100 = (n: number): number => Math.min(100, Math.max(0, Math.round(n)));
const secondsOf = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);
const stampOf = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const isLow = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/** The state of an area and, when it is not fed, that its lists are empty. */
const feedOf = (box: Rec | null): Feed => (box === null ? unavailable(NOTHING_YET) : readFeed(get(box, "feed")));

export const readMusic = (value: unknown): MusicState => {
  const box = rec(value);
  const feed = feedOf(box);
  const base = {
    playPause: readSupport(get(box, "playPause")),
    next: readSupport(get(box, "next")),
    previous: readSupport(get(box, "previous")),
  };
  if (feed.state !== "live") return { feed, app: null, track: null, playing: false, position: null, duration: null, volume: null, ...base };
  const trackBox = rec(get(box, "track"));
  const title = readLabel(get(trackBox, "title"), MAX_NAME);
  const positionBox = rec(get(box, "position"));
  const seconds = secondsOf(get(positionBox, "seconds"));
  const at = stampOf(get(positionBox, "at"));
  const volume = get(box, "volume");
  const cover = get(box, "cover");
  const pictured = typeof cover === "string" && title !== null && cover.length <= MAX_THUMB && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(cover);
  return {
    ...(pictured ? { cover } : {}),
    feed,
    app: readLabel(get(box, "app"), MAX_NAME, true),
    track: title === null ? null : { title, artist: labelOr(get(trackBox, "artist"), MAX_NAME, ""), album: readLabel(get(trackBox, "album"), MAX_NAME) },
    playing: flag(get(box, "playing")),
    position: seconds !== null && at !== null ? { seconds, at } : null,
    duration: secondsOf(get(box, "duration")),
    volume: typeof volume === "number" && Number.isFinite(volume) ? clamp100(volume) : null,
    ...base,
  };
};

const readTimer = (value: unknown): TimerItem | null => {
  const box = rec(value);
  const id = get(box, "id");
  const endsAt = stampOf(get(box, "endsAt"));
  const total = secondsOf(get(box, "total"));
  if (box === null || !isId(id) || endsAt === null || total === null || total <= 0) return null;
  return { id, name: labelOr(get(box, "name"), MAX_NAME, "", true), endsAt, total, state: oneOf(get(box, "state"), ["running", "done"]) };
};

export const readTimers = (value: unknown): TimersState => {
  const box = rec(value);
  const feed = feedOf(box);
  return { feed, items: feed.state === "live" ? items(get(box, "items"), MAX_TIMERS, readTimer) : [], start: readSupport(get(box, "start")) };
};

const readMeter = (value: unknown): UsageMeter | null => {
  const box = rec(value);
  const id = get(box, "id");
  const label = readLabel(get(box, "label"), MAX_NAME);
  const used = get(box, "usedPercent");
  if (box === null || !isId(id) || label === null || typeof used !== "number" || !Number.isFinite(used)) return null;
  return {
    id,
    label,
    of: ownerOf(get(box, "of")),
    window: oneOf(get(box, "window"), ["five-hours", "day", "week", "other"]),
    usedPercent: clamp100(used),
    resetsAt: stampOf(get(box, "resetsAt")),
  };
};

export const readUsage = (value: unknown): UsageState => {
  const box = rec(value);
  const feed = feedOf(box);
  return { feed, meters: feed.state === "live" ? items(get(box, "meters"), MAX_METERS, readMeter) : [] };
};

const readCard = (value: unknown): TodayCard | null => {
  const box = rec(value);
  const id = get(box, "id");
  const title = readLabel(get(box, "title"), MAX_LINE);
  if (box === null || !isId(id) || title === null) return null;
  const act = rec(get(box, "action"));
  const actLabel = readLabel(get(act, "label"), MAX_NAME);
  return {
    id,
    kind: oneOf(get(box, "kind"), ["calendar", "mail", "review", "build", "service"]),
    title,
    where: labelOr(get(box, "where"), MAX_LINE, ""),
    at: stampOf(get(box, "at")),
    attention: flag(get(box, "attention")),
    action: actLabel === null ? null : { label: actLabel, support: readSupport(get(act, "support")) },
  };
};

export const readToday = (value: unknown): TodayState => {
  const box = rec(value);
  const feed = feedOf(box);
  return { feed, cards: feed.state === "live" ? items(get(box, "cards"), MAX_CARDS, readCard) : [] };
};

const readConversation = (value: unknown): ConversationRow | null => {
  const box = rec(value);
  const id = get(box, "id");
  const title = readLabel(get(box, "title"), MAX_LINE);
  if (box === null || !isId(id) || title === null) return null;
  const withBox = rec(get(box, "with"));
  return {
    id,
    title,
    with: { id: maybeId(get(withBox, "id")), name: labelOr(get(withBox, "name"), MAX_NAME, "", true) },
    updatedAt: finite(get(box, "updatedAt"), 0),
    held: oneOf(get(box, "held"), ["peika", "agent-app"]),
    goOn: readSupport(get(box, "goOn")),
  };
};

export const readConversations = (value: unknown): ConversationsState => {
  const box = rec(value);
  const feed = feedOf(box);
  return { feed, items: feed.state === "live" ? items(get(box, "items"), MAX_CONVERSATIONS, readConversation) : [] };
};

const readGoesWith = (value: unknown): GoesWith | null => {
  const box = rec(value);
  if (box === null) return null;
  return { kind: oneOf(get(box, "kind"), ["screen-view", "shelf-item", "picture"]), name: readLabel(get(box, "name"), MAX_NAME, true) };
};

export const readLine = (value: unknown): LineState => {
  const box = rec(value);
  const feed = feedOf(box);
  const keepHere = readSupport(get(box, "keepHere"));
  if (feed.state !== "live") return { feed, answerer: null, goesWith: [], keepHere };
  const who = rec(get(box, "answerer"));
  const id = get(who, "id");
  return {
    feed,
    answerer: isId(id) ? { id, name: labelOr(get(who, "name"), MAX_NAME, "", true), place: oneOf(get(who, "place"), ["this-computer", "online"]) } : null,
    goesWith: items(get(box, "goesWith"), MAX_GOES_WITH, readGoesWith),
    keepHere,
  };
};

const VOICE_NAMES = ["ready", "listening", "thinking", "speaking", "stopped", "muted", "error"] as const;
const OPEN_VOICE = ["listening", "thinking", "speaking"] as const;

/** Whether a voice state is one where the microphone or the speaker is in use. */
export const isVoiceOpen = (state: VoiceState["state"]): boolean => (OPEN_VOICE as readonly string[]).includes(state);

/** Control characters out, then cut from the start so the end is kept, with "…" first. */
const cleanTail = (text: string, max: number): string => {
  let cut = text.length > max + 64 ? text.slice(-(max + 64)) : text;
  const was = cut.length < text.length;
  if (was && cut.length > 0 && isLow(cut.charCodeAt(0))) cut = cut.slice(1);
  const read = cut.replace(CONTROL, " ").replace(BIDI, "");
  const out = was ? `…${read}` : read;
  if (out.length <= max) return out;
  let start = out.length - (max - 1);
  if (isLow(out.charCodeAt(start))) start += 1;
  return `…${out.slice(start)}`;
};

const readWords = (value: unknown): VoiceState["words"] => {
  const box = rec(value);
  const given = get(box, "text");
  const raw = typeof given === "string" ? given : get(rec(given), "text");
  if (typeof raw !== "string") return null;
  const source = typeof given === "string" || get(rec(given), "source") !== "peika" ? "outside" : "peika";
  return { text: { text: cleanTail(raw, MAX_WORDS), source }, by: oneOf(get(box, "by"), ["you", "peika"]), final: flag(get(box, "final")) };
};

export const readVoice = (value: unknown): VoiceState => {
  const box = rec(value);
  const feed = feedOf(box);
  const supports = { interrupt: readSupport(get(box, "interrupt")), stop: readSupport(get(box, "stop")), mute: readSupport(get(box, "mute")) };
  if (feed.state !== "live") return { feed, state: "unknown", open: false, words: null, reason: null, sending: null, heard: null, ...supports };
  const state = oneOf(get(box, "state"), VOICE_NAMES);
  return {
    feed,
    state,
    open: isVoiceOpen(state),
    words: readWords(get(box, "words")),
    reason: readLabel(get(box, "reason"), MAX_REASON),
    // A pause runs only while the voice listens; one that ends before it starts is none.
    sending: state === "listening" ? readSending(get(box, "sending")) : null,
    heard: readLabel(get(box, "heard"), MAX_REASON),
    ...supports,
  };
};

const readSending = (value: unknown): VoiceState["sending"] => {
  const box = rec(value);
  const since = get(box, "since");
  const until = get(box, "until");
  const time = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
  return time(since) && time(until) && until > since ? { since, until } : null;
};

const STEP_STATES = ["waiting", "working", "done", "failed"] as const;

const readStep = (value: unknown): TurnStep | null => {
  const box = rec(value);
  const id = get(box, "id");
  const label = readLabel(get(box, "label"), MAX_LINE);
  if (box === null || !isId(id) || label === null) return null;
  return { id, label, state: oneOf(get(box, "state"), STEP_STATES) };
};

const readGoesTo = (value: unknown): GoesTo | null => {
  const box = rec(value);
  const kind = get(box, "kind");
  if (kind === "here") return { kind };
  const id = get(box, "id");
  if ((kind === "agent" || kind === "model") && isId(id)) return { kind, id, name: labelOr(get(box, "name"), MAX_NAME, "", true) };
  return null;
};

const readAnswer = (value: unknown): TurnAnswer | null => {
  const box = rec(value);
  const line = readLabel(get(box, "line"), MAX_LINE);
  // Cut keeping the start, its lines kept: an answer is read from its beginning.
  const text = readBody(get(box, "text"), MAX_ANSWER);
  if (box === null || line === null || text === null) return null;
  return { line, text, undo: maybeId(get(box, "undo")), timerId: maybeId(get(box, "timerId")) };
};

export const readTurn = (value: unknown): TurnState => {
  const box = rec(value);
  const feed = feedOf(box);
  const stop = readSupport(get(box, "stop"));
  const none: TurnState = { feed, id: null, said: null, steps: [], goesTo: null, answer: null, stop };
  if (feed.state !== "live") return none;
  const id = maybeId(get(box, "id"));
  // Without an id there is no turn: nothing else is read.
  if (id === null) return none;
  const said = rec(get(box, "said"));
  const saidText = get(said, "text");
  const raw = typeof saidText === "string" ? saidText : get(rec(saidText), "text");
  const seen = new Set<string>();
  const steps = items(get(box, "steps"), MAX_STEPS, (one) => {
    const step = readStep(one);
    if (step === null || seen.has(step.id)) return null;
    seen.add(step.id);
    return step;
  });
  return {
    feed,
    id,
    said:
      typeof raw === "string"
        ? { text: { text: cleanTail(raw, MAX_SAID), source: typeof saidText === "string" || get(rec(saidText), "source") !== "peika" ? "outside" : "peika" }, by: oneOf(get(said, "by"), ["voice", "typed"]) }
        : null,
    steps,
    goesTo: readGoesTo(get(box, "goesTo")),
    answer: readAnswer(get(box, "answer")),
    stop,
  };
};

const readLook = (value: unknown): LookChoice | null => {
  const box = rec(value);
  const id = get(box, "id");
  if (box === null || !isId(id)) return null;
  return { id, name: labelOr(get(box, "name"), MAX_NAME, "", true), ready: flag(get(box, "ready")) };
};

export const readQuick = (value: unknown): QuickState => {
  const box = rec(value);
  const feed = feedOf(box);
  const voice = readSupport(get(box, "voice"));
  if (feed.state !== "live") return { feed, quiet: false, voiceOn: false, voice, mode: "unknown", motion: "unknown", look: "", looks: [] };
  return {
    feed,
    quiet: flag(get(box, "quiet")),
    voiceOn: flag(get(box, "voiceOn")),
    voice,
    mode: oneOf(get(box, "mode"), ["follow", "light", "dark"]),
    motion: oneOf(get(box, "motion"), ["follow", "full", "reduced"]),
    look: maybeId(get(box, "look")) ?? "",
    looks: items(get(box, "looks"), MAX_LOOKS, readLook),
  };
};

const BAR_PARTS = ["who", "running", "lights", "ask", "music", "timers", "usage", "today", "happened", "shelf", "quick"] as const;
const BAR_MODES = ["always", "when-in-use", "never"] as const;

export const readBar = (value: unknown): BarState => {
  const box = rec(value);
  const feed = feedOf(box);
  if (feed.state !== "live") return { feed, choices: [] };
  const seen = new Set<BarPart>();
  // A part this theme does not know cannot be drawn, so the item is dropped; a repeated part keeps its first.
  const choices = items(get(box, "choices"), MAX_BAR, (one): BarChoice | null => {
    const choice = rec(one);
    const part = only(get(choice, "part"), BAR_PARTS);
    if (part === null || seen.has(part)) return null;
    seen.add(part);
    return { part, mode: oneOf(get(choice, "mode"), BAR_MODES), locked: flag(get(choice, "locked")) };
  });
  if (choices.length === 0) return { feed: unavailable("Koro has no choices for the bar yet."), choices };
  return { feed, choices };
};

const STATUS_CHIP = ["always", "busy", "never"] as const;

export const readPrefs = (value: unknown): PrefsState => {
  const box = rec(value);
  const feed = feedOf(box);
  if (feed.state !== "live") return { feed, shrinkAfter: 0, statusChip: "unknown", hiddenUntil: null, foldAfter: FOLD_DEFAULT };
  const shrink = get(box, "shrinkAfter");
  const until = get(box, "hiddenUntil");
  const fold = get(box, "foldAfter");
  return {
    ...readMorePrefs(box),
    feed,
    // A value Koro does not offer is "never": the bar does not shrink on a number it cannot show.
    shrinkAfter: typeof shrink === "number" && SHRINK_CHOICES.includes(shrink) ? shrink : 0,
    statusChip: oneOf(get(box, "statusChip"), STATUS_CHIP),
    hiddenUntil: typeof until === "number" && Number.isFinite(until) && until > 0 ? until : null,
    foldAfter: isFold(fold) ? fold : FOLD_DEFAULT,
  };
};

const isSize = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= SIZE_MIN && value <= SIZE_MAX && value % SIZE_STEP === 0;
const isVolume = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= VOLUME_MAX && value % 5 === 0;

/** What a host may leave out: only what is here, well formed, is kept. */
const readMorePrefs = (box: Rec | null): Partial<Omit<PrefsState, "feed" | "shrinkAfter" | "statusChip" | "hiddenUntil" | "foldAfter">> => {
  const out: { -readonly [K in keyof PrefsState]?: PrefsState[K] } = {};
  const size = get(box, "size");
  if (isSize(size)) out.size = size;
  const notify = rec(get(box, "notify"));
  if (notify !== null) {
    const kept: Partial<Record<(typeof NOTE_SOURCES)[number], boolean>> = {};
    for (const source of NOTE_SOURCES) {
      const one = get(notify, source);
      if (typeof one === "boolean") kept[source] = one;
    }
    out.notify = kept;
  }
  const hours = only(get(box, "quietHours"), QUIET_HOURS);
  if (hours !== null) out.quietHours = hours;
  const even = get(box, "evenInQuiet");
  if (typeof even === "boolean") out.evenInQuiet = even;
  const sounds = rec(get(box, "sounds"));
  const ui = get(sounds, "ui");
  const volume = get(sounds, "volume");
  const needs = only(get(sounds, "needs"), NEEDS_SOUNDS);
  if (typeof ui === "boolean" && isVolume(volume) && needs !== null) out.sounds = { ui, volume, needs };
  const keys = rec(get(box, "hotkeys"));
  if (keys !== null) {
    const kept: Partial<Record<(typeof HOTKEY_IDS)[number], string>> = {};
    for (const id of HOTKEY_IDS) {
      const one = get(keys, id);
      if (isCombo(one)) kept[id] = one;
    }
    out.hotkeys = kept;
  }
  const settings = rec(get(box, "settings"));
  if (settings !== null) {
    const kept: Partial<Record<SettingKey, SettingValue>> = {};
    for (const key of SETTING_KEYS) {
      const one = settingValue(key, get(settings, key));
      if (one !== null) kept[key] = one;
    }
    out.settings = kept;
  }
  const lists = readLists(get(box, "lists"));
  if (lists !== null) out.lists = lists;
  const groups = readGroups(get(box, "groups"));
  if (groups !== null) out.groups = groups;
  const review = readReview(get(box, "review"));
  if (review !== null) out.review = review;
  const note = readFieldNote(get(box, "fieldNote"));
  if (note !== null) out.fieldNote = note;
  return out;
};

const MAX_LIST = 8;
const text = (value: unknown, max = 60): string | null => (typeof value === "string" && value.length > 0 && value.length <= max ? value : null);
const readNamed = (value: unknown): { id: string; name: string }[] => {
  const out: { id: string; name: string }[] = [];
  for (const one of Array.isArray(value) ? value.slice(0, MAX_LIST) : []) {
    const id = text(get(rec(one), "id"), 40);
    const name = text(get(rec(one), "name"));
    if (id !== null && name !== null) out.push({ id, name });
  }
  return out;
};
const readLists = (value: unknown): PrefLists | null => {
  const box = rec(value);
  if (box === null) return null;
  const agents: { key: (typeof AGENT_KEYS)[number]; name: string; file: string; hook: boolean }[] = [];
  const given = get(box, "agents");
  for (const one of Array.isArray(given) ? given.slice(0, MAX_LIST) : []) {
    const key = only(get(rec(one), "key"), AGENT_KEYS);
    const name = text(get(rec(one), "name"));
    const file = text(get(rec(one), "file"), 120);
    const hook = get(rec(one), "hook");
    if (key !== null && name !== null && file !== null && typeof hook === "boolean") agents.push({ key, name, file, hook });
  }
  return { agents, screens: readNamed(get(box, "screens")), mics: readNamed(get(box, "mics")), voices: readNamed(get(box, "voices")) };
};

/** Done's fold, in whole seconds from FOLD_MIN to FOLD_MAX. */
const isFold = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= FOLD_MIN && value <= FOLD_MAX;

const readFound = (value: unknown): Found | null => {
  const box = rec(value);
  const id = get(box, "id");
  const name = readLabel(get(box, "name"), MAX_NAME, true);
  if (box === null || !isId(id) || name === null) return null;
  return {
    id,
    kind: oneOf(get(box, "kind"), ["app", "file", "command", "agent", "model", "conversation"]),
    name,
    place: readLabel(get(box, "place"), MAX_NAME, true),
    needsClick: flag(get(box, "needsClick")),
  };
};

/** The answer of `find`, read from anything. Never throws. */
export const readFind = (value: unknown): FindResult => {
  try {
    const box = rec(value);
    if (get(box, "ok") === true) return { ok: true, items: items(get(box, "items"), MAX_FOUND, readFound) };
    return { ok: false, reason: readLabel(get(box, "reason"), MAX_REASON) ?? ours(NO_WHY) };
  } catch {
    return { ok: false, reason: ours(NO_WHY) };
  }
};

/** Between 0 and 1, with two decimals. */
const unit = (n: number): number => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;

/** One loudness sample, or null. The level is kept between 0 and 1, with two decimals. */
export const readLevel = (value: unknown): LevelSample | null => {
  try {
    const box = rec(value);
    const level = get(box, "level");
    if (typeof level !== "number" || !Number.isFinite(level)) return null;
    const out = { level: unit(level), who: oneOf(get(box, "who"), ["you", "peika"]) };
    // The bands come all of them, each a number, or not at all.
    const given = get(box, "bands");
    if (!Array.isArray(given) || given.length !== LEVEL_BANDS) return out;
    const bands: number[] = [];
    for (let at = 0; at < LEVEL_BANDS; at += 1) {
      const one: unknown = given[at];
      if (typeof one !== "number" || !Number.isFinite(one)) return out;
      bands.push(unit(one));
    }
    return { ...out, bands };
  } catch {
    return null;
  }
};

/** One cursor sample: a point in range, rounded to tenths, or null (gone). Anything else is gone too. Never throws. */
export const readCursor = (value: unknown): CursorSample => {
  try {
    const box = rec(value);
    const x = coord(get(box, "x"), -MAX_COORD);
    const y = coord(get(box, "y"), -MAX_COORD);
    return x !== null && y !== null ? { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 } : null;
  } catch {
    return null;
  }
};

/** The twenty new areas of a snapshot, read from anything. Never throws. */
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
    music: readMusic(get(box, "music")),
    timers: readTimers(get(box, "timers")),
    usage: readUsage(get(box, "usage")),
    today: readToday(get(box, "today")),
    conversations: readConversations(get(box, "conversations")),
    line: readLine(get(box, "line")),
    voice: readVoice(get(box, "voice")),
    turn: readTurn(get(box, "turn")),
    quick: readQuick(get(box, "quick")),
    bar: readBar(get(box, "bar")),
    prefs: readPrefs(get(box, "prefs")),
    details: readDetails(get(box, "details")),
    chats: readChats(get(box, "chats")),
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
      case "shelf-undo-remove":
      case "capture-paste":
      case "capture-copy":
      case "capture-ask":
      case "capture-draw":
      case "capture-close":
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
      case "shelf-open":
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
      case "music-control": {
        const action = only(get(box, "action"), ["play-pause", "next", "previous"] as const);
        return action === null ? null : { type, action };
      }
      case "start-timer": {
        const minutes = get(box, "minutes");
        if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_TIMER_MINUTES) return null;
        const name = get(box, "name");
        if (name === undefined) return { type, minutes };
        return typeof name === "string" && name.length <= MAX_NAME ? { type, minutes, name: clean(name, MAX_NAME) } : null;
      }
      case "leave-chats":
        return { type };
      case "list-models": {
        const providerId = idOf(box, "providerId");
        return providerId === null ? null : { type, providerId };
      }
      case "open-chat":
      case "delete-chat":
      case "open-pull":
      case "stop-chat": {
        const id = idOf(box, "id");
        return id === null ? null : { type, id };
      }
      case "new-chat": {
        const providerId = get(box, "providerId");
        const folderId = get(box, "folderId");
        if ((providerId !== undefined && !isId(providerId)) || (folderId !== undefined && !isId(folderId))) return null;
        return { type, ...(providerId === undefined ? {} : { providerId }), ...(folderId === undefined ? {} : { folderId }) };
      }
      case "send-chat": {
        const id = idOf(box, "id");
        const text = get(box, "text");
        return id !== null && typeof text === "string" && text.length <= MAX_SENT_WORDS ? { type, id, text } : null;
      }
      case "choose-chat-model": {
        const id = idOf(box, "id");
        const providerId = idOf(box, "providerId");
        const modelId = idOf(box, "modelId");
        if (id === null || providerId === null || modelId === null) return null;
        const effort = get(box, "effort");
        const mode = get(box, "mode");
        const e = effort === undefined ? null : only(effort, EFFORTS);
        const m = mode === undefined ? null : only(mode, MODES);
        if ((effort !== undefined && e === null) || (mode !== undefined && m === null)) return null;
        return { type, id, providerId, modelId, ...(e === null ? {} : { effort: e }), ...(m === null ? {} : { mode: m }) };
      }
      case "choose-folder": {
        const id = idOf(box, "id");
        const folderId = get(box, "folderId");
        if (id === null || (folderId !== undefined && !isId(folderId))) return null;
        return folderId === undefined ? { type, id } : { type, id, folderId };
      }
      case "show-request":
      case "stop-timer":
      case "card-action":
      case "go-on":
      case "run-result":
      case "set-look": {
        const id = idOf(box, "id");
        return id === null ? null : { type, id };
      }
      case "choose-answerer": {
        const modelId = idOf(box, "modelId");
        return modelId === null ? null : { type, modelId };
      }
      case "keep-here":
      case "voice-interrupt":
      case "voice-stop":
      case "voice-send":
      case "stop-turn":
        return { type };
      case "voice-mute": {
        const muted = get(box, "muted");
        return typeof muted === "boolean" ? { type, muted } : null;
      }
      case "set-quiet":
      case "set-voice": {
        const on = get(box, "on");
        return typeof on === "boolean" ? { type, on } : null;
      }
      case "set-mode": {
        const mode = only(get(box, "mode"), ["follow", "light", "dark"] as const);
        return mode === null ? null : { type, mode };
      }
      case "set-motion": {
        const motion = only(get(box, "motion"), ["follow", "full", "reduced"] as const);
        return motion === null ? null : { type, motion };
      }
      case "set-bar-choice": {
        const part = only(get(box, "part"), BAR_PARTS);
        const mode = only(get(box, "mode"), BAR_MODES);
        return part !== null && mode !== null ? { type, part, mode } : null;
      }
      case "set-pref": {
        const pref = get(box, "pref");
        const v = get(box, "value");
        if (pref === "shrinkAfter") return typeof v === "number" && SHRINK_CHOICES.includes(v) ? { type, pref, value: v } : null;
        if (pref === "foldAfter") return isFold(v) ? { type, pref, value: v } : null;
        if (pref === "size") return isSize(v) ? { type, pref, value: v } : null;
        if (pref === "volume") return isVolume(v) ? { type, pref, value: v } : null;
        if (pref === "setting") {
          const key = get(box, "key");
          const value = isSettingKey(key) ? settingValue(key, v) : null;
          return isSettingKey(key) && value !== null ? { type, pref, key, value } : null;
        }
        if (pref === "evenInQuiet" || pref === "soundsUi") return typeof v === "boolean" ? { type, pref, value: v } : null;
        if (pref === "quietHours") {
          const hours = only(v, QUIET_HOURS);
          return hours === null ? null : { type, pref, value: hours };
        }
        if (pref === "needsSound") {
          const sound = only(v, NEEDS_SOUNDS);
          return sound === null ? null : { type, pref, value: sound };
        }
        if (pref === "notify") {
          const source = only(get(box, "source"), NOTE_SOURCES);
          return source !== null && typeof v === "boolean" ? { type, pref, source, value: v } : null;
        }
        if (pref === "statusChip") {
          const chip = only(v, STATUS_CHIP);
          return chip === null ? null : { type, pref, value: chip };
        }
        return null;
      }
      case "set-hotkey": {
        const id = only(get(box, "id"), HOTKEY_IDS);
        const combo = get(box, "combo");
        return id !== null && isCombo(combo) ? { type, id, combo } : null;
      }
      case "set-field": {
        const id = get(box, "id");
        const value = readFieldValue(get(box, "value"));
        return isFieldId(id) && value !== null ? { type, id, value } : null;
      }
      case "set-secret": {
        const id = get(box, "id");
        const value = get(box, "value");
        return isFieldId(id) && typeof value === "string" && value.length <= MAX_SECRET ? { type, id, value } : null;
      }
      case "field-action": {
        const id = get(box, "id");
        const confirm = get(box, "confirm");
        const cancel = get(box, "cancel");
        if (!isFieldId(id) || (confirm !== undefined && typeof confirm !== "boolean") || (cancel !== undefined && typeof cancel !== "boolean")) return null;
        return { type, id, ...(confirm === true ? { confirm } : {}), ...(cancel === true ? { cancel } : {}) };
      }
      case "hide-for": {
        const minutes = get(box, "minutes");
        return typeof minutes === "number" && Number.isInteger(minutes) && minutes >= 0 && minutes <= MAX_HIDE_MINUTES ? { type, minutes } : null;
      }
      case "set-press-areas": {
        const size = only(get(box, "size"), SIZES);
        const given = get(box, "areas");
        if (size === null || !Array.isArray(given) || given.length < 1 || given.length > MAX_AREAS) return null;
        const areas = items(given, MAX_AREAS, readRect);
        return areas.length === given.length ? { type, size, areas } : null;
      }
      case "set-dot-places": {
        const places = rec(get(box, "places"));
        const rest = readPoint(get(places, "rest"));
        const bar = readPoint(get(places, "bar"));
        const home = readPoint(get(places, "home"));
        return rest !== null && bar !== null && home !== null ? { type, places: { rest, bar, home } } : null;
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
};

const SIZES: readonly IslandSize[] = ["rest", "bar", "home"];

const coord = (value: unknown, least: number): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= least && value <= MAX_COORD ? value : null;

const readPoint = (value: unknown): Point | null => {
  const box = rec(value);
  const x = coord(get(box, "x"), 0);
  const y = coord(get(box, "y"), 0);
  return x !== null && y !== null ? { x, y } : null;
};

const readRect = (value: unknown): Rect | null => {
  const box = rec(value);
  const x = coord(get(box, "x"), 0);
  const y = coord(get(box, "y"), 0);
  const width = coord(get(box, "width"), 1);
  const height = coord(get(box, "height"), 1);
  return x !== null && y !== null && width !== null && height !== null ? { x, y, width, height } : null;
};

// ---- a session's detail and Chats --------------------------------------------

const EFFORTS = ["default", "low", "medium", "high", "max"] as const;
const MODES = ["ask", "accept-edits", "plan", "auto"] as const;
const TOOLS = ["read", "edit", "run", "search", "web", "stop", "other"] as const;

/** Text that keeps its lines and tabs (an answer, a diff line, what a tool printed): the rest of the control characters go. */
const BODY_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const cleanBody = (text: string, max: number): string => {
  let cut = text.slice(0, max + 64);
  if (cut.length > 0 && isHigh(cut.charCodeAt(cut.length - 1))) cut = cut.slice(0, -1);
  const read = cut.replace(/\r\n?/g, "\n").replace(BODY_CONTROL, " ").replace(BIDI, "");
  if (cut.length < text.length) return clip(read + "…", max);
  return clip(read, max);
};
const readBody = (value: unknown, max: number): Label | null => {
  if (typeof value === "string") return outside(cleanBody(value, max));
  const box = rec(value);
  const text = get(box, "text");
  if (typeof text !== "string") return null;
  return { text: cleanBody(text, max), source: get(box, "source") === "peika" ? "peika" : "outside" };
};

/** A path inside a project: an absolute one (a drive, a root, ~) keeps only its last two parts, so no place on the computer reaches a theme. */
const relPath = (text: string, max: number): string => {
  const flat = text.replace(/\\/g, "/");
  const parts = flat.split("/").filter((one) => one !== "" && one !== "." && one !== "..");
  const absolute = /^([A-Za-z]:|\/|~)/.test(flat);
  return clean(absolute ? parts.slice(-2).join("/") : parts.join("/"), max);
};

const count = (value: unknown): number => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 1_000_000 ? value : 0);

const readDiffRow = (value: unknown): DiffRow | null => {
  const box = rec(value);
  const sign = only(get(box, "sign"), ["+", "-", " "] as const);
  const line = get(box, "line");
  const text = get(box, "text");
  if (box === null || sign === null || typeof text !== "string") return null;
  return { sign, line: typeof line === "number" && Number.isInteger(line) && line >= 0 && line <= 10_000_000 ? line : 0, text: cleanBody(text, MAX_DIFF_TEXT).replace(/\n/g, " ") };
};

const readTouched = (value: unknown): TouchedFile | null => {
  const box = rec(value);
  const raw = get(rec(get(box, "file")), "text") ?? get(box, "file");
  if (box === null || typeof raw !== "string" || raw === "") return null;
  const given = get(box, "diff");
  const diff = items(given, MAX_DIFF_LINES, readDiffRow);
  return {
    file: outside(relPath(raw, MAX_PATH)),
    add: count(get(box, "add")),
    del: count(get(box, "del")),
    isNew: flag(get(box, "isNew")),
    diff,
    cut: flag(get(box, "cut")) || (Array.isArray(given) && given.length > diff.length),
  };
};

const readEdits = (value: unknown, bound = MAX_EDITS): TouchedFile[] => items(value, bound, readTouched);

const readPart = (value: unknown): ConversationPart | null => {
  const box = rec(value);
  const id = get(box, "id");
  const at = finite(get(box, "at"), 0);
  if (box === null || !isId(id)) return null;
  const kind = get(box, "kind");
  if (kind === "user") {
    const text = readBody(get(box, "text"), MAX_PART_TEXT);
    return text === null ? null : { kind, id, text, at };
  }
  if (kind === "agent") {
    return {
      kind,
      id,
      text: readBody(get(box, "text"), MAX_PART_TEXT) ?? outside(""),
      at,
      who: readLabel(get(box, "who"), MAX_NAME, true),
      edits: readEdits(get(box, "edits")),
      streaming: flag(get(box, "streaming")),
    };
  }
  if (kind === "tool") {
    const label = readLabel(get(box, "label"), MAX_TOOL_LABEL);
    if (label === null) return null;
    return {
      kind,
      id,
      tool: oneOf(get(box, "tool"), TOOLS),
      label,
      result: readLabel(get(box, "result"), MAX_TOOL_LABEL),
      ok: get(box, "ok") !== false,
      output: readBody(get(box, "output"), MAX_TOOL_OUTPUT),
      edits: readEdits(get(box, "edits")),
      at,
      live: flag(get(box, "live")),
    };
  }
  return null;
};

/** The newest `MAX_PARTS`, oldest first, each id once. */
const readParts = (value: unknown): ConversationPart[] => {
  const seen = new Set<string>();
  const all: ConversationPart[] = [];
  try {
    if (Array.isArray(value)) {
      // Walk the end of a long list: it is the newest that are kept.
      const from = Math.max(0, value.length - (MAX_PARTS + MARGIN));
      for (let at = from; at < value.length; at += 1) {
        let one: ConversationPart | null = null;
        try {
          one = readPart(value[at]);
        } catch {
          one = null;
        }
        if (one !== null && !seen.has(one.id)) {
          seen.add(one.id);
          all.push(one);
        }
      }
    }
  } catch {
    return all;
  }
  return all.slice(-MAX_PARTS);
};

const readDetail = (value: unknown): SessionDetail | null => {
  const box = rec(value);
  const sessionId = get(box, "sessionId");
  if (box === null || !isId(sessionId)) return null;
  const seen = new Set<string>();
  const steps = items(get(box, "steps"), MAX_STEPS, (one) => {
    const step = readStep(one);
    if (step === null || seen.has(step.id)) return null;
    seen.add(step.id);
    return step;
  });
  const startedAt = get(box, "startedAt");
  return {
    sessionId,
    folder: readLabel(get(box, "folder"), MAX_NAME, true),
    branch: readLabel(get(box, "branch"), MAX_NAME),
    model: readLabel(get(box, "model"), MAX_NAME),
    startedAt: typeof startedAt === "number" && Number.isFinite(startedAt) ? startedAt : 0,
    steps,
    touched: readEdits(get(box, "touched"), MAX_TOUCHED),
    parts: readParts(get(box, "parts")),
    send: readSupport(get(box, "send")),
    review: readSupport(get(box, "review")),
  };
};

export const readDetails = (value: unknown): DetailsState => {
  const box = rec(value);
  const feed = feedOf(box);
  if (feed.state !== "live") return { feed, items: [] };
  const seen = new Set<string>();
  return {
    feed,
    items: items(get(box, "items"), MAX_DETAILS, (one) => {
      const detail = readDetail(one);
      if (detail === null || seen.has(detail.sessionId)) return null;
      seen.add(detail.sessionId);
      return detail;
    }),
  };
};

const readModel = (value: unknown): ChatModel | null => {
  const box = rec(value);
  const id = get(box, "id");
  const name = readLabel(get(box, "name"), MAX_NAME);
  return box === null || !isId(id) || name === null ? null : { id, name, note: readLabel(get(box, "note"), MAX_NAME) };
};

const readProvider = (value: unknown): ChatProvider | null => {
  const box = rec(value);
  const id = get(box, "id");
  const name = readLabel(get(box, "name"), MAX_NAME);
  if (box === null || !isId(id) || name === null) return null;
  const seen = new Set<string>();
  return {
    id,
    name,
    note: readLabel(get(box, "note"), MAX_NAME),
    place: oneOf(get(box, "place"), ["this-computer", "online", "agent"]),
    models: items(get(box, "models"), MAX_MODELS, (one) => {
      const model = readModel(one);
      if (model === null || seen.has(model.id)) return null;
      seen.add(model.id);
      return model;
    }),
  };
};

const readFolder = (value: unknown): ChatFolder | null => {
  const box = rec(value);
  const id = get(box, "id");
  const name = readLabel(get(box, "name"), MAX_NAME, true);
  const where = readLabel(get(box, "where"), MAX_PATH);
  return box === null || !isId(id) || name === null ? null : { id, name, where: where ?? outside(""), usedAt: finite(get(box, "usedAt"), 0) };
};

const readPull = (value: unknown): ChatPull | null => {
  const box = rec(value);
  const id = get(box, "id");
  const folderId = get(box, "folderId");
  const title = readLabel(get(box, "title"), MAX_NAME);
  if (box === null || !isId(id) || !isId(folderId) || title === null) return null;
  const n = get(box, "n");
  return {
    id,
    folderId,
    n: typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null,
    title,
    branch: labelOr(get(box, "branch"), MAX_NAME, ""),
    state: oneOf(get(box, "state"), ["open", "draft", "local"]),
    checks: only(get(box, "checks"), ["pass", "fail", "run"] as const),
  };
};

const readClaude = (value: unknown): ChatClaude | null => {
  const box = rec(value);
  if (box === null) return null;
  return { folderId: maybeId(get(box, "folderId")), effort: oneOf(get(box, "effort"), EFFORTS), mode: oneOf(get(box, "mode"), MODES) };
};

const readChat = (value: unknown): ChatRow | null => {
  const box = rec(value);
  const id = get(box, "id");
  const providerId = get(box, "providerId");
  const title = readLabel(get(box, "title"), MAX_NAME);
  const model = readModel(get(box, "model"));
  if (box === null || !isId(id) || !isId(providerId) || title === null || model === null) return null;
  return {
    id,
    title,
    folderId: maybeId(get(box, "folderId")),
    branch: readLabel(get(box, "branch"), MAX_NAME),
    providerId,
    model,
    owner: oneOf(get(box, "owner"), ["peika", "terminal", "app"]),
    sessionId: maybeId(get(box, "sessionId")),
    updatedAt: finite(get(box, "updatedAt"), 0),
    claude: readClaude(get(box, "claude")),
    parts: readParts(get(box, "parts")),
    busy: flag(get(box, "busy")),
    send: readSupport(get(box, "send")),
    stop: readSupport(get(box, "stop")),
  };
};

export const readChats = (value: unknown): ChatsState => {
  const box = rec(value);
  const feed = feedOf(box);
  const newChat = readSupport(get(box, "newChat"));
  const chooseFolder = readSupport(get(box, "chooseFolder"));
  if (feed.state !== "live") return { feed, items: [], providers: [], folders: [], pulls: [], newChat, chooseFolder };
  const unique = <T extends { readonly id: string }>(read: (one: unknown) => T | null): ((one: unknown) => T | null) => {
    const seen = new Set<string>();
    return (one) => {
      const got = read(one);
      if (got === null || seen.has(got.id)) return null;
      seen.add(got.id);
      return got;
    };
  };
  return {
    feed,
    items: items(get(box, "items"), MAX_CHATS, unique(readChat)),
    providers: items(get(box, "providers"), MAX_PROVIDERS, unique(readProvider)),
    folders: items(get(box, "folders"), MAX_FOLDERS, unique(readFolder)),
    pulls: items(get(box, "pulls"), MAX_PULLS, unique(readPull)),
    newChat,
    chooseFolder,
  };
};
