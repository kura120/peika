// Hotkeys in Settings: a combination is a string such as "Ctrl+Shift+Space",
// built the same way when a key is recorded and when one is pressed, so the
// two always compare. Keys are recorded in the page; the host registers and
// stores them (the `set-hotkey` ask). Pure: no DOM beyond the event's fields.

import { HOTKEY_FIXED, HOTKEY_IDS, hotkeyRefusal, type HotkeyId, type HotkeyRefusal } from "../contract/index";

const MODS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "OS", "Hyper", "Super", "CapsLock", "NumLock", "ScrollLock", "Fn"]);
const NAMES: Readonly<Record<string, string>> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Escape: "Esc", Delete: "Del", "+": "Plus" };

/** The fields of a key event the combination is built from. */
export interface KeyFields {
  readonly key: string;
  readonly code?: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

/** The key of an event, without its modifiers (null for a modifier alone, or a dead key). */
export function keyName(e: Pick<KeyFields, "key" | "code">): string | null {
  const k = e.key;
  if (MODS.has(k)) return null;
  if (k === " " || e.code === "Space") return "Space";
  if (k === "Dead" || k === "Unidentified" || k === "Process" || !k) return null;
  const named = NAMES[k];
  if (named !== undefined) return named;
  return k.length === 1 ? k.toUpperCase() : k;
}

/** The modifiers held, in the one order. */
export function modsOf(e: Omit<KeyFields, "key">): string[] {
  const out: string[] = [];
  if (e.ctrlKey) out.push("Ctrl");
  if (e.altKey) out.push("Alt");
  if (e.shiftKey) out.push("Shift");
  if (e.metaKey) out.push("Win");
  return out;
}

/** The combination an event makes, or null while only modifiers are down. */
export function comboOf(e: KeyFields): string | null {
  const k = keyName(e);
  return k === null ? null : [...modsOf(e), k].join("+");
}

/** A combination's keys, to draw as keycaps. */
export const keysOf = (combo: string): string[] => (combo === "" ? [] : combo.split("+"));
/** A combination as words, for a tooltip or a line. */
export const say = (combo: string): string => keysOf(combo).join(" ");

/** A key that is held down alone, with no modifier. */
export const isBare = (e: Omit<KeyFields, "key" | "code">): boolean => !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;

/** What a recording does with a key: stop, remove the hotkey, wait for more, refuse it (with why), or take it. */
export type Recorded =
  | { readonly kind: "stop" }
  | { readonly kind: "remove" }
  | { readonly kind: "wait"; readonly mods: readonly string[] }
  | { readonly kind: "refuse"; readonly combo: string; readonly why: HotkeyRefusal }
  | { readonly kind: "take"; readonly combo: string };

export function recordKey(e: KeyFields): Recorded {
  if (isBare(e) && (e.key === "Escape" || e.key === "Tab")) return { kind: "stop" };
  if (isBare(e) && (e.key === "Backspace" || e.key === "Delete")) return { kind: "remove" };
  const combo = comboOf(e);
  if (combo === null) return { kind: "wait", mods: modsOf(e) };
  const why = hotkeyRefusal(combo);
  return why === null ? { kind: "take", combo } : { kind: "refuse", combo, why };
}

/** The combination of each hotkey now: what the snapshot says, else the default. */
export function hotkeysNow(given: Readonly<Partial<Record<HotkeyId, string>>> | undefined, defaults: Readonly<Record<HotkeyId, string>>): Record<HotkeyId, string> {
  const out = { ...defaults };
  for (const id of HOTKEY_IDS) {
    const one = given?.[id];
    if (typeof one === "string") out[id] = one;
  }
  return out;
}

/** Who has this combination, other than `except`. */
export function ownerOf(combo: string, have: Readonly<Record<HotkeyId, string>>, except?: HotkeyId): HotkeyId | null {
  if (combo === "") return null;
  return HOTKEY_IDS.find((id) => id !== except && have[id] === combo) ?? null;
}

export const FIXED_KEYS = keysOf(HOTKEY_FIXED);
