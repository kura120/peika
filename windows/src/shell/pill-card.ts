// The dictation pill of the plain theme: the dot, the voice as nine bars, a
// line of words and, hands-free, Cancel and Paste. It draws plain data and
// calls plain callbacks; the contract has nothing about dictation yet.
//
// No frame loop of its own: a level sets each bar's height once and CSS glides
// it. The only waits are the settle timeouts, each cleared when a new level
// comes, and the short wait that lets the card fade out. With `dog` on, the
// Koro dog (dog.ts) peeks over the card's top edge and plays a mood: he
// listens (his ears follow the voice), thinks, or is puzzled; his loop runs
// only while the card is shown and stops when it is hidden.

import { sizedDot } from "./closed";
import { h } from "./dom";
import { iconButton } from "./controls";
import { createDog, type Dog } from "./dog";
import type { Mood } from "./dog-moods";
import { createLoop } from "./loop";
import { Disposer } from "./dispose";
import type { DotState } from "./dot";
import { BARS, pushLevel, targets } from "./pill-levels";
import { dirOf, localeOf } from "./locale";
import { pillMessage } from "./pill-text";
import { shellWords, type Words } from "./words";

export interface PillActions {
  onCancel(): void;
  onPaste(): void;
}

export interface PillView {
  state: "listening" | "locked" | "working" | "cleaning" | "message" | "hidden";
  message: string;
  detail: string;
}

export interface PillCard {
  node: HTMLElement;
  show(view: PillView): void;
  level(value: number): void;
  dispose(): void;
}

/** No level for this long: the voice has stopped and the bars settle. */
const QUIET_AFTER_MS = 250;
const SETTLE_EVERY_MS = 90;
/** The card fades out this long (pill-card.css) before it is emptied. */
export const FADE_MS = 240;
/** A message longer than this (characters) fills three lines of the card. */
const LONG_MESSAGE = 70;

/** What the dog does for each state. A message that only informs is told; one that says something failed puzzles him. */
const INFORMS = new Set(["copied", "asheard", "elevated", "away"]);
function moodFor(view: PillView): Mood {
  switch (view.state) {
    case "listening":
    case "locked":
      return "listen";
    case "working":
    case "cleaning":
      return "think";
    case "message":
      return INFORMS.has(view.message) ? "tell" : "puzzled";
    default:
      return "rest";
  }
}

const DOT_FOR: Record<Exclude<PillView["state"], "hidden">, DotState> = {
  listening: "listening",
  locked: "listening",
  working: "thinking",
  cleaning: "thinking",
  message: "resting",
};

function caption(view: PillView, words: Words["pill"]): string {
  switch (view.state) {
    case "listening":
      return words.listening;
    case "locked":
      return words.handsFree;
    case "working":
      return words.working;
    case "cleaning":
      return view.message === "translate" ? words.translating : words.cleaning;
    case "message":
      return pillMessage(view.message, view.detail, words);
    default:
      return "";
  }
}

const hearsVoice = (state: PillView["state"]): boolean => state === "listening" || state === "locked";

export interface PillOptions {
  /** The language to draw in, such as "ar" or "pt-BR". Without it, or if it is not one of the ten, English. */
  locale?: string;
  /** Draw the Koro dog on the card's top edge instead of the dot: the Plain pill does. */
  dog?: boolean;
  /** Whether motion is reduced now (the dog is still then). Without it, the system's setting. */
  reducedMotion?: () => boolean;
}

export function drawPillCard(actions: PillActions, options: PillOptions = {}): PillCard {
  const locale = localeOf(options.locale);
  const text = shellWords(locale).pill;
  const owner = new Disposer();
  const node = h("div", "pk-pill-card pk-text");
  node.setAttribute("lang", locale);
  node.setAttribute("dir", dirOf(locale));
  node.dataset.state = "hidden";

  const bars = Array.from({ length: BARS }, () => h("i", "pk-pill-bar"));
  const barRow = h("div", "pk-pill-bars");
  barRow.setAttribute("aria-hidden", "true");
  barRow.append(...bars);
  const words = h("div", "pk-pill-caption");
  words.setAttribute("role", "status");
  words.setAttribute("aria-live", "polite");

  const reduced =
    options.reducedMotion ?? ((): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const dog: Dog | null = options.dog ? createDog({ own: owner, loop: createLoop({ own: owner, reduced }) }) : null;
  if (dog) dog.node.setAttribute("aria-hidden", "true");
  let cancelClear: (() => void) | undefined;

  let current: PillView["state"] = "hidden";
  let history: number[] = [];
  let part = owner.child();
  let cancelSettle: (() => void) | undefined;

  const paint = (): void => {
    targets(history).forEach((value, i) => {
      bars[i]!.style.transform = `scaleY(${value})`;
    });
  };
  const stopSettle = (): void => {
    cancelSettle?.();
    cancelSettle = undefined;
  };
  /** Pushes a zero level, then again after each wait until every bar is at rest. */
  const settle = (): void => {
    cancelSettle = undefined;
    history = pushLevel(history, 0);
    paint();
    if (history.some((v) => v > 0)) cancelSettle = owner.timeout(settle, SETTLE_EVERY_MS);
  };

  function show(view: PillView): void {
    const wasHearing = hearsVoice(current);
    current = view.state;
    node.dataset.state = view.state;
    part.dispose();
    part = owner.child();
    stopSettle();
    cancelClear?.();
    cancelClear = undefined;
    if (view.state === "hidden") {
      history = [];
      node.classList.remove("is-on");
      // He ducks while the card fades, then the card is emptied.
      dog?.feel("rest");
      dog?.set(false);
      cancelClear = owner.timeout(() => {
        cancelClear = undefined;
        node.replaceChildren();
      }, FADE_MS);
      return;
    }
    if (!hearsVoice(view.state) || !wasHearing) history = [];
    paint();
    words.textContent = caption(view, text);
    words.classList.toggle("is-pulsing", view.state === "working" || view.state === "cleaning");

    const dotBox = h("span", "pk-pill-dot");
    dotBox.append(sizedDot(DOT_FOR[view.state], 10));
    const middle = h("div", "pk-pill-middle");
    if (hearsVoice(view.state)) middle.append(barRow);
    middle.append(words);
    node.replaceChildren(...(dog ? [dog.node] : [dotBox]), middle);
    if (dog) {
      // A long message makes the card tall, and he would not fit in the window above it: he stays down for it.
      dog.set(view.state !== "message" || (words.textContent ?? "").length <= LONG_MESSAGE);
      dog.feel(moodFor(view), `${view.state}:${view.message}`);
    }

    if (view.state === "locked") {
      const press = (control: HTMLButtonElement, run: () => void): HTMLButtonElement => {
        // Pressed without taking the keyboard from the window being typed in.
        part.listen(control, "pointerdown", (event) => event.preventDefault());
        part.listen(control, "click", run);
        return control;
      };
      const cancel = press(iconButton("x", text.cancel), () => actions.onCancel());
      const paste = press(iconButton("ok", text.paste), () => actions.onPaste());
      cancel.classList.add("pk-pill-btn");
      paste.classList.add("pk-pill-btn");
      paste.classList.add("pk-pill-primary");
      cancel.title = text.cancel;
      paste.title = text.paste;
      const row = h("div", "pk-pill-actions");
      row.append(cancel, paste);
      node.append(row);
    }
    node.classList.add("is-on");
  }

  function level(value: number): void {
    if (!hearsVoice(current)) return;
    history = pushLevel(history, value);
    paint();
    stopSettle();
    cancelSettle = owner.timeout(settle, QUIET_AFTER_MS);
    dog?.level(value);
  }

  return { node, show, level, dispose: () => owner.dispose() };
}
