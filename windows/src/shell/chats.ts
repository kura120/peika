// Chats, in the Koro glass look: every conversation in one place, in Home's
// glass. On the left the list, by folder, newest first, with a search, each
// with its agent's or provider's mark; Claude Code's own conversations (from a
// terminal, from its app) say so and go on in Claude Code. In the middle the
// open conversation: its folder and branch, the folder's pull requests, the
// history (the same one a running session's detail shows) and the box to
// write in with the model picker: provider chips, then their models, and for
// Claude Code its folder (a dropdown of recent folders, and "Choose a
// folder...", which is the host's own dialog), effort and what it may do. On
// the right, for a conversation with an agent, its session: what it is, its
// last steps and the files it touched; a window too small for three columns has
// a button to the session's own page instead.
//
// A chat that Koro keeps can be deleted. It leaves the list at once and is
// forgotten a few seconds later, or when Chats closes, unless Undo is pressed.
//
// It is built from the snapshot. The box is there only for a conversation that
// can take a message; a streamed answer arrives as the host sends it, drawn per
// notice and never per frame.

import type { AskResult, ChatClaude, ChatProvider, ChatRow, ClaudeEffort, ClaudeMode, SessionDetail, Snapshot, ThemeHost } from "../contract/index";
import { h, labelNode, send, type BarWords, type Memory } from "./bar-dom";
import { glassLayers } from "./card";
import { agentMarkOf } from "./agent-mark";
import { agoOf, buildComposer, buildHistory, edgeFade, type ConvoDeps } from "./convo";
import { convoIcon } from "./convo-icons";
import { folderField, type FolderChoice, type FolderField } from "./folders";
import { fill } from "./locale";
import { CHATS_THREE, CHATS_WIDTH, card, createPage, pbutton, pibutton, type Page, type PageDeps } from "./page";
import { buildSessionCards } from "./session-cards";
import { setTip } from "./tip";

export interface ChatsHooks {
  home(): void;
  close(): void;
  /** A running session's detail. */
  session(id: string): void;
  hideTip(): void;
}

export interface ChatsDeps extends PageDeps {
  readonly words: BarWords;
  readonly memory: Memory;
  readonly now: () => number;
  readonly hooks: ChatsHooks;
}

export interface ChatsOpts {
  /** Show this conversation. */
  chat?: string;
  /** A new chat (with `ask`: that question sent at once; with `draft`: those words in its box, for the user to send). */
  fresh?: { providerId?: string; ask?: string; draft?: string };
  /** The model picker open (a still, for screenshots). */
  picker?: boolean;
  from?: "home" | "session" | "rest";
}

export interface ChatDraft {
  readonly chat: string;
  readonly text: string;
}

export interface ChatsView extends Page {
  show(opts: ChatsOpts): void;
  /** What is in the box, unsent, and the chat it is for; null when it is empty. */
  draft(): ChatDraft | null;
  clearDraft(): void;
  update(): void;
  /** Esc: closes the folder list or the picker first (true), else nothing (false). */
  back(): boolean;
}

const span = (cls: string, value: string): HTMLSpanElement => h("span", cls, value);
type Effort = Exclude<ClaudeEffort, "unknown">;
type Mode = Exclude<ClaudeMode, "unknown">;
/** How long a deleted chat can come back. */
const UNDO_MS = 6000;
const EFFORTS: readonly Effort[] = ["default", "low", "medium", "high", "max"];
const MODES: readonly Mode[] = ["ask", "accept-edits", "plan", "auto"];

export function buildChats(deps: ChatsDeps): ChatsView {
  const { own, words, hooks } = deps;
  const w = words.chats.chats;
  const cv: ConvoDeps = { own, words, now: deps.now };
  const snap = (): Snapshot => deps.snapshot();
  const ask = (request: Parameters<ThemeHost["ask"]>[0]): ReturnType<ThemeHost["ask"]> => deps.host.ask(request);
  const fire = (request: Parameters<ThemeHost["ask"]>[0]): void => void ask(request).then(undefined, () => undefined);
  let cur = "";
  let from: "home" | "session" | "rest" = "rest";
  let known = new Set<string>();
  let waitingNew = false;
  let pendingAsk: string | null = null;
  let pendingDraft: string | null = null;

  /** Deleted here, and not forgotten yet. */
  let leaving: { readonly id: string; readonly stop: () => void } | null = null;
  const gone = new Set<string>();
  const rows = (): readonly ChatRow[] => (snap().chats.feed.state === "live" ? snap().chats.items.filter((c) => !gone.has(c.id)) : []);
  /** Its words may not be here yet: a new chat's title is Koro's own, a saved one's is not. */
  const saved = (c: ChatRow): boolean => c.title.source === "outside";
  const chat = (): ChatRow | undefined => rows().find((c) => c.id === cur);
  const providers = (): readonly ChatProvider[] => snap().chats.providers;
  const providerOf = (c: ChatRow): ChatProvider | undefined => providers().find((p) => p.id === c.providerId);
  const nameOf = (c: ChatRow): string => providerOf(c)?.name.text ?? "";
  const folderName = (id: string | null): string | null => (id === null ? null : (snap().chats.folders.find((f) => f.id === id)?.name.text ?? null));
  const sessionRunning = (c: ChatRow): boolean => c.sessionId !== null && snap().sessions.some((s) => s.id === c.sessionId && (s.state === "working" || s.state === "needs-you"));

  // ── head ──
  const newBtn = pbutton("pk-d-hbtn pk-pg-reveal", () => newChat(), own, convoIcon("plus"), span("", w.newChat));
  setTip(newBtn, w.newChatTip, false);
  const homeHint = h("span", "pk-kbd", "Esc");
  const homeBtn = pbutton("pk-d-hbtn pk-pg-reveal", () => hooks.home(), own, convoIcon("home"), span("", words.chats.detail.home), homeHint);
  const closeBtn = pibutton(own, "x", words.chats.detail.close, "pk-pib-sq pk-pg-reveal", () => hooks.close());
  const head = h("div", "pk-pg-head", h("div", "pk-sb22 pk-c1 pk-pg-reveal pk-pg-title", w.title), h("i", "pk-grow"), newBtn, homeBtn, closeBtn);

  // ── the list ──
  const search = h("input", "pk-s-search pk-m13");
  search.type = "text";
  search.placeholder = w.search;
  search.spellcheck = false;
  search.autocomplete = "off";
  search.setAttribute("aria-label", w.search);
  const typed = (): string => search.value ?? "";
  const listEl = h("div", "pk-ch-list");
  listEl.setAttribute("role", "list");
  const listSc = h("div", "pk-ch-sc", listEl);
  const fadeList = edgeFade(own, listSc, listEl);
  const undoLine = h("div", "pk-ch-undo pk-r12 pk-c2");
  undoLine.setAttribute("role", "status");
  const side = card("pk-ch-side", h("label", "pk-s-find", convoIcon("search"), search), undoLine, listSc);
  const rowOf = new Map<string, HTMLElement>();

  const TAG = { terminal: w.fromTerminal, app: w.fromApp } as const;
  function drawRow(c: ChatRow): HTMLElement {
    const running = sessionRunning(c);
    const tag = c.owner === "terminal" || c.owner === "app" ? span("pk-ch-tag pk-m10", TAG[c.owner]) : null;
    if (tag) setTip(tag, w.keptTip, false);
    const live = c.busy;
    const sub = h(
      "span",
      "pk-ch-sub pk-m11 pk-c2",
      h("span", "pk-ch-subt", ...(running ? [h("i", `pk-ch-run${live ? " live" : ""}`)] : []), `${running ? (live ? w.writing : w.running) : nameOf(c)} · ${agoOf(c.updatedAt, deps.now(), words.chats.convo)}`),
      ...(tag ? [tag] : []),
    );
    const b = h("button", `pk-ch-row${c.id === cur ? " on" : ""}`, agentMarkOf(nameOf(c), 22), h("span", "pk-ch-txt", h("bdi", "pk-sb13 pk-c1 pk-ch-t", c.title.text), sub));
    b.type = "button";
    b.setAttribute("role", "listitem");
    if (c.id === cur) b.setAttribute("aria-current", "true");
    b.setAttribute("aria-label", tag ? fill(w.keptLabel, { title: c.title.text, who: nameOf(c), tag: TAG[c.owner as "terminal" | "app"] }) : `${c.title.text}, ${nameOf(c)}`);
    own.listen(b, "click", () => select(c.id));
    rowOf.set(c.id, b);
    // Koro's own can go; an agent's is the agent's to delete, and one that is being answered waits.
    if (c.owner !== "peika" || c.sessionId !== null || c.busy || !saved(c)) return h("div", "pk-ch-roww", b);
    const del = pibutton(own, "trash", fill(w.deleteTip, { title: c.title.text }), "pk-pib-sq pk-pib-sm pk-ch-del", () => remove(c));
    return h("div", "pk-ch-roww deletable", b, del);
  }

  /** The chat leaves the list now and is forgotten in a moment: until then it can come back. */
  function remove(c: ChatRow): void {
    forget();
    gone.add(c.id);
    leaving = { id: c.id, stop: own.timeout(forget, UNDO_MS) };
    const undo = h("button", "pk-ch-undob pk-sb12", w.undo);
    undo.type = "button";
    own.listen(undo, "click", () => {
      if (leaving?.id !== c.id) return;
      leaving.stop();
      leaving = null;
      gone.delete(c.id);
      sayUndo();
      select(c.id);
    });
    sayUndo(span("", fill(w.deleted, { title: c.title.text })), undo);
    hooks.hideTip();
    if (cur === c.id) {
      const next = rows().find((one) => one.folderId === c.folderId) ?? rows()[0];
      if (next) return select(next.id, false);
      cur = "";
    }
    updateAll();
  }
  function sayUndo(...kids: HTMLElement[]): void {
    undoLine.replaceChildren(...kids);
    undoLine.classList.toggle("on", kids.length > 0);
  }
  /** The moment to come back is over. */
  function forget(): void {
    if (leaving === null) return;
    const { id, stop } = leaving;
    stop();
    leaving = null;
    sayUndo();
    const back = (reason: string): void => {
      if (own.disposed) return;
      gone.delete(id);
      if (reason !== "") sayUndo(span("", reason));
      updateAll();
    };
    ask({ type: "delete-chat", id }).then((result) => back(result.ok ? "" : result.reason), () => back(words.failed));
  }
  function drawList(): void {
    const q = typed().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (c: ChatRow): boolean => q.every((x) => `${c.title.text} ${folderName(c.folderId) ?? w.noFolder} ${nameOf(c)} ${c.model.name.text}`.toLowerCase().includes(x));
    const groups = new Map<string, ChatRow[]>();
    // A new chat that has not said anything is not in the list until it does (the open one aside).
    for (const c of [...rows()].sort((a, b) => b.updatedAt - a.updatedAt)) {
      if (!hit(c) || (c.parts.length === 0 && !saved(c) && c.id !== cur)) continue;
      const k = folderName(c.folderId) ?? "";
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)?.push(c);
    }
    rowOf.clear();
    const keys = [...groups.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : 0));
    const none = snap().chats.feed;
    listEl.replaceChildren(
      ...keys.flatMap((k) => [h("div", "pk-ch-group pk-m11 pk-c2", convoIcon(k ? "folder" : "chat", 13), span("", k || w.noFolder), span("pk-num pk-ch-n", String(groups.get(k)?.length ?? 0))), ...(groups.get(k) ?? []).map(drawRow)]),
    );
    if (keys.length === 0) listEl.append(span("pk-ch-none pk-r12 pk-c2", none.state === "unavailable" ? none.words.text : typed().trim() ? fill(w.noMatch, { query: typed().trim() }) : w.noChats));
    fadeList();
  }
  own.listen(search, "input", drawList);
  own.listen(search, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key === "Escape" && typed() !== "") {
      e.preventDefault();
      e.stopPropagation();
      search.value = "";
      drawList();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      listEl.querySelector<HTMLElement>(".pk-ch-row")?.focus();
    }
    if (e.key !== "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) e.stopPropagation();
  });
  own.listen(listEl, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...listEl.querySelectorAll<HTMLElement>(".pk-ch-row")];
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "ArrowUp" && i === 0) search.focus();
    else all[Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  });

  // ── the open conversation ──
  const cMark = h("span", "pk-ch-mark");
  const cTitle = h("bdi", "pk-sb16 pk-c1 pk-ch-title");
  const cWhere = h("span", "pk-ch-where pk-m12 pk-c2");
  const sessBtn = pbutton("pk-ch-sess", () => chat()?.sessionId && hooks.session(chat()?.sessionId ?? ""), own, convoIcon("agents"), span("", w.sessionDetails));
  setTip(sessBtn, w.sessionTip, false);
  const prs = h("div", "pk-ch-prs");
  const prBox = h("div", "pk-ch-prbox", h("span", "pk-ch-prl pk-m11 pk-c2", convoIcon("pr", 13), w.prs), prs);
  const hist = buildHistory(cv, "pk-ch-hist");
  const empty = h("div", "pk-ch-empty");
  const pickMark = h("span", "pk-pk-mark");
  const pickName = span("pk-m12 pk-c1", "");
  const pickBtn = h("button", "pk-pk-btn", pickMark, pickName, convoIcon("down", 14));
  pickBtn.type = "button";
  pickBtn.setAttribute("aria-haspopup", "dialog");
  pickBtn.setAttribute("aria-expanded", "false");
  const optLine = span("pk-m11 pk-c2 pk-pk-opts", "");
  const composer = buildComposer(cv, {
    placeholder: w.askAnything,
    send: (text) => sendText(text),
    stop: () => cur && fire({ type: "stop-chat", id: cur }),
    extra: [pickBtn, optLine],
  });
  // ── its session ──
  /** A chat that is not running has its detail under its own id. */
  const detailOf = (c: ChatRow | undefined): SessionDetail | undefined =>
    c === undefined || snap().details.feed.state !== "live" ? undefined : snap().details.items.find((d) => d.sessionId === c.sessionId || d.sessionId === c.id);
  const cards = buildSessionCards(
    { ...cv, memory: deps.memory, ask },
    {
      detail: () => detailOf(chat()),
      agent: () => (chat() ? nameOf(chat() as ChatRow) : ""),
      known: () => {
        const c = chat();
        const folder = folderName(c?.folderId ?? null);
        return { folder: folder === null ? null : { text: folder, source: "outside" }, branch: c?.branch ?? null, model: c?.model.name ?? null };
      },
      session: () => chat()?.sessionId ?? null,
      reading: () => reading(),
      nothing: () => {
        const feed = snap().details.feed;
        return feed.state === "unavailable" ? feed.words.text : reading() ? "" : words.chats.detail.nothing;
      },
      stop: () => {
        const c = chat();
        const s = snap();
        if (!c) return null;
        const tip = fill(words.chats.detail.stopTip, { name: c.title.text });
        // What Koro asked it, or the job it runs; a session at work in its own window stops there.
        if (c.busy && c.stop.ok) return { tip, pending: false, run: () => fire({ type: "stop-chat", id: c.id }) };
        const job = s.jobs.feed.state === "live" && c.sessionId !== null ? s.jobs.jobs.find((j) => j.sessionId === c.sessionId && j.stop.ok) : undefined;
        return job ? { tip, pending: false, run: () => fire({ type: "stop-job", id: job.id }) } : null;
      },
    },
  );
  /** Its words were asked for and are not here yet. */
  const reading = (): boolean => {
    const c = chat();
    return c !== undefined && saved(c) && c.parts.length === 0 && loadFailed === "";
  };
  const sideCol = h("div", "pk-pg-col pk-d-left pk-ch-session", ...cards.els);
  let three = true;
  const main = card("pk-ch-main", h("div", "pk-ch-hd", cMark, h("div", "pk-ch-hdt", cTitle, cWhere), sessBtn), prBox, hist.el, composer.el, cards.sheet);

  // ── the picker ──
  const pkChips = h("div", "pk-pk-chips");
  pkChips.setAttribute("role", "radiogroup");
  pkChips.setAttribute("aria-label", w.provider);
  const pkModels = h("div", "pk-pk-models");
  pkModels.setAttribute("role", "radiogroup");
  pkModels.setAttribute("aria-label", w.model);
  const pkCC = h("div", "pk-pk-cc");
  const pkNote = span("pk-r12 pk-c2 pk-pk-note", "");
  const picker = h("div", "pk-pk", span("pk-m11 pk-c2 pk-pk-l", w.provider), pkChips, span("pk-m11 pk-c2 pk-pk-l", w.model), pkModels, pkCC, pkNote);
  picker.classList.add("pk-card", "pk-rim");
  picker.dataset["rim"] = "soft";
  picker.dataset["light"] = "off";
  picker.append(...glassLayers());
  picker.setAttribute("role", "dialog");
  picker.setAttribute("aria-label", w.pickerLabel);
  let pkProvider = "";
  let ffield: FolderField | null = null;
  const locked = (c: ChatRow): string | null =>
    c.sessionId !== null ? fill(w.lockedSession, { name: c.title.text, agent: nameOf(c) }) : c.owner === "terminal" || c.owner === "app" ? w.lockedKept : null;
  let why = "";
  const pickerOpen = (): boolean => picker.classList.contains("on");

  const seg = <T extends string>(label: string, values: readonly T[], names: Readonly<Record<T, string>>, get: () => T, set: (v: T) => void): HTMLElement => {
    const box = h("div", "pk-seg");
    box.setAttribute("role", "radiogroup");
    box.setAttribute("aria-label", label);
    for (const v of values) {
      const b = h("button", `pk-seg-o pk-m12${get() === v ? " on" : ""}`, names[v]);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(get() === v));
      own.listen(b, "click", () => set(v));
      box.append(b);
    }
    return h("div", "pk-pk-opt", span("pk-m12 pk-c2 pk-pk-ol", label), box);
  };
  const claudeOf = (c: ChatRow): ChatClaude => c.claude ?? { folderId: c.folderId, effort: "default", mode: "ask" };
  const choose = (c: ChatRow, p: ChatProvider, modelId: string, o: { effort?: ClaudeEffort; mode?: ClaudeMode } = {}): void =>
    void ask({ type: "choose-chat-model", id: c.id, providerId: p.id, modelId, ...o }).then((result) => heard(c.id, "", result), () => undefined);

  function drawPicker(): void {
    const c = chat();
    if (!c) return;
    const lock = locked(c);
    const kept = c.owner === "terminal" || c.owner === "app";
    pkChips.replaceChildren(
      ...providers().map((p) => {
        const off = c.sessionId !== null || (kept && p.place !== "agent");
        const other = p.id !== c.providerId && saved(c);
        const b = h("button", `pk-pk-chip${p.id === pkProvider ? " on" : ""}`, agentMarkOf(p.name.text, 16), span("pk-m12", p.place === "this-computer" && providers().filter((one) => one.place === "this-computer").length === 1 ? w.thisComputer : p.name.text));
        b.type = "button";
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(p.id === pkProvider));
        b.disabled = off || other;
        setTip(b, other ? w.otherInNew : p.note ? `${p.name.text} · ${p.note.text}` : p.name.text, false);
        own.listen(b, "click", () => {
          pkProvider = p.id;
          listModels();
          drawPicker();
        });
        return b;
      }),
    );
    const prov = providers().find((p) => p.id === pkProvider) ?? providers()[0];
    pkModels.replaceChildren(
      ...(prov?.models ?? []).map((m) => {
        const on = c.providerId === prov?.id && c.model.id === m.id;
        const b = h("button", `pk-pk-model${on ? " on" : ""}`, h("i", "pk-pk-ck", ...(on ? [convoIcon("check", 14)] : [])), span("pk-m13 pk-c1", m.name.text), ...(m.note ? [span("pk-m11 pk-c2", m.note.text)] : []));
        b.type = "button";
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(on));
        b.disabled = c.sessionId !== null || !c.send.ok;
        own.listen(b, "click", () => prov && choose(c, prov, m.id));
        return b;
      }),
    );
    // None yet: what the provider said, or that it is being asked.
    if (prov && prov.models.length === 0 && prov.note) pkModels.append(span("pk-r12 pk-c2 pk-d-pad", prov.note.text));
    ffield = null;
    pkCC.replaceChildren();
    if (prov?.place === "agent" && providerOf(c)?.place === "agent" && c.sessionId === null && c.send.ok) {
      const o = claudeOf(c);
      ffield = folderField(
        { own, words, now: deps.now },
        {
          folders: () => snap().chats.folders,
          get: () => o.folderId,
          none: true,
          dialog: () => snap().chats.chooseFolder.ok,
          opened: () => hooks.hideTip(),
          pick: (choice: FolderChoice) => {
            if (choice.kind === "folder") fire({ type: "choose-folder", id: c.id, folderId: choice.id });
            else if (choice.kind === "none") fire({ type: "choose-folder", id: c.id, folderId: "none" });
            else if (choice.kind === "dialog") {
              closePicker();
              fire({ type: "choose-folder", id: c.id });
            }
          },
        },
      );
      pkCC.append(
        h("i", "pk-pk-sep"),
        // A conversation that began in a folder stays there.
        ...(saved(c) ? [] : [h("div", "pk-pk-opt", span("pk-m12 pk-c2 pk-pk-ol", w.folder), ffield.el)]),
        seg(w.effort, EFFORTS, words.chats.chats.efforts, () => o.effort === "unknown" ? "default" : o.effort, (v) => choose(c, prov, c.model.id, { effort: v })),
      );
      if (o.folderId) pkCC.append(seg(w.permissions, MODES, words.chats.chats.modes, () => (o.mode === "unknown" ? "ask" : o.mode), (v) => choose(c, prov, c.model.id, { mode: v })));
    }
    const cc = providerOf(c);
    pkNote.textContent =
      lock ??
      (cc?.place === "agent" ? (c.folderId ? w.noteCode : w.noteNoFolder) : cc?.place === "this-computer" ? w.noteHere : fill(w.noteOnline, { name: cc?.name.text ?? "" }));
  }
  function syncPick(): void {
    const c = chat();
    if (!c) return;
    const p = providerOf(c);
    pickMark.replaceChildren(agentMarkOf(nameOf(c), 16));
    pickName.textContent = p?.place === "this-computer" ? `${w.thisComputer} · ${c.model.name.text}` : `${nameOf(c)} · ${c.model.name.text}`;
    pickBtn.hidden = providers().length === 0;
    const o = c.claude;
    if (why !== "") optLine.textContent = why;
    else optLine.textContent =
      p?.place === "agent" && o && c.sessionId === null
        ? [folderName(o.folderId) ?? w.chatOnly, fill(w.optLine, { effort: words.chats.chats.efforts[o.effort === "unknown" ? "default" : o.effort].toLowerCase() }), o.folderId ? words.chats.chats.modes[o.mode === "unknown" ? "ask" : o.mode] : null].filter(Boolean).join(" · ")
        : "";
    setTip(pickBtn, locked(c) ?? w.switchTip, false);
  }
  /** The models of the provider on show are asked for when it is looked at. */
  function listModels(): void {
    if (providers().find((p) => p.id === pkProvider)?.models.length === 0) fire({ type: "list-models", providerId: pkProvider });
  }
  function openPicker(): void {
    const c = chat();
    if (!c) return;
    pkProvider = c.providerId;
    listModels();
    drawPicker();
    const host = page.node.getBoundingClientRect();
    const r = pickBtn.getBoundingClientRect();
    picker.style.setProperty("--pk-pk-left", `${Math.max(8, r.left - host.left - 6)}px`);
    picker.style.setProperty("--pk-pk-bottom", `${host.bottom - r.top + 10}px`);
    picker.classList.add("on");
    pickBtn.setAttribute("aria-expanded", "true");
    (picker.querySelector<HTMLElement>(".pk-pk-chip.on:not(:disabled)") ?? picker.querySelector<HTMLElement>(".pk-pk-chip:not(:disabled)"))?.focus({ preventScroll: true });
  }
  function closePicker(focusBack = false): void {
    if (!pickerOpen()) return;
    picker.classList.remove("on");
    pickBtn.setAttribute("aria-expanded", "false");
    if (focusBack) pickBtn.focus({ preventScroll: true });
  }
  own.listen(pickBtn, "click", () => (pickerOpen() ? closePicker() : openPicker()));
  own.listen(document, "pointerdown", (event) => {
    const t = event.target as Node;
    if (pickerOpen() && !picker.contains(t) && !pickBtn.contains(t)) closePicker();
  });

  // ── showing one ──
  function drawHead(): void {
    const c = chat();
    if (!c) return;
    cMark.replaceChildren(agentMarkOf(nameOf(c), 28));
    cTitle.textContent = c.title.text;
    const folder = folderName(c.folderId);
    const tag = c.owner === "terminal" || c.owner === "app" ? span("pk-ch-tag pk-m10", TAG[c.owner]) : null;
    cWhere.replaceChildren(
      ...(folder
        ? [convoIcon("folder", 13), labelNode({ text: folder, source: "outside" }, "pk-mono12"), ...(c.branch ? [convoIcon("branch", 13), labelNode(c.branch, "pk-mono12")] : [])]
        : [span("", providerOf(c)?.place === "agent" ? w.chatOnly : `${providerOf(c)?.place === "this-computer" ? w.thisComputer : nameOf(c)} · ${c.model.name.text}`)]),
      ...(tag ? [tag] : []),
    );
    const sess = c.sessionId !== null && snap().sessions.some((s) => s.id === c.sessionId);
    sessBtn.hidden = !sess || three;
    const pulls = c.folderId ? snap().chats.pulls.filter((p) => p.folderId === c.folderId) : [];
    prBox.hidden = pulls.length === 0;
    prs.replaceChildren(
      ...pulls.map((p) => {
        const b = h(
          "button",
          `pk-pr pk-pr-${p.state}${c.branch?.text === p.branch.text ? " mine" : ""}`,
          h("i", "pk-pr-dot"),
          ...(p.n ? [span("pk-m12 pk-c2 pk-num", `#${p.n}`)] : []),
          h("bdi", "pk-m12 pk-c1", p.title.text),
          ...(p.state === "draft" ? [span("pk-pr-st pk-m10", w.draft)] : p.state === "local" ? [span("pk-pr-st pk-m10", w.notPushed)] : []),
          ...(p.checks ? [h("i", `pk-pr-ck ${p.checks}`, convoIcon(p.checks === "pass" ? "check" : p.checks === "fail" ? "x" : "timer", 12))] : []),
        );
        b.type = "button";
        // A branch that has no pull request has nothing to open.
        if (p.n) own.listen(b, "click", () => fire({ type: "open-pull", id: p.id }));
        else b.disabled = true;
        setTip(b, p.n ? `#${p.n} · ${p.branch.text}` : p.branch.text, false);
        return b;
      }),
    );
    syncPick();
    prs.classList.toggle("more", prs.scrollWidth - prs.scrollLeft - prs.clientWidth > 2);
  }
  own.listen(prs, "scroll", () => prs.classList.toggle("more", prs.scrollWidth - prs.scrollLeft - prs.clientWidth > 2), { passive: true });
  function drawEmpty(): void {
    const c = chat();
    if (!c) return;
    const folder = folderName(c.folderId);
    if (saved(c)) {
      // Its words are being read, or could not be.
      empty.replaceChildren(...(loadFailed === "" ? [] : [span("pk-r12 pk-c2", loadFailed)]));
      return;
    }
    empty.replaceChildren(agentMarkOf(nameOf(c), 40), span("pk-sb16 pk-c1", w.startTitle), span("pk-r12 pk-c2", providerOf(c)?.place === "agent" && folder ? fill(w.startFolder, { folder }) : w.startPick));
  }
  function drawHeadAndSession(): void {
    drawSession();
    drawHead();
  }
  let shownId = "";
  let shownEmpty = false;
  let loaded = "";
  let loadFailed = "";
  /** Asks for a conversation's words: the app keeps only the open one's. */
  function load(id: string): void {
    loaded = id;
    loadFailed = "";
    ask({ type: "open-chat", id }).then(
      (result) => {
        if (result.ok || own.disposed || cur !== id) return;
        loadFailed = result.reason;
        drawEmpty();
      },
      () => undefined,
    );
  }
  /** The session is there for a conversation with an agent, when there is room. */
  function drawSession(): void {
    const c = chat();
    three = deps.theme.getBoundingClientRect().width >= CHATS_THREE;
    sideCol.hidden = !three || c === undefined || providerOf(c)?.place !== "agent";
    if (!sideCol.hidden) cards.draw();
  }
  function drawConvo(): void {
    const c = chat();
    drawSession();
    if (!c) {
      shownId = "";
      main.hidden = true;
      return;
    }
    main.hidden = false;
    if (saved(c) && loaded !== c.id) load(c.id);
    drawHead();
    drawEmpty();
    if (shownId !== c.id) {
      // A conversation that comes in (another row, or a new chat) rises into place; the first one shown with the page does not.
      if (shownId !== "") main.dataset["swap"] = main.dataset["swap"] === "a" ? "b" : "a";
      shownId = c.id;
      cards.reset();
      hist.show(c.parts, nameOf(c), empty);
    } else if (shownEmpty && saved(c) && c.parts.length > 0) hist.show(c.parts, nameOf(c), empty);
    else hist.update(c.parts);
    shownEmpty = c.parts.length === 0;
    composer.busy(c.busy);
    composer.enable(c.send.ok, c.send.ok ? "" : c.send.reason.text || w.cannotSend);
    if (c.send.ok) composer.setPlaceholder(c.parts.length ? fill(w.continueWith, { name: nameOf(c) }) : w.askAnything);
    for (const [id, b] of rowOf) {
      b.classList.toggle("on", id === c.id);
      if (id === c.id) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    }
    if (pickerOpen()) drawPicker();
  }
  function select(id: string, focus = true): void {
    closePicker();
    ffield?.close();
    cur = id;
    why = "";
    load(id);
    drawList();
    drawConvo();
    if (focus && page.shown) composer.focus();
  }
  function newChat(providerId?: string): void {
    if (!snap().chats.newChat.ok) return;
    known = new Set(rows().map((c) => c.id));
    waitingNew = true;
    send({ memory: deps.memory, ask, own }, "chats:new", { type: "new-chat", ...(providerId ? { providerId } : {}) }, () => undefined);
  }
  function sendText(text: string): void {
    const c = chat();
    if (!c) return;
    why = "";
    send({ memory: deps.memory, ask: (request) => ask(request).then((result) => (heard(c.id, text, result), result)), own }, `chats:send:${c.id}`, { type: "send-chat", id: c.id, text }, () => undefined);
  }
  /** A question that did not go comes back to the box, with the reason beside it. */
  function heard(id: string, text: string, result: AskResult): void {
    if (own.disposed || cur !== id) return;
    why = !result.ok ? result.reason : result.waitingForClick === true ? words.running.confirm : "";
    if (!result.ok && (composer.input.value ?? "") === "") composer.input.value = text;
    syncPick();
  }

  const grid = h("div", "pk-pg-grid pk-ch-grid", side, main, sideCol);
  const page = createPage(deps, { cls: "pk-chats", label: w.title, head, grid, extra: [picker], width: CHATS_WIDTH });
  own.listen(page.node, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key === "Escape" && ffield?.isOpen()) {
      e.preventDefault();
      e.stopPropagation();
      ffield.close(true);
    } else if (e.key === "Escape" && pickerOpen()) {
      e.preventDefault();
      e.stopPropagation();
      closePicker(true);
    }
  });

  function updateAll(): void {
    newBtn.hidden = !snap().chats.newChat.ok;
    if (waitingNew) {
      const fresh = rows().find((c) => !known.has(c.id));
      if (fresh) {
        waitingNew = false;
        cur = fresh.id;
        if (pendingAsk !== null) {
          const text = pendingAsk;
          pendingAsk = null;
          fire({ type: "send-chat", id: fresh.id, text });
        }
        if (pendingDraft !== null) composer.fill(pendingDraft);
        pendingDraft = null;
        if (page.shown) window.queueMicrotask(() => composer.focus());
      }
    }
    if (!chat()) cur = rows().find((c) => c.parts.length > 0)?.id ?? rows()[0]?.id ?? "";
    drawList();
    drawConvo();
  }

  return {
    ...page,
    get shown() {
      return page.shown;
    },
    show(opts) {
      if (opts.from) from = opts.from;
      homeHint.hidden = from !== "home";
      setTip(closeBtn, from === "home" ? words.chats.detail.closeWithHome : words.chats.detail.closeTip);
      if (!page.shown && typed() !== "") search.value = "";
      if (opts.fresh) {
        pendingAsk = opts.fresh.ask ?? null;
        pendingDraft = opts.fresh.draft ?? null;
        newChat(opts.fresh.providerId);
      } else if (opts.chat && rows().some((c) => c.id === opts.chat)) {
        cur = opts.chat;
        load(opts.chat);
      } else if (!page.shown) loaded = "";
      updateAll();
      if (opts.picker) own.timeout(openPicker, 0);
    },
    draft() {
      const text = (composer.input.value ?? "").trim();
      return text === "" || cur === "" ? null : { chat: cur, text };
    },
    clearDraft: () => composer.fill(""),
    update: updateAll,
    layout() {
      page.layout();
      if (chat()) drawHeadAndSession();
    },
    close(handoff) {
      closePicker();
      ffield?.close();
      forget();
      cards.reset();
      fire({ type: "leave-chats" });
      hooks.hideTip();
      return page.close(handoff);
    },
    back() {
      if (ffield?.isOpen()) {
        ffield.close(true);
        return true;
      }
      if (pickerOpen()) {
        closePicker(true);
        return true;
      }
      return cards.back();
    },
  };
}
