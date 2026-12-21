// What a theme may ask of Koro. The list is closed on purpose, and every
// name here is a promise: an ability is never renamed within a version.
//
// There is no ask that answers a request, presses Allow, moves or closes the
// request window, reads a secret, or changes who the caller is. Those belong
// to Koro's own window and to the user's own click; do not add one. The asks
// of the second part hold the same: none gives the microphone back, sends
// words off the computer or runs what needs a click by itself; each may be
// `waitingForClick`, and none claims a click.
//
// `answer-question` only ever proposes an answer. A theme cannot prove a
// click, so the agent is told nothing until the user's click in Koro's own
// window. It has no default, no timer and no "answer all" form.

import type { SettingKey, SettingValue } from "./settings-spec";
import type { FieldListValue } from "./fields";
import type { LightId } from "./island";
import type { HotkeyId } from "./hotkeys";
import type { ClaudeEffort, ClaudeMode } from "./island-chats";
import type { BarMode, BarPart, IslandSize, NeedsSound, NoteSource, Point, QuietHours, Rect } from "./island-more";
import type { PermissionGroup, PermissionLevel } from "./types";

/** One of Koro's preferences a theme draws by, and its new value. `shrinkAfter` is one of `SHRINK_CHOICES`. */
export type PrefChange =
  | { readonly pref: "shrinkAfter"; readonly value: number }
  | { readonly pref: "statusChip"; readonly value: "always" | "busy" | "never" }
  // An integer from FOLD_MIN to FOLD_MAX.
  | { readonly pref: "foldAfter"; readonly value: number }
  // Percent, `SIZE_MIN` to `SIZE_MAX` in steps of `SIZE_STEP`.
  | { readonly pref: "size"; readonly value: number }
  | { readonly pref: "notify"; readonly source: NoteSource; readonly value: boolean }
  | { readonly pref: "quietHours"; readonly value: QuietHours }
  | { readonly pref: "evenInQuiet"; readonly value: boolean }
  | { readonly pref: "soundsUi"; readonly value: boolean }
  // Percent, 0 to `VOLUME_MAX` in steps of 5.
  | { readonly pref: "volume"; readonly value: number }
  | { readonly pref: "needsSound"; readonly value: NeedsSound }
  // One of the settings in settings-spec.ts, its value checked against the table (a switch, a listed choice, an id, a number in range).
  | { readonly pref: "setting"; readonly key: SettingKey; readonly value: SettingValue };

export type Ask =
  | { readonly type: "show" }
  | { readonly type: "hide" }
  | { readonly type: "resize"; readonly width: number; readonly height: number }
  // Also how a reply to an agent is sent.
  | { readonly type: "send-words"; readonly text: string; readonly to: { readonly kind: "peika" } | { readonly kind: "session"; readonly id: string } }
  | { readonly type: "open-session"; readonly id: string }
  // Brings Koro's own request window forward on the request or question with this id. It answers nothing, and the user's click in that window is the only answer.
  | { readonly type: "show-request"; readonly id: string }
  | { readonly type: "open-settings" }
  | { readonly type: "set-permission"; readonly modelId: string; readonly group: PermissionGroup; readonly level: PermissionLevel }
  | { readonly type: "set-driver"; readonly id: string; readonly on: boolean }
  | { readonly type: "clear-marks" }
  | { readonly type: "undo"; readonly entryId: string }
  | { readonly type: "forget"; readonly entryId: string }
  | { readonly type: "stop-use"; readonly light: LightId; readonly useId: string }
  | { readonly type: "set-light"; readonly light: LightId; readonly on: boolean }
  | { readonly type: "stop-job"; readonly id: string }
  | { readonly type: "pause-job"; readonly id: string; readonly paused: boolean }
  | { readonly type: "stop-everything" }
  | { readonly type: "answer-question"; readonly id: string; readonly choiceIds: readonly string[]; readonly text?: string }
  // The user dropped something on the theme: take what the system handed Koro.
  | { readonly type: "shelf-take-drop" }
  // Removes Koro's copy, never the original.
  | { readonly type: "shelf-remove"; readonly id: string }
  | {
      readonly type: "shelf-send";
      readonly id: string;
      readonly to: { readonly kind: "next-words" } | { readonly kind: "model"; readonly id: string } | { readonly kind: "session"; readonly id: string };
    }
  | { readonly type: "shelf-drag-out"; readonly id: string }
  // Opens Koro's copy in the user's own app for its kind; a file that could run as a program is only shown in its folder.
  | { readonly type: "shelf-open"; readonly id: string }
  // Puts back the item just removed, while `ShelfState.undo` says it can.
  | { readonly type: "shelf-undo-remove" }
  // The screenshot on the capture card (`ShelfState.taken`): paste it into the window that was in front, copy it,
  // put it on the shelf held for the next words, open it to draw on, or throw it away.
  | { readonly type: "capture-paste" }
  | { readonly type: "capture-copy" }
  | { readonly type: "capture-ask" }
  | { readonly type: "capture-draw" }
  | { readonly type: "capture-close" }
  // Music, timers and cards.
  | { readonly type: "music-control"; readonly action: "play-pause" | "next" | "previous" }
  // `minutes` is an integer, 1 to 1440; `name` at most 80.
  | { readonly type: "start-timer"; readonly minutes: number; readonly name?: string }
  | { readonly type: "stop-timer"; readonly id: string }
  // The host opens it; the theme never gets an address.
  | { readonly type: "card-action"; readonly id: string }
  // The ask line. Moving from a model on this computer to an online one waits for a click.
  | { readonly type: "go-on"; readonly id: string }
  | { readonly type: "choose-answerer"; readonly modelId: string }
  | { readonly type: "keep-here" }
  // `id` is from the last `find`. A result that needs a click says so.
  | { readonly type: "run-result"; readonly id: string }
  // Voice. Unmuting and turning the voice on give the microphone again: a click.
  | { readonly type: "voice-interrupt" }
  | { readonly type: "voice-stop" }
  | { readonly type: "voice-mute"; readonly muted: boolean }
  // Sends what was heard now, in the pause after speech; only the user's Enter or click sends it.
  | { readonly type: "voice-send" }
  // Stops the turn under way (Thinking): nothing more is done or sent.
  | { readonly type: "stop-turn" }
  // Chats. None of them answers a request; `send-chat` goes to the chat's own provider, and only a send the user chose.
  | { readonly type: "open-chat"; readonly id: string }
  // Chats closed: nothing of the open one needs to be read again.
  | { readonly type: "leave-chats" }
  // Asks a provider for its models, when the user picks it; they come in `providers`.
  | { readonly type: "list-models"; readonly providerId: string }
  // Forgets one Koro keeps. An agent's own is the agent's to delete.
  | { readonly type: "delete-chat"; readonly id: string }
  // Opens a pull request of `pulls` in the browser.
  | { readonly type: "open-pull"; readonly id: string }
  | { readonly type: "new-chat"; readonly providerId?: string; readonly folderId?: string }
  | { readonly type: "send-chat"; readonly id: string; readonly text: string }
  // A provider and one of its models; for Claude Code also its effort and what it may do.
  | { readonly type: "choose-chat-model"; readonly id: string; readonly providerId: string; readonly modelId: string; readonly effort?: ClaudeEffort; readonly mode?: ClaudeMode }
  // A recent folder by id, "none" to work in no folder, or without one the host's own folder dialog (the user picks there).
  | { readonly type: "choose-folder"; readonly id: string; readonly folderId?: string }
  | { readonly type: "stop-chat"; readonly id: string }
  // Geometry in the theme's own window, logical pixels. Never the request window.
  | { readonly type: "set-press-areas"; readonly size: IslandSize; readonly areas: readonly Rect[] }
  | { readonly type: "set-dot-places"; readonly places: { readonly rest: Point; readonly bar: Point; readonly home: Point } }
  // Quick controls and the bar.
  | { readonly type: "set-quiet"; readonly on: boolean }
  | { readonly type: "set-voice"; readonly on: boolean }
  | { readonly type: "set-look"; readonly id: string }
  | { readonly type: "set-mode"; readonly mode: "follow" | "light" | "dark" }
  | { readonly type: "set-motion"; readonly motion: "follow" | "full" | "reduced" }
  | { readonly type: "set-bar-choice"; readonly part: BarPart; readonly mode: BarMode }
  // Koro's preferences that a theme draws by (prefs).
  | ({ readonly type: "set-pref" } & PrefChange)
  // A hotkey's combination ("" for none). The host refuses one Windows keeps, a bare key that answers the screen, Ctrl K, and one another hotkey has; the reason is in the result.
  | { readonly type: "set-hotkey"; readonly id: HotkeyId; readonly combo: string }
  // Hides Koro for `minutes` (1 to 1440); 0 shows it again. The host hides and keeps the time in `prefs.hiddenUntil`.
  | { readonly type: "hide-for"; readonly minutes: number }
  // A row of the host's own (prefs.groups): its new value.
  | { readonly type: "set-field"; readonly id: string; readonly value: boolean | number | string | FieldListValue }
  // A key typed into a secret row, kept by the host in the system's credential store; "" removes it.
  | { readonly type: "set-secret"; readonly id: string; readonly value: string }
  // A button of the host's own rows. One that writes a file outside Koro puts a review in prefs first; `confirm` is the user's click on it, `cancel` drops it.
  | { readonly type: "field-action"; readonly id: string; readonly confirm?: boolean; readonly cancel?: boolean };

/**
 * The outcome of an ask. It is always a value: an ask never throws and never
 * hangs. `waitingForClick` is true when the change needs the user's own click
 * in Koro's window (a permission, or a driver turned on).
 */
export type AskResult =
  | { readonly ok: true; readonly waitingForClick?: boolean }
  | { readonly ok: false; readonly reason: string };
