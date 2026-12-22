// The real port: Koro's own commands and events, through the page's bridge.
// Both commands refuse a window that is not a shell, and say so by giving null.

import { Bridge, onDragDrop, onEvent, type BootInfo, type ChatEdit, type ShownConversation } from "../core/bridge";
import { diffOfSaved, type SavedEdit } from "../core/diff";
import { MAX_DIFF_LINES, MAX_DIFF_TEXT } from "../contract/index";
import type { ChatChoice, FileChange, HostPort, ReadChat, SettingsChange, Shot } from "./port";

type Settings = BootInfo["settings"];

const readSettings = async (): Promise<Settings | null> => (await Bridge.boot())?.settings ?? null;

/** The settings with a change in them, nothing else touched. */
export const withChange = (settings: Settings, change: SettingsChange): Settings => withPaths(withNamed(settings, change), change.set ?? []);

/** Sets each path to its value, copying the objects on the way. */
const withPaths = (settings: Settings, set: readonly { readonly path: string; readonly value: unknown }[]): Settings => {
  let out: object = settings;
  for (const { path, value } of set) {
    const keys = path.split(".");
    const put = (box: object, i: number): object => {
      const key = keys[i] as string;
      if (i === keys.length - 1) return { ...box, [key]: value };
      const inner: unknown = (box as Readonly<Record<string, unknown>>)[key];
      return { ...box, [key]: put(inner !== null && typeof inner === "object" && !Array.isArray(inner) ? inner : {}, i + 1) };
    };
    out = put(out, 0);
  }
  return out as Settings;
};

const withNamed = (settings: Settings, change: SettingsChange): Settings => ({
  ...settings,
  ...(change.plain ? { plain: { ...settings.plain, ...change.plain, bar: { ...settings.plain.bar, ...change.plain.bar } } } : {}),
  ...(change.voiceOff ? { voice: { ...settings.voice, enabled: false } } : {}),
  ...(change.voiceOn ? { voice: { ...settings.voice, enabled: true } } : {}),
  ...(change.chat ? withAnswerer(settings, change.chat) : {}),
  ...(change.claude?.dir === undefined ? {} : { claudeCodeDir: change.claude.dir }),
  ...(change.claude?.effort === undefined ? {} : { claudeCodeEffort: change.claude.effort }),
  ...(change.claude?.mode === undefined ? {} : { claudeCodeMode: change.claude.mode }),
  ...(change.app ?? {}),
  ...(change.speak === undefined ? {} : { voice: { ...settings.voice, ...(change.voiceOff ? { enabled: false } : {}), speak: change.speak } }),
  ...(change.spotify === undefined
    ? {}
    : { activeIntegrations: change.spotify ? [...new Set([...settings.activeIntegrations, "integration_spotify"])] : settings.activeIntegrations.filter((one) => one !== "integration_spotify") }),
});

/** Who answers: the model is kept where the settings keep that provider's; only Claude Code works in a folder. */
const withAnswerer = (settings: Settings, { provider, model, dir }: ChatChoice): Partial<Settings> => ({
  chatProvider: provider as Settings["chatProvider"],
  ...(model === "" ? {} : provider === "anthropic" ? { model } : { chatModels: { ...settings.chatModels, [provider]: model } }),
  ...(provider === "claudecode" ? { claudeCodeDir: dir } : {}),
});

/** A file edit as a tool asked for it, as its changed lines; null when it changed nothing. */
export const changeOf = (edit: SavedEdit): FileChange | null => {
  const diff = diffOfSaved(edit);
  if (diff === null) return null;
  const lines = diff.hunks.flatMap((hunk) => hunk.lines);
  return {
    path: diff.path,
    add: diff.added,
    del: diff.removed,
    isNew: diff.isNewFile,
    rows: lines.slice(0, MAX_DIFF_LINES).map((line) => ({
      sign: line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " ",
      line: Math.max(0, line.kind === "removed" ? line.origLine : line.newLine),
      text: line.text.slice(0, MAX_DIFF_TEXT),
    })),
    cut: diff.tooLarge || lines.length > MAX_DIFF_LINES,
  };
};
const changesOf = (edits: readonly SavedEdit[] | undefined): FileChange[] => (edits ?? []).map(changeOf).filter((one) => one !== null);
const timeOf = (text: string): number => {
  const at = Date.parse(text);
  return Number.isFinite(at) ? at : 0;
};

/** A conversation as `conversation_read` gives it, with its edits as diffs. */
export const readOf = ({ detail, turns, ...saved }: ShownConversation): ReadChat => ({
  ...saved,
  turns: turns.map(({ role, content, edits }) => ({ role, content, changes: changesOf(edits) })),
  facts: detail && {
    session: detail.session,
    branch: detail.branch,
    model: detail.model,
    startedAt: timeOf(detail.started),
    steps: detail.steps.map((step) => ({ id: step.id, tool: step.tool, what: step.what, at: timeOf(step.at), ended: step.ended === "" ? null : timeOf(step.ended), failed: step.failed })),
    changes: detail.files.flatMap((edit) => changesOf([edit]).map((one) => ({ ...one, step: edit.step }))),
  },
});

const stopper = (off: () => unknown) => (): void => {
  try {
    // Stopping is async in Tauri; a failure to stop is not worth a crash.
    void Promise.resolve(off()).catch(() => {});
  } catch {
    // Already stopped.
  }
};

export const realPort = (): HostPort => ({
  sessions: () => Bridge.kernelSessions(),
  requests: () => Bridge.kernelRequests(),
  settings: {
    read: readSettings,
    // Read again just before: Koro's window may have changed another setting since.
    save: async (change) => {
      const now = await readSettings();
      if (now !== null) await Bridge.saveSettings(withChange(now, change));
    },
  },
  chat: {
    // Words, and a file of Koro's inbox when the shelf holds one for them; never a window.
    send: (text, file) => Bridge.chatSend(text, file ? { kind: "file", name: file.name, path: file.path } : null),
    stop: async () => void (await Bridge.chatStop()),
    reset: async () => void (await Bridge.chatReset()),
    conversations: () => Bridge.conversationsList(),
    read: async (id) => readOf(await Bridge.conversationRead(id)),
    live: async (handler) => {
      const offs = await Promise.all([
        onEvent<string>("chat-delta", (text) => {
          if (typeof text === "string" && text !== "") handler({ text });
        }),
        onEvent<ChatEdit>("chat-edit", (edit) => {
          const change = changeOf(edit);
          if (change !== null) handler({ change });
        }),
      ]);
      return () => offs.forEach((off) => stopper(off)());
    },
    remove: async (id) => void (await Bridge.conversationDelete(id)),
    models: (provider) => Bridge.chatModels(provider),
    pulls: (id) => Bridge.conversationPulls(id),
    pickFolder: async () => (await Bridge.pickFolder()) ?? null,
    openSession: async (session, dir) => (await Bridge.openSession(session, dir)) === true,
    openUrl: async (url) => void (await Bridge.openUrl(url)),
    open: (id) => Bridge.conversationOpen(id),
    confirm: (title, change, action) => Bridge.confirmAsk(title, change, action),
  },
  confirm: (title, change, action) => Bridge.confirmAsk(title, change, action),
  monitors: () => Bridge.listMonitors(),
  music: {
    follow: async (handler) => stopper(await onEvent<unknown>("spotify", handler)),
    artwork: async (handler) => stopper(await onEvent<unknown>("spotify-artwork", handler)),
    refresh: () => Bridge.spotifyRefresh(),
    control: async (action) => (await Bridge.spotifyControl(action)) === true,
  },
  shelf: {
    // The page's own drop handling: on Windows it hands the files to Rust, which answers with their paths.
    drops: async (handler) =>
      stopper(
        await onDragDrop((event) => {
          if (event.type === "drop") handler(event.paths ?? []);
        }),
      ),
    take: (path) => Bridge.ingestFile(path),
    remove: async (path) => void (await Bridge.inboxRemove(path)),
    open: async (path) => void (await Bridge.inboxOpen(path)),
    captures: {
      taken: async (handler) => stopper(await onEvent<Shot>("capture-taken", handler)),
      paste: (path) => Bridge.captureDo("capture_paste", path),
      copy: (path) => Bridge.captureDo("capture_copy", path),
      draw: (path) => Bridge.captureDo("capture_open", path),
      keep: (path) => Bridge.captureKeep(path),
      discard: async (path) => void (await Bridge.captureDiscard(path)),
    },
  },
  cursor: async (handler) => stopper(await onEvent<unknown>("cursor", handler)),
  follow: async (event, handler) => {
    return stopper(await onEvent<unknown>(event, handler));
  },
});
