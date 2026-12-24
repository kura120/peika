// What the host reads from the app, as a small port, so a test or a development
// page can give it a fake. The real one is `real.ts`. Nothing here answers a
// request: the port can read the two tables and follow their events, read and
// save the settings a theme draws by, and send a question to the chat, and that
// is all.

import type { Ask, AskResult, DiffRow, FieldGroup, FieldNote, FieldReview, RequestInfo, SessionRow } from "../contract/index";

/**
 * The app's own rows of Settings (prefs.groups): what they are for the settings
 * of now, and what their asks do. Made outside the host (src/plain-settings.ts),
 * where the keys, the agents' files and the servers are reached.
 */
export interface FieldsSource {
  areas(settings: unknown): { readonly groups: readonly FieldGroup[]; readonly review?: FieldReview; readonly fieldNote?: FieldNote };
  /** Done here, saving through `keep`; null when the ask is not about a row. */
  ask(ask: Ask, settings: unknown, keep: (change: SettingsChange) => Promise<AskResult>): Promise<AskResult> | null;
  /** Calls back when something beside the file changed (a key kept, a hook written); returns the stop. */
  follow(changed: () => void): () => void;
}

/** The kernel's table of sessions, as `kernel_sessions` and the event `kernel-sessions` give it. */
export interface SessionsPayload {
  readonly version: number;
  readonly revision: number;
  readonly sessions: readonly SessionRow[];
}

/** The kernel's queue of requests, as `kernel_requests` and the event `kernel-requests` give it. */
export interface RequestsPayload {
  readonly version: number;
  readonly revision: number;
  readonly requests: readonly RequestInfo[];
}

/** One window of a plan: how much is used, 0 to 100, and when it resets (ms since 1970). */
export interface PlanWindowNumbers {
  readonly usedPct: number;
  /** Null when the tool did not say. */
  readonly resetsAt: number | null;
}

export interface PlanNumbers {
  /** When they were read (epoch ms): the newer of Claude's two sources wins. */
  readonly updatedAt?: number;
  readonly fiveHour?: PlanWindowNumbers;
  readonly sevenDay?: PlanWindowNumbers;
}

/** The session history, as recap.rs hands it over (times in Unix seconds). */
export interface HappenedFacts {
  readonly turns: readonly { readonly agent: string; readonly project: string; readonly end: number; readonly filesChanged: number; readonly commandsRun: number }[];
  readonly decisions: readonly { readonly agent: string; readonly date: number; readonly decision: string }[];
  readonly prefs: { readonly enabled: boolean; readonly hideProjects: boolean };
}

/** The card's sentences in the page's language, with `{agent}`, `{project}`, `{details}` and `{n}` to fill. */
export interface HappenedWords {
  readonly off: string;
  readonly unread: string;
  readonly done: string;
  readonly doneIn: string;
  readonly doneDetails: string;
  readonly doneInDetails: string;
  readonly files: string;
  readonly commands: string;
  readonly approved: string;
  readonly denied: string;
  readonly agent: string;
  readonly you: string;
  readonly undo: string;
}

/** What happened (happened.ts). Read outside the host (src/plain-happened.ts). */
export interface HappenedPort {
  /** The history from `since` (Unix seconds) on; null when it cannot be read. */
  read(since: number): Promise<HappenedFacts | null>;
  /** Calls back when it changes; returns the stop. */
  follow(handler: () => void): Promise<() => void>;
  /** Calls back each time Home opens; returns the stop. */
  opened(handler: () => void): () => void;
  /** An agent's name; null for one this build does not know. */
  agentName(id: string): string | null;
  words(): HappenedWords;
}

/** Plan use (usage.ts). Read outside the host (src/plain-usage.ts), from what the two tools say. */
export interface UsagePort {
  /** Claude's last numbers as Koro kept them; null when there are none. */
  claude(): Promise<PlanNumbers | null>;
  /** Calls back when they change; returns the stop. */
  follow(handler: (numbers: PlanNumbers | null) => void): Promise<() => void>;
  /** Asks Claude Code for its limits: "failed" when it could not say, null when it was not asked (paused). */
  claudeAsk(): Promise<PlanNumbers | "failed" | null>;
  /** Asks the Codex CLI for its limits; null when it did not say. */
  codex(): Promise<PlanNumbers | null>;
  /** Calls back each time Home opens; returns the stop. */
  opened(handler: () => void): () => void;
  /** Why there is no number, in the page's language; without it, English. */
  words?(): PlanWords;
}

/** What the card says with no number: the switches are off, or a tool has not said yet. */
export interface PlanWords {
  readonly off: string;
  readonly claude: string;
  /** Claude Code was asked and could not say. */
  readonly claudeFailed: string;
  readonly codex: string;
}

/** The `plain` part of the settings: what the Plain theme keeps. */
export interface PlainSettings {
  readonly quiet: boolean;
  readonly mode: string;
  readonly motion: string;
  readonly look: string;
  /** The bar's choices the user changed, by part. */
  readonly bar: Readonly<Record<string, string>>;
  readonly shrinkAfter: number;
  readonly statusChip: string;
  readonly foldAfter: number;
}

/** What to change; everything else stays as it is, and the bar's choices are added to the ones kept. */
export interface SettingsChange {
  readonly plain?: Partial<PlainSettings>;
  readonly voiceOff?: true;
  /** Turning the voice on gives the microphone: only after the user's click on Koro's own toast (host.ts `set-voice`). */
  readonly voiceOn?: true;
  /** Who answers the chat from now on. */
  readonly chat?: ChatChoice;
  /** Claude Code's own options, as the settings write them. */
  readonly claude?: ClaudeChoice;
  /** The app's own settings, under their names in the file. */
  readonly app?: { readonly autostart?: boolean; readonly quietWhenBusy?: boolean; readonly screen?: string; readonly language?: string };
  /** Koro says what a command did, out loud. */
  readonly speak?: boolean;
  /** The Spotify integration on or off. */
  readonly spotify?: boolean;
  /** Any other setting, by its path in the file ("voice.followUp"), set to a value; applied last. */
  readonly set?: readonly { readonly path: string; readonly value: unknown }[];
}

/** An empty `dir` is no folder; an empty `effort` leaves it to Claude Code. */
export interface ClaudeChoice {
  readonly dir?: string;
  readonly effort?: string;
  readonly mode?: string;
}

/** Who a saved conversation was with, and where it works (a folder, or empty). */
export interface ChatChoice {
  readonly provider: string;
  readonly model: string;
  readonly dir: string;
}

/** A change to a file: its full path, the counts, and its changed lines with the ones around them. */
export interface FileChange {
  readonly path: string;
  readonly add: number;
  readonly del: number;
  readonly isNew: boolean;
  readonly rows: readonly DiffRow[];
  /** There is more than `rows` shows. */
  readonly cut: boolean;
}

/** A saved conversation, opened. */
export interface SavedChat extends ChatChoice {
  readonly title: string;
  readonly turns: readonly { readonly role: string; readonly content: string; readonly changes?: readonly FileChange[] }[];
}

/** A tool an agent used. Times are in ms since 1970; `ended` is null while it runs. */
export interface SessionStep {
  readonly id: string;
  readonly tool: string;
  readonly what: string;
  readonly at: number;
  readonly ended: number | null;
  readonly failed: boolean;
}

/** What a conversation's agent session is and does. */
export interface SessionFacts {
  readonly session: string;
  readonly branch: string;
  readonly model: string;
  readonly startedAt: number;
  /** The last ones, oldest first. */
  readonly steps: readonly SessionStep[];
  /** Oldest first; `step` is the step that made it. */
  readonly changes: readonly (FileChange & { readonly step: string })[];
}

export interface ReadChat extends SavedChat {
  readonly facts: SessionFacts | null;
}

/** The pull requests of a conversation's folder, and its branches without one. */
export interface Pulls {
  readonly remote: readonly { readonly number: number; readonly title: string; readonly branch: string; readonly url: string; readonly draft: boolean }[];
  readonly local: readonly { readonly branch: string; readonly pushed: boolean; readonly current: boolean }[];
}

/** An answer as it comes: the whole text so far, or a file changed on the way. */
export type LiveAnswer = { readonly text: string } | { readonly change: FileChange };

/** The chat, through Koro's guarded commands. */
export interface ChatPort {
  /** One question to whoever the settings say, with a file of Koro's when one is held; the whole answer. Rejects with the reason, in words. */
  send(text: string, file?: { readonly name: string; readonly path: string }): Promise<{ readonly text: string; readonly conversationId?: string | null }>;
  /** Follows the answer that is being written. Resolves to the function that stops following. */
  live(handler: (part: LiveAnswer) => void): Promise<() => void>;
  /** Ends a Claude Code answer under way. */
  stop(): Promise<void>;
  /** The next question starts a new conversation. */
  reset(): Promise<void>;
  /** The saved conversations, newest first; null when the app did not answer. */
  conversations(): Promise<unknown>;
  /** A saved conversation to read: nothing is opened, sent or changed. Rejects with the reason. */
  read(id: string): Promise<ReadChat>;
  /** The chat carries on from a saved one. Rejects with the reason. */
  open(id: string): Promise<SavedChat>;
  /** Forgets a conversation Koro keeps. */
  remove(id: string): Promise<void>;
  /** The models a provider offers. Rejects with the reason. */
  models(provider: string): Promise<readonly { readonly id: string; readonly label: string }[]>;
  /** For the folder of this conversation. Rejects with the reason. */
  pulls(id: string): Promise<Pulls>;
  /** Windows' own folder dialog; null when the user chose none. */
  pickFolder(): Promise<string | null>;
  /** Brings forward the window a session runs in, or opens its folder. */
  openSession(session: string, dir: string | null): Promise<boolean>;
  /** Opens a web address in the browser. */
  openUrl(url: string): Promise<void>;
  /** The user's click on a toast Koro draws itself: true for that click only. */
  confirm(title: string, change: string, action: string): Promise<boolean>;
}

export interface SettingsPort {
  /** All of Koro's settings now; null when the app did not answer. Never throws. */
  read(): Promise<unknown>;
  /** Saves a change over the settings as they are now. */
  save(change: SettingsChange): Promise<void>;
}

/** What the page's voice does now. Texts are as they come: the host cuts them. */
export interface VoiceReport {
  readonly state: "ready" | "listening" | "thinking" | "speaking" | "stopped" | "muted" | "error";
  /** Why it is stopped, muted or in error. */
  readonly reason: string | null;
  readonly words: { readonly text: string; readonly final: boolean } | null;
  /** Something was said and no words came of it. */
  readonly heard: string | null;
  /** Voice's own question, with its answers in order. */
  readonly question: { readonly id: string; readonly text: string; readonly choices: readonly { readonly label: string; readonly hint: string }[]; readonly freeText: boolean; readonly at: number } | null;
  /** The command under way, or the last one with its answer. */
  readonly turn: {
    readonly id: string;
    readonly said: string;
    readonly steps: readonly { readonly id: string; readonly label: string; readonly state: "working" | "done" | "failed" }[];
    readonly answer: string | null;
  } | null;
}

/** The page's voice. Nothing here opens the microphone. */
export interface VoicePort {
  now(): VoiceReport;
  /** Told at each change. Returns the function that stops following. */
  follow(handler: () => void): () => void;
  /** How loud the microphone hears, or Koro speaks, 0 to 1. */
  level(handler: (level: number, who: "you" | "peika") => void): () => void;
  /** Ends the command under way. */
  stop(): void;
  /** Koro stops talking. */
  hush(): void;
  /** Answers voice's question: the answer at this place, or words. */
  answer(answer: { readonly at: number } | { readonly text: string }): void;
}

/** A file Koro copied into its inbox. */
export interface DroppedCopy {
  readonly name: string;
  readonly path: string;
  readonly size: number;
}

/** Spotify, through the app's listener (src-tauri/src/spotify.rs). It runs only while its integration is on. */
export interface MusicPort {
  /** The player each time it changes. */
  follow(handler: (value: unknown) => void): Promise<() => void>;
  /** The track's cover, `{artUrl, dataUrl}`, when it has been read. */
  artwork(handler: (value: unknown) => void): Promise<() => void>;
  /** The player now; null when nothing answers. */
  refresh(): Promise<unknown>;
  /** `playPause`, `next` or `previous`; true when the player took it. */
  control(action: "playPause" | "next" | "previous"): Promise<boolean>;
}

/** Files dropped on the theme, through Koro's inbox. Nothing here reads a file the system did not hand over in a drop. */
export interface ShelfPort {
  /** Follows drops: the paths the system handed over. Resolves to the function that stops following. */
  drops(handler: (paths: readonly string[]) => void): Promise<() => void>;
  /** Copies a dropped path into the inbox (once per drop). Rejects with the reason. */
  take(path: string): Promise<DroppedCopy>;
  /** Deletes Koro's copy, only inside the inbox. */
  remove(path: string): Promise<void>;
  /** Opens Koro's copy in the user's app, or shows a program in its folder; the app refuses anything outside the inbox. */
  open(path: string): Promise<void>;
  /** Screenshots the user took; without it there is no capture card. */
  readonly captures?: CapturePort;
}

/** A screenshot as the app sends it: its temp file, its size and a small preview. */
export interface Shot {
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly thumb: string;
}

/** The screenshots of the capture card. Each call names the temp file; the app refuses any other. */
export interface CapturePort {
  /** Follows new screenshots. Resolves to the function that stops following. */
  taken(handler: (shot: Shot) => void): Promise<() => void>;
  paste(path: string): Promise<void>;
  copy(path: string): Promise<void>;
  draw(path: string): Promise<void>;
  /** Moves it into the inbox as Koro's own copy. */
  keep(path: string): Promise<DroppedCopy>;
  /** Deletes the temp file; never fails. */
  discard(path: string): Promise<void>;
}

/** Who has the microphone now. */
export interface EarsFacts {
  /** The voice's: open while it hears the wake phrase or a command; null until Rust says. */
  readonly mic: "open" | "closed" | null;
  readonly dictating: boolean;
}

export interface EarsWords {
  readonly listening: string;
  readonly dictating: string;
  readonly voiceStop: string;
  readonly dictationStop: string;
  readonly alreadyOff: string;
}

export interface EarsPort {
  now(): EarsFacts;
  /** Told at each change. Returns the function that stops following. */
  follow(handler: () => void): () => void;
  words(): EarsWords;
}

/** What the GitHub integration last read; the pulse as Rust sends it, read by today.ts. */
export interface GithubFacts {
  /** A token is kept. It is never read here. */
  readonly connected: boolean;
  readonly pulse: unknown;
}

export interface GithubWords {
  readonly review: string;
  readonly failed: string;
  readonly running: string;
  readonly open: string;
  readonly off: string;
  readonly disconnected: string;
  readonly unread: string;
  readonly waiting: string;
}

export interface GithubPort {
  read(): Promise<GithubFacts | null>;
  /** Told at each update; `failed` when GitHub answered with an error. */
  follow(handler: (failed: boolean) => void): Promise<() => void>;
  /** Told when Home opens. Returns the function that stops following. */
  opened(handler: () => void): () => void;
  /** Fetch again if what is kept is old. */
  refresh(): void;
  /** Opens a GitHub address in the browser. */
  open(url: string): Promise<void>;
  words(): GithubWords;
}

export interface HostPort {
  /** The table now; null when the app did not answer. Never throws. */
  sessions(): Promise<SessionsPayload | null>;
  requests(): Promise<RequestsPayload | null>;
  /** Follows an event. Resolves to the function that stops following. */
  follow(event: "kernel-sessions" | "kernel-requests" | "settings-changed", handler: (payload: unknown) => void): Promise<() => void>;
  /** Without it the quick controls, the bar's choices and the preferences are not fed. */
  readonly settings?: SettingsPort;
  /** The user's click on a toast Koro draws itself: true for that click only. Without it the voice cannot be turned on. */
  confirm?(title: string, change: string, action: string): Promise<boolean>;
  /** Without it nothing typed goes anywhere. */
  readonly chat?: ChatPort;
  /** Without it the voice is not shown. */
  readonly voice?: VoicePort;
  /** Without it the lights are not fed. */
  readonly ears?: EarsPort;
  /** Without it nothing can be dropped on the shelf. */
  readonly shelf?: ShelfPort;
  /** Without it the usage area stays unfed. */
  readonly usage?: UsagePort;
  /** Without it the card says it cannot list what happened. */
  readonly happened?: HappenedPort;
  /** Without it the today area stays unfed. */
  readonly github?: GithubPort;
  /** Without it the music area stays unfed. */
  readonly music?: MusicPort;
  /** The screens this computer has, `{key, label}`; without it Settings offers only the main one and the one under the cursor. */
  readonly monitors?: () => Promise<unknown>;
  /** A short sound by name (core/sound.ts), as the settings allow; without it none. */
  readonly sound?: (name: string) => void;
  /** Where the cursor is while it is near what the theme draws (window px), and null once it went; without it no rim follows it from outside. */
  readonly cursor?: (handler: (value: unknown) => void) => Promise<() => void>;
}
