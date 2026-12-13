// The request window's card: the oldest request that waits, drawn from what a
// pull gave and from nothing else. Text is set as text, with what cannot be
// seen in it shown (text.ts), and a click counts only when it is a whole one
// (guard.ts). Nothing runs, and nothing is listened to, while nothing waits.

import type { Answer, Api, Changes, Head, Picked, Pull, Question, Words } from "./api";
import { Guard } from "./guard";
import { fill, fitHeight, lengthOf, places, spoken, visible } from "./text";

/** A pull starts no sooner than this after the one before it. */
export const PULL_EVERY_MS = 100;

export interface Clock {
  now(): number;
  /** Calls `run` once; what it gives back calls that off. */
  after(ms: number, run: () => void): () => void;
}

export const systemClock: Clock = {
  now: () => performance.now(),
  after: (ms, run) => {
    const id = setTimeout(run, ms);
    return () => clearTimeout(id);
  },
};

type Target = Pick<EventTarget, "addEventListener" | "removeEventListener">;

export interface Around {
  readonly clock?: Clock;
  /** Where keys and the pointer are heard anywhere on the page. */
  readonly page?: Target;
  /** What is told when the keyboard comes and goes. */
  readonly window?: Target;
}

export interface RequestView {
  /** Something changed: asks for it, once for however many of these. */
  nudge(): void;
  /** Asks now. Never fails: what is drawn stays until a pull gives something else. */
  refresh(): Promise<void>;
}

interface Button {
  readonly node: HTMLElement;
  /** What the button itself still waits for. */
  readonly blocked: () => boolean;
}

/** Keys of the browser's own that have nothing to do here. */
const BROWSER_KEYS = new Set(["f5", "f12"]);
const BROWSER_CTRL_KEYS = new Set(["r", "p", "s", "f"]);

let mounted = 0;

/**
 * The rim light: the point of the card's edge nearest the pointer, and how bright
 * (1 on the edge, 0 at `reach` px or more), as the theme's own (shell/rim.ts).
 */
export function rimPoint(box: { left: number; top: number; width: number; height: number }, p: { x: number; y: number }, reach: number): { x: number; y: number; a: number } {
  const w = box.width;
  const h = box.height;
  let x = p.x - box.left;
  let y = p.y - box.top;
  let d: number;
  if (x >= 0 && x <= w && y >= 0 && y <= h) {
    d = Math.min(x, w - x, y, h - y);
    if (d === x) x = 0;
    else if (d === w - x) x = w;
    else if (d === y) y = 0;
    else y = h;
  } else {
    const cx = Math.max(0, Math.min(w, x));
    const cy = Math.max(0, Math.min(h, y));
    d = Math.hypot(x - cx, y - cy);
    x = cx;
    y = cy;
  }
  const t = reach > 0 ? Math.max(0, 1 - d / reach) : 0;
  return { x, y, a: t * t * (3 - 2 * t) };
}

/** The note button's speech bubble, the prototype's "chat" icon (16 px, a 1.5 px stroke). */
function chatIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "note-ic");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M3.25 3.75H12.75C13.17 3.75 13.5 4.08 13.5 4.5V10C13.5 10.42 13.17 10.75 12.75 10.75H7.5L4.75 12.9V10.75H3.25C2.83 10.75 2.5 10.42 2.5 10V4.5C2.5 4.08 2.83 3.75 3.25 3.75Z");
  svg.append(path);
  return svg;
}

function el(tag: string, className?: string, ...children: (Node | string)[]): HTMLElement {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  node.append(...children);
  return node;
}

export function mountRequest(root: HTMLElement, api: Api, around: Around = {}): RequestView {
  const clock = around.clock ?? systemClock;
  const page: Target = around.page ?? document;
  const view: Target = around.window ?? window;
  const guard = new Guard(() => clock.now());
  mounted += 1;
  const ids = { title: `request-title-${mounted}`, what: `request-what-${mounted}`, rule: `request-rule-${mounted}` };

  const card = el("div", "card");
  card.setAttribute("role", "alertdialog");
  card.setAttribute("aria-labelledby", ids.title);
  card.setAttribute("aria-describedby", ids.what);
  const live = el("div", "live");
  live.setAttribute("aria-live", "assertive");

  /** What is drawn, or null. */
  let drawn: Pull | null = null;
  let drawnKey = "";
  let placement = -1;
  /** Rises with each drawing of the card. */
  let draw = 0;
  /** The request an answer was sent for. */
  let sent: string | null = null;
  /** That answer was not taken. */
  let refused = false;
  let keyboard = false;
  let fitted: number | null = null;

  // Where one is in a question: which one, what was answered, what is ticked.
  let step = 0;
  let answers: Picked[] = [];
  const ticked = new Set<string>();

  let heading: HTMLElement | null = null;
  let body: HTMLElement | null = null;
  let position: HTMLElement | null = null;
  let more: HTMLElement | null = null;
  let hidden: HTMLElement | null = null;
  let marked = false;
  let boxes: HTMLElement[] = [];
  // A note with a no: only for a request that says it can take one.
  let noting = false;
  let noteBox: HTMLElement | null = null;
  let noteField: HTMLInputElement | null = null;
  let buttons: Button[] = [];
  let pageOff: (() => void)[] = [];
  let cardOff: (() => void)[] = [];
  let stopSettling: (() => void) | null = null;

  function on<E extends Event>(list: (() => void)[], target: Target, type: string, run: (event: E) => void, options?: AddEventListenerOptions): void {
    const listener = (event: Event): void => run(event as E);
    target.addEventListener(type, listener, options);
    list.push(() => target.removeEventListener(type, listener, options));
  }

  // ── Text ────────────────────────────────────────────────────────────────

  /** The only way a string of a request gets on the card. */
  function write(node: HTMLElement, text: string): HTMLElement {
    for (const piece of visible(text)) {
      if ("mark" in piece) {
        marked = true;
        node.append(el("span", "mark", piece.mark));
      } else {
        node.append(document.createTextNode(piece.text));
      }
    }
    return node;
  }

  /** A sentence of the words with one such string in it. */
  function writeIn(node: HTMLElement, template: string, name: string, text: string): HTMLElement {
    places(template).forEach((part, at) => {
      if (at % 2 === 0) node.append(document.createTextNode(part));
      else if (part === name) node.append(write(el("bdi", "code"), text));
    });
    return node;
  }

  // ── Buttons ─────────────────────────────────────────────────────────────

  const off = (button: Button): boolean => sent !== null || !guard.settled() || button.blocked();

  function showButtons(): void {
    for (const button of buttons) {
      if (off(button)) button.node.setAttribute("aria-disabled", "true");
      else button.node.removeAttribute("aria-disabled");
    }
  }

  /** The buttons rest, and come back by themselves. */
  function settle(): void {
    guard.settle();
    stopSettling?.();
    const wait = (): void => {
      const left = guard.remaining();
      stopSettling = left > 0 ? clock.after(left, wait) : null;
      showButtons();
    };
    wait();
  }

  function button(id: string, className: string, run: (byKey: boolean) => void, blocked: () => boolean = () => false): HTMLElement {
    const node = el("button", className);
    node.setAttribute("type", "button");
    const own: Button = { node, blocked };
    const at = draw;
    buttons.push(own);
    on<PointerEvent>(cardOff, node, "pointerdown", (event) => {
      if (!event.isTrusted || event.button !== 0 || event.isPrimary === false || off(own)) return guard.clear();
      guard.down(node, id, at);
    });
    on(cardOff, node, "pointerup", () => guard.up(node));
    on(cardOff, node, "pointerleave", () => guard.leave(node));
    on<MouseEvent>(cardOff, node, "click", (event) => {
      const whole = guard.take(node, drawn?.head?.id ?? "", draw);
      if (whole && event.isTrusted && !off(own)) run(false);
    });
    on<KeyboardEvent>(cardOff, node, "keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      if (!event.isTrusted || event.repeat || event.ctrlKey || event.altKey || event.metaKey || off(own)) return;
      run(true);
    });
    return node;
  }

  function send(id: string, answer: Answer, byKey: boolean): void {
    sent = id;
    refused = false;
    showButtons();
    api.answer(id, answer).catch(() => {
      refused = true;
      nudge();
    });
    if (byKey) letGo();
  }

  function letGo(): void {
    keyboard = false;
    api.giveBack().catch(() => {
      // Rust has it back already, or does not answer: nothing to do here.
    });
  }

  // ── The card ────────────────────────────────────────────────────────────

  function drawHead(head: Head, words: Words): HTMLElement {
    heading = write(el("h1", "title"), head.title);
    heading.setAttribute("id", ids.title);
    heading.setAttribute("tabindex", "-1");
    position = el("span", "position");
    const dot = el("span", "dot");
    dot.setAttribute("aria-hidden", "true");
    const line = el("div", "line", dot, heading, position);
    const band = el("header", "band", line);
    const meta = el("div", "meta");
    if (head.folder) meta.append(write(el("bdi", "folder"), head.folder));
    // How much it may do: drawn only when the request says, and the words are there.
    const risk = head.risk === undefined ? undefined : words.risk?.[head.risk];
    if (head.risk !== undefined && risk !== undefined) {
      const chip = el("span", `risk r-${head.risk}`, el("span", "risk-dot"), el("span", "risk-label", risk.label));
      chip.setAttribute("tabindex", "0");
      chip.setAttribute("role", "note");
      chip.setAttribute("title", risk.tip);
      meta.append(chip);
    }
    if (meta.childNodes.length > 0) band.append(meta);
    return band;
  }

  function drawWhat(head: Head, words: Words): HTMLElement[] {
    const label = write(el("bdi", "tool"), head.tool);
    const box = write(el("div", "what code"), head.what.text);
    box.setAttribute("id", ids.what);
    box.setAttribute("tabindex", "0");
    box.setAttribute("dir", "ltr");
    boxes.push(box);
    const parts = [el("div", "section", label, box)];
    if (head.changes) parts.push(drawChanges(head.changes, head.what.text));
    if (head.what.cut) parts.push(el("p", "note cut", fill(words.cut, { n: lengthOf(head.what.text) })));
    if (head.always !== null) {
      const rule = writeIn(el("p", "note rule"), words.alwaysAllow, "rule", head.always);
      rule.setAttribute("id", ids.rule);
      parts.push(rule);
      // What "Always" would cover, in the agent's few words: only when it said.
      if (head.scope !== undefined && words.scope !== undefined) parts.push(writeIn(el("p", "note scope"), words.scope, "scope", head.scope));
    }
    return parts;
  }

  function drawChanges(changes: Changes, what: string): HTMLElement {
    const counts = el("div", "counts", el("span", "added", `+${changes.added}`), " ", el("span", "removed", `−${changes.removed}`));
    counts.setAttribute("dir", "ltr");
    const list = el("div", "lines code");
    list.setAttribute("dir", "ltr");
    for (const line of changes.lines) {
      const text = write(el("span", "text"), line.text);
      list.append(el("div", line.kind === "added" ? "row added" : "row removed", el("span", "sign", line.kind === "added" ? "+" : "−"), text));
    }
    const left = changes.added + changes.removed - changes.lines.length;
    if (changes.cut) list.append(el("div", "row rest", left > 0 ? `⋯ ${left}` : "⋯"));
    boxes.push(list);
    const section = el("div", "section changes");
    if (changes.path !== what) section.append(write(el("div", "path"), changes.path));
    if (changes.lines.length > 0 || changes.cut) section.append(counts, list);
    return section;
  }

  /** A line for the agent, with the no. A button sends it; Enter in the field does not. */
  function drawNote(head: Head, note: NonNullable<Words["note"]>): HTMLElement {
    const field = el("input", "field") as HTMLInputElement;
    field.setAttribute("type", "text");
    field.setAttribute("spellcheck", "false");
    field.setAttribute("autocomplete", "off");
    field.setAttribute("placeholder", note.placeholder);
    field.setAttribute("aria-label", note.label);
    const go = button(head.id, "btn deny", (byKey) => {
      const text = (field.value || "").trim();
      send(head.id, text === "" ? { kind: "deny" } : { kind: "deny", note: text }, byKey);
    });
    go.append(note.send);
    const box = el("div", "section notebox", el("span", "tool", note.label), el("div", "notein", field, go));
    box.hidden = !noting;
    noteBox = box;
    noteField = field;
    return box;
  }

  function showNote(open: boolean): void {
    noting = open;
    if (noteBox) noteBox.hidden = !open;
    for (const one of buttons) if (one.node.classList.contains("note")) one.node.setAttribute("aria-expanded", String(open));
    if (open) noteField?.focus();
    measure();
  }

  function drawQuestion(id: string, question: Question, count: number, words: Words): HTMLElement[] {
    const text = write(el("p", "question"), question.text);
    text.setAttribute("id", ids.what);
    const hint = el("p", "note hint", question.multi ? words.chooseMany : words.chooseOne);
    if (count > 1) hint.append(` · ${fill(words.position, { n: step + 1, total: count })}`);

    const options = el("div", "options");
    options.setAttribute("role", "group");
    options.setAttribute("aria-labelledby", ids.what);
    for (const option of question.options) {
      const pick = (byKey: boolean): void => {
        if (!question.multi) return answered(id, { question: question.text, picked: [option.label] }, count, byKey);
        if (!ticked.delete(option.label)) ticked.add(option.label);
        node.setAttribute("aria-checked", String(ticked.has(option.label)));
        showButtons();
      };
      const node = button(id, question.multi ? "btn option check" : "btn option", pick);
      if (question.multi) {
        node.setAttribute("role", "checkbox");
        node.setAttribute("aria-checked", String(ticked.has(option.label)));
        const tick = el("span", "tick");
        tick.setAttribute("aria-hidden", "true");
        node.append(tick);
      }
      const says = el("span", "says", write(el("bdi", "label"), option.label));
      if (option.description) says.append(write(el("bdi", "description"), option.description));
      node.append(says);
      options.append(node);
    }
    return [el("div", "section", text, hint, options)];
  }

  function answered(id: string, picked: Picked, count: number, byKey: boolean): void {
    answers = [...answers, picked];
    ticked.clear();
    step += 1;
    if (step >= count) return send(id, { kind: "answers", answers }, byKey);
    // The next question is another card: it settles before it takes a click.
    if (drawn?.head) rebuild(drawn, drawn.head);
    settle();
    measure();
    if (byKey) heading?.focus();
  }

  function drawActions(head: Head, words: Words): HTMLElement | null {
    const row = el("div", "answers");
    if (head.kind === "question") {
      const question = head.questions[step];
      if (!question?.multi) return null;
      const pickedNow = (): string[] => question.options.map((option) => option.label).filter((label) => ticked.has(label));
      const go = (byKey: boolean): void =>
        answered(head.id, { question: question.text, picked: pickedNow() }, head.questions.length, byKey);
      const node = button(head.id, "btn primary", go, () => ticked.size === 0);
      node.append(words.send);
      row.append(node);
      return row;
    }
    const answer = (kind: "allow" | "deny" | "always", className: string, label: string): HTMLElement => {
      const node = button(head.id, className, (byKey) => send(head.id, { kind }, byKey));
      node.append(label);
      row.append(node);
      return node;
    };
    answer("deny", "btn grow deny", words.deny);
    if (head.canNote === true && words.note !== undefined) {
      const note = words.note;
      const toggle = button(head.id, "btn note", () => showNote(!noting));
      toggle.setAttribute("aria-label", note.open);
      toggle.setAttribute("title", note.open);
      toggle.setAttribute("aria-expanded", String(noting));
      toggle.append(chatIcon());
      row.append(toggle);
    }
    if (head.always !== null) answer("always", "btn quiet", words.always).setAttribute("aria-describedby", ids.rule);
    answer("allow", "btn primary grow", words.allow);
    return row;
  }

  /** Draws the card again, from nothing. */
  function rebuild(pull: Pull, head: Head): void {
    for (const stop of cardOff) stop();
    cardOff = [];
    buttons = [];
    boxes = [];
    marked = false;
    draw += 1;
    guard.clear();

    const words = pull.words;
    const band = drawHead(head, words);
    body = el("div", "body");
    if (head.path) {
      const path = write(el("div", "path"), head.path);
      path.setAttribute("dir", "ltr");
      body.append(path);
    }
    const question = head.questions[step];
    if (head.kind === "permission") body.append(...drawWhat(head, words));
    noteBox = null;
    noteField = null;
    if (head.kind === "permission" && head.canNote === true && words.note !== undefined) body.append(drawNote(head, words.note));
    else if (question) body.append(...drawQuestion(head.id, question, head.questions.length, words));
    hidden = el("p", "note marks", words.hidden);
    more = el("p", "note more", words.more);
    boxes.push(body);
    const notes = el("div", "notes", more, hidden);
    const actions = drawActions(head, words);
    card.replaceChildren(band, body, notes, ...(actions ? [actions] : []));
    hidden.hidden = !marked;
    more.hidden = true;
  }

  /** What only a laid-out card tells: whether it scrolls, and how tall it is. */
  function measure(): void {
    if (!body || !more) return;
    more.hidden = !boxes.some((box) => box.scrollHeight > box.clientHeight + 1);
    const cut = Math.max(0, body.scrollHeight - body.clientHeight);
    const height = fitHeight(root.getBoundingClientRect().height + (Number.isFinite(cut) ? cut : 0));
    if (height === null || height === fitted) return;
    fitted = height;
    api.fit(height).catch(() => {
      fitted = null;
    });
  }

  function clear(): void {
    if (drawn === null) return;
    for (const stop of [...cardOff, ...pageOff]) stop();
    cardOff = [];
    pageOff = [];
    stopSettling?.();
    stopSettling = null;
    guard.clear();
    buttons = [];
    boxes = [];
    heading = body = position = more = hidden = null;
    noting = false;
    noteBox = null;
    noteField = null;
    drawn = null;
    drawnKey = "";
    sent = null;
    refused = false;
    keyboard = false;
    fitted = null;
    card.replaceChildren();
    live.textContent = "";
    root.replaceChildren();
  }

  /** The page's own listeners, for as long as something is drawn. */
  function listen(): void {
    const cancel = (event: Event): void => event.preventDefault();
    on(pageOff, page, "pointerup", () => guard.up(null));
    // The rim light follows the mouse; the brightness fades in CSS (request.css, --la).
    on<PointerEvent>(pageOff, page, "pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = card.getBoundingClientRect();
      const at = rimPoint({ left: r.left, top: r.top, width: r.width, height: r.height }, { x: e.clientX, y: e.clientY }, 160);
      card.style.setProperty("--mx", `${at.x.toFixed(1)}px`);
      card.style.setProperty("--my", `${at.y.toFixed(1)}px`);
      card.style.setProperty("--la", at.a.toFixed(3));
    });
    on<PointerEvent>(pageOff, page, "pointerout", (e) => {
      if (e.relatedTarget === null) card.style.setProperty("--la", "0");
    });
    on(pageOff, page, "pointercancel", () => guard.clear());
    on(pageOff, page, "dragover", cancel);
    on(pageOff, page, "drop", cancel);
    on(pageOff, page, "contextmenu", cancel);
    on<WheelEvent>(pageOff, page, "wheel", (event) => event.ctrlKey && event.preventDefault(), { passive: false });
    on<KeyboardEvent>(pageOff, page, "keydown", (event) => {
      const key = event.key.toLowerCase();
      if (BROWSER_KEYS.has(key) || ((event.ctrlKey || event.metaKey) && BROWSER_CTRL_KEYS.has(key))) event.preventDefault();
      if (key === "escape" && event.isTrusted) letGo();
    });
    // The window only has the keyboard when the user's shortcut gave it: the
    // focus then starts at the heading, never on a button.
    on(pageOff, view, "focus", () => {
      keyboard = true;
      heading?.focus();
    });
    on(pageOff, view, "blur", () => {
      if (keyboard) letGo();
    });
  }

  function apply(next: Pull): void {
    if (next.version !== 1) return;
    root.setAttribute("lang", next.language);
    root.setAttribute("dir", next.dir);
    const head = next.head;
    const moved = next.placement !== placement;
    placement = next.placement;
    if (head === null) return clear();

    const first = drawn === null;
    const another = drawn?.head?.id !== head.id;
    if (another) {
      step = 0;
      answers = [];
      ticked.clear();
      noting = false;
    }
    // An answer that was taken keeps the buttons off until it is another's turn.
    const again = refused && !another;
    if (another || refused) sent = null;
    if (again) {
      step = 0;
      answers = [];
      ticked.clear();
    }
    refused = false;

    drawn = next;
    const key = JSON.stringify([head, next.words, next.language]);
    if (key !== drawnKey || again) {
      drawnKey = key;
      rebuild(next, head);
    }
    if (first) {
      root.replaceChildren(card, live);
      listen();
    }
    if (position) {
      position.hidden = next.total < 2;
      position.textContent = next.total < 2 ? "" : fill(next.words.position, { n: 1, total: next.total });
    }
    if (another) live.textContent = fill(next.words.announce, { summary: spoken(head.title) });
    if (another || moved || again) settle();
    else showButtons();
    measure();
  }

  // ── Asking ──────────────────────────────────────────────────────────────

  let asking = false;
  let askAgain = false;
  let asked = -Infinity;
  let waits: (() => void) | null = null;

  async function refresh(): Promise<void> {
    if (asking) {
      askAgain = true;
      return;
    }
    waits?.();
    waits = null;
    asking = true;
    askAgain = false;
    asked = clock.now();
    try {
      apply(await api.pull());
    } catch {
      // What is drawn stays; the next nudge asks again.
    } finally {
      asking = false;
    }
    if (askAgain) nudge();
  }

  function nudge(): void {
    if (asking) askAgain = true;
    if (asking || waits !== null) return;
    const wait = asked + PULL_EVERY_MS - clock.now();
    if (wait <= 0) {
      void refresh();
      return;
    }
    waits = clock.after(wait, () => {
      waits = null;
      void refresh();
    });
  }

  return { nudge, refresh };
}
