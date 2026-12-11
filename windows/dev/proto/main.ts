// Peika glass — the interactive prototype. A 1440 × 900 stage over the
// desktop backdrop of the Figma file; the bar moves between the states of
// the page "Peika glass — states" with fake data. Nothing runs at rest: the
// one animation loop (loop.ts) stops when nothing moves.

import "./proto.css";
import { h, t, glass } from "./dom";
import { Orb, type OrbState } from "./orb";
import { want, motion, stats, running } from "./loop";
import { buildWall, buildVideo } from "./wall";
import { buildHome } from "./home";
import * as I from "./icons";
import { tips, iconButton, setTip } from "./tip";

type State = "rest" | "home" | "listening" | "thinking" | "done" | "needs" | "request" | "toast";

/** The bar's box per state: width, height, radius (8:198, 8:307, 9:296, 9:430, 10:489, 10:604, 10:775). */
const BOX: Record<State, readonly [number, number, number]> = {
  rest: [500, 52, 28],
  home: [500, 52, 28],
  listening: [640, 311, 30],
  thinking: [640, 266, 30],
  done: [600, 212, 30],
  needs: [620, 56, 28],
  request: [420, 52, 28],
  toast: [500, 52, 28],
};
/** The orb in the bar: centre x, y and the instance's box (the core is half of it). */
const ORB: Record<State, readonly [number, number, number, OrbState]> = {
  rest: [41, 26, 60, "resting"],
  home: [26, 26, 60, "home"],
  listening: [320, 79, 112, "listening"],
  thinking: [47, 43, 44, "thinking"],
  done: [39, 35, 32, "resting"],
  needs: [41, 28, 60, "needs"],
  request: [39, 26, 56, "needs"],
  toast: [41, 26, 60, "resting"],
};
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
const pane = (s: State, ...kids: Node[]): HTMLElement => h("div", { class: "pane", style: `width:${BOX[s][0]}px;height:${BOX[s][1]}px` }, ...kids);
const button = (cls: string, label: string, x: number, y: number, onclick: () => void, extra = ""): HTMLButtonElement =>
  h("button", { class: cls, style: `position:absolute;left:${x}px;top:${y}px;${extra}`, onclick }, label);
/** An icon button placed in a pane (beyond the file: icons in place of words). */
const iconAt = (name: I.IconName, tip: string, x: number, y: number, onclick: () => void, cls = "ib"): HTMLButtonElement => {
  const b = iconButton(name, tip, onclick, cls);
  b.style.cssText += `;position:absolute;left:${x}px;top:${y}px`;
  return b;
};

// The bar and its panes.
const bar = glass(h("div", { id: "bar", class: "glass" }), ["fill"]);
const barSh = glass(h("div", { id: "barSh" }), ["sh", "gl"]);
const orb = new Orb({ max: 112, margin: 48 });
bar.append(orb.el);

const panes: Record<State, HTMLElement> = {
  rest: pane("rest", t("m14 c2", "Ask Peika anything", 83, 17.5), kbd("Ctrl K", 447, 16.5, 44)),
  home: pane(
    "home",
    t("m14 c2", "Ask Peika anything", 53, 17.5),
    kbd("Ctrl K", 406, 16.5, 44, "background:rgba(255,255,255,0.09)"),
    iconAt("more", "More: open the menu", 463, 12, () => {}, "ib sq"),
  ),
  listening: pane("listening"),
  thinking: pane("thinking"),
  done: pane("done"),
  needs: pane("needs"),
  request: pane("request", t("sb14 c1", "Waiting for your answer", 79, 17.5), t("m12 c2", "1 of 2", 375, 18.5)),
  toast: pane("toast"),
};
for (const p of Object.values(panes)) bar.append(p);

// Listening (8:307).
const said = h("div", { class: "said" });
const bigWave = I.wave(true);
bigWave.el.classList.add("abs");
bigWave.el.style.cssText += ";left:200px;top:227px";
panes.listening.append(
  said,
  bigWave.el,
  h(
    "div",
    { class: "abs", style: "left:205px;top:271px;width:230px;height:19px" },
    t("sb12", "Listening", 0, 2, "color:#5eead4"),
    t("sb12 c2", "·", 64, 2),
    t("r12 c2", "Say “stop” or press", 78, 2),
    kbd("Esc", 196, 0, 34),
  ),
);
const WORDS = "Set a timer for twenty minutes and remind me to check the oven".split(" ");
const PALE = 4;

// Thinking (9:296).
const QUOTE = "“Set a timer for twenty minutes and remind me to check the oven”";
const STEPS = ["Heard you", "A timer of 20 minutes, named “Oven”", "Starting the timer…", "A reminder when it ends"];
type StepState = "hide" | "wait" | "work" | "done";
const steps = STEPS.map((label, i) => {
  const done = I.stepDone();
  const work = I.stepWork();
  const wait = I.stepWait();
  const text = t("m14", label, 26, 0);
  const el = h("div", { class: "step", style: `top:${98 + 29 * i}px` }, h("div", { class: "ico" }, done, work, wait), text);
  const set = (s: StepState): void => {
    el.classList.toggle("hide", s === "hide");
    done.style.opacity = s === "done" ? "1" : "0";
    work.style.opacity = s === "work" ? "1" : "0";
    wait.style.opacity = s === "wait" ? "1" : "0";
    work.classList.toggle("spin", s === "work" && !motion.reduced);
    text.style.color = s === "wait" ? "var(--ink2)" : "var(--ink)";
  };
  return { el, set };
});
panes.thinking.append(
  t("sb12 c2", "You said", 83, 24),
  t("m15 c1", QUOTE, 83, 41, "line-height:21px;width:532px;overflow:hidden;text-overflow:ellipsis"),
  h("i", { class: "abs", style: "left:25px;top:81px;width:590px;height:1px;background:rgba(255,255,255,0.08)" }),
  ...steps.map((s) => s.el),
  t("m12 c2", "Thinking on this computer", 25, 224),
  iconAt("stop", "Stop, and set no timer", 588, 217.5, () => go("rest")),
);

// Done (9:430).
const ring = I.timerRing();
ring.el.classList.add("abs");
ring.el.style.cssText += ";left:17px;top:13px";
const ovenLeft = t("r12 c2 num", "20:00 · ends at 7:42 PM", 75, 37);
const foldText = h("div", { class: "t r12 c2 num", style: "right:23px;top:155px" }, "Folds away in 6 s");
const foldBar = h("i", { style: "width:200px" });
const pauseBtn = iconAt("pause", "Pause the oven timer", 477, 21, () => toggleOven());
const timerCard = h(
  "div",
  { class: "timer stroke" },
  ring.el,
  t("b15 c1", "Oven", 75, 18),
  ovenLeft,
  pauseBtn,
  iconAt("stop", "Stop the oven timer", 512, 21, () => toast("Oven timer stopped.")),
);
panes.done.append(
  t("sb16 c1", "Done. Your oven timer ends at 7:42, and I’ll remind you then.", 67, 24, "line-height:22px"),
  timerCard,
  button("btn", "Undo", 23, 149, () => toast("Undone. No timer is set.")),
  button("btn", "All timers", 86, 149, () => go("home")),
  foldText,
  h("div", { class: "track" }, foldBar),
);

// Needs you (10:489).
const review = h(
  "button",
  { class: "btn amber", style: "position:absolute;left:501px;top:14.5px;width:110px", onclick: () => go("request") },
  "Review",
  h("span", { class: "kbd sm sb10" }, "Enter"),
);
panes.needs.append(t("sb14 c1", "Claude Code wants to run a command", 83, 11.5), t("mono12 c2", "summer-site · npm test", 83, 28.5), review);

// A one-line answer after a choice.
const toastText = t("sb14 c1 toast-line", "", 83, 17.5);
panes.toast.append(toastText);

// The pills under the bar (8:204, 10:499).
const subRest = glass(h(
  "button",
  { class: "glass pill off", style: "left:646.5px;top:80px;width:147px;text-align:left", onclick: () => go("home") },
  h("i", { class: "abs", style: "left:13px;top:13px;width:7px;height:7px;border-radius:50%;background:#5eead4" }),
  t("sb12 c2", "4 running · all fine", 28, 9),
));
const subNeeds = glass(h(
  "button",
  { class: "glass pill off", style: "left:589.5px;top:82px;width:261px;text-align:left", onclick: () => go("home") },
  t("sb12 c2", "1 more waiting", 13, 9),
  h("i", { class: "abs", style: "left:105px;top:15px;width:3px;height:3px;border-radius:50%;background:#a9aec2" }),
  t("m12 c2", "Codex asks a question", 116, 9),
));

// Home (10:674).
const home = buildHome({
  listen: () => go("listening"),
  review: () => go("request"),
  look: (f) => setFrosted(f),
  isFrosted: () => stage.classList.contains("frosted"),
});
stage.append(home.el, subRest, subNeeds, barSh, bar, dimReq);

// The request window (10:609).
const reqOrb = new Orb({ max: 18, margin: 30 });
reqOrb.el.style.cssText += ";position:absolute;left:0;top:0;pointer-events:none";
const chosen = (b: HTMLButtonElement, label: string, line: string): void => {
  if (req.dataset.busy) return;
  req.dataset.busy = "1";
  b.classList.add("chosen");
  const first = b.firstChild;
  if (first) first.textContent = label;
  window.setTimeout(() => toast(line), 380);
};
const deny = h("button", { class: "rbtn deny", style: "left:28px" }, "Deny", h("span", { class: "kbd sm sb10" }, "Esc"));
const always = h("button", { class: "rbtn always", style: "left:192px" }, "Always in this folder");
const allow = h("button", { class: "rbtn allow", style: "left:375px" }, "Allow once", h("span", { class: "kbd sm sb10" }, "Enter"));
deny.addEventListener("click", () => chosen(deny, "Denied", "Denied. Claude Code won’t run npm test."));
always.addEventListener("click", () => chosen(always, "Always, here", "Allowed in summer-site from now on."));
allow.addEventListener("click", () => chosen(allow, "Allowed", "Allowed once. Claude Code is running npm test."));
const req = h(
  "div",
  { id: "req", class: "stroke", role: "dialog", "aria-label": "Run this command?" },
  h(
    "div",
    { class: "head" },
    t("sb13 c1", "Peika", 44, 14),
    h("i", { class: "abs", style: "left:335px;top:15px;width:14px;height:14px" }, I.lock()),
    t("m11 c2", "Only Peika draws this window", 359, 15.5),
    h("button", { class: "iconbtn", style: "left:526px;top:12px", "aria-label": "Close", onclick: () => go("needs") }, I.close()),
  ),
  reqOrb.el,
  h("div", { class: "abs", style: "left:29px;top:70px;width:30px;height:30px;border-radius:9px;background:#d97757" }, t("b14", "C", 9.5, 6.5, "color:#fff")),
  t("sb14 c1", "Claude Code", 69, 69),
  t("r12 c2", "in summer-site · just now", 69, 86),
  t("b24 c1", "Run this command?", 29, 117, "letter-spacing:-0.01em"),
  h(
    "div",
    { class: "abs stroke", style: "left:29px;top:162px;width:502px;height:70px;border-radius:12px;background:#0c0d14;--stroke:rgba(255,255,255,0.07)" },
    t("mono14", "$", 17, 15, "color:#5eead4"),
    t("mono14 c1", "npm test -- --watch=false", 36, 15),
    t("mono12 c2", "in C:\\dev\\summer-site", 17, 39),
  ),
  t("sb12 c2", "Why, in its words", 29, 248),
  t("r14 c1", "“To check the new timetable page before I commit it.”", 29, 267, "line-height:20px"),
  h("div", { class: "foot" }, deny, always, allow),
);
const reqNote = t("m12", "Peika never presses Allow for you. Voice and the bar can only bring this window up.", 481, 617);
reqNote.id = "reqNote";
stage.append(req, reqNote);

// Quiet (10:667).
const qOrb = new Orb({ max: 18, margin: 30 });
qOrb.el.style.cssText += ";position:absolute;left:0;top:0;pointer-events:none";
const qpill = glass(h("div", { id: "qpill", class: "glass", tabindex: "0", role: "button", "aria-label": "Peika, 2 waiting" }, qOrb.el, t("b12", "2", 31, 7.5, "color:rgba(244,245,250,0.75)")), ["fill"]);
stage.append(qpill);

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
const timers: Array<() => void> = [];
const later = (ms: number, fn: () => void): void => {
  const id = window.setTimeout(fn, ms);
  timers.push(() => window.clearTimeout(id));
};
const clearLater = (): void => {
  while (timers.length) timers.pop()!();
};
let stopLoop: (() => void) | null = null;

function go(next: State, opts: { still?: boolean } = {}): void {
  clearLater();
  tip.hide();
  stopLoop?.();
  stopLoop = null;
  const prev = state;
  state = next;
  if (next !== "request") delete req.dataset.busy;
  for (const b of [deny, always, allow]) b.classList.remove("chosen");
  (deny.firstChild as Text).textContent = "Deny";
  (always.firstChild as Text).textContent = "Always in this folder";
  (allow.firstChild as Text).textContent = "Allow once";

  const [w, hgt, r] = BOX[next];
  const folding = hgt < BOX[prev][1] || (prev === "home" && next !== "home");
  for (const el of [bar, barSh]) {
    el.classList.toggle("fold", folding);
    el.className = el.className.replace(/\bs-\w+/g, "").trim();
    el.classList.add(`s-${next}`);
    el.style.width = `${w}px`;
    el.style.height = `${hgt}px`;
    el.style.left = `${720 - w / 2}px`;
    el.style.borderRadius = `${r}px`;
  }
  bar.classList.toggle("noclip", next === "needs" || next === "request");
  for (const [s, p] of Object.entries(panes)) p.classList.toggle("on", s === next);

  const [cx, cy, size, look] = ORB[next];
  orb.frozen = Boolean(opts.still);
  orb.place(cx, cy, size, opts.still ? 0 : folding ? 220 : 300);
  orb.set(look, opts.still ? 0 : 320);
  if (opts.still) orb.still();

  const inQuiet = quiet && !peek && (next === "rest" || next === "toast");
  bar.classList.toggle("gone", inQuiet);
  barSh.classList.toggle("gone", inQuiet);
  barSh.classList.toggle("gone", inQuiet);
  qpill.classList.toggle("on", inQuiet);
  subRest.classList.toggle("off", !(next === "rest" && !quiet));
  subNeeds.classList.toggle("off", next !== "needs");
  dimHome.classList.toggle("on", next === "home");
  dimHome.classList.toggle("fold", next !== "home");
  dimReq.classList.toggle("on", next === "request");
  req.classList.toggle("on", next === "request");
  reqNote.classList.toggle("on", next === "request");
  if (next === "request") reqOrb.set("resting", 0);
  if (next === "home") home.open(!opts.still);
  else if (prev === "home") {
    home.close();
    // The scrim goes last, with the greeting, in the close's final 180 ms.
    dimHome.style.setProperty("--scrim-out", `${Math.max(0, home.closeMs() - 180)}ms`);
  }

  steps.forEach((s) => s.set("hide"));
  shown = quiet && next === "rest" ? "quiet" : next;
  syncDev();

  if (next === "listening") listen(Boolean(opts.still));
  else if (next === "thinking") think(Boolean(opts.still));
  else if (next === "done") done(Boolean(opts.still));
  else if (next === "toast") later(2200, () => go("rest"));
}

// Listening: the words arrive as spoken, the newest still pale; the rings
// and the wave follow a fake voice level.
function listen(still: boolean): void {
  said.replaceChildren();
  const spans = WORDS.map((wd, i) => h("span", { class: "new" }, wd + (i < WORDS.length - 1 ? " " : "")));
  said.append(...spans);
  const firm = (n: number): void => spans.forEach((s, i) => s.classList.toggle("firm", i < n));
  if (still) {
    spans.forEach((s) => s.classList.remove("new"));
    firm(WORDS.length - PALE);
    bigWave.set(1, 1);
    return;
  }
  let shownWords = 0;
  let burst = 0;
  const t0 = performance.now();
  // Word times (ms after the bar opens), like speech: a breath after "minutes".
  const at = [420, 600, 760, 980, 1180, 1470, 1950, 2160, 2330, 2480, 2700, 2860, 3020];
  at.forEach((ms, i) =>
    later(ms, () => {
      spans[i].classList.remove("new");
      shownWords = i + 1;
      firm(Math.max(0, shownWords - PALE));
      burst = 1;
    }),
  );
  const end = at[at.length - 1];
  later(end + 650, () => firm(WORDS.length));
  later(end + 1200, () => go("thinking"));
  let level = 0;
  orb.voice = () => level;
  stopLoop = want((now, dt) => {
    const t = now - t0;
    const speaking = t > 380 && t < end + 260;
    burst = Math.max(0, burst - dt / 260);
    const target = speaking ? 0.35 + 0.3 * Math.abs(Math.sin(t / 110) * Math.sin(t / 287 + 1)) + 0.35 * burst : 0;
    level += (target - level) * Math.min(1, dt / 60);
    const a = 0.3 + 1.1 * level;
    bigWave.set(a, 0.3 + 1.1 * Math.max(0, level - 0.08 * Math.sin(t / 160)));
    return state === "listening";
  });
}

// Thinking: the arc turns and each step shows as it happens.
function think(still: boolean): void {
  if (still) {
    steps[0].set("done");
    steps[1].set("done");
    steps[2].set("work");
    steps[3].set("wait");
    for (const s of panes.thinking.querySelectorAll(".spin")) s.classList.remove("spin");
    return;
  }
  const plan: Array<[number, number, StepState]> = [
    [40, 0, "done"],
    [450, 1, "work"],
    [1000, 1, "done"],
    [1000, 2, "work"],
    [1500, 3, "wait"],
    [2300, 2, "done"],
    [2300, 3, "work"],
    [2900, 3, "done"],
  ];
  for (const [ms, i, s] of plan) later(ms, () => steps[i].set(s));
  later(3450, () => go("done"));
}

// Done: one line, the timer, a way back, and it folds away after 6 s.
let ovenLeftS = 1200;
let ovenPaused = false;
function setOven(): void {
  const m = Math.floor(ovenLeftS / 60);
  const s = Math.floor(ovenLeftS % 60);
  ovenLeft.textContent = `${m}:${String(s).padStart(2, "0")} · ends at 7:42 PM`;
  ring.set(ovenLeftS / 1200);
}
function toggleOven(): void {
  ovenPaused = !ovenPaused;
  pauseBtn.replaceChildren(I.icon(ovenPaused ? "play" : "pause"));
  setTip(pauseBtn, ovenPaused ? "Resume the oven timer" : "Pause the oven timer");
}
function done(still: boolean): void {
  ovenLeftS = 1200;
  ovenPaused = false;
  pauseBtn.replaceChildren(I.icon("pause"));
  setTip(pauseBtn, "Pause the oven timer");
  setOven();
  foldBar.style.transition = "none";
  foldBar.style.width = "200px";
  foldText.textContent = "Folds away in 6 s";
  if (still) return;
  void foldBar.offsetWidth;
  let left = 6;
  let hover = false;
  const begin = (): void => {
    foldBar.style.transition = `width ${left}s linear`;
    foldBar.style.width = "554px";
  };
  const hold = (): void => {
    const now = foldBar.getBoundingClientRect().width / currentScale;
    foldBar.style.transition = "none";
    foldBar.style.width = `${now}px`;
  };
  const tick = (): void => {
    if (!ovenPaused) {
      ovenLeftS = Math.max(0, ovenLeftS - 1);
      setOven();
    }
    if (!hover) {
      left--;
      foldText.textContent = `Folds away in ${left} s`;
      if (left <= 0) {
        go("rest");
        return;
      }
    }
    later(1000, tick);
  };
  later(30, begin);
  later(1000, tick);
  bar.onpointerenter = () => {
    if (state !== "done") return;
    hover = true;
    hold();
    foldText.textContent = "Kept while you look";
  };
  bar.onpointerleave = () => {
    if (state !== "done" || !hover) return;
    hover = false;
    foldText.textContent = `Folds away in ${left} s`;
    begin();
  };
}

function toast(line: string): void {
  toastText.textContent = line;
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
  go(state === "home" || state === "request" || state === "needs" ? state : "rest");
}
qpill.addEventListener("pointerenter", () => {
  peek = true;
  go("rest");
});
qpill.addEventListener("keydown", (e) => {
  if (e.key === "Enter") go("home");
});
bar.addEventListener("pointerleave", () => {
  if (!quiet || !peek || state !== "rest") return;
  later(500, () => {
    peek = false;
    go("rest");
  });
});
bar.addEventListener("pointerenter", () => {
  if (quiet && peek) clearLater();
});

// ── Opening Home ─────────────────────────────────────────────────────────

let intent = 0;
bar.addEventListener("pointerenter", () => {
  if (state !== "rest" || quiet) return;
  window.clearTimeout(intent);
  intent = window.setTimeout(() => {
    if (state === "rest") go("home");
  }, 380);
});
bar.addEventListener("pointerleave", () => window.clearTimeout(intent));
bar.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("button")) return;
  if (state === "rest" || state === "toast") go("home");
});
dimHome.addEventListener("click", () => go("rest"));
home.el.addEventListener("click", (e) => {
  if (e.target === home.el || (e.target as HTMLElement).classList.contains("grid") || (e.target as HTMLElement).classList.contains("col")) go("rest");
});

// ── Keys ─────────────────────────────────────────────────────────────────

window.addEventListener("keydown", (e) => {
  const k = e.key;
  if (k === "`") {
    dev.classList.toggle("on");
    syncDev();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "k") {
    e.preventDefault();
    if (state === "home") go("rest");
    else if (state !== "request") go("home");
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === "Escape") {
    if (state === "request") deny.click();
    else if (state === "home" || state === "listening" || state === "thinking" || state === "done" || state === "toast") go("rest");
    return;
  }
  if (k === "Enter") {
    const f = document.activeElement;
    if (f && f !== document.body && (f as HTMLElement).closest("button,[role=button],.row")) return;
    if (state === "needs") go("request");
    else if (state === "request") allow.click();
    return;
  }
  const lower = k.toLowerCase();
  if (lower === "v" && state !== "request" && state !== "listening") go("listening");
  else if (lower === "r" && state !== "request") go("needs");
  else if (lower === "q") setQuiet(!quiet);
  else if (dev.classList.contains("on") && /^[1-8]$/.test(k)) jump(Number(k));
});

// ── Scale ────────────────────────────────────────────────────────────────

let currentScale = 1;
let side = false;
/** A region of the stage to magnify (dev only), or null for the whole stage. */
let region: readonly [number, number, number, number] | null = null;
function fit(): void {
  if (region) {
    const [x, y, w, hh] = region;
    const s = Math.min(window.innerWidth / w, window.innerHeight / hh);
    currentScale = s;
    plane.style.transform = `scale(${s}) translate(${-x}px, ${-y}px)`;
    holder.style.width = `${window.innerWidth}px`;
    holder.style.height = `${window.innerHeight}px`;
    holder.style.overflow = "hidden";
    const k = s * window.devicePixelRatio;
    orb.scale(k);
    home.orb.scale(k);
    reqOrb.scale(k);
    qOrb.scale(k);
    return;
  }
  holder.style.overflow = "";
  const W = side ? 2900 : 1440;
  const s = Math.min(window.innerWidth / W, window.innerHeight / 900);
  currentScale = s;
  plane.style.transform = `scale(${s})`;
  holder.style.width = `${W * s}px`;
  holder.style.height = `${900 * s}px`;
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
const playBtns = [
  h("button", { onclick: () => go("listening") }, "OK Peika (V)"),
  h("button", { onclick: () => go("needs") }, "Agent asks (R)"),
  h("button", { onclick: () => setQuiet(!quiet) }, "Video (Q)"),
  h("button", { onclick: () => go(state === "home" ? "rest" : "home") }, "Home (Ctrl K)"),
];
const reduced = h("input", { type: "checkbox" });
const frosted = h("input", { type: "checkbox" });
const cmpMode = h("select", {}, h("option", { value: "off" }, "off"), h("option", { value: "over" }, "overlay"), h("option", { value: "side" }, "side by side"), h("option", { value: "diff" }, "difference"));
const cmpOp = h("input", { type: "range", min: "0", max: "100", value: "50" });
const dev = h(
  "div",
  { id: "dev" },
  h("h4", {}, "Peika glass · prototype"),
  h("div", { class: "grp" }, ...stateBtns),
  h("div", { class: "grp" }, ...playBtns),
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
(window as Window & { peika?: unknown }).peika = { stats, go, jump, compare, magnify, state: () => state, running };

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
  syncDev();
  window.setTimeout(() => (stats.frames = 0), 1500);
});
