// Home (10:674): the greeting and three columns of glass cards, with fake
// data that answers to clicks: Stop removes a row, a choice is picked, the
// chips and Quiet switch, the timers count down and the music plays while
// Home is open.
//
// Beyond the file (round 2): small actions are icons with tooltips, the
// cards surface one after another from the top left, the music card is a
// player, and the cards' rims catch a light that follows the pointer.

import { h, glass } from "./dom";
import { Orb } from "./orb";
import { icon, wave } from "./icons";
import { iconButton, setTip } from "./tip";
import { motion } from "./loop";

export interface HomeHooks {
  listen(): void;
  review(): void;
  look(frosted: boolean): void;
  isFrosted(): boolean;
}

export interface Home {
  readonly el: HTMLElement;
  readonly orb: Orb;
  open(live: boolean): void;
  close(): void;
  /** Puts every row, choice, timer and song back as in the file. */
  reset(): void;
  /** Shows the current look on the Look button. */
  sync(): void;
}

const NUM = ["Nothing is", "One thing is", "Two things are", "Three things are", "Four things are"];

/** The cards surface this far apart, in the order of x + y. */
const STAGGER = 40;
/** The greeting goes first; the first card follows after this. */
const FIRST = 90;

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

const fmt = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function buildHome(hooks: HomeHooks): Home {
  const greetCount = span("c2", "");
  const greet = div("greet", "", span("c1", "Good evening. "), greetCount);
  const setGreet = (n: number): void => {
    greetCount.textContent = `${NUM[Math.max(0, Math.min(4, n))]} running, and Claude Code needs you.`;
  };

  // ── Running ──
  const runCount = span("sb12 c2", "4");
  const runBody = div("", "display:flex;flex-direction:column;gap:4px");
  const stopAll = iconButton("stopAll", "Stop every running task", () => {
    rows.filter((r) => r.dataset.stop === "1").forEach((r, i) => window.setTimeout(() => removeRow(r), i * 60));
  }, "ib red");
  const running = card("", div("hd", "", span("b13 c1", "Running"), div("", "display:flex;align-items:center;gap:6px", runCount, stopAll)), runBody);
  running.style.gap = "4px";

  const rows: HTMLElement[] = [];
  const count = (): number => rows.filter((r) => !r.classList.contains("gone")).length;
  const removeRow = (r: HTMLElement): void => {
    if (r.classList.contains("gone")) return;
    r.classList.add("gone");
    runCount.textContent = String(count());
    setGreet(count());
    stopAll.disabled = !rows.some((x) => !x.classList.contains("gone") && x.dataset.stop === "1");
  };
  const RUN = [
    { dot: "#a78bfa", name: "Summer pages", what: "Building the pages", stop: true },
    { dot: "#fdba8c", name: "Timetable", what: "Waiting for your word", stop: false },
    { dot: "#5eead4", name: "Filling column D", what: "Reading the Fares table", stop: true },
    { dot: "#a78bfa", name: "Summer page checks", what: "Watching for changes", stop: true },
  ];
  const fillRows = (): void => {
    runBody.replaceChildren();
    rows.length = 0;
    for (const r of RUN) {
      const row = div(
        `row${r.stop ? "" : " warm"}`,
        "",
        h("i", { class: "dot", style: `background:${r.dot}` }),
        div("txt", "", span("sb14 c1", r.name), span("r12 c2", r.what)),
      );
      row.dataset.stop = r.stop ? "1" : "0";
      if (r.stop) {
        row.append(iconButton("stop", `Stop ${r.name}`, () => removeRow(row), "ib sq"));
      } else {
        row.append(needsMark(`Claude Code needs you: ${r.name} is waiting for your word`));
        row.style.cursor = "pointer";
        row.tabIndex = 0;
        row.setAttribute("role", "button");
        row.setAttribute("aria-label", `Review ${r.name}: Claude Code needs you`);
        row.addEventListener("click", () => hooks.review());
        row.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.stopPropagation();
            hooks.review();
          }
        });
      }
      rows.push(row);
      runBody.append(row);
    }
    runCount.textContent = "4";
    stopAll.disabled = false;
    setGreet(4);
  };

  const questions = card(
    "",
    div("hd", "", span("b13 c1", "Questions"), span("sb12 c2", "1")),
    div(
      "",
      "display:flex;flex-direction:column;gap:4px;line-height:normal",
      span("sb12 c2", "Codex asks"),
      span("sb14 c1", "What should the new page be called?"),
      span("r12 c2", "Answer this one in Peika's own window."),
    ),
  );
  questions.style.gap = "10px";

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
        h("i", { style: "width:12px;height:12px;border-radius:50%;background:#fdba8c;flex:none;margin-right:2px" }),
        span("sb13 c2", "Claude Code has a question"),
        needsMark("Claude Code needs you: it asks which pier is the default"),
      ),
      div("b26 c1", "line-height:normal;letter-spacing:-0.015em;white-space:nowrap", "Which pier is the default?"),
      div("", "display:flex;gap:10px", ...choices),
      hint,
    ),
  );

  // ── Say "OK Peika" ──
  const orb = new Orb({ max: 96, margin: 40, homeGlow: 28 });
  orb.el.style.cssText += ";position:absolute;left:0;top:0;pointer-events:none";
  const small = wave(false);
  const say = glass(
    h(
      "button",
      { class: "card glass h reveal", style: "flex-direction:row;align-items:center;gap:16px;padding:17px;height:82px;text-align:left;width:500px", onclick: () => hooks.listen() },
      h("i", { style: "width:48px;height:48px;flex:none" }),
      div("", "position:relative;z-index:1;flex:1;display:flex;flex-direction:column;gap:2px;line-height:normal", span("b16 c1", "Say “OK Peika”"), span("r12 c2", "I'm listening for it. Or press Ctrl K and type.")),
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

  // ── The three chips ──
  const chip = (label: string, on: string, off: string, start: boolean): HTMLButtonElement => {
    const dot = h("i", { class: "d" });
    const val = span("sb13 v", "");
    const b = glass(h("button", { class: "chip glass h reveal" }, dot, span("sb12 c2", label), val));
    const set = (v: boolean): void => {
      b.dataset.on = v ? "1" : "0";
      dot.style.background = v ? "#5eead4" : "#a9aec2";
      val.textContent = v ? on : off;
      val.style.color = v ? "var(--ink)" : "var(--ink2)";
      b.setAttribute("aria-pressed", String(v));
    };
    b.addEventListener("click", () => set(b.dataset.on !== "1"));
    set(start);
    (b as HTMLButtonElement & { reset?: () => void }).reset = () => set(start);
    return b;
  };
  const chips = [chip("I see", "Claude", "nothing", true), chip("I hear", "you", "no one", true), chip("I act", "yes", "not yet", false)];

  // ── Quiet, Look, Settings ──
  const quiet = h("button", { class: "btn sq reveal", style: "height:30px;display:flex;align-items:center;gap:8px;padding:6px 12px 6px 10px;line-height:15px", "aria-pressed": "false" }, h("i", { class: "switch" }, h("i")), span("", "Quiet"));
  quiet.addEventListener("click", () => {
    const on = !quiet.classList.contains("on");
    quiet.classList.toggle("on", on);
    quiet.setAttribute("aria-pressed", String(on));
  });
  const look = btn("Look: Peika glass", () => {
    const f = !hooks.isFrosted();
    hooks.look(f);
  });
  look.classList.add("reveal");
  const settings = iconButton("settings", "Open Peika's settings", () => {}, "ib sq reveal");
  settings.style.cssText = "width:30px;height:30px";

  // ── Right column ──
  const today = card(
    "",
    div("hd", "", span("b13 c1", "Today")),
    div("", "display:flex;align-items:center;gap:8px;height:20px", span("sb14 c1", "One review is waiting"), h("i", { style: "flex:1" }), needsMark("Claude Code needs you: one review is waiting")),
  );
  today.style.gap = "10px";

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
  const timers = card("", div("hd", "", span("b13 c1", "Timers")), timerBody);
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
    tms = [
      { name: "Tea", left: 250 },
      { name: "Pasta", left: 718 },
    ].map(({ name, left }) => {
      const out = span("b15 c1 num", fmt(left));
      const row = div("row", "height:27px;padding:0;gap:8px;border-radius:8px", span("m14 c1", name, "flex:1;line-height:normal"), out);
      const tm: Tm = { name, left, row, out };
      row.append(
        iconButton("stop", `Stop the ${name} timer`, () => {
          row.classList.add("gone");
          tms = tms.filter((x) => x !== tm);
        }, "ib sq"),
      );
      row.style.setProperty("--gone-gap", "-6px");
      timerBody.append(row);
      return tm;
    });
  };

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
  const links = card("", lrow("What happened", "3"), lrow("Shelf", "3"), lrow("Conversations", "Timetable planning"));
  links.style.cssText += ";gap:2px;padding:9px 17px";

  const el = h(
    "div",
    { id: "home" },
    greet,
    div(
      "grid",
      "",
      div("col", "width:290px", running, questions),
      div("col", "width:500px", focus, say, div("", "display:flex;gap:10px", ...chips), div("", "display:flex;align-items:center;gap:8px;height:30px", quiet, look, h("i", { style: "flex:1" }), settings)),
      div("col", "width:290px", today, plan, timers, music, links),
    ),
  );

  // ── The light on the rims ──
  // One listener: for each card, the point of its rim nearest the pointer and
  // how bright it is there. CSS does the rest (proto.css, #home.lit). Nothing
  // runs while the pointer is still, and Home closed takes no pointer events.
  const lit = (): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(".glass.h")];
  el.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || motion.reduced || !el.classList.contains("on")) return;
    el.classList.add("lit");
    for (const c of lit()) {
      const r = c.getBoundingClientRect();
      const k = r.width / (c.offsetWidth || 1);
      const w = r.width / k;
      const hh = r.height / k;
      let x = (e.clientX - r.left) / k;
      let y = (e.clientY - r.top) / k;
      let a: number;
      if (x >= 0 && x <= w && y >= 0 && y <= hh) {
        // Inside: the light sits on the nearest side.
        const m = Math.min(x, w - x, y, hh - y);
        if (m === x) x = 0;
        else if (m === w - x) x = w;
        else if (m === y) y = 0;
        else y = hh;
        a = 1;
      } else {
        const cx = Math.max(0, Math.min(w, x));
        const cy = Math.max(0, Math.min(hh, y));
        a = 0.4 * Math.max(0, 1 - Math.hypot(x - cx, y - cy) / 240);
        x = cx;
        y = cy;
      }
      c.style.setProperty("--mx", `${x.toFixed(1)}px`);
      c.style.setProperty("--my", `${y.toFixed(1)}px`);
      c.style.setProperty("--la", a.toFixed(3));
    }
  });
  el.addEventListener("pointerleave", () => el.classList.remove("lit"));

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

  // The order the cards surface in: top left first, by x + y.
  const stagger = (): void => {
    const items = [...el.querySelectorAll<HTMLElement>(".reveal")].map((n) => ({ n, s: n.offsetLeft + n.offsetTop + offset(n) }));
    items.sort((a, b) => a.s - b.s);
    items.forEach(({ n }, i) => {
      n.style.setProperty("--d", `${FIRST + i * STAGGER}ms`);
      n.style.setProperty("--dc", `${(items.length - 1 - i) * 10}ms`);
    });
  };
  // offsetLeft/Top are relative to the nearest positioned parent: add theirs up to Home.
  const offset = (n: HTMLElement): number => {
    let s = 0;
    for (let p = n.offsetParent as HTMLElement | null; p && p !== el; p = p.offsetParent as HTMLElement | null) s += p.offsetLeft + p.offsetTop;
    return s;
  };

  return {
    el,
    orb,
    open(live: boolean) {
      syncLook();
      stagger();
      el.classList.add("on");
      lastTick = performance.now();
      window.clearInterval(tick);
      if (live) tick = window.setInterval(step, 1000);
      // The card's orb: 48 px in a 96 px box (core = half), centred on its slot.
      orb.place(17 + 24, 17 + 24, 96, 0);
      orb.set("home", 0);
    },
    close() {
      el.classList.remove("on", "lit");
      window.clearInterval(tick);
      // Stopped rows leave for good once Home is folded.
      for (const r of [...el.querySelectorAll<HTMLElement>(".row.gone")]) r.remove();
    },
    reset,
    sync: syncLook,
  };
}
