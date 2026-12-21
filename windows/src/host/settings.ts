// The quick controls, the bar's choices and the preferences a theme draws by,
// from Koro's own settings (settings.json, its `plain` part and the voice
// switch), and what an ask changes in them. Pure: the port reads and saves
// (port.ts). A value that is missing or not one of the contract's is the
// default, so an older file, or one written by a newer Koro, still reads.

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
  type SettingKey,
  type SettingValue,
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

/** The integration that is the music (core/spotify.ts SPOTIFY_ID). */
const SPOTIFY = "integration_spotify";

/** What the host knows beside the file: the language shown when the file says "the system's", and the screens. */
export interface SettingsExtras {
  readonly locale?: string;
  readonly screens?: readonly { readonly id: string; readonly name: string }[];
}

/** The screens there always are, before the ones the computer names. */
const SCREENS = [
  { id: "primary", name: "Main display" },
  { id: "cursor", name: "Display under the cursor" },
];

/**
 * The settings of settings-spec.ts this app keeps, from the file: a key left out is not kept here, and Settings does
 * not show it. Each is the app's own setting under another name.
 */
export function keptSettings(settings: unknown, extras: SettingsExtras = {}): Partial<Record<SettingKey, SettingValue>> {
  const all = box(settings);
  const out: Partial<Record<SettingKey, SettingValue>> = {};
  if (typeof all["autostart"] === "boolean") out.launch = all["autostart"];
  if (typeof all["quietWhenBusy"] === "boolean") out.fullscreen = all["quietWhenBusy"];
  if (typeof all["screen"] === "string" && all["screen"] !== "") out.screen = all["screen"];
  const language = all["language"];
  if (typeof language === "string") {
    const shown = language === "" ? extras.locale : language;
    if (shown !== undefined && shown !== "") out.language = shown;
  }
  const voice = box(all["voice"]);
  if (typeof voice["speak"] === "boolean") out.speak = voice["speak"];
  const on = all["activeIntegrations"];
  if (Array.isArray(on)) out.music = on.includes(SPOTIFY);
  return out;
}

/** The three areas from the settings as the app gives them. `hiddenUntil` is the host's own: it is not kept in a file. */
export function settingsAreas(settings: unknown, hiddenUntil: number | null, extras: SettingsExtras = {}): SettingsAreas {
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
      looks: [{ id: LOOK, name: ours("Koro glass"), ready: true }],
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
      settings: keptSettings(settings, extras),
      lists: { agents: [], screens: [...SCREENS, ...(extras.screens ?? [])], mics: [], voices: [] },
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
      return ask.mode === "light" ? { reason: "Koro glass has no light version yet." } : { plain: { mode: ask.mode } };
    case "set-look":
      return ask.id === LOOK ? { plain: { look: LOOK } } : { reason: "Koro does not have this look." };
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
        case "setting":
          return settingChange(ask.key, ask.value);
        default:
          return null;
      }
    default:
      return null;
  }
}

/** A setting of settings-spec.ts as the change of the app's own; a reason when this app does not keep it. */
function settingChange(key: SettingKey, value: SettingValue): SettingsChange | { readonly reason: string } {
  switch (key) {
    case "launch":
      return typeof value === "boolean" ? { app: { autostart: value } } : { reason: NOT_KEPT };
    case "fullscreen":
      return typeof value === "boolean" ? { app: { quietWhenBusy: value } } : { reason: NOT_KEPT };
    case "screen":
      return typeof value === "string" ? { app: { screen: value } } : { reason: NOT_KEPT };
    case "language":
      return typeof value === "string" ? { app: { language: value } } : { reason: NOT_KEPT };
    case "speak":
      return typeof value === "boolean" ? { speak: value } : { reason: NOT_KEPT };
    case "music":
      return typeof value === "boolean" ? { spotify: value } : { reason: NOT_KEPT };
    default:
      return { reason: NOT_KEPT };
  }
}
const NOT_KEPT = "Koro cannot keep this setting yet.";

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
  if (change.voiceOn && box(all["voice"])["enabled"] !== true) return false;
  if (change.speak !== undefined && box(all["voice"])["speak"] !== change.speak) return false;
  if (change.spotify !== undefined && Array.isArray(all["activeIntegrations"]) && all["activeIntegrations"].includes(SPOTIFY) !== change.spotify) return false;
  for (const [key, value] of Object.entries(change.app ?? {})) if (all[key] !== value) return false;
  for (const { path, value } of change.set ?? []) {
    let at: unknown = all;
    for (const key of path.split(".")) at = at !== null && typeof at === "object" ? (at as Record<string, unknown>)[key] : undefined;
    if (JSON.stringify(at) !== JSON.stringify(value)) return false;
  }
  return Object.entries(change.plain ?? {}).every(([key, value]) =>
    key === "bar" ? Object.entries(box(value)).every(([part, mode]) => box(plain["bar"])[part] === mode) : plain[key] === value,
  );
}
