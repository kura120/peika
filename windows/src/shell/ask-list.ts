// The resting bar's suggestions: typing in the bar opens a glass list under
// it, the bar's width, in three groups (Actions, Sessions, Ask), at most MAX
// rows. Rows are matched loosely (each word of the query must start a word of
// the row and go on as a subsequence, or from three letters sit inside it),
// the matched letters are lit, the first row is selected. The list is a
// listbox the input controls: the focus stays in the input, up and down move
// the selection, Enter runs it, Tab completes. A row runs only on Enter or a
// click: nothing is sent by itself.

import type { Snapshot, ThemeHost } from "../contract/index";
import { h } from "./bar-dom";
import type { Disposer } from "./dispose";
import { fill } from "./locale";
import { restIcon, type RestIcon } from "./rest-icons";
import { SECTIONS, type SectionId } from "./settings-model";
import type { Words } from "./words";

export type Group = "actions" | "sessions" | "ask";

export interface Row {
  readonly group: Group;
  readonly label: string;
  /** Searched with the label and shown on the right, dimmer. */
  readonly hint?: string;
  readonly icon?: RestIcon;
  /** A session's agent colour, in place of an icon. */
  readonly dot?: string;
  /** What Tab puts in the input. */
  readonly complete: string;
  /** Not matched: shown whenever there is text (the Ask rows). `peika` is the one kept when nothing matches. */
  readonly always?: "peika" | "agent";
  run(): void;
}

export interface Hit {
  readonly row: Row;
  readonly score: number;
  /** Matched letter positions in `label + SEP + hint`. */
  readonly hits: readonly number[];
}

export const MAX = 6;
/** Between a label and its hint: a match never runs across it. */
const SEP = "\u0001";
const isStart = (s: string, i: number): boolean => i === 0 || /[\s·:“"(/\u0001-]/.test(s[i - 1] ?? "");

/**
 * Matches a query against a text: each word of the query, in order, must
 * either begin a word of the text and go on as a subsequence ("stp sum" →
 * "Stop Summer pages"), or, from 3 letters, sit anywhere as a substring.
 * Returns the matched positions and a score (higher is better), or null.
 */
export function fuzzy(query: string, text: string): { score: number; hits: number[] } | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const s = text.toLowerCase();
  const hits: number[] = [];
  let at = 0;
  let score = 0;
  for (const w of words) {
    let found: number[] | null = null;
    let best = Number.NEGATIVE_INFINITY;
    const first = w[0] ?? "";
    for (let p = s.indexOf(first, at); p >= 0; p = s.indexOf(first, p + 1)) {
      if (!isStart(s, p)) continue;
      // Contiguous from a word start is the best there is.
      if (s.startsWith(w, p)) {
        found = Array.from(w, (_, i) => p + i);
        best = 12 * w.length - 0.05 * p;
        break;
      }
      // Otherwise a subsequence from here, never across the separator.
      const sep = s.indexOf(SEP, p);
      const stop = sep < 0 ? s.length : sep;
      const pos = [p];
      let q = p + 1;
      for (let i = 1; i < w.length && q >= 0; i++) {
        q = s.indexOf(w[i] ?? "", q);
        if (q >= stop) q = -1;
        if (q >= 0) pos.push(q++);
      }
      if (pos.length === w.length) {
        const span = (pos[pos.length - 1] ?? p) - p + 1;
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
    at = (found[found.length - 1] ?? at) + 1;
  }
  return { score, hits };
}

/** The rows shown for a query, in order: the best matches kept in their groups, then the asks. Empty for no text. */
export function pick(query: string, rows: readonly Row[]): Hit[] {
  const q = query.trim();
  if (q === "") return [];
  const matched: Hit[] = [];
  for (const row of rows) {
    if (row.always) continue;
    const m = fuzzy(q, row.hint ? row.label + SEP + row.hint : row.label);
    // A hint alone does not make a match for an action: its label must.
    if (m && (row.group === "sessions" || m.hits.some((i) => i < row.label.length))) matched.push({ row, ...m });
  }
  const order: Group[] = ["actions", "sessions"];
  matched.sort((a, b) => order.indexOf(a.row.group) - order.indexOf(b.row.group) || b.score - a.score);
  const asks = rows.filter((r) => r.always);
  // With no match, one row: Ask Peika. Otherwise the asks close the list.
  const tail = matched.length > 0 ? asks : asks.filter((r) => r.always === "peika");
  const room = Math.max(0, MAX - tail.length);
  const kept = new Set([...matched].sort((a, b) => b.score - a.score).slice(0, room));
  return [...matched.filter((m) => kept.has(m)), ...tail.map((row) => ({ row, score: 0, hits: [] }))];
}

/** What the rows can do. Each one asks Peika, or opens something of the theme's own; none answers an agent. */
export interface RowActions {
  readonly ask: ThemeHost["ask"];
  openHome(): void;
  /** Settings, at a section when one is given. */
  openSettings(section?: SectionId): void;
  /** The names of its sections; without them only Settings is a row. */
  readonly sections?: Readonly<Record<SectionId, string>> | undefined;
  /** A session's row opens its detail here when this is given; without it, the session opens where it runs. */
  openDetail?: ((id: string) => void) | undefined;
  /** After a row ran: the input empties and lets go. */
  done(): void;
}

/** The rows for a query, from the snapshot: actions, sessions, then the asks. */
export function rowsFor(snap: Snapshot, query: string, words: Words["bar"]["rest"], act: RowActions): Row[] {
  const out: Row[] = [];
  const w = words.rows;
  const run = (request: Parameters<ThemeHost["ask"]>[0]) => (): void => {
    void act.ask(request).catch(() => undefined);
  };
  if (snap.timers.feed.state === "live" && snap.timers.start.ok) {
    const m = /\b(\d{1,4})\b/.exec(query);
    const n = m ? Math.max(1, Math.min(1440, Number(m[1]))) : 20;
    const label = n === 1 ? w.timerOne : fill(w.timer, { n });
    out.push({ group: "actions", label, icon: "timer", complete: label, run: run({ type: "start-timer", minutes: n }) });
  }
  if (snap.jobs.feed.state === "live") {
    for (const job of snap.jobs.jobs) {
      if (!job.stop.ok || job.kind === "voice") continue;
      const label = fill(w.stop, { name: job.title.text });
      out.push({ group: "actions", label, icon: "stop", complete: label, run: run({ type: "stop-job", id: job.id }) });
    }
  }
  const music = snap.music;
  if (music.feed.state === "live" && music.track !== null && music.playPause.ok) {
    const label = fill(music.playing ? w.pause : w.play, { title: music.track.title.text });
    out.push({ group: "actions", label, icon: music.playing ? "pause" : "play", complete: label, run: run({ type: "music-control", action: "play-pause" }) });
  }
  out.push({ group: "actions", label: w.home, icon: "home", complete: w.home, run: () => act.openHome() });
  out.push({ group: "actions", label: w.settings, icon: "settings", complete: w.settings, run: () => act.openSettings() });
  for (const id of act.sections ? SECTIONS : []) {
    const label = fill(w.section, { name: act.sections?.[id] ?? id });
    out.push({ group: "actions", label, icon: "settings", complete: label, run: () => act.openSettings(id) });
  }
  for (const s of snap.sessions) {
    out.push({ group: "sessions", label: s.title, hint: `${s.agent.name} · ${s.detail ?? s.state}`, dot: s.agent.color, complete: s.title, run: act.openDetail ? () => act.openDetail?.(s.id) : run({ type: "open-session", id: s.id }) });
  }
  // After an answer the next question goes on in the same conversation: this starts another.
  if (snap.line.feed.state === "live" && snap.answer !== null) out.push({ group: "actions", label: w.newChat, icon: "chat", complete: w.newChat, run: run({ type: "new-chat" }) });
  const text = query.trim();
  // The agent at work most recently: words to it go to its session, as a reply would.
  // Not one Peika cannot write to: with no detail of it at all, it cannot.
  const takes = (id: string): boolean => snap.details.feed.state === "live" && snap.details.items.find((one) => one.sessionId === id)?.send.ok !== false;
  const working = [...snap.sessions.filter((s) => s.state === "working"), ...snap.sessions.filter((s) => s.state === "needs-you")].find((s) => takes(s.id));
  if (working) {
    out.push({ group: "ask", label: fill(w.askAgent, { agent: working.agent.name, text }), icon: "chat", dot: working.agent.color, always: "agent", complete: text, run: run({ type: "send-words", text, to: { kind: "session", id: working.id } }) });
  }
  out.push({ group: "ask", label: fill(w.askPeika, { text }), icon: "sparkle", always: "peika", complete: text, run: run({ type: "send-words", text, to: { kind: "peika" } }) });
  return out;
}

/** Text with the matched letters lit, as nodes (never as markup). */
function lit(text: string, from: number, hits: ReadonlySet<number>): Node[] {
  const out: Node[] = [];
  let run = "";
  let on = false;
  const flush = (): void => {
    if (run) out.push(on ? h("b", "", run) : document.createTextNode(run));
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
  readonly node: HTMLElement;
  /** Fills the list for a query (empty empties it); returns the row count. */
  update(query: string, rows: readonly Row[]): number;
  open(on: boolean): void;
  isOpen(): boolean;
  move(by: number): void;
  current(): Row | null;
  /** Runs the selected row: `before` first (the input lets go), then the row. */
  run(): void;
  /** The selected index, for tests. */
  selected(): number;
}

/** `peika`: what leads the Ask Peika row (the bar puts a small live orb there); a sparkle without it. */
export function buildSuggest(own: Disposer, input: HTMLInputElement, words: Words["bar"]["rest"], id: string, before: () => void, peika?: () => Node): Suggest {
  const list = h("div", "pk-sugg-list");
  list.id = id;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", words.suggestions);
  const node = h("div", "pk-rest-glass pk-sugg", h("span", "pk-glass-fill"), list);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-controls", id);
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-autocomplete", "list");

  let shown: Hit[] = [];
  let sel = 0;
  let nodes: HTMLElement[] = [];
  let open = false;
  let rowsOwn = own.child();

  const paint = (): void => {
    nodes.forEach((n, i) => {
      n.dataset["sel"] = String(i === sel);
      n.setAttribute("aria-selected", String(i === sel));
    });
    const now = nodes[sel];
    if (now) input.setAttribute("aria-activedescendant", now.id);
    else input.removeAttribute("aria-activedescendant");
  };

  const run = (): void => {
    const row = shown[sel]?.row;
    if (!row) return;
    before();
    row.run();
  };

  const update = (query: string, rows: readonly Row[]): number => {
    shown = pick(query, rows);
    rowsOwn.dispose();
    rowsOwn = own.child();
    list.replaceChildren();
    nodes = [];
    let group: Group | null = null;
    shown.forEach((m, i) => {
      if (m.row.group !== group) {
        group = m.row.group;
        const head = h("div", "pk-sugg-group", words.groups[group]);
        head.setAttribute("role", "presentation");
        list.append(head);
      }
      const set = new Set(m.hits);
      let lead: Node;
      if (m.row.always === "peika" && peika) lead = peika();
      else if (m.row.dot !== undefined) {
        const dot = h("i", "pk-sugg-dot");
        dot.style.setProperty("--pk-dot", m.row.dot);
        lead = dot;
      } else lead = restIcon(m.row.icon ?? "chevron");
      const enter = h("span", "pk-kbd pk-kbd-sm pk-sugg-enter", "↵");
      enter.setAttribute("aria-hidden", "true");
      const row = h(
        "div",
        "pk-sugg-row",
        h("span", "pk-sugg-ic", lead),
        h("span", "pk-sugg-label", ...lit(m.row.label, 0, set)),
        ...(m.row.hint ? [h("span", "pk-sugg-hint", ...lit(m.row.hint, m.row.label.length + SEP.length, set))] : []),
        enter,
      );
      row.id = `${id}-${i}`;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", "false");
      // The input keeps the focus; a click runs the row.
      rowsOwn.listen(row, "pointerdown", (e) => e.preventDefault());
      rowsOwn.listen(row, "pointermove", () => {
        if (sel === i) return;
        sel = i;
        paint();
      });
      rowsOwn.listen(row, "click", () => {
        sel = i;
        run();
      });
      nodes.push(row);
      list.append(row);
    });
    sel = 0;
    paint();
    return shown.length;
  };

  return {
    node,
    update,
    open(on) {
      open = on;
      if (on) node.dataset["on"] = "true";
      else delete node.dataset["on"];
      input.setAttribute("aria-expanded", String(on));
    },
    isOpen: () => open,
    move(by) {
      if (nodes.length === 0) return;
      sel = (sel + by + nodes.length) % nodes.length;
      paint();
    },
    current: () => shown[sel]?.row ?? null,
    run,
    selected: () => sel,
  };
}
