// A session's detail (round 11): what one running task is, does and has
// done, opened from its row in Home, its notification card or its
// suggestion in the bar. Home's scrim and glass, Home's opening: Home's cards
// leave as these arrive, Esc goes back. A head (the agent's mark, the task,
// how it is doing and for how long), and two columns: on the left what it
// is (folder, branch, model; Open in terminal, Stop), its last steps as they
// happen and the files it touched (Review changes); on the right its
// conversation — the same one Chats shows — with a box to write to it.
//
// A request this session waits on shows at the top of the conversation with
// one button, which opens the request window: nothing is ever allowed here.
// One session ("Summer pages") goes on working while you watch it, on timers;
// when it stops, nothing runs.

import { h, glass } from "./dom";
import { RimGlow } from "./rim";
import { icon } from "./icons";
import { iconButton, setTip } from "./tip";
import { motion } from "./loop";
import { agentMark } from "./agents";
import { buildHistory, buildComposer, editPill, diffView, edgeFade, watch, emit, play, stopWork, isBusy, hasWork, ago, type Convo, type Part, type Edit } from "./convo";
import { SESSIONS, sessionOf, touched, reply, type SessionInfo } from "./talk";
import type { Ask } from "./request";

export interface DetailHooks {
  /** Home, from the Home button. */
  home(): void;
  /** Away entirely (×). */
  close(): void;
  /** Opens the request window on this ask. */
  review(id: string): void;
  /** The request this session waits on, if one does. */
  waitingFor(session: string): Ask | undefined;
  /** Makes this session ask (its work led to a request). */
  raise(askId: string): void;
  /** Stops the task in Home; false if it cannot be. */
  stop(name: string): boolean;
  /** Shows this conversation in Chats. */
  chats(convoId: string): void;
  hideTip(): void;
}

export interface DetailOpts {
  delay?: number;
  /** Where Esc goes back to. */
  from?: "home" | "chats" | "rest";
}

export interface Detail {
  readonly el: HTMLElement;
  open(live: boolean, name: string, opts?: DetailOpts): void;
  close(handoff?: boolean): void;
  closeMs(): number;
  /** Esc: closes the changes sheet if it is open (true), else nothing (false). */
  back(): boolean;
  /** The queue changed: the request line, the status. */
  sync(): void;
  current(): string | null;
}

const STAGGER = 30;
const FIRST = 60;
const C_STAGGER = 20;
const C_CARD = 160;
const REACH = 160;

const STATE_WORD = { working: "Working", waiting: "Waiting for you", done: "Done", failed: "Failed", stopped: "Stopped" } as const;
type Shown = keyof typeof STATE_WORD;

const span = (cls: string, text: string): HTMLSpanElement => h("span", { class: cls }, text);
const mins = (m: number): string => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

export function buildDetail(hooks: DetailHooks): Detail {
  const opened = Date.now();
  let s: SessionInfo = SESSIONS[0];
  let from: "home" | "chats" | "rest" = "home";

  // ── Head ──
  const markBox = h("span", { class: "d-mark" });
  const title = span("sb22 c1 d-title", "");
  const stDot = h("i", { class: "st-dot" });
  const stWord = span("sb12", "");
  const stTime = span("m12 c2 num", "");
  const status = h("span", { class: "st-chip", role: "status" }, stDot, stWord, h("i", { class: "st-sep" }), stTime);
  const chatsBtn = h("button", { class: "btn sq reveal d-hbtn", type: "button", onclick: () => hooks.chats(s.convo.id) }, icon("chat"), span("", "Open in Chats"));
  setTip(chatsBtn, "Show this conversation in Chats");
  const homeHint = h("span", { class: "kbd sm sb10" }, "Esc");
  const homeBtn = h("button", { class: "btn sq reveal s-home", type: "button", onclick: () => hooks.home() }, icon("home"), span("", "Home"), homeHint);
  const closeBtn = iconButton("x", "Close", () => hooks.close(), "ib sq reveal s-close");
  const head = h("div", { class: "s-head d-head" }, h("div", { class: "reveal d-who" }, markBox, title, status), h("i", { style: "flex:1" }), chatsBtn, homeBtn, closeBtn);

  // ── About: folder, branch, model; Open in terminal, Stop ──
  const kv = (ic: Parameters<typeof icon>[0], label: string, val: HTMLElement): HTMLElement => h("div", { class: "d-kv" }, h("span", { class: "d-k m12 c2" }, icon(ic, 14), label), val);
  const folderV = span("mono12 c1 d-v", "");
  const branchV = span("mono12 c1 d-v", "");
  const modelV = span("m12 c1 d-v", "");
  const agentV = h("span", { class: "m12 c1 d-v d-agent" });
  const termNote = span("r12 c2 d-note", "");
  let termTimer = 0;
  const termBtn = h(
    "button",
    {
      class: "btn sq d-act",
      type: "button",
      onclick: () => {
        termNote.textContent = `Opened Windows Terminal in C:\\dev\\${s.folder}, on ${s.branch}.`;
        window.clearTimeout(termTimer);
        termTimer = window.setTimeout(() => (termNote.textContent = ""), 4000);
      },
    },
    icon("terminal"),
    span("", "Open in terminal"),
  );
  setTip(termBtn, "Open a terminal in this session's folder");
  const stopBtn = h("button", { class: "btn sq d-act red", type: "button", onclick: () => stopSession() }, icon("stop"), span("", "Stop"));
  const about = glass(
    h(
      "div",
      { class: "card glass h reveal d-about" },
      h("div", { class: "hd" }, span("b13 c1", "Session")),
      h("div", { class: "d-kvs" }, kv("agents", "Agent", agentV), kv("folder", "Folder", folderV), kv("branch", "Branch", branchV), kv("sparkle", "Model", modelV)),
      h("div", { class: "d-acts" }, termBtn, stopBtn),
      termNote,
    ),
  );

  // ── Activity: its last steps, newest first ──
  const actList = h("div", { class: "d-feed" });
  const actScroll = h("div", { class: "d-feed-sc" }, actList);
  const fadeAct = edgeFade(actScroll, actList, 22);
  const liveTag = span("m11 d-live", "live");
  const activity = glass(h("div", { class: "card glass h reveal d-activity" }, h("div", { class: "hd" }, span("b13 c1", "Activity"), liveTag), actScroll));
  const feedRow = (p: Extract<Part, { kind: "tool" }>): HTMLElement => {
    const more = Boolean(p.edits?.length || p.output);
    const row = h(
      more ? "button" : "div",
      { class: "d-step", type: more ? "button" : undefined, "aria-expanded": more ? "false" : undefined },
      h("i", { class: `tr-ic${p.live ? " live" : ""}` }, icon(p.icon, 14)),
      h("span", { class: "d-step-t" }, span("m12 c1 d-step-l", p.label), p.live ? span("m11 c2 work", "working…") : p.result ? span(`m11 ${p.ok === false ? "bad" : "c2"}`, p.result) : null),
      span("m11 c2 num d-step-at", p.live ? "now" : ago(p.at).replace(" ago", "")),
    );
    const wrap = h("div", { class: "d-stepw" }, row);
    if (more) {
      row.addEventListener("click", () => {
        const open = wrap.classList.toggle("open");
        row.setAttribute("aria-expanded", String(open));
        if (open) {
          const body = h("div", { class: "d-step-body" });
          for (const e of p.edits ?? []) body.append(h("div", { class: "d-mini-hd mono12 c2" }, e.path), diffView(e));
          if (p.output && !p.edits?.length) body.append(h("pre", { class: "tr-out mono12" }, p.output));
          wrap.append(body);
        } else wrap.querySelector(".d-step-body")?.remove();
      });
    }
    return wrap;
  };
  const drawFeed = (): void => {
    const steps = s.convo.parts.filter((p): p is Extract<Part, { kind: "tool" }> => p.kind === "tool").slice(-8).reverse();
    actList.replaceChildren(...steps.map(feedRow));
    fadeAct();
  };

  // ── Files touched, and Review changes ──
  const fileCount = span("sb12 c2", "");
  const pills = h("div", { class: "d-pills" });
  const reviewBtn = h("button", { class: "btn sq d-review", type: "button", onclick: () => openSheet() }, icon("diff"), span("", "Review changes"));
  setTip(reviewBtn, "Every change this session made, file by file");
  const files = glass(h("div", { class: "card glass h reveal d-files" }, h("div", { class: "hd" }, span("b13 c1", "Files touched"), fileCount), pills, reviewBtn));
  const drawFiles = (): void => {
    const list = touched(s.convo);
    fileCount.textContent = String(list.length);
    pills.replaceChildren(...list.map((e) => editPill(e, () => openSheet(e.path))));
    if (!list.length) pills.append(span("r12 c2", "No files yet."));
    reviewBtn.disabled = !list.length;
  };

  // ── The conversation ──
  const hist = buildHistory("d-hist");
  const reqIcon = h("i", { class: "d-req-ic" }, icon("needs"));
  const reqTitle = span("sb13 c1", "");
  const reqWhat = span("mono12 c2 d-req-w", "");
  const reqBtn = h("button", { class: "btn amber d-req-b", type: "button" }, "Review");
  const reqLine = h("div", { class: "d-req", role: "group", "aria-label": "Waiting for your word" }, reqIcon, h("div", { class: "d-req-t" }, reqTitle, reqWhat), reqBtn);
  reqBtn.addEventListener("click", () => reqLine.dataset.ask && hooks.review(reqLine.dataset.ask));
  const composer = buildComposer({
    placeholder: "",
    send: (text) => {
      const c = s.convo;
      c.parts.push({ kind: "user", text, at: Date.now() });
      emit(c, { type: "add", part: c.parts[c.parts.length - 1] });
      play(c, reply(c, text));
    },
    stop: () => stopWork(s.convo),
  });
  const convoCard = glass(h("div", { class: "card glass h reveal d-convo" }, reqLine, hist.el, composer.el));

  // ── The changes sheet (Review changes, or a file pill) ──
  const sheetList = h("div", { class: "d-sheet-list" });
  const sheetSc = h("div", { class: "d-sheet-sc" }, sheetList);
  edgeFade(sheetSc, sheetList);
  const sheetTitle = span("sb14 c1", "");
  const sheetSub = span("m12 c2", "");
  const sheetClose = iconButton("x", "Close the changes (Esc)", () => closeSheet(), "ib sq sm");
  const sheet = glass(h("div", { class: "card glass h d-sheet", role: "dialog", "aria-label": "Changes" }, h("div", { class: "d-sheet-hd" }, icon("diff"), h("div", { class: "d-sheet-t" }, sheetTitle, sheetSub), sheetClose), sheetSc));
  function openSheet(path?: string): void {
    const list = touched(s.convo);
    if (!list.length) return;
    const add = list.reduce((n, e) => n + e.add, 0);
    const del = list.reduce((n, e) => n + e.del, 0);
    sheetTitle.textContent = `Changes on ${s.branch}`;
    sheetSub.textContent = `${list.length} file${list.length === 1 ? "" : "s"} · +${add} −${del}`;
    sheetList.replaceChildren(
      ...list.map((e: Edit) =>
        h(
          "div",
          { class: "d-file", "data-path": e.path },
          h("div", { class: "d-file-hd" }, icon("file", 14), span("mono12 c1", e.path), e.isNew ? span("ep-new sb10", "New") : null, h("i", { style: "flex:1" }), span("ep-add m11 num", `+${e.add}`), span("ep-del m11 num", `−${e.del}`)),
          diffView(e),
        ),
      ),
    );
    sheet.classList.add("on");
    sheetSc.scrollTop = 0;
    if (path) sheetList.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: "start" });
    window.setTimeout(() => sheetClose.focus({ preventScroll: true }), 0);
  }
  function closeSheet(): void {
    sheet.classList.remove("on");
  }

  const el = h(
    "div",
    { id: "session", role: "dialog", "aria-label": "Session", inert: true },
    head,
    h("div", { class: "s-grid d-grid" }, h("div", { class: "col d-left" }, about, activity, files), convoCard),
    sheet,
  );

  // ── State ──
  const waiting = (): Ask | undefined => hooks.waitingFor(s.name);
  const shown = (): Shown => (s.state === "working" && waiting() ? "waiting" : s.state);
  const syncHead = (): void => {
    const st = shown();
    status.className = `st-chip st-${st}${st === "working" && isBusy(s.convo) ? " live" : ""}`;
    stWord.textContent = STATE_WORD[st];
    const m = s.started + Math.floor((Date.now() - opened) / 60000);
    stTime.textContent = st === "working" || st === "waiting" ? `for ${mins(m)}` : `ran ${mins(m)}`;
    setTip(status, st === "waiting" ? `${s.agent} is waiting for your word` : st === "working" ? `${s.agent} is working on it` : `${s.name}: ${STATE_WORD[st].toLowerCase()}`);
    stopBtn.disabled = s.state !== "working";
    setTip(stopBtn, s.state === "working" ? `Stop ${s.name}` : `${s.name} isn't running`);
    liveTag.classList.toggle("on", isBusy(s.convo));
    composer.busy(isBusy(s.convo));
  };
  const syncReq = (): void => {
    const a = waiting();
    reqLine.classList.toggle("on", Boolean(a));
    reqLine.dataset.ask = a?.id ?? "";
    if (a) {
      reqTitle.textContent = a.kind === "question" ? `${a.agent} asks: ${a.title}` : a.bar;
      reqWhat.textContent = a.kind === "question" ? "Answer it in Peika's window" : a.tool?.type === "bash" ? a.tool.cmd : a.tool?.type === "edit" ? a.tool.file : a.tool?.type === "fetch" ? a.tool.url : a.barWhere;
      reqWhat.className = `${a.kind === "question" ? "r12" : "mono12"} c2 d-req-w`;
      reqBtn.textContent = a.kind === "question" ? "Answer" : "Review";
      setTip(reqBtn, a.kind === "question" ? "Open Peika's window to answer" : "Open the request window to allow or deny");
    }
  };
  const draw = (): void => {
    const c: Convo = s.convo;
    markBox.replaceChildren(agentMark(s.agent, 30));
    title.textContent = s.name;
    agentV.replaceChildren(agentMark(s.agent, 16), s.agent);
    folderV.textContent = s.folder;
    branchV.textContent = s.branch;
    modelV.textContent = c.model;
    composer.setPlaceholder(`Send a message to ${s.agent}`);
    termNote.textContent = "";
    closeSheet();
    drawFeed();
    drawFiles();
    syncReq();
    syncHead();
    hist.show(c);
  };

  let unwatch: (() => void) | null = null;
  let tick = 0;
  /** The work that plays while this session is watched (Summer pages). */
  const startAlive = (): void => {
    if (!s.alive || s.state !== "working" || hasWork(s.convo)) return;
    const steps = s.alive;
    const who = s;
    play(s.convo, steps, {
      whileWatched: true,
      done: () => {
        who.alive = undefined;
        hooks.raise("npm-test");
      },
    });
  };
  const listen = (): void => {
    unwatch?.();
    unwatch = watch(s.convo, (e) => {
      if (e.type === "busy") syncHead();
      if ((e.type === "add" || e.type === "update") && e.part.kind === "tool") drawFeed();
      if (e.type === "update" && e.part.kind === "agent" && !e.part.streaming) drawFiles();
    });
  };

  function stopSession(): void {
    if (s.state !== "working") return;
    stopWork(s.convo);
    s.alive = undefined;
    hooks.stop(s.name);
    s.state = "stopped";
    s.convo.parts.push({ kind: "tool", icon: "stop", label: "Stopped by you", at: Date.now() });
    emit(s.convo, { type: "add", part: s.convo.parts[s.convo.parts.length - 1] });
    syncHead();
  }

  // ── Rims, open and close (Settings' rules) ──
  const glow = new RimGlow(el, REACH);
  el.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || motion.reduced || !el.classList.contains("on")) return;
    glow.aim([...el.querySelectorAll<HTMLElement>(".glass.h")].filter((c) => c.offsetParent), e);
  });
  el.addEventListener("pointerleave", () => glow.release());
  // A click clearly away from the cards: as Home's (main.ts, farFrom) — handled there.

  let closeTotal = 0;
  let closing = 0;
  const reveals = (): HTMLElement[] =>
    [...el.querySelectorAll<HTMLElement>(".reveal")]
      .map((n) => {
        const r = n.getBoundingClientRect();
        return { n, s: r.left + r.top };
      })
      .sort((a, b) => a.s - b.s)
      .map((x) => x.n);

  return {
    el,
    open(live, name, opts = {}) {
      const next = sessionOf(name) ?? SESSIONS[0];
      const same = next === s && el.classList.contains("on");
      s = next;
      if (opts.from) from = opts.from;
      homeHint.hidden = from !== "home";
      setTip(closeBtn, from === "home" ? "Close this and Home" : "Close (Esc)");
      window.clearTimeout(closing);
      el.classList.remove("closing");
      el.inert = false;
      if (!same) draw();
      listen();
      const wasOn = el.classList.contains("on");
      if (!wasOn) reveals().forEach((n, i) => n.style.setProperty("--d", `${(live && !motion.reduced ? (opts.delay ?? 0) : 0) + FIRST + i * STAGGER}ms`));
      else if (!same && !motion.reduced) el.querySelector(".d-grid")?.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      el.classList.add("on");
      window.clearInterval(tick);
      // Times move by the minute: a timer, no frame.
      tick = window.setInterval(() => {
        syncHead();
        drawFeed();
      }, 30000);
      window.setTimeout(startAlive, 0);
    },
    close(handoff = false) {
      closeSheet();
      if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      const items = reveals();
      closeTotal = (items.length - 1) * C_STAGGER + C_CARD;
      items.forEach((n, i) => n.style.setProperty("--dc", `${(items.length - 1 - i) * C_STAGGER}ms`));
      if (handoff) head.querySelector<HTMLElement>(".d-who")?.style.setProperty("--dc", "0ms");
      el.classList.remove("on");
      el.inert = true;
      glow.release();
      hist.release();
      unwatch?.();
      unwatch = null;
      window.clearInterval(tick);
      hooks.hideTip();
      if (!motion.reduced) {
        el.classList.add("closing");
        window.clearTimeout(closing);
        closing = window.setTimeout(() => el.classList.remove("closing"), closeTotal + 20);
      }
    },
    closeMs: () => (motion.reduced ? 160 : closeTotal),
    back() {
      if (!sheet.classList.contains("on")) return false;
      closeSheet();
      reviewBtn.focus({ preventScroll: true });
      return true;
    },
    sync() {
      syncReq();
      syncHead();
    },
    current: () => (el.classList.contains("on") ? s.name : null),
  };
}
