// A session's detail and Chats: what a theme is told about one conversation,
// as two more areas of a snapshot. A conversation is a list of parts (what
// you said, what the agent answered, the tool calls it made); a running
// session and a chat in Chats are the same conversation seen from two places,
// so both carry the same parts. Every text is a `Label` (a model's text is
// "outside": set as text, never as markup), every list has a bound
// (bounds.ts), and an area that is not fed says so in its `feed`: it is never
// an empty list that looks like "nothing was said".
//
// Nothing here answers a request. What the real app cannot feed is not here:
// the steps and files of a session, a stop for an agent, a way to write into a
// running terminal and "Review changes" each say in a `Support` whether they
// exist, and the theme draws a control only when they do.

import type { Feed, Label, Support } from "./label";
import type { TurnStep } from "./island-more";

/** One line of a diff: its sign, its line number and its text (bounded). */
export interface DiffRow {
  readonly sign: "+" | "-" | " ";
  readonly line: number;
  readonly text: string;
}

/** A file an agent changed: its project-relative name, the counts and a bounded diff. */
export interface TouchedFile {
  readonly file: Label;
  readonly add: number;
  readonly del: number;
  readonly isNew: boolean;
  readonly diff: readonly DiffRow[];
  /** The diff is longer than what is listed. */
  readonly cut: boolean;
}

export type ToolKind = "read" | "edit" | "run" | "search" | "web" | "stop" | "other" | "unknown";

/** One part of a conversation. `id` is stable: a streaming answer keeps its id while its text grows. */
export type ConversationPart =
  | { readonly kind: "user"; readonly id: string; readonly text: Label; readonly at: number }
  | {
      readonly kind: "agent";
      readonly id: string;
      readonly text: Label;
      readonly at: number;
      /** Who answered, when it is not the conversation's own (a model switched mid-chat). */
      readonly who: Label | null;
      readonly edits: readonly TouchedFile[];
      /** The answer is still arriving: the text so far, and more to come. */
      readonly streaming: boolean;
    }
  | {
      readonly kind: "tool";
      readonly id: string;
      readonly tool: ToolKind;
      /** What it did, short: "Read src/nav.html". */
      readonly label: Label;
      /** How it went, dimmer: "12 passed". */
      readonly result: Label | null;
      readonly ok: boolean;
      /** What it printed, shown when the row opens. */
      readonly output: Label | null;
      readonly edits: readonly TouchedFile[];
      readonly at: number;
      /** Still running. */
      readonly live: boolean;
    };

// (s) a session's detail
export interface SessionDetail {
  /** The `SessionRow` id it describes; for a conversation that is not running, its `ChatRow` id. */
  readonly sessionId: string;
  readonly folder: Label | null;
  readonly branch: Label | null;
  readonly model: Label | null;
  /** Milliseconds since 1970. */
  readonly startedAt: number;
  /** Its last steps, in the order they happened (as in a turn). */
  readonly steps: readonly TurnStep[];
  /** The files it touched, newest first, each once. */
  readonly touched: readonly TouchedFile[];
  /** The conversation, oldest first; when long, the start is left out. */
  readonly parts: readonly ConversationPart[];
  /** Can a message be written to it now (a terminal session cannot take one). */
  readonly send: Support;
  /** Every change it made, file by file. */
  readonly review: Support;
}

export interface DetailsState {
  readonly feed: Feed;
  readonly items: readonly SessionDetail[];
}

// (t) Chats
export type ChatOwner = "peika" | "terminal" | "app" | "unknown";
export type ChatPlace = "this-computer" | "online" | "agent" | "unknown";
export type ClaudeEffort = "default" | "low" | "medium" | "high" | "max" | "unknown";
export type ClaudeMode = "ask" | "accept-edits" | "plan" | "auto" | "unknown";

export interface ChatModel {
  readonly id: string;
  readonly name: Label;
  readonly note: Label | null;
}

/** A provider the box can send to, with the models it offers. */
export interface ChatProvider {
  readonly id: string;
  readonly name: Label;
  readonly note: Label | null;
  readonly place: ChatPlace;
  readonly models: readonly ChatModel[];
}

/** Claude Code's own options for a chat: its folder, how hard it thinks and what it may do. */
export interface ChatClaude {
  readonly folderId: string | null;
  readonly effort: ClaudeEffort;
  readonly mode: ClaudeMode;
}

export interface ChatRow {
  readonly id: string;
  readonly title: Label;
  readonly folderId: string | null;
  readonly branch: Label | null;
  readonly providerId: string;
  readonly model: ChatModel;
  /** Who keeps it: Peika, or Claude Code from a terminal or its app (it goes on there). */
  readonly owner: ChatOwner;
  /** The running session it is, if it is one. */
  readonly sessionId: string | null;
  readonly updatedAt: number;
  readonly claude: ChatClaude | null;
  readonly parts: readonly ConversationPart[];
  /** An answer is arriving. */
  readonly busy: boolean;
  readonly send: Support;
  readonly stop: Support;
}

/** A folder recently worked in: its name and where it is, as the user knows it. */
export interface ChatFolder {
  readonly id: string;
  readonly name: Label;
  readonly where: Label;
  /** Milliseconds since 1970. */
  readonly usedAt: number;
}

export interface ChatPull {
  readonly id: string;
  readonly folderId: string;
  /** The number on the host; null for a branch not pushed yet. */
  readonly n: number | null;
  readonly title: Label;
  readonly branch: Label;
  readonly state: "open" | "draft" | "local" | "unknown";
  readonly checks: "pass" | "fail" | "run" | null;
}

export interface ChatsState {
  readonly feed: Feed;
  /** Newest first. */
  readonly items: readonly ChatRow[];
  readonly providers: readonly ChatProvider[];
  /** Recent folders, newest first. */
  readonly folders: readonly ChatFolder[];
  readonly pulls: readonly ChatPull[];
  readonly newChat: Support;
  /** "Choose a folder...": the host's own dialog. */
  readonly chooseFolder: Support;
}
