// English strings of the dictation pill. Real strings and their translations
// live in src/i18n and are not touched here.

export const PILL_TEXT = {
  listening: "Listening…",
  handsFree: "Hands-free",
  working: "Writing it down…",
  translating: "Translating…",
  cleaning: "Cleaning up…",
  cancel: "Cancel",
  paste: "Paste",
} as const;

/** What the pill says for a message code. The detail is plain text, never markup. */
export function pillMessage(code: string, detail: string): string {
  switch (code) {
    case "empty":
      return "Nothing was heard.";
    case "noengine":
      return "Dictation needs the speech engine: download it in Settings → Voice.";
    case "busy":
      return "Still writing down the last words.";
    case "elevated":
      return "That window runs as administrator, so Peika cannot type into it. The words are copied: press Ctrl+V.";
    case "away":
      return "Peika could not go back to the window you were in. The words are copied: press Ctrl+V.";
    case "copied":
      return "Windows refused the keystroke. The words are copied: press Ctrl+V.";
    case "asheard":
      switch (detail) {
        case "slow":
          return "The clean-up took too long, so the words are pasted as heard.";
        case "unavailable":
          return "The clean-up has no provider ready (Settings → Dictation), so the words are pasted as heard.";
        default:
          return "The clean-up did not work, so the words are pasted as heard.";
      }
    default:
      return detail ? `Dictation stopped: ${detail}` : "Dictation stopped.";
  }
}
