// The settings Peika may keep for Settings beyond the named prefs: one table
// says what each is (a switch, a choice, a text id or a number in a range) and
// its default, so the ask, the reader, the stand-in and the theme agree. A host
// that cannot keep one leaves it out of `prefs.settings`.

export type SettingSpec =
  | { readonly kind: "bool"; readonly def: boolean }
  | { readonly kind: "choice"; readonly options: readonly string[]; readonly def: string }
  /** An id the host knows (a screen, a microphone, a voice): short, no spaces. */
  | { readonly kind: "text"; readonly def: string }
  | { readonly kind: "range"; readonly min: number; readonly max: number; readonly step: number; readonly def: number };

const bool = (def: boolean): SettingSpec => ({ kind: "bool", def });
const choice = (options: readonly string[], def: string): SettingSpec => ({ kind: "choice", options, def });
const text = (def: string): SettingSpec => ({ kind: "text", def });
const range = (min: number, max: number, step: number, def: number): SettingSpec => ({ kind: "range", min, max, step, def });

export const LANGUAGES = ["en", "zh-Hans", "hi", "es", "ar", "fr", "bn", "pt-BR", "ru", "id"] as const;
export const AGENT_KEYS = ["claude", "codex", "gemini", "antigravity"] as const;
export type AgentKey = (typeof AGENT_KEYS)[number];

export const SETTINGS = {
  // General
  launch: bool(true),
  screen: text("pointer"),
  fullscreen: bool(true),
  language: choice(LANGUAGES, "en"),
  clock: choice(["12", "24"], "12"),
  // Agents
  idle: bool(false),
  "agent.claude.show": bool(true),
  "agent.claude.ask": bool(true),
  "agent.codex.show": bool(true),
  "agent.codex.ask": bool(true),
  "agent.gemini.show": bool(true),
  "agent.gemini.ask": bool(true),
  "agent.antigravity.show": bool(true),
  "agent.antigravity.ask": bool(true),
  // Voice: sensitivity 1 to 10; speed in tenths (8 to 15 is 0.8 to 1.5).
  sensitivity: range(1, 10, 1, 6),
  mic: text("default"),
  speak: bool(true),
  voiceName: text("ava"),
  speed: range(8, 15, 1, 10),
  // Permissions
  sees: choice(["claude", "agents", "all"], "claude"),
  askClick: bool(true),
  // Notifications
  autoVideo: bool(true),
  autoShare: bool(true),
  winNotify: bool(false),
  badge: bool(true),
  // Integrations
  music: bool(true),
  musicHome: bool(true),
  timers: bool(true),
  timerSound: choice(["bell", "chime", "knock"], "bell"),
  timerSay: bool(true),
  keep: choice(["1", "7", "30", "ever"], "7"),
} as const satisfies Record<string, SettingSpec>;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue = boolean | number | string;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
export const isSettingKey = (value: unknown): value is SettingKey => typeof value === "string" && Object.hasOwn(SETTINGS, value);

const TEXT = /^[\w.-]{1,40}$/;

/** The value if it is a good one for the setting (right kind, in the list, in range and on a step), else null. */
export function settingValue(key: SettingKey, value: unknown): SettingValue | null {
  const spec: SettingSpec = SETTINGS[key];
  switch (spec.kind) {
    case "bool":
      return typeof value === "boolean" ? value : null;
    case "choice":
      return typeof value === "string" && spec.options.includes(value) ? value : null;
    case "text":
      return typeof value === "string" && TEXT.test(value) ? value : null;
    case "range":
      return typeof value === "number" && Number.isInteger(value) && value >= spec.min && value <= spec.max && (value - spec.min) % spec.step === 0 ? value : null;
  }
}

/** What a host may tell about this computer for Settings' lists (the stand-in's come from the sample). */
export interface PrefLists {
  readonly agents: readonly { readonly key: AgentKey; readonly name: string; readonly file: string; readonly hook: boolean }[];
  readonly screens: readonly { readonly id: string; readonly name: string }[];
  readonly mics: readonly { readonly id: string; readonly name: string }[];
  readonly voices: readonly { readonly id: string; readonly name: string }[];
}
