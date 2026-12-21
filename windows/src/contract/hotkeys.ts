// Peika's hotkeys, as the contract knows them: the seven that can change, their
// defaults, the one that cannot (Ctrl K) and why a combination is refused. A
// combination is a string such as "Ctrl+Shift+Space", built the same way when
// a key is recorded and when one is pressed, so the two always compare. The
// host registers and stores them; a theme only draws and asks (`set-hotkey`).
// Plain Node, no DOM.

export const HOTKEY_IDS = ["talk", "home", "settings", "chats", "quiet", "shelf", "hide"] as const;
export type HotkeyId = (typeof HOTKEY_IDS)[number];

/** What each one is before the user changes it ("" is none). */
export const HOTKEY_DEFAULTS: Readonly<Record<HotkeyId, string>> = {
  talk: "V",
  home: "Ctrl+Shift+Space",
  settings: "Ctrl+,",
  chats: "",
  quiet: "Ctrl+Shift+Q",
  shelf: "",
  hide: "",
};

/** The one hotkey nobody can change: it always puts the caret in the bar. */
export const HOTKEY_FIXED = "Ctrl+K";

/** The longest combination, in characters. */
export const MAX_COMBO = 40;

export type HotkeyRefusal = "fixed" | "win" | "system" | "bare";

/** Combinations Windows keeps for itself. */
const SYSTEM = new Set(["Alt+F4", "Ctrl+Alt+Del", "Ctrl+Alt+Delete", "Ctrl+Shift+Esc", "Alt+Tab", "Ctrl+Esc", "Alt+Esc"]);
/** Keys that answer what is on screen: never alone. */
const BARE = new Set(["Esc", "Enter", "Tab", "Space", "Backspace", "Del", "↑", "↓", "←", "→"]);

/** Whether a string can be a combination: short, no white space ("" is none). */
export const isCombo = (value: unknown): value is string => typeof value === "string" && value.length <= MAX_COMBO && !/\s/.test(value);

/** Why a combination cannot be a hotkey, or null if it can. */
export function hotkeyRefusal(combo: string): HotkeyRefusal | null {
  if (combo === HOTKEY_FIXED) return "fixed";
  if (combo.includes("Win+")) return "win";
  if (SYSTEM.has(combo)) return "system";
  if (BARE.has(combo)) return "bare";
  return null;
}

/** The English line for a refusal, for a host that has no theme's words. */
export const REFUSAL_TEXT: Readonly<Record<HotkeyRefusal, string>> = {
  fixed: "Ctrl K always puts the caret in the bar.",
  win: "Windows keeps the Win key's shortcuts for itself.",
  system: "Windows keeps this one for itself.",
  bare: "That key answers what is on screen. Add Ctrl, Alt or Shift.",
};
