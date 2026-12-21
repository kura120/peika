// What is typed in the bar or in Chats, sent to the chat: the areas `line`,
// `turn`, `answer`, `conversations`, `chats` and `details` (chats.ts makes the
// last two), and their asks. A message goes only when the user's ask to send it
// comes, through Peika's one guarded command, whose rules and click are Rust's.
// Opening a conversation only reads it. One question at a time. Nothing is
// timed: an answer is followed while it is written, and the open conversation
// is read again when its session says something, never on a clock.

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
  type ConversationPart,
  type ConversationRow,
  type DetailsState,
  type GoesTo,
  type LineState,
  type SessionRow,
  type Snapshot,
  type TurnState,
} from "../contract/index";
import { agentPart, canSend, chatsState, detailsState, effortKept, heldBy, modeKept, modelKey, partsOf, runningOf, touchedOf, userPart, type Draft, type Listed, type Offered, type OpenChat, type With } from "./chats";
import type { ChatChoice, ChatPort, ClaudeChoice, FileChange, Pulls, ReadChat, SavedChat } from "./port";

export type ChatAreas = Pick<Snapshot, "answer" | "line" | "conversations" | "turn" | "chats" | "details">;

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
/** How long what GitHub said of a folder is kept, and how often a working session is read again. */
const PULLS_FOR = 5 * 60_000;
const READ_EVERY = 3_000;
/** A long session takes a while to read: it is left alone for this many times as long. */
const READ_REST = 20;
/** An answer being written is drawn again at most this often. */
const DRAW_EVERY = 80;
/** `choose-folder` with this works in no folder. */
const NO_FOLDER = "none";
const MAX_PART_EDITS = 8;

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

const reasonOf = (err: unknown, max: number): string => oneLine(String(err).replace(/^Error:\s*/, ""), max);
const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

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
      model: textOf(row["model"]),
      session: textOf(row["session"]),
      entry: textOf(row["entry"]),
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

const chatsAway = (why: string): Pick<ChatAreas, "chats" | "details"> => ({
  chats: { feed: unavailable(why), items: [], providers: [], folders: [], pulls: [], newChat: no(why), chooseFolder: no(why) },
  details: { feed: unavailable(why), items: [] },
});

export interface ChatDeps {
  readonly port: ChatPort;
  /** The settings as last read. */
  readonly settings: () => unknown;
  /** The sessions that run now. */
  readonly sessions: () => readonly SessionRow[];
  /** Saves Claude Code's options, and reads them back: false when they were not kept. */
  readonly chooseClaude: (claude: ClaudeChoice) => Promise<boolean>;
  /** Saves who answers, and reads it back: false when it was not kept. */
  readonly choose: (choice: ChatChoice) => Promise<boolean>;
  /** These areas changed. */
  readonly tell: (areas: Partial<ChatAreas>) => void;
  /** The shelf's file held for the next words, if any; told when the words went. */
  readonly held?: () => { readonly name: string; readonly path: string } | null;
  readonly sentHeld?: () => void;
  readonly now: () => number;
}

export interface HostChat {
  areas(): ChatAreas;
  /** The settings changed: who answers may have. */
  settingsChanged(): void;
  /** The table of sessions changed. */
  sessionsChanged(): void;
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
  /** The conversations whose words are here: the one on show, one being answered, and a new one nobody else keeps. */
  const opened = new Map<string, OpenChat>();
  let draft: Draft | null = null;
  let drafts = 0;
  /** A new chat keeps its id once Peika has saved it under another: saved id to shown id. */
  const alias = new Map<string, string>();
  const realId = (id: string): string => [...alias].find(([, shownId]) => shownId === id)?.[0] ?? id;
  /** The next question would go on in the new chat, and in nothing else. */
  let inDraft = false;
  /** The one Chats shows, while Chats is open. */
  let onShow: string | null = null;
  let readAt = 0;
  let readTook = 0;
  let readState = "";
  const offered = new Map<string, Offered>();
  const picked = new Map<string, string>();
  const folderIds = new Map<string, string>();
  const folderId = (dir: string): string => {
    const known = folderIds.get(dir);
    if (known !== undefined) return known;
    const id = `folder-${folderIds.size + 1}`;
    folderIds.set(dir, id);
    return id;
  };
  const pulls = new Map<string, Pulls & { readonly at: number }>();
  let stopLive = (): void => undefined;

  const lineNow = (): LineState => {
    const who = answererOf(deps.settings());
    if (who === null) return { feed: unavailable("Peika cannot say who answers yet."), answerer: null, goesWith: [], keepHere: KEEP_HERE };
    return { feed: live, answerer: { id: who.id, name: ours(who.name), place: who.place }, goesWith: [], keepHere: KEEP_HERE };
  };

  /** The model the settings keep for a provider. */
  const keptModel = (provider: string): string => {
    const all = box(deps.settings());
    return provider === "anthropic" ? textOf(all["model"]) : textOf(box(all["chatModels"])[provider]);
  };
  const withOf = (id: string): With | null => {
    const who = answererOf({ ...box(deps.settings()), chatProvider: id });
    return who && { ...who, agent: who.id === CLAUDE_CODE };
  };
  /** Who can be picked: a server of the user's own only once it has an address, or while it answers. */
  const answerers = (): With[] => {
    const all = box(deps.settings());
    return Object.entries(ANSWERERS).flatMap(([id, { url }]) => {
      const who = url === undefined || textOf(all[url]) !== "" || all["chatProvider"] === id ? withOf(id) : null;
      return who === null ? [] : [who];
    });
  };
  let areas: ChatAreas = { answer: null, line: lineNow(), conversations: { feed: unavailable("Peika has not read the conversations yet."), items: [] }, turn: NO_TURN, ...chatsAway("Peika has not read the conversations yet.") };

  const set = (change: Partial<ChatAreas>): void => {
    if (disposed) return;
    areas = { ...areas, ...change };
    deps.tell(change);
  };

  /** What Chats shows, again: the list, the open ones, who can be picked. */
  const drawChats = (): void => {
    const all = box(deps.settings());
    const who = answererOf(all);
    const sessions = deps.sessions();
    set({
      chats: chatsState({
        list: listed,
        open: opened,
        draft,
        now: {
          with: who && { ...who, agent: who.id === CLAUDE_CODE },
          model: who === null ? "" : keptModel(who.id),
          dir: textOf(all["claudeCodeDir"]),
          effort: textOf(all["claudeCodeEffort"]),
          mode: textOf(all["claudeCodeMode"]) || "default",
        },
        answerers: answerers(),
        offered,
        picked,
        kept: keptModel,
        sessions,
        folderId,
        pulls,
      }),
      details: detailsState({ list: listed, open: opened, sessions }) satisfies DetailsState,
    });
  };
  const showChat = (next: OpenChat): void => {
    // Only the one on show, one being answered and the new one are kept.
    for (const [id, one] of opened) if (id !== next.id && !one.busy && id !== draft?.id) opened.delete(id);
    opened.set(next.id, next);
    drawChats();
  };
  /** The chat is in another conversation from here: a new one nobody keeps is over. */
  const leaveDraft = (): void => {
    inDraft = false;
    if (draft === null || draft.title === "") return;
    opened.delete(draft.id);
    draft = null;
  };

  const relist = async (): Promise<void> => {
    const turn = ++listing;
    const list = await port.conversations().catch(() => null);
    if (disposed || turn !== listing) return;
    if (!Array.isArray(list)) {
      const why = "Peika could not read the conversations.";
      if (areas.conversations.feed.state !== "live") set({ conversations: { feed: unavailable(why), items: [] }, ...chatsAway(why) });
      return;
    }
    const next = listedOf(list, deps.settings()).map((row) => ({ ...row, id: alias.get(row.id) ?? row.id }));
    // Saved now: the list has it, under the id it was shown with.
    if (draft !== null && next.some((row) => row.id === draft?.id)) {
      draft = null;
      inDraft = false;
      listed = [];
    }
    if (areas.chats.feed.state !== "live" || JSON.stringify(next) !== JSON.stringify(listed)) {
      listed = next;
      drawChats();
    }
    const items = conversationRows(list).map((row) => ({ ...row, id: alias.get(row.id) ?? row.id }));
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
    // It goes on where the chat is: a new chat with nothing in it starts over when it is used.
    if (draft?.title === "") inDraft = false;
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
    const file = deps.held?.() ?? null;
    if (file !== null) deps.sentHeld?.();
    void (file === null ? port.send(words) : port.send(words, file))
      .then(
        (reply) => {
          const body = reply.text.trim();
          if (run.stopped) return;
          over("done", body.length > MAX_ANSWER ? `${who.name} answered. This is the start of it.` : `${who.name} answered`, body === "" ? "The answer was empty." : body);
        },
        (err: unknown) => {
          if (run.stopped) return;
          const why = reasonOf(err, MAX_ANSWER);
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
      saved = await port.open(realId(id));
    } catch (err) {
      const why = reasonOf(err, 160);
      return { refused: refuse(why === "" || why === "not allowed" ? "Peika could not open this conversation." : why) };
    }
    leaveDraft();
    const choice = { provider: saved.provider, model: picked.get(id) ?? (saved.model || opened.get(id)?.facts?.model || ""), dir: saved.dir };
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
    onShow = id;
    if (draft?.id === id) return OK;
    const row = listed.find((one) => one.id === id);
    if (row === undefined) return refuse("Peika has no such conversation.");
    // An answer on its way there is newer than what is saved.
    if (opened.get(id)?.busy) return OK;
    const turn = ++reading;
    readAt = deps.now();
    readState = runningOf(row.session, deps.sessions())?.state ?? "";
    let saved: ReadChat;
    try {
      saved = await port.read(realId(id));
      readTook = deps.now() - readAt;
    } catch (err) {
      const why = reasonOf(err, 160);
      return refuse(why === "" || why === "not allowed" ? "Peika could not read this conversation." : why);
    }
    // Another was asked for since, or a question went: that one is on show.
    if (disposed || turn !== reading || opened.get(id)?.busy) return OK;
    const now = listed.find((one) => one.id === id) ?? row;
    showChat({ id, parts: partsOf(saved.turns, now.updatedAt, saved.dir), busy: false, facts: saved.facts });
    void readPulls(id, now.dir);
    return OK;
  };

  /** The pull requests of an open conversation's folder: asked once, then again after a while. */
  const readPulls = async (id: string, dir: string): Promise<void> => {
    const known = pulls.get(dir);
    if (dir === "" || (known !== undefined && deps.now() - known.at < PULLS_FOR)) return;
    // Kept from the start, so that a second look does not ask again.
    pulls.set(dir, { remote: known?.remote ?? [], local: known?.local ?? [], at: deps.now() });
    const found = await port.pulls(realId(id)).catch(() => null);
    if (disposed || found === null) return;
    pulls.set(dir, { ...found, at: deps.now() });
    drawChats();
  };

  /** Sends a question in a conversation of Chats, after `before`, and shows the answer as it is written. */
  const runIn = (id: string, who: With, dir: string, before: readonly ConversationPart[], at: number, words: string): void => {
    const run: Run = { stopped: false, chat: id, code: who.agent };
    running = run;
    reading += 1;
    const facts = opened.get(id)?.facts ?? null;
    const asked = [...before, userPart(`p${at}`, words, deps.now())].slice(-MAX_PARTS + 1);
    const answerId = `p${at + 1}`;
    const changes: FileChange[] = [];
    let said = "";
    let drawn = 0;
    const show = (part: ConversationPart | null, busy: boolean): void => {
      if (!opened.has(id)) return;
      showChat({ id, parts: part === null ? asked : [...asked, part], busy, facts });
    };
    const answer = (text: string, streaming: boolean): ConversationPart => agentPart(answerId, text, deps.now(), { streaming, edits: touchedOf(changes, dir, MAX_PART_EDITS) });
    opened.set(id, { id, parts: [], busy: true, facts });
    show(answer("", true), true);
    stopShown = () => show(said === "" && changes.length === 0 ? null : answer(said, false), false);
    let over = false;
    stopLive = () => {
      over = true;
    };
    void port
      .live((part) => {
        if (over || run.stopped || disposed) return;
        if ("change" in part) changes.push(part.change);
        else said = part.text;
        const now = deps.now();
        if ("text" in part && now - drawn < DRAW_EVERY) return;
        drawn = now;
        show(answer(said, true), true);
      })
      .then(
        (off) => {
          if (over) off();
          else
            stopLive = () => {
              over = true;
              off();
            };
        },
        // Not followed: the whole answer comes at the end.
        () => undefined,
      );
    void port
      .send(words)
      .then(
        (reply) => {
          if (typeof reply.conversationId === "string" && draft?.id === id && reply.conversationId !== id) alias.set(reply.conversationId, id);
          if (run.stopped) return true;
          said = reply.text.trim();
          show(said === "" ? agentPart(answerId, "The answer was empty.", deps.now(), { byPeika: true }) : answer(said, false), false);
          set({ answer: { id: `turn-${++turns}`, question: oneLine(words, MAX_SAID), text: cut(said, MAX_ANSWER) } });
          return true;
        },
        (err: unknown) => {
          if (run.stopped) return false;
          const why = reasonOf(err, MAX_ANSWER);
          show(agentPart(answerId, why === "not allowed" || why === "" ? `${who.name} did not answer.` : why, deps.now(), { byPeika: true }), false);
          return false;
        },
      )
      .then(async (answered) => {
        stopLive();
        if (running === run) running = null;
        if (disposed) return;
        await relist();
        // What it did is in its session now. A failure is only here: it stays on show.
        if (answered && !run.stopped && onShow === id && listed.some((one) => one.id === id)) await readChat(id);
      });
  };
  let stopShown = (): void => undefined;

  /** A question typed in Chats: the chat goes on from that conversation, then the question goes. */
  const sendChat = async (id: string, text: string): Promise<AskResult> => {
    const words = text.trim();
    if (words === "") return refuse("There is nothing to send.");
    if (draft?.id === id) return sendNew(draft, words);
    const asked = listed.find((one) => one.id === id);
    const can = asked === undefined ? null : canSend(asked, false, deps.sessions());
    if (can?.ok === false) return refuse(can.reason.text);
    return withOne(id, async (row) => {
      const saved = await carryOn(id);
      if ("refused" in saved) return saved.refused;
      if (disposed || row.with === null) return OK;
      runIn(id, row.with, saved.dir, partsOf(saved.turns, row.updatedAt, saved.dir), saved.turns.length, words);
      return OK;
    });
  };

  /** A question in the new chat, with whoever the settings say. */
  const sendNew = async (chat: Draft, words: string): Promise<AskResult> => {
    const wait = notNow();
    if (wait !== null) return wait;
    const settings = box(deps.settings());
    const who = answererOf(settings);
    if (who === null) return refuse("Choose who answers in Peika's own window first.");
    if (!inDraft) {
      opening = true;
      try {
        await port.reset();
      } finally {
        opening = false;
      }
      inDraft = true;
    }
    const before = opened.get(chat.id)?.parts ?? [];
    draft = { ...chat, title: chat.title || oneLine(words, 60), at: deps.now() };
    runIn(chat.id, { ...who, agent: who.id === CLAUDE_CODE }, textOf(settings["claudeCodeDir"]), before, Number(before.at(-1)?.id.slice(1) ?? -1) + 1, words);
    return OK;
  };

  const stopChat = (id: string): AskResult => {
    const run = running;
    if (run === null || run.stopped || run.chat !== id) return refuse("Nothing is being written.");
    letGo(run);
    stopLive();
    stopShown();
    return OK;
  };

  /** The models of a provider, asked for when the user picks it. */
  const listModels = async (id: string): Promise<AskResult> => {
    if (!answerers().some((one) => one.id === id)) return refuse("Peika does not have this one.");
    if ((offered.get(id)?.models.length ?? 0) > 0) return OK;
    offered.set(id, { models: [], note: "Asking for its models…" });
    drawChats();
    try {
      const models = await port.models(id);
      offered.set(id, { models, note: models.length === 0 ? "It has no models." : "" });
    } catch (err) {
      offered.set(id, { models: [], note: reasonOf(err, 80) || "It did not answer." });
    }
    if (!disposed) drawChats();
    return OK;
  };

  const claudeOf = (ask: Extract<Ask, { type: "choose-chat-model" }>): ClaudeChoice | null => {
    const effort = ask.effort === undefined ? undefined : effortKept(ask.effort);
    const mode = ask.mode === undefined ? undefined : modeKept(ask.mode);
    if (effort === null || mode === null) return null;
    return { ...(effort === undefined ? {} : { effort }), ...(mode === undefined ? {} : { mode }) };
  };

  /** The user picked a model, or one of Claude Code's options. A new chat may change who answers; a saved one keeps who it is with. */
  const chooseModel = async (ask: Extract<Ask, { type: "choose-chat-model" }>): Promise<AskResult> => {
    const fail = refuse("Peika could not save this just now.");
    const claude = claudeOf(ask);
    if (claude === null) return refuse("Peika does not have this option.");
    const isNew = draft?.id === ask.id;
    const row = listed.find((one) => one.id === ask.id);
    if (!isNew && row === undefined) return refuse("Peika has no such conversation.");
    const settings = box(deps.settings());
    const from = answererOf(settings);
    const holder = isNew ? from?.id : row?.with?.id;
    if (!isNew && ask.providerId !== holder) return refuse("Start a new chat to ask another one.");
    if (isNew && draft?.title !== "" && ask.providerId !== holder) return refuse("Start a new chat to ask another one.");
    if (row !== undefined && heldBy(row, running?.chat === row.id, deps.sessions()) !== null) return refuse("A running session keeps its own model.");
    const model = offered.get(ask.providerId)?.models.find((one) => modelKey(one.id) === ask.modelId)?.id;
    const onlyOptions = Object.keys(claude).length > 0;
    if (model === undefined && !onlyOptions) return refuse("Peika has no such model.");
    if (onlyOptions && !(await deps.chooseClaude(claude))) return fail;
    if (model === undefined || onlyOptions) return OK;
    if (!isNew) {
      picked.set(ask.id, model);
      drawChats();
      return OK;
    }
    const to = withOf(ask.providerId);
    const keep = async (): Promise<AskResult> => ((await deps.choose({ provider: ask.providerId, model, dir: textOf(box(deps.settings())["claudeCodeDir"]) })) ? OK : fail);
    if (to?.place === "online" && from !== null && from.place !== "online") {
      // What is typed would leave this computer from now on: the user's own click, on a toast that Rust draws.
      void port
        .confirm("Ask an online one?", `From now on your questions go to ${to.name}, online.`, "Use it")
        .then((click) => (click && !disposed ? keep() : undefined))
        .catch(() => undefined);
      return { ok: true, waitingForClick: true };
    }
    return keep();
  };

  const chooseFolder = async (id: string, folder: string | undefined): Promise<AskResult> => {
    if (draft?.id !== id) return refuse("This conversation stays in its folder.");
    let dir: string | null = "";
    if (folder === undefined) dir = await port.pickFolder();
    else if (folder !== NO_FOLDER) dir = [...folderIds].find(([, one]) => one === folder)?.[0] ?? null;
    if (dir === null) return folder === undefined ? OK : refuse("Peika does not know this folder.");
    return (await deps.chooseClaude({ dir })) ? OK : refuse("Peika could not save this just now.");
  };

  const remove = async (id: string): Promise<AskResult> => {
    if (running?.chat === id) return refuse("Peika is still answering in this one.");
    if (draft?.id === id) {
      const used = draft.title !== "";
      draft = null;
      inDraft = false;
      opened.delete(id);
      if (used) await port.reset();
      drawChats();
      return OK;
    }
    const row = listed.find((one) => one.id === id);
    if (row === undefined) return refuse("Peika has no such conversation.");
    if (row.external) return refuse("Claude Code keeps this one: delete it in Claude Code.");
    await port.remove(realId(id));
    opened.delete(id);
    await relist();
    return OK;
  };

  const openPull = async (id: string): Promise<AskResult> => {
    for (const [dir, found] of pulls) {
      const url = found.remote.find((one) => `pull-${folderId(dir)}-${one.number}` === id)?.url;
      if (url !== undefined) {
        await port.openUrl(url);
        return OK;
      }
    }
    return refuse("This branch has no pull request yet.");
  };

  const openSession = async (id: string): Promise<AskResult> => {
    const session = /^claude-code:(.+)$/.exec(id)?.[1];
    if (session === undefined || !deps.sessions().some((one) => one.id === id)) return refuse("Peika cannot open this one from here yet.");
    const dir = listed.find((one) => one.session === session)?.dir ?? "";
    return (await port.openSession(session, dir === "" ? null : dir)) ? OK : refuse("Peika could not find its window.");
  };

  let sessionsKey = "[]";

  const startNew = async (): Promise<AskResult> => {
    if (running !== null) return refuse("Peika is still answering the last one.");
    if (opening) return refuse("Peika is still opening a conversation.");
    await port.reset();
    if (draft !== null) opened.delete(draft.id);
    draft = { id: `new-${++drafts}`, title: "", at: deps.now() };
    inDraft = true;
    set({ turn: NO_TURN, answer: null });
    if (areas.chats.feed.state === "live") drawChats();
    return OK;
  };

  return {
    areas: () => areas,
    settingsChanged() {
      const next = lineNow();
      if (JSON.stringify(next) !== JSON.stringify(areas.line)) set({ line: next });
      if (areas.chats.feed.state === "live") drawChats();
    },
    sessionsChanged() {
      if (areas.chats.feed.state !== "live") return;
      const ids = new Set(listed.flatMap((row) => (row.session === "" ? [] : [`claude-code:${row.session}`])));
      const key = JSON.stringify(deps.sessions().flatMap((one) => (ids.has(one.id) ? [[one.id, one.state]] : [])));
      if (key !== sessionsKey) {
        sessionsKey = key;
        drawChats();
      }
      const row = onShow === null ? undefined : listed.find((one) => one.id === onShow);
      if (row === undefined || row.session === "") return;
      const state = runningOf(row.session, deps.sessions())?.state ?? "";
      // It did something: read again, at once when its state changed, else now and then.
      if (state !== readState || (state !== "" && deps.now() - readAt >= Math.max(READ_EVERY, readTook * READ_REST))) void readChat(row.id);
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
        case "leave-chats":
          onShow = null;
          return OK;
        case "list-models":
          return listModels(ask.providerId);
        case "choose-chat-model":
          return chooseModel(ask);
        case "choose-folder":
          return chooseFolder(ask.id, ask.folderId);
        case "delete-chat":
          return remove(ask.id);
        case "open-pull":
          return openPull(ask.id);
        case "open-session":
          return openSession(ask.id);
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
      stopLive();
    },
  };
}
