// English strings of the dictation pill. They are the keys of words.json; the
// other languages are looked up there (see words.ts).

import { fill } from "./locale";

export const PILL_TEXT = {
  listening: "Listening…",
  handsFree: "Hands-free",
  working: "Writing it down…",
  translating: "Translating…",
  cleaning: "Cleaning up…",
  cancel: "Cancel",
  paste: "Paste",
} as const;

/** What the pill says for a message code, in English. Each string is a key of words.json. */
export const PILL_MESSAGES = {
  empty: "Nothing was heard.",
  noengine: "Dictation needs the speech engine: download it in Settings → Voice.",
  busy: "Still writing down the last words.",
  elevated: "That window runs as administrator, so Peika cannot type into it. The words are copied: press Ctrl+V.",
  away: "Peika could not go back to the window you were in. The words are copied: press Ctrl+V.",
  copied: "Windows refused the keystroke. The words are copied: press Ctrl+V.",
  asheard: {
    slow: "The clean-up took too long, so the words are pasted as heard.",
    unavailable: "The clean-up has no provider ready (Settings → Dictation), so the words are pasted as heard.",
    other: "The clean-up did not work, so the words are pasted as heard.",
  },
  stopped: "Dictation stopped.",
  stoppedWith: "Dictation stopped: {detail}",
} as const;

/** The messages of the pill in one language. */
export interface PillMessages {
  readonly empty: string;
  readonly noengine: string;
  readonly busy: string;
  readonly elevated: string;
  readonly away: string;
  readonly copied: string;
  readonly asheard: { readonly slow: string; readonly unavailable: string; readonly other: string };
  readonly stopped: string;
  readonly stoppedWith: string;
}

/** What the pill says for a message code. The detail is plain text, never markup. */
export function pillMessage(code: string, detail: string, words: { readonly messages: PillMessages } = { messages: PILL_MESSAGES }): string {
  const m = words.messages;
  switch (code) {
    case "empty":
      return m.empty;
    case "noengine":
      return m.noengine;
    case "busy":
      return m.busy;
    case "elevated":
      return m.elevated;
    case "away":
      return m.away;
    case "copied":
      return m.copied;
    case "asheard":
      return detail === "slow" ? m.asheard.slow : detail === "unavailable" ? m.asheard.unavailable : m.asheard.other;
    default:
      return detail ? fill(m.stoppedWith, { detail }) : m.stopped;
  }
}
