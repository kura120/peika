// Home's cards, the left and the middle column (the right one is in
// home-cards-day.ts): Running, Questions, Capabilities and Talk, and what every
// card shares: its glass, its header, and the fold into one line when it has
// nothing to show or its area is not fed. A card is rebuilt from the snapshot
// when it changes; a press is one ask, and none of them answers a request or
// a question: they open Peika's own window on it.

import type { Snapshot, ThemeHost } from "../contract/index";
import { h, keyedRender, labelNode, send, type BarWords, type Memory } from "./bar-dom";
import { cardState, CAPS_MAX, capsShown, runningRows, stopAllSupport, type CardState } from "./bar-home-model";
import { CAPS, capList, capState } from "./caps";
import type { Disposer } from "./dispose";
import { fill, type Locale } from "./locale";
import { miniDog } from "./dog";
import type { OrbSet } from "./orb";
import { restIcon, type RestIcon } from "./rest-icons";
import { setTip } from "./tip";

export interface CardDeps {
  readonly own: Disposer;
  readonly snapshot: () => Snapshot;
  readonly words: BarWords;
  readonly locale: Locale;
  readonly memory: Memory;
  readonly now: () => number;
  readonly ask: ThemeHost["ask"];
  /** Holds the bar's one ticker until the release is called. */
  readonly retain: (update: (now: number) => void) => () => void;
  readonly orbs: OrbSet;
  /** The user's click on a card's "+": Peika listens. Without it there is no "+". */
  readonly onTalk?: (() => void) | undefined;
  /** Settings opens in the theme (at a section); without it the ask goes to Peika. */
  readonly onSettings?: ((section?: "permissions") => void) | undefined;
  readonly openDetail?: ((id: string) => void) | undefined;
  /** Whether Home is on show: the orb draws only then. */
  readonly shown: () => boolean;
  /** Something that changes the press areas happened (a list opened). */
  readonly changed: () => void;
}

export interface Card {
  readonly el: HTMLElement;
  refresh(): void;
}

export const svg = (name: RestIcon, size = 16): SVGSVGElement => restIcon(name, size);

/** A square icon button with a tooltip that is also its name. */
export function iconButton(deps: Pick<CardDeps, "own">, name: RestIcon, tip: string, cls: string, run: () => void): HTMLButtonElement {
  const node = h("button", `pk-hc-ib ${cls}`.trim(), svg(name));
  node.type = "button";
  setTip(node, tip);
  deps.own.listen(node, "click", (event) => {
    event.stopPropagation();
    if (node.getAttribute("aria-disabled") !== "true") run();
  });
  return node;
}

export interface Shell {
  readonly el: HTMLElement;
  /** What the header holds while the card is full (a count, buttons). */
  readonly full: HTMLElement;
  /** What the card folds: its list. */
  readonly body: HTMLElement;
  /** Full, or folded into one line with `empty` (or the feed's own words when the area is not fed). */
  state(state: CardState, empty: string): void;
}

/** The glass, the header and the fold every card has. `plus` is the "+" of a card with nothing in it. */
export function cardShell(deps: CardDeps, options: { readonly cls: string; readonly title: string; readonly plus?: string; readonly onPlus?: () => void }): Shell {
  const el = h("div", `pk-hc pk-hc-reveal ${options.cls}`);
  const layers = [h("span", "pk-hc-sh"), h("span", "pk-hc-fill")];
  for (const layer of layers) layer.setAttribute("aria-hidden", "true");
  const full = h("span", "pk-hc-full");
  const note = h("span", "pk-hc-note");
  const head = h("div", "pk-hc-hd", h("span", "pk-hc-title", options.title), full, note);
  const onPlus = options.onPlus ?? deps.onTalk;
  if (options.plus !== undefined && onPlus !== undefined) {
    const run = onPlus;
    head.append(iconButton(deps, "plus", options.plus, "pk-hc-plus", () => run()));
  }
  const body = h("div", "pk-hc-fold-in");
  const fold = h("div", "pk-hc-fold", body);
  el.append(...layers, head, fold);
  el.dataset["state"] = "full";
  return {
    el,
    full,
    body,
    state(state, empty) {
      el.dataset["state"] = state.kind;
      note.textContent = state.kind === "down" ? state.words.text : empty;
      const shut = state.kind !== "full";
      fold.dataset["shut"] = String(shut);
      if (shut) fold.setAttribute("inert", "");
      else fold.removeAttribute("inert");
      fold.setAttribute("aria-hidden", String(shut));
    },
  };
}

const failedLine = (deps: CardDeps, prefix: string): HTMLElement | null => {
  if (![...deps.memory.failed].some((key) => key.startsWith(prefix))) return null;
  const line = h("p", "pk-hc-status", deps.words.failed);
  line.setAttribute("role", "status");
  return line;
};

const pressKey = (deps: CardDeps, key: string, request: Parameters<ThemeHost["ask"]>[0], render: () => void): void =>
  send({ memory: deps.memory, ask: (r) => deps.ask(r), own: deps.own }, key, request, render);
/** Settings, at its Permissions: in the theme when it can, else Peika's own window. */
const toSettings = (deps: CardDeps): void => (deps.onSettings ? deps.onSettings("permissions") : pressKey(deps, "home:settings", { type: "open-settings" }, () => undefined));

// ---------------------------------------------------------------- Running

/** Each running session: its agent's dot, its name, one line, then Stop or the amber mark that opens its request. */
export function buildRunning(deps: CardDeps): Card {
  const { words } = deps;
  const shell = cardShell(deps, { cls: "pk-hc-running", title: words.running.item, plus: words.home.startTask });
  const count = h("span", "pk-hc-count");
  const stopAll = iconButton(deps, "stopAll", words.running.stopAll, "pk-hc-red", () => pressKey(deps, "home:stop-all", { type: "stop-everything" }, render));
  shell.full.append(count, stopAll);
  const list = h("div", "pk-hc-rows");
  const status = h("div", "pk-hc-failed");
  shell.body.append(list, status);
  const draw = keyedRender(
    list,
    (reg) => {
      const snap = deps.snapshot();
      const out: HTMLElement[] = [];
      for (const row of runningRows(snap)) {
        const dot = h("i", `pk-hc-dot pk-hc-dot-${row.kind}`);
        if (row.color !== null) dot.style.setProperty("--pk-agent", row.color);
        dot.setAttribute("aria-hidden", "true");
        const title = h("bdi", "pk-hc-name");
        title.textContent = row.title;
        const line = h("span", "pk-hc-line");
        line.textContent = row.needs ? words.home.needsWord : row.detail;
        const el = h("div", "pk-hc-row", dot, h("span", "pk-hc-txt", title, line));
        el.dataset["warm"] = String(row.needs);
        if (row.needs && row.requestId !== null) {
          const id = row.requestId;
          const mark = iconButton(deps, "needs", fill(words.home.review, { name: row.agentName }), "pk-hc-mark", () => pressKey(deps, `home:show:${id}`, { type: "show-request", id }, render));
          el.append(reg(`show:${id}`, mark));
        } else if (row.jobId !== null) {
          const id = row.jobId;
          const stop = iconButton(deps, "stop", fill(words.rest.rows.stop, { name: row.title }), "", () => pressKey(deps, `home:stop:${id}`, { type: "stop-job", id }, render));
          if (deps.memory.pending.has(`home:stop:${id}`)) stop.setAttribute("aria-busy", "true");
          el.append(reg(`stop:${id}`, stop));
        }
        const open = deps.openDetail;
        if (open) {
          const sid = row.id;
          // The row opens the session's detail; its own buttons (review, stop) keep their own press.
          el.classList.add("pk-hc-open");
          el.tabIndex = 0;
          el.setAttribute("role", "button");
          el.setAttribute("aria-label", fill(words.home.openDetail, { name: row.title }));
          deps.own.listen(el, "click", (event) => {
            if (!(event.target as HTMLElement).closest("button")) open(sid);
          });
          deps.own.listen(el, "keydown", (event) => {
            const e = event as KeyboardEvent;
            if ((e.key === "Enter" || e.key === " ") && e.target === el) {
              e.preventDefault();
              open(sid);
            }
          });
        }
        out.push(el);
      }
      return out;
    },
    () => undefined,
  );
  const render = (): void => draw();
  return {
    el: shell.el,
    refresh() {
      const snap = deps.snapshot();
      const rows = runningRows(snap);
      shell.state(rows.length > 0 ? { kind: "full" } : { kind: "empty" }, words.running.empty);
      count.textContent = String(rows.length);
      const support = stopAllSupport(snap);
      stopAll.setAttribute("aria-disabled", String(!support.ok || deps.memory.pending.has("home:stop-all")));
      setTip(stopAll, support.ok || support.reason.text === "" ? words.running.stopAll : support.reason.text);
      if (rows.length > 0) draw();
      const failed = failedLine(deps, "home:stop") ?? failedLine(deps, "home:show");
      status.replaceChildren(...(failed !== null && rows.length > 0 ? [failed] : []));
    },
  };
}

// -------------------------------------------------------------- Questions

/** The card sits in a slot that folds: with no question it leaves and the column closes up. */
export function buildQuestions(deps: CardDeps): Card {
  const { words } = deps;
  const slot = h("div", "pk-hc-slot");
  const shell = cardShell(deps, { cls: "pk-hc-questions", title: words.running.questions });
  const count = h("span", "pk-hc-count");
  shell.full.append(count);
  const who = h("span", "pk-hc-asks");
  const text = h("span", "pk-hc-ask");
  const note = h("span", "pk-hc-line", words.home.answerHere);
  shell.body.append(who, text, note);
  slot.append(shell.el);
  const el = shell.el;
  let target = "";
  const open = (): void => {
    if (target !== "") pressKey(deps, `home:show:${target}`, { type: "show-request", id: target }, () => undefined);
  };
  deps.own.listen(el, "click", open);
  deps.own.listen(el, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.target !== el || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    e.stopPropagation();
    open();
  });
  return {
    el: slot,
    refresh() {
      const snap = deps.snapshot();
      const feed = snap.questions.feed;
      const list = feed.state === "live" ? snap.questions.questions : [];
      const first = list[0];
      target = first?.id ?? "";
      const state = cardState(feed, first !== undefined);
      shell.state(state, "");
      // With nothing to ask the whole card folds away; a feed that is down says so in its one line.
      slot.dataset["shut"] = String(state.kind === "empty");
      if (state.kind === "empty") el.setAttribute("inert", "");
      else el.removeAttribute("inert");
      if (first === undefined) {
        el.removeAttribute("role");
        el.removeAttribute("tabindex");
        return;
      }
      el.setAttribute("role", "button");
      el.tabIndex = 0;
      count.textContent = String(list.length);
      who.replaceChildren(...[fill(words.running.asks, { name: first.from.name.text })]);
      text.replaceChildren(labelNode(first.text));
      el.setAttribute("aria-label", fill(words.home.answerLabel, { name: first.from.name.text, text: first.text.text }));
    },
  };
}

// ----------------------------------------------------------- Capabilities

/** The list the menu and Settings share (caps.ts), as rows with their switches; past four rows the rest wait behind "+N more". */
export function buildCapabilities(deps: CardDeps): Card {
  const { words } = deps;
  const shell = cardShell(deps, { cls: "pk-hc-caps", title: words.rest.menu.caps });
  const count = h("span", "pk-hc-count");
  const settings = iconButton(deps, "shield", words.home.allPermissions, "", () => toSettings(deps));
  shell.full.append(count, settings);
  const rows = capList(deps.own, (request) => deps.ask(request), words.rest.caps);
  const { more } = capsShown(CAPS.length, CAPS_MAX);
  rows.buttons().forEach((button, i) => {
    if (i >= CAPS_MAX) button.hidden = true;
  });
  const extra = h("button", "pk-hc-more", fill(words.home.more, { count: `+${more}` }));
  extra.type = "button";
  extra.hidden = more === 0;
  deps.own.listen(extra, "click", () => toSettings(deps));
  shell.body.append(rows.node, extra);
  return {
    el: shell.el,
    refresh() {
      const snap = deps.snapshot();
      shell.state(snap.lights.feed.state === "unavailable" ? { kind: "down", words: snap.lights.feed.words } : { kind: "full" }, "");
      rows.sync(snap);
      const on = CAPS.filter((c) => capState(snap, c.id).kind === "on").length;
      count.textContent = fill(words.home.capsCount, { on, total: CAPS.length });
    },
  };
}

// ------------------------------------------------------------------- Talk

const NS = "http://www.w3.org/2000/svg";
const STRANDS = [
  ["pk-hc-strand-a", "M2 12C10 4 14 20 22 12C30 4 34 4 42 12C50 20 54 20 62 12"],
  ["pk-hc-strand-b", "M2 12C10 18 14 6 22 12C30 18 34 18 42 12C50 6 54 6 62 12"],
] as const;

/** The small wave of the Talk card: two still strands, as the prototype draws them. */
function smallWave(): SVGSVGElement {
  const el = document.createElementNS(NS, "svg");
  for (const [key, value] of Object.entries({ width: 64, height: 24, viewBox: "0 0 64 24", fill: "none", class: "pk-hc-wave", "aria-hidden": "true", focusable: "false" })) el.setAttribute(key, String(value));
  for (const [cls, d] of STRANDS) {
    const path = document.createElementNS(NS, "path");
    for (const [key, value] of Object.entries({ d, class: `pk-hc-strand ${cls}`, "stroke-width": 2, "stroke-linecap": "round" })) path.setAttribute(key, String(value));
    el.append(path);
  }
  return el;
}

/** "Say Hey Peika": the dog's head and the small wave. A click listens (only when the app gives a way to). */
export function buildTalk(deps: CardDeps): Card {
  const { words } = deps;
  const talk = deps.onTalk;
  const el = h(talk ? "button" : "div", "pk-hc pk-hc-reveal pk-hc-talk");
  if (talk) (el as HTMLButtonElement).type = "button";
  const layers = [h("span", "pk-hc-sh"), h("span", "pk-hc-fill")];
  for (const layer of layers) layer.setAttribute("aria-hidden", "true");
  const slot = h("span", "pk-hc-dog", miniDog(48, true).node);
  const text = h("span", "pk-hc-talk-text", h("span", "pk-hc-talk-title", words.home.hey), h("span", "pk-hc-line", words.home.heyNote));
  el.append(...layers, slot, text, smallWave());
  if (talk) {
    el.setAttribute("aria-label", words.home.hey);
    deps.own.listen(el, "click", () => talk());
  }
  return { el, refresh() {} };
}
