// Conversations (round 11): one model for a running session's history and a
// chat in Chats, so the two are the same thing seen from two places. A
// conversation is a list of parts — your messages, the agent's answers
// (Markdown, the files it edited as pills under them) and its tool calls
// (compact rows that open on their output or diff) — and whoever shows it
// listens to it. The work is fake: timers play steps and stream text, a few
// characters at a time; nothing runs between steps, and nothing at all once
// a reply is in (no frame, no timer).
//
// Also here: the Markdown the answers use (paragraphs, lists, headings,
// **bold**, `code`, fenced code blocks with a copy button), the edit pills
// and their diffs, and the soft edges of a scrolling column.

import { h } from "./dom";
import { icon, type IconName } from "./icons";
import { iconButton, setTip } from "./tip";
import { agentMark } from "./agents";
import { motion } from "./loop";
import type { DiffLine } from "./request";

export interface Edit {
  path: string;
  add: number;
  del: number;
  isNew?: boolean;
  diff: readonly DiffLine[];
}

export type Part =
  | { kind: "user"; text: string; at: number }
  | { kind: "agent"; text: string; at: number; edits?: Edit[]; streaming?: boolean; /** Who answered, if not the conversation's own (a model switched mid-chat). */ who?: string }
  | {
      kind: "tool";
      icon: IconName;
      /** What it did, short: "Read src/nav.html", "Ran npm test". */
      label: string;
      /** How it went, dimmer: "12 passed". */
      result?: string;
      /** false: it failed (a red result). */
      ok?: boolean;
      /** What it printed, shown when the row opens. */
      output?: string;
      edits?: Edit[];
      at: number;
      /** Still running (a spinner). */
      live?: boolean;
    };

/** Who holds a conversation: Peika (deletable here), or Claude Code from a terminal or its app (not). */
export type Owner = "peika" | "terminal" | "app";

export interface ClaudeOpts {
  folder: string | null;
  effort: string;
  mode: string;
}

export interface Convo {
  id: string;
  title: string;
  /** The project folder it works in, or null (chat only). */
  folder: string | null;
  branch?: string;
  /** Whose mark it wears: an agent, or a chat provider. */
  who: string;
  model: string;
  owner: Owner;
  /** The running session it is (Home's row name), if it is one. */
  session?: string;
  parts: Part[];
  /** Claude Code's options, for a Claude Code chat. */
  claude?: ClaudeOpts;
  /** Last activity (ms). */
  at: number;
}

export type ConvoEvent = { type: "add"; part: Part } | { type: "update"; part: Part } | { type: "busy"; on: boolean } | { type: "meta" };

// ── Listeners: who shows a conversation now ──────────────────────────────

const listeners = new Map<string, Set<(e: ConvoEvent) => void>>();
const wakers = new Map<string, () => void>();

export function watch(c: Convo, fn: (e: ConvoEvent) => void): () => void {
  let set = listeners.get(c.id);
  if (!set) listeners.set(c.id, (set = new Set()));
  set.add(fn);
  wakers.get(c.id)?.();
  return () => {
    set!.delete(fn);
  };
}
export const watched = (c: Convo): boolean => (listeners.get(c.id)?.size ?? 0) > 0;
export function emit(c: Convo, e: ConvoEvent): void {
  if (e.type === "add" || e.type === "update") c.at = Date.now();
  for (const fn of [...(listeners.get(c.id) ?? [])]) fn(e);
}

// ── Playing work: steps and streamed text, on timers ─────────────────────

export type Step =
  | { wait: number; tool: Omit<Extract<Part, { kind: "tool" }>, "kind" | "at">; ms?: number }
  | { wait: number; say: string; edits?: Edit[] };

const busy = new Map<string, () => void>();
/** Work that waits for someone to watch it: not busy for the eye (no live marks while it waits). */
const paused = new Set<string>();
export const isBusy = (c: Convo): boolean => busy.has(c.id) && !paused.has(c.id);
/** Whether work is under way at all, waiting for a watcher or not. */
export const hasWork = (c: Convo): boolean => busy.has(c.id);

/** Text arrives a few characters at a time, about 140 a second. */
export function streamText(full: string, on: (s: string) => void, done: () => void): () => void {
  let i = 0;
  let id = 0;
  const step = (): void => {
    if (i >= full.length) return done();
    // To the end of the next word, or a few characters of a long one.
    const sp = full.indexOf(" ", i + 2);
    const n = sp < 0 ? full.length - i : Math.min(sp + 1 - i, 9);
    i += Math.max(1, n);
    on(full.slice(0, i));
    id = window.setTimeout(step, 28 + Math.random() * 40);
  };
  id = window.setTimeout(step, 30);
  return () => window.clearTimeout(id);
}

/**
 * Plays steps on a conversation: each tool call shows as running, then done;
 * each answer streams in. `whileWatched`: it waits while nobody shows the
 * conversation (a session that feels alive only while it is open), and goes
 * on when someone does. Returns a stop.
 */
export function play(c: Convo, steps: readonly Step[], o: { whileWatched?: boolean; done?: () => void } = {}): () => void {
  busy.get(c.id)?.();
  let i = 0;
  let timer = 0;
  let cancelText: (() => void) | null = null;
  let live = true;
  let current: Part | null = null;
  const end = (): void => {
    live = false;
    window.clearTimeout(timer);
    cancelText?.();
    wakers.delete(c.id);
    paused.delete(c.id);
    if (busy.get(c.id) === stop) busy.delete(c.id);
    emit(c, { type: "busy", on: false });
  };
  const stop = (): void => {
    if (!live) return;
    // What was under way stops where it is.
    if (current?.kind === "agent" && current.streaming) {
      current.streaming = false;
      current.text = current.text ? `${current.text}…` : "Stopped.";
      emit(c, { type: "update", part: current });
    } else if (current?.kind === "tool" && current.live) {
      current.live = false;
      current.result = "stopped";
      current.ok = false;
      emit(c, { type: "update", part: current });
    }
    end();
  };
  const next = (): void => {
    if (!live) return;
    current = null;
    if (i >= steps.length) {
      end();
      o.done?.();
      return;
    }
    if (o.whileWatched && !watched(c)) {
      paused.add(c.id);
      emit(c, { type: "busy", on: false });
      wakers.set(c.id, () => {
        wakers.delete(c.id);
        paused.delete(c.id);
        emit(c, { type: "busy", on: true });
        timer = window.setTimeout(next, 600);
      });
      return;
    }
    const s = steps[i++];
    timer = window.setTimeout(() => {
      if (!live) return;
      if ("tool" in s) {
        const p: Part = { kind: "tool", ...s.tool, at: Date.now(), live: true };
        const final = { result: p.result, ok: p.ok };
        p.result = undefined;
        current = p;
        c.parts.push(p);
        emit(c, { type: "add", part: p });
        timer = window.setTimeout(() => {
          p.live = false;
          p.result = final.result;
          p.ok = final.ok;
          emit(c, { type: "update", part: p });
          next();
        }, s.ms ?? 900);
      } else {
        const p: Part = { kind: "agent", text: "", at: Date.now(), streaming: true, who: c.who };
        current = p;
        c.parts.push(p);
        emit(c, { type: "add", part: p });
        cancelText = streamText(
          s.say,
          (t) => {
            p.text = t;
            emit(c, { type: "update", part: p });
          },
          () => {
            cancelText = null;
            p.streaming = false;
            if (s.edits) p.edits = s.edits;
            emit(c, { type: "update", part: p });
            next();
          },
        );
      }
    }, motion.reduced ? Math.min(s.wait, 200) : s.wait);
  };
  busy.set(c.id, stop);
  emit(c, { type: "busy", on: true });
  next();
  return stop;
}
/** Stops what a conversation is doing, if anything. */
export const stopWork = (c: Convo): void => busy.get(c.id)?.();

// ── Times ────────────────────────────────────────────────────────────────

export const ago = (at: number): string => {
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m} min ago`;
  const hh = Math.round(m / 60);
  if (hh < 24) return `${hh} h ago`;
  const d = Math.round(hh / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
};
export const minsAgo = (m: number): number => Date.now() - m * 60000;

// ── Markdown (a small, safe subset: DOM built from text, never HTML) ─────

function inline(text: string): Node[] {
  const out: Node[] = [];
  for (const bit of text.split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (!bit) continue;
    if (bit.startsWith("**") && bit.endsWith("**") && bit.length > 4) out.push(h("b", {}, bit.slice(2, -2)));
    else if (bit.startsWith("`") && bit.endsWith("`") && bit.length > 2) out.push(h("code", { class: "md-c" }, bit.slice(1, -1)));
    else out.push(document.createTextNode(bit));
  }
  return out;
}

function copyText(text: string, b: HTMLButtonElement, tip: string): void {
  const ok = (): void => {
    b.replaceChildren(icon("check", 14));
    setTip(b, "Copied");
    window.setTimeout(() => {
      b.replaceChildren(icon("copy", 14));
      setTip(b, tip);
    }, 1400);
  };
  navigator.clipboard?.writeText(text).then(ok, ok) ?? ok();
}

function codeBlock(lang: string, code: string): HTMLElement {
  const copy = iconButton("copy", "Copy code", () => copyText(code, copy, "Copy code"), "ib ghost sm md-copy");
  copy.replaceChildren(icon("copy", 14));
  return h("div", { class: "md-pre" }, h("div", { class: "md-pre-hd" }, h("span", { class: "m11 c2" }, lang || "text"), copy), h("pre", { class: "mono12" }, code));
}

/** Markdown to elements: paragraphs, ### headings, - and 1. lists, fenced code. */
export function markdown(src: string): HTMLElement {
  const root = h("div", { class: "md" });
  const lines = src.split("\n");
  let para: string[] = [];
  let list: { el: HTMLElement; ordered: boolean } | null = null;
  const flush = (): void => {
    if (para.length) root.append(h("p", {}, ...inline(para.join(" "))));
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^```(\w*)\s*$/.exec(line);
    if (fence) {
      flush();
      list = null;
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) code.push(lines[i++]);
      root.append(codeBlock(fence[1], code.join("\n")));
      continue;
    }
    const head = /^#{1,3} (.*)$/.exec(line);
    const bullet = /^\s*[-*] (.*)$/.exec(line);
    const num = /^\s*\d+\. (.*)$/.exec(line);
    if (head) {
      flush();
      list = null;
      root.append(h("div", { class: "md-h sb14 c1" }, ...inline(head[1])));
    } else if (bullet || num) {
      flush();
      const ordered = Boolean(num);
      if (!list || list.ordered !== ordered) {
        list = { el: h(ordered ? "ol" : "ul", {}), ordered };
        root.append(list.el);
      }
      list.el.append(h("li", {}, ...inline((bullet ?? num)![1])));
    } else if (!line.trim()) {
      flush();
      list = null;
    } else {
      if (list) list = null;
      para.push(line.trim());
    }
  }
  flush();
  return root;
}

// ── Diffs and edit pills ─────────────────────────────────────────────────

export function diffView(e: Edit): HTMLElement {
  return h(
    "div",
    { class: "cv-diff mono12" },
    ...e.diff.map(([sg, ln, text]) => h("div", { class: `dl ${sg === "+" ? "add" : sg === "-" ? "del" : ""}` }, h("span", { class: "ln" }, String(ln)), h("span", { class: "sg" }, sg === " " ? "" : sg === "-" ? "−" : "+"), h("span", { class: "tx" }, text))),
  );
}

const fileName = (p: string): string => p.split("/").pop() ?? p;
const dirOf = (p: string): string => (p.includes("/") ? `${p.slice(0, p.lastIndexOf("/"))}/` : "");

/** How much went in and out, as a small bar of five. */
function changeBar(add: number, del: number): HTMLElement {
  const n = add + del || 1;
  const plus = Math.round((add / n) * 5);
  return h("span", { class: "ep-bar" }, ...Array.from({ length: 5 }, (_, i) => h("i", { class: i < plus ? "a" : "d" })));
}

/** A file it edited, as a pill: folder, name, New, +/−, the bar. */
export function editPill(e: Edit, onclick: (b: HTMLButtonElement) => void): HTMLButtonElement {
  const b = h(
    "button",
    { class: "epill", type: "button", "aria-expanded": "false" },
    icon("file", 13),
    h("span", { class: "ep-name m12" }, dirOf(e.path) ? h("span", { class: "c2" }, dirOf(e.path)) : null, fileName(e.path)),
    e.isNew ? h("span", { class: "ep-new sb10" }, "New") : null,
    e.add ? h("span", { class: "ep-add m11 num" }, `+${e.add}`) : null,
    e.del ? h("span", { class: "ep-del m11 num" }, `−${e.del}`) : null,
    changeBar(e.add, e.del),
  );
  setTip(b, `Show the changes to ${e.path}`);
  b.addEventListener("click", () => onclick(b));
  return b;
}

/** Edit pills with their diff under them: one opens at a time, a second click folds it. */
export function editPills(edits: readonly Edit[]): HTMLElement {
  const box = h("div", { class: "ep-box" });
  const row = h("div", { class: "ep-row" });
  let open: { b: HTMLButtonElement; d: HTMLElement } | null = null;
  for (const e of edits) {
    row.append(
      editPill(e, (b) => {
        const was = open?.b === b;
        if (open) {
          open.b.setAttribute("aria-expanded", "false");
          open.b.classList.remove("on");
          open.d.remove();
          open = null;
        }
        if (was) return;
        const d = diffView(e);
        box.append(d);
        b.classList.add("on");
        b.setAttribute("aria-expanded", "true");
        open = { b, d };
        d.scrollIntoView?.({ block: "nearest" });
      }),
    );
  }
  box.prepend(row);
  return box;
}

// ── The history: parts as rows ───────────────────────────────────────────

/** One tool call as a compact row; a click opens what it printed or changed. */
function toolRow(p: Extract<Part, { kind: "tool" }>): HTMLElement {
  const more = Boolean(p.output || p.edits?.length);
  const head = h(
    more ? "button" : "div",
    { class: "tr-hd", type: more ? "button" : undefined, "aria-expanded": more ? "false" : undefined },
    h("i", { class: `tr-ic${p.live ? " live" : ""}` }, icon(p.icon, 14)),
    h("span", { class: "tr-l m12" }, p.label),
    p.result ? h("span", { class: `tr-r m12 ${p.ok === false ? "bad" : ""}` }, p.result) : null,
    p.live ? h("span", { class: "tr-r m12 work" }, "working…") : null,
    more ? icon("chevron", 12) : null,
  );
  const el = h("div", { class: "trow" }, head);
  if (more) {
    head.addEventListener("click", () => {
      const open = el.classList.toggle("open");
      head.setAttribute("aria-expanded", String(open));
      if (open) {
        const body = h("div", { class: "tr-body" });
        if (p.output) body.append(h("pre", { class: "tr-out mono12" }, p.output));
        if (p.edits?.length) body.append(editPills(p.edits));
        el.append(body);
      } else el.querySelector(".tr-body")?.remove();
    });
  }
  return el;
}

function partEl(c: Convo, p: Part): HTMLElement {
  if (p.kind === "user") return h("div", { class: "msg you" }, h("div", { class: "bubble r14" }, p.text));
  if (p.kind === "tool") return toolRow(p);
  const body = p.text ? markdown(p.text) : h("div", { class: "md" }, h("span", { class: "dots" }, h("i"), h("i"), h("i")));
  if (p.streaming) body.classList.add("streaming");
  return h(
    "div",
    { class: "msg them" },
    h("div", { class: "who" }, agentMark(p.who ?? c.who, 18), h("span", { class: "sb12 c1" }, p.who ?? c.who), h("span", { class: "m11 c2" }, p.streaming ? "writing…" : ago(p.at))),
    body,
    p.edits?.length && !p.streaming ? editPills(p.edits) : null,
  );
}

export interface History {
  readonly el: HTMLElement;
  /** Shows a conversation (null: nothing), and listens to it. */
  show(c: Convo | null, empty?: HTMLElement): void;
  /** Stops listening (the view closed). */
  release(): void;
  toBottom(): void;
}

/** A scrolling history with soft edges; newest at the bottom, kept there while you are. */
export function buildHistory(cls = ""): History {
  const list = h("div", { class: "cv-list" });
  const el = h("div", { class: `cv-scroll ${cls}`.trim() }, list);
  const fade = edgeFade(el, list);
  let unwatch: (() => void) | null = null;
  let convo: Convo | null = null;
  const nodes = new Map<Part, HTMLElement>();
  const atBottom = (): boolean => el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  /** Kept at the newest while you are there: a scroll up lets go, a scroll back down holds again. */
  let stuck = true;
  const toBottom = (): void => {
    el.scrollTop = el.scrollHeight;
    stuck = true;
    fade();
  };
  // Only a move up lets go (content growing under it moves nothing); reaching the end holds again.
  let lastTop = 0;
  el.addEventListener(
    "scroll",
    () => {
      if (el.scrollTop < lastTop - 2) stuck = atBottom();
      else if (atBottom()) stuck = true;
      lastTop = el.scrollTop;
    },
    { passive: true },
  );
  // The box or its content changes size (a request line above it, an answer
  // growing, a diff opening): still at the newest if it was.
  const keep = new ResizeObserver(() => {
    if (stuck) el.scrollTop = el.scrollHeight;
  });
  keep.observe(el);
  keep.observe(list);
  const add = (p: Part): void => {
    const n = partEl(convo!, p);
    nodes.set(p, n);
    // Tool calls in a row sit close together.
    list.append(n);
  };
  const on = (e: ConvoEvent): void => {
    if (!convo || (e.type !== "add" && e.type !== "update")) return;
    const stick = stuck;
    if (e.type === "add") {
      add(e.part);
      nodes.get(e.part)!.classList.add("arrive");
    } else {
      const old = nodes.get(e.part);
      if (!old) return;
      // A streaming answer keeps its node; only its body changes.
      const n = partEl(convo, e.part);
      // An open tool row stays open across its update.
      if (old.classList.contains("open")) n.querySelector<HTMLElement>(".tr-hd")?.click();
      old.replaceWith(n);
      nodes.set(e.part, n);
    }
    if (stick) toBottom();
    else fade();
  };
  return {
    el,
    show(c, empty) {
      unwatch?.();
      unwatch = null;
      convo = c;
      nodes.clear();
      list.replaceChildren();
      if (!c) {
        if (empty) list.append(empty);
        fade();
        return;
      }
      if (!c.parts.length && empty) list.append(empty);
      for (const p of c.parts) add(p);
      unwatch = watch(c, (e) => {
        if (e.type === "add" && empty?.isConnected) empty.remove();
        on(e);
      });
      requestAnimationFrame(toBottom);
    },
    release() {
      unwatch?.();
      unwatch = null;
    },
    toBottom,
  };
}

// ── Soft edges, as Settings' column has them ─────────────────────────────

/**
 * A scrolling box fades out over SIZE px at an edge only while there is more
 * beyond it, the fade growing with what is left (none at the very top or
 * end). Recomputed on scroll and when the content's size changes, never per
 * frame. The mask sits on the box; its content is not glass, so no backdrop
 * is lost. Returns the update, for a change the box cannot see.
 */
export function edgeFade(box: HTMLElement, content: HTMLElement, size = 28): () => void {
  box.classList.add("soft");
  box.style.setProperty("--fs", `${size}px`);
  const update = (): void => {
    const top = Math.min(1, box.scrollTop / size);
    const bottom = Math.min(1, Math.max(0, box.scrollHeight - box.clientHeight - box.scrollTop) / size);
    box.style.setProperty("--ft", (1 - top).toFixed(3));
    box.style.setProperty("--fb", (1 - bottom).toFixed(3));
  };
  box.addEventListener("scroll", update, { passive: true });
  const ro = new ResizeObserver(update);
  ro.observe(box);
  ro.observe(content);
  return update;
}

// ── The composer: a growing text box with a send button ──────────────────

export interface Composer {
  readonly el: HTMLElement;
  readonly input: HTMLTextAreaElement;
  /** While an answer comes, Send becomes Stop. */
  busy(on: boolean): void;
  setPlaceholder(text: string): void;
  focus(): void;
}

export function buildComposer(o: { placeholder: string; send(text: string): void; stop(): void; extra?: HTMLElement[] }): Composer {
  const input = h("textarea", { class: "cp-in r14", rows: "1", placeholder: o.placeholder, spellcheck: "false", "aria-label": o.placeholder });
  let isBusy = false;
  const sendBtn = iconButton("send", "Send (Enter)", () => (isBusy ? o.stop() : submit()), "ib big cp-send");
  const grow = (): void => {
    input.style.height = "auto";
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
    sendBtn.disabled = !isBusy && !input.value.trim();
  };
  const submit = (): void => {
    const text = input.value.trim();
    if (!text || isBusy) return;
    input.value = "";
    grow();
    o.send(text);
  };
  input.addEventListener("input", grow);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape" && input.value) {
      // Esc empties the box first; empty, it goes back a level.
      e.preventDefault();
      e.stopPropagation();
      input.value = "";
      grow();
    }
    // Keys typed here are the box's (R, Q, V… type), except Esc going back and Ctrl's.
    if (e.key !== "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
  });
  const el = h("div", { class: "cp" }, input, h("div", { class: "cp-row" }, ...(o.extra ?? []), h("i", { style: "flex:1" }), sendBtn));
  el.addEventListener("click", (e) => {
    if (e.target === el) input.focus();
  });
  grow();
  return {
    el,
    input,
    busy(on) {
      isBusy = on;
      sendBtn.replaceChildren(icon(on ? "stop" : "send"));
      setTip(sendBtn, on ? "Stop answering" : "Send (Enter)");
      sendBtn.classList.toggle("stopping", on);
      grow();
    },
    setPlaceholder(text) {
      input.placeholder = text;
      input.setAttribute("aria-label", text);
    },
    focus: () => input.focus({ preventScroll: true }),
  };
}
