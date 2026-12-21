// The area `chats`, made from the saved conversations: a row each, with its
// folder and who it is with, the words of the ones that are open, the models to
// pick from and the folder's pull requests; and the area `details`, what the
// open one's agent session is and does. Pure: what to read, send or stop is
// chat.ts's.

import {
  MAX_CHATS,
  MAX_EDITS,
  MAX_MODELS,
  MAX_NAME,
  MAX_PART_TEXT,
  MAX_PARTS,
  MAX_PATH,
  MAX_PULLS,
  MAX_STEPS,
  MAX_TOOL_LABEL,
  MAX_TOUCHED,
  MAX_DIFF_LINES,
  live,
  no,
  ours,
  outside,
  yes,
  type ChatFolder,
  type ChatOwner,
  type ChatProvider,
  type ChatPull,
  type ChatRow,
  type ChatsState,
  type ClaudeEffort,
  type ClaudeMode,
  type ConversationPart,
  type DetailsState,
  type SessionRow,
  type Support,
  type ToolKind,
  type TouchedFile,
} from "../contract/index";
import type { FileChange, Pulls, SessionFacts } from "./port";

type Place = "this-computer" | "online" | "unknown";

/** Who a conversation is with. */
export interface With {
  readonly id: string;
  readonly name: string;
  readonly agent: boolean;
  readonly place: Place;
}

/** A saved conversation as the app lists it, checked. */
export interface Listed {
  readonly id: string;
  readonly title: string;
  /** Null when Peika does not know them. */
  readonly with: With | null;
  readonly dir: string;
  /** Milliseconds since 1970. */
  readonly updatedAt: number;
  readonly external: boolean;
  /** Empty when the list does not say. */
  readonly model: string;
  /** Its Claude Code session; empty without one. */
  readonly session: string;
  readonly entry: string;
}

/** A conversation open in Chats: its words, and whether an answer is on its way. */
export interface OpenChat {
  readonly id: string;
  readonly parts: readonly ConversationPart[];
  readonly busy: boolean;
  readonly facts: SessionFacts | null;
}

/** A new chat, until Peika keeps it: what it will be with is what the settings say. */
export interface Draft {
  readonly id: string;
  /** The first question; empty until there is one. */
  readonly title: string;
  readonly at: number;
}

export interface Offered {
  readonly models: readonly { readonly id: string; readonly label: string }[];
  /** Why there are none, or that they are being asked for. */
  readonly note: string;
}

export interface ChatsFrom {
  readonly list: readonly Listed[];
  readonly open: ReadonlyMap<string, OpenChat>;
  readonly draft: Draft | null;
  /** Who a new chat is with: the settings' answerer, its model and Claude Code's options. */
  readonly now: { readonly with: With | null; readonly model: string; readonly dir: string; readonly effort: string; readonly mode: string };
  /** Who can be picked. */
  readonly answerers: readonly With[];
  readonly offered: ReadonlyMap<string, Offered>;
  /** The model picked for a saved conversation's next question. */
  readonly picked: ReadonlyMap<string, string>;
  /** The model the settings keep for a provider. */
  readonly kept: (provider: string) => string;
  readonly sessions: readonly SessionRow[];
  /** A folder's id, the same one for as long as Peika runs. */
  readonly folderId: (dir: string) => string;
  readonly pulls: ReadonlyMap<string, Pulls>;
}

const EFFORTS: Readonly<Record<string, ClaudeEffort>> = { "": "default", low: "low", medium: "medium", high: "high", max: "max" };
const MODES: Readonly<Record<string, ClaudeMode>> = { default: "ask", acceptEdits: "accept-edits", plan: "plan", auto: "auto" };
/** As the settings write it; null for one they do not have. */
export const effortKept = (effort: ClaudeEffort): string | null => Object.keys(EFFORTS).find((key) => EFFORTS[key] === effort) ?? null;
export const modeKept = (mode: ClaudeMode): string | null => Object.keys(MODES).find((key) => MODES[key] === mode) ?? null;

const cutTo = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const unit = text.charCodeAt(max - 2);
  return `${text.slice(0, unit >= 0xd800 && unit <= 0xdbff ? max - 2 : max - 1)}…`;
};

/** A model's id as the contract takes it: a provider's may hold a "/". */
export const modelKey = (id: string): string => id.replace(/[^A-Za-z0-9._:-]/g, ":").slice(0, 64) || "model";

/** A model as people name it: "claude-sonnet-5-5" is "Sonnet 5.5"; another keeps its id. */
export function modelName(id: string): string {
  const parts = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[.*\])?$/.exec(id);
  if (parts === null) return id;
  const [, family = "", major = "", minor] = parts;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor === undefined ? "" : `.${minor}`}`;
}

/** A file's path from its folder down, with "/". One that is elsewhere keeps its last two names. */
function relative(path: string, dir: string): string {
  const full = path.replace(/\\/g, "/");
  const root = dir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (root !== "" && full.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return full.slice(root.length + 1);
  return /^([A-Za-z]:|\/)/.test(full) ? full.split("/").filter(Boolean).slice(-2).join("/") : full;
}

const pathLabel = (path: string): string => (path.length <= MAX_PATH ? path : `…${path.slice(-(MAX_PATH - 1))}`);

/** The files some changes touched, each once with its sums, the last changed first. */
export function touchedOf(changes: readonly FileChange[], dir: string, max: number): TouchedFile[] {
  const files = new Map<string, TouchedFile>();
  for (const one of changes) {
    const name = pathLabel(relative(one.path, dir));
    const before = files.get(name);
    files.delete(name);
    const diff = [...(before?.diff ?? []), ...one.rows];
    files.set(name, {
      file: outside(name),
      add: (before?.add ?? 0) + one.add,
      del: (before?.del ?? 0) + one.del,
      isNew: (before?.isNew ?? false) || one.isNew,
      diff: diff.slice(0, MAX_DIFF_LINES),
      cut: (before?.cut ?? false) || one.cut || diff.length > MAX_DIFF_LINES,
    });
  }
  return [...files.values()].reverse().slice(0, max);
}

/** A saved conversation's turns as parts, the newest kept; an id is the turn's place in the conversation. */
export function partsOf(turns: readonly { readonly role: string; readonly content: string; readonly changes?: readonly FileChange[] }[], at: number, dir = ""): ConversationPart[] {
  const parts: ConversationPart[] = [];
  turns.forEach((turn, place) => {
    const content = typeof turn.content === "string" ? turn.content.trim() : "";
    if (content === "") return;
    if (turn.role === "user") parts.push(userPart(`p${place}`, content, at));
    else if (turn.role === "assistant") parts.push(agentPart(`p${place}`, content, at, { edits: touchedOf(turn.changes ?? [], dir, MAX_EDITS) }));
  });
  return parts.slice(-MAX_PARTS);
}

export const userPart = (id: string, text: string, at: number): ConversationPart => ({ kind: "user", id, text: outside(cutTo(text, MAX_PART_TEXT)), at });

/** An answer. `byPeika`: the line is Peika's own, not the answerer's. `streaming`: more is to come. */
export const agentPart = (id: string, text: string, at: number, o: { readonly byPeika?: boolean; readonly streaming?: boolean; readonly edits?: readonly TouchedFile[] } = {}): ConversationPart => ({
  kind: "agent",
  id,
  text: (o.byPeika ? ours : outside)(cutTo(text, MAX_PART_TEXT)),
  at,
  who: o.byPeika ? ours("Peika") : null,
  edits: o.edits ?? [],
  streaming: o.streaming ?? false,
});

/** The running session a conversation is, if it is one. */
export const runningOf = (session: string, sessions: readonly SessionRow[]): SessionRow | null =>
  session === "" ? null : (sessions.find((one) => one.id === `claude-code:${session}`) ?? null);

/** The session that holds it from elsewhere. Peika's own chat is held only while a window is at work on it: one Peika asked itself is over when its answer is. */
export const heldBy = (row: Listed, busy: boolean, sessions: readonly SessionRow[]): SessionRow | null => {
  const one = runningOf(row.session, sessions);
  return one === null || row.external || (!busy && (one.state === "working" || one.state === "needs-you")) ? one : null;
};

/** Whether a question can go to it: not while its own window is at work on it. */
export const canSend = (row: Listed, busy: boolean, sessions: readonly SessionRow[]): Support => {
  const state = runningOf(row.session, sessions)?.state;
  return !busy && (state === "working" || state === "needs-you") ? no("Claude Code is working on this one in its own window.") : yes;
};

const ownerOf = (row: Listed): ChatOwner => (!row.external ? "peika" : row.entry === "cli" ? "terminal" : row.entry === "claude-desktop" ? "app" : "unknown");

export function chatsState(from: ChatsFrom): ChatsState {
  const folders = new Map<string, ChatFolder>();
  const folderOf = (dir: string, usedAt: number): string | null => {
    if (dir === "") return null;
    const id = from.folderId(dir);
    const known = folders.get(id);
    if (known === undefined || known.usedAt < usedAt) {
      const name = dir.split(/[\\/]+/).filter(Boolean).pop() ?? dir;
      folders.set(id, { id, name: outside(cutTo(name, MAX_NAME)), where: outside(cutTo(dir, MAX_PATH)), usedAt });
    }
    return id;
  };
  const providers = new Map<string, ChatProvider>();
  const provider = (who: With): void => {
    if (providers.has(who.id)) return;
    const offered = from.offered.get(who.id);
    providers.set(who.id, {
      id: who.id,
      name: ours(who.name),
      note: offered !== undefined && offered.note !== "" ? ours(cutTo(offered.note, MAX_NAME)) : null,
      place: who.agent ? "agent" : who.place,
      models: (offered?.models ?? []).slice(0, MAX_MODELS).map((one) => ({ id: modelKey(one.id), name: ours(cutTo(one.label || modelName(one.id), MAX_NAME)), note: null })),
    });
  };
  const modelOf = (who: With, id: string): ChatRow["model"] => {
    const label = from.offered.get(who.id)?.models.find((one) => one.id === id)?.label;
    return { id: modelKey(id === "" ? who.id : id), name: ours(cutTo(label || modelName(id) || who.name, MAX_NAME)), note: null };
  };
  const items: ChatRow[] = [];
  const add = (row: Omit<ChatRow, "providerId" | "model" | "folderId" | "claude" | "parts" | "busy" | "stop">, who: With, model: string, dir: string): void => {
    const here = from.open.get(row.id);
    const folderId = folderOf(dir, row.updatedAt);
    items.push({
      ...row,
      folderId,
      providerId: who.id,
      model: modelOf(who, model),
      claude: who.agent ? { folderId, effort: EFFORTS[from.now.effort] ?? "unknown", mode: MODES[from.now.mode] ?? "unknown" } : null,
      parts: here?.parts ?? [],
      busy: here?.busy ?? false,
      stop: here?.busy ? yes : no("Nothing is being written."),
    });
  };
  from.answerers.forEach(provider);
  if (from.draft !== null && from.now.with !== null) {
    const { id, title, at } = from.draft;
    provider(from.now.with);
    add(
      { id, title: title === "" ? ours("New chat") : outside(title), branch: null, owner: "peika", sessionId: null, updatedAt: at, send: yes },
      from.now.with,
      from.now.model,
      from.now.with.agent ? from.now.dir : "",
    );
  }
  const pulls: ChatPull[] = [];
  for (const row of from.list) {
    if (row.with === null || items.length === MAX_CHATS) continue;
    provider(row.with);
    const here = from.open.get(row.id);
    add(
      {
        id: row.id,
        title: outside(cutTo(row.title, MAX_NAME)),
        branch: here?.facts && here.facts.branch !== "" ? outside(cutTo(here.facts.branch, MAX_NAME)) : null,
        owner: ownerOf(row),
        sessionId: heldBy(row, here?.busy ?? false, from.sessions)?.id ?? null,
        updatedAt: row.updatedAt,
        send: canSend(row, here?.busy ?? false, from.sessions),
      },
      row.with,
      from.picked.get(row.id) ?? (row.model || here?.facts?.model || from.kept(row.with.id)),
      row.dir,
    );
  }
  // The folder a new chat would work in, and the others.
  if (from.now.with?.agent) folderOf(from.now.dir, 0);
  for (const [dir, found] of from.pulls) {
    const folderId = from.folderId(dir);
    if (folders.has(folderId)) pulls.push(...pullsOf(folderId, found));
  }
  return { feed: live, items, providers: [...providers.values()], folders: [...folders.values()], pulls: pulls.slice(0, MAX_PULLS), newChat: from.now.with === null ? no("Choose who answers in Peika's own window first.") : yes, chooseFolder: yes };
}

const pullsOf = (folderId: string, found: Pulls): ChatPull[] => [
  ...found.remote.map((one): ChatPull => ({
    id: `pull-${folderId}-${one.number}`,
    folderId,
    n: one.number,
    title: outside(cutTo(one.title, MAX_NAME)),
    branch: outside(cutTo(one.branch, MAX_NAME)),
    state: one.draft ? "draft" : "open",
    checks: null,
  })),
  ...found.local.map((one, at): ChatPull => ({
    id: `branch-${folderId}-${at}`,
    folderId,
    n: null,
    title: outside(cutTo(one.branch, MAX_NAME)),
    branch: outside(cutTo(one.branch, MAX_NAME)),
    state: one.pushed ? "unknown" : "local",
    checks: null,
  })),
];

// ---- what a session is and does ----------------------------------------------

const TOOLS: Readonly<Record<string, readonly [ToolKind, string]>> = {
  Read: ["read", "Read {what}"],
  Edit: ["edit", "Edited {what}"],
  MultiEdit: ["edit", "Edited {what}"],
  NotebookEdit: ["edit", "Edited {what}"],
  Write: ["edit", "Wrote {what}"],
  Bash: ["run", "{what}"],
  PowerShell: ["run", "{what}"],
  Grep: ["search", "Searched for {what}"],
  Glob: ["search", "Looked for {what}"],
  WebSearch: ["web", "Searched the web for {what}"],
  WebFetch: ["web", "Opened {what}"],
  Agent: ["other", "{what}"],
  Task: ["other", "{what}"],
};
const FILE_TOOLS = ["Read", "Edit", "MultiEdit", "NotebookEdit", "Write"];

const took = (ms: number): string => (ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`);

/** The open conversations whose session was read. What is not running is under the conversation's own id. */
export function detailsState(from: Pick<ChatsFrom, "list" | "open" | "sessions">): DetailsState {
  return {
    feed: live,
    items: from.list.flatMap((row) => {
      const here = from.open.get(row.id);
      const facts = here?.facts;
      if (here === undefined || facts === null || facts === undefined) return [];
      const running = runningOf(row.session, from.sessions);
      const working = here.busy || running?.state === "working" || running?.state === "needs-you";
      const steps = facts.steps.slice(-MAX_STEPS).map((step) => {
        const [tool, words] = TOOLS[step.tool] ?? ["other", `Used ${step.tool.split("__").pop() ?? ""}`.replace(/_/g, " ")];
        const what = FILE_TOOLS.includes(step.tool) ? relative(step.what, row.dir) : step.what;
        const label = outside(cutTo(words.replace("{what}", () => what).trim() || step.tool, MAX_TOOL_LABEL));
        const edits = touchedOf(facts.changes.filter((one) => one.step === step.id), row.dir, MAX_EDITS);
        const counts = edits.flatMap((one) => [...(one.add ? [`+${one.add}`] : []), ...(one.del ? [`−${one.del}`] : [])]).join(" ");
        const isLive = step.ended === null && working;
        const result = step.failed ? ours("Failed") : counts !== "" ? ours(counts) : tool === "run" && step.ended !== null ? ours(took(Math.max(0, step.ended - step.at))) : null;
        return {
          step: { id: step.id, label, state: isLive ? ("working" as const) : step.failed ? ("failed" as const) : ("done" as const) },
          part: { kind: "tool" as const, id: step.id, tool, label, result, ok: !step.failed, output: null, edits, at: step.at, live: isLive },
        };
      });
      return [
        {
          sessionId: heldBy(row, here.busy, from.sessions)?.id ?? row.id,
          folder: row.dir === "" ? null : outside(cutTo(row.dir.split(/[\\/]+/).filter(Boolean).pop() ?? row.dir, MAX_NAME)),
          branch: facts.branch === "" ? null : outside(cutTo(facts.branch, MAX_NAME)),
          model: facts.model === "" ? null : outside(cutTo(modelName(facts.model), MAX_NAME)),
          startedAt: facts.startedAt,
          steps: steps.map((one) => one.step),
          touched: touchedOf(facts.changes, row.dir, MAX_TOUCHED),
          parts: steps.map((one) => one.part),
          send: no("Write to it in Chats."),
          review: yes,
        },
      ];
    }),
  };
}
