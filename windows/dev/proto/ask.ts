// The bar's suggestions (round 4): typing in the bar opens a glass list under
// it, the bar's width, in three groups — Actions, Sessions, Ask — at most
// MAX rows. Rows are matched loosely (each word of the query must start a
// word of the row, or sit inside it), the matched letters are lit, the first
// row is selected. The list is a listbox the input controls (combobox): focus
// stays in the input, ↑/↓ move the selection, Enter runs it, Tab completes.

import { h, glass } from "./dom";
import { icon, type IconName } from "./icons";
import { agentMark } from "./agents";

export type Group = "Actions" | "Sessions" | "Ask";

export interface Row {
  group: Group;
  label: string;
  /** Searched with the label and shown on the right, dimmer. */
  hint?: string;
  icon?: IconName;
  /** A session's agent colour, in place of an icon. */
  dot?: string;
  /** An agent's or provider's name: its logo, in place of an icon (round 12). */
  mark?: string;
  /** What Tab puts in the input. */
  complete: string;
  /** Not matched: shown whenever there is text (the Ask rows). */
  always?: boolean;
  run(): void;
}

interface Hit {
  row: Row;
  score: number;
  /** Matched letter positions in `label + SEP + hint`. */
  hits: number[];
}

export const MAX = 6;
/** Between a label and its hint: a match never runs across it. */
const SEP = "\u0001";
const isStart = (s: string, i: number): boolean => i === 0 || /[\s·:“"(/\u0001-]/.test(s[i - 1]);

/**
 * Matches a query against a text: each word of the query, in order, must
 * either begin a word of the text and go on as a subsequence (“stp sum” →
 * “Stop Summer pages”), or, from 3 letters, sit anywhere as a substring.
 * Returns the matched positions and a score (higher is better), or null.
 */
export function fuzzy(query: string, text: string): { score: number; hits: number[] } | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const s = text.toLowerCase();
  const hits: number[] = [];
  let at = 0;
  let score = 0;
  for (const w of words) {
    let found: number[] | null = null;
    let best = -Infinity;
    for (let p = s.indexOf(w[0], at); p >= 0; p = s.indexOf(w[0], p + 1)) {
      if (!isStart(s, p)) continue;
      // Contiguous from a word start is the best there is.
      if (s.startsWith(w, p)) {
        found = Array.from(w, (_, i) => p + i);
        best = 12 * w.length - 0.05 * p;
        break;
      }
      // Otherwise a subsequence from here, compact if it can be.
      // (Never across the separator between a label and its hint.)
      const stop = s.indexOf(SEP, p) < 0 ? s.length : s.indexOf(SEP, p);
      const pos = [p];
      let q = p + 1;
      for (let i = 1; i < w.length && q >= 0; i++) {
        q = s.indexOf(w[i], q);
        if (q >= stop) q = -1;
        if (q >= 0) pos.push(q++);
      }
      if (pos.length === w.length) {
        const span = pos[pos.length - 1] - p + 1;
        const sc = 6 * w.length - (span - w.length) - 0.05 * p;
        if (sc > best) {
          best = sc;
          found = pos;
        }
      }
    }
    if (!found && w.length >= 3) {
      const p = s.indexOf(w, at);
      if (p >= 0) {
        found = Array.from(w, (_, i) => p + i);
        best = 7 * w.length - 0.05 * p;
      }
    }
    if (!found) return null;
    hits.push(...found);
    score += best;
    at = found[found.length - 1] + 1;
  }
  return { score, hits };
}

/** Text with the matched letters lit, as nodes (never as HTML). */
function lit(text: string, from: number, hits: ReadonlySet<number>): Node[] {
  const out: Node[] = [];
  let run = "";
  let on = false;
  const flush = (): void => {
    if (run) out.push(on ? h("b", {}, run) : document.createTextNode(run));
    run = "";
  };
  for (let i = 0; i < text.length; i++) {
    const m = hits.has(from + i);
    if (m !== on) {
      flush();
      on = m;
    }
    run += text[i];
  }
  flush();
  return out;
}

export interface Suggest {
  el: HTMLElement;
  /** Fills the list for a query (empty hides it); returns the row count. */
  update(query: string, rows: Row[]): number;
  open(on: boolean): void;
  isOpen(): boolean;
  move(by: number): void;
  current(): Row | null;
  run(): void;
}

export function buildSuggest(input: HTMLInputElement, onRun: () => void): Suggest {
  const list = h("div", { class: "sg-list", id: "sg-list", role: "listbox", "aria-label": "Suggestions" });
  const el = glass(h("div", { id: "sugg", class: "glass" }, list));
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-controls", "sg-list");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-autocomplete", "list");

  let shown: Hit[] = [];
  let sel = 0;
  let nodes: HTMLElement[] = [];
  let open = false;

  const paint = (): void => {
    nodes.forEach((n, i) => {
      n.classList.toggle("sel", i === sel);
      n.setAttribute("aria-selected", String(i === sel));
    });
    if (nodes[sel]) input.setAttribute("aria-activedescendant", nodes[sel].id);
    else input.removeAttribute("aria-activedescendant");
  };

  const update = (query: string, rows: Row[]): number => {
    const q = query.trim();
    if (!q) {
      shown = [];
      list.replaceChildren();
      nodes = [];
      return 0;
    }
    const matched: Hit[] = [];
    for (const row of rows) {
      if (row.always) continue;
      const m = fuzzy(q, row.hint ? row.label + SEP + row.hint : row.label);
      // A hint alone does not make a match for an action: its label must.
      if (m && (row.group === "Sessions" || m.hits.some((i) => i < row.label.length))) matched.push({ row, ...m });
    }
    const order: Group[] = ["Actions", "Sessions"];
    matched.sort((a, b) => order.indexOf(a.row.group) - order.indexOf(b.row.group) || b.score - a.score);
    const asks = rows.filter((r) => r.always);
    // With no match, one row: Ask Peika. Otherwise the asks close the list.
    const tail = matched.length ? asks : asks.filter((r) => r.icon === "sparkle");
    const room = Math.max(0, MAX - tail.length);
    // The best rows first, then kept in their groups.
    const kept = [...matched].sort((a, b) => b.score - a.score).slice(0, room);
    shown = [...matched.filter((m) => kept.includes(m)), ...tail.map((row) => ({ row, score: 0, hits: [] }))];

    list.replaceChildren();
    nodes = [];
    let group: Group | null = null;
    shown.forEach((m, i) => {
      if (m.row.group !== group) {
        group = m.row.group;
        list.append(h("div", { class: "sg-group m11", role: "presentation" }, group));
      }
      const set = new Set(m.hits);
      const lead = m.row.mark ? agentMark(m.row.mark, 16) : m.row.dot ? h("i", { class: "sg-dot", style: `background:${m.row.dot}` }) : icon(m.row.icon ?? "chevron");
      const node = h(
        "div",
        { class: "sg-row", id: `sg-${i}`, role: "option", "aria-selected": "false" },
        h("span", { class: "sg-ic" }, lead),
        h("span", { class: "sg-label m14" }, ...lit(m.row.label, 0, set)),
        m.row.hint ? h("span", { class: "sg-hint r12" }, ...lit(m.row.hint, m.row.label.length + SEP.length, set)) : null,
        h("span", { class: "kbd sm sb10 sg-enter" }, "↵"),
      );
      // The input keeps the focus; a click runs the row.
      node.addEventListener("pointerdown", (e) => e.preventDefault());
      node.addEventListener("pointermove", () => {
        if (sel !== i) {
          sel = i;
          paint();
        }
      });
      node.addEventListener("click", () => {
        sel = i;
        run();
      });
      nodes.push(node);
      list.append(node);
    });
    sel = 0;
    paint();
    return shown.length;
  };

  const setOpen = (on: boolean): void => {
    open = on;
    el.classList.toggle("on", on);
    input.setAttribute("aria-expanded", String(on));
  };

  const run = (): void => {
    const row = shown[sel]?.row;
    if (!row) return;
    onRun();
    row.run();
  };

  return {
    el,
    update,
    open: setOpen,
    isOpen: () => open,
    move(by) {
      if (!nodes.length) return;
      sel = (sel + by + nodes.length) % nodes.length;
      paint();
    },
    current: () => shown[sel]?.row ?? null,
    run,
  };
}
