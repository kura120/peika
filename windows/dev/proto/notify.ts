// Notification cards (round 10): what Peika tells you that is not a request —
// an agent finished or failed, a timer ended, mail came, a file on the shelf
// is ready, Peika itself has news. Glass cards drop in under the bar, the
// newest on top; at most MAX show, the rest fold into "+N more". Cards from
// one source group into one card ("3 from Claude Code"). Each leaves on its
// own after a few seconds — paused while the pointer is over the stack — or
// with ×, or a flick sideways; a click opens its place in Home.
//
// Requests are never cards: they come to the bar (Needs you) and the cards
// step aside while one is up (hold). In Quiet, or hidden, nothing drops in: the
// note goes straight to Home's "What happened" list, and Quiet's dot shows how
// many are new. Settings → Notifications switches each source off (then it
// is only listed in Home, quietly).
//
// No frame while nothing moves: the countdown is a CSS transition on a line
// and a timer; the drops, flicks and slides are CSS transitions and short
// Web Animations that end.

import { h, glass } from "./dom";
import { icon, type IconName } from "./icons";
import { iconButton, setTip } from "./tip";
import { agentMark } from "./agents";
import { motion } from "./loop";

export type NoteKind = "finished" | "failed" | "timer" | "mail" | "shelf" | "peika";

/** Settings → Notifications, one switch a source; kept in localStorage. */
export const NOTE_KINDS: ReadonlyArray<readonly [NoteKind, string, string]> = [
  ["finished", "An agent finished", "What it did, with Review and Open"],
  ["failed", "An agent stopped on an error", "What went wrong, with a way to look"],
  ["timer", "A timer ended", "With Stop and 5 more minutes"],
  ["mail", "New mail", "From people you know, when mail is connected"],
  ["shelf", "The shelf", "When a file you dropped is ready"],
  ["peika", "Peika itself", "An update is ready, and other news from Peika"],
];
const KEY = "peika-proto.notify";
const prefs: Record<NoteKind, boolean> = (() => {
  const d = { finished: true, failed: true, timer: true, mail: true, shelf: true, peika: true };
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Record<NoteKind, boolean>>;
    for (const k of Object.keys(d) as NoteKind[]) if (typeof p[k] === "boolean") d[k] = p[k] as boolean;
  } catch {
    /* the defaults */
  }
  return d;
})();
export const notePref = (k: NoteKind): boolean => prefs[k];
export function setNotePref(k: NoteKind, v: boolean): void {
  prefs[k] = v;
  localStorage.setItem(KEY, JSON.stringify(prefs));
}

export interface NoteAction {
  label: string;
  run(): void;
  primary?: boolean;
  /** Dismisses the card after it runs (default: yes). */
  keep?: boolean;
}

export interface Note {
  kind: NoteKind;
  /** Cards group by source: an agent's name, "Timers", "Mail", "Shelf", "Peika". */
  source: string;
  /** The line over the title (who, and where). */
  from: string;
  title: string;
  body?: string;
  /** An agent's mark, or an icon in a tinted well. */
  agent?: string;
  icon?: IconName;
  actions?: NoteAction[];
  /** A click on the card: its place in Home. */
  open(): void;
  /** For Home's list: what it is, in a few words. */
  short?: string;
  /** It came this many minutes ago (the history Home starts with). */
  ago?: number;
}

export interface Item extends Note {
  id: number;
  at: number;
  read: boolean;
}

/** How long a card stays, by kind (ms): what needs a look stays longer. */
const LIFE: Record<NoteKind, number> = { finished: 7000, failed: 11000, timer: 14000, mail: 6000, shelf: 5000, peika: 9000 };
/** Cards shown at once; the rest fold into "+N more". */
const MAX = 3;
/** A flick: this far (px), or this fast (px/ms), sideways. */
const FLICK_PX = 90;
const FLICK_V = 0.55;

interface Group {
  source: string;
  items: Item[];
  el: HTMLElement;
  life: HTMLElement;
  left: number;
  total: number;
  since: number;
  timer: number;
  /** Fills the card with its newest item. */
  draw(): void;
}

export interface Notes {
  readonly el: HTMLElement;
  /**
   * A note: shown as a card (`show`); kept for Home as new (`later`: Quiet,
   * hidden); or only listed there, already seen (`log`: its switch is off).
   */
  push(n: Note, how: "show" | "later" | "log"): void;
  /** Cards step aside (a request, Home, Settings…), their time paused; and back. */
  hold(on: boolean): void;
  /** Where the stack starts, under the bar (stage px). */
  setTop(y: number): void;
  /** Whether any card shows now. */
  showing(): boolean;
  /** Everything, newest first, for Home's list. */
  recent(): Item[];
  unread(): number;
  markRead(): void;
  /** Every card away (dev). */
  clear(): void;
  onChange(fn: () => void): void;
}

export function buildNotes(o: { scale: () => number; sound(kind: NoteKind): void; openMore(): void }): Notes {
  const stack = h("div", { class: "n-stack" });
  const moreText = h("span", { class: "sb12 c2" }, "");
  const more = glass(h("button", { class: "n-more glass", type: "button", onclick: () => o.openMore() }, moreText), ["fill"]);
  setTip(more, "See them all in Home");
  const el = h("div", { id: "notes", class: "held" }, stack, more);
  const items: Item[] = [];
  const groups: Group[] = [];
  const watchers: Array<() => void> = [];
  const changed = (): void => watchers.forEach((f) => f());
  let held = true;
  let hovered = false;
  let seq = 0;
  let lastSound = 0;

  const paused = (): boolean => held || hovered;

  // ── Time ──
  const begin = (g: Group): void => {
    if (paused() || g.left <= 0) return;
    g.since = performance.now();
    g.life.style.transition = `transform ${g.left}ms linear`;
    g.life.style.transform = "scaleX(0)";
    window.clearTimeout(g.timer);
    g.timer = window.setTimeout(() => dismiss(g, 0), g.left);
  };
  const pause = (g: Group): void => {
    window.clearTimeout(g.timer);
    if (g.since) g.left = Math.max(0, g.left - (performance.now() - g.since));
    g.since = 0;
    g.life.style.transition = "none";
    g.life.style.transform = `scaleX(${(g.left / g.total).toFixed(4)})`;
  };
  const restart = (g: Group, ms: number): void => {
    window.clearTimeout(g.timer);
    g.left = g.total = ms;
    g.since = 0;
    g.life.style.transition = "none";
    g.life.style.transform = "scaleX(1)";
    void g.life.offsetWidth;
    begin(g);
  };
  el.addEventListener("pointerenter", () => {
    hovered = true;
    groups.forEach(pause);
  });
  el.addEventListener("pointerleave", () => {
    hovered = false;
    groups.forEach(begin);
  });

  // ── Slides: the others glide to their new places (FLIP) ──
  const flip = (change: () => void): void => {
    const before = new Map(groups.map((g) => [g.el, g.el.getBoundingClientRect().top]));
    const moreTop = more.getBoundingClientRect().top;
    change();
    if (motion.reduced) return;
    const k = o.scale() || 1;
    for (const g of groups) {
      const was = before.get(g.el);
      if (was === undefined || g.el.classList.contains("n-out")) continue;
      const dy = (was - g.el.getBoundingClientRect().top) / k;
      if (Math.abs(dy) > 0.5) g.el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    }
    const dm = (moreTop - more.getBoundingClientRect().top) / k;
    if (more.classList.contains("on") && Math.abs(dm) > 0.5) more.animate([{ transform: `translateY(${dm}px)` }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  };

  /** Which cards show (the newest MAX), and how many are folded. */
  const layout = (): void => {
    groups.forEach((g, i) => g.el.classList.toggle("folded", i >= MAX));
    const hidden = groups.slice(MAX).reduce((n, g) => n + g.items.length, 0);
    moreText.textContent = `+${hidden} more`;
    more.classList.toggle("on", hidden > 0);
    el.classList.toggle("empty", groups.length === 0);
  };

  const seen = (g: Group): void => {
    for (const it of g.items) it.read = true;
    changed();
  };

  /** A card leaves: by itself (dir 0: it rises and fades), or flicked (dir ±1). */
  function dismiss(g: Group, dir: number, from = 0): void {
    const i = groups.indexOf(g);
    if (i < 0) return;
    window.clearTimeout(g.timer);
    seen(g);
    const out = (): void =>
      flip(() => {
        groups.splice(groups.indexOf(g), 1);
        g.el.remove();
        layout();
      });
    if (motion.reduced) {
      out();
      return;
    }
    g.el.classList.add("n-out");
    const a = dir
      ? g.el.animate([{ transform: `translateX(${from}px)`, opacity: Math.max(0, 1 - Math.abs(from) / 320) }, { transform: `translateX(${dir * 460}px) rotate(${dir * 4}deg)`, opacity: 0 }], { duration: 220, easing: "cubic-bezier(0.3, 0.7, 0.4, 1)", fill: "forwards" })
      : g.el.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(-8px) scale(0.97)", opacity: 0 }], { duration: 200, easing: "cubic-bezier(0.55, 0, 0.75, 0.2)", fill: "forwards" });
    a.onfinish = out;
  }

  function card(first: Item): Group {
    const mark = h("span", { class: "n-mark" });
    const from = h("span", { class: "sb12 c2 n-from" }, "");
    const count = h("span", { class: "n-count sb10" }, "");
    const time = h("span", { class: "m11 c2 n-time" }, "now");
    const title = h("div", { class: "sb14 c1 n-title" }, "");
    const body = h("div", { class: "r12 c2 n-body" }, "");
    const acts = h("div", { class: "n-acts" });
    const life = h("i", { class: "n-life" });
    const close = iconButton("x", "Dismiss", () => dismiss(g, 0), "ib ghost n-x");
    const el = glass(
      h(
        "div",
        { class: `ncard glass h k-${first.kind}`, role: "status", tabindex: "0" },
        mark,
        h("div", { class: "n-txt" }, h("div", { class: "n-hd" }, from, count, h("i", { style: "flex:1" }), time), title, body, acts),
        close,
        h("span", { class: "n-track" }, life),
      ),
    );
    const g: Group = {
      source: first.source,
      items: [first],
      el,
      life,
      left: 0,
      total: 0,
      since: 0,
      timer: 0,
      draw() {
        const it = g.items[g.items.length - 1];
        el.className = el.className.replace(/\bk-\w+/, `k-${it.kind}`);
        mark.replaceChildren(it.agent ? agentMark(it.agent, 28) : h("i", { class: "n-well" }, icon(it.icon ?? "bell", 16)));
        from.textContent = it.from;
        const n = g.items.length;
        count.textContent = n > 1 ? `${n}` : "";
        setTip(count, `${n} from ${g.source}`);
        title.textContent = it.title;
        // The count on the header says how many came from here; the body is the newest's.
        body.textContent = it.body ?? "";
        body.hidden = !body.textContent;
        acts.replaceChildren(
          ...(it.actions ?? []).map((a) =>
            h(
              "button",
              {
                class: `btn n-btn${a.primary ? " pri" : ""}`,
                type: "button",
                onclick: (e: Event) => {
                  e.stopPropagation();
                  a.run();
                  if (!a.keep) dismiss(g, 0);
                },
              },
              a.label,
            ),
          ),
        );
        acts.hidden = !acts.childElementCount;
        el.setAttribute("aria-label", `${it.from}: ${it.title}`);
      },
    };
    // A click opens its place; a drag sideways flicks it away.
    let x0 = 0;
    let t0 = 0;
    let dx = 0;
    let drag = false;
    el.addEventListener("pointerdown", (e) => {
      if ((e.target as Element).closest("button") || e.button !== 0) return;
      x0 = e.clientX;
      t0 = performance.now();
      dx = 0;
      drag = true;
      el.setPointerCapture(e.pointerId);
      el.classList.add("drag");
    });
    el.addEventListener("pointermove", (e) => {
      if (!drag) return;
      dx = (e.clientX - x0) / (o.scale() || 1);
      el.style.transform = `translateX(${dx}px) rotate(${(dx / 120).toFixed(2)}deg)`;
      el.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 320));
    });
    const up = (): void => {
      if (!drag) return;
      drag = false;
      el.classList.remove("drag");
      const v = Math.abs(dx) / Math.max(1, performance.now() - t0);
      if (Math.abs(dx) > FLICK_PX || (Math.abs(dx) > 24 && v > FLICK_V)) {
        el.style.transform = "";
        el.style.opacity = "";
        dismiss(g, Math.sign(dx), dx);
      } else {
        el.style.transform = "";
        el.style.opacity = "";
        if (Math.abs(dx) < 4) {
          g.items[g.items.length - 1].open();
          dismiss(g, 0);
        }
      }
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("keydown", (e) => {
      if (e.target !== el) return;
      if (e.key === "Enter") {
        e.stopPropagation();
        g.items[g.items.length - 1].open();
        dismiss(g, 0);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.stopPropagation();
        dismiss(g, 0);
      }
    });
    g.draw();
    return g;
  }

  function push(n: Note, how: "show" | "later" | "log"): void {
    const it: Item = { ...n, id: ++seq, at: Date.now() - (n.ago ?? 0) * 60000, read: how === "log" };
    items.unshift(it);
    if (items.length > 30) items.length = 30;
    if (how !== "show") {
      changed();
      return;
    }
    const g0 = groups.find((g) => g.source === n.source && !g.el.classList.contains("n-out"));
    flip(() => {
      if (g0) {
        // Same source: one card, the newest on it, to the top.
        g0.items.push(it);
        g0.draw();
        groups.splice(groups.indexOf(g0), 1);
        groups.unshift(g0);
        stack.prepend(g0.el);
        if (!motion.reduced) g0.el.animate([{ transform: "scale(1.02)" }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(0.3, 1.32, 0.5, 1)" });
      } else {
        const g = card(it);
        groups.unshift(g);
        stack.prepend(g.el);
        g.el.classList.add("n-in");
      }
      layout();
    });
    const g = groups[0];
    restart(g, LIFE[n.kind]);
    // One sound for a burst: a second card within 600 ms comes in quietly.
    const now = performance.now();
    if (!held && now - lastSound > 600) o.sound(n.kind);
    lastSound = now;
    changed();
  }

  return {
    el,
    push,
    hold(on) {
      if (held === on) return;
      held = on;
      el.classList.toggle("held", on);
      if (on) groups.forEach(pause);
      else groups.forEach(begin);
    },
    setTop(y) {
      el.style.top = `${y}px`;
    },
    showing: () => !held && groups.length > 0,
    recent: () => items,
    unread: () => items.filter((i) => !i.read).length,
    markRead() {
      for (const i of items) i.read = true;
      changed();
    },
    clear() {
      for (const g of [...groups]) {
        window.clearTimeout(g.timer);
        g.el.remove();
      }
      groups.length = 0;
      layout();
      changed();
    },
    onChange: (fn) => void watchers.push(fn),
  };
}
