// Hotkeys (round 5): what each one does, its default, and the user's own,
// kept in localStorage so a reload keeps them. A combo is a string such as
// "Ctrl+Shift+Space", built the same way when a key is recorded and when one
// is pressed, so the two always compare. Ctrl K is fixed: it always puts the
// caret in the bar. In the prototype they work while its window has focus.

export type HotkeyId = "talk" | "home" | "settings" | "chats" | "quiet" | "shelf" | "hide";

export interface HotkeyDef {
  id: HotkeyId;
  label: string;
  hint: string;
  def: string;
}

export const HOTKEYS: readonly HotkeyDef[] = [
  { id: "talk", label: "Talk to Peika", hint: "Listens, as a click on the orb does", def: "V" },
  { id: "home", label: "Open Home", hint: "Press it again to close Home", def: "Ctrl+Shift+Space" },
  { id: "settings", label: "Open Settings", hint: "Press it again to close Settings", def: "Ctrl+," },
  // Round 11: no default; set one in Settings → Hotkeys.
  { id: "chats", label: "Open Chats", hint: "Press it again to close Chats", def: "" },
  { id: "quiet", label: "Quiet on or off", hint: "Only a dot shows while it’s on", def: "Ctrl+Shift+Q" },
  { id: "shelf", label: "Open the shelf", hint: "Home, with the shelf pointed at", def: "" },
  { id: "hide", label: "Hide Peika for 1 hour", hint: "Ctrl K brings it back sooner", def: "" },
];

/** The one hotkey nobody can change. */
export const FIXED = "Ctrl+K";

/** Keys the prototype keeps for its own simulations (main.ts). */
const RESERVED: Record<string, string> = {
  R: "The prototype uses R to make an agent ask.",
  Q: "The prototype uses Q to play a video.",
  "`": "The prototype uses ` for its dev panel.",
};
/** Combos Windows keeps for itself. */
const SYSTEM = new Set(["Alt+F4", "Ctrl+Alt+Del", "Ctrl+Alt+Delete", "Ctrl+Shift+Esc", "Alt+Tab", "Ctrl+Esc", "Alt+Esc"]);
/** Keys that answer what is on screen: never alone. */
const BARE = new Set(["Esc", "Enter", "Tab", "Space", "Backspace", "Del", "↑", "↓", "←", "→"]);

const MODS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "OS", "Hyper", "Super", "CapsLock", "NumLock", "ScrollLock", "Fn"]);
const NAMES: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Escape: "Esc",
  Delete: "Del",
  "+": "Plus",
};

/** The key of an event, without its modifiers (null for a modifier alone, or a dead key). */
function keyName(e: KeyboardEvent): string | null {
  const k = e.key;
  if (MODS.has(k)) return null;
  if (k === " " || e.code === "Space") return "Space";
  if (k === "Dead" || k === "Unidentified" || k === "Process" || !k) return null;
  if (NAMES[k]) return NAMES[k];
  return k.length === 1 ? k.toUpperCase() : k;
}

/** The modifiers held, in the one order. */
export function modsOf(e: KeyboardEvent): string[] {
  return [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Win"].filter(Boolean) as string[];
}

/** The combo an event makes, or null while only modifiers are down. */
export function comboOf(e: KeyboardEvent): string | null {
  const k = keyName(e);
  return k ? [...modsOf(e), k].join("+") : null;
}

/** A combo's keys, to draw as keycaps. */
export const keysOf = (combo: string): string[] => (combo ? combo.split("+") : []);
/** A combo as words, for a tooltip or a line. */
export const say = (combo: string): string => keysOf(combo).join(" ");

/** Why a combo cannot be a hotkey, or null if it can. */
export function refuse(combo: string): string | null {
  if (combo === FIXED) return "Ctrl K always puts the caret in the bar.";
  if (combo.includes("Win+")) return "Windows keeps the Win key’s shortcuts for itself.";
  if (SYSTEM.has(combo)) return "Windows keeps this one for itself.";
  if (RESERVED[combo]) return RESERVED[combo];
  if (BARE.has(combo)) return `${combo} answers what’s on screen. Add Ctrl, Alt or Shift.`;
  return null;
}

const KEY = "peika-proto.hotkeys";

export interface Hotkeys {
  get(id: HotkeyId): string;
  set(id: HotkeyId, combo: string): void;
  reset(id: HotkeyId): void;
  resetAll(): void;
  isDefault(id: HotkeyId): boolean;
  /** Who has this combo (other than `except`), or null. */
  owner(combo: string, except?: HotkeyId): HotkeyDef | null;
  /** The hotkey a key press means, or null. */
  match(e: KeyboardEvent): HotkeyId | null;
  onChange(fn: () => void): void;
}

export function loadHotkeys(): Hotkeys {
  const mine: Partial<Record<HotkeyId, string>> = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    for (const d of HOTKEYS) if (typeof raw[d.id] === "string") mine[d.id] = raw[d.id] as string;
  } catch {
    // A broken entry: the defaults.
  }
  const watchers: Array<() => void> = [];
  const save = (): void => {
    try {
      localStorage.setItem(KEY, JSON.stringify(mine));
    } catch {
      // Private mode: kept until the reload.
    }
    watchers.forEach((f) => f());
  };
  const def = (id: HotkeyId): string => HOTKEYS.find((d) => d.id === id)!.def;
  const get = (id: HotkeyId): string => mine[id] ?? def(id);
  return {
    get,
    set(id, combo) {
      if (combo === def(id)) delete mine[id];
      else mine[id] = combo;
      save();
    },
    reset(id) {
      delete mine[id];
      save();
    },
    resetAll() {
      for (const d of HOTKEYS) delete mine[d.id];
      save();
    },
    isDefault: (id) => get(id) === def(id),
    owner: (combo, except) => (combo ? (HOTKEYS.find((d) => d.id !== except && get(d.id) === combo) ?? null) : null),
    match(e) {
      const c = comboOf(e);
      if (!c) return null;
      return HOTKEYS.find((d) => get(d.id) === c)?.id ?? null;
    },
    onChange: (fn) => void watchers.push(fn),
  };
}
