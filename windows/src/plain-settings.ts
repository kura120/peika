// The app's own settings rows for the Plain theme (host/port.ts `FieldsSource`):
// what the old Settings window held and Plain still uses, described as rows the
// theme draws in its Settings: the agents' hooks and plan usage, the chat's
// keys and servers, the voice, Flow dictation, sounds and the global shortcuts.
//
// Keys go to the system's credential store and are never read back: a row only
// says whether one is kept. A change to a file outside Koro (an agent's
// settings) is shown line by line first, and written only on the user's click
// on its button, with the fingerprint of what was shown: the same rule as the
// old window. Everything else saves through the host, as the theme's own rows.

import type { Ask, AskResult, Field, FieldGroup, FieldNote, FieldOption, FieldReview } from "./contract/index";
import {
  BRAVE_SEARCH_KEY, Bridge, onEvent, type AgentHookStatus, type HookPreview, type HookStatus, type ShortcutsReport, type VoiceEnginePart,
} from "./core/bridge";
import {
  FLOW_KEYS, FLOW_KEY_LABELS, FLOW_STYLES, MAX_LANGUAGE, addReplacement, addSnippet, addWord, cleanupProviders, cleanupTarget, flowKeyName,
  flowStyleName, lineBreaks, sendsText, setStyle, showBreaks, type FlowEntry, type FlowPref, type FlowStats,
} from "./core/flow";
import { CUSTOM_SERVER_KEY, providerDef, urlExposure } from "./core/providers";
import { SHORTCUTS, SHORTCUT_TEXT, activeKeys, duplicates, effective, normalizeKeys, type Bindings, type ShortcutId } from "./core/shortcuts";
import { SOUND_NAMES } from "./core/sound";
import { DEFAULT_SETTINGS, type Settings } from "./core/state";
import type { FieldsSource, SettingsChange } from "./host/index";
import { dayMonth, t } from "./i18n/i18n";
import { SEARCH_ENGINES } from "./core/search";

type Keep = (change: SettingsChange) => Promise<AskResult>;

/** The settings as the host has them, with every part there. */
export function full(raw: unknown): Settings {
  const s = (raw !== null && typeof raw === "object" ? raw : {}) as Partial<Settings>;
  return { ...DEFAULT_SETTINGS, ...s, voice: { ...DEFAULT_SETTINGS.voice, ...s.voice }, flow: { ...DEFAULT_SETTINGS.flow, ...s.flow } };
}

const CLOUD = [
  { id: "google", name: "Google AI", placeholder: "AIza…", where: "aistudio.google.com" },
  { id: "openai", name: "OpenAI", placeholder: "sk-…", where: "platform.openai.com" },
  { id: "openrouter", name: "OpenRouter", placeholder: "sk-or-…", where: "openrouter.ai/keys" },
  { id: "nvidia", name: "NVIDIA NIM", placeholder: "nvapi-…", where: "build.nvidia.com" },
] as const;

const MODELS: readonly FieldOption[] = [
  { id: "claude-opus-5", name: "Claude Opus 5" },
  { id: "claude-sonnet-5", name: "Claude Sonnet 5" },
  { id: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
];

type LocalId = "ollama" | "lmstudio" | "custom";
const LOCAL: Readonly<Record<LocalId, { readonly name: string; readonly usual: string; readonly field: "ollamaUrl" | "lmstudioUrl" | "customUrl" }>> = {
  ollama: { name: "Ollama", usual: "http://127.0.0.1:11434", field: "ollamaUrl" },
  lmstudio: { name: "LM Studio", usual: "http://127.0.0.1:1234", field: "lmstudioUrl" },
  custom: { name: "OpenAI-compatible", usual: "", field: "customUrl" },
};
const LOCAL_IDS = Object.keys(LOCAL) as LocalId[];
const isLocal = (id: string): id is LocalId => (LOCAL_IDS as string[]).includes(id);

/** The shortcuts that do something while Plain is on (boot-plain.ts `shortcut`, or Rust itself). */
export const PLAIN_SHORTCUTS: readonly ShortcutId[] = ["toggleIsland", "openChat", "goToAlert", "talkToPeika", "captureScreen", "muteToggle"];

/** `voice.hearingModel` when the model server hears (src-tauri/src/voice/hear.rs `ID`). */
const SERVER_HEARS = "server";

/** Flow's keyboard hook is Windows only for now (src-tauri/src/flow/mod.rs). */
const FLOW_HERE = typeof navigator !== "undefined" && navigator.userAgent.includes("Windows");

const KEYS: Readonly<Record<string, string>> = { "↑": "Up", "↓": "Down", "←": "Left", "→": "Right", Del: "Delete", Plus: "Equal" };
const PUNCT: Readonly<Record<string, string>> = {
  ",": "Comma", ".": "Period", "/": "Slash", ";": "Semicolon", "'": "Quote", "`": "Backquote",
  "[": "BracketLeft", "]": "BracketRight", "\\": "Backslash", "-": "Minus", "=": "Equal",
};
const GLYPHS: Readonly<Record<string, string>> = {
  Up: "↑", Down: "↓", Left: "←", Right: "→",
  ...Object.fromEntries(Object.entries(PUNCT).map(([glyph, name]) => [name, glyph])),
};

/** A combination as the theme records it ("Ctrl+Alt+Win+→") in the app's form ("Ctrl+Alt+Super+Right"), or null. */
export function appKeys(combo: string): string | null {
  const parts = combo.split("+").filter((p) => p !== "");
  const key = parts.pop();
  if (key === undefined) return null;
  const mods = parts.map((m) => (m === "Win" ? "Super" : m));
  if (!mods.some((m) => m === "Ctrl" || m === "Alt" || m === "Super")) return null;
  const name = KEYS[key] ?? PUNCT[key] ?? key;
  return normalizeKeys([...mods, name].join("+"));
}

/** The app's combination as the theme draws it. */
export function plainKeys(keys: string): string {
  const parts = keys.split("+");
  const key = parts.pop() ?? "";
  return [...parts.map((m) => (m === "Super" ? "Win" : m)), GLYPHS[key] ?? key].join("+");
}

/** A list as the theme sends it back, rebuilt through Flow's own rules. */
export function flowList(id: "replacements" | "dictionary" | "snippets" | "styles", value: unknown): FlowPref[typeof id] | null {
  if (!Array.isArray(value)) return null;
  const rows = value.filter((row): row is string[] => Array.isArray(row) && row.every((w) => typeof w === "string"));
  if (id === "dictionary") {
    let out: string[] = [];
    for (const [word = ""] of rows) out = addWord(out, word) ?? out;
    return out;
  }
  let out: [string, string][] = [];
  for (const [one = "", two = ""] of rows) {
    const next =
      id === "replacements" ? addReplacement(out, one, two)
      : id === "snippets" ? addSnippet(out, one, lineBreaks(two.replaceAll(" \u21b5 ", "\n")))
      : setStyle(out, one, two);
    out = next ?? out;
  }
  return out;
}

interface Pending {
  readonly review: FieldReview;
  /** Writes what was shown; the backups taken, as the bridge says. */
  readonly apply: () => Promise<string | null>;
  readonly done: (backup: string) => string;
  readonly after?: (keep: Keep) => Promise<unknown>;
}

interface Engine {
  installed: boolean;
  available: boolean;
  downloadBytes: number;
  downloading: boolean;
  progress: number | null;
}

const errorText = (err: unknown): string => String(err).replace(/^Error:\s*/, "");
const diffLines = (diff: string): FieldReview["lines"] =>
  diff.split("\n").map((line) => ({ sign: line.startsWith("+") ? "+" : line.startsWith("-") ? "-" : " ", text: line }));
const ok: AskResult = { ok: true };
const no = (reason: string): AskResult => ({ ok: false, reason });

export function createPlainSettings(): FieldsSource {
  let hooks: HookStatus | null = null;
  /** The app's version, read once from the boot info. */
  let version = "";
  /** Dictation's numbers and its last entries, read when Settings opens and after the history is emptied. */
  let flowStats: FlowStats | null = null;
  let flowEntries: FlowEntry[] = [];
  let agents: AgentHookStatus[] | null = null;
  /** The session history's switch, kept with the history rather than in the settings. */
  let recap: { enabled: boolean } | null = null;
  const keys: Record<string, boolean> = {};
  const engine: Partial<Record<VoiceEnginePart, Engine>> = {};
  let hearing: { id: string; name: string; downloadBytes: number; server: boolean }[] = [];
  let brainModels: { server: string; ids: string[] } = { server: "", ids: [] };
  let embedModels: { server: string; ids: string[] } = { server: "", ids: [] };
  let report: ShortcutsReport | null = null;
  let pending: Pending | null = null;
  let note: FieldNote | null = null;
  /** What is typed for a server not connected yet: its address, and the custom server's key. */
  const drafts: Partial<Record<LocalId, string>> = {};
  let customKeyDraft = "";
  let connecting: LocalId | null = null;
  let tell: () => void = () => undefined;

  const say = (id: string, text: string, tone: FieldNote["tone"]): void => {
    note = { id, text, tone };
  };

  // ---------------------------------------------------------------- reading what is beside the file
  const loadHooks = async (): Promise<void> => {
    const [h, a] = await Promise.all([Bridge.hooksStatus(), Bridge.agentHooksList()]);
    hooks = h;
    agents = a;
  };
  const loadFlow = async (): Promise<void> => {
    const [stats, entries] = await Promise.all([Bridge.flowStats(), Bridge.flowHistory()]);
    flowStats = stats ?? null;
    flowEntries = (entries ?? []).slice(0, SHOWN_ENTRIES);
  };
  const loadRecap = async (): Promise<void> => {
    recap = (await Bridge.recapPrefs()) ?? null;
  };
  const loadKeys = async (): Promise<void> => {
    const names = ["anthropic-api-key", "github-token", BRAVE_SEARCH_KEY, CUSTOM_SERVER_KEY, ...CLOUD.map((c) => providerDef(c.id).key ?? "")].filter((k) => k !== "");
    const found = await Promise.all(names.map((k) => Bridge.secretPresent(k)));
    names.forEach((k, i) => (keys[k] = found[i] === true));
  };
  const loadEngine = async (part: VoiceEnginePart): Promise<void> => {
    const s = await Bridge.voiceEngineStatus(part);
    if (s) engine[part] = { ...s, progress: s.downloading ? (engine[part]?.progress ?? 0) : null };
  };
  const loadHearing = async (): Promise<void> => {
    hearing = (await Bridge.voiceHearingModels()) ?? [];
  };
  /** The models of the server chosen for voice, asked again when another is chosen. */
  const loadModels = async (server: string): Promise<void> => {
    brainModels = { server, ids: [] };
    embedModels = { server, ids: [] };
    if (server === "") return;
    const [chat, embed] = await Promise.all([Bridge.chatModels(server).then((list) => list.map((m) => m.id), () => []), Bridge.voiceEmbedModels()]);
    brainModels = { server, ids: chat };
    embedModels = { server, ids: embed ?? [] };
  };
  const again = (work: Promise<unknown>): void => {
    void work.then(() => tell(), () => tell());
  };

  // ---------------------------------------------------------------- the rows
  const aboutGroups = (): FieldGroup[] =>
    version === "" ? [] : [{ id: "about", section: "about", title: "Koro", fields: [{ id: "about.version", kind: "note", label: t("Version"), line: version }] }];
  const agentsGroups = (s: Settings): FieldGroup[] => {
    const out: FieldGroup[] = [];
    if (hooks !== null) {
      const fields: Field[] = [
        { id: "claude.relay", kind: "note", label: t("Relay"), line: hooks.hookPath, tone: hooks.hookReady ? "ok" : "warn" },
      ];
      if (!hooks.hookReady) fields.push({ id: "claude.noRelay", kind: "note", label: t("The relay isn't installed yet."), line: t("peika-hook.exe is not in place yet. Restart Koro; if it still fails, build it with `cargo build -p peika-hook`."), tone: "warn" });
      if (!hooks.reachable) fields.push({ id: "claude.deaf", kind: "note", label: t("Not connected"), line: t("Koro is not listening for Claude Code right now, so permission requests are asked in the terminal. Restart Koro to try again."), tone: "warn" });
      fields.push({
        id: "claude.connect", kind: "action", label: "settings.json", line: hooks.settingsPath,
        button: hooks.installed ? t("Reconnect Claude Code…") : t("Connect Claude Code…"), tone: "pri",
        ...(hooks.hookReady ? {} : { off: t("The relay isn't installed yet.") }),
      });
      if (hooks.installed) fields.push({ id: "claude.disconnect", kind: "action", label: t("Disconnect Claude Code…"), button: t("Disconnect"), tone: "danger" });
      out.push({
        id: "claude", section: "agents", title: "Claude Code",
        line: hooks.installed
          ? t("Claude Code is connected. Tool calls, questions and permission requests show up in the bar, and you can answer them there.")
          : t("Connect Claude Code to see its sessions in the bar and approve permissions without leaving what you are doing."),
        fields,
      });
      if (recap !== null) {
        out.push({
          id: "history", section: "agents", title: t("History"),
          line: t("Koro keeps counts of your coding sessions on this computer: the agent, the folder's name, files changed, commands run and your approvals. It never keeps a command, a file or a prompt."),
          fields: [{ id: "recap.enabled", kind: "switch", label: t("Keep a history of my coding sessions"), value: recap.enabled }],
        });
      }
      out.push({
        id: "plan", section: "agents", title: t("Plan usage"),
        line: `${t("Shows your Claude plan usage (5-hour and weekly limits) on Home. Koro asks Claude Code when you open Home, and adds a status line relay in ~/.claude/settings.json. If you already have a status line, it keeps working as before. Pro and Max plans only.")} ${t("The numbers come from the Claude Code command-line tool, which has to be installed and signed in.")}`,
        fields: [
          { id: "plan.claude", kind: "switch", label: t("Show on Home"), value: s.showPlanInNotch && hooks.planRelayInstalled },
          hooks.planRelayInstalled
            ? { id: "plan.relay", kind: "action", label: t("Relay"), line: t("installed"), button: t("Uninstall relay…"), tone: "danger" }
            : { id: "plan.relay", kind: "action", label: t("Relay"), line: t("not installed"), button: t("Install relay…"), tone: "pri" },
          { id: "plan.codex", kind: "switch", label: t("Show Codex plan on Home"), line: t("Shows your Codex plan usage (weekly limit) on Home. Koro asks the Codex CLI (codex app-server) when you open Home; nothing is installed. Codex must be signed in with ChatGPT."), value: s.showCodexPlanInNotch },
        ],
      });
    }
    if (agents !== null) {
      out.push({
        id: "agents", section: "agents", title: t("Agents"),
        line: t("Show other coding agents in the bar. Koro adds its entries to each agent's own config: you see the exact change and where the backup goes before anything is written, and uninstalling removes only what Koro added."),
        fields: agents.length === 0
          ? [{ id: "agents.none", kind: "note", label: t("Koro could not list the agents."), tone: "warn" }]
          : agents.map((a): Field => ({
              id: `agent:${a.id}`, kind: "action", label: a.name,
              line: `${a.approvals ? t("Sessions, and Allow / Deny from the bar") : t("Sessions — approvals stay in the agent")} · ${a.path.split("\n").join(", ")}`,
              button: a.installed ? t("Uninstall…") : t("Install…"),
              tone: a.installed ? "danger" : "pri",
              ...(a.hookReady || a.installed ? {} : { off: t("The relay isn't installed yet. Restart Koro.") }),
            })),
      });
    }
    return out;
  };

  const exposure = (url: string, withKey: boolean): string => {
    switch (urlExposure(url)) {
      case "local": return t("Nothing leaves your PC: the server runs on this computer.");
      case "remote": return t("This address is another machine: what you ask is sent to it.");
      case "remote-http": return withKey
        ? t("Warning: the key would be sent unencrypted (http://) to another machine. Use https://, or a server on this computer.")
        : t("This address is another machine, over plain http: what you ask travels unencrypted.");
      case "invalid": return url.trim() === "" ? "" : t("Not a valid http:// or https:// address.");
    }
  };

  const chatGroups = (s: Settings): FieldGroup[] => {
    const anthropic = keys["anthropic-api-key"] === true;
    const model = MODELS.some((m) => m.id === s.model) ? MODELS : [...MODELS, { id: s.model, name: s.model }];
    const local: Field[] = LOCAL_IDS.flatMap((id): Field[] => {
      const def = LOCAL[id];
      const url = s[def.field];
      const name = id === "custom" ? t(providerDef(id).name) : def.name;
      if (url !== "") {
        const inUse = s.chatProvider === id;
        return [
          { id: `local.use:${id}`, kind: "action", label: name, line: [url, exposure(url, id === "custom" && keys[CUSTOM_SERVER_KEY] === true)].filter((x) => x !== "").join(" · "), button: inUse ? t("In use") : t("Use in chat"), tone: "pri", ...(inUse ? { off: t("In use") } : {}) },
          { id: `local.off:${id}`, kind: "action", label: t("Disconnect"), line: name, button: t("Disconnect"), tone: "danger" },
        ];
      }
      const typed = drafts[id] ?? "";
      const rows: Field[] = [
        { id: `local.url:${id}`, kind: "text", label: name, value: typed, placeholder: def.usual || "https://llm.example.com", ...(exposure(typed || def.usual, false) === "" ? {} : { line: exposure(typed || def.usual, id === "custom" && customKeyDraft !== "") }) },
      ];
      if (id === "custom") rows.push({ id: "local.key", kind: "secret", label: t("API key (optional)"), stored: customKeyDraft !== "" || keys[CUSTOM_SERVER_KEY] === true });
      rows.push({ id: `local.connect:${id}`, kind: "action", label: t("Connect"), line: name, button: connecting === id ? t("Connecting…") : t("Connect"), tone: "pri", ...(connecting === null ? {} : { off: t("Connecting…") }) });
      return rows;
    });
    return [
      {
        id: "claude-api", section: "chat", title: "Claude",
        line: anthropic ? t("Key saved in the {store}.", { store: keyStore() }) : t("No key yet — the chat needs one."),
        fields: [
          { id: "key:anthropic-api-key", kind: "secret", label: t("API key"), stored: anthropic, placeholder: "sk-ant-..." },
          { id: "chat.model", kind: "choice", label: t("Model"), value: s.model, options: model },
        ],
      },
      {
        id: "providers", section: "chat", title: t("Chat providers"),
        line: t("Chat with Google AI, OpenAI, OpenRouter or NVIDIA NIM instead of Claude: add a key here, then click the model name above the chat box to switch provider and model. Keys stay in the system keychain. These providers get no web search and no tools: they can answer, never act on this computer."),
        fields: CLOUD.map((c): Field => {
          const key = providerDef(c.id).key ?? "";
          return { id: `key:${key}`, kind: "secret", label: c.name, line: t("Key from {site}", { site: c.where }), stored: keys[key] === true, placeholder: c.placeholder };
        }),
      },
      {
        id: "local", section: "chat", title: t("Local models"),
        line: t("Chat with a model you run yourself: Ollama or LM Studio (leave the address empty for the usual one on this computer), or any server that speaks the OpenAI API, such as vLLM or llama.cpp. Once connected, pick it above the chat box."),
        fields: local,
      },
    ];
  };

  const enginePart = (part: VoiceEnginePart, label: string, line: string): Field[] => {
    const e = engine[part];
    if (e === undefined) return [];
    if (e.installed) return [{ id: `engine.remove:${part}`, kind: "action", label, line, button: t("Remove"), tone: "danger" }];
    if (!e.available) return [];
    const mb = Math.round(e.downloadBytes / 1_000_000);
    return [{
      id: `engine.get:${part}`, kind: "action", label, line: e.progress === null ? line : t("Downloading… {0} %", { 0: Math.round(e.progress * 100) }),
      button: t("Download ({0} MB)", { 0: mb }), tone: "pri", ...(e.downloading || e.progress !== null ? { off: t("Downloading… {0} %", { 0: Math.round((e.progress ?? 0) * 100) }) } : {}),
    }];
  };

  const voiceGroups = (s: Settings): FieldGroup[] => {
    const v = s.voice;
    const servers = LOCAL_IDS.filter((id) => s[LOCAL[id].field] !== "");
    const brain = servers.includes(v.brain as LocalId) ? v.brain : "";
    if (brain !== brainModels.server) again(loadModels(brain));
    const ids = brainModels.ids.includes(v.brainModel) || v.brainModel === "" ? brainModels.ids : [v.brainModel, ...brainModels.ids];
    const embeds = embedModels.ids.includes(v.embedModel) || v.embedModel === "" ? embedModels.ids : [v.embedModel, ...embedModels.ids];
    const heard = engine.hearing?.installed === true;
    const missing: string[] = [];
    if (brain === "" || v.brainModel === "") missing.push(t("No model server and model are chosen yet: see “{row}” below.", { row: t("Understand free speech with") }));
    if (brain !== "" && v.brainModel !== "" && v.embedModel === "") missing.push(t("No embedding model is chosen yet: see “{row}” below.", { row: t("Embedding model") }));
    if (!heard || v.engine !== "bundled") missing.push(t("The speech engine is not downloaded or not turned on yet: see “{row}” below.", { row: t("Hear free speech") }));
    const serverName = isLocal(v.brain) ? (v.brain === "custom" ? t(providerDef("custom").name) : LOCAL[v.brain].name) : "";
    const hearOptions = hearing.map((m): FieldOption => ({ id: m.id, name: m.server ? `${m.name} · ${serverName}` : `${m.name} · ${Math.round(m.downloadBytes / 1_000_000)} MB` }));
    const followUps = [0, 5, 8, 15].includes(v.followUp) ? [0, 5, 8, 15] : [0, 5, 8, 15, v.followUp];
    const engines = SEARCH_ENGINES.some((e) => e.id === s.searchEngine) ? SEARCH_ENGINES : [...SEARCH_ENGINES, { id: s.searchEngine, name: s.searchEngine }];
    const web = v.webSearch === "brave" || v.webSearch === "anthropic" ? v.webSearch : "browser";
    const webLine = { browser: t("Koro sends nothing: your browser opens on the search."), brave: t("What you ask is sent to Brave Search with your own key, and the results are read on this computer. Koro keeps nothing."), anthropic: t("What you ask and the last few turns are sent to Anthropic, which searches the web. It counts against your Claude plan or key. Koro keeps nothing.") }[web];
    return [
      {
        id: "voice.understand", section: "voice", title: t("Understand free speech with"),
        line: [t("To understand a command, voice needs a model server with a model and an embedding model, and the downloaded speech engine."), ...missing].join(" "),
        fields: [
          ...(heard ? [{ id: "voice.engine", kind: "switch", label: t("Hear free speech"), line: t("Lets a command be said in your own words, not only the sentences Windows was given. The engine and its English model (sherpa-onnx and Moonshine) are downloaded from GitHub when you ask, checked, and run on this computer. The wake phrase stays Windows' own."), value: v.engine === "bundled" } as const] : []),
          ...enginePart("hearing", t("Hear free speech"), heard ? "" : t("Lets a command be said in your own words, not only the sentences Windows was given. The engine and its English model (sherpa-onnx and Moonshine) are downloaded from GitHub when you ask, checked, and run on this computer. The wake phrase stays Windows' own.")),
          ...(hearOptions.length > 0 ? [{
            id: "voice.hearingModel", kind: "choice", label: t("Speech model"),
            line: v.hearingModel === SERVER_HEARS
              ? t("The sound of each sentence is sent to this model's server, on this computer, and nowhere else. It must be a model that takes audio, such as Gemma 4. When it does not answer in time, a downloaded model hears instead.")
              : t("A larger model hears names and accents better, and takes a little longer to write a sentence down. Each is downloaded from GitHub when you ask for it. Parakeet is NVIDIA's (CC BY 4.0)."),
            value: hearOptions.some((o) => o.id === v.hearingModel) ? v.hearingModel : (hearOptions[0]?.id ?? ""), options: hearOptions,
          } as const] : []),
          { id: "voice.followUp", kind: "choice", label: t("Keep listening after a command"), line: t("For a few seconds after a command, another can be said without « OK Koro ». Only with free speech."), value: String(v.followUp), options: followUps.map((n) => ({ id: String(n), name: n === 0 ? t("None") : `${n} s` })) },
          {
            id: "voice.brain", kind: "choice", label: t("Understand free speech with"),
            line: t("A sentence Koro does not know is put to this model, with the tools Koro offers. The model proposes; Koro checks before acting, and never approves a permission. Connect a server in Local models first."),
            value: brain, options: [{ id: "", name: t("None") }, ...servers.map((id) => ({ id, name: id === "custom" ? t(providerDef(id).name) : LOCAL[id].name }))],
          },
          ...(brain !== "" && ids.length > 0 ? [{ id: "voice.brainModel", kind: "choice", label: t("Model"), value: v.brainModel, options: ids.map((id) => ({ id, name: id })) } as const] : []),
          ...(brain !== ""
            ? [embeds.length > 0
                ? { id: "voice.embedModel", kind: "choice", label: t("Embedding model"), line: v.embedModel === "" ? t("Voice needs an embedding model: it is what finds which of Koro's commands a sentence is about. mxbai-embed-large chose best in our measurements.") : t("Finds which of Koro's commands a sentence is closest to, before any model is asked. It runs on the server chosen above."), value: v.embedModel, options: [{ id: "", name: t("None") }, ...embeds.map((id) => ({ id, name: id }))] } as const
                : { id: "voice.noEmbed", kind: "note", label: t("Embedding model"), line: t("This server has no embedding model. You install one on your server yourself: Koro downloads nothing here."), tone: "warn" } as const]
            : []),
          { id: "voice.cloud", kind: "switch", label: t("Use the cloud when needed"), line: t("When the local model cannot handle a request, the sentence and a description of Koro's state are sent to the provider chosen for chat ({provider}). It counts against your plan or key with that provider. Off: nothing is sent to it.", { provider: t(providerDef(s.chatProvider).name) }), value: v.cloud },
        ],
      },
      {
        id: "voice.speaking", section: "voice", title: t("Koro answers out loud"),
        line: t("Koro says what a command did, in a calm voice made on this computer (Supertonic, downloaded from GitHub when you ask). In English, and quiet when Sound is off."),
        fields: [
          ...enginePart("speaking", t("Koro answers out loud"), ""),
          { id: "voice.speaker", kind: "choice", label: t("Voice"), value: v.speaker === "male" ? "male" : "female", options: [{ id: "female", name: t("Female voice") }, { id: "male", name: t("Male voice") }] },
        ],
      },
      {
        id: "voice.web", section: "voice", title: t("Web answers"),
        fields: [
          { id: "voice.webSearch", kind: "choice", label: t("Answered by"), line: webLine, value: web, options: [{ id: "browser", name: t("Nobody: the browser opens") }, { id: "brave", name: "Brave Search" }, { id: "anthropic", name: "Anthropic" }] },
          ...(web === "brave" ? [{ id: `key:${BRAVE_SEARCH_KEY}`, kind: "secret", label: t("Brave Search key"), line: t("Key from {site}", { site: "brave.com/search/api" }), stored: keys[BRAVE_SEARCH_KEY] === true, placeholder: "BSA…" } as const] : []),
          { id: "voice.webAnswers", kind: "switch", label: t("Answer questions from the web"), line: t("A question alone is answered from the web, without being asked to search. Off: the web is used only when you ask for a search."), value: v.webAnswers },
          { id: "searchEngine", kind: "choice", label: t("Search engine"), line: t("Where your browser opens when a search is opened in it."), value: s.searchEngine, options: engines.map((e) => ({ id: e.id, name: e.name })) },
        ],
      },
      {
        id: "voice.debug", section: "voice", title: t("Debugging"),
        fields: [
          { id: "voice.debugLog", kind: "switch", label: t("Keep a voice debug log"), line: t("Writes what you say and everything voice does with it — what it ranked, what the models were asked and answered, what ran — to voice-debug.log on this computer, to find what went wrong. Nothing is sent anywhere. Turning it off deletes the file."), value: v.debugLog },
          { id: "voice.debugFolder", kind: "action", label: t("Open the log's folder"), button: t("Open the log's folder") },
        ],
      },
    ];
  };

  const dictationGroups = (s: Settings): FieldGroup[] => {
    const f = s.flow;
    const chat = providerDef(s.chatProvider);
    const offered = cleanupProviders(s);
    if (f.cleanupProvider !== "" && !offered.some((p) => p.id === f.cleanupProvider)) offered.push(providerDef(f.cleanupProvider));
    const target = t(cleanupTarget(f, s.chatProvider).name);
    const sends = sendsText(f);
    const styles = FLOW_STYLES.map((id): FieldOption => ({ id, name: id === "verbatim" ? t("As said") : id === "sentences" ? t("Sentences") : t("Clean") }));
    const noEngine = engine.hearing !== undefined && !engine.hearing.installed;
    return [
      {
        id: "flow", section: "dictation", title: t("Flow dictation"),
        line: t("Hold a key anywhere, speak, and let go: the words are pasted where your cursor is. Tap it twice to talk hands-free; Esc cancels."),
        fields: [
          ...(!FLOW_HERE ? [{ id: "flow.here", kind: "note", label: t("Flow is only on Windows for now."), tone: "warn" } as const] : []),
          ...(FLOW_HERE && noEngine ? [{ id: "flow.engine", kind: "note", label: t("Flow needs the speech engine: download it in Settings → Voice."), tone: "warn" } as const] : []),
          { id: "flow.enabled", kind: "switch", label: t("Dictate with a key"), value: f.enabled, ...(FLOW_HERE ? {} : { off: t("Flow is only on Windows for now.") }) },
          {
            id: "flow.key", kind: "choice", label: t("Key to hold"),
            line: `${t("Right Alt is AltGr on many keyboard layouts, so it types characters there: pick another key if you use it.")} ${t("Koro looks at key presses on this computer only to know when you press this key, and Esc or another key while you are dictating. Nothing is recorded or stored; only the text is pasted.")}`,
            value: flowKeyName(f.key), options: FLOW_KEYS.map((id) => ({ id, name: FLOW_KEY_LABELS[id] })),
          },
        ],
      },
      {
        id: "flow.cleanup", section: "dictation", title: t("Clean up with a model"),
        line: t("A model removes hesitations and spoken corrections (“at 3, no, at 4” becomes “at 4”) before the words are pasted, or writes them in another language. If it is slow or fails, the words are pasted as heard."),
        fields: [
          { id: "flow.cleanup", kind: "switch", label: t("Clean up with a model"), value: f.cleanup },
          { id: "flow.translateTo", kind: "text", label: t("Translate into"), value: f.translateTo, placeholder: t("Off") },
          { id: "flow.cleanupProvider", kind: "choice", label: t("Ask this provider"), value: f.cleanupProvider, options: [{ id: "", name: t("The chat’s provider ({name})", { name: t(chat.name) }) }, ...offered.map((p) => ({ id: p.id, name: t(p.name) }))] },
          {
            id: "flow.sends", kind: "note", tone: sends ? "warn" : "ok",
            label: sends
              ? t("The words you said, as text and never the audio, are sent to {provider} to be rewritten, with your key or to your server, and nowhere else.", { provider: target })
              : t("Off, nothing is sent anywhere. Turned on, the words you said (text only, never the audio) go to {provider}.", { provider: target }),
          },
        ],
      },
      {
        id: "flow.words", section: "dictation", title: t("Replacements"),
        fields: [
          { id: "flow.replacements", kind: "list", label: t("Replacements"), line: t("Words Koro writes another way: say “cloud code”, get “Claude Code”. Case and hyphens do not matter, and only whole words match."), items: f.replacements, columns: 2, placeholders: [t("You say"), t("Koro writes")] },
          { id: "flow.dictionary", kind: "list", label: t("Dictionary"), line: t("Words spelled your way: names, products, terms. When Koro hears one, it uses your capitals and hyphens."), items: f.dictionary.map((w) => [w]), columns: 1, placeholders: [t("A word or name")] },
          { id: "flow.snippets", kind: "list", label: t("Snippets"), line: t("Say a short phrase, get a whole text: say “my address” and Koro writes your address, alone or in the middle of a sentence. Write \\n where the text needs a line break. A snippet is pasted as written: replacements, the dictionary and styles never change it."), items: f.snippets.map(([a, b]) => [a, showBreaks(b)]), columns: 2, placeholders: [t("Phrase to say"), t("Text to write")] },
          {
            id: "flow.styles", kind: "list", label: t("Styles"),
            line: `${t("How the words are written depends on the app in front when you press the key. As said: only your replacements and dictionary. Clean: without “um” and “uh”, with a capital and a full stop. Sentences: every sentence capitalised and closed.")} ${t("Built in: code editors, terminals and AI chats are As said, mail apps are Sentences, and every other app is Clean. Add a program to choose its style: its name in the Task Manager, such as slack.")}`,
            items: f.styles.map(([app, style]) => [app, flowStyleName(style)]), columns: 2, placeholders: [t("Program name"), ""], second: styles,
          },
        ],
      },
      {
        id: "flow.history", section: "dictation", title: t("History"),
        line: t("The words of each dictation are kept on this computer only, the last 500, as text and never as sound. Turn this off to keep only the numbers of each day."),
        fields: [
          { id: "flow.keepHistory", kind: "switch", label: t("Keep a history of what you dictate"), value: f.keepHistory },
          { id: "flow.clearHistory", kind: "action", label: t("Empty the history"), button: t("Empty the history"), tone: "danger" },
          ...(f.keepHistory && flowEntries.length === 0 ? [{ id: "flow.none", kind: "note" as const, label: t("Nothing dictated yet.") }] : []),
          ...(f.keepHistory ? flowEntries : []).map((e) => ({ id: `flow.copy:${e.at}`, kind: "action" as const, label: [entryTime(e.at), e.app].filter(Boolean).join(" · "), line: e.text.length > 240 ? `${e.text.slice(0, 240)}…` : e.text, button: t("Copy") })),
        ],
      },
      ...(flowStats === null ? [] : [{
        id: "flow.stats", section: "dictation" as const, title: t("Statistics"),
        line: t("The numbers of each day are kept on this computer, even after you empty the history."),
        fields: [
          { id: "flow.stats.dictations", kind: "note" as const, label: t("Dictations today"), line: String(flowStats.today.dictations) },
          { id: "flow.stats.words", kind: "note" as const, label: t("Words today"), line: String(flowStats.today.words) },
          { id: "flow.stats.pace", kind: "note" as const, label: t("Words per minute"), line: String(flowStats.wordsPerMinute) },
          { id: "flow.stats.streak", kind: "note" as const, label: t("Days in a row"), line: String(flowStats.streak) },
        ],
      }]),
    ];
  };

  const generalGroups = (s: Settings): FieldGroup[] => [
    {
      id: "sound", section: "notifications", title: t("Sound"),
      line: t("Drop a file named like one of Koro's sounds (finish.wav, approval.mp3, greet.m4a…) in the sounds folder to replace it, then Reload."),
      fields: [
        { id: "soundEnabled", kind: "switch", label: t("Sound"), value: s.soundEnabled },
        { id: "soundVolume", kind: "number", label: t("Volume"), value: Math.round((s.soundVolume / 0.2) * 100), min: 0, max: 100, step: 5, unit: "%" },
        { id: "sounds.folder", kind: "action", label: t("Open sounds folder"), button: t("Open sounds folder") },
        { id: "sounds.reload", kind: "action", label: t("Reload sounds"), button: t("Reload sounds") },
      ],
    },
  ];

  const shortcutGroups = (s: Settings): FieldGroup[] => {
    const dups = duplicates(activeKeys(s.shortcuts));
    const status = (id: ShortcutId): string => {
      if (dups.has(id)) return t("Used twice");
      const st = report?.actions.find((a) => a.id === id);
      switch (st?.status) {
        case "inUse": return t("In use by another app");
        case "duplicate": return t("Used twice");
        case "invalid": return t("Not a valid shortcut");
        case "typesCharacter": return t("Types “{char}”", { char: st.typed ?? "?" });
        case "unsupported": return t("Not available");
        case "refused": return t("Not set by your desktop");
        default: return "";
      }
    };
    const blocked =
      report?.blocked === "wayland" ? t("Your Wayland desktop doesn't let apps listen for keys outside their own windows. Add the shortcuts in your system's keyboard settings instead, with these commands:")
      : report?.blocked ? t("No display server was found, so global shortcuts are off.")
      : "";
    return [{
      id: "shortcuts", section: "hotkeys", title: t("From anywhere"),
      line: t("Work from any app. Click a shortcut to change it, then press the new keys — Esc cancels, Backspace removes it."),
      fields: [
        ...(blocked === "" ? [] : [{ id: "shortcuts.blocked", kind: "note", label: blocked, tone: "warn" } as const]),
        ...SHORTCUTS.filter((d) => d.ported && PLAIN_SHORTCUTS.includes(d.id)).map((d): Field => {
          const b = effective(d, s.shortcuts);
          const why = b.enabled ? status(d.id) : "";
          return { id: `shortcut:${d.id}`, kind: "keys", label: t(SHORTCUT_TEXT[d.id]), value: b.enabled && b.keys !== "" ? plainKeys(b.keys) : "", ...(why === "" ? {} : { line: why }) };
        }),
        { id: "shortcuts.reset", kind: "action", label: t("Reset to defaults"), button: t("Reset to defaults") },
      ],
    }];
  };

  // ---------------------------------------------------------------- the asks
  const review = async (id: string, title: string, install: boolean, preview: () => Promise<HookPreview | { diff: string; backup: string; fingerprint: string }>, apply: (fingerprint: string) => Promise<string | null>, words: { text: string; done: (backup: string) => string }, after?: Pending["after"]): Promise<AskResult> => {
    let plan;
    try {
      plan = await preview();
      // Outside the app nothing answers: there is nothing to show, so nothing to write.
      if (plan == null) throw new Error(t("Not available"));
    } catch (err) {
      // An unreadable or invalid file stops here rather than being treated as empty and written over.
      say(id, errorText(err), "err");
      tell();
      return no(errorText(err));
    }
    pending = {
      review: {
        id, title, text: words.text, lines: diffLines(plan.diff),
        backup: plan.backup === "" ? t("No existing file — nothing to back up.") : t("Backup → {path}", { path: plan.backup.split("\n").join(", ") }),
        button: install ? t("Back up and write") : t("Back up and remove"), danger: !install,
      },
      apply: () => apply(plan.fingerprint),
      done: words.done,
      ...(after === undefined ? {} : { after }),
    };
    note = null;
    tell();
    return ok;
  };

  const hooksDone = (backup: string): string => backup
    ? t("Done. Previous settings saved as {backup}. Open a new Claude Code session to finish connecting.", { backup })
    : t("Done. Open a new Claude Code session to finish connecting.");
  const relayDone = (backup: string): string => backup
    ? t("Done. Previous settings saved as {backup}. The numbers appear after the next reply of a Claude Code session.", { backup })
    : t("Done. The numbers appear after the next reply of a Claude Code session.");
  const statusLine = (id: string, install: boolean, after?: Pending["after"]): Promise<AskResult> =>
    review(id, t("Plan usage"), install, () => Bridge.statusLinePreview(install), (fp) => Bridge.statusLineApply(install, fp), {
      text: install ? t("This is exactly what will change: only the status line. If you already have one it keeps working, Koro's relay runs it for you.") : t("This puts your previous status line back, or removes the entry if there was none."),
      done: relayDone,
    }, after);

  const confirm = async (keep: Keep): Promise<AskResult> => {
    const now = pending;
    if (now === null) return no(t("Not available"));
    try {
      const backup = await now.apply();
      pending = null;
      say(now.review.id, now.done(backup ?? ""), "ok");
      await now.after?.(keep);
      again(loadHooks());
      return ok;
    } catch (err) {
      say(now.review.id, t("Could not write: {error}", { error: errorText(err) }), "err");
      tell();
      return no(errorText(err));
    }
  };

  const setSecret = async (id: string, value: string): Promise<AskResult> => {
    const name = id.slice("key:".length);
    const kept = new Set(["anthropic-api-key", "github-token", BRAVE_SEARCH_KEY, ...CLOUD.map((c) => providerDef(c.id).key ?? "")]);
    if (!kept.has(name)) return no(t("Not available"));
    try {
      if (value.trim() === "") {
        await Bridge.secretClear(name);
        keys[name] = false;
        say(id, t("Key removed."), "ok");
      } else {
        await Bridge.secretSet(name, value.trim());
        keys[name] = true;
        say(id, t("Saved. It never touches disk."), "ok");
      }
      tell();
      return ok;
    } catch (err) {
      const text = value.trim() === "" ? t("Could not remove: {error}", { error: errorText(err) }) : t("Could not save: {error}", { error: errorText(err) });
      say(id, text, "err");
      tell();
      return no(text);
    }
  };

  const connect = async (id: LocalId, s: Settings, keep: Keep): Promise<AskResult> => {
    const def = LOCAL[id];
    const typed = drafts[id] ?? "";
    connecting = id;
    note = null;
    tell();
    try {
      if (id === "custom" && customKeyDraft !== "") {
        // Kept with this address: the key is only ever sent there.
        await Bridge.localSetKey(typed || def.usual, customKeyDraft);
        customKeyDraft = "";
        keys[CUSTOM_SERVER_KEY] = true;
      }
      const server = await Bridge.localConnect(id, typed);
      if (server.models.length === 0) {
        say(`local.connect:${id}`, t("No models yet. Download one in {name} first.", { name: id === "custom" ? t(providerDef(id).name) : def.name }), "err");
        return no(t("No models yet. Download one in {name} first.", { name: def.name }));
      }
      delete drafts[id];
      const model = server.models.includes(s.chatModels[id] ?? "") ? null : server.models[0];
      return await keep({ set: [{ path: def.field, value: server.url }, ...(model == null ? [] : [{ path: `chatModels.${id}`, value: model }])] });
    } catch (err) {
      say(`local.connect:${id}`, errorText(err), "err");
      return no(errorText(err));
    } finally {
      connecting = null;
      tell();
    }
  };

  const field = async (id: string, value: unknown, s: Settings, keep: Keep): Promise<AskResult> => {
    const set = (path: string, v: unknown): Promise<AskResult> => keep({ set: [{ path, value: v }] });
    const bool = typeof value === "boolean" ? value : null;
    const str = typeof value === "string" ? value : null;
    if (id.startsWith("local.url:")) {
      const which = id.slice("local.url:".length);
      if (!isLocal(which) || str === null) return no(t("Not available"));
      drafts[which] = str.trim();
      tell();
      return ok;
    }
    if (id.startsWith("shortcut:")) {
      const action = id.slice("shortcut:".length) as ShortcutId;
      const d = SHORTCUTS.find((x) => x.id === action);
      if (d === undefined || !PLAIN_SHORTCUTS.includes(action) || str === null) return no(t("Not available"));
      if (str === "") return keep({ set: [{ path: `shortcuts.${action}`, value: { keys: "", enabled: false } }] });
      const keys2 = appKeys(str);
      if (keys2 === null) {
        say(id, str.split("+").length < 2 ? t("Hold Ctrl, Alt or the Windows key with it.") : t("Not a valid shortcut"), "warn");
        tell();
        return no(t("Not a valid shortcut"));
      }
      note = null;
      return keep({ set: [{ path: `shortcuts.${action}`, value: { keys: keys2, enabled: true } }] });
    }
    switch (id) {
      case "plan.claude":
        if (bool === null) break;
        if (!bool) return set("showPlanInNotch", false);
        if (hooks?.planRelayInstalled === true) return set("showPlanInNotch", true);
        // On before the relay is in: the relay is installed first, and the switch stays on once that is confirmed.
        return statusLine("plan.relay", true, (k) => k({ set: [{ path: "showPlanInNotch", value: true }, { path: "planRelayInstalled", value: true }] }));
      case "plan.codex":
        return bool === null ? no(t("Not available")) : set("showCodexPlanInNotch", bool);
      case "chat.model":
        return str === null ? no(t("Not available")) : set("model", str);
      case "voice.engine":
        return bool === null ? no(t("Not available")) : set("voice.engine", bool ? "bundled" : "system");
      case "voice.hearingModel":
        if (str === null || !hearing.some((m) => m.id === str)) break;
        return set("voice.hearingModel", str);
      case "voice.followUp": {
        const n = Number(str);
        return Number.isInteger(n) && n >= 0 && n <= 60 ? set("voice.followUp", n) : no(t("Not available"));
      }
      case "voice.brain":
        if (str === null || (str !== "" && !(isLocal(str) && s[LOCAL[str].field] !== ""))) break;
        // Another server has other models: neither choice is carried over.
        return keep({ set: [{ path: "voice.brain", value: str }, { path: "voice.brainModel", value: "" }, { path: "voice.embedModel", value: "" }] });
      case "voice.brainModel":
      case "voice.embedModel":
        return str === null ? no(t("Not available")) : set(id, str);
      case "voice.cloud":
      case "voice.webAnswers":
        return bool === null ? no(t("Not available")) : set(id, bool);
      case "voice.debugLog":
        if (bool === null) break;
        // Off deletes what was written: what was said is kept only while this is on.
        if (!bool) void Bridge.voiceDebugClear();
        return set(id, bool);
      case "voice.speaker":
        return str === "male" || str === "female" ? set(id, str) : no(t("Not available"));
      case "voice.webSearch":
        return str === "browser" || str === "brave" || str === "anthropic" ? set(id, str) : no(t("Not available"));
      case "searchEngine":
        return str === null ? no(t("Not available")) : set(id, str);
      case "github.on": {
        if (bool === null) return no(t("Not available"));
        const others = s.activeIntegrations.filter((one) => one !== "integration_github");
        return set("activeIntegrations", bool ? [...others, "integration_github"] : others);
      }
      case "recap.enabled":
        if (bool === null) return no(t("Not available"));
        await Bridge.recapSetEnabled(bool);
        await loadRecap().catch(() => undefined);
        tell();
        return ok;
      case "flow.enabled":
      case "flow.cleanup":
      case "flow.keepHistory":
        return bool === null ? no(t("Not available")) : set(id, bool);
      case "flow.key":
        return str !== null && (FLOW_KEYS as readonly string[]).includes(str) ? set(id, str) : no(t("Not available"));
      case "flow.translateTo":
        return str === null ? no(t("Not available")) : set(id, str.trim().slice(0, MAX_LANGUAGE));
      case "flow.cleanupProvider":
        return str === null ? no(t("Not available")) : set(id, str);
      case "flow.replacements":
      case "flow.dictionary":
      case "flow.snippets":
      case "flow.styles": {
        const list = flowList(id.slice("flow.".length) as "replacements", value);
        return list === null ? no(t("Not available")) : set(id, list);
      }
      case "soundEnabled":
        return bool === null ? no(t("Not available")) : set(id, bool);
      case "soundVolume":
        return typeof value === "number" ? set(id, Math.max(0, Math.min(100, value)) * 0.002) : no(t("Not available"));
      default:
        break;
    }
    return no(t("Not available"));
  };

  const action = async (id: string, s: Settings, keep: Keep): Promise<AskResult> => {
    if (id.startsWith("flow.copy:")) {
      const entry = flowEntries.find((e) => `flow.copy:${e.at}` === id);
      if (entry === undefined || typeof navigator === "undefined" || !navigator.clipboard) return no(t("Not available"));
      const copied = await navigator.clipboard.writeText(entry.text).then(() => true, () => false);
      if (!copied) return no(t("Not available"));
      say(id, t("Copied"), "ok");
      tell();
      return ok;
    }
    if (id.startsWith("agent:")) {
      const a = agents?.find((x) => x.id === id.slice("agent:".length));
      if (a === undefined) return no(t("Koro could not list the agents."));
      const install = !a.installed;
      return review(id, a.name, install, () => Bridge.agentHooksPreview(a.id, install), (fp) => Bridge.agentHooksApply(a.id, install, fp), {
        text: install ? t("This is exactly what changes for {name}. Nothing else is touched.", { name: a.name }) : t("This removes Koro's entries only. Everything else stays."),
        done: (backups) => `${backups ? t("Done. Previous version saved as {paths}.", { paths: backups.split("\n").join(", ") }) : t("Done.")}${install && a.note ? ` ${a.note}` : ""}`,
      });
    }
    if (id.startsWith("local.")) {
      const [kind, which = ""] = id.slice("local.".length).split(":");
      if (!isLocal(which)) return no(t("Not available"));
      if (kind === "connect") return connect(which, s, keep);
      if (kind === "use") return keep({ set: [{ path: "chatProvider", value: which }] });
      if (kind === "off") {
        if (which === "custom") {
          await Bridge.secretClear(CUSTOM_SERVER_KEY).catch(() => undefined);
          keys[CUSTOM_SERVER_KEY] = false;
        }
        return keep({ set: [{ path: LOCAL[which].field, value: "" }, ...(s.chatProvider === which ? [{ path: "chatProvider", value: "anthropic" }] : [])] });
      }
    }
    if (id.startsWith("engine.")) {
      const [kind, part] = id.slice("engine.".length).split(":");
      if (part !== "hearing" && part !== "speaking") return no(t("Not available"));
      if (kind === "get") {
        engine[part] = { ...(engine[part] ?? { installed: false, available: true, downloadBytes: 0, downloading: true }), downloading: true, progress: 0 };
        void Bridge.voiceEngineInstall(part);
        tell();
        return ok;
      }
      if (kind === "remove") {
        await keep({ set: [part === "hearing" ? { path: "voice.engine", value: "system" } : { path: "voice.speak", value: false }] });
        await Bridge.voiceEngineRemove(part);
        again(Promise.all([loadEngine(part), loadHearing()]));
        return ok;
      }
    }
    switch (id) {
      case "claude.connect":
      case "claude.disconnect": {
        const install = id === "claude.connect";
        return review(id, "Claude Code", install, () => Bridge.hooksPreview(install), (fp) => Bridge.hooksApply(install, fp), {
          text: install ? t("This is exactly what will change in your settings.json. Everything else in the file is left untouched.") : t("This removes Koro's entries only. Everything else stays."),
          done: hooksDone,
        });
      }
      case "plan.relay": {
        const install = hooks?.planRelayInstalled !== true;
        return statusLine(id, install, install ? (k) => k({ set: [{ path: "planRelayInstalled", value: true }] }) : (k) => k({ set: [{ path: "planRelayInstalled", value: false }, { path: "showPlanInNotch", value: false }] }));
      }
      case "voice.debugFolder":
        void Bridge.voiceDebugReveal();
        return ok;
      case "flow.clearHistory":
        await Bridge.flowHistoryClear();
        await loadFlow().catch(() => undefined);
        say(id, t("History cleared."), "ok");
        tell();
        return ok;
      case "sounds.folder":
        void Bridge.revealSoundsFolder();
        return ok;
      case "sounds.reload": {
        await Bridge.reloadSounds();
        const own = (await Bridge.customSounds(SOUND_NAMES)) ?? [];
        say(id, own.length > 0 ? t("{0} custom", { 0: own.length }) : t("Done."), "ok");
        tell();
        return ok;
      }
      case "shortcuts.reset":
        note = null;
        return keep({ set: [{ path: "shortcuts", value: {} satisfies Bindings }] });
      default:
        return no(t("Not available"));
    }
  };

  const integrationGroups = (s: Settings): FieldGroup[] => [
    {
      id: "github", section: "integrations", title: "GitHub",
      line: t("Koro reads your pull requests, their checks and your activity from GitHub. The token is kept in the system's credential store."),
      fields: [
        { id: "github.on", kind: "switch", label: t("Show my reviews and builds"), value: s.activeIntegrations.includes("integration_github") },
        { id: "key:github-token", kind: "secret", label: t("Personal access token"), line: t("Key from {site}", { site: "github.com/settings/tokens" }), stored: keys["github-token"] === true, placeholder: "github_pat_..." },
      ],
    },
  ];

  return {
    areas(raw) {
      const s = full(raw);
      return {
        groups: [...integrationGroups(s), ...generalGroups(s), ...agentsGroups(s), ...chatGroups(s), ...voiceGroups(s), ...dictationGroups(s), ...shortcutGroups(s), ...aboutGroups()],
        ...(pending === null ? {} : { review: pending.review }),
        ...(note === null ? {} : { fieldNote: note }),
      };
    },

    ask(ask: Ask, raw, keep) {
      const s = full(raw);
      switch (ask.type) {
        case "set-secret":
          if (ask.id === "local.key") {
            customKeyDraft = ask.value.trim();
            tell();
            return Promise.resolve(ok);
          }
          return setSecret(ask.id, ask.value);
        case "set-field":
          return field(ask.id, ask.value, s, keep);
        case "field-action":
          if (ask.cancel === true) {
            pending = null;
            tell();
            return Promise.resolve(ok);
          }
          if (ask.confirm === true) return pending !== null && pending.review.id === ask.id ? confirm(keep) : Promise.resolve(no(t("Not available")));
          return action(ask.id, s, keep);
        default:
          return null;
      }
    },

    follow(changed) {
      tell = changed;
      let stopped = false;
      const offs: Array<() => void> = [];
      const listen = (p: Promise<() => void>): void => {
        void p.then((off) => (stopped ? off() : offs.push(off)));
      };
      listen(onEvent<{ part: VoiceEnginePart; done: number; installed: boolean; error: string | null }>("voice-engine", (p) => {
        const now = engine[p.part];
        if (p.installed || p.error !== null) {
          if (p.error !== null) say(`engine.get:${p.part}`, t("The download failed. Try again."), "err");
          again(Promise.all([loadEngine(p.part), loadHearing()]));
          return;
        }
        if (now !== undefined) now.progress = p.done;
        tell();
      }));
      listen(onEvent<ShortcutsReport>("shortcuts-status", (fresh) => {
        report = fresh;
        tell();
      }));
      again(Promise.all([
        loadHooks(), loadKeys(), loadEngine("hearing"), loadEngine("speaking"), loadHearing(),
        Bridge.shortcutsStatus().then((r) => (report = r)),
        Bridge.boot().then((b) => (version = b?.version ?? ""), () => undefined),
        loadFlow(),
        loadRecap(),
      ]));
      return () => {
        stopped = true;
        tell = () => undefined;
        for (const off of offs.splice(0)) off();
      };
    },
  };
}

/** How many of the last dictations Settings shows. */
const SHOWN_ENTRIES = 20;

/** When a dictation was: the time today, else the day and the time. */
function entryTime(at: number): string {
  const d = new Date(at);
  const clock = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? clock : `${dayMonth(d.getMonth(), d.getDate())}, ${clock}`;
}

/** Where the keys are kept on this system. */
function keyStore(): string {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("Windows") ? "Windows Credential Manager" : "Secret Service (GNOME Keyring, KWallet)";
}
