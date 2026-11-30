// What a theme may ask of Peika. The list is closed on purpose, and every
// name here is a promise: an ability is never renamed within a version.
//
// There is no ask that answers a request, presses Allow, moves or closes the
// request window, reads a secret, or changes who the caller is. Those belong
// to Peika's own window and to the user's own click; do not add one.
//
// `answer-question` only ever proposes an answer. A theme cannot prove a
// click, so the agent is told nothing until the user's click in Peika's own
// window. It has no default, no timer and no "answer all" form.

import type { LightId } from "./island";
import type { PermissionGroup, PermissionLevel } from "./types";

export type Ask =
  | { readonly type: "show" }
  | { readonly type: "hide" }
  | { readonly type: "resize"; readonly width: number; readonly height: number }
  // Also how a reply to an agent is sent.
  | { readonly type: "send-words"; readonly text: string; readonly to: { readonly kind: "peika" } | { readonly kind: "session"; readonly id: string } }
  | { readonly type: "open-session"; readonly id: string }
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
  // The user dropped something on the theme: take what the system handed Peika.
  | { readonly type: "shelf-take-drop" }
  // Removes Peika's copy, never the original.
  | { readonly type: "shelf-remove"; readonly id: string }
  | {
      readonly type: "shelf-send";
      readonly id: string;
      readonly to: { readonly kind: "next-words" } | { readonly kind: "model"; readonly id: string } | { readonly kind: "session"; readonly id: string };
    }
  | { readonly type: "shelf-drag-out"; readonly id: string };

/**
 * The outcome of an ask. It is always a value: an ask never throws and never
 * hangs. `waitingForClick` is true when the change needs the user's own click
 * in Peika's window (a permission, or a driver turned on).
 */
export type AskResult =
  | { readonly ok: true; readonly waitingForClick?: boolean }
  | { readonly ok: false; readonly reason: string };
