// Home (10:674): the greeting and three columns of glass cards, with fake
// data that answers to clicks: Stop removes a row, a choice is picked, the
// chips and Quiet switch, the timers count down while Home is open.

import { h, glass } from "./dom";
import { Orb } from "./orb";
import { wave } from "./icons";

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
  /** Puts every row, choice and timer back as in the file. */
  reset(): void;
  /** Shows the current look on the Look button. */
  sync(): void;
}

const NUM = ["Nothing is", "One thing is", "Two things are", "Three things are", "Four things are"];

function card(cls: string, ...kids: Array<Node | null>): HTMLElement {
  return glass(h("div", { class: `card glass h reveal ${cls}` }, ...kids));
}
const div = (cls: string, style = "", ...kids: Array<Node | string | null>): HTMLDivElement => h("div", { class: cls, style }, ...kids);
const span = (cls: string, text: string, style = ""): HTMLSpanElement => h("span", { class: cls, style }, text);
const btn = (label: string, onclick: (e: Event) => void, style = ""): HTMLButtonElement => h("button", { class: "btn sq", style, onclick }, label);

export function buildHome(hooks: HomeHooks): Home {
  const greetCount = span("c2", "");
  const greet = div("greet reveal", "--d:0ms", span("c1", "Good evening. "), greetCount);
  const setGreet = (n: number): void => {
    greetCount.textContent = `${NUM[Math.max(0, Math.min(4, n))]} running, and Claude Code needs you.`;
  };

  // ── Running ──
  const runCount = span("sb12 c2", "4");
  const runBody = div("", "display:flex;flex-direction:column;gap:4px");
  const stopAll = h("button", { class: "link" }, "Stop everything");
  const running = card(
    "",
    div("hd", "", span("b13 c1", "Running"), runCount),
    runBody,
    stopAll,
  );
  running.style.gap = "4px";
  running.style.setProperty("--d", "30ms");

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
        row.append(btn("Stop", () => removeRow(row)));
      } else {
        row.append(span("badge", "Needs you"));
        row.style.cursor = "pointer";
        row.tabIndex = 0;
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
  stopAll.addEventListener("click", () => {
    rows.filter((r) => r.dataset.stop === "1").forEach((r, i) => window.setTimeout(() => removeRow(r), i * 60));
  });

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
  questions.style.setProperty("--d", "60ms");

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
  const focus = glass(h(
    "div",
    { class: "card glass h reveal focus", style: "--d:20ms" },
    div(
      "",
      "display:flex;align-items:center;gap:10px;height:19px",
      h("i", { style: "width:12px;height:12px;border-radius:50%;background:#fdba8c;flex:none" }),
      span("sb13 c2", "Claude Code has a question"),
      span("badge", "Needs you"),
    ),
    div("b26 c1", "line-height:normal;letter-spacing:-0.015em;white-space:nowrap", "Which pier is the default?"),
    div("", "display:flex;gap:10px", ...choices),
    hint,
  ));

  // ── Say "OK Peika" ──
  const orb = new Orb({ max: 96, margin: 40, homeGlow: 28 });
  orb.el.style.cssText += ";position:absolute;left:0;top:0;pointer-events:none";
  const small = wave(false);
  const say = glass(h(
    "button",
    { class: "card glass h reveal", style: "--d:50ms;flex-direction:row;align-items:center;gap:16px;padding:17px;height:82px;text-align:left;width:500px", onclick: () => hooks.listen() },
    h("i", { style: "width:48px;height:48px;flex:none" }),
    div("", "position:relative;z-index:1;flex:1;display:flex;flex-direction:column;gap:2px;line-height:normal", span("b16 c1", "Say “OK Peika”"), span("r12 c2", "I'm listening for it. Or press Ctrl K and type.")),
    small.el,
  ));
  small.el.style.position = "relative";
  small.el.style.zIndex = "1";
  orb.el.style.zIndex = "0";
  say.prepend(orb.el);
  say.addEventListener("pointerenter", () => small.set(1.25, 1.25));
  say.addEventListener("pointerleave", () => small.set(1, 1));
  small.set(1, 1);

  // ── The three chips ──
  const chip = (label: string, on: string, off: string, start: boolean, d: string): HTMLButtonElement => {
    const dot = h("i", { class: "d" });
    const val = span("sb13 v", "");
    const b = glass(h("button", { class: "chip glass h reveal", style: `--d:${d}` }, dot, span("sb12 c2", label), val));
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
  const chips = [chip("I see", "Claude", "nothing", true, "70ms"), chip("I hear", "you", "no one", true, "80ms"), chip("I act", "yes", "not yet", false, "90ms")];

  // ── Quiet, Look, Settings ──
  const quiet = h("button", { class: "btn sq reveal", style: "--d:100ms;height:30px;display:flex;align-items:center;gap:8px;padding:6px 12px 6px 10px;line-height:15px", "aria-pressed": "false" }, h("i", { class: "switch" }, h("i")), span("", "Quiet"));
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
  look.style.setProperty("--d", "110ms");
  const settings = btn("Settings", () => {});
  settings.classList.add("reveal");
  settings.style.setProperty("--d", "120ms");

  // ── Right column ──
  const today = card(
    "",
    div("hd", "", span("b13 c1", "Today")),
    div("", "display:flex;align-items:center;gap:8px;height:19px", span("sb14 c1", "One review is waiting"), h("i", { style: "flex:1" }), span("badge", "Needs you")),
  );
  today.style.gap = "10px";
  today.style.setProperty("--d", "40ms");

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
  plan.style.setProperty("--d", "60ms");

  const timerBody = div("", "display:flex;flex-direction:column;gap:6px");
  const timers = card("", div("hd", "", span("b13 c1", "Timers")), timerBody);
  timers.style.gap = "6px";
  timers.style.setProperty("--d", "80ms");
  interface Tm {
    name: string;
    left: number;
    row: HTMLElement;
    out: HTMLElement;
  }
  let tms: Tm[] = [];
  const fmt = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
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
        btn("Stop", () => {
          row.classList.add("gone");
          tms = tms.filter((x) => x !== tm);
        }),
      );
      row.style.setProperty("--gone-gap", "-6px");
      timerBody.append(row);
      return tm;
    });
  };

  let playing = true;
  const pause = btn("Pause", () => {
    playing = !playing;
    pause.textContent = playing ? "Pause" : "Play";
  });
  const music = card(
    "",
    h("i", { style: "width:44px;height:44px;border-radius:10px;flex:none;background:linear-gradient(90deg, #a78bfa 0%, #fdba8c 100%)" }),
    div("", "flex:1;display:flex;flex-direction:column;gap:1px;line-height:normal", span("sb14 c1", "Low Tide"), span("r12 c2", "The Quay Band")),
    pause,
  );
  music.style.cssText += ";flex-direction:row;align-items:center;gap:12px;height:74px";
  music.style.setProperty("--d", "100ms");

  const lrow = (name: string, val: string): HTMLButtonElement =>
    h("button", { class: "lrow" }, span("sb13 c1", name, "flex:1;text-align:left"), span("m12 c2", val, "white-space:pre"));
  const links = card("", lrow("What happened", "3  ›"), lrow("Shelf", "3  ›"), lrow("Conversations", "Timetable planning  ›"));
  links.style.cssText += ";gap:2px;padding:9px 17px";
  links.style.setProperty("--d", "120ms");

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
    playing = true;
    pause.textContent = "Pause";
    syncLook();
  };
  reset();

  return {
    el,
    orb,
    open(live: boolean) {
      syncLook();
      el.classList.add("on");
      lastTick = performance.now();
      window.clearInterval(tick);
      if (live) tick = window.setInterval(step, 1000);
      // The card's orb: 48 px in a 96 px box (core = half), centred on its slot.
      orb.place(17 + 24, 17 + 24, 96, 0);
      orb.set("home", 0);
    },
    close() {
      el.classList.remove("on");
      window.clearInterval(tick);
      // Stopped rows leave for good once Home is folded.
      for (const r of [...el.querySelectorAll<HTMLElement>(".row.gone")]) r.remove();
    },
    reset,
    sync: syncLook,
  };
}

