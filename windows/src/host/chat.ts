// What is typed in the bar or in Chats, sent to the chat: the areas `line`,
// `turn`, `answer`, `conversations` and `chats` (chats.ts makes it), and the
// asks `send-words` (to Peika), `stop-turn`, `go-on`, `new-chat`, `open-chat`
// (which only reads), `send-chat` and `stop-chat`. A message goes only when one of those
// asks comes, through Peika's one guarded command, whose rules and click are
// Rust's. There is no stream here: one question, then one answer,
// its start kept when it is long. One question at a time. Nothing is timed.

import {
  MAX_ANSWER,
  MAX_CONVERSATIONS,
  MAX_ID,
  MAX_LINE,
  MAX_PARTS,
  MAX_SAID,
  live,
  no,
  ours,
  outside,
  unavailable,
  yes,
  type Ask,
  type AskResult,
  type ChatsState,
  type ConversationPart,
  type ConversationRow,
  type GoesTo,
  type LineState,
  type Snapshot,
  type TurnState,
} from "../contract/index";
import { agentPart, chatsState, partsOf, userPart, type Listed, type OpenChat } from "./chats";
import type { ChatChoice, ChatPort, SavedChat } from "./port";

export type ChatAreas = Pick<Snapshot, "answer" | "line" | "conversations" | "turn" | "chats">;

type Place = "this-computer" | "online" | "unknown";
interface Answerer {
  readonly id: string;
  readonly name: string;
  readonly place: Place;
}

/** Who can answer, by the settings' id; the app's own table is core/providers.ts (a test compares them). `url`: the setting with its address. */
export const ANSWERERS: Readonly<Record<string, { readonly name: string; readonly url?: string }>> = {
  anthropic: { name: "Anthropic" },
  claudecode: { name: "Claude Code" },
  google: { name: "Google" },
  openai: { name: "OpenAI" },
  openrouter: { name: "OpenRouter" },
  nvidia: { name: "NVIDIA" },
  ollama: { name: "Ollama", url: "ollamaUrl" },
  lmstudio: { name: "LM Studio", url: "lmstudioUrl" },
  custom: { name: "Custom server", url: "customUrl" },
};
/** The one whose answer can really be stopped; its conversations are the ones saved. */
const CLAUDE_CODE = "claudecode";

type Box = { readonly [key: string]: unknown };
const box = (value: unknown): Box => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Box) : {});

/** Whether an address is this computer. An empty one is a server's usual address, here. */
const placeOf = (address: unknown): Place => {
  const text = typeof address === "string" ? address.trim() : "";
  if (text === "") return "this-computer";
  let host: string;
  try {
    host = new URL(text.includes("://") ? text : `http://${text}`).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return "unknown";
  }
  const here = host === "localhost" || host.endsWith(".localhost") || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || ["0.0.0.0", "::1", "::", "::ffff:7f00:1"].includes(host);
  return here ? "this-computer" : "online";
};

/** Who answers now, from the settings; null when they do not say. */
export function answererOf(settings: unknown): Answerer | null {
  const all = box(settings);
  if (typeof all["chatProvider"] !== "string") return null;
  const id = all["chatProvider"] === "" ? "anthropic" : all["chatProvider"];
  const known = Object.hasOwn(ANSWERERS, id) ? ANSWERERS[id] : undefined;
  if (known === undefined) return null;
  if (known.url === undefined) return { id, name: known.name, place: "online" };
  const place = placeOf(all[known.url]);
  // Ollama runs a model whose tag ends in "cloud" on its own servers, through the one here.
  const model = box(all["chatModels"])[id];
  return { id, name: known.name, place: place === "this-computer" && typeof model === "string" && /[:-]cloud$/i.test(model) ? "online" : place };
}

/** Cut to `max` units with a "…", never inside a surrogate pair. */
const cut = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const unit = text.charCodeAt(max - 2);
  return `${text.slice(0, unit >= 0xd800 && unit <= 0xdbff ? max - 2 : max - 1)}…`;
};
const oneLine = (text: string, max: number): string => cut(text.replace(/\s+/g, " ").trim(), max);

const ID = /^[A-Za-z0-9._:-]+$/;
const NEW_CHAT = { id: null, said: null, steps: [], goesTo: null, answer: null } as const;
const NO_TURN: TurnState = { feed: live, ...NEW_CHAT, stop: no("Nothing is being asked.") };
const KEEP_HERE = no("Choose who answers in Peika's own window.");

const refuse = (reason: string): AskResult => ({ ok: false, reason });
const OK: AskResult = { ok: true };

/** The saved conversations, checked, newest first. `settings`: where a server of the user's own is. */
export function listedOf(list: unknown, settings?: unknown): Listed[] {
  if (!Array.isArray(list)) return [];
  const rows: Listed[] = [];
  for (const value of list) {
    const row = box(value);
    const { id, title, provider, updated, dir } = row;
    if (typeof id !== "string" || id.length > MAX_ID || !ID.test(id) || typeof title !== "string") continue;
    const known = typeof provider === "string" && Object.hasOwn(ANSWERERS, provider) ? ANSWERERS[provider] : undefined;
    rows.push({
      id,
      title: oneLine(title, MAX_LINE),
      with:
        known && typeof provider === "string"
          ? { id: provider, name: known.name, agent: provider === CLAUDE_CODE, place: answererOf({ ...box(settings), chatProvider: provider })?.place ?? "unknown" }
          : null,
      dir: typeof dir === "string" ? dir.trim() : "",
      updatedAt: typeof updated === "number" && Number.isFinite(updated) ? updated * 1000 : 0,
      external: row["external"] === true,
    });
  }
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The newest of them as Home's rows. */
export const conversationRows = (list: unknown): ConversationRow[] =>
  listedOf(list)
    .slice(0, MAX_CONVERSATIONS)
    .map((row) => ({
      id: row.id,
      title: outside(row.title),
      with: { id: row.with?.id ?? null, name: ours(row.with?.name ?? "") },
      updatedAt: row.updatedAt,
      held: row.external ? "agent-app" : "peika",
      goOn: row.with ? yes : no("Peika does not know who this one was with."),
    }));

const chatsAway = (why: string): ChatsState => ({ ...chatsState([], null), feed: unavailable(why) });

export interface ChatDeps {
  readonly port: ChatPort;
  /** The settings as last read. */
  readonly settings: () => unknown;
  /** Saves who answers, and reads it back: false when it was not kept. */
  readonly choose: (choice: ChatChoice) => Promise<boolean>;
  /** These areas changed. */
  readonly tell: (areas: Partial<ChatAreas>) => void;
  readonly now: () => number;
}

export interface HostChat {
  areas(): ChatAreas;
  /** The settings changed: who answers may have. */
  settingsChanged(): void;
  /** Reads the saved conversations again. Never rejects. */
  relist(): Promise<void>;
  /** An ask about the chat, done; null when it is not one (asks.ts answers it). */
  ask(ask: Ask): Promise<AskResult | null>;
  dispose(): void;
}

/** A question under way. `stopped`: the user let it go, so its answer is not shown. `chat`: asked in Chats, in that conversation. */
interface Run {
  stopped: boolean;
  readonly chat: string | null;
  readonly code: boolean;
}

export function hostChat(deps: ChatDeps): HostChat {
  const { port } = deps;
  let disposed = false;
  let running: Run | null = null;
  let opening = false;
  let turns = 0;
  let listing = 0;
  let reading = 0;
  let listed: readonly Listed[] = [];
  let shown: OpenChat | null = null;

  const lineNow = (): LineState => {
    const who = answererOf(deps.settings());
    if (who === null) return { feed: unavailable("Peika cannot say who answers yet."), answerer: null, goesWith: [], keepHere: KEEP_HERE };
    return { feed: live, answerer: { id: who.id, name: ours(who.name), place: who.place }, goesWith: [], keepHere: KEEP_HERE };
  };
  let areas: ChatAreas = { answer: null, line: lineNow(), conversations: { feed: unavailable("Peika has not read the conversations yet."), items: [] }, turn: NO_TURN, chats: chatsAway("Peika has not read the conversations yet.") };

  const set = (change: Partial<ChatAreas>): void => {
    if (disposed) return;
    areas = { ...areas, ...change };
    deps.tell(change);
  };

  /** What Chats shows, again: the list, and the words of the open one. */
  const drawChats = (): void => set({ chats: chatsState(listed, shown) });
  const showChat = (next: OpenChat): void => {
    shown = next;
    drawChats();
  };

  const relist = async (): Promise<void> => {
    const turn = ++listing;
    const list = await port.conversations().catch(() => null);
    if (disposed || turn !== listing) return;
    if (!Array.isArray(list)) {
      const why = "Peika could not read the conversations.";
      if (areas.conversations.feed.state !== "live") set({ conversations: { feed: unavailable(why), items: [] }, chats: chatsAway(why) });
      return;
    }
    const next = listedOf(list, deps.settings());
    if (areas.chats.feed.state !== "live" || JSON.stringify(next) !== JSON.stringify(listed)) {
      listed = next;
      drawChats();
    }
    const items = conversationRows(list);
    if (areas.conversations.feed.state === "live" && JSON.stringify(items) === JSON.stringify(areas.conversations.items)) return;
    set({ conversations: { feed: live, items } });
  };

  /** Why a question cannot go now; null when it can. */
  const notNow = (): AskResult | null =>
    running !== null ? refuse(running.stopped ? "Peika is still stopping the last one." : "Peika is still answering the last one.") : opening ? refuse("Peika is still opening a conversation.") : null;

  const send = (text: string): AskResult => {
    const words = text.trim();
    if (words === "") return refuse("There is nothing to send.");
    const wait = notNow();
    if (wait !== null) return wait;
    const who = answererOf(deps.settings());
    if (who === null) return refuse("Choose who answers in Peika's own window first.");
    const run: Run = { stopped: false, chat: null, code: who.id === CLAUDE_CODE };
    running = run;
    const id = `turn-${++turns}`;
    const goesTo: GoesTo = who.place === "this-computer" ? { kind: "here" } : { kind: who.id === CLAUDE_CODE ? "agent" : "model", id: who.id, name: ours(who.name) };
    const step = { id: "ask", label: ours(`Waiting for ${who.name}`) };
    const base: TurnState = {
      feed: live,
      id,
      said: { text: outside(words.length > MAX_SAID ? `…${words.slice(-(MAX_SAID - 1))}` : words), by: "typed" },
      steps: [{ ...step, state: "working" }],
      goesTo,
      answer: null,
      stop: yes,
    };
    const over = (state: "done" | "failed", line: string, body: string): void =>
      set({
        turn: { ...base, steps: [{ ...step, state }], answer: { line: ours(line), text: outside(cut(body, MAX_ANSWER)), undo: null, timerId: null }, stop: NO_TURN.stop },
        ...(state === "done" ? { answer: { id, question: oneLine(words, MAX_SAID), text: cut(body, MAX_ANSWER) } } : {}),
      });
    set({ turn: base });
    void port
      .send(words)
      .then(
        (reply) => {
          const body = reply.text.trim();
          if (run.stopped) return;
          over("done", body.length > MAX_ANSWER ? `${who.name} answered. This is the start of it.` : `${who.name} answered`, body === "" ? "The answer was empty." : body);
        },
        (err: unknown) => {
          if (run.stopped) return;
          const why = oneLine(String(err).replace(/^Error:\s*/, ""), MAX_ANSWER);
          // The click Rust asked for was not given: nothing went.
          if (why === "not confirmed") set({ turn: NO_TURN });
          else over("failed", `${who.name} did not answer`, why === "not allowed" || why === "" ? "Peika could not send this." : why);
        },
      )
      .then(() => {
        if (running === run) running = null;
        if (!disposed) return relist();
        return undefined;
      });
    return OK;
  };

  const stop = (): AskResult => {
    const run = running;
    if (run === null || run.stopped || run.chat !== null) return refuse("Nothing is being asked.");
    letGo(run);
    set({ turn: NO_TURN });
    return OK;
  };

  function letGo(run: Run): void {
    run.stopped = true;
    if (run.code) void port.stop().catch(() => undefined);
    // The others cannot be called back: the answer is let go of when it comes, and the next question need not wait.
    else running = null;
  }

  /** The chat carries on from a saved conversation, with the one it was with; or why not. */
  const carryOn = async (id: string): Promise<SavedChat | { readonly refused: AskResult }> => {
    let saved: SavedChat;
    try {
      saved = await port.open(id);
    } catch (err) {
      const why = oneLine(String(err).replace(/^Error:\s*/, ""), 160);
      return { refused: refuse(why === "" || why === "not allowed" ? "Peika could not open this conversation." : why) };
    }
    const choice = { provider: saved.provider, model: saved.model, dir: saved.dir };
    if (!Object.hasOwn(ANSWERERS, saved.provider) || !(await deps.choose(choice).catch(() => false))) {
      // It must never go on with another one than it was with.
      await port.reset().catch(() => undefined);
      return { refused: refuse("Peika could not open this conversation.") };
    }
    return saved;
  };

  /** Opens a saved conversation: the next question goes on in it. */
  const open = async (id: string): Promise<AskResult> => {
    const saved = await carryOn(id);
    if ("refused" in saved) return saved.refused;
    const last = (role: string): string => [...saved.turns].reverse().find((one) => one.role === role)?.content.trim() ?? "";
    const question = last("user") || saved.title;
    const text = cut(last("assistant"), MAX_ANSWER);
    const turn = `turn-${++turns}`;
    set({
      turn: {
        ...NO_TURN,
        id: turn,
        said: { text: outside(oneLine(question, MAX_SAID)), by: "typed" },
        answer: { line: ours("Open again. Type in the bar to go on."), text: outside(text), undo: null, timerId: null },
      },
      answer: { id: turn, question: oneLine(question, MAX_SAID), text },
    });
    return OK;
  };

  /** Does `then` with a saved conversation, after the user's click when it leaves this computer for an online one. */
  const withOne = async (id: string, then: (row: Listed) => Promise<AskResult>): Promise<AskResult> => {
    const wait = notNow();
    if (wait !== null) return wait;
    const row = listed.find((one) => one.id === id);
    if (row === undefined) return refuse("Peika has no such conversation.");
    if (row.with === null) return refuse("Peika does not know who this one was with.");
    const settings = box(deps.settings());
    const to = answererOf({ ...settings, chatProvider: row.with.id });
    const from = answererOf(settings);
    opening = true;
    if (to?.place === "online" && from !== null && from.place !== "online") {
      // From this computer to an online one: the user's own click, on a toast that Rust draws.
      void port
        .confirm("Go on with this conversation?", `${row.title}: from now on your questions go to ${to.name}, online.`, "Go on")
        .then((click) => (click && !disposed ? then(row) : undefined))
        .catch(() => undefined)
        .then(() => {
          opening = false;
        });
      return { ok: true, waitingForClick: true };
    }
    try {
      return await then(row);
    } finally {
      opening = false;
    }
  };

  /** Reads a conversation into Chats. Who answers, and the conversation the bar is in, stay as they are. */
  const readChat = async (id: string): Promise<AskResult> => {
    const row = listed.find((one) => one.id === id);
    if (row === undefined) return refuse("Peika has no such conversation.");
    // An answer on its way there is newer than what is saved.
    if (shown?.id === id && shown.busy) return OK;
    const turn = ++reading;
    let saved: SavedChat;
    try {
      saved = await port.read(id);
    } catch (err) {
      const why = oneLine(String(err).replace(/^Error:\s*/, ""), 160);
      return refuse(why === "" || why === "not allowed" ? "Peika could not read this conversation." : why);
    }
    // Another was asked for since, or a question went: that one is on show.
    if (disposed || turn !== reading) return OK;
    showChat({ id, parts: partsOf(saved.turns, row.updatedAt), busy: false });
    return OK;
  };

  /** A question typed in Chats: the chat goes on from that conversation, then the question goes. */
  const sendChat = async (id: string, text: string): Promise<AskResult> => {
    const words = text.trim();
    if (words === "") return refuse("There is nothing to send.");
    return withOne(id, async (row) => {
      const saved = await carryOn(id);
      if ("refused" in saved) return saved.refused;
      if (disposed) return OK;
      const name = row.with?.name ?? "";
      const run: Run = { stopped: false, chat: id, code: saved.provider === CLAUDE_CODE };
      running = run;
      reading += 1;
      const at = saved.turns.length;
      const before: ConversationPart[] = [...partsOf(saved.turns, row.updatedAt), userPart(`p${at}`, words, deps.now())].slice(-MAX_PARTS + 1);
      const show = (part: ConversationPart | null, busy: boolean): void => {
        // Another one may be on show by now: its words stay.
        if (shown?.id === id) showChat({ id, parts: part === null ? before : [...before, part], busy });
      };
      shown = { id, parts: [], busy: true };
      show(agentPart(`p${at + 1}`, "", deps.now()), true);
      stopShown = () => show(null, false);
      void port
        .send(words)
        .then(
          (reply) => {
            if (run.stopped) return;
            const body = reply.text.trim();
            show(body === "" ? agentPart(`p${at + 1}`, "The answer was empty.", deps.now(), true) : agentPart(`p${at + 1}`, body, deps.now()), false);
            set({ answer: { id: `turn-${++turns}`, question: oneLine(words, MAX_SAID), text: cut(body, MAX_ANSWER) } });
          },
          (err: unknown) => {
            if (run.stopped) return;
            const why = oneLine(String(err).replace(/^Error:\s*/, ""), MAX_ANSWER);
            show(agentPart(`p${at + 1}`, why === "not allowed" || why === "" ? `${name} did not answer.` : why, deps.now(), true), false);
          },
        )
        .then(() => {
          if (running === run) running = null;
          return disposed ? undefined : relist();
        });
      return OK;
    });
  };
  let stopShown = (): void => undefined;

  const stopChat = (id: string): AskResult => {
    const run = running;
    if (run === null || run.stopped || run.chat !== id) return refuse("Nothing is being written.");
    letGo(run);
    stopShown();
    return OK;
  };

  const startNew = async (): Promise<AskResult> => {
    if (running !== null) return refuse("Peika is still answering the last one.");
    if (opening) return refuse("Peika is still opening a conversation.");
    await port.reset();
    set({ turn: NO_TURN, answer: null });
    return OK;
  };

  return {
    areas: () => areas,
    settingsChanged() {
      const next = lineNow();
      if (JSON.stringify(next) !== JSON.stringify(areas.line)) set({ line: next });
    },
    relist,
    async ask(ask) {
      if (disposed) return null;
      switch (ask.type) {
        case "send-words":
          return ask.to.kind === "peika" ? send(ask.text) : refuse("Peika cannot write to an agent from here yet.");
        case "stop-turn":
          return stop();
        case "go-on":
          return withOne(ask.id, () => open(ask.id));
        case "open-chat":
          return readChat(ask.id);
        case "send-chat":
          return sendChat(ask.id, ask.text);
        case "stop-chat":
          return stopChat(ask.id);
        case "choose-chat-model":
        case "choose-folder":
          return refuse("Choose who answers in Peika's own window.");
        case "new-chat":
          return ask.providerId === undefined && ask.folderId === undefined ? startNew() : null;
        case "choose-answerer":
        case "keep-here":
          return refuse("Choose who answers in Peika's own window.");
        default:
          return null;
      }
    },
    dispose() {
      disposed = true;
    },
  };
}
