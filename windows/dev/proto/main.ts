// Peika glass — the interactive prototype. A 1440 × 900 stage over the
// desktop backdrop of the Figma file; the bar moves between the states of
// the page "Peika glass — states" with fake data. Nothing runs at rest: the
// one animation loop (loop.ts) stops when nothing moves.

import "./proto.css";
import { h, t, glass } from "./dom";
import { RimGlow } from "./rim";
import { Orb, type OrbState } from "./orb";
import { want, motion, stats, running } from "./loop";
import { buildWall, buildVideo } from "./wall";
import { buildHome } from "./home";
import * as I from "./icons";
import { tips, iconButton, setTip } from "./tip";
import { buildSuggest, type Row } from "./ask";
import { buildMenu } from "./menu";
import { openMic, BANDS, type Mic } from "./mic";
import { buildSettings, loadSize, loadShrink, type SectionId } from "./settings";
import { say, type HotkeyId } from "./hotkeys";
import * as sfx from "./sounds";
import { playStartup, greeting, type Boot } from "./startup";
import { buildRequest, type Ask, type Outcome } from "./request";
import { agentLook, agentMark as markOf } from "./agents";
import { buildNotes, notePref, type Note, type NoteKind } from "./notify";
import type { RecentRow } from "./home";
import { tween, easeOut, easeInOut } from "./loop";
import { buildDetail } from "./detail";
import { buildChats, type ChatsOpts } from "./chats";
import { sessionOf, afterAnswer, finishSession, failSession } from "./talk";
import { play } from "./convo";

type State = "rest" | "home" | "settings" | "session" | "chats" | "listening" | "thinking" | "done" | "needs" | "request" | "toast" | "drop" | "dropped";
/** Home, Settings, a session's detail and Chats (rounds 5, 11): a window over the dimmed screen, the bar as Home has it. */
type Overlay = "home" | "settings" | "session" | "chats";
const overlay = (s: State): s is Overlay => s === "home" || s === "settings" || s === "session" || s === "chats";

/** The bar's box per state: width, height, radius (8:198, 8:307, 9:296, 9:430, 10:489, 10:604, 10:775). */
const BOX: Record<State, readonly [number, number, number]> = {
  rest: [500, 52, 28],
  home: [500, 52, 28],
  settings: [500, 52, 28],
  session: [500, 52, 28],
  chats: [500, 52, 28],
  listening: [640, 311, 30],
  thinking: [640, 266, 30],
  done: [600, 212, 30],
  needs: [620, 56, 28],
  request: [420, 52, 28],
  toast: [500, 52, 28],
  // Beyond the file (round 4): files dragged over the window, and dropped.
  drop: [500, 56, 28],
  dropped: [500, 52, 28],
};
/** The orb in the bar: centre x, y and the instance's box (the core is half of it). */
const ORB: Record<State, readonly [number, number, number, OrbState]> = {
  rest: [41, 26, 60, "resting"],
  home: [26, 26, 60, "home"],
  settings: [26, 26, 60, "home"],
  session: [26, 26, 60, "home"],
  chats: [26, 26, 60, "home"],
  listening: [320, 79, 112, "listening"],
  thinking: [47, 43, 44, "thinking"],
  done: [39, 35, 32, "resting"],
  needs: [41, 28, 60, "needs"],
  request: [39, 26, 56, "needs"],
  toast: [41, 26, 60, "resting"],
  drop: [41, 28, 60, "listening"],
  dropped: [41, 26, 60, "resting"],
};
/**
 * The bar's small form (round 9): as small as Quiet's dot (10:667, #qpill),
 * the orb dimmed and the number of what runs beside it (just the orb when
 * nothing runs). Hiding Peika for an hour, or nothing happening on the bar for
 * a while (General → Auto-shrink after), folds the bar into it.
 */
const MINI = { box: [50, 30, 15] as const, dot: [30, 30, 15] as const, orb: [16, 15, 18, "quiet"] as const };
/** The frames of the file, for the compare mode. */
const REF: Record<string, string> = {
  rest: "1-resting",
  listening: "2-listening",
  thinking: "3-thinking",
  done: "4-done",
  needs: "5-needs",
  request: "6-request",
  quiet: "7-quiet",
  home: "8-home",
};

// ── Build ────────────────────────────────────────────────────────────────

const stage = h("div", { id: "stage" });
const plane = h("div", { id: "plane", style: "position:absolute;left:0;top:0;transform-origin:0 0" }, stage);
const holder = h("div", { id: "holder" }, plane);
document.body.append(h("div", { id: "viewport" }, holder));

stage.append(buildWall());
const video = buildVideo();
stage.append(video.el);
const dimHome = h("div", { id: "dimHome", class: "dim" });
const dimReq = h("div", { id: "dimReq", class: "dim" });
stage.append(dimHome);
// One tooltip for the stage (tip.ts); it reads the stage's scale when it places itself.
const tip = tips(stage, () => currentScale);

const kbd = (text: string, x: number, y: number, w: number, extra = ""): HTMLElement =>
  h("div", { class: "kbd sb11", style: `left:${x}px;top:${y}px;width:${w}px;${extra}` }, text);
const pane = (s: PaneName, ...kids: Node[]): HTMLElement => h("div", { class: "pane", style: `width:${BOX[s][0]}px;height:${BOX[s][1]}px` }, ...kids);
const button = (cls: string, label: string, x: number, y: number, onclick: () => void, extra = ""): HTMLButtonElement =>
  h("button", { class: cls, style: `position:absolute;left:${x}px;top:${y}px;${extra}`, onclick }, label);
/** An icon button placed in a pane (beyond the file: icons in place of words). */
const iconAt = (name: I.IconName, tip: string, x: number, y: number, onclick: (e: Event) => void, cls = "ib"): HTMLButtonElement => {
  const b = iconButton(name, tip, onclick, cls);
  b.style.cssText += `;position:absolute;left:${x}px;top:${y}px`;
  return b;
};

// The bar and its panes.
const bar = glass(h("div", { id: "bar", class: "glass" }), ["fill"]);
/** The bar's rim light (rim.ts; the pointer drives it below, at "The rim light"). */
const barGlow = new RimGlow(bar, 160);
const barSh = glass(h("div", { id: "barSh" }), ["sh", "gl"]);
const orb = new Orb({ max: 112, margin: 48 });
bar.append(orb.el);
// Focus (round 6): the accent rim of the bar you are typing in (proto.css, .g-ring).
bar.append(h("i", { class: "g-ring" }));
// The start-up's greeting (startup.ts), where you type.
const bootGreet = t("sb14 c1 boot-greet", "", 83, 14);
bar.append(bootGreet);

// The "···" buttons (Home's, and the resting bar's, shown on hover) open the quick menu.
const MORE_TIP = "More: quiet, voice, look and more";
const moreRest = iconAt("more", MORE_TIP, 463, 12, (e) => toggleMenu(e), "ib sq more rest");
const moreHome = iconAt("more", MORE_TIP, 463, 12, (e) => toggleMenu(e), "ib sq more");
// Settings shows Home's pane: the bar does not change between the two.
type PaneName = Exclude<State, "settings" | "session" | "chats">;
const paneOf = (s: State): PaneName => (overlay(s) ? "home" : s);
const panes: Record<PaneName, HTMLElement> = {
  rest: pane("rest", kbd("Ctrl K", 447, 16.5, 44), moreRest),
  home: pane("home", kbd("Ctrl K", 406, 16.5, 44, "background:rgba(255,255,255,0.09)"), moreHome),
  listening: pane("listening"),
  thinking: pane("thinking"),
  done: pane("done"),
  needs: pane("needs"),
  request: pane("request"),
  toast: pane("toast"),
  drop: pane("drop"),
  dropped: pane("dropped"),
};
for (const p of Object.values(panes)) bar.append(p);
panes.rest.querySelector(".kbd")?.classList.add("ck");

// Ask (round 4): Ctrl K or a click on the bar puts the caret here. One input
// for the resting bar and Home's, moved with the orb.
const askInput = h("input", {
  class: "ask m14",
  type: "text",
  placeholder: "Ask Peika anything",
  spellcheck: "false",
  autocomplete: "off",
  "aria-label": "Ask Peika anything",
});
bar.append(askInput);
// The orb is a button: a click listens, as V does; in Listening it stops.
const orbBtn = h("button", { class: "orb-hit", type: "button", onclick: () => (state === "listening" ? go("rest") : go("listening")) });
bar.append(orbBtn);
/** In the small form: how many tasks run, beside the orb (as Quiet's dot shows who waits). */
const miniCount = t("b12 mini-n", "0", 31, 7.5, "color:rgba(244,245,250,0.75)");
bar.append(miniCount);

// Listening (8:307).
const said = h("div", { class: "said" });
const bigWave = I.wave(true);
bigWave.el.classList.add("abs");
bigWave.el.style.cssText += ";left:200px;top:227px";
// The foot of Listening has three faces (beyond the file for the last two):
// listening, about to send (a pause in speech), and nothing heard.
const footListen = h(
  "div",
  { class: "abs lfoot on", style: "left:205px;top:271px;width:230px;height:19px" },
  t("sb12", "Listening", 0, 2, "color:#5eead4"),
  t("sb12 c2", "·", 64, 2),
  t("r12 c2", "Say “stop” or press", 78, 2),
  kbd("Esc", 196, 0, 34),
);
const sendRing = I.countRing(14);
const sendCancel = h("button", { class: "btn lbtn", type: "button", onclick: () => cancelSend() }, "Cancel", h("span", { class: "kbd sm sb10" }, "Esc"));
const footSend = h(
  "div",
  { class: "lfoot row-c", style: "top:266px" },
  sendRing.el,
  h("span", { class: "sb12", style: "color:#5eead4" }, "Sending in a moment"),
  h("span", { class: "sb12 c2" }, "·"),
  h("button", { class: "lnk r12", type: "button", onclick: () => sendNow() }, "Send now"),
  sendCancel,
);
const footMiss = h(
  "div",
  { class: "lfoot row-c", style: "top:266px" },
  h("button", { class: "btn lbtn", type: "button", onclick: () => go("listening") }, "Try again", h("span", { class: "kbd sm sb10" }, "V")),
  h("span", { class: "r12 c2" }, "or press"),
  h("span", { class: "kbd sb11", style: "position:static" }, "Esc"),
);
const missText = h("div", { class: "said-miss" }, "I didn’t catch that");
panes.listening.append(said, missText, bigWave.el, footListen, footSend, footMiss);
type Foot = "listen" | "send" | "miss";
function foot(f: Foot): void {
  footListen.classList.toggle("on", f === "listen");
  footSend.classList.toggle("on", f === "send");
  footMiss.classList.toggle("on", f === "miss");
  panes.listening.classList.toggle("missed", f === "miss");
}
const WORDS = "Set a timer for twenty minutes and remind me to check the oven".split(" ");
const PALE = 4;
/** What Listening hears: the oven sentence, or nothing at all. */
type Script = "oven" | "silence";
let script: Script = "oven";
/** The dev panel's "Real mic level": the wave follows the microphone. */
let realMic = false;
let mic: Mic | null = null;
let micWant = 0;
function closeMic(): void {
  micWant++;
  mic?.close();
  mic = null;
}

// Thinking (9:296).
const thinkStop = iconAt("stop", "Stop, and set no timer", 588, 217.5, () => stopThinking());
const QUOTE = "“Set a timer for twenty minutes and remind me to check the oven”";
const STEPS = ["Heard you", "A timer of 20 minutes, named “Oven”", "Starting the timer…", "A reminder when it ends"];
/** What the bar is doing between Thinking and Done: a timer, or a question (round 4). */
type Job =
  | { kind: "timer"; voice: boolean; quote: string; name: string; label: string; secs: number; steps: string[] }
  | { kind: "ask"; agent: string; text: string; steps: string[]; follow?: string };
const OVEN: Job = { kind: "timer", voice: true, quote: QUOTE, name: "Oven", label: "oven", secs: 1200, steps: STEPS };
let job: Job = OVEN;
/** The clock on the wall says 7:22 PM. */
const at722 = (min: number): string => {
  const m = 22 + min;
  const hh = 7 + Math.floor(m / 60);
  return `${((hh - 1) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${hh >= 12 && hh < 24 ? "AM" : "PM"}`;
};
type StepState = "hide" | "wait" | "work" | "done";
const steps = STEPS.map((label, i) => {
  const done = I.stepDone();
  const work = I.stepWork();
  const wait = I.stepWait();
  const text = t("m14", label, 26, 0);
  const el = h("div", { class: "step", style: `top:${98 + 29 * i}px` }, h("div", { class: "ico" }, done, work, wait), text);
  let was: StepState = "hide";
  // live: a change as it happens (the check pops in); still: as the file draws it.
  const set = (s: StepState, live = false): void => {
    el.classList.toggle("hide", s === "hide");
    done.style.opacity = s === "done" ? "1" : "0";
    work.style.opacity = s === "work" ? "1" : "0";
    wait.style.opacity = s === "wait" ? "1" : "0";
    work.classList.toggle("spin", s === "work" && !motion.reduced);
    el.classList.toggle("working", s === "work" && live && !motion.reduced);
    done.classList.toggle("pop", s === "done" && was !== "done" && live && !motion.reduced);
    text.style.color = s === "wait" ? "var(--ink2)" : "var(--ink)";
    was = s;
  };
  return { el, set, text };
});
const saidLabel = t("sb12 c2", "You said", 83, 24);
const quoteEl = t("m15 c1", QUOTE, 83, 41, "line-height:21px;width:532px;overflow:hidden;text-overflow:ellipsis");
// Where it thinks: here, or the agent it goes to (with the agent's mark).
const agentMark = h("i", { class: "agent-mark b12" }, "C");
const whereText = h("span", {}, "Thinking on this computer");
const whereEl = h("div", { class: "t m12 c2 where", style: "left:25px;top:224px" }, agentMark, whereText);
panes.thinking.append(
  saidLabel,
  quoteEl,
  h("i", { class: "abs", style: "left:25px;top:81px;width:590px;height:1px;background:rgba(255,255,255,0.08)" }),
  ...steps.map((s) => s.el),
  whereEl,
  thinkStop,
);

// Done (9:430).
const ring = I.timerRing();
ring.el.classList.add("abs");
ring.el.style.cssText += ";left:17px;top:13px";
const ovenLeft = t("r12 c2 num", "20:00 · ends at 7:42 PM", 75, 37);
const foldText = h("div", { class: "t r12 c2 num", style: "right:23px;top:155px" }, "Folds away in 6 s");
const foldBar = h("i", { style: "width:200px" });
const pauseBtn = iconAt("pause", "Pause the oven timer", 477, 21, () => toggleOven());
const timerName = t("b15 c1", "Oven", 75, 18);
const timerStop = iconAt("stop", "Stop the oven timer", 512, 21, () => {
  if (job.kind === "timer") home.removeTimer(job.name);
  toast(job.kind === "timer" && !job.voice ? "Timer stopped." : "Oven timer stopped.");
});
const timerCard = h("div", { class: "timer stroke rv rv2" }, ring.el, timerName, ovenLeft, pauseBtn, timerStop);
const doneHead = t("sb16 c1 rv rv1", "Done. Your oven timer ends at 7:42, and I’ll remind you then.", 67, 24, "line-height:22px;width:510px;overflow:hidden;text-overflow:ellipsis");
/** A row of pill buttons, 8 apart (9:446). */
const actions = (...kids: HTMLElement[]): HTMLElement => h("div", { class: "acts rv rv3" }, ...kids);
const pill = (label: string, onclick: () => void): HTMLButtonElement => h("button", { class: "btn", type: "button", onclick }, label);
const doneTimer = h(
  "div",
  { class: "abs", style: "inset:0" },
  timerCard,
  actions(
    pill("Undo", () => {
      if (job.kind === "timer") home.removeTimer(job.name);
      toast("Undone. No timer is set.");
    }),
    pill("All timers", () => openHomeAt(job.kind === "timer" ? job.name : "")),
  ),
);
const answerTitle = t("sb14 c1", "", 75, 17, "width:460px;overflow:hidden;text-overflow:ellipsis");
const answerSub = t("r12 c2", "", 75, 37, "width:460px;overflow:hidden;text-overflow:ellipsis");
const answerIco = h("i", { class: "abs ans-ic", style: "left:23px;top:17px" });
const copyBtn = pill("Copy", () => copyAnswer());
const doneAnswer = h(
  "div",
  { class: "abs", style: "inset:0" },
  h("div", { class: "timer stroke rv rv2" }, answerIco, answerTitle, answerSub),
  actions(pill("Ask a follow-up", () => followUp()), copyBtn, pill("Continue in Chats", () => continueInChats())),
);
foldText.classList.add("rv", "rv3");
panes.done.append(doneHead, doneTimer, doneAnswer, foldText, h("div", { class: "track rv rv3" }, foldBar));

// Needs you (10:489).
const review = h(
  "button",
  { class: "btn amber", style: "position:absolute;left:501px;top:14.5px;width:110px", onclick: () => reviewWait() },
  "Review",
  h("span", { class: "kbd sm sb10" }, "Enter"),
);
const needTitle = t("sb14 c1", "Claude Code wants to run a command", 83, 11.5);
const needWhere = t("mono12 c2", "summer-site · npm test", 83, 28.5);
const needText = h("div", { class: "abs", style: "inset:0" }, needTitle, needWhere);
panes.needs.append(needText, review);

// The request's bar (10:604): what it waits for, and the queue (round 10).
// ‹ count › is one row with gaps, from the bar's right edge, so the arrows
// never cover the count however long it is (1 of 2 … 10 of 12).
const reqCount = h("span", { class: "m12 c2 num rq-bcount" }, "");
const reqPrev = iconButton("left", "The one before (←)", () => cycle(-1), "ib ghost rq-bq");
const reqNext = iconButton("right", "The next one (→)", () => cycle(1), "ib ghost rq-bq");
const reqQueue = h("div", { class: "rq-bqueue" }, reqPrev, reqCount, reqNext);
panes.request.append(t("sb14 c1", "Waiting for your answer", 79, 17.5), reqQueue);

// Drop (round 4): files over the window turn the bar into a target.
const dropCount = t("m12 c2", "", 83, 30);
panes.drop.append(h("i", { class: "dash" }), t("sb14 c1", "Drop to put on my shelf", 83, 11), dropCount, h("span", { class: "abs drop-ic", style: "left:452px;top:18px" }, I.icon("shelf", 20)));
const droppedText = t("sb14 c1", "", 107, 17.5);
let lastDrop = 0;
panes.dropped.append(
  h("span", { class: "abs", style: "left:83px;top:18px;width:16px;height:16px" }, I.stepDone()),
  droppedText,
  button("btn", "Undo", 0, 12.5, () => {
    home.shelf(-lastDrop);
    toast(`Took ${files(lastDrop)} off the shelf.`);
  }, "right:14px;left:auto"),
);

// A one-line answer after a choice.
const toastText = t("sb14 c1 toast-line", "", 83, 17.5);
const toastIc = h("span", { class: "abs toast-ic", style: "left:81px;top:16px" });
panes.toast.append(toastIc, toastText);

// The pills under the bar (8:204, 10:499).
// The status chip: built from the state, a click opens Home (round 4).
const statusText = h("span", { class: "sb12 c2" }, "4 running · all fine");
const subRest = glass(h("button", { class: "glass pill off status", type: "button", onclick: () => (waiting.length ? go("needs") : go("home")) }, h("i", { class: "sdot" }), statusText));
setTip(subRest, "Open Home");
const moreText = h("span", { class: "sb12 c2" }, "1 more waiting");
const nextText = h("span", { class: "m12 c2" }, "Codex asks a question");
const subNeeds = glass(h("button", { class: "glass pill off status needs-more", type: "button", onclick: () => cycle(1) }, moreText, h("i", { class: "mdot" }), nextText));
setTip(subNeeds, "Show the next one (← →)");
// Hidden for an hour: a word where the bar was, for a few seconds.
const hidePill = glass(h(
  "div",
  { class: "glass pill off status hidepill" },
  h("span", { class: "m12 c2" }, `Hidden until ${at722(60)} · Ctrl K brings me back`),
  h("button", { class: "btn", type: "button", onclick: () => unhide() }, "Undo"),
));

// Home (10:674).
const home = buildHome({
  listen: () => go("listening"),
  review: (id) => reviewAsk(id),
  look: (f) => setFrosted(f),
  isFrosted: () => stage.classList.contains("frosted"),
  settings: () => openSettings(),
  seen: () => notes.markRead(),
  session: (name) => openSession(name),
  chats: () => openChats(),
});

// Settings (round 5): opened like Home, over the same scrim.
const settings = buildSettings({
  home: () => go("home"),
  close: () => go("rest"),
  caps: () => home.caps(),
  setCap: (n, v) => home.setCap(n, v),
  quietOn: () => home.quietOn(),
  setQuietOn: (v) => home.setQuietOn(v),
  frosted: () => stage.classList.contains("frosted"),
  setFrosted: (f) => setFrosted(f),
  setSize: (pct) => {
    sizePct = pct;
    fit();
  },
  setShrink: (secs) => {
    shrinkMs = secs * 1000;
    if (!shrinkMs && shrunk) wake();
    else armIdle();
  },
  shelf: () => home.shelfCount(),
  clearShelf: () => void home.shelf(-home.shelfCount()),
  running: (agent) => home.tasks().filter((t) => t.agent === agent).length,
  hideTip: () => tip.hide(),
});
/** Where Esc goes back to from Settings: Home if it was opened from there. */
let settingsBack: "home" | "rest" = "rest";
/** What the next opening of Settings shows (a section, the caret in its search). */
let settingsWant: { section?: SectionId; focus?: boolean } = {};
/** The share of the leaving window's close before the other one starts to open. */
const HANDOFF = 0.4;
function openSettings(want: { section?: SectionId; focus?: boolean } = {}): void {
  settingsWant = want;
  if (state === "settings" && want.section) settings.show(want.section);
  go("settings");
}
// A click clearly away from the cards closes it, as Home's does (farFrom).
settings.el.addEventListener("click", (e) => {
  if (farFrom(e, settings.el.querySelectorAll(".s-head, .s-grid"))) go("rest");
});
// A session's detail (round 11): opened like Home, over the same scrim.
const detail = buildDetail({
  home: () => go("home"),
  close: () => go("rest"),
  review: (id) => reviewAsk(id),
  waitingFor: (name) => waiting.find((w) => w.session === name),
  raise: (id) => {
    const a = ASKS.find((x) => x.id === id);
    if (a) enqueue([a]);
  },
  stop: (name) => home.stopTask(name),
  chats: (id) => openChats({ convo: id }),
  hideTip: () => tip.hide(),
});
let sessionName = "Summer pages";
/** Where Esc goes back to from a session: Home, or Chats if it was opened from there. */
let sessionBack: "home" | "chats" = "home";
function openSession(name: string): void {
  if (!sessionOf(name)) return go("home");
  sessionName = name;
  if (state !== "session") sessionBack = state === "chats" ? "chats" : "home";
  if (state === "session") detail.open(true, name);
  else go("session");
}
// Chats (round 11).
const chats = buildChats({
  home: () => go("home"),
  close: () => go("rest"),
  session: (name) => openSession(name),
  hideTip: () => tip.hide(),
});
let chatsWant: ChatsOpts = {};
let chatsBack: "home" | "session" | "rest" = "rest";
function openChats(want: ChatsOpts = {}): void {
  if (state === "chats") return chats.open(true, want);
  chatsWant = want;
  go("chats");
}
for (const v of [detail.el, chats.el]) {
  v.addEventListener("click", (e) => {
    if (farFrom(e, v.querySelectorAll(".s-head, .s-grid"))) go("rest");
  });
}
stage.append(home.el, settings.el, detail.el, chats.el, subRest, subNeeds, hidePill, barSh, bar, dimReq);

// The request window (10:609; round 10: request.ts).
const reqWin = buildRequest({
  later: () => later2Needs(),
  decide: (o) => decided(o),
  step: (by) => cycle(by),
});
const req = reqWin.el;
const reqOrb = reqWin.orb;
const reqNote = reqWin.note;
stage.append(req, reqNote);

// Quiet (10:667).
const qOrb = new Orb({ max: 18, margin: 30 });
qOrb.el.style.cssText += ";position:absolute;left:0;top:0;pointer-events:none";
const qCount = t("b12", "2", 31, 7.5, "color:rgba(244,245,250,0.75)");
const qpill = glass(h("div", { id: "qpill", class: "glass", tabindex: "0", role: "button", "aria-label": "Peika, 2 waiting" }, qOrb.el, qCount), ["fill"]);
/** Quiet's dot (10:667): how many wait for you, beside the dimmed orb. */
function syncQuietDot(): void {
  const n = waiting.length;
  qCount.textContent = String(n || "");
  qpill.classList.toggle("waits", n > 0);
  qpill.setAttribute("aria-label", n ? `Peika, ${n} waiting` : "Peika");
}
stage.append(qpill);

// Notification cards (round 10, notify.ts): under the bar, never over a request.
const notes = buildNotes({ scale: () => currentScale, sound: (k) => sfx.note(k), openMore: () => openHomeAt("What happened") });
/** New notes, as a small count on Quiet's dot or the small form. */
const noteDot = h("i", { class: "n-dot" });
stage.append(notes.el, noteDot);

// The compare layers.
const cmp = h("img", { id: "cmp", alt: "" });
const cmpSide = h("img", { id: "cmpSide", alt: "", style: "left:1460px" });
stage.append(cmp);
plane.append(cmpSide);

// ── State ────────────────────────────────────────────────────────────────

let state: State = "rest";
let quiet = false;
let peek = false;
let shown = "rest";
/** Hidden for an hour from the quick menu; hint: the word where the bar was. */
let hidden = false;
let hideHint = false;
/** Shrunk after a while with nothing happening on the bar (round 9). */
let shrunk = false;
/** General → Auto-shrink after, in ms (0: never). */
let shrinkMs = loadShrink() * 1000;
/** The bar's box as last set, for the next change's direction. */
let boxNow: readonly [number, number, number] = BOX.rest;
/** Whether the bar shows its small form now. */
let miniNow = false;

// Who waits for an answer (round 4): Needs you shows one, ←/→ go round.
// Round 10: four kinds, each with what the window needs to say it plainly.
const ASKS: Ask[] = [
  {
    id: "npm-test",
    agent: "Claude Code",
    session: "Summer pages",
    project: "summer-site",
    kind: "permission",
    bar: "Claude Code wants to run a command",
    barWhere: "summer-site · npm test",
    barMono: true,
    title: "Run this command?",
    risk: "run",
    tool: { type: "bash", cmd: "npm test -- --watch=false", cwd: "C:\\dev\\summer-site" },
    paths: ["tests/", "src/pages/timetable.html"],
    plain: "Runs the project’s tests once and shows the results. Nothing is installed, and no file is changed.",
    why: "To check the new timetable page before I commit it.",
    scope: "npm test in summer-site",
    verb: "run npm test",
  },
  {
    id: "page-name",
    agent: "Codex",
    session: "Summer page checks",
    project: "summer-site",
    kind: "question",
    bar: "Codex asks a question",
    barWhere: "What should the new page be called?",
    title: "What should the new page be called?",
    risk: "ask",
    plain: "",
    why: "I’m adding the ferry times and need a title for the page and its link.",
    choices: ["Timetable", "Ferry times", "Sailings"],
    free: true,
    verb: "go on",
  },
  {
    id: "edit-nav",
    agent: "Claude Code",
    session: "Timetable",
    project: "summer-site",
    kind: "permission",
    bar: "Claude Code wants to change a file",
    barWhere: "summer-site · src/nav.html",
    barMono: true,
    title: "Change this file?",
    risk: "edit",
    tool: {
      type: "edit",
      file: "src/nav.html",
      diff: [
        [" ", 12, "<li><a href=\"/\">Home</a></li>"],
        [" ", 13, "<li><a href=\"/beaches\">Beaches</a></li>"],
        ["-", 14, "<li><a href=\"/ferry\">Ferry</a></li>"],
        ["+", 14, "<li><a href=\"/timetable\">Timetable</a></li>"],
        ["+", 15, "<li><a href=\"/fares\">Fares</a></li>"],
        [" ", 16, "</ul>"],
      ],
    },
    plain: "Replaces the “Ferry” link in the menu with “Timetable” and adds a “Fares” link. One file, three lines.",
    why: "So the new page shows up in the menu.",
    scope: "edits to src/ in summer-site",
    verb: "change src/nav.html",
  },
  {
    id: "fetch-fares",
    agent: "Gemini CLI",
    session: "Filling column D",
    project: "fares-sheet",
    kind: "permission",
    bar: "Gemini CLI wants to open a web page",
    barWhere: "fares-sheet · islandferries.example/fares",
    title: "Open this page?",
    risk: "net",
    tool: { type: "fetch", url: "https://islandferries.example/fares/2027", method: "GET" },
    plain: "Reads the ferry company’s public fares page to fill in column D. Nothing of yours is sent.",
    why: "The 2027 prices aren’t in the sheet yet.",
    scope: "pages on islandferries.example",
    verb: "open the fares page",
  },
];
let waiting: Ask[] = [];
let cur = 0;
/** Where the bar goes back to once nothing waits (round 10). */
let afterAsk: State = "rest";
const timers: Array<() => void> = [];
const later = (ms: number, fn: () => void): void => {
  const id = window.setTimeout(fn, ms);
  timers.push(() => window.clearTimeout(id));
};
const clearLater = (): void => {
  while (timers.length) timers.pop()!();
};
let stopLoop: (() => void) | null = null;
/** The start-up while it plays (startup.ts); the status chip waits for its cue. */
let boot: Boot | null = null;
let chipHeld = false;
// Quiet mutes every sound but the needs-you cue (if "Even in Quiet" is on).
sfx.soundsQuiet(() => quiet || home.quietOn());

/** Plays the start-up: from the resting bar, as Peika launches. `hellos`: a few languages first. */
function startUp(hellos = false): void {
  boot?.finish();
  if (state !== "rest" || quiet || hidden) {
    if (quiet) setQuiet(false);
    hidden = false;
    go("rest", { still: true });
  }
  if (document.activeElement === askInput) askInput.blur();
  tip.hide();
  menu.close();
  // The start-up draws its own light along the rim.
  barGlow.reset();
  chipHeld = true;
  syncSubs();
  const [cx, cy, size] = ORB.rest;
  sfx.startup();
  boot = playStartup(
    {
      bar,
      barSh,
      orb,
      greet: bootGreet,
      rest: [cx, cy, size],
      size: [BOX.rest[0], BOX.rest[1]],
      chip: () => {
        chipHeld = false;
        syncSubs();
      },
      end: () => {
        boot = null;
        orb.set("resting", 0);
      },
    },
    { reduced: motion.reduced, words: greeting({ hellos }) },
  );
}

function go(next: State, opts: { still?: boolean } = {}): void {
  // Anything that happens during the start-up ends it first.
  boot?.finish();
  morphStop?.();
  clearLater();
  tip.hide();
  menu.close();
  if (next !== "rest" && !overlay(next) && document.activeElement === askInput) askInput.blur();
  bar.classList.remove("hot");
  stopLoop?.();
  stopLoop = null;
  const prev = state;
  // Never Needs you or the request window with nothing to show: whatever led
  // here (a row, a key, a pill), with nothing waiting it goes back instead.
  if (next === "needs" || next === "request") {
    if (!waiting.length) next = overlay(prev) ? prev : "rest";
    else if (!waiting[cur]) cur = 0;
  }
  state = next;
  stopBreath?.();
  stopBreath = null;
  if (prev === "request" && next !== "request") window.setTimeout(() => reqWin.reset(), 260);

  // Sounds (sounds.ts), for the change as it happens: none for a still screen.
  if (!opts.still) cue(prev, next, prev === "listening" && footMiss.classList.contains("on"));
  if (prev === "listening" && next !== "listening") closeMic();
  orb.voice = () => 0;
  panes.done.classList.remove("in");
  const calm = next === "rest" || next === "toast";
  // Anything but rest wakes a shrunk bar: it comes back full afterwards.
  if (!calm) shrunk = false;
  // Quiet without a peek: only Quiet's own dot (the bar goes). Hidden, or
  // shrunk: the bar folds into its small form (round 9), unless peeked at.
  const inQuiet = quiet && !peek && calm && !hidden;
  const mini = calm && !peek && (hidden || (shrunk && !quiet));
  const was = miniNow;
  miniNow = mini;
  const nRun = home.tasks().length;
  const target = mini ? (nRun ? MINI.box : MINI.dot) : BOX[next];
  // Waking from the small form and shrinking into it (round 10, morph): colour
  // first, then the glass, then the words; the box holds the full bar's size
  // all along, so the shell's click-through shape changes once.
  const morphing: "wake" | "shrink" | null = !opts.still && !motion.reduced && !boot && mini !== was ? (mini ? "shrink" : "wake") : null;
  const fullBox = boxNow;
  const [w, hgt, r] = morphing === "shrink" ? fullBox : target;
  const showMini = mini && morphing !== "shrink";
  const folding = target[1] < boxNow[1] || (overlay(prev) && !overlay(next));
  // A big change of size (the bar into a panel and back) takes a little
  // longer than a small one, so the eye can follow it; the content cross-fades
  // inside it (proto.css, .pane).
  const dh = Math.abs(target[1] - boxNow[1]);
  boxNow = target;
  const big = !opts.still && dh > 120;
  for (const el of [bar, barSh]) {
    el.style.setProperty("--open", big && !folding ? "360ms" : "");
    el.style.setProperty("--fold", big && folding ? "260ms" : "");
    el.classList.toggle("big", big);
    el.classList.toggle("fold", folding);
    el.classList.toggle("mini", showMini);
    el.className = el.className.replace(/\bs-\w+/g, "").trim();
    el.classList.add(`s-${next}`);
    el.style.width = `${w}px`;
    el.style.height = `${hgt}px`;
    el.style.left = `${720 - w / 2}px`;
    el.style.borderRadius = `${r}px`;
  }
  bar.classList.toggle("noclip", next === "needs" || next === "request");
  for (const [s, p] of Object.entries(panes)) p.classList.toggle("on", !showMini && s === paneOf(next));
  miniCount.textContent = String(nRun);

  const [cx, cy, size, look] = mini ? MINI.orb : ORB[next];
  orb.frozen = Boolean(opts.still);
  if (morphing === "wake") morph("wake", target, [ORB[next][0], ORB[next][1], ORB[next][2]], look, was ? miniFrom : MINI.box, () => {});
  else if (morphing === "shrink") {
    const [fx, fy, fs] = ORB[prev];
    morph("shrink", fullBox, [fx, fy, fs], look, target, () => {
      // The small form, in place: its box, its words, no transition (the box is
      // set while .boot still holds every transition off).
      for (const el of [bar, barSh]) {
        el.classList.add("mini");
        el.style.width = `${target[0]}px`;
        el.style.height = `${target[1]}px`;
        el.style.left = `${720 - target[0] / 2}px`;
        el.style.borderRadius = `${target[2]}px`;
      }
      for (const p of Object.values(panes)) p.classList.remove("on");
      orb.place(cx, cy, size, 0);
      void bar.offsetWidth;
    });
  } else {
    // Into the small form and out of it, the orb keeps pace with the glass.
    orb.place(cx, cy, size, opts.still ? 0 : mini !== was ? (mini ? 260 : 340) : folding ? 220 : 300);
    orb.set(look, opts.still ? 0 : 320);
  }
  if (mini) miniFrom = target;
  if (opts.still) orb.still();

  bar.classList.toggle("gone", inQuiet);
  barSh.classList.toggle("gone", inQuiet);
  qpill.classList.toggle("on", inQuiet);
  // The orb button and the input live in the bar, placed with the orb.
  const ox = next === "listening" ? 32 : 20;
  orbBtn.style.cssText = `left:${cx - ox}px;top:${cy - ox}px;width:${2 * ox}px;height:${2 * ox}px`;
  orbBtn.hidden = mini || !(next === "rest" || overlay(next) || next === "listening");
  setTip(orbBtn, next === "listening" ? "Stop listening (Esc)" : "Talk to Peika (V)");
  askInput.tabIndex = !mini && (next === "rest" || overlay(next)) ? 0 : -1;
  if (next === "needs") showWait(false);
  if (next === "request") showReq();
  syncSubs();
  // Between Home and Settings the scrim stays: one window's cards leave as
  // the other's arrive, a little after (round 5).
  dimHome.classList.toggle("on", overlay(next));
  dimHome.classList.toggle("fold", !overlay(next));
  dimReq.classList.toggle("on", next === "request");
  req.classList.toggle("on", next === "request");
  reqNote.classList.toggle("on", next === "request");
  if (next === "request") {
    reqOrb.set("resting", 0);
    // The focus on the window itself: Tab reaches the answers, Enter answers nothing.
    if (!opts.still) later(30, () => reqWin.focus());
  }
  // Needs you breathes (round 10): amber, a gentle swell of the glow and the
  // rim for about 7 s, in step with the orb, then still. A tween that ends.
  if (next === "needs" && prev !== "needs" && !opts.still) breathe();
  let leaving = 0;
  // One window leaves as the next arrives (round 11: any two of Home,
  // Settings, a session's detail and Chats).
  const swap = overlay(prev) && overlay(next) && prev !== next;
  if (overlay(prev) && prev !== next) {
    const v = { home, settings, session: detail, chats }[prev];
    v.close(swap);
    leaving = v.closeMs();
  }
  /** The other window's first card comes once the leaving one is half gone. */
  const handoff = swap ? Math.round(leaving * HANDOFF) : 0;
  if (next === "home") home.open(!opts.still, handoff);
  if (next === "settings") {
    if (prev !== "settings") settingsBack = prev === "home" ? "home" : "rest";
    settings.open(!opts.still, { delay: handoff, from: settingsBack, ...settingsWant });
    settingsWant = {};
  }
  if (next === "session") detail.open(!opts.still, sessionName, { delay: handoff, from: sessionBack });
  if (next === "chats") {
    if (prev !== "chats") chatsBack = prev === "home" ? "home" : prev === "session" ? "session" : "rest";
    chats.open(!opts.still, { delay: handoff, from: chatsBack, ...chatsWant });
    chatsWant = {};
  }
  // The scrim goes last, with the greeting, in the close's final 180 ms.
  if (overlay(prev) && !overlay(next)) dimHome.style.setProperty("--scrim-out", `${Math.max(0, leaving - 180)}ms`);

  steps.forEach((s) => s.set("hide"));
  shown = quiet && next === "rest" ? "quiet" : next;
  syncDev();

  if (next === "listening") listen(Boolean(opts.still));
  else if (next === "thinking") think(Boolean(opts.still));
  else if (next === "done") done(Boolean(opts.still));
  else if (next === "toast") later(toastMs, () => go(toastThen));
  else if (next === "dropped" && !opts.still) later(4000, () => go("rest"));
  armIdle();
}

// ── Waking from the small form, and shrinking into it (round 10) ─────────
// Waking (about 640 ms, never in the way: the box is the full bar's from the
// first frame, so the pointer and the shell's click-through shape are already
// right): the dot and its orb colour up — the glass from grey to its tint, the
// orb's colours swirling back in under a soft glow — then the glass draws out
// to the full width, the orb riding its left end and a light running along
// the growing right end (as at start-up, startup.ts), then the words fade in.
// Shrinking is the same backwards, a little quicker: the words go, the glass
// draws in, the colour drains to grey; only then does the box become the dot's.
// One tween (loop.ts) sets proto.css's --b* variables on #bar.boot, as the
// start-up does; it stops at the end.

/** The small form's box as last shown (with the count, or just the orb). */
let miniFrom: readonly [number, number, number] = MINI.box;
let morphStop: (() => void) | null = null;
/** Dev: plays the wake and the shrink this many times slower (peika.morphSlow). */
let morphSlow = 1;
/** Dev: shows the next wake or shrink held at this moment (ms), for a still. */
let morphHold: number | null = null;
const WAKE_MS = 640;
const SHRINK_MS = 520;
function morph(
  dir: "wake" | "shrink",
  full: readonly [number, number, number],
  fullOrb: readonly [number, number, number],
  look: OrbState,
  small: readonly [number, number, number],
  done: () => void,
): void {
  const [FW, FH] = full;
  const [MW, MH] = small;
  const FT = 14;
  const MT = 10;
  // The small orb, in the full box's own px.
  const ox0 = (FW - MW) / 2 + MINI.orb[0];
  const oy0 = MT - FT + MINI.orb[1];
  const os0 = MINI.orb[2];
  const [ox1, oy1, os1] = fullOrb;
  const W = dir === "wake";
  barGlow.reset();
  for (const el of [bar, barSh]) el.classList.add("boot", "morph");
  if (W) {
    bar.classList.add("lit");
    orb.set(look, 300);
    // The status chip drops in once the words are back.
    chipHeld = true;
  }
  let drained = false;
  const vars = (el: HTMLElement, v: Record<string, string>): void => {
    for (const [k, x] of Object.entries(v)) el.style.setProperty(k, x);
  };
  const frame = (t: number): void => {
    let grow: number;
    let colour: number;
    let words: number;
    let light = 0;
    let glow = 0;
    let twirl = 0;
    let count: number;
    if (W) {
      colour = easeOut(seg(t, 0, 240));
      grow = easeOut4(seg(t, 170, 540));
      words = easeOut(seg(t, 430, WAKE_MS));
      light = easeOut(seg(t, 200, 320)) * (1 - easeInOut(seg(t, 430, WAKE_MS)));
      glow = Math.sin(Math.PI * seg(t, 0, 560));
      twirl = 1.8 * Math.PI * (1 - easeOut(seg(t, 0, 560)));
      count = 1 - easeOut(seg(t, 0, 140));
    } else {
      words = 1 - easeOut(seg(t, 0, 130));
      grow = 1 - easeInOut(seg(t, 70, 380));
      colour = 1 - easeInOut(seg(t, 260, SHRINK_MS));
      count = easeOut(seg(t, 380, SHRINK_MS));
      if (t >= 260 && !drained) {
        drained = true;
        orb.set("quiet", 260);
      }
    }
    const gw = MW + (FW - MW) * grow;
    const gh = MH + (FH - MH) * grow;
    const gt = MT + (FT - MT) * grow;
    const l = (FW - gw) / 2;
    const top = gt - FT;
    const bot = FT + FH - (gt + gh);
    const box = { "--bl": `${l.toFixed(2)}px`, "--bt": `${top.toFixed(2)}px`, "--bb": `${bot.toFixed(2)}px` };
    vars(bar, {
      ...box,
      "--bk": "18px",
      "--bp": words.toFixed(3),
      "--bs": (0.5 + 0.5 * colour).toFixed(3),
      "--bo": (0.85 + 0.15 * colour).toFixed(3),
      "--bn": count.toFixed(3),
      // In the rim's own box (inset like the glass): its growing right end.
      "--mx": `${(gw - 6).toFixed(1)}px`,
      "--my": `${(gh / 2).toFixed(1)}px`,
      "--la": (0.9 * light).toFixed(3),
    });
    vars(barSh, { ...box, "--ba": grow.toFixed(3), "--glow": `rgba(140, 125, 255, ${(0.34 * glow).toFixed(3)})` });
    orb.wake.twirl = twirl;
    orb.wake.glow = 1 + 0.8 * glow;
    orb.place(ox0 + (ox1 - ox0) * grow, oy0 + (oy1 - oy0) * grow, os0 + (os1 - os0) * grow, 0);
  };
  const clean = (): void => {
    if (W && chipHeld && !boot) {
      chipHeld = false;
      syncSubs();
    }
    for (const el of [bar, barSh]) {
      for (const k of ["--bl", "--bt", "--bb", "--bk", "--bp", "--bs", "--bo", "--bn", "--ba", "--glow", "--mx", "--my"]) el.style.removeProperty(k);
      el.classList.remove("boot", "morph");
    }
    bar.style.setProperty("--la", "0");
    bar.classList.remove("lit");
    Object.assign(orb.wake, { twirl: 0, white: 0, alpha: 1, glow: 1 });
  };
  frame(0);
  if (morphHold !== null) {
    // Dev: a still of one moment; the next change of state ends it.
    frame(morphHold);
    morphHold = null;
    morphStop = () => {
      morphStop = null;
      clean();
    };
    return;
  }
  const T = W ? WAKE_MS : SHRINK_MS;
  let over = false;
  const stop = tween(
    T * morphSlow,
    (u) => frame(u * T),
    (x) => x,
    () => {
      over = true;
      morphStop = null;
      done();
      clean();
      if (W) orb.place(ox1, oy1, os1, 0);
    },
  );
  morphStop = () => {
    if (over) return;
    over = true;
    morphStop = null;
    stop();
    clean();
  };
}
const seg = (t: number, a: number, b: number): number => Math.max(0, Math.min(1, (t - a) / (b - a)));
const easeOut4 = (t: number): number => 1 - Math.pow(1 - t, 4);

// ── Needs you breathes (round 10) ─────────────────────────────────────────
// Four slow breaths (1.8 s each, the orb's own), the last one fading out: the
// glow under the bar swells and the warm rim brightens, then everything stays
// as the file draws it. One tween that ends; nothing runs after.
let stopBreath: (() => void) | null = null;
const BREATHS = 4;
const BREATH_MS = 1800;
function breathe(): void {
  stopBreath?.();
  if (motion.reduced) return;
  const total = BREATHS * BREATH_MS;
  const set = (v: number): void => {
    for (const el of [bar, barSh]) el.style.setProperty("--br", v.toFixed(3));
  };
  stopBreath = tween(
    total,
    (u) => {
      const ms = u * total;
      const phase = (ms % BREATH_MS) / BREATH_MS;
      // In, then out; the last breath is a little shallower.
      const swell = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
      const fade = ms > total - BREATH_MS ? 0.55 : 1;
      set(swell * fade);
    },
    (x) => x,
    () => set(0),
  );
  const stop = stopBreath;
  stopBreath = () => {
    stop();
    set(0);
  };
}

// ── Shrinking when nothing happens (round 9) ─────────────────────────────
// A plain timer (no frame while it waits), started again by every change of
// state and by anything done on the bar. It shrinks the bar only at rest, with
// nothing under way on it: not hovered, not typed in, no menu or suggestions,
// no drag, no Home or Settings (they are not rest). Hovering the small bar,
// Ctrl K, or anything happening (a needs-you request) brings it back.

let idleTimer = 0;
function armIdle(): void {
  window.clearTimeout(idleTimer);
  if (!shrinkMs || shrunk || hidden || quiet || state !== "rest") return;
  idleTimer = window.setTimeout(() => shrinkNow(), shrinkMs);
}
/** Whether the bar may shrink now. `force` (the dev panel) skips the hover and the caret. */
function mayShrink(force = false): boolean {
  if (state !== "rest" || hidden || quiet || boot || dragDepth > 0) return false;
  if (menu.isOpen() || suggest.isOpen()) return false;
  if (force) return true;
  return !bar.matches(":hover") && !bar.contains(document.activeElement) && !askInput.value;
}
function shrinkNow(force = false): void {
  if (shrunk) return;
  if (!mayShrink(force)) {
    armIdle();
    return;
  }
  if (force && document.activeElement === askInput) askInput.blur();
  shrunk = true;
  go("rest");
}
/** The full bar again, after a shrink. */
function wake(): void {
  if (!shrunk) return;
  shrunk = false;
  go(state);
}

/** The sound for a change of state. `retry`: Listening again after nothing was heard. */
function cue(prev: State, next: State, retry: boolean): void {
  if (overlay(next) && prev !== next) sfx.open();
  else if (overlay(prev) && !overlay(next)) sfx.close();
  if (next === "listening") {
    if (prev !== "listening" || retry) sfx.listenStart();
  } else if (prev === "listening") {
    if (next === "thinking") sfx.send();
    else sfx.listenStop();
  } else if (next === "done" && prev !== "done") sfx.done();
  else if (next === "needs" && prev !== "needs" && prev !== "request" && !(prev === "toast" && toastAsk)) sfx.needs();
  else if (next === "toast") sfx.toast();
  else if (next === "dropped") sfx.drop();
}

/** The pills under the bar: what is running (at rest), or who else waits. */
function syncSubs(): void {
  const busy = suggest.isOpen() || menu.isOpen() || chipHeld;
  subRest.classList.toggle("off", !(state === "rest" && !quiet && !hidden && !miniNow && !busy));
  subNeeds.classList.toggle("off", !(state === "needs" && waiting.length > 1));
  hidePill.classList.toggle("off", !(hidden && hideHint && (state === "rest" || state === "toast")));
  // The cards show at rest only, under the bar or its small form: a request,
  // Home, Settings, a panel of the bar, the menu or the suggestions hold them.
  const calmBar = state === "rest" || state === "toast" || state === "dropped";
  notes.hold(!calmBar || quiet || home.quietOn() || (hidden && !peek) || busy || Boolean(boot));
  notes.setTop(miniNow ? 50 : 76);
  if (notes.showing()) subRest.classList.add("off");
  syncNoteDot();
}

/** The status chip, from the state: who waits, or how many tasks run. */
function syncStatus(): void {
  const n = home.tasks().length;
  const w = waiting[0];
  subRest.classList.toggle("warn", Boolean(w));
  statusText.textContent = w
    ? `${w.agent} needs you${waiting.length > 1 ? ` · ${waiting.length} waiting` : ""}`
    : n === 0
      ? "Nothing running"
      : `${n} running · all fine`;
  setTip(subRest, w ? "Review what waits" : "Open Home");
  syncQuietDot();
  home.setWaiting(waiting);
  detail.sync();
}

/** Needs you: shows the waiting one at `cur`, and the next in the pill. */
function showWait(swap: boolean): void {
  const w = waiting[cur];
  if (!w) return;
  needTitle.textContent = w.bar;
  needWhere.textContent = w.barWhere;
  needWhere.className = `t ${w.barMono ? "mono12" : "m12"} c2`;
  const others = waiting.length - 1;
  moreText.textContent = `${others} more waiting`;
  nextText.textContent = waiting[(cur + 1) % waiting.length].bar;
  setTip(review, `Review: ${w.title}`);
  if (swap && !motion.reduced) {
    for (const el of [needText, nextText]) {
      el.classList.remove("swap");
      void el.offsetWidth;
      el.classList.add("swap");
    }
  }
}
/** The request window and its bar: the one at `cur`, and where it is in the queue. */
function showReq(swap = false): void {
  const w = waiting[cur];
  if (!w) return;
  reqWin.show(w, cur, waiting.length);
  const many = waiting.length > 1;
  reqCount.textContent = many ? `${cur + 1} of ${waiting.length}` : "";
  reqQueue.hidden = !many;
  if (swap && !motion.reduced) req.animate([{ opacity: 0.4, transform: "translateX(6px)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
}
function cycle(by: number): void {
  if ((state !== "needs" && state !== "request") || waiting.length < 2 || reqWin.busy()) return;
  cur = (cur + by + waiting.length) % waiting.length;
  if (state === "needs") showWait(true);
  else showReq(true);
}
function reviewWait(): void {
  if (waiting[cur]) go("request");
}
/** Opens the request window on one ask (Home's rows): waiting from now if it wasn't, and the one shown. */
function reviewAsk(id: string): void {
  const a = ASKS.find((x) => x.id === id);
  if (!a) return;
  if (!waiting.some((w) => w.id === id)) enqueue([a]);
  cur = Math.max(0, waiting.findIndex((w) => w.id === id));
  // Answered, it goes back to the window it was opened from (Home, a session's detail…).
  if (overlay(state)) afterAsk = state;
  go("request");
}
function enqueue(asks: Ask[] = ASKS): void {
  if (!waiting.length) {
    afterAsk = overlay(state) ? state : "rest";
    cur = 0;
  }
  for (const a of asks) if (!waiting.some((w) => w.id === a.id)) waiting.push({ ...a });
  cur = Math.min(cur, waiting.length - 1);
  syncStatus();
}
/** Closed without an answer (Esc, ×, Not now): back to Needs you; it keeps waiting. */
function later2Needs(): void {
  if (state === "request" && !reqWin.busy()) go("needs");
}
/**
 * An answer, clicked (round 10). The chosen button says so; the window folds
 * up into the bar; the bar says what happened in one line, with a mark; then
 * the next one waits, or the bar goes back to where it was.
 */
function decided(o: Outcome): void {
  const a = o.ask;
  waiting = waiting.filter((w) => w.id !== a.id);
  // The session goes on from the answer (round 11): what it does next shows in its detail and its chat.
  const sess = sessionOf(a.session);
  if (sess) play(sess.convo, afterAnswer(a.id, o.kind, o.kind === "answer" ? o.answer : undefined));
  cur = Math.min(cur, Math.max(0, waiting.length - 1));
  syncStatus();
  const name = a.agent;
  const what = a.verb ?? "do it";
  const [line, mark] =
    o.kind === "allow"
      ? [`Allowed once. ${name} will ${what}.`, "ok"]
      : o.kind === "always"
        ? [`Allowed from now on: ${a.scope ?? what}.`, "ok"]
        : o.kind === "deny"
          ? [`Denied. ${name} won’t ${what}.`, "no"]
          : o.kind === "note"
            ? [`Denied, with your note to ${name}.`, "note"]
            : o.kind === "answer"
              ? [`Sent “${o.answer}” to ${name}.`, "ok"]
              : [`${name} will choose for itself.`, "ok"];
  sfx.answer(mark === "no" ? "no" : "yes");
  // The fold: the window rises into the bar and shrinks to it, ease-in.
  const fold = (): void => {
    const r = req.getBoundingClientRect();
    const k = r.width / 560 || 1;
    const top = parseFloat(req.style.top || "170");
    const dy = 40 - (top + r.height / k / 2);
    if (!motion.reduced) {
      req.animate(
        [
          { transform: "none", opacity: 1, filter: "none" },
          { transform: `translateY(${dy}px) scale(0.42, 0.12)`, opacity: 0, filter: "blur(2px)" },
        ],
        { duration: 300, easing: "cubic-bezier(0.55, 0, 0.75, 0.2)" },
      );
    }
    toast(line, { mark: mark as ToastMark, then: waiting.length ? "needs" : afterAsk, ms: 1700 });
  };
  window.setTimeout(fold, motion.reduced ? 0 : 280);
}

// Listening: the words arrive as spoken, the newest still pale; the rings
// and the wave follow a fake voice level.
/** The words of the oven sentence as spoken: when each starts, how long, how loud. */
interface Spoken {
  at: number;
  dur: number;
  loud: number;
  syl: number;
}
function speech(): Spoken[] {
  // A fixed seed: the same take every time, so it can be judged.
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const out: Spoken[] = [];
  let at = 520;
  WORDS.forEach((wd, i) => {
    const syl = Math.max(1, Math.round(wd.replace(/[^aeiouy]+/gi, " ").trim().split(" ").length));
    const dur = 90 + 80 * syl + 10 * wd.length;
    // Louder at the start of a phrase, softer at its tail; short words are quick.
    const loud = 0.72 + 0.28 * rnd() - (i === 5 || i === WORDS.length - 1 ? 0.12 : 0);
    out.push({ at, dur, loud, syl });
    // A breath after "minutes" and a smaller one after "me".
    at += dur + (i === 5 ? 430 : i === 8 ? 190 : 40 + 70 * rnd());
  });
  return out;
}

// Listening: a voice that comes in bursts, words that arrive as they are
// heard (the newest settles in, the last few stay pale until the next ones
// confirm them), a pause that sends, or silence that gives up.
function listen(still: boolean): void {
  closeMic();
  said.replaceChildren();
  foot("listen");
  sendRing.arc.style.transition = "none";
  sendRing.arc.style.strokeDashoffset = "0";
  orb.set("listening", still ? 0 : 320);
  const silent = !still && script === "silence";
  script = "oven";
  if (!silent) job = OVEN;
  const spans = silent ? [] : WORDS.map((wd) => h("span", { class: "new" }, wd));
  // One block, centred both ways in the transcript's box (one line or two).
  const line = h("div", {});
  said.append(line);
  spans.forEach((s, i) => line.append(s, i < spans.length - 1 ? " " : ""));
  const firm = (n: number): void => spans.forEach((s, i) => s.classList.toggle("firm", i < n));
  if (still) {
    spans.forEach((s) => s.classList.remove("new"));
    firm(WORDS.length - PALE);
    bigWave.set(1, 1);
    return;
  }
  const words = silent ? [] : speech();
  words.forEach((w, i) =>
    // A word shows once it is heard: a little after it ends.
    later(w.at + w.dur * 0.7 + 90, () => {
      // The line stays centred on what was heard: the words already there
      // glide to their new places (FLIP) as the new one joins.
      const shown = spans.slice(0, i);
      const before = shown.map((s) => s.getBoundingClientRect());
      spans[i].classList.remove("new");
      spans[i].classList.add("arrive");
      firm(Math.max(0, i + 1 - PALE));
      if (motion.reduced) return;
      shown.forEach((s, j) => {
        const a = s.getBoundingClientRect();
        const dx = (before[j].left - a.left) / currentScale;
        const dy = (before[j].top - a.top) / currentScale;
        if (Math.abs(dx) < 0.2 && Math.abs(dy) < 0.2) return;
        s.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: dy ? 380 : 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      });
    }),
  );
  const last = words[words.length - 1];
  const end = last ? last.at + last.dur : 0;
  if (silent) later(3600, () => missed());
  else {
    later(end + 420, () => firm(WORDS.length));
    // The pause in speech: Peika is about to send, and says so.
    later(end + 650, () => sending());
  }
  // The voice level: a word is a run of syllable bursts at its loudness, with
  // a quick attack and a soft release; between words only the room's hiss.
  const t0 = performance.now();
  let level = 0;
  let wi = 0;
  // The simulated voice's bands (round 9): each syllable leans on its own
  // part of the spectrum (a vowel's formants), with a little flutter.
  const simBands = new Float32Array(BANDS);
  const target = (t: number): number => {
    while (wi < words.length - 1 && t > words[wi].at + words[wi].dur + 60) wi++;
    const w = words[wi];
    if (!w || t < w.at - 30 || t > w.at + w.dur + 80) {
      simBands.fill(0);
      return 0.04 + 0.03 * Math.sin(t / 97) * Math.sin(t / 61);
    }
    const u = Math.max(0, Math.min(1, (t - w.at) / w.dur));
    const syll = Math.pow(Math.abs(Math.sin(Math.PI * u * w.syl)), 0.45);
    const edge = Math.min(1, u * 8, (1 - u) * 5 + 0.15);
    const k = Math.min(w.syl - 1, Math.floor(u * w.syl));
    const centre = (wi * 2.3 + k * 1.7 + 1) % BANDS;
    for (let i = 0; i < BANDS; i++) {
      const dx = Math.min(Math.abs(i - centre), BANDS - Math.abs(i - centre));
      simBands[i] = (0.25 + 0.75 * Math.exp(-(dx * dx) / 2.2)) * (0.8 + 0.2 * Math.sin(t / (23 + 7 * i) + i));
    }
    const flutter = 0.9 + 0.1 * Math.sin(t / 17) * Math.sin(t / 29);
    return w.loud * (0.3 + 0.7 * syll) * edge * flutter;
  };
  if (realMic) {
    const ask = ++micWant;
    openMic()
      .then((m) => {
        if (ask !== micWant || state !== "listening") m.close();
        else mic = m;
      })
      .catch(() => {
        // No microphone, or no permission: the wave stays simulated, the switch goes off.
        if (ask !== micWant) return;
        realMic = false;
        micBox.checked = false;
      });
  }
  orb.voice = () => level;
  // The bands as shown, with the level's ballistics.
  const bands = new Float32Array(BANDS);
  stopLoop = want((now, dt) => {
    const t = now - t0;
    const hush = footSend.classList.contains("on") || footMiss.classList.contains("on");
    const goal = mic ? mic.level() : hush ? 0.03 : target(t);
    const src = mic ? mic.bands() : hush ? null : simBands;
    // Fast up, quick but smooth down: a voice meter's ballistics (round 9:
    // quicker both ways, so the wave follows each syllable).
    level += (goal - level) * Math.min(1, dt / (goal > level ? 18 : 70));
    for (let i = 0; i < BANDS; i++) {
      const g = src ? src[i] : 0;
      bands[i] += (g - bands[i]) * Math.min(1, dt / (g > bands[i] ? 22 : 90));
    }
    if (motion.reduced) bigWave.set(0.5 + level, 0.5 + level);
    else bigWave.live(0.2 + 1.25 * level, 0.16 + 1.15 * level, t, bands);
    if (footMiss.classList.contains("on") && level < 0.035) {
      bigWave.set(0.2, 0.2);
      return false;
    }
    return state === "listening";
  });
}

/** The pause after speech: a ring runs down and the ask goes; Esc or Cancel stops it. */
const SEND_MS = 1500;
function sending(): void {
  if (state !== "listening") return;
  foot("send");
  sendRing.arc.style.transition = "none";
  sendRing.arc.style.strokeDashoffset = "0";
  void sendRing.arc.getBoundingClientRect();
  sendRing.arc.style.transition = `stroke-dashoffset ${SEND_MS}ms linear`;
  sendRing.arc.style.strokeDashoffset = "100";
  later(SEND_MS, () => go("thinking"));
}
function sendNow(): void {
  if (state === "listening" && footSend.classList.contains("on")) go("thinking");
}
function cancelSend(): void {
  if (state === "listening") toast("Not sent. Nothing was set.");
}
/** Nothing was said: say so, and offer another go. */
function missed(): void {
  if (state !== "listening") return;
  foot("miss");
  sfx.error();
  orb.set("resting", 420);
  orb.voice = () => 0;
}

// Thinking: the arc turns and each step shows as it happens.
function think(still: boolean): void {
  // The words and steps of the job: the oven (the file), a typed timer, a question.
  saidLabel.textContent = job.kind === "timer" && job.voice ? "You said" : job.kind === "ask" && job.follow ? "Your follow-up" : "You typed";
  quoteEl.textContent = job.kind === "timer" ? job.quote : `“${job.text}”`;
  job.steps.forEach((label, i) => (steps[i].text.textContent = label));
  const agent = job.kind === "ask" && job.agent !== "Peika" ? job.agent : "";
  whereText.textContent = agent ? `Sending to ${agent}` : "Thinking on this computer";
  whereEl.classList.toggle("to-agent", Boolean(agent));
  if (agent) {
    const look = agentLook(agent);
    agentMark.textContent = look.mark;
    agentMark.style.background = look.color;
    agentMark.style.color = look.ink;
  }
  setTip(thinkStop, job.kind === "timer" ? "Stop, and set no timer" : agent ? `Stop, and send nothing to ${agent}` : "Stop, and ask nothing");
  if (still) {
    steps[0].set("done");
    steps[1].set("done");
    steps[2].set("work");
    steps[3].set("wait");
    for (const s of panes.thinking.querySelectorAll(".spin")) s.classList.remove("spin");
    return;
  }
  // Each step works, then ticks; the next one shows as waiting a beat before
  // its turn, so the list grows in order and never jumps.
  const plan: Array<[number, number, StepState]> = [
    [60, 0, "work"],
    [420, 0, "done"],
    [420, 1, "work"],
    [700, 2, "wait"],
    [1100, 1, "done"],
    [1100, 2, "work"],
    [1500, 3, "wait"],
    [2150, 2, "done"],
    [2150, 3, "work"],
    [2750, 3, "done"],
  ];
  for (const [ms, i, s] of plan) later(ms, () => steps[i].set(s, true));
  later(3250, () => go("done"));
}
function stopThinking(): void {
  if (state !== "thinking") return;
  const agent = job.kind === "ask" && job.agent !== "Peika" ? job.agent : "";
  toast(job.kind === "timer" ? "Stopped. No timer is set." : agent ? `Stopped. Nothing went to ${agent}.` : "Stopped. Nothing was asked.");
}

// Done: one line, the timer, a way back, and it folds away after 6 s.
let ovenLeftS = 1200;
let ovenPaused = false;
const timerLabel = (): string => (job.kind === "timer" ? job.label : "oven");
const timerSecs = (): number => (job.kind === "timer" ? job.secs : 1200);
function setOven(): void {
  const m = Math.floor(ovenLeftS / 60);
  const s = Math.floor(ovenLeftS % 60);
  ovenLeft.textContent = `${m}:${String(s).padStart(2, "0")} · ends at ${at722(timerSecs() / 60)}`;
  ring.set(ovenLeftS / timerSecs());
}
function toggleOven(): void {
  ovenPaused = !ovenPaused;
  pauseBtn.replaceChildren(I.icon(ovenPaused ? "play" : "pause"));
  setTip(pauseBtn, `${ovenPaused ? "Resume" : "Pause"} the ${timerLabel()} timer`);
}
function done(still: boolean): void {
  const isTimer = job.kind === "timer";
  doneTimer.hidden = !isTimer;
  doneAnswer.hidden = isTimer;
  if (job.kind === "timer") {
    const ends = at722(job.secs / 60).replace(/ [AP]M$/, "");
    doneHead.textContent = job.voice
      ? `Done. Your oven timer ends at ${ends}, and I’ll remind you then.`
      : `Done. Your ${job.label} timer ends at ${ends}, and I’ll remind you then.`;
    timerName.textContent = job.name;
    setTip(timerStop, `Stop the ${job.label} timer`);
    // The timer is real in Home from now on.
    if (!still) {
      home.removeTimer(job.name);
      home.addTimer(job.name, job.secs);
    }
  } else {
    const peika = job.agent === "Peika";
    doneHead.textContent = peika ? "Here’s what I found." : `Sent to ${job.agent}.`;
    answerTitle.textContent = `“${job.text}”`;
    answerSub.textContent = peika ? "My answer is in Chats · just now" : `${job.agent} has it in summer-site · I’ll tell you when it answers`;
    answerIco.replaceChildren(I.icon(peika ? "sparkle" : "chat", 20));
  }
  ovenLeftS = timerSecs();
  ovenPaused = false;
  pauseBtn.replaceChildren(I.icon("pause"));
  setTip(pauseBtn, `Pause the ${timerLabel()} timer`);
  setOven();
  copyBtn.textContent = "Copy";
  foldBar.style.transition = "none";
  foldBar.style.width = "200px";
  foldText.textContent = "Folds away in 6 s";
  if (still) return;
  // The answer arrives: the line sweeps in, then the card, then the actions.
  if (!motion.reduced) {
    void panes.done.offsetWidth;
    panes.done.classList.add("in");
  }
  void foldBar.offsetWidth;
  // The fold: 6 s, paused while the pointer is over the bar or the focus is
  // in it, resumed from where it stood. The bar fills from 200 to 554 (9:454).
  const FOLD = 6000;
  let left = FOLD;
  let since = 0;
  let kept = { hover: bar.matches(":hover"), focus: Boolean(document.activeElement?.matches(":focus-visible") && bar.contains(document.activeElement)) };
  let endId = 0;
  const running = (): boolean => !kept.hover && !kept.focus;
  const width = (ms: number): number => 554 - (354 * ms) / FOLD;
  const label = (): void => {
    foldText.textContent = running() ? `Folds away in ${Math.max(1, Math.ceil(left / 1000))} s` : "Kept while you look";
  };
  const begin = (): void => {
    since = performance.now();
    foldBar.style.transition = `width ${left}ms linear`;
    foldBar.style.width = "554px";
    window.clearTimeout(endId);
    endId = window.setTimeout(() => go("rest"), left);
  };
  const hold = (): void => {
    left = Math.max(0, left - (performance.now() - since));
    window.clearTimeout(endId);
    foldBar.style.transition = "none";
    foldBar.style.width = `${width(left)}px`;
  };
  timers.push(() => window.clearTimeout(endId));
  const keep = (k: Partial<typeof kept>): void => {
    if (state !== "done") return;
    const was = running();
    kept = { ...kept, ...k };
    if (was && !running()) hold();
    else if (!was && running()) begin();
    label();
  };
  const tick = (): void => {
    if (!ovenPaused) {
      ovenLeftS = Math.max(0, ovenLeftS - 1);
      setOven();
    }
    if (running()) {
      const now = performance.now();
      left = Math.max(0, left - (now - since));
      since = now;
    }
    label();
    later(1000, tick);
  };
  later(40, () => {
    if (running()) begin();
    else foldBar.style.width = `${width(left)}px`;
    label();
  });
  later(1000, tick);
  doneKeep = keep;
}
/** Done's fold holder, while Done is up: the pointer over the bar, or the focus in it. */
let doneKeep: ((k: { hover?: boolean; focus?: boolean }) => void) | null = null;
bar.addEventListener("pointerenter", () => doneKeep?.({ hover: true }));
bar.addEventListener("pointerleave", () => doneKeep?.({ hover: false }));
// Focus from the keys holds it; a click's focus does not (the pointer already does).
bar.addEventListener("focusin", (e) => doneKeep?.({ focus: (e.target as Element).matches(":focus-visible") }));
bar.addEventListener("focusout", (e) => doneKeep?.({ focus: bar.contains(e.relatedTarget as Node | null) }));

/** The answer, as text, for Copy. */
function answerText(): string {
  if (job.kind === "timer") return doneHead.textContent ?? "";
  return `${doneHead.textContent} ${answerTitle.textContent} ${answerSub.textContent}`;
}
function copyAnswer(): void {
  const text = answerText();
  const ok = (): void => {
    copyBtn.textContent = "Copied";
    window.setTimeout(() => (copyBtn.textContent = "Copy"), 1400);
  };
  navigator.clipboard?.writeText(text).then(ok, ok) ?? ok();
}
/** Continue in Chats (round 11): the ask, as a new chat with whom it went to, its answer streaming there. */
function continueInChats(): void {
  if (job.kind !== "ask") return;
  openChats({ fresh: { who: job.agent === "Peika" ? "Peika" : "Claude Code", ask: job.text } });
}
/** Ask a follow-up: back to the bar, the caret in the box, the question kept as context. */
let follow: string | null = null;
function followUp(): void {
  if (job.kind !== "ask") return;
  const about = job.text;
  go("rest");
  follow = about;
  const short = about.length > 34 ? `${about.slice(0, 33)}…` : about;
  askInput.placeholder = `Follow up on “${short}”`;
  askInput.value = "";
  askInput.focus();
}
function dropFollow(): void {
  follow = null;
  askInput.placeholder = "Ask Peika anything";
}

type ToastMark = "ok" | "no" | "note";
let toastMs = 2200;
let toastThen: State = "rest";
let toastAsk = false;
/** A one-line answer in the bar; after a request's answer, with a mark (round 10). */
function toast(line: string, o: { mark?: ToastMark; then?: State; ms?: number } = {}): void {
  toastText.textContent = line;
  toastIc.replaceChildren(o.mark ? I.icon(o.mark === "ok" ? "check" : o.mark === "no" ? "x" : "chat", 16) : "");
  toastIc.className = `abs toast-ic ${o.mark ?? ""}`;
  toastText.style.left = o.mark ? "107px" : "83px";
  toastMs = o.ms ?? 2200;
  toastThen = o.then ?? "rest";
  // After an answer, Needs you comes back for the next one without a second sound.
  toastAsk = Boolean(o.mark);
  for (const el of [bar, barSh]) el.dataset.tone = o.mark ?? "";
  go("toast");
}

// ── Quiet ────────────────────────────────────────────────────────────────

let videoTick = 0;
let videoAt = 18 * 60 + 4;
function setQuiet(on: boolean, live = true): void {
  quiet = on;
  peek = false;
  video.el.classList.toggle("on", on);
  window.clearInterval(videoTick);
  if (on) qOrb.set("quiet", 0);
  if (on && live) {
    // The video plays: one step a second, no frame in between.
    videoTick = window.setInterval(() => {
      videoAt = Math.min(47 * 60 + 12, videoAt + 1);
      const f = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      video.time.textContent = `${f(videoAt)} / 47:12`;
      video.fill.style.width = `${(1344 * videoAt) / (47 * 60 + 12)}px`;
    }, 1000);
  }
  go(overlay(state) || state === "request" || state === "needs" ? state : "rest");
}
qpill.addEventListener("pointerenter", () => {
  peek = true;
  go("rest");
});
qpill.addEventListener("keydown", (e) => {
  if (e.key === "Enter") go("home");
});
bar.addEventListener("pointerleave", () => {
  armIdle();
  if (!(quiet || hidden) || !peek || state !== "rest" || document.activeElement === askInput) return;
  later(500, () => {
    peek = false;
    go("rest");
  });
});
bar.addEventListener("pointerenter", () => {
  window.clearTimeout(idleTimer);
  if ((quiet || hidden) && peek) clearLater();
  // The small form opens under the pointer: a shrunk bar for good, a hidden
  // one for a peek (it folds again once the pointer leaves).
  if (!miniNow) return;
  if (hidden) {
    peek = true;
    go(state);
  } else wake();
});
// Typing and the caret count as something happening on the bar.
bar.addEventListener("focusin", () => window.clearTimeout(idleTimer));
bar.addEventListener("focusout", () => armIdle());
window.addEventListener("keydown", () => armIdle(), true);

// ── The bar at rest (round 4) ────────────────────────────────────────────
// Hovering only brightens the pill and lights its rim (no more opening Home
// on hover: the pill is where you type). A click puts the caret in it; the
// status chip, the quick menu and "All timers" open Home.

bar.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("button,input")) return;
  if (state === "toast") go("rest");
  if (state === "rest" || overlay(state)) askInput.focus();
});
// The rim light, by the cards' rule: one listener, nothing while still.
// In the desktop shell the window is click-through away from the bar, so the
// page gets no pointer events as the cursor comes near: the shell sends the
// cursor itself while it is within reach (desktop.ts, "proto:cursor"), and
// once more as it leaves. Whatever ends it (out of reach, the feed stopping,
// the pointer leaving the window, a state without the light) the light fades
// out where it was (rim.ts), never snaps.
const desk = document.documentElement.classList.contains("desk");
function barRim(p: { clientX: number; clientY: number }): void {
  if (motion.reduced || boot) return;
  window.clearTimeout(rimLost);
  const on = (state === "rest" || overlay(state)) && !bar.classList.contains("gone");
  if (on) barGlow.aim([bar], p);
  else barGlow.release();
}
stage.addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse") barRim(e);
});
window.addEventListener("proto:cursor", (e) => {
  const { x, y } = (e as CustomEvent<{ x: number; y: number }>).detail;
  barRim({ clientX: x, clientY: y });
});
// In the shell, leaving the bar makes the window click-through, which the page
// sees as a leave: the shell's cursor takes over there (within a poll or two),
// so the light only fades if no cursor follows (the cursor gone elsewhere: out
// of the window, or out of a scrim's window).
let rimLost = 0;
stage.addEventListener("pointerleave", () => {
  window.clearTimeout(rimLost);
  if (!desk) barGlow.release();
  else rimLost = window.setTimeout(() => barGlow.release(), 90);
});

// ── Ask: the input and its suggestions ───────────────────────────────────

const suggest = buildSuggest(askInput, () => {
  askInput.value = "";
  askInput.blur();
});
stage.append(suggest.el);

/** The rows for a query, from the state: actions, sessions, then the asks. */
function rows(q: string): Row[] {
  const out: Row[] = [];
  const m = /\b(\d{1,3})\b/.exec(q);
  const n = m ? Math.max(1, Math.min(600, Number(m[1]))) : 20;
  const timer = `Set a timer for ${n} minute${n === 1 ? "" : "s"}`;
  out.push({ group: "Actions", label: timer, icon: "timer", complete: timer, run: () => typedTimer(n) });
  const tasks = home.tasks();
  for (const t of tasks) {
    if (!t.canStop) continue;
    const label = `Stop ${t.name}`;
    out.push({ group: "Actions", label, icon: "stop", complete: label, run: () => (home.stopTask(t.name), toast(`Stopped ${t.name}.`)) });
  }
  const music = home.music();
  const play = `${music.playing ? "Pause" : "Play"} ${music.title}`;
  out.push({
    group: "Actions",
    label: play,
    icon: music.playing ? "pause" : "play",
    complete: play,
    run: () => {
      home.toggleMusic();
      toast(music.playing ? `Paused ${music.title}.` : `Playing ${music.title}.`);
    },
  });
  out.push({ group: "Actions", label: "Open the shelf", icon: "shelf", complete: "Open the shelf", run: () => openHomeAt("Shelf") });
  // Round 5: Settings, and each of its sections.
  out.push({ group: "Actions", label: "Open Home", icon: "home", complete: "Open Home", run: () => go("home") });
  // Round 11: Chats, from the bar ("chats").
  out.push({ group: "Actions", label: "Open Chats", hint: "Your conversations", icon: "chat", complete: "Open Chats", run: () => openChats() });
  out.push({ group: "Actions", label: "New chat", icon: "plus", complete: "New chat", run: () => openChats({ fresh: {} }) });
  out.push({ group: "Actions", label: "Settings", icon: "settings", complete: "Settings", run: () => openSettings({ focus: true }) });
  for (const sec of settings.sections) {
    const label = `${sec.label} settings`;
    out.push({ group: "Actions", label, icon: "settings", complete: label, run: () => openSettings({ section: sec.id }) });
  }
  for (const t of tasks) out.push({ group: "Sessions", label: t.name, hint: `${t.agent} · ${t.what}`, dot: t.dot, complete: t.name, run: () => openSession(t.name) });
  const text = q.trim();
  out.push({ group: "Ask", label: `Ask Claude Code: ${text}`, icon: "chat", always: true, complete: text, run: () => askAgent("Claude Code", text) });
  out.push({ group: "Ask", label: `Ask Peika: ${text}`, icon: "sparkle", always: true, complete: text, run: () => askAgent("Peika", text) });
  return out;
}
function openHomeAt(name: string): void {
  go("home");
  later(motion.reduced ? 60 : 280, () => home.point(name));
}
function typedTimer(n: number): void {
  const label = `${n} minute`;
  job = {
    kind: "timer",
    voice: false,
    quote: `“Set a timer for ${n} minute${n === 1 ? "" : "s"}”`,
    name: `${n} min`,
    label,
    secs: n * 60,
    steps: ["Read it", `A timer of ${n} minute${n === 1 ? "" : "s"}`, "Starting the timer…", "A reminder when it ends"],
  };
  go("thinking");
}
function askAgent(agent: string, text: string): void {
  const before = follow ?? undefined;
  const read = before ? "Read it, with what came before" : agent === "Peika" ? "Read your question" : "Read it";
  job =
    agent === "Peika"
      ? { kind: "ask", agent, text, follow: before, steps: [read, "Looking at what’s on screen", "Writing the answer", "Keeping it in Conversations"] }
      : { kind: "ask", agent, text, follow: before, steps: [read, `Opening ${agent} in summer-site`, `Sending it to ${agent}…`, "Watching for its answer"] };
  dropFollow();
  go("thinking");
}

function refreshAsk(): void {
  const focused = document.activeElement === askInput;
  const n = suggest.update(askInput.value, rows(askInput.value));
  suggest.open(focused && n > 0);
  bar.classList.toggle("asking", focused);
  barSh.classList.toggle("asking", focused);
  syncSubs();
}
askInput.addEventListener("focus", () => {
  tip.hide();
  menu.close();
  refreshAsk();
});
askInput.addEventListener("blur", () => {
  // A follow-up left empty lets its context go.
  if (follow && !askInput.value.trim() && state !== "thinking") dropFollow();
  suggest.open(false);
  bar.classList.remove("asking");
  barSh.classList.remove("asking");
  syncSubs();
});
askInput.addEventListener("input", refreshAsk);
askInput.addEventListener("keydown", (e) => {
  const k = e.key;
  // A hotkey with Ctrl, Alt or Win works while typing too (a bare one types).
  const hk = (e.ctrlKey || e.altKey || e.metaKey) && k.toLowerCase() !== "k" ? settings.hotkeys.match(e) : null;
  if (hk) {
    e.preventDefault();
    e.stopPropagation();
    askInput.value = "";
    askInput.blur();
    runHotkey(hk);
    return;
  }
  if (k === "ArrowDown" || k === "ArrowUp") {
    e.preventDefault();
    suggest.move(k === "ArrowDown" ? 1 : -1);
  } else if (k === "Enter") {
    e.preventDefault();
    // Nothing typed, nothing done.
    if (askInput.value.trim()) suggest.run();
  } else if (k === "Tab" && !e.shiftKey && suggest.isOpen()) {
    const row = suggest.current();
    if (row && row.complete !== askInput.value) {
      e.preventDefault();
      askInput.value = row.complete;
      refreshAsk();
    }
  } else if (k === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    // Esc clears, then closes.
    if (askInput.value) {
      askInput.value = "";
      refreshAsk();
    } else askInput.blur();
  } else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "k") {
    e.preventDefault();
    askInput.select();
  }
  e.stopPropagation();
});

// ── The quick menu ───────────────────────────────────────────────────────

const menu = buildMenu(
  [
    { kind: "switch", icon: "quiet", label: "Quiet", get: () => home.quietOn(), set: (v) => home.setQuietOn(v) },
    { kind: "switch", icon: "voice", label: "Voice listening", get: () => home.caps().voice, set: (v) => home.setCap("voice", v) },
    { kind: "switch", icon: "screen", label: "Screen", get: () => home.caps().screen, set: (v) => home.setCap("screen", v) },
    { kind: "switch", icon: "control", label: "Control", get: () => home.caps().control, set: (v) => home.setCap("control", v) },
    { kind: "look", icon: "look", label: "Look", get: () => stage.classList.contains("frosted"), set: (f) => setFrosted(f) },
    { kind: "act", icon: "home", label: "Open Home", hint: () => say(settings.hotkeys.get("home")), run: () => go("home") },
    { kind: "act", icon: "settings", label: "Settings", hint: () => say(settings.hotkeys.get("settings")), run: () => openSettings() },
    { kind: "sep" },
    { kind: "act", icon: "hide", label: "Hide Peika for 1 hour", run: () => hideForHour() },
  ],
  () => {
    tip.hide();
    syncSubs();
  },
);
stage.append(menu.el);
function toggleMenu(e: Event): void {
  const b = e.currentTarget as HTMLElement;
  if (menu.isOpen()) menu.close(true);
  // A click from the keys (Enter, Space) has no pointer: detail is 0.
  else menu.open(b, (e as MouseEvent).detail === 0);
}
home.onChange(() => {
  menu.sync();
  syncStatus();
  settings.sync();
});
settings.hotkeys.onChange(() => menu.sync());

let hintTimer = 0;
function hideForHour(): void {
  hidden = true;
  hideHint = true;
  peek = false;
  go("rest");
  // Its own timer: go() clears the others (a peek must not keep the word up).
  window.clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => {
    hideHint = false;
    syncSubs();
  }, 4000);
}
function unhide(): void {
  hidden = false;
  hideHint = false;
  peek = false;
  window.clearTimeout(hintTimer);
  go("rest");
}

// ── Drop: files over the window ──────────────────────────────────────────
// Real drag events, any file; nothing is read, only counted. The browser must
// be told no for files everywhere, or it would open the file in the tab.

let dragDepth = 0;
let beforeDrop: State = "rest";
const hasFiles = (e: DragEvent): boolean => Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files"));
const files = (n: number): string => `${n} file${n === 1 ? "" : "s"}`;
window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  if (dragDepth !== 1 || state === "request") return;
  const n = e.dataTransfer?.items.length ?? 0;
  dropCount.textContent = n ? `${files(n)} · nothing is opened until you ask` : "Nothing is opened until you ask";
  beforeDrop = overlay(state) ? state : "rest";
  if (hidden) hidden = false;
  go("drop");
});
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = state === "drop" ? "copy" : "none";
});
window.addEventListener("dragleave", (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0 && state === "drop") go(beforeDrop);
});
window.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  if (state !== "drop") return;
  dropped(e.dataTransfer?.files.length ?? 1);
});
/** Stage px around Home's and Settings' content where a click still counts as on it. */
const NEAR_CONTENT = 56;
/**
 * Whether a click is clearly outside the box around `parts` (with
 * NEAR_CONTENT to spare), and not on anything that takes it.
 */
function farFrom(e: MouseEvent, parts: Iterable<Element>): boolean {
  const target = e.target as HTMLElement;
  if (target.closest(".card, button, input, a, [role=button], .pill")) return false;
  let l = Infinity;
  let tp = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (const p of parts) {
    const x = p.getBoundingClientRect();
    if (!x.width && !x.height) continue;
    l = Math.min(l, x.left);
    tp = Math.min(tp, x.top);
    r = Math.max(r, x.right);
    b = Math.max(b, x.bottom);
  }
  if (l === Infinity) return true;
  const m = NEAR_CONTENT * (stage.getBoundingClientRect().width / 1440);
  return e.clientX < l - m || e.clientX > r + m || e.clientY < tp - m || e.clientY > b + m;
}

function dropped(n: number): void {
  lastDrop = n;
  home.shelf(n);
  droppedText.textContent = `Put ${files(n)} on the shelf`;
  go("dropped");
}
dimHome.addEventListener("click", () => go("rest"));
// Only a click clearly away from the cards closes Home: anywhere in the box
// of the greeting and the columns, and a margin around it, a slip of the
// mouse between or beside the cards and pills keeps it open.
home.el.addEventListener("click", (e) => {
  if (farFrom(e, home.el.querySelectorAll(".greet, .grid"))) go("rest");
});

// ── Keys ─────────────────────────────────────────────────────────────────

// The dev panel: ` or Ctrl+` (round 11: both), wherever the focus is — in
// the bar's box too, where the ` is not typed. Caught before anything else
// (capture), as the bar's box keeps its keys to itself. A bare ` in a chat's
// box types (Markdown's code); Ctrl+` works there too. In the desktop shell
// the window takes the keyboard once the bar is clicked.
window.addEventListener(
  "keydown",
  (e) => {
    const tick = e.key === "`" || e.code === "Backquote";
    if (!tick || e.altKey || e.metaKey || e.shiftKey || e.repeat) return;
    if (!e.ctrlKey && (e.target as Element | null)?.matches?.("textarea")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    dev.classList.toggle("on");
    syncDev();
  },
  true,
);

window.addEventListener("keydown", (e) => {
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "k") {
    // Ctrl K: the caret in the bar, wherever Peika was (not over a request).
    e.preventDefault();
    if (state === "request") return;
    if (hidden) unhide();
    if (shrunk) wake();
    if (quiet && !peek) peek = true;
    if (state !== "rest" && !overlay(state)) go("rest");
    else if (quiet) go(state);
    askInput.focus();
    askInput.select();
    return;
  }
  // The hotkeys of Settings (round 5). A bare key in a text field types.
  const hk = settings.hotkeys.match(e);
  const field = (e.target as Element | null)?.matches?.("input, textarea, select, [contenteditable]") ?? false;
  if (hk && !(field && !e.ctrlKey && !e.altKey && !e.metaKey)) {
    e.preventDefault();
    runHotkey(hk, true);
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === "Escape") {
    // One level back: a send waiting is cancelled, a thought stopped, a panel
    // folded; Settings opened from Home goes back to Home.
    // Esc never answers: the window closes and the request keeps waiting.
    if (state === "request") later2Needs();
    else if (state === "listening" && footSend.classList.contains("on")) cancelSend();
    else if (state === "thinking") stopThinking();
    else if (state === "settings") go(settingsBack);
    else if (state === "session") {
      if (!detail.back()) go(sessionBack);
    } else if (state === "chats") {
      if (!chats.back()) go(chatsBack);
    } else if (state !== "rest") go("rest");
    return;
  }
  const typing = (e.target as Element | null)?.matches?.("input, textarea, select, [contenteditable]") ?? false;
  if (typing) return;
  if ((k === "ArrowLeft" || k === "ArrowRight") && (state === "needs" || state === "request")) {
    e.preventDefault();
    cycle(k === "ArrowRight" ? 1 : -1);
    return;
  }
  if (k === "Enter") {
    const f = document.activeElement;
    if (f && f !== document.body && (f as HTMLElement).closest("button,[role=button],.row")) return;
    // Enter opens the request (Review), and never answers it: Allow takes a
    // click, or Enter once you have tabbed to it (the button's own).
    if (state === "needs") reviewWait();
    else if (state === "listening") sendNow();
    return;
  }
  const lower = k.toLowerCase();
  // R and Q are the prototype's own simulations (not hotkeys: Settings refuses them).
  if (lower === "r" && state !== "request") {
    enqueue();
    go("needs");
  } else if (lower === "n" && dev.classList.contains("on")) fireNote();
  else if (lower === "q") setQuiet(!quiet);
  else if (dev.classList.contains("on") && /^[1-8]$/.test(k)) jump(Number(k));
});

/** What a hotkey does (Settings › Hotkeys). Nothing over a request: it waits for an answer. */
function runHotkey(id: HotkeyId, byKey = false): void {
  if (state === "request") return;
  if (id === "talk") {
    const heardNothing = state === "listening" && footMiss.classList.contains("on");
    if (state !== "listening" || heardNothing) go("listening");
  } else if (id === "home") go(state === "home" ? "rest" : "home");
  else if (id === "settings") {
    if (state === "settings") go(settingsBack);
    else openSettings({ focus: byKey });
  } else if (id === "chats") {
    if (state === "chats") go(chatsBack);
    else openChats();
  } else if (id === "quiet") {
    const on = !home.quietOn();
    home.setQuietOn(on);
    if (!overlay(state)) toast(on ? "Quiet is on. Only a dot shows." : "Quiet is off.");
  } else if (id === "shelf") openHomeAt("Shelf");
  else if (id === "hide") hideForHour();
}

// ── Scale ────────────────────────────────────────────────────────────────

let currentScale = 1;
/** Settings → General → Size, on top of the fit to the window (in the desktop shell: to the screen). */
let sizePct = loadSize();
let side = false;
/** A region of the stage to magnify (dev only), or null for the whole stage. */
let region: readonly [number, number, number, number] | null = null;
/**
 * The scale before Size. In a browser tab the stage is a picture of a screen,
 * fitted to the window. In the desktop shell it is Peika on the owner's own
 * screen, where the full fit made everything too big (×1.55 at 2560 × 1392):
 * it grows half as much as the fit would, and never below 1 unless the fit
 * itself is (then it still fits).
 */
function baseScale(fitted: number): number {
  if (!desk || fitted <= 1) return fitted;
  return 1 + (fitted - 1) / 2;
}
function fit(): void {
  if (region) {
    const [x, y, w, hh] = region;
    const s = Math.min(window.innerWidth / w, window.innerHeight / hh);
    currentScale = s;
    plane.style.transform = `scale(${s}) translate(${-x}px, ${-y}px)`;
    holder.style.width = `${window.innerWidth}px`;
    holder.style.height = `${window.innerHeight}px`;
    holder.style.overflow = "hidden";
    holder.parentElement?.classList.remove("over");
    const k = s * window.devicePixelRatio;
    orb.scale(k);
    home.orb.scale(k);
    reqOrb.scale(k);
    qOrb.scale(k);
    return;
  }
  holder.style.overflow = "";
  const W = side ? 2900 : 1440;
  const s = baseScale(Math.min(window.innerWidth / W, window.innerHeight / 900)) * (sizePct / 100);
  currentScale = s;
  plane.style.transform = `scale(${s})`;
  holder.style.width = `${W * s}px`;
  holder.style.height = `${900 * s}px`;
  // Larger than the window (Size over 100 %): the top stays in view, where the bar is.
  holder.parentElement?.classList.toggle("over", 900 * s > window.innerHeight + 0.5);
  const k = s * window.devicePixelRatio;
  orb.scale(k);
  home.orb.scale(k);
  reqOrb.scale(k);
  qOrb.scale(k);
}
window.addEventListener("resize", fit);
matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener("change", fit);

// ── Dev panel ────────────────────────────────────────────────────────────

const meter = h("div", { class: "meter" });
const idle = h("div", { class: "meter" });
const stateBtns = (
  [
    [1, "1 Resting"],
    [2, "2 Listening"],
    [3, "3 Thinking"],
    [4, "4 Done"],
    [5, "5 Needs you"],
    [6, "6 Request"],
    [7, "7 Quiet"],
    [8, "8 Home"],
  ] as const
).map(([n, label]) => h("button", { onclick: () => jump(n) }, label));
const bootBtns = [
  h("button", { onclick: () => startUp() }, "Replay start-up"),
  h("button", { onclick: () => startUp(true) }, "Start-up, hellos"),
];
const soundBtns = sfx.CUES.map(([label, fn]) => h("button", { onclick: fn }, label));
const playBtns = [
  h("button", { onclick: () => go("listening") }, "Hey Peika (V)"),
  h("button", { onclick: () => (enqueue(), go("needs")) }, "Agent asks (R)"),
  h("button", { onclick: () => setQuiet(!quiet) }, "Video (Q)"),
  h("button", { onclick: () => go(state === "home" ? "rest" : "home") }, "Home"),
  h("button", { onclick: () => (state === "settings" ? go("rest") : openSettings()) }, "Settings"),
  h("button", { onclick: () => openSettings({ section: "hotkeys" }) }, "Hotkeys"),
  // Round 11.
  h("button", { onclick: () => openSession("Summer pages") }, "Session"),
  h("button", { onclick: () => openSession("Timetable") }, "Session, waiting"),
  h("button", { onclick: () => openChats() }, "Chats"),
  h("button", { onclick: () => openChats({ picker: true }) }, "Chats picker"),
];
// The bar's states (round 4), each from a clean resting bar.
const fresh = (): void => {
  if (quiet) setQuiet(false);
  hidden = false;
  shrunk = false;
  peek = false;
  waiting = [];
  askInput.value = "";
  syncStatus();
  go("rest");
};
const typeAsk = (text: string): void => {
  fresh();
  askInput.focus();
  askInput.value = text;
  refreshAsk();
};
/** A drag of `n` files, as the browser sends it (a real DragEvent with files in it). */
const fakeDrag = (type: "dragenter" | "dragleave" | "drop", n = 2): void => {
  const dt = new DataTransfer();
  for (let i = 0; i < n; i++) dt.items.add(new File([""], `file-${i + 1}.txt`, { type: "text/plain" }));
  window.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
};
const barBtns: Array<[string, () => void]> = [
  ["Resting", fresh],
  [
    "Hover",
    () => {
      fresh();
      bar.classList.add("hot", "lit");
      bar.style.setProperty("--mx", "330px");
      bar.style.setProperty("--my", "52px");
      bar.style.setProperty("--la", "0.9");
    },
  ],
  ["Ask “su”", () => typeAsk("su")],
  ["Ask, no match", () => typeAsk("why is the build slow")],
  ["Ask, empty", () => typeAsk("")],
  [
    "Quick menu",
    () => {
      fresh();
      menu.open(moreRest, true);
    },
  ],
  ["Listening (orb)", () => (fresh(), orbBtn.click())],
  ["Heard nothing", () => (fresh(), (script = "silence"), go("listening"))],
  ["Typed timer", () => (fresh(), typedTimer(15))],
  ["Ask Peika", () => (fresh(), askAgent("Peika", "why is the build slow"))],
  ["Ask Claude Code", () => (fresh(), askAgent("Claude Code", "add a test for the timetable page"))],
  ["Needs you ×4", () => (fresh(), enqueue(), go("needs"))],
  ["Needs you, one", () => (fresh(), enqueue([ASKS[0]]), go("needs"))],
  ["Request: command", () => (fresh(), enqueue([ASKS[0]]), go("request"))],
  ["Request: file edit", () => (fresh(), enqueue([ASKS[2]]), go("request"))],
  ["Request: web page", () => (fresh(), enqueue([ASKS[3]]), go("request"))],
  ["Codex asks", () => (fresh(), enqueue([ASKS[1]]), go("request"))],
  ["Queue of 4", () => (fresh(), enqueue(), go("request"))],
  ["Something waits", () => (fresh(), enqueue([ASKS[0]]))],
  ["Drop target", () => (fresh(), fakeDrag("dragenter"))],
  ["Dropped 2", () => (fresh(), fakeDrag("dragenter"), fakeDrag("drop"))],
  ["Hidden 1 h", () => (fresh(), hideForHour())],
  ["Idle now", () => (fresh(), shrinkNow(true))],
];
const reduced = h("input", { type: "checkbox" });
const frosted = h("input", { type: "checkbox" });
const micBox = h("input", { type: "checkbox" });
micBox.addEventListener("change", () => {
  realMic = micBox.checked;
  // Off closes the microphone at once; on takes effect from the next Listening.
  if (!realMic) closeMic();
});
const cmpMode = h("select", {}, h("option", { value: "off" }, "off"), h("option", { value: "over" }, "overlay"), h("option", { value: "side" }, "side by side"), h("option", { value: "diff" }, "difference"));
const cmpOp = h("input", { type: "range", min: "0", max: "100", value: "50" });
const dev = h(
  "div",
  { id: "dev" },
  h("h4", { class: "dev-hd" }, h("span", {}, "Peika glass · prototype"), h("span", { class: "dev-key", title: "` or Ctrl+` opens and closes this panel (click the bar first in the desktop shell)" }, h("kbd", {}, "`"), " or ", h("kbd", {}, "Ctrl"), h("kbd", {}, "`"))),
  h("div", { class: "grp" }, ...stateBtns),
  h("div", { class: "grp" }, ...playBtns),
  h("h4", {}, "Start-up and sounds"),
  h("div", { class: "grp" }, ...bootBtns),
  h("div", { class: "grp" }, ...soundBtns),
  h("h4", {}, "Bar"),
  h("div", { class: "grp" }, ...barBtns.map(([label, fn]) => h("button", { onclick: fn }, label))),
  h("h4", {}, "Notifications"),
  h(
    "div",
    { class: "grp" },
    ...(
      [
        ["Agent finished", () => notify(NOTES.finished(0))],
        ["Agent failed", () => notify(NOTES.failed())],
        ["Timer ended", () => notify(NOTES.timer())],
        ["Mail arrived", () => notify(NOTES.mail(), true)],
        ["Shelf file ready", () => notify(NOTES.shelf())],
        ["Update ready", () => notify(NOTES.peika())],
        ["Burst ×6", () => burst()],
        ["Clear cards", () => notes.clear()],
      ] as Array<[string, () => void]>
    ).map(([label, fn]) => h("button", { onclick: fn }, label)),
  ),
  h("h4", {}, "Home cards"),
  h(
    "div",
    { class: "grp" },
    ...(["running", "questions", "timers", "today"] as const).flatMap((c) => [
      h("button", { onclick: () => home.empty(c, true) }, `Empty ${c}`),
      h("button", { onclick: () => home.empty(c, false) }, `Fill ${c}`),
    ]),
  ),
  h("label", {}, reduced, "Reduced motion"),
  h("label", { title: "The microphone's loudness drives the wave while listening. Local only: nothing is recorded, stored or sent." }, micBox, "Real mic level"),
  h("label", {}, frosted, "Frosted (native acrylic look)"),
  h("label", {}, "Compare ", cmpMode),
  h("label", {}, "Figma ", cmpOp),
  meter,
  idle,
  h("div", { class: "grp", style: "margin:8px 0 0" }, h("button", { onclick: () => idleCheck() }, "Count frames for 2 s")),
);
document.body.append(dev);

function setFrosted(on: boolean): void {
  stage.classList.toggle("frosted", on);
  frosted.checked = on;
  home.sync();
  settings.sync();
  menu.sync();
}
frosted.addEventListener("change", () => setFrosted(frosted.checked));
reduced.addEventListener("change", () => {
  motion.reduced = reduced.checked;
  document.documentElement.classList.toggle("reduced", reduced.checked);
  go(state);
});
// Reduced motion follows this switch only, not the system setting: the
// prototype is there to show the motion (?reduced starts with it on).
if (new URLSearchParams(location.search).has("reduced")) {
  reduced.checked = true;
  motion.reduced = true;
  document.documentElement.classList.add("reduced");
}
function refresh(): void {
  const mode = cmpMode.value;
  const src = `proto/ref/${REF[shown] ?? "1-resting"}.png`;
  const fallback = `proto/ref/${REF[shown] ?? "1-resting"}@1x.png`;
  for (const img of [cmp, cmpSide]) {
    img.onerror = () => {
      if (!img.src.endsWith("@1x.png")) img.src = fallback;
    };
    if (!img.src.endsWith(src) && !img.src.endsWith(fallback)) img.src = src;
  }
  cmp.classList.toggle("on", mode === "over" || mode === "diff");
  cmp.style.opacity = String(Number(cmpOp.value) / 100);
  cmp.style.mixBlendMode = mode === "diff" ? "difference" : "normal";
  if (mode === "diff") cmp.style.opacity = "1";
  cmpSide.classList.toggle("on", mode === "side");
  const wantSide = mode === "side";
  if (wantSide !== side) {
    side = wantSide;
    fit();
  }
}
cmpMode.addEventListener("change", refresh);
cmpOp.addEventListener("input", refresh);

let meterTimer = 0;
function syncDev(): void {
  stateBtns.forEach((b, i) => b.classList.toggle("sel", REF[shown] === Object.values(REF)[i]));
  refresh();
  window.clearInterval(meterTimer);
  if (dev.classList.contains("on")) {
    const show = (): void => {
      const anims = document.getAnimations().filter((a) => a.playState === "running").length;
      meter.textContent = `frames ${stats.frames} · loops ${running()} · css ${anims}`;
    };
    show();
    meterTimer = window.setInterval(show, 500);
  }
}
function idleCheck(): void {
  const f0 = stats.frames;
  idle.textContent = "counting…";
  window.setTimeout(() => {
    const anims = document.getAnimations().filter((a) => a.playState === "running").length;
    idle.textContent = `${stats.frames - f0} frames, ${anims} CSS animations in 2 s`;
  }, 2000);
}

/** Shows a screen of the file as drawn there, still, for comparing. */
function jump(n: number): void {
  if (n === 7) {
    if (!quiet) setQuiet(true, false);
    go("rest", { still: true });
    return;
  }
  if (quiet) {
    quiet = false;
    video.el.classList.remove("on");
    window.clearInterval(videoTick);
  }
  home.reset();
  job = OVEN;
  hidden = false;
  askInput.value = "";
  if (n === 5 || n === 6) {
    waiting = [];
    enqueue(ASKS.slice(0, 2));
  } else if (n === 8) {
    // Home as in the file: the Timetable edit and Codex's question wait.
    waiting = [];
    enqueue(ASKS.filter((a) => a.id === "edit-nav" || a.id === "page-name"));
    afterAsk = "home";
  } else {
    waiting = [];
    syncStatus();
  }
  const s: State = (["rest", "listening", "thinking", "done", "needs", "request", "rest", "home"] as const)[n - 1];
  go(s, { still: true });
}

// A tiny hook for checking from the console or a test: frames and state.
const compare = (mode: string, op = 50): void => {
  cmpMode.value = mode;
  cmpOp.value = String(op);
  refresh();
};
const magnify = (...r: number[]): void => {
  region = r.length === 4 ? [r[0], r[1], r[2], r[3]] : null;
  fit();
};
(window as Window & { peika?: unknown }).peika = {
  stats,
  go,
  jump,
  compare,
  magnify,
  state: () => state,
  running,
  // Round 4: the bar, for checks from the console or a test.
  bar: { typeAsk, fakeDrag, fresh, menu, waiting: () => waiting.map((w) => w.agent), home },
  // Round 10: requests.
  morphSlow: (k = 1) => (morphSlow = k),
  wakeAt: (ms: number) => {
    morphHold = ms;
    wake();
  },
  wake: () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true })),
  idle: () => (fresh(), shrinkNow(true)),
  notes: { fire: (k: NoteKind) => notify(NOTES[k]()), burst: () => burst(), clear: () => notes.clear(), all: () => notes.recent() },
  ask: (i?: number) => (fresh(), enqueue(i === undefined ? ASKS : [ASKS[i]]), go("request")),
  // Round 5: Settings.
  settings: { open: (section?: SectionId) => openSettings({ section }), el: settings.el, hotkeys: settings.hotkeys },
  // Round 11: a session's detail, Chats.
  session: (name = "Summer pages") => openSession(name),
  chats: (o: ChatsOpts = {}) => openChats(o),
  // The start-up: play it, or hold it at a moment (ms) for a still.
  startup: (hellos = false) => startUp(hellos),
  startupAt: (ms: number, hellos = false) => (startUp(hellos), boot?.hold(ms)),
  // The Listening → Thinking → Done flows.
  flow: {
    ask: (agent: string, text: string) => (fresh(), askAgent(agent, text)),
    timer: (n: number) => (fresh(), typedTimer(n)),
    silence: () => (fresh(), (script = "silence"), go("listening")),
    sendNow,
    follow: () => followUp(),
  },
};

// Start: the resting bar, after the font is in.
void document.fonts.ready.then(() => {
  fit();
  reqOrb.place(26, 23, 18, 0);
  qOrb.place(16, 15, 18, 0);
  // ?s=1…8 opens a screen of the file, still (for screenshots); ?dev opens the panel.
  const q = new URLSearchParams(location.search);
  const s0 = Number(q.get("s") ?? 0);
  if (q.has("dev")) dev.classList.add("on");
  if (q.has("frosted")) setFrosted(true);
  if (s0 >= 1 && s0 <= 8) jump(s0);
  else go("rest", { still: true });
  // ?settings or ?settings=hotkeys opens Settings (at a section).
  if (q.has("settings")) openSettings({ section: (q.get("settings") || undefined) as SectionId | undefined });
  // ?session=Timetable opens a session's detail; ?chats (=picker) opens Chats.
  if (q.has("session")) openSession(q.get("session") || "Summer pages");
  if (q.has("chats")) openChats({ picker: q.get("chats") === "picker" });
  syncStatus();
  syncDev();
  // The start-up plays as Peika launches: ?nostartup skips it, a still screen
  // (?s) or Settings (?settings) too unless ?startup asks (?startup=hellos:
  // a few languages first).
  const still = (s0 >= 1 && s0 <= 8) || q.has("settings") || q.has("session") || q.has("chats");
  if (q.has("startup") || (!still && !q.has("nostartup"))) startUp(q.get("startup") === "hellos");
  window.setTimeout(() => (stats.frames = 0), 2600);
});
// ── Notifications (round 10) ──────────────────────────────────────────────

/** Where a note goes: a card, or Home's list (new in Quiet or hidden; seen if its switch is off). */
function notify(n: Note, mailAnyway = false): void {
  // Mail only when it is connected (Settings → Integrations); the dev panel may pretend.
  const off = !notePref(n.kind) || (n.kind === "mail" && !settings.mailOn() && !mailAnyway);
  const later = quiet || home.quietOn() || hidden;
  notes.push(n, off ? "log" : later ? "later" : "show");
  syncSubs();
}
/** The small count of new notes, on Quiet's dot or the small form. */
function syncNoteDot(): void {
  const n = notes.unread();
  const dotUp = qpill.classList.contains("on") || (miniNow && !bar.classList.contains("gone"));
  noteDot.classList.toggle("on", n > 0 && dotUp);
  noteDot.textContent = n > 9 ? "9+" : String(n);
  const w = qpill.classList.contains("on") ? 50 : boxNow[0];
  noteDot.style.left = `${720 + w / 2 - 11}px`;
  noteDot.style.top = "4px";
  qpill.setAttribute("aria-label", `Peika${waiting.length ? `, ${waiting.length} waiting` : ""}${n ? `, ${n} new in Home` : ""}`);
}
const clock = (at: number): string => {
  const m = Math.round((Date.now() - at) / 60000);
  return m < 1 ? "now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};
notes.onChange(() => {
  home.setRecent(
    notes.recent().map(
      (it): RecentRow => ({
        mark: it.agent ? markOf(it.agent, 28) : h("i", { class: "n-well", style: `--nc:${NOTE_TINT[it.kind]}` }, I.icon(it.icon ?? "bell", 16)),
        title: it.short ?? it.title,
        time: clock(it.at),
        unread: !it.read,
        open: () => it.open(),
      }),
    ),
  );
  syncNoteDot();
});
const NOTE_TINT: Record<NoteKind, string> = { finished: "#5eead4", failed: "#fca5a5", timer: "#fdba74", mail: "#7dd3fc", shelf: "#5eead4", peika: "#b9b0ff" };

/** The notes the prototype can send, each with its actions (fake, but they do what they say). */
let noteTurn = 0;
const NOTES: Record<NoteKind, (v?: number) => Note> = {
  finished: (v = 0) =>
    v % 2 === 0
      ? {
          kind: "finished",
          source: "Claude Code",
          agent: "Claude Code",
          from: "Claude Code · summer-site",
          title: "Finished “Summer pages”",
          body: "Built the 6 summer pages; the tests pass. 3 files changed.",
          short: "Claude Code finished Summer pages",
          actions: [
            { label: "Review", primary: true, run: () => openFinished("Summer pages") },
            { label: "Open", run: () => toast("Opening summer-site in Claude Code.") },
          ],
          open: () => openFinished("Summer pages"),
        }
      : {
          kind: "finished",
          source: "Gemini CLI",
          agent: "Gemini CLI",
          from: "Gemini CLI · fares-sheet",
          title: "Finished “Filling column D”",
          body: "Filled 48 fares from the Fares table; 2 were left blank.",
          short: "Gemini CLI filled column D",
          actions: [
            { label: "Review", primary: true, run: () => openFinished("Filling column D") },
            { label: "Open", run: () => toast("Opening fares-sheet in Gemini CLI.") },
          ],
          open: () => openFinished("Filling column D"),
        },
  failed: () => ({
    kind: "failed",
    source: "Codex",
    agent: "Codex",
    from: "Codex · summer-site",
    title: "“Summer page checks” stopped",
    body: "npm run lint failed: 2 errors in timetable.html (a missing alt, an unclosed tag).",
    short: "Codex stopped: lint failed",
    actions: [
      { label: "See what happened", primary: true, run: () => openFailed("Summer page checks") },
      { label: "Try again", run: () => toast("Asked Codex to try again.") },
    ],
    open: () => openFailed("Summer page checks"),
  }),
  timer: () => ({
    kind: "timer",
    source: "Timers",
    icon: "timer",
    from: "Timer · 5 minutes",
    title: "Tea is ready",
    body: `Your tea timer ended at ${at722(0)}.`,
    short: "The tea timer ended",
    actions: [
      { label: "Stop", primary: true, run: () => toast("Tea timer stopped.") },
      { label: "+5 min", run: () => (home.addTimer("Tea", 300), toast("5 more minutes on the tea.")) },
    ],
    open: () => openHomeAt("Tea"),
  }),
  mail: () => ({
    kind: "mail",
    source: "Mail",
    icon: "mail",
    from: "Mail · Marta Ruiz",
    title: "Ferry photos for the summer page",
    body: "Here are the shots from Tuesday, use any you like.",
    short: "Mail from Marta Ruiz",
    actions: [
      { label: "Open", primary: true, run: () => toast("Opening the mail in Outlook.") },
      { label: "Mark read", run: () => {} },
    ],
    open: () => openHomeAt("What happened"),
  }),
  shelf: () => ({
    kind: "shelf",
    source: "Shelf",
    icon: "shelf",
    from: "Shelf",
    title: "harbour-map.pdf is ready",
    body: "Read and kept on the shelf: 4 pages. Ask about it any time.",
    short: "harbour-map.pdf is on the shelf",
    actions: [{ label: "Show", primary: true, run: () => openHomeAt("Shelf") }],
    open: () => openHomeAt("Shelf"),
  }),
  peika: () => ({
    kind: "peika",
    source: "Peika",
    icon: "update",
    from: "Peika",
    title: "Peika 1.4 is ready",
    body: "Restart when it suits you; it takes a second and keeps everything.",
    short: "Peika 1.4 is ready",
    actions: [
      { label: "Restart now", primary: true, run: () => toast("Restarting Peika… (here, nothing restarts)") },
      { label: "Later", run: () => {} },
    ],
    open: () => openSettings({ section: "about" }),
  }),
};
/** A note's session (round 11): its detail, in the state the note told of. */
function openFinished(name: string): void {
  const s = sessionOf(name);
  if (s) finishSession(s);
  openSession(name);
}
function openFailed(name: string): void {
  const s = sessionOf(name);
  if (s) failSession(s);
  openSession(name);
}
const KINDS = Object.keys(NOTES) as NoteKind[];
/** N (with the dev panel open): the next kind of note. */
function fireNote(): void {
  const k = KINDS[noteTurn % KINDS.length];
  notify(NOTES[k](Math.floor(noteTurn / KINDS.length)), true);
  noteTurn++;
}
/** A burst: six notes in a second, two from Claude Code (they group), more than three cards (+N more). */
function burst(): void {
  const plan: Array<[NoteKind, number]> = [["finished", 0], ["failed", 0], ["timer", 0], ["finished", 1], ["mail", 0], ["shelf", 0]];
  // (Mail counts as connected here, so the burst shows every kind but Peika.)
  plan.forEach(([k, v], i) => window.setTimeout(() => notify(k === "finished" && i === 3 ? { ...NOTES.finished(0), title: "Finished “Timetable”", body: "The timetable page is in; it links from the menu.", short: "Claude Code finished Timetable", open: () => openSession("Timetable") } : NOTES[k](v), true), i * 170));
}
// What happened before the prototype opened (Home's "What happened", 10:674: 3).
for (const [n, ago] of [
  [{ ...NOTES.finished(1), title: "Finished “Filling column C”", short: "Gemini CLI filled column C" }, 52],
  [{ ...NOTES.timer(), title: "Pasta water is boiling", short: "The pasta timer ended" }, 34],
  [{ ...NOTES.shelf(), title: "ferry-2026.csv is ready", short: "ferry-2026.csv is on the shelf" }, 12],
] as Array<[Note, number]>)
  notes.push({ ...n, ago }, "log");
