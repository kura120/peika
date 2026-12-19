// The area `chats`, made from the saved conversations: a row each, with its
// folder and who it is with, and the words of the one that is open. Pure: what
// to read, send or stop is chat.ts's.

import {
  MAX_CHATS,
  MAX_NAME,
  MAX_PART_TEXT,
  MAX_PARTS,
  MAX_PATH,
  live,
  no,
  ours,
  outside,
  yes,
  type ChatFolder,
  type ChatProvider,
  type ChatRow,
  type ChatsState,
  type ConversationPart,
} from "../contract/index";

/** A saved conversation as the app lists it, checked. */
export interface Listed {
  readonly id: string;
  readonly title: string;
  /** Who it was with; null when Peika does not know them. */
  readonly with: { readonly id: string; readonly name: string; readonly agent: boolean; readonly place: "this-computer" | "online" | "unknown" } | null;
  readonly dir: string;
  /** Milliseconds since 1970. */
  readonly updatedAt: number;
  readonly external: boolean;
}

/** The conversation open in Chats: its words, and whether an answer is on its way. */
export interface OpenChat {
  readonly id: string;
  readonly parts: readonly ConversationPart[];
  readonly busy: boolean;
}

const cutTo = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const unit = text.charCodeAt(max - 2);
  return `${text.slice(0, unit >= 0xd800 && unit <= 0xdbff ? max - 2 : max - 1)}…`;
};

/** A saved conversation's turns as parts, the newest kept; an id is the turn's place in the conversation. */
export function partsOf(turns: readonly { readonly role: string; readonly content: string }[], at: number): ConversationPart[] {
  const parts: ConversationPart[] = [];
  turns.forEach((turn, place) => {
    const content = typeof turn.content === "string" ? turn.content.trim() : "";
    if (content === "") return;
    if (turn.role === "user") parts.push(userPart(`p${place}`, content, at));
    else if (turn.role === "assistant") parts.push(agentPart(`p${place}`, content, at));
  });
  return parts.slice(-MAX_PARTS);
}

export const userPart = (id: string, text: string, at: number): ConversationPart => ({ kind: "user", id, text: outside(cutTo(text, MAX_PART_TEXT)), at });

/** An answer; with no text yet, one that is being written. `byPeika`: the line is Peika's own, not the answerer's. */
export const agentPart = (id: string, text: string, at: number, byPeika = false): ConversationPart => ({
  kind: "agent",
  id,
  text: (byPeika ? ours : outside)(cutTo(text, MAX_PART_TEXT)),
  at,
  who: byPeika ? ours("Peika") : null,
  edits: [],
  streaming: text === "",
});

export function chatsState(list: readonly Listed[], open: OpenChat | null): ChatsState {
  const folders: ChatFolder[] = [];
  const byDir = new Map<string, string>();
  const providers = new Map<string, ChatProvider>();
  const folderOf = (row: Listed): string | null => {
    if (row.dir === "") return null;
    const known = byDir.get(row.dir);
    if (known !== undefined) return known;
    const id = `folder-${folders.length + 1}`;
    const name = row.dir.split(/[\\/]+/).filter(Boolean).pop() ?? row.dir;
    byDir.set(row.dir, id);
    folders.push({ id, name: outside(cutTo(name, MAX_NAME)), where: outside(cutTo(row.dir, MAX_PATH)), usedAt: row.updatedAt });
    return id;
  };
  const items: ChatRow[] = [];
  for (const row of list) {
    if (row.with === null || items.length === MAX_CHATS) continue;
    const { id: providerId, name, agent, place } = row.with;
    if (!providers.has(providerId)) providers.set(providerId, { id: providerId, name: ours(name), note: null, place: agent ? "agent" : place, models: [] });
    const here = open !== null && open.id === row.id ? open : null;
    items.push({
      id: row.id,
      title: outside(cutTo(row.title, MAX_NAME)),
      folderId: folderOf(row),
      branch: null,
      providerId,
      model: { id: providerId, name: ours(name), note: null },
      // One that is only in Claude Code may be a terminal's or its app's: the list does not say which.
      owner: row.external ? "unknown" : "peika",
      sessionId: null,
      updatedAt: row.updatedAt,
      claude: null,
      parts: here?.parts ?? [],
      busy: here?.busy ?? false,
      send: yes,
      stop: here?.busy ? yes : no("Nothing is being written."),
    });
  }
  return {
    feed: live,
    items,
    providers: [...providers.values()],
    folders,
    pulls: [],
    newChat: no("Type in the bar to start a new one."),
    chooseFolder: no("Choose the folder in Peika's own window."),
  };
}
