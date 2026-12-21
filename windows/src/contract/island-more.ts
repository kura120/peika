// The rest of what the new island is told, as nine more areas of a snapshot.
// The same rules as island.ts: every free text is a `Label`, every list is
// bounded (bounds.ts), every enum has "unknown" for a value a newer host may
// send (the one exception is `BarPart`), and every area says in `feed`
// whether the real app can fill it. No path, address, key or raw command is
// carried, and no cover art: an address would let a page reach the network.

import type { PrefLists, SettingKey, SettingValue } from "./settings-spec";
import type { FieldGroup, FieldListValue, FieldNote, FieldReview } from "./fields";
export type { FieldListValue };
import type { NEEDS_SOUNDS, NOTE_SOURCES, QUIET_HOURS } from "./bounds";
import type { HotkeyId } from "./hotkeys";
import type { Feed, Label, Support } from "./label";

export type IslandSize = "rest" | "bar" | "home";
export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// (h) music
export interface MusicState {
  readonly feed: Feed;
  /** For example "Spotify". */
  readonly app: Label | null;
  readonly track: { readonly title: Label; readonly artist: Label; readonly album: Label | null } | null;
  readonly playing: boolean;
  /** Seconds at `at` (ms since 1970); a theme runs it on while playing. */
  readonly position: { readonly seconds: number; readonly at: number } | null;
  /** Seconds. */
  readonly duration: number | null;
  /** 0 to 100, null when unknown. */
  readonly volume: number | null;
  readonly playPause: Support;
  readonly next: Support;
  readonly previous: Support;
  /** The track's cover, a PNG or JPEG data URL of at most MAX_THUMB characters; absent when there is none yet. */
  readonly cover?: string;
}

// (i) timers
export interface TimerItem {
  readonly id: string;
  readonly name: Label;
  /** Milliseconds since 1970. */
  readonly endsAt: number;
  /** Seconds, more than 0. */
  readonly total: number;
  readonly state: "running" | "done" | "unknown";
}
export interface TimersState {
  readonly feed: Feed;
  readonly items: readonly TimerItem[];
  readonly start: Support;
}

// (j) plan usage
export interface UsageMeter {
  readonly id: string;
  /** For example "Claude, five hours". */
  readonly label: Label;
  readonly of: { readonly id: string; readonly name: Label } | null;
  readonly window: "five-hours" | "day" | "week" | "other" | "unknown";
  /** An integer, 0 to 100. */
  readonly usedPercent: number;
  /** Milliseconds since 1970. */
  readonly resetsAt: number | null;
}
export interface UsageState {
  readonly feed: Feed;
  readonly meters: readonly UsageMeter[];
}

// (k) today and service cards
export interface TodayCard {
  readonly id: string;
  readonly kind: "calendar" | "mail" | "review" | "build" | "service" | "unknown";
  readonly title: Label;
  /** For example "Calendar, at 14:30". */
  readonly where: Label;
  readonly at: number | null;
  readonly attention: boolean;
  /** For example "Join": the host opens it; the theme never gets an address. */
  readonly action: { readonly label: Label; readonly support: Support } | null;
}
export interface TodayState {
  readonly feed: Feed;
  readonly cards: readonly TodayCard[];
}

// (l) conversations
export interface ConversationRow {
  readonly id: string;
  readonly title: Label;
  readonly with: { readonly id: string | null; readonly name: Label };
  readonly updatedAt: number;
  readonly held: "peika" | "agent-app" | "unknown";
  readonly goOn: Support;
}
export interface ConversationsState {
  readonly feed: Feed;
  readonly items: readonly ConversationRow[];
}

// (m) the ask line: where a question will go, before it is sent
export interface GoesWith {
  readonly kind: "screen-view" | "shelf-item" | "picture" | "unknown";
  readonly name: Label | null;
}
export interface LineState {
  readonly feed: Feed;
  readonly answerer: { readonly id: string; readonly name: Label; readonly place: "this-computer" | "online" | "unknown" } | null;
  /** Besides the user's words; empty means words only. */
  readonly goesWith: readonly GoesWith[];
  /** Answer with a model on this computer instead. */
  readonly keepHere: Support;
}

// (n) voice
export type VoiceName = "ready" | "listening" | "thinking" | "speaking" | "stopped" | "muted" | "error" | "unknown";
export interface VoiceState {
  readonly feed: Feed;
  readonly state: VoiceName;
  /** Listening, thinking or speaking. Always computed from `state`. */
  readonly open: boolean;
  /** The words so far; when long, the end is kept. */
  readonly words: { readonly text: Label; readonly by: "you" | "peika" | "unknown"; readonly final: boolean } | null;
  /** For stopped and error. */
  readonly reason: Label | null;
  /**
   * The pause after speech: what was heard goes at `until` (ms since 1970)
   * unless it is sent sooner (`voice-send`) or cancelled (`voice-stop`).
   * The voice keeps this clock, never a theme. Null when no pause runs.
   */
  readonly sending: { readonly since: number; readonly until: number } | null;
  /** Nothing was heard, and why, in words; null when something was heard or nothing was asked. */
  readonly heard: Label | null;
  readonly interrupt: Support;
  readonly stop: Support;
  readonly mute: Support;
}

// (o) one ask, from what was said or typed to what was done
export type StepState = "waiting" | "working" | "done" | "failed" | "unknown";
export interface TurnStep {
  readonly id: string;
  /** For example "A timer of 20 minutes, named Oven". */
  readonly label: Label;
  readonly state: StepState;
}
/** Where the ask goes: Koro on this computer, or an agent or a model. */
export type GoesTo = { readonly kind: "here" } | { readonly kind: "agent" | "model"; readonly id: string; readonly name: Label };
export interface TurnAnswer {
  /** One line: what was done. */
  readonly line: Label;
  /** The answer itself; when long, the start is kept. */
  readonly text: Label;
  /** The `undo` entry that takes it back, or null when it cannot be undone. */
  readonly undo: string | null;
  /** A timer it started, shown with its ring, or null. */
  readonly timerId: string | null;
}
export interface TurnState {
  readonly feed: Feed;
  /** The turn on show; null when there is none. A new id is a new turn. */
  readonly id: string | null;
  /** What the user said or typed. */
  readonly said: { readonly text: Label; readonly by: "voice" | "typed" | "unknown" } | null;
  /** In the order they happen; a later step never comes before an earlier one. */
  readonly steps: readonly TurnStep[];
  readonly goesTo: GoesTo | null;
  /** Set once the turn is done. */
  readonly answer: TurnAnswer | null;
  /** May the turn be stopped now (`stop-turn`). */
  readonly stop: Support;
}

// (p) quick controls
export interface LookChoice {
  readonly id: string;
  readonly name: Label;
  /** False: listed, not yet usable. */
  readonly ready: boolean;
}
export interface QuickState {
  readonly feed: Feed;
  /** No light and no words on the island; requests still come. */
  readonly quiet: boolean;
  readonly voiceOn: boolean;
  readonly voice: Support;
  readonly mode: "follow" | "light" | "dark" | "unknown";
  /** Koro's own motion setting; `unknown` behaves as `follow`. */
  readonly motion: "follow" | "full" | "reduced" | "unknown";
  /** The id of the look in use. */
  readonly look: string;
  readonly looks: readonly LookChoice[];
}

// (q) the bar's choices
export type BarPart = "who" | "running" | "lights" | "ask" | "music" | "timers" | "usage" | "today" | "happened" | "shelf" | "quick";
export type BarMode = "always" | "when-in-use" | "never" | "unknown";
export interface BarChoice {
  readonly part: BarPart;
  readonly mode: BarMode;
  /** May not be "never". */
  readonly locked: boolean;
}
export interface BarState {
  readonly feed: Feed;
  readonly choices: readonly BarChoice[];
}

// (r) Koro's own preferences that a theme draws by
export interface PrefsState {
  readonly feed: Feed;
  /** Auto-shrink after, in seconds; 0 is never. One of `SHRINK_CHOICES`. */
  readonly shrinkAfter: number;
  /** When the status shows under the resting bar. */
  readonly statusChip: "always" | "busy" | "never" | "unknown";
  /** Milliseconds since 1970 until which Koro is hidden ("Hide Koro for 1 hour"), or null. */
  readonly hiddenUntil: number | null;
  /** Seconds before Done folds away, `FOLD_MIN` to `FOLD_MAX`; `FOLD_DEFAULT` when not fed. */
  readonly foldAfter: number;
  // What a host that cannot keep them yet leaves out (Settings draws a row only for what is here).
  /** Size, in percent, `SIZE_MIN` to `SIZE_MAX`. */
  readonly size?: number;
  /** One switch a source of the cards under the bar; a source left out is on. */
  readonly notify?: Readonly<Partial<Record<NoteSource, boolean>>>;
  readonly quietHours?: QuietHours;
  /** A request still shows as an amber dot, with its sound, in Quiet. */
  readonly evenInQuiet?: boolean;
  readonly sounds?: { readonly ui: boolean; readonly volume: number; readonly needs: NeedsSound };
  /** A combination for each hotkey that has one ("" is none); a hotkey left out has its default. */
  readonly hotkeys?: Readonly<Partial<Record<HotkeyId, string>>>;
  /** The other settings Settings draws (`SETTINGS` in settings-spec.ts); one left out is not kept by this host. */
  readonly settings?: Readonly<Partial<Record<SettingKey, SettingValue>>>;
  /** What this computer offers for the lists: the agents found, the screens, the microphones, the voices. */
  readonly lists?: PrefLists;
  /** The host's own rows (fields.ts), in cards under the sections of Settings. */
  readonly groups?: readonly FieldGroup[];
  /** A change to a file outside Koro, waiting for the user's click. */
  readonly review?: FieldReview;
  /** What the last change of a row said. */
  readonly fieldNote?: FieldNote;
}
export type NoteSource = (typeof NOTE_SOURCES)[number];
export type QuietHours = (typeof QUIET_HOURS)[number];
export type NeedsSound = (typeof NEEDS_SOUNDS)[number];

// `find`
export interface Found {
  readonly id: string;
  readonly kind: "app" | "file" | "command" | "agent" | "model" | "conversation" | "unknown";
  readonly name: Label;
  /** A place's name such as "Documents", never a path. */
  readonly place: Label | null;
  /** Running it is asked in Koro's own window. */
  readonly needsClick: boolean;
}
export type FindResult =
  | { readonly ok: true; readonly items: readonly Found[] }
  | { readonly ok: false; readonly reason: Label };
