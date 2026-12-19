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
import { buildComposer, buildHistory, type ConvoDeps, type History } from "./convo";
import { convoIcon } from "./convo-icons";
import { fill } from "./locale";
import { card, createPage, pbutton, pibutton, type Page, type PageDeps } from "./page";
import { buildSessionCards, isBusy, minutesOf } from "./session-cards";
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

  // ── what it is, does and touched ──
  const cards = buildSessionCards(
    { own, words, memory: deps.memory, now: deps.now, ask },
    {
      detail: () => detail(),
      agent: () => row()?.agent.name ?? "",
      known: () => ({ folder: null, branch: null, model: null }),
      session: () => (id === "" ? null : id),
      reading: () => false,
      nothing: () => {
        const feed = snap().details.feed;
        return feed.state === "live" ? w.nothing : feed.words.text;
      },
      stop: () => {
        const job = jobOf();
        return job === null ? null : { tip: fill(w.stopTip, { name: row()?.title ?? "" }), pending: deps.memory.pending.has(`detail:stop:${id}`), run: stop };
      },
    },
  );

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
  const convoCard = card("pk-d-convo", reqLine, hist.el, composer.el, cards.sheet);

  const grid = h("div", "pk-pg-grid pk-d-grid", h("div", "pk-pg-col pk-d-left", ...cards.els), convoCard);
  const page = createPage(deps, { cls: "pk-detail", label: w.label, head, grid });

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
  const mins = (m: number): string => minutesOf(m, w);
  const busy = isBusy;

  function stop(): void {
    const job = jobOf();
    if (job) send({ memory: deps.memory, ask, own }, `detail:stop:${id}`, { type: "stop-job", id: job }, () => cards.draw());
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

  function drawAll(): void {
    drawHead();
    cards.draw();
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
        cards.reset();
        const d = detail();
        hist.show(d?.parts ?? [], row()?.agent.name ?? "");
      }
      drawAll();
    },
    update() {
      if (id === "") return;
      drawAll();
    },
    close(handoff) {
      cards.reset();
      hooks.hideTip();
      return page.close(handoff);
    },
    back: () => cards.back(),
    current: () => id,
  };
}

