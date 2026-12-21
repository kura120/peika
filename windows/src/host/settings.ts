// The quick controls, the bar's choices and the preferences a theme draws by,
// from Peika's own settings (settings.json, its `plain` part and the voice
// switch), and what an ask changes in them. Pure: the port reads and saves
// (port.ts). A value that is missing or not one of the contract's is the
// default, so an older file, or one written by a newer Peika, still reads.

import {
  FOLD_DEFAULT,
  FOLD_MAX,
  FOLD_MIN,
  SHRINK_CHOICES,
  live,
  ours,
  yes,
  type Ask,
  type BarMode,
  type BarPart,
  type Snapshot,
} from "../contract/index";
import type { SettingsChange } from "./port";

export type SettingsAreas = Pick<Snapshot, "quick" | "bar" | "prefs">;

/** The one look there is. */
export const LOOK = "glass";
const SHRINK_DEFAULT = 60;
const MODES = ["follow", "dark"] as const;
const MOTIONS = ["follow", "full", "reduced"] as const;
const CHIPS = ["always", "busy", "never"] as const;
const BAR_MODES: readonly BarMode[] = ["always", "when-in-use", "never"];

/** The bar's parts in order, each with its mode before the user chooses; a locked one has no choice. */
const PARTS: readonly { readonly part: BarPart; readonly mode: BarMode; readonly locked: boolean }[] = [
  { part: "who", mode: "when-in-use", locked: false },
  { part: "running", mode: "when-in-use", locked: false },
  { part: "lights", mode: "when-in-use", locked: false },
  { part: "ask", mode: "always", locked: true },
  { part: "music", mode: "when-in-use", locked: false },
  { part: "timers", mode: "when-in-use", locked: false },
  { part: "usage", mode: "never", locked: false },
  { part: "today", mode: "when-in-use", locked: false },
  { part: "happened", mode: "when-in-use", locked: false },
  { part: "shelf", mode: "when-in-use", locked: false },
  { part: "quick", mode: "always", locked: true },
];

type Box = { readonly [key: string]: unknown };
const box = (value: unknown): Box => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Box) : {});
const oneOf = <T>(list: readonly T[], value: unknown, fallback: T): T => list.find((one) => one === value) ?? fallback;
const isFold = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= FOLD_MIN && value <= FOLD_MAX;

/** The three areas from the settings as the app gives them. `hiddenUntil` is the host's own: it is not kept in a file. */
export function settingsAreas(settings: unknown, hiddenUntil: number | null): SettingsAreas {
  const all = box(settings);
  const plain = box(all["plain"]);
  const chosen = box(plain["bar"]);
  return {
    quick: {
      feed: live,
      quiet: plain["quiet"] === true,
      voiceOn: box(all["voice"])["enabled"] === true,
      voice: yes,
      mode: oneOf(MODES, plain["mode"], "follow"),
      motion: oneOf(MOTIONS, plain["motion"], "follow"),
      look: LOOK,
      looks: [{ id: LOOK, name: ours("Peika glass"), ready: true }],
    },
    bar: {
      feed: live,
      choices: PARTS.map((one) => (one.locked ? one : { ...one, mode: oneOf(BAR_MODES, Object.hasOwn(chosen, one.part) ? chosen[one.part] : undefined, one.mode) })),
    },
    prefs: {
      feed: live,
      shrinkAfter: oneOf(SHRINK_CHOICES, plain["shrinkAfter"], SHRINK_DEFAULT),
      statusChip: oneOf(CHIPS, plain["statusChip"], "always"),
      hiddenUntil,
      foldAfter: isFold(plain["foldAfter"]) ? plain["foldAfter"] : FOLD_DEFAULT,
    },
  };
}

/** What an ask changes: a change to save, a reason it cannot be, or null when it is not about a setting kept here. */
export function settingsChange(ask: Ask): SettingsChange | { readonly reason: string } | null {
  switch (ask.type) {
    case "set-quiet":
      return { plain: { quiet: ask.on } };
    case "set-motion":
      return { plain: { motion: ask.motion } };
    case "set-mode":
      return ask.mode === "light" ? { reason: "Peika glass has no light version yet." } : { plain: { mode: ask.mode } };
    case "set-look":
      return ask.id === LOOK ? { plain: { look: LOOK } } : { reason: "Peika does not have this look." };
    case "set-bar-choice": {
      const part = PARTS.find((one) => one.part === ask.part);
      if (part === undefined || part.locked || ask.mode === "unknown") return { reason: "This part of the bar always shows." };
      return { plain: { bar: { [ask.part]: ask.mode } } };
    }
    case "set-pref":
      switch (ask.pref) {
        case "shrinkAfter":
          return { plain: { shrinkAfter: ask.value } };
        case "statusChip":
          return { plain: { statusChip: ask.value } };
        case "foldAfter":
          return { plain: { foldAfter: ask.value } };
        default:
          return null;
      }
    default:
      return null;
  }
}

/** Whether settings read back hold a change that was saved. */
export function holds(settings: unknown, change: SettingsChange): boolean {
  const all = box(settings);
  const plain = box(all["plain"]);
  if (change.chat && all["chatProvider"] !== change.chat.provider) return false;
  const claude = change.claude ?? {};
  if (claude.dir !== undefined && all["claudeCodeDir"] !== claude.dir) return false;
  if (claude.effort !== undefined && all["claudeCodeEffort"] !== claude.effort) return false;
  if (claude.mode !== undefined && all["claudeCodeMode"] !== claude.mode) return false;
  if (change.voiceOff && box(all["voice"])["enabled"] !== false) return false;
  return Object.entries(change.plain ?? {}).every(([key, value]) =>
    key === "bar" ? Object.entries(box(value)).every(([part, mode]) => box(plain["bar"])[part] === mode) : plain[key] === value,
  );
}
