// Home (10:674): the greeting and three columns of glass cards, with fake
// data that answers to clicks: Stop removes a row, a choice is picked, the
// chips and Quiet switch, the timers count down and the music plays while
// Home is open.
//
// Beyond the file (round 2): small actions are icons with tooltips, the
// cards surface one after another from the top left, the music card is a
// player, and the cards' rims catch a light that follows the pointer.

import { h, glass } from "./dom";
import { RimGlow } from "./rim";
import { Orb } from "./orb";
import { icon, wave, type IconName } from "./icons";
import { iconButton, setTip } from "./tip";
import { motion } from "./loop";
import { agentLook } from "./agents";

export interface HomeHooks {
  listen(): void;
  /** Opens the request window on this ask (waiting from now if it wasn't). */
  review(id: string): void;
  look(frosted: boolean): void;
  isFrosted(): boolean;
  /** The settings button (round 5). */
  settings(): void;
  /** "What happened" was opened: its notes are seen (round 10). */
  seen(): void;
  /** A running task's detail (round 11). */
  session(name: string): void;
  /** Chats (round 11). */
  chats(): void;
}

/** A row of "What happened" (round 10): a note, as Home lists it. */
export interface RecentRow {
  mark: HTMLElement;
  title: string;
  time: string;
  unread: boolean;
  open(): void;
}

export type EmptyCard = "running" | "questions" | "timers" | "today";

/** What waits for an answer, as Home shows it (main.ts's queue, request.ts's Ask). */
export interface WaitingAsk {
  id: string;
  agent: string;
  session: string;
  kind: "permission" | "question";
  title: string;
}

export interface Home {
  readonly el: HTMLElement;
  readonly orb: Orb;
  /** `delay`: wait before the first card (while Settings' cards leave, round 5). */
  open(live: boolean, delay?: number): void;
  /** `handoff`: Settings takes Home's place, so the greeting goes first, not last (round 5). */
  close(handoff?: boolean): void;
  /** How long the close takes (the open, backwards), for the scrim. */
  closeMs(): number;
  /** Empties a card (dev panel), or fills it again. */
  empty(which: EmptyCard, on: boolean): void;
  /** Puts every row, choice, timer and song back as in the file. */
  reset(): void;
  /** Shows the current look on the Look button. */
  sync(): void;
  // ── What the bar reads and does (round 4) ──
  /** The tasks still running, in Home's order. */
  tasks(): Task[];
  /** Stops a task by name; false if it cannot be stopped. */
  stopTask(name: string): boolean;
  music(): { title: string; playing: boolean };
  toggleMusic(): void;
  addTimer(name: string, seconds: number): void;
  removeTimer(name: string): void;
  /** Draws the eye to a row of Home (a task by name, or "Shelf"). */
  point(name: string): void;
  /** Adds to the shelf count (negative takes away); returns the new count. */
  shelf(delta: number): number;
  /** The shelf count, read only. */
  shelfCount(): number;
  caps(): Record<CapName, boolean>;
  setCap(name: CapName, on: boolean): void;
  quietOn(): boolean;
  setQuietOn(on: boolean): void;
  /** "What happened": the recent notes (notify.ts), newest first. */
  setRecent(rows: RecentRow[]): void;
  /**
   * What waits now (the bar's queue): a session's row says it needs you only
   * while its request waits, Questions shows the waiting question, Today the
   * reviews, and the greeting who needs you. Nothing else claims it.
   */
  setWaiting(asks: readonly WaitingAsk[]): void;
  /** Called after anything above changes, from Home or from the bar. */
  onChange(fn: () => void): void;
}

export type CapName = "screen" | "voice" | "control";
export interface Task {
  name: string;
  what: string;
  dot: string;
  agent: string;
  canStop: boolean;
}

const NUM = ["Nothing is", "One thing is", "Two things are", "Three things are", "Four things are"];
const WORD = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const word = (n: number): string => WORD[n] ?? String(n);

// The opening (round 3): the greeting fades in over 280 ms with a 700 ms
// glow, the scrim over 220 ms, each card over 220 ms (proto.css). With 15
// cards the open takes FIRST + 14 × STAGGER + 220 = 700 ms.
/** The cards surface this far apart, in the order of x + y. */
const STAGGER = 30;
/** The greeting goes first; the first card follows after this. */
const FIRST = 60;
// The close (round 4): the same order backwards, ease-out, ~70 % of the open
// (14 × 20 + 160 − 120 + 180 = 500 ms with 15 cards). Keep in step with proto.css.
const C_STAGGER = 20;
const C_CARD = 160;
const C_GREET = 180;
/** The greeting starts fading this long before the last card is gone. */
const C_OVERLAP = 120;
/** The rim light fades to nothing this far (px) from a card's edge. */
const REACH = 160;

function card(cls: string, ...kids: Array<Node | null>): HTMLElement {
  return glass(h("div", { class: `card glass h reveal ${cls}` }, ...kids));
}
const div = (cls: string, style = "", ...kids: Array<Node | string | null>): HTMLDivElement => h("div", { class: cls, style }, ...kids);
const span = (cls: string, text: string, style = ""): HTMLSpanElement => h("span", { class: cls, style }, text);
const btn = (label: string, onclick: (e: Event) => void, style = ""): HTMLButtonElement => h("button", { class: "btn sq", style, onclick }, label);

/** The amber attention mark that stands for "Needs you". */
function needsMark(tip: string): HTMLElement {
  const m = h("span", { class: "mark", role: "img", tabindex: "0" }, icon("needs"));
  setTip(m, tip);
  return m;
}
/** The same mark as a button (round 11: a running row's, straight to its request). */
function needsButton(onclick: (e: Event) => void): HTMLButtonElement {
  return h("button", { class: "mark mark-b", type: "button", onclick }, icon("needs"));
}

const fmt = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function buildHome(hooks: HomeHooks): Home {
  const watchers: Array<() => void> = [];
  const changed = (): void => watchers.forEach((f) => f());
  const greetCount = span("c2", "");
  const greet = div("greet", "", span("c1", "Good evening. "), greetCount);
  /** What waits, from the bar's queue (setWaiting). */
  let asks: readonly WaitingAsk[] = [];
  let runN = 0;
  const setGreet = (n: number): void => {
    runN = n;
    const who = [...new Set(asks.map((a) => a.agent))];
    const needs = who.length === 0 ? "" : who.length === 1 ? `${who[0]} needs you` : who.length === 2 ? `${who[0]} and ${who[1]} need you` : `${word(who.length).toLowerCase()} agents need you`;
    greetCount.textContent =
      n <= 0 ? `Nothing is running right now.${needs ? ` ${needs[0].toUpperCase()}${needs.slice(1)}.` : ""}` : `${NUM[Math.min(4, n)]} running${needs ? `, and ${needs}` : ""}.`;
  };

  // ── Empty cards (round 3) ──
  // A list card with nothing in it folds, with a height transition, into one
  // line: its title, a muted line that says the useful thing, and a "+".
  function emptyLine(note: string, plusTip: string): HTMLElement[] {
    return [span("r12 c2 empty-only note", note), iconButton("plus", plusTip, () => hooks.listen(), "ib sq sm empty-only")];
  }
  /** Opens or shuts a box by animating its height (and the gap above it). */
  function foldBox(box: HTMLElement, open: boolean, gap: number): void {
    box.style.setProperty("--gap", `${gap}px`);
    if (open === !box.classList.contains("shut")) return;
    if (motion.reduced || !el.classList.contains("on")) {
      box.classList.toggle("shut", !open);
      box.style.height = open ? "" : "0px";
      return;
    }
    box.style.height = `${box.offsetHeight}px`;
    box.classList.add("moving");
    void box.offsetHeight;
    box.classList.toggle("shut", !open);
    box.style.height = open ? `${box.scrollHeight}px` : "0px";
    const end = (e: TransitionEvent): void => {
      if (e.target !== box || e.propertyName !== "height") return;
      box.removeEventListener("transitionend", end);
      box.classList.remove("moving");
      if (open) box.style.height = "";
    };
    box.addEventListener("transitionend", end);
  }
  function setEmpty(c: HTMLElement, body: HTMLElement, gap: number, on: boolean): void {
    c.classList.toggle("empty", on);
    foldBox(body, !on, gap);
  }

  // ── Running ──
  const runCount = span("sb12 c2", "4");
  const runBody = div("", "display:flex;flex-direction:column;gap:4px");
  const stopAll = iconButton("stopAll", "Stop every running task", () => {
    rows.filter((r) => r.dataset.stop === "1").forEach((r, i) => window.setTimeout(() => removeRow(r), i * 60));
  }, "ib red");
  const runFold = div("fold", "", runBody);
  const running = card("", div("hd", "", span("b13 c1", "Running"), div("full-only", "display:flex;align-items:center;gap:6px", runCount, stopAll), ...emptyLine("Nothing is running", "Start a task — say “Hey Peika” and ask for it")), runFold);
  running.style.gap = "4px";

  const rows: HTMLElement[] = [];
  const count = (): number => rows.filter((r) => !r.classList.contains("gone")).length;
  const removeRow = (r: HTMLElement): void => {
    if (r.classList.contains("gone")) return;
    r.classList.add("gone");
    runCount.textContent = String(count());
    setGreet(count());
    stopAll.disabled = !rows.some((x) => !x.classList.contains("gone") && x.dataset.stop === "1");
    if (count() === 0) window.setTimeout(() => count() === 0 && setEmpty(running, runFold, 4, true), 230);
    changed();
  };
  // Round 10: a dot is its agent's colour (agents.ts), so it always says who runs it.
  const RUN = [
    { name: "Summer pages", what: "Building the pages", stop: true, agent: "Claude Code" },
    { name: "Timetable", what: "Writing the timetable page", stop: true, agent: "Claude Code" },
    { name: "Filling column D", what: "Reading the Fares table", stop: true, agent: "Gemini CLI" },
    { name: "Summer page checks", what: "Watching for changes", stop: true, agent: "Codex" },
  ];
  /** Each row's parts that follow the queue. */
  const parts = new Map<HTMLElement, { what: HTMLElement; stop: HTMLElement; mark: HTMLButtonElement }>();
  /** The request this session waits on (a permission; questions go to Questions). */
  const askOf = (session: string): WaitingAsk | undefined => asks.find((a) => a.kind === "permission" && a.session === session);
  const reviewRow = (row: HTMLElement): void => {
    if (row.dataset.ask) hooks.review(row.dataset.ask);
  };
  /**
   * A row needs you only while its session's request waits; otherwise it can
   * be stopped. Round 11: a click on the row opens the session's detail (its
   * request shows at the top there); the amber mark opens the request itself.
   */
  const syncRow = (row: HTMLElement): void => {
    const r = RUN.find((x) => x.name === row.dataset.name)!;
    const p = parts.get(row)!;
    const a = askOf(r.name);
    row.classList.toggle("warm", Boolean(a));
    row.dataset.ask = a?.id ?? "";
    row.dataset.stop = a || !r.stop ? "0" : "1";
    p.what.textContent = a ? "Waiting for your word" : r.what;
    p.stop.style.display = a ? "none" : "";
    p.mark.style.display = a ? "" : "none";
    if (a) setTip(p.mark, `Review: ${a.agent} needs you (${a.title})`);
    row.setAttribute("aria-label", a ? `${r.name}: ${a.agent} needs you. Open its details` : `${r.name}: ${r.what}. Open its details`);
  };
  const syncRows = (): void => {
    for (const row of rows) syncRow(row);
    stopAll.disabled = !rows.some((x) => !x.classList.contains("gone") && x.dataset.stop === "1");
  };
  const fillRows = (): void => {
    runBody.replaceChildren();
    rows.length = 0;
    parts.clear();
    for (const r of RUN) {
      const what = span("r12 c2", r.what);
      const row = div("row", "", h("i", { class: "dot", style: `background:${agentLook(r.agent).color}` }), div("txt", "", span("sb14 c1", r.name), what));
      row.dataset.name = r.name;
      const stop = iconButton("stop", `Stop ${r.name}`, (e) => {
        e.stopPropagation();
        removeRow(row);
      }, "ib sq");
      const mark = needsButton((e) => {
        e.stopPropagation();
        reviewRow(row);
      });
      row.append(stop, mark);
      parts.set(row, { what, stop, mark });
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.style.cursor = "pointer";
      row.addEventListener("click", () => hooks.session(r.name));
      row.addEventListener("keydown", (e) => {
        if ((e.key === "Enter" || e.key === " ") && e.target === row) {
          e.preventDefault();
          e.stopPropagation();
          hooks.session(r.name);
        }
      });
      rows.push(row);
      runBody.append(row);
    }
    runCount.textContent = "4";
    syncRows();
    setGreet(4);
    setEmpty(running, runFold, 4, false);
  };

  // Questions: with none, the card leaves and the column closes up.
  // Round 10: the question that waits in the bar's queue, if one does; a click opens it.
  const qCount = span("sb12 c2", "1");
  const qWho = span("sb12 c2", "Codex asks");
  const qTitle = span("sb14 c1", "What should the new page be called?");
  const questions = card(
    "fold",
    div("hd", "", span("b13 c1", "Questions"), qCount),
    div("", "display:flex;flex-direction:column;gap:4px;line-height:normal", qWho, qTitle, span("r12 c2", "Answer this one in Peika's own window.")),
  );
  questions.style.gap = "10px";
  questions.style.cursor = "pointer";
  questions.tabIndex = 0;
  questions.setAttribute("role", "button");
  let qAsk = "";
  questions.addEventListener("click", () => qAsk && hooks.review(qAsk));
  questions.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && qAsk) {
      e.stopPropagation();
      hooks.review(qAsk);
    }
  });
  let questionsOff = false;
  const syncQuestions = (): void => {
    const qs = asks.filter((a) => a.kind === "question");
    qAsk = qs[0]?.id ?? "";
    if (qs[0]) {
      qCount.textContent = String(qs.length);
      qWho.textContent = `${qs[0].agent} asks`;
      qTitle.textContent = qs[0].title;
      questions.setAttribute("aria-label", `Answer ${qs[0].agent}: ${qs[0].title}`);
    }
    foldBox(questions, Boolean(qs[0]) && !questionsOff, 14);
  };

  // ── The focus card: a question with choices ──
  const hint = span("r12 c2", "");
  const HINT = "Pick one and I'll open my window so you can send it.";
  const choices = ["Town quay", "North pier"].map((label) => {
    const b = h("button", { class: "choice rim" }, label);
    b.addEventListener("click", () => {
      const was = b.classList.contains("picked");
      choices.forEach((c) => c.classList.remove("picked"));
      if (!was) b.classList.add("picked");
      hint.textContent = was ? HINT : `I'll open my window so you can send “${label}”.`;
      hint.style.color = was ? "" : "var(--ink)";
    });
    return b;
  });
  const focus = glass(
    h(
      "div",
      { class: "card glass h reveal focus" },
      div(
        "",
        "display:flex;align-items:center;gap:8px;height:19px",
        h("i", { style: `width:12px;height:12px;border-radius:50%;background:${agentLook("Claude Code").color};flex:none;margin-right:2px` }),
        span("sb13 c2", "Claude Code has a question"),
      ),
      div("b26 c1", "line-height:normal;letter-spacing:-0.015em;white-space:nowrap", "Which pier is the default?"),
      div("", "display:flex;gap:10px", ...choices),
      hint,
    ),
  );

  // ── Say "Hey Peika" ──
  const orb = new Orb({ max: 96, margin: 40, homeGlow: 28 });
  orb.el.style.cssText += ";position:absolute;left:0;top:0;pointer-events:none";
  const small = wave(false);
  const say = glass(
    h(
      "button",
      { class: "card glass h reveal", style: "flex-direction:row;align-items:center;gap:16px;padding:17px;height:82px;text-align:left;width:500px", onclick: () => hooks.listen() },
      h("i", { style: "width:48px;height:48px;flex:none" }),
      div("", "position:relative;z-index:1;flex:1;display:flex;flex-direction:column;gap:2px;line-height:normal", span("b16 c1", "Say “Hey Peika”"), span("r12 c2", "I'm all ears. Or press Ctrl K and type.")),
      small.el,
    ),
  );
  small.el.style.position = "relative";
  small.el.style.zIndex = "1";
  orb.el.style.zIndex = "0";
  say.prepend(orb.el);
  say.addEventListener("pointerenter", () => small.set(1.25, 1.25));
  say.addEventListener("pointerleave", () => small.set(1, 1));
  small.set(1, 1);

  // ── What Peika can do: three capability chips (round 3) ──
  // An icon well, the capability, and its state in a small line. On: a teal
  // well and a soft teal dot; off: muted. The tooltip says what a click does.
  interface Cap {
    icon: IconName;
    label: string;
    on: string;
    off: string;
    /** What a click does, when it is on / off. */
    turnOff: string;
    turnOn: string;
    start: boolean;
  }
  const CAPS: Cap[] = [
    { icon: "screen", label: "Screen", on: "Watching Claude", off: "Off — sees nothing", turnOff: "Stop looking at the Claude window", turnOn: "Let me see the Claude window", start: true },
    { icon: "voice", label: "Voice", on: "Say “Hey Peika”", off: "Off — not listening", turnOff: "Stop listening for “Hey Peika”", turnOn: "Listen for “Hey Peika” again", start: true },
    { icon: "control", label: "Control", on: "Clicks and types", off: "Off — can't click", turnOff: "Stop me from clicking and typing", turnOn: "Let me click and type for you", start: false },
  ];
  const chip = (c: Cap): HTMLButtonElement => {
    const state = span("m11 st", "");
    const b = glass(
      h(
        "button",
        { class: "chip glass h reveal", type: "button" },
        h("i", { class: "well" }, icon(c.icon)),
        div("cap", "", div("", "display:flex;align-items:center;gap:6px", span("sb13 c1", c.label), h("i", { class: "d" })), state),
      ),
    );
    const set = (v: boolean): void => {
      b.classList.toggle("on", v);
      state.textContent = v ? c.on : c.off;
      b.dataset.tip = v ? c.turnOff : c.turnOn;
      b.setAttribute("aria-label", `${c.label}: ${v ? c.on : c.off}`);
      b.setAttribute("aria-pressed", String(v));
    };
    b.addEventListener("click", () => {
      set(!b.classList.contains("on"));
      changed();
    });
    (b as HTMLButtonElement & { set?: (v: boolean) => void }).set = set;
    set(c.start);
    (b as HTMLButtonElement & { reset?: () => void }).reset = () => set(c.start);
    return b;
  };
  const chips = CAPS.map(chip);
  const capOf = (n: CapName): HTMLButtonElement => chips[["screen", "voice", "control"].indexOf(n)];

  // ── Quiet, Look, Settings ──
  const quiet = h("button", { class: "btn sq reveal", style: "height:30px;display:flex;align-items:center;gap:8px;padding:6px 12px 6px 10px;line-height:15px", "aria-pressed": "false" }, h("i", { class: "switch" }, h("i")), span("", "Quiet"));
  quiet.addEventListener("click", () => {
    const on = !quiet.classList.contains("on");
    quiet.classList.toggle("on", on);
    quiet.setAttribute("aria-pressed", String(on));
    changed();
  });
  const look = btn("Look: Peika glass", () => {
    const f = !hooks.isFrosted();
    hooks.look(f);
  });
  look.classList.add("reveal");
  const settings = iconButton("settings", "Open Peika's settings", () => hooks.settings(), "ib sq reveal");
  settings.style.cssText = "width:30px;height:30px";
  const chatsBtn = iconButton("chat", "Open Chats", () => hooks.chats(), "ib sq reveal");
  chatsBtn.style.cssText = "width:30px;height:30px";

  // ── Right column ──
  // Round 10: the reviews (permission requests) that wait in the bar's queue; a click opens the first.
  const reviewText = span("sb14 c1", "One review is waiting");
  const reviewMark = needsMark("");
  const reviewLine = div("", "display:flex;align-items:center;gap:8px;height:20px;cursor:pointer", reviewText, h("i", { style: "flex:1" }), reviewMark);
  reviewLine.tabIndex = 0;
  reviewLine.setAttribute("role", "button");
  let reviewAsk = "";
  reviewLine.addEventListener("click", () => reviewAsk && hooks.review(reviewAsk));
  reviewLine.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && reviewAsk) {
      e.stopPropagation();
      hooks.review(reviewAsk);
    }
  });
  const todayFold = div("fold", "", reviewLine);
  const today = card("", div("hd", "", span("b13 c1", "Today"), ...emptyLine("Nothing else today", "Add a reminder — say “Hey Peika, remind me…”")), todayFold);
  today.style.gap = "10px";
  let todayOff = false;
  const syncToday = (): void => {
    const rs = asks.filter((a) => a.kind === "permission");
    reviewAsk = rs[0]?.id ?? "";
    if (rs[0]) {
      reviewText.textContent = rs.length === 1 ? "One review is waiting" : `${word(rs.length)} reviews are waiting`;
      const who = [...new Set(rs.map((a) => a.agent))].join(" and ");
      setTip(reviewMark, `${who} ${rs.length === 1 && !who.includes(" and ") ? "needs" : "need"} you: ${rs.length === 1 ? "one review is" : `${word(rs.length).toLowerCase()} reviews are`} waiting`);
      reviewLine.setAttribute("aria-label", `Review: ${rs[0].title}`);
    }
    setEmpty(today, todayFold, 10, !rs[0] || todayOff);
  };

  const plan = card(
    "",
    div("hd", "", span("b13 c1", "Plan used"), span("sb12 c2", "94%")),
    h(
      "div",
      { style: "position:relative;width:258px;height:6px;border-radius:3px;background:rgba(255,255,255,0.09)" },
      h("i", { style: "position:absolute;left:0;top:0;width:242px;height:6px;border-radius:3px;background:linear-gradient(90deg, #8b7cff 0%, #5eead4 35%, #fdba8c 70%)" }),
    ),
    span("r12 c2", "Resets Friday"),
  );
  plan.style.gap = "8px";

  const timerBody = div("", "display:flex;flex-direction:column;gap:6px");
  const timerFold = div("fold", "", timerBody);
  const timers = card("", div("hd", "", span("b13 c1", "Timers"), ...emptyLine("No timers running", "Set a timer — say “Hey Peika, set a timer”")), timerFold);
  timers.style.gap = "6px";
  interface Tm {
    name: string;
    left: number;
    row: HTMLElement;
    out: HTMLElement;
  }
  let tms: Tm[] = [];
  const fillTimers = (): void => {
    timerBody.replaceChildren();
    tms = [];
    for (const [name, left] of [["Tea", 250], ["Pasta", 718]] as const) addTimerRow(name, left);
    setEmpty(timers, timerFold, 6, false);
  };
  function addTimerRow(name: string, left: number): void {
    const out = span("b15 c1 num", fmt(left));
    const row = div("row", "height:28px;padding:0;gap:8px;border-radius:8px", span("m14 c1", name, "flex:1;line-height:normal"), out);
    const tm: Tm = { name, left, row, out };
    row.append(
      iconButton("stop", `Stop the ${name} timer`, () => {
        row.classList.add("gone");
        tms = tms.filter((x) => x !== tm);
        if (!tms.length) window.setTimeout(() => !tms.length && setEmpty(timers, timerFold, 6, true), 230);
        changed();
      }, "ib sq"),
    );
    row.style.setProperty("--gone-gap", "-6px");
    timerBody.append(row);
    tms.push(tm);
  }

  // ── Music: a small player ──
  const SONGS = [
    { title: "Low Tide", artist: "The Quay Band", len: 228, cover: "linear-gradient(90deg, #a78bfa 0%, #fdba8c 100%)" },
    { title: "Harbour Lights", artist: "The Quay Band", len: 245, cover: "linear-gradient(135deg, #5eead4 0%, #8b7cff 100%)" },
    { title: "Salt Air", artist: "Marlow", len: 192, cover: "linear-gradient(135deg, #fdba74 0%, #fb7185 100%)" },
  ];
  let song = 0;
  let at = 72;
  let playing = true;
  const cover = h("i", { class: "cover" });
  const title = span("sb14 c1", "");
  const artist = span("r12 c2", "");
  const fill = h("i", { class: "fi" });
  const knob = h("i", { class: "kn" });
  const seek = h("div", { class: "seek", role: "slider", tabindex: "0", "aria-valuemin": "0" }, h("i", { class: "tr" }), fill, knob);
  const elapsed = span("m11 c2 num", "", "width:34px");
  const total = span("m11 c2 num", "", "width:34px;text-align:right");
  const prev = iconButton("prev", "", () => {
    if (at > 3) at = 0;
    else {
      song = (song + SONGS.length - 1) % SONGS.length;
      at = 0;
    }
    render();
  }, "ib ghost");
  const play = iconButton("pause", "", () => {
    playing = !playing;
    render();
  }, "ib big");
  const next = iconButton("next", "", () => {
    song = (song + 1) % SONGS.length;
    at = 0;
    render();
  }, "ib ghost");
  let playIcon = "pause";
  const render = (): void => {
    const s = SONGS[song];
    const nx = SONGS[(song + 1) % SONGS.length];
    const pv = SONGS[(song + SONGS.length - 1) % SONGS.length];
    cover.style.background = s.cover;
    title.textContent = s.title;
    artist.textContent = s.artist;
    const p = Math.max(0, Math.min(1, at / s.len));
    fill.style.width = `${(p * 100).toFixed(3)}%`;
    knob.style.left = `${(p * 100).toFixed(3)}%`;
    elapsed.textContent = fmt(at);
    total.textContent = fmt(s.len);
    seek.setAttribute("aria-label", `Position in ${s.title}`);
    seek.setAttribute("aria-valuemax", String(s.len));
    seek.setAttribute("aria-valuenow", String(Math.floor(at)));
    seek.setAttribute("aria-valuetext", `${fmt(at)} of ${fmt(s.len)}`);
    setTip(prev, at > 3 ? `Back to the start of ${s.title}` : `Previous: ${pv.title}`);
    setTip(play, playing ? `Pause ${s.title}` : `Play ${s.title}`);
    setTip(next, `Next: ${nx.title}`);
    const want = playing ? "pause" : "play";
    if (want !== playIcon) {
      playIcon = want;
      play.replaceChildren(icon(want));
    }
  };
  // Scrubbing: press on the bar and drag; the arrows step 5 s.
  const seekTo = (clientX: number): void => {
    const r = seek.getBoundingClientRect();
    at = Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * SONGS[song].len;
    render();
  };
  seek.addEventListener("pointerdown", (e) => {
    seek.setPointerCapture(e.pointerId);
    seek.classList.add("drag");
    seekTo(e.clientX);
  });
  seek.addEventListener("pointermove", (e) => {
    if (seek.hasPointerCapture(e.pointerId)) seekTo(e.clientX);
  });
  const endDrag = (): void => seek.classList.remove("drag");
  seek.addEventListener("pointerup", endDrag);
  seek.addEventListener("pointercancel", endDrag);
  seek.addEventListener("keydown", (e) => {
    const len = SONGS[song].len;
    const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key];
    if (step !== undefined) at = Math.max(0, Math.min(len, at + step));
    else if (e.key === "Home") at = 0;
    else if (e.key === "End") at = len - 1;
    else return;
    e.preventDefault();
    e.stopPropagation();
    render();
  });
  const music = card(
    "music",
    div("", "display:flex;align-items:center;gap:12px", cover, div("", "flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;line-height:normal", title, artist)),
    seek,
    div("", "display:flex;align-items:center;justify-content:space-between;height:36px", elapsed, div("", "display:flex;align-items:center;gap:14px", prev, play, next), total),
  );
  music.style.gap = "8px";

  const lrow = (name: string, val: string): HTMLButtonElement =>
    h("button", { class: "lrow" }, span("sb13 c1", name, "flex:1;text-align:left"), span("m12 c2", val), icon("chevron", 14));
  const shelfRow = lrow("Shelf", "3");
  let shelfN = 3;
  // "What happened" (round 10): the notes that came, opened in place; a violet
  // dot on the count while some are new (they came in Quiet, or were missed).
  const happened = lrow("What happened", "0");
  const recentBox = div("recent fold shut", "height:0px");
  happened.setAttribute("aria-expanded", "false");
  let recentRows: RecentRow[] = [];
  const drawRecent = (): void => {
    recentBox.replaceChildren(
      ...recentRows.slice(0, 4).map((r) => {
        const b = h("button", { class: `rc-row${r.unread ? " new" : ""}`, type: "button" }, r.mark, span("m12 c2 rc-t", r.title), span("m11 c2", r.time));
        b.addEventListener("click", () => r.open());
        return b;
      }),
    );
    const n = recentRows.length;
    const fresh = recentRows.filter((r) => r.unread).length;
    (happened.children[1] as HTMLElement).textContent = fresh ? `${fresh} new` : String(n);
    (happened.children[1] as HTMLElement).style.color = fresh ? "#b9b0ff" : "";
  };
  const openRecent = (open: boolean): void => {
    happened.classList.toggle("open", open);
    happened.setAttribute("aria-expanded", String(open));
    foldBox(recentBox, open && recentRows.length > 0, 2);
    if (open) hooks.seen();
  };
  happened.addEventListener("click", () => openRecent(!happened.classList.contains("open")));
  // Round 11: Chats, with the newest conversation's name.
  const chatsRow = lrow("Chats", "Summer pages");
  chatsRow.addEventListener("click", () => hooks.chats());
  const links = card("", happened, recentBox, shelfRow, chatsRow);
  links.style.cssText += ";gap:2px;padding:9px 17px";

  const el = h(
    "div",
    { id: "home" },
    greet,
    div(
      "grid",
      "",
      div("col", "width:290px", running, questions),
      div("col", "width:500px", focus, say, div("", "display:flex;gap:10px", ...chips), div("", "display:flex;align-items:center;gap:8px;height:30px", quiet, look, h("i", { style: "flex:1" }), chatsBtn, settings)),
      div("col", "width:290px", today, plan, timers, music, links),
    ),
  );

  // ── The light on the rims ──
  // One listener: for each card, the point of its rim nearest the pointer and
  // how bright it is there. CSS does the rest (proto.css, #home.lit). Nothing
  // runs while the pointer is still, and Home closed takes no pointer events.
  // Leaving Home (onto the bar, out of the window) fades the lights where
  // they are (rim.ts).
  const lit = (): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(".glass.h")];
  const glow = new RimGlow(el, REACH);
  el.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || motion.reduced || !el.classList.contains("on")) return;
    glow.aim(lit(), e);
  });
  el.addEventListener("pointerleave", () => glow.release());

  // ── Ticks, once a second while Home is open ──
  let tick = 0;
  let lastTick = 0;
  const step = (): void => {
    const now = performance.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;
    for (const tm of tms) {
      tm.left = Math.max(0, tm.left - dt);
      tm.out.textContent = fmt(Math.ceil(tm.left));
      if (tm.left <= 0) tm.out.style.color = "var(--amber)";
    }
    if (playing && !seek.classList.contains("drag")) {
      at += dt;
      if (at >= SONGS[song].len) {
        song = (song + 1) % SONGS.length;
        at = 0;
      }
      render();
    }
  };

  const syncLook = (): void => {
    look.textContent = hooks.isFrosted() ? "Look: Frosted" : "Look: Peika glass";
  };

  const reset = (): void => {
    fillRows();
    fillTimers();
    todayOff = false;
    questionsOff = false;
    syncToday();
    syncQuestions();
    choices.forEach((c) => c.classList.remove("picked"));
    hint.textContent = HINT;
    hint.style.color = "";
    chips.forEach((c) => (c as HTMLButtonElement & { reset?: () => void }).reset?.());
    quiet.classList.remove("on");
    song = 0;
    at = 72;
    playing = true;
    render();
    syncLook();
  };
  reset();

  // The order the cards surface in: top left first, by x + y. Closing keeps
  // the reverse order (bottom right first, then the greeting, then the scrim)
  // but every step is an ease-out and the whole is about 70 % of the open:
  // card i leaves after (n − 1 − i) × C_STAGGER, the greeting fades over the
  // last C_GREET ms (overlapping the last cards), the scrim with it.
  let closeTotal = 0;
  const stagger = (delay = 0): void => {
    const items = [...el.querySelectorAll<HTMLElement>(".reveal:not(.shut)")].map((n) => ({ n, s: n.offsetLeft + n.offsetTop + offset(n) }));
    items.sort((a, b) => a.s - b.s);
    const cardsOut = (items.length - 1) * C_STAGGER + C_CARD;
    closeTotal = cardsOut - C_OVERLAP + C_GREET;
    items.forEach(({ n }, i) => {
      n.style.setProperty("--d", `${delay + FIRST + i * STAGGER}ms`);
      n.style.setProperty("--dc", `${(items.length - 1 - i) * C_STAGGER}ms`);
    });
    el.style.setProperty("--greet-out", `${closeTotal - C_GREET}ms`);
    el.style.setProperty("--greet-in", `${delay}ms`);
  };
  let closing = 0;
  // offsetLeft/Top are relative to the nearest positioned parent: add theirs up to Home.
  const offset = (n: HTMLElement): number => {
    let s = 0;
    for (let p = n.offsetParent as HTMLElement | null; p && p !== el; p = p.offsetParent as HTMLElement | null) s += p.offsetLeft + p.offsetTop;
    return s;
  };

  return {
    el,
    orb,
    open(live: boolean, delay = 0) {
      syncLook();
      window.clearTimeout(closing);
      el.classList.remove("closing");
      stagger(live && !motion.reduced ? delay : 0);
      el.classList.add("on");
      lastTick = performance.now();
      window.clearInterval(tick);
      if (live) tick = window.setInterval(step, 1000);
      // The card's orb: 48 px in a 96 px box (core = half), centred on its slot.
      orb.place(17 + 24, 17 + 24, 96, 0);
      orb.set("home", 0);
    },
    close(handoff = false) {
      if (handoff) el.style.setProperty("--greet-out", "0ms");
      el.classList.remove("on");
      glow.release();
      if (!motion.reduced) {
        el.classList.add("closing");
        window.clearTimeout(closing);
        closing = window.setTimeout(() => el.classList.remove("closing"), closeTotal + 20);
      }
      window.clearInterval(tick);
      // Stopped rows leave for good once Home is folded.
      for (const r of [...el.querySelectorAll<HTMLElement>(".row.gone")]) r.remove();
    },
    closeMs: () => (motion.reduced ? 160 : closeTotal),
    empty(which, on) {
      if (which === "running") {
        if (on) {
          for (const r of rows) r.classList.add("gone");
          setGreet(0);
          setEmpty(running, runFold, 4, true);
        } else fillRows();
      } else if (which === "timers") {
        if (on) {
          for (const tm of tms) tm.row.classList.add("gone");
          tms = [];
          setEmpty(timers, timerFold, 6, true);
        } else fillTimers();
      } else if (which === "today") {
        todayOff = on;
        syncToday();
      } else {
        questionsOff = on;
        syncQuestions();
      }
    },
    reset,
    sync: syncLook,
    tasks: () =>
      rows
        .filter((r) => !r.classList.contains("gone"))
        .map((r) => {
          const d = RUN.find((x) => x.name === r.dataset.name)!;
          return { name: d.name, what: parts.get(r)?.what.textContent ?? d.what, dot: agentLook(d.agent).color, agent: d.agent, canStop: r.dataset.stop === "1" };
        }),
    stopTask(name) {
      const r = rows.find((x) => x.dataset.name === name && !x.classList.contains("gone"));
      if (!r || r.dataset.stop !== "1") return false;
      removeRow(r);
      return true;
    },
    music: () => ({ title: SONGS[song].title, playing }),
    toggleMusic() {
      playing = !playing;
      render();
      changed();
    },
    addTimer(name, seconds) {
      addTimerRow(name, seconds);
      setEmpty(timers, timerFold, 6, false);
      changed();
    },
    removeTimer(name) {
      const tm = tms.find((x) => x.name === name);
      tm?.row.querySelector("button")?.click();
    },
    point(name) {
      if (name === "What happened") {
        openRecent(true);
        happened.classList.remove("pointed");
        void happened.offsetWidth;
        happened.classList.add("pointed");
        return;
      }
      const r = name === "Shelf" ? shelfRow : (rows.find((x) => x.dataset.name === name) ?? tms.find((x) => x.name === name)?.row);
      if (!r) return;
      r.classList.remove("pointed");
      void r.offsetWidth;
      r.classList.add("pointed");
      window.setTimeout(() => r.classList.remove("pointed"), 1400);
    },
    shelf(delta) {
      shelfN = Math.max(0, shelfN + delta);
      (shelfRow.children[1] as HTMLElement).textContent = String(shelfN);
      changed();
      return shelfN;
    },
    shelfCount: () => shelfN,
    caps: () => ({ screen: capOf("screen").classList.contains("on"), voice: capOf("voice").classList.contains("on"), control: capOf("control").classList.contains("on") }),
    setCap(name, on) {
      (capOf(name) as HTMLButtonElement & { set?: (v: boolean) => void }).set?.(on);
      changed();
    },
    quietOn: () => quiet.classList.contains("on"),
    setQuietOn(on) {
      quiet.classList.toggle("on", on);
      quiet.setAttribute("aria-pressed", String(on));
      changed();
    },
    setRecent(rows) {
      recentRows = rows;
      drawRecent();
      if (happened.classList.contains("open") && rows.length) foldBox(recentBox, true, 2);
    },
    setWaiting(list) {
      asks = list.map((a) => ({ id: a.id, agent: a.agent, session: a.session, kind: a.kind, title: a.title }));
      syncRows();
      syncToday();
      syncQuestions();
      setGreet(runN);
    },
    onChange: (fn) => void watchers.push(fn),
  };
}
