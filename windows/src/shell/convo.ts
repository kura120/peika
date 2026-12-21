// A conversation, drawn: the history of a session or a chat (they are the same
// conversation seen from two places, so one drawing serves both), its tool
// rows that open on their output, the edit pills that open their diff, the
// Markdown answers, the soft edges of a scrolling column and the box to write
// in. Everything is built from the snapshot's parts as DOM nodes and text; a
// model's text is never markup.
//
// An answer that streams is drawn again when a chunk arrives (the host's
// notices come at a bounded rate), never per frame; once the reply is in
// nothing runs.

import type { ConversationPart, TouchedFile, ToolKind } from "../contract/index";
import { h, type BarWords } from "./bar-dom";
import { agentMarkOf } from "./agent-mark";
import { convoIcon, type ConvoIcon } from "./convo-icons";
import type { Disposer } from "./dispose";
import { fill } from "./locale";
import { renderMarkdown } from "./markdown";
import { setTip } from "./tip";

export type Part = ConversationPart;

export interface ConvoDeps {
  readonly own: Disposer;
  readonly words: BarWords;
  readonly now: () => number;
}

const text = (cls: string, value: string, tag: "span" | "div" = "span"): HTMLElement => h(tag, cls, value);

/** How long ago, in the words of the page. */
export function agoOf(at: number, now: number, w: BarWords["chats"]["convo"]): string {
  const m = Math.round((now - at) / 60000);
  if (m < 1) return w.nowWord;
  if (m < 60) return fill(w.earlier, { n: m });
  const hh = Math.round(m / 60);
  if (hh < 24) return fill(w.earlierH, { n: hh });
  const d = Math.round(hh / 24);
  return d === 1 ? w.yesterday : fill(w.daysAgo, { n: d });
}

/** The files a conversation touched, newest first, each once. */
export function touchedOf(parts: readonly Part[]): TouchedFile[] {
  const seen = new Map<string, TouchedFile>();
  for (const p of [...parts].reverse()) if (p.kind !== "user") for (const e of p.edits) if (!seen.has(e.file.text)) seen.set(e.file.text, e);
  return [...seen.values()];
}

const TOOL_ICON: Readonly<Record<ToolKind, ConvoIcon>> = { read: "eye", edit: "pencil", run: "terminal", search: "find", web: "globe", stop: "stop", other: "sparkle", unknown: "sparkle" };
export const toolIcon = (kind: ToolKind, size = 14): SVGSVGElement => convoIcon(TOOL_ICON[kind], size);

// ------------------------------------------------------------- soft edges

/**
 * A scrolling box fades out over `size` px at an edge only while there is more
 * beyond it, the fade growing with what is left. Recomputed on scroll and when
 * the size of the box or its content changes, never per frame. Returns the
 * update, for a change the box cannot see.
 */
export function edgeFade(own: Disposer, box: HTMLElement, content: HTMLElement, size = 28): () => void {
  box.classList.add("pk-soft");
  box.style.setProperty("--fs", `${size}px`);
  const update = (): void => {
    const top = Math.min(1, box.scrollTop / size);
    const bottom = Math.min(1, Math.max(0, box.scrollHeight - box.clientHeight - box.scrollTop) / size);
    box.style.setProperty("--ft", (1 - top).toFixed(3));
    box.style.setProperty("--fb", (1 - bottom).toFixed(3));
  };
  own.listen(box, "scroll", update, { passive: true });
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(update);
    ro.observe(box);
    ro.observe(content);
    own.add(() => ro.disconnect());
  }
  return update;
}

// ------------------------------------------------- Markdown, diffs, pills

function copyButton(deps: ConvoDeps, code: string): HTMLElement {
  const w = deps.words.chats.convo;
  const b = h("button", "pk-pib pk-pib-ghost pk-pib-sm pk-md-copy", convoIcon("copy", 14));
  b.type = "button";
  setTip(b, w.copyCode);
  let again: (() => void) | null = null;
  deps.own.listen(b, "click", () => {
    const done = (): void => {
      b.replaceChildren(convoIcon("check", 14));
      setTip(b, w.copied);
      again?.();
      again = deps.own.timeout(() => {
        b.replaceChildren(convoIcon("copy", 14));
        setTip(b, w.copyCode);
      }, 1400);
    };
    const copied = navigator.clipboard?.writeText(code);
    if (copied) copied.then(done, done);
    else done();
  });
  return b;
}

/** An answer's Markdown as nodes. */
export function markdownOf(deps: ConvoDeps, src: string): HTMLElement {
  const w = deps.words.chats.convo;
  return renderMarkdown(src, {
    cutNote: w.cut,
    copyButton: (code) => copyButton(deps, code),
    linkTip: (el, href) => setTip(el, fill(w.lineAddress, { href }), false),
  });
}

export function diffView(file: TouchedFile, w: BarWords["chats"]["convo"]): HTMLElement {
  const rows = file.diff.map((r) =>
    h("div", `pk-dl${r.sign === "+" ? " add" : r.sign === "-" ? " del" : ""}`, text("ln", String(r.line)), text("sg", r.sign === " " ? "" : r.sign === "-" ? "−" : "+"), text("tx", r.text)),
  );
  if (file.cut) rows.push(h("div", "pk-dl pk-dl-cut", text("ln", ""), text("sg", ""), text("tx", w.diffCut)));
  return h("div", "pk-diff", ...rows);
}

const fileName = (p: string): string => p.split("/").pop() ?? p;
const dirOf = (p: string): string => (p.includes("/") ? `${p.slice(0, p.lastIndexOf("/"))}/` : "");

function changeBar(add: number, del: number): HTMLElement {
  const n = add + del || 1;
  const plus = Math.round((add / n) * 5);
  return h("span", "pk-ep-bar", ...Array.from({ length: 5 }, (_, i) => h("i", i < plus ? "a" : "d")));
}

/** A file it edited, as a pill: folder, name, New, +/−, the bar. */
export function editPill(deps: ConvoDeps, file: TouchedFile, onclick: (b: HTMLButtonElement) => void): HTMLButtonElement {
  const w = deps.words.chats.convo;
  const path = file.file.text;
  const b = h(
    "button",
    "pk-epill",
    convoIcon("file", 13),
    h("span", "pk-ep-name", ...(dirOf(path) ? [h("span", "pk-c2", dirOf(path)), fileName(path)] : [fileName(path)])),
    ...(file.isNew ? [text("pk-ep-new", w.isNew)] : []),
    ...(file.add ? [text("pk-ep-add", `+${file.add}`)] : []),
    ...(file.del ? [text("pk-ep-del", `−${file.del}`)] : []),
    changeBar(file.add, file.del),
  );
  b.type = "button";
  b.setAttribute("aria-expanded", "false");
  setTip(b, fill(w.showChanges, { file: path }));
  deps.own.listen(b, "click", () => onclick(b));
  return b;
}

/** Edit pills with their diff under them: one opens at a time, a second press folds it. */
export function editPills(deps: ConvoDeps, edits: readonly TouchedFile[]): HTMLElement {
  const box = h("div", "pk-ep-box");
  const row = h("div", "pk-ep-row");
  let open: { b: HTMLButtonElement; d: HTMLElement } | null = null;
  for (const e of edits) {
    row.append(
      editPill(deps, e, (b) => {
        const was = open?.b === b;
        if (open) {
          open.b.setAttribute("aria-expanded", "false");
          open.b.classList.remove("on");
          open.d.remove();
          open = null;
        }
        if (was) return;
        const d = diffView(e, deps.words.chats.convo);
        box.append(d);
        b.classList.add("on");
        b.setAttribute("aria-expanded", "true");
        open = { b, d };
      }),
    );
  }
  box.prepend(row);
  return box;
}

// -------------------------------------------------------------- the history

function toolRow(deps: ConvoDeps, p: Extract<Part, { kind: "tool" }>, wasOpen: boolean): HTMLElement {
  const w = deps.words.chats.convo;
  const more = Boolean(p.output || p.edits.length);
  const head = h(
    more ? "button" : "div",
    "pk-tr-hd",
    h("i", `pk-tr-ic${p.live ? " live" : ""}`, toolIcon(p.tool)),
    text("pk-tr-l", p.label.text),
    ...(p.result ? [text(`pk-tr-r${p.ok ? "" : " bad"}`, p.result.text)] : []),
    ...(p.live ? [text("pk-tr-r work", w.working)] : []),
    ...(more ? [convoIcon("chevron", 12)] : []),
  );
  if (more) {
    (head as HTMLButtonElement).type = "button";
    head.setAttribute("aria-expanded", "false");
  }
  const el = h("div", "pk-trow", head);
  const toggle = (): void => {
    const open = el.classList.toggle("open");
    head.setAttribute("aria-expanded", String(open));
    if (open) {
      const body = h("div", "pk-tr-body");
      if (p.output) body.append(h("pre", "pk-tr-out", p.output.text));
      if (p.edits.length) body.append(editPills(deps, p.edits));
      el.append(body);
    } else el.querySelector(".pk-tr-body")?.remove();
  };
  if (more) deps.own.listen(head, "click", toggle);
  if (more && wasOpen) toggle();
  return el;
}

function partEl(deps: ConvoDeps, who: string, p: Part, wasOpen: boolean): HTMLElement {
  const w = deps.words.chats.convo;
  if (p.kind === "user") return h("div", "pk-msg pk-you", h("div", "pk-bubble", p.text.text));
  if (p.kind === "tool") return toolRow(deps, p, wasOpen);
  const name = p.who?.text ?? who;
  const body = p.text.text ? markdownOf(deps, p.text.text) : h("div", "pk-md", h("span", "pk-dots", h("i"), h("i"), h("i")));
  if (p.streaming) body.classList.add("streaming");
  return h(
    "div",
    "pk-msg pk-them",
    h("div", "pk-who", agentMarkOf(name, 18), text("pk-sb12", name), text("pk-m11 pk-c2", p.streaming ? w.writing : agoOf(p.at, deps.now(), w))),
    body,
    ...(p.edits.length && !p.streaming ? [editPills(deps, p.edits)] : []),
  );
}

export interface History {
  readonly el: HTMLElement;
  /** Shows these parts, from the start, under this agent's or model's name. */
  show(parts: readonly Part[], who: string, empty?: HTMLElement): void;
  /** The parts changed: only what changed is drawn again. */
  update(parts: readonly Part[]): void;
  toBottom(): void;
}

/** A scrolling history with soft edges; newest at the bottom, kept there while you are. */
export function buildHistory(deps: ConvoDeps, cls: string): History {
  const { own } = deps;
  const list = h("div", "pk-cv-list");
  const el = h("div", `pk-cv-scroll ${cls}`.trim(), list);
  const fade = edgeFade(own, el, list);
  const nodes = new Map<string, { part: Part; node: HTMLElement }>();
  let who = "";
  let emptyNode: HTMLElement | undefined;
  let order: HTMLElement[] = [];
  let stuck = true;
  let lastTop = 0;
  const atBottom = (): boolean => el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  const toBottom = (): void => {
    el.scrollTop = el.scrollHeight;
    stuck = true;
    fade();
  };
  // Only a move up lets go (content growing under it moves nothing); reaching the end holds again.
  own.listen(
    el,
    "scroll",
    () => {
      if (el.scrollTop < lastTop - 2) stuck = atBottom();
      else if (atBottom()) stuck = true;
      lastTop = el.scrollTop;
    },
    { passive: true },
  );
  if (typeof ResizeObserver === "function") {
    const keep = new ResizeObserver(() => {
      if (stuck) el.scrollTop = el.scrollHeight;
    });
    keep.observe(el);
    keep.observe(list);
    own.add(() => keep.disconnect());
  }
  const draw = (p: Part, wasOpen = false): HTMLElement => partEl(deps, who, p, wasOpen);
  function sync(parts: readonly Part[], arrive: boolean): void {
    const stick = stuck;
    const ids = new Set(parts.map((p) => p.id));
    for (const [id, one] of nodes) {
      if (ids.has(id)) continue;
      one.node.remove();
      nodes.delete(id);
    }
    const ordered: HTMLElement[] = [];
    for (const p of parts) {
      const old = nodes.get(p.id);
      if (old === undefined) {
        const node = draw(p);
        if (arrive) node.classList.add("pk-arrive");
        nodes.set(p.id, { part: p, node });
        ordered.push(node);
      } else if (old.part !== p) {
        // An open tool row stays open across its update; a streaming answer is drawn again from its text.
        const node = draw(p, old.node.classList.contains("open"));
        nodes.set(p.id, { part: p, node });
        ordered.push(node);
      } else ordered.push(old.node);
    }
    // Only what follows the first change is moved, so nodes that stay keep what they are showing.
    let at = 0;
    while (at < order.length && at < ordered.length && order[at] === ordered[at]) at++;
    for (const node of order.slice(at)) if (!ordered.includes(node)) node.remove();
    for (const node of ordered.slice(at)) list.append(node);
    order = ordered;
    if (emptyNode) emptyNode.hidden = parts.length > 0;
    if (stick) toBottom();
    else fade();
  }
  return {
    el,
    show(parts, name, empty) {
      who = name;
      nodes.clear();
      order = [];
      list.replaceChildren();
      emptyNode = empty;
      if (empty) list.append(empty);
      sync(parts, false);
      toBottom();
    },
    update(parts) {
      sync(parts, true);
    },
    toBottom,
  };
}

// -------------------------------------------------------------- the composer

export interface Composer {
  readonly el: HTMLElement;
  readonly input: HTMLTextAreaElement;
  /** Puts these words in the box, unsent. */
  fill(text: string): void;
  /** While an answer comes, Send becomes Stop. */
  busy(on: boolean): void;
  /** Whether the box can take a message at all (a conversation that is kept elsewhere cannot). */
  enable(on: boolean, why?: string): void;
  setPlaceholder(value: string): void;
  focus(): void;
}

/**
 * A growing text box with a send button. It sends with Enter or a press of the
 * button and in no other way; a typed word never leaves on its own.
 */
export function buildComposer(deps: ConvoDeps, o: { placeholder: string; send(text: string): void; stop(): void; extra?: readonly HTMLElement[] }): Composer {
  const w = deps.words.chats.convo;
  const input = h("textarea", "pk-cp-in");
  input.rows = 1;
  input.placeholder = o.placeholder;
  input.spellcheck = false;
  input.setAttribute("aria-label", o.placeholder);
  let isBusy = false;
  let enabled = true;
  const sendBtn = h("button", "pk-pib pk-pib-big pk-cp-send", convoIcon("send"));
  sendBtn.type = "button";
  setTip(sendBtn, w.send);
  const grow = (): void => {
    input.style.height = "auto";
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
    sendBtn.disabled = !enabled || (!isBusy && !(input.value ?? "").trim());
  };
  const submit = (): void => {
    const value = (input.value ?? "").trim();
    if (!value || isBusy || !enabled) return;
    input.value = "";
    grow();
    o.send(value);
  };
  own(deps).listen(sendBtn, "click", () => (isBusy ? o.stop() : submit()));
  own(deps).listen(input, "input", grow);
  own(deps).listen(input, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape" && (input.value ?? "") !== "") {
      // Esc empties the box first; empty, it goes back a level.
      e.preventDefault();
      e.stopPropagation();
      input.value = "";
      grow();
    }
    // Keys typed here are the box's, except Esc going back and Ctrl's.
    if (e.key !== "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
  });
  const el = h("div", "pk-cp", input, h("div", "pk-cp-row", ...(o.extra ?? []), h("i", "pk-grow"), sendBtn));
  own(deps).listen(el, "click", (event) => {
    if (event.target === el) input.focus();
  });
  grow();
  return {
    el,
    input,
    fill(text) {
      input.value = text;
      grow();
    },
    busy(on) {
      isBusy = on;
      sendBtn.replaceChildren(convoIcon(on ? "stop" : "send"));
      setTip(sendBtn, on ? w.stopAnswering : w.send);
      sendBtn.classList.toggle("stopping", on);
      grow();
    },
    enable(on, why) {
      enabled = on;
      input.disabled = !on;
      el.classList.toggle("off", !on);
      if (!on && why) input.placeholder = why;
      grow();
    },
    setPlaceholder(value) {
      input.placeholder = value;
      input.setAttribute("aria-label", value);
    },
    focus: () => input.focus({ preventScroll: true }),
  };
}

const own = (deps: ConvoDeps): Disposer => deps.own;
