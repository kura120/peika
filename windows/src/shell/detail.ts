// A session's detail, in the Peika glass look: what one task is, does and has
// done, opened from its row in Home, its notification card or its suggestion
// in the bar. Home's scrim and Home's opening; Esc goes back.
//
// A head (the agent's mark, the task, how it is doing and for how long) and
// two columns. Left: what it is (agent, folder, branch, model; Open in
// terminal, and Stop when the host can stop it), its last steps as they
// happen, and the files it touched (Review changes when the host lists them).
// Right: its conversation, the same one Chats shows, a box to write to it when
// the session can take a message, and at the top a request it waits on with
// one button that opens Peika's request window: nothing is ever allowed here.
//
// It is built from the snapshot and drawn again for what changed. The things
// the real app cannot feed are not drawn: no Stop without a job that says it
// can, no box for a session that cannot take a message, no Review changes
// without the host's say-so, and an area that is down says why in its words.

import type { SessionDetail, SessionRow, Snapshot, ThemeHost } from "../contract/index";
import { h, labelNode, send, type BarWords, type Memory } from "./bar-dom";
import { agentMarkOf } from "./agent-mark";
import { buildComposer, buildHistory, diffView, edgeFade, editPill, touchedOf, toolIcon, type ConvoDeps, type History } from "./convo";
import { convoIcon } from "./convo-icons";
import { fill } from "./locale";
import { card, createPage, pbutton, pibutton, type Page, type PageDeps } from "./page";
import { setTip } from "./tip";

export interface DetailHooks {
  /** Home, from the Home button. */
  home(): void;
  /** Away entirely. */
  close(): void;
  /** Shows this conversation in Chats. */
  chats(chatId: string): void;
  /** Opens Peika's own request window on this id. It answers nothing. */
  review(id: string): void;
  hideTip(): void;
}

export interface DetailDeps extends PageDeps {
  readonly words: BarWords;
  readonly memory: Memory;
  readonly now: () => number;
  readonly hooks: DetailHooks;
}

export interface DetailView extends Page {
  /** Shows this session (the page opens with `open`). */
  show(sessionId: string, from: "home" | "chats" | "rest"): void;
  /** The snapshot changed: what changed is drawn again. */
  update(): void;
  /** Esc: closes the changes sheet if it is open (true), else nothing (false). */
  back(): boolean;
  current(): string;
}

type Shown = "working" | "waiting" | "done" | "failed" | "idle";

const span = (cls: string, value: string): HTMLSpanElement => h("span", cls, value);

export function buildDetail(deps: DetailDeps): DetailView {
  const { own, words, hooks } = deps;
  const w = words.chats.detail;
  const cv: ConvoDeps = { own, words, now: deps.now };
  const snap = (): Snapshot => deps.snapshot();
  const ask = (request: Parameters<ThemeHost["ask"]>[0]): ReturnType<ThemeHost["ask"]> => deps.host.ask(request);
  let id = "";
  let from: "home" | "chats" | "rest" = "home";
  let sheetOpen = false;

  const row = (): SessionRow | undefined => snap().sessions.find((s) => s.id === id);
  const detail = (): SessionDetail | undefined => (snap().details.feed.state === "live" ? snap().details.items.find((d) => d.sessionId === id) : undefined);

  // ── the head ──
  const markBox = h("span", "pk-d-mark");
  const title = h("span", "pk-sb22 pk-d-title");
  const stDot = h("i", "pk-st-dot");
  const stWord = span("pk-sb12", "");
  const stTime = span("pk-m12 pk-c2 pk-num", "");
  const status = h("span", "pk-st-chip", stDot, stWord, h("i", "pk-st-sep"), stTime);
  status.setAttribute("role", "status");
  const chatsBtn = pbutton("pk-d-hbtn pk-pg-reveal", () => chatId() !== null && hooks.chats(chatId() ?? ""), own, convoIcon("chat"), span("", w.openInChats));
  setTip(chatsBtn, w.openInChatsTip, false);
  const homeHint = h("span", "pk-kbd", "Esc");
  const homeBtn = pbutton("pk-d-hbtn pk-pg-reveal", () => hooks.home(), own, convoIcon("home"), span("", w.home), homeHint);
  const closeBtn = pibutton(own, "x", w.close, "pk-pib-sq pk-pg-reveal", () => hooks.close());
  const head = h("div", "pk-pg-head", h("div", "pk-pg-reveal pk-d-who", markBox, title, status), h("i", "pk-grow"), chatsBtn, homeBtn, closeBtn);

  // ── about ──
  const kv = (label: string, val: HTMLElement): HTMLElement => h("div", "pk-d-kv", h("span", "pk-d-k pk-m12 pk-c2", label), val);
  const agentV = h("span", "pk-m12 pk-c1 pk-d-v pk-d-agent");
  const folderV = h("bdi", "pk-mono12 pk-c1 pk-d-v");
  const branchV = h("bdi", "pk-mono12 pk-c1 pk-d-v");
  const modelV = h("bdi", "pk-m12 pk-c1 pk-d-v");
  const kvs = h("div", "pk-d-kvs");
  const termNote = span("pk-r12 pk-c2 pk-d-note", "");
  const termBtn = pbutton("pk-d-act", () => openTerminal(), own, convoIcon("agents"), span("", w.openTerminal));
  setTip(termBtn, w.openTerminalTip, false);
  const stopBtn = pbutton("pk-d-act pk-pb-red", () => stop(), own, convoIcon("stop"), span("", w.stop));
  const acts = h("div", "pk-d-acts", termBtn, stopBtn);
  const about = card("pk-d-about", h("div", "pk-pc-hd", span("pk-b13 pk-c1", w.label)), kvs, acts, termNote);

  // ── activity ──
  const actList = h("div", "pk-d-feed");
  const actScroll = h("div", "pk-d-feed-sc", actList);
  const fadeAct = edgeFade(own, actScroll, actList, 22);
  const liveTag = span("pk-m11 pk-d-live", w.live);
  const activity = card("pk-d-activity", h("div", "pk-pc-hd", span("pk-b13 pk-c1", w.activity), liveTag), actScroll);

  // ── files ──
  const fileCount = span("pk-sb12 pk-c2", "");
  const pills = h("div", "pk-d-pills");
  const reviewBtn = pbutton("pk-d-review", () => openSheet(), own, convoIcon("diff"), span("", w.review));
  setTip(reviewBtn, w.reviewTip, false);
  const files = card("pk-d-files", h("div", "pk-pc-hd", span("pk-b13 pk-c1", w.files), fileCount), pills, reviewBtn);

  // ── the conversation ──
  const hist: History = buildHistory(cv, "pk-d-hist");
  const reqTitle = span("pk-sb13 pk-c1", "");
  const reqWhat = span("pk-mono12 pk-c2 pk-d-req-w", "");
  const reqBtn = pbutton("pk-pb-amber pk-d-req-b", () => reqLine.dataset["ask"] && hooks.review(reqLine.dataset["ask"] ?? ""), own, w.review2);
  const reqLine = h("div", "pk-d-req", h("i", "pk-d-req-ic", convoIcon("needs")), h("div", "pk-d-req-t", reqTitle, reqWhat), reqBtn);
  reqLine.setAttribute("role", "group");
  reqLine.setAttribute("aria-label", w.waitingFor);
  const composer = buildComposer(cv, {
    placeholder: "",
    send: (text) => {
      void ask({ type: "send-words", text, to: { kind: "session", id } }).then(undefined, () => undefined);
    },
    stop: () => {
      const job = jobOf();
      if (job) void ask({ type: "stop-job", id: job }).then(undefined, () => undefined);
    },
  });
  const nothing = h("div", "pk-d-none pk-r12 pk-c2");
  const convoCard = card("pk-d-convo", reqLine, hist.el, composer.el);

  // ── the changes sheet ──
  const sheetList = h("div", "pk-d-sheet-list");
  const sheetSc = h("div", "pk-d-sheet-sc", sheetList);
  edgeFade(own, sheetSc, sheetList);
  const sheetTitle = span("pk-sb14 pk-c1", "");
  const sheetSub = span("pk-m12 pk-c2", "");
  const sheetClose = pibutton(own, "x", w.closeChanges, "pk-pib-sq pk-pib-sm", () => closeSheet());
  const sheet = h("div", "pk-pc pk-d-sheet", h("span", "pk-pc-sh"), h("span", "pk-pc-fill"), h("div", "pk-d-sheet-hd", convoIcon("diff"), h("div", "pk-d-sheet-t", sheetTitle, sheetSub), sheetClose), sheetSc);
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-label", w.changes);

  const grid = h("div", "pk-pg-grid pk-d-grid", h("div", "pk-pg-col pk-d-left", about, activity, files), convoCard);
  const page = createPage(deps, { cls: "pk-detail", label: w.label, head, grid, extra: [sheet] });

  // ── what is known ──
  const chatId = (): string | null => {
    const s = snap();
    return s.chats.feed.state === "live" ? (s.chats.items.find((c) => c.sessionId === id)?.id ?? null) : null;
  };
  const jobOf = (): string | null => {
    const s = snap();
    return s.jobs.feed.state === "live" ? (s.jobs.jobs.find((j) => j.sessionId === id && j.stop.ok)?.id ?? null) : null;
  };
  const waiting = (): { id: string; title: string; what: string; answer: boolean } | null => {
    const s = snap();
    const r = s.requests.find((x) => x.sessionId === id);
    if (r) return { id: r.id, title: r.summary, what: r.scope ?? "", answer: false };
    const q = s.questions.feed.state === "live" ? s.questions.questions.find((x) => x.sessionId === id) : undefined;
    return q ? { id: q.id, title: fill(words.running.asks, { name: q.from.name.text }), what: w.answerHere, answer: true } : null;
  };
  const shown = (): Shown => {
    const r = row();
    if (r === undefined) return "idle";
    if (r.state === "needs-you" || waiting() !== null) return "waiting";
    return r.state === "working" ? "working" : r.state === "done" ? "done" : r.state === "failed" ? "failed" : "idle";
  };
  const mins = (m: number): string => (m < 60 ? fill(w.mins, { n: m }) : fill(w.hoursMins, { h: Math.floor(m / 60), m: m % 60 }));
  const busy = (d: SessionDetail | undefined): boolean => d?.parts.some((p) => (p.kind === "agent" && p.streaming) || (p.kind === "tool" && p.live)) ?? false;

  function openTerminal(): void {
    send({ memory: deps.memory, ask, own }, `detail:term:${id}`, { type: "open-session", id }, () => {
      termNote.textContent = deps.memory.failed.has(`detail:term:${id}`) ? words.failed : "";
    });
  }
  function stop(): void {
    const job = jobOf();
    if (job) send({ memory: deps.memory, ask, own }, `detail:stop:${id}`, { type: "stop-job", id: job }, () => drawHead());
  }

  // ── drawing ──
  function drawHead(): void {
    const r = row();
    const d = detail();
    const st = shown();
    const agent = r?.agent.name ?? "";
    markBox.replaceChildren(agentMarkOf(agent, 30));
    title.replaceChildren(r ? labelNode({ text: r.title, source: "outside" }) : "");
    status.className = `pk-st-chip pk-st-${st}${st === "working" && busy(d) ? " live" : ""}`;
    stWord.textContent = w.states[st];
    const m = d && d.startedAt > 0 ? Math.max(0, Math.floor((deps.now() - d.startedAt) / 60000)) : null;
    stTime.textContent = m === null ? "" : fill(st === "working" || st === "waiting" ? w.forTime : w.ranTime, { time: mins(m) });
    status.classList.toggle("pk-st-notime", m === null);
    setTip(status, st === "waiting" ? fill(w.waitingTip, { agent }) : st === "working" ? fill(w.workingTip, { agent }) : fill(w.stateTip, { name: r?.title ?? "", state: w.states[st].toLowerCase() }), false);
    status.setAttribute("aria-label", `${w.states[st]} ${stTime.textContent ?? ""}`.trim());
    const hasChat = chatId() !== null;
    chatsBtn.hidden = !hasChat;
    homeHint.hidden = from !== "home";
    setTip(closeBtn, from === "home" ? w.closeWithHome : w.closeTip);
    const job = jobOf();
    stopBtn.hidden = job === null;
    if (job) {
      stopBtn.disabled = deps.memory.pending.has(`detail:stop:${id}`);
      setTip(stopBtn, fill(w.stopTip, { name: r?.title ?? "" }), false);
    }
    liveTag.classList.toggle("on", busy(d));
  }
  function drawAbout(): void {
    const r = row();
    const d = detail();
    agentV.replaceChildren(agentMarkOf(r?.agent.name ?? "", 16), r?.agent.name ?? "");
    const set = (el: HTMLElement, value: { text: string } | null | undefined): void => void (el.textContent = value?.text ?? "");
    set(folderV, d?.folder);
    set(branchV, d?.branch);
    set(modelV, d?.model);
    kvs.replaceChildren(
      kv(w.agent, agentV),
      ...(d?.folder ? [kv(w.folder, folderV)] : []),
      ...(d?.branch ? [kv(w.branch, branchV)] : []),
      ...(d?.model ? [kv(w.model, modelV)] : []),
    );
  }
  function drawFeed(): void {
    const d = detail();
    if (d === undefined) {
      const feed = snap().details.feed;
      actList.replaceChildren(span("pk-r12 pk-c2 pk-d-pad", feed.state === "live" ? w.nothing : feed.words.text));
      fadeAct();
      return;
    }
    const byId = new Map(d.parts.flatMap((p) => (p.kind === "tool" ? [[p.id, p] as const] : [])));
    const steps = [...d.steps].reverse();
    actList.replaceChildren(
      ...steps.map((step) => {
        const part = byId.get(step.id);
        const more = Boolean(part && (part.output || part.edits.length));
        const live = step.state === "working";
        const line = h(
          more ? "button" : "div",
          "pk-d-step",
          h("i", `pk-tr-ic${live ? " live" : ""}`, toolIcon(part?.tool ?? "other")),
          h("span", "pk-d-step-t", h("bdi", "pk-m12 pk-c1 pk-d-step-l", step.label.text), live ? span("pk-m11 pk-c2 pk-work", words.chats.convo.working) : part?.result ? span(`pk-m11 ${part.ok ? "pk-c2" : "pk-bad"}`, part.result.text) : ""),
          span("pk-m11 pk-c2 pk-num pk-d-step-at", live || !part ? w.now : Math.round((deps.now() - part.at) / 60000) < 1 ? w.now : mins(Math.round((deps.now() - part.at) / 60000))),
        );
        const wrap = h("div", "pk-d-stepw", line);
        if (more && part) {
          (line as HTMLButtonElement).type = "button";
          line.setAttribute("aria-expanded", "false");
          own.listen(line, "click", () => {
            const open = wrap.classList.toggle("open");
            line.setAttribute("aria-expanded", String(open));
            if (open) {
              const body = h("div", "pk-d-step-body");
              for (const e of part.edits) body.append(h("div", "pk-d-mini-hd pk-mono12 pk-c2", e.file.text), diffView(e, words.chats.convo));
              if (part.output && !part.edits.length) body.append(h("pre", "pk-tr-out", part.output.text));
              wrap.append(body);
            } else wrap.querySelector(".pk-d-step-body")?.remove();
          });
        }
        return wrap;
      }),
    );
    fadeAct();
  }
  function drawFiles(): void {
    const d = detail();
    const list = d ? (d.touched.length ? d.touched : touchedOf(d.parts)) : [];
    fileCount.textContent = d ? String(list.length) : "";
    pills.replaceChildren(...list.map((e) => editPill(cv, e, () => openSheet(e.file.text))));
    if (!list.length) pills.append(span("pk-r12 pk-c2", w.noFiles));
    // Review changes is there only when the host lists every change file by file.
    reviewBtn.hidden = !(d?.review.ok ?? false);
    reviewBtn.disabled = list.length === 0;
    files.hidden = d === undefined;
  }
  function drawReq(): void {
    const a = waiting();
    reqLine.classList.toggle("on", a !== null);
    reqLine.dataset["ask"] = a?.id ?? "";
    if (!a) return;
    reqTitle.textContent = a.title;
    reqWhat.textContent = a.what;
    reqWhat.className = `${a.answer ? "pk-r12" : "pk-mono12"} pk-c2 pk-d-req-w`;
    reqBtn.textContent = a.answer ? w.answer : w.review2;
    setTip(reqBtn, a.answer ? w.answerTip : w.reviewTip2, false);
  }
  function drawConvo(): void {
    const d = detail();
    const feed = snap().details.feed;
    nothing.textContent = d ? "" : feed.state === "live" ? w.nothing : feed.words.text;
    if (d) hist.update(d.parts);
    nothing.hidden = d !== undefined;
    hist.el.hidden = d === undefined;
    // The box is there only when the session can take a message.
    const can = d?.send.ok ?? false;
    composer.el.hidden = !can;
    composer.setPlaceholder(fill(w.sendTo, { agent: row()?.agent.name ?? "" }));
    // Stop in the box is the job's: without one a busy answer just shows.
    composer.busy(busy(d) && jobOf() !== null);
  }
  convoCard.insertBefore(nothing, hist.el);

  function openSheet(path?: string): void {
    const d = detail();
    const list = d ? (d.touched.length ? d.touched : touchedOf(d.parts)) : [];
    if (list.length === 0) return;
    const add = list.reduce((n, e) => n + e.add, 0);
    const del = list.reduce((n, e) => n + e.del, 0);
    sheetTitle.textContent = fill(w.changesOn, { branch: d?.branch?.text ?? "" });
    sheetSub.textContent = fill(list.length === 1 ? w.changesCountOne : w.changesCount, { n: list.length, add, del });
    sheetList.replaceChildren(
      ...list.map((e) => {
        const fileEl = h(
          "div",
          "pk-d-file",
          h("div", "pk-d-file-hd", convoIcon("file", 14), span("pk-mono12 pk-c1", e.file.text), ...(e.isNew ? [span("pk-ep-new pk-sb10", words.chats.convo.isNew)] : []), h("i", "pk-grow"), span("pk-ep-add pk-m11 pk-num", `+${e.add}`), span("pk-ep-del pk-m11 pk-num", `−${e.del}`)),
          diffView(e, words.chats.convo),
        );
        fileEl.dataset["file"] = e.file.text;
        return fileEl;
      }),
    );
    sheetOpen = true;
    sheet.classList.add("on");
    sheetSc.scrollTop = 0;
    if (path) [...sheetList.querySelectorAll<HTMLElement>(".pk-d-file")].find((n) => n.dataset["file"] === path)?.scrollIntoView?.({ block: "start" });
    sheetClose.focus({ preventScroll: true });
  }
  function closeSheet(): void {
    sheetOpen = false;
    sheet.classList.remove("on");
  }

  function drawAll(): void {
    drawHead();
    drawAbout();
    drawFeed();
    drawFiles();
    drawReq();
    drawConvo();
  }

  return {
    ...page,
    get shown() {
      return page.shown;
    },
    show(sessionId, origin) {
      const same = sessionId === id;
      id = sessionId;
      from = origin;
      if (!same) {
        closeSheet();
        termNote.textContent = "";
        const d = detail();
        hist.show(d?.parts ?? [], row()?.agent.name ?? "");
      }
      drawAll();
    },
    update() {
      if (id === "") return;
      drawAll();
      if (sheetOpen && !detail()) closeSheet();
    },
    close(handoff) {
      closeSheet();
      hooks.hideTip();
      return page.close(handoff);
    },
    back() {
      if (!sheetOpen) return false;
      closeSheet();
      reviewBtn.focus({ preventScroll: true });
      return true;
    },
    current: () => id,
  };
}

