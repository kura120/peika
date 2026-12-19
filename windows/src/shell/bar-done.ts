// Done (9:430, its answer laid out again since): what you asked, small, on the
// first line; under it, in a card of its own, who answered and the answer, the
// brightest and largest text of the box (or the timer it started, with its
// ring); Copy, Ask a follow-up, Undo when there is one; Close, which shows its
// key (Esc, taken by the bar); and a fold that takes the box away after `prefs.foldAfter` seconds. The fold is
// held while the pointer is over the box or the keyboard's focus is in it, and
// runs on from where it stood. It is one timeout and one CSS animation that
// pauses with it; the line "Folds away in N s" and a timer's time move with the
// one ticker. Once folded nothing runs. Copy writes the answer with the
// clipboard, on the click only; Undo is the `undo` ask.

import type { Snapshot, ThemeHost, TimerItem, TurnAnswer } from "../contract/index";
import { clockTime, formatLeft } from "./bar-model";
import type { Ticker } from "./bar-ticker";
import { h, type BarWords } from "./bar-dom";
import { foldFor, foldHold, foldLeft, foldResume, foldScale, foldSeconds, foldStart, moreFor, ringLength, type Fold } from "./bar-voice-model";
import { timerRing } from "./bar-voice-draw";
import { cue } from "./cues";
import type { Disposer } from "./dispose";
import { fill } from "./locale";
import { renderMarkdown } from "./markdown";
import { restIcon } from "./rest-icons";
import { setTip } from "./tip";

export interface DoneDeps {
  readonly own: Disposer;
  readonly words: BarWords;
  readonly locale: string;
  readonly now: () => number;
  readonly ticker: Ticker;
  readonly ask: ThemeHost["ask"];
  readonly uid: number;
  /** The fold ran out: the box folds away. */
  readonly fold: () => void;
  /** Close: the box goes now, as with Esc. */
  readonly close: () => void;
  /** Ask a follow-up: the box folds and the bar takes the question. */
  readonly followUp: (about: string) => void;
  /** All timers: Home. */
  readonly openHome: () => void;
  /** Whether motion is reduced now. */
  readonly reduced: () => boolean;
}

export interface DoneView {
  readonly node: HTMLElement;
  /** Draws the answer of the turn. `entering`: the pane has just come, so the fold starts. */
  show(snap: Snapshot, entering: boolean): void;
  /** How many px the box grows for the answer on show. */
  more(): number;
  /** The pointer is over the box, or the keyboard's focus is in it: the fold waits. */
  hold(by: "hover" | "focus", on: boolean): void;
  /** The pane left: the fold, the ticker and Copy's word stop. */
  leave(): void;
  /** For tests: how long the fold has left, and whether it is held. */
  fold(): { readonly left: number; readonly held: boolean } | null;
}

/** "Copied" shows this long (the prototype's 1.4 s). */
const COPIED_MS = 1400;

export function buildDone(deps: DoneDeps): DoneView {
  const { own, words, now } = deps;
  const v = words.voice;
  const head = h("div", "pk-done-head");
  const ring = timerRing();
  const timerName = h("div", "pk-done-name");
  const timerLeft = h("div", "pk-done-left");
  const timerStop = h("button", "pk-ask-ib pk-done-stop", restIcon("stop"));
  timerStop.type = "button";
  const by = h("span", "pk-done-by");
  const title = h("q", "pk-done-title");
  const asked = h("div", "pk-done-asked", by, title);
  const icon = h("span", "pk-done-icon");
  icon.setAttribute("aria-hidden", "true");
  const whoText = h("span", "pk-done-whot");
  const who = h("div", "pk-done-who", icon, whoText);
  const sub = h("div", "pk-done-sub");
  const card = h("div", "pk-done-card", ring.svg, timerName, timerLeft, timerStop, who, sub);
  const closeButton = h("button", "pk-ask-btn pk-lbtn pk-done-close", v.close, h("kbd", "pk-kbd pk-kbd-sm", "Esc"));
  closeButton.type = "button";
  closeButton.setAttribute("aria-keyshortcuts", "Escape");
  const pill = (text: string): HTMLButtonElement => {
    const button = h("button", "pk-ask-btn", text);
    button.type = "button";
    return button;
  };
  const followButton = pill(v.followUp);
  const copyButton = pill(v.copy);
  const undoButton = pill(v.undo);
  const timersButton = pill(v.allTimers);
  const acts = h("div", "pk-done-acts", undoButton, timersButton, followButton, copyButton);
  const foldText = h("div", "pk-done-fold");
  const fillBar = h("i", "pk-done-fill");
  const track = h("div", "pk-done-track", fillBar);
  track.setAttribute("aria-hidden", "true");
  const node = h("div", "pk-ask-pane pk-done", head, asked, closeButton, card, acts, foldText, track);
  node.dataset["pane"] = "done";

  let answer: TurnAnswer | null = null;
  let said = "";
  let timer: TimerItem | null = null;
  let fold: Fold | null = null;
  let endFold: (() => void) | null = null;
  let release: (() => void) | null = null;
  let copied: (() => void) | null = null;
  let runs = 0;
  const held = { hover: false, focus: false };
  const isHeld = (): boolean => held.hover || held.focus;

  /** The line under the actions, and the track where the fold stands. */
  const drawFold = (at: number): void => {
    if (fold === null) return;
    foldText.textContent = isHeld() ? v.kept : fill(v.foldsIn, { n: foldSeconds(fold, at) });
    node.dataset["held"] = String(isHeld());
    // Where the fill stands, for reduced motion (it moves once a second); with motion an animation runs it, paused while held.
    node.style.setProperty("--pk-fold-now", foldScale(fold, at).toFixed(4));
  };

  const drawTimer = (at: number): void => {
    if (timer === null) return;
    timerLeft.textContent = fill(v.timerLeft, { left: formatLeft(Math.max(at, timer.endsAt), at), time: clockTime(timer.endsAt, deps.locale) });
    ring.arc.setAttribute("stroke-dasharray", `${ringLength(Math.max(0, timer.endsAt - at) / Math.max(1, timer.total * 1000)).toFixed(2)} 100`);
  };

  /** The answer: one line, or, when it takes more, its Markdown in a card that grows and then scrolls. */
  let drawn = "";
  let more = 0;
  const drawText = (text: string): void => {
    if (text === drawn) return;
    drawn = text;
    more = moreFor(text);
    node.dataset["long"] = String(more > 0);
    sub.scrollTop = 0;
    if (more === 0) {
      sub.textContent = text;
      sub.removeAttribute("tabindex");
      return;
    }
    // The keyboard scrolls it too.
    sub.tabIndex = 0;
    sub.replaceChildren(renderMarkdown(text, { cutNote: "…", copyButton: () => h("span"), linkTip: (link, href) => setTip(link, href, false) }));
  };

  const tick = (at: number): void => {
    drawFold(at);
    drawTimer(at);
  };

  const armEnd = (): void => {
    endFold?.();
    endFold = null;
    if (fold === null || fold.since === null) return;
    endFold = own.timeout(() => {
      endFold = null;
      deps.fold();
    }, Math.max(0, foldLeft(fold, now())));
  };

  const start = (seconds: number): void => {
    held.hover = node.parentElement?.matches?.(":hover") === true;
    const at = now();
    fold = foldStart(seconds * 1000, at, isHeld());
    node.style.setProperty("--pk-fold-start", foldScale(fold, at).toFixed(4));
    node.style.setProperty("--pk-fold-ms", `${Math.round(fold.total)}ms`);
    runs += 1;
    // A new name restarts the animation from the start of its track.
    node.dataset["run"] = runs % 2 === 0 ? "b" : "a";
    node.dataset["in"] = "true";
    release?.();
    release = deps.ticker.retain(tick);
    armEnd();
    tick(now());
  };

  const stopAll = (): void => {
    endFold?.();
    endFold = null;
    release?.();
    release = null;
    copied?.();
    copied = null;
    fold = null;
    delete node.dataset["in"];
    delete node.dataset["run"];
  };

  own.listen(copyButton, "click", () => {
    if (answer === null) return;
    // The answer itself; the line above it is Peika's own, and is copied only when there is nothing else.
    const text = answer.text.text === "" ? answer.line.text : answer.text.text;
    const shown = (): void => {
      copyButton.textContent = v.copied;
      copied?.();
      copied = own.timeout(() => {
        copied = null;
        copyButton.textContent = v.copy;
      }, COPIED_MS);
    };
    const clip = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (clip && typeof clip.writeText === "function") clip.writeText(text).then(shown, () => {});
  });
  own.listen(undoButton, "click", () => {
    if (answer?.undo) {
      cue("answer");
      deps.ask({ type: "undo", entryId: answer.undo }).then(undefined, () => {});
    }
  });
  own.listen(closeButton, "click", () => deps.close());
  own.listen(timersButton, "click", () => deps.openHome());
  own.listen(followButton, "click", () => deps.followUp(said));
  own.listen(timerStop, "click", () => {
    if (timer !== null) deps.ask({ type: "stop-timer", id: timer.id }).then(undefined, () => {});
  });

  return {
    node,
    show(snap, entering) {
      const turn = snap.turn;
      answer = turn.feed.state === "live" ? turn.answer : null;
      said = turn.feed.state === "live" && turn.said !== null ? turn.said.text.text : "";
      const timerId = answer?.timerId ?? null;
      timer = timerId === null || snap.timers.feed.state !== "live" ? null : (snap.timers.items.find((one) => one.id === timerId) ?? null);
      const line = answer?.line.text ?? "";
      const text = answer !== null && answer.text.text !== line ? answer.text.text : "";
      const question = timer === null && said !== "";
      head.textContent = line;
      head.hidden = question;
      asked.hidden = !question;
      node.dataset["kind"] = timer !== null ? "timer" : "answer";
      node.dataset["failed"] = String(turn.steps.some((step) => step.state === "failed"));
      // The timer: its ring, name and time, and Stop. The answer: the question on the first line, then who answered over the answer.
      timerName.textContent = timer?.name.text ?? "";
      if (timer !== null) setTip(timerStop, fill(v.stopTimer, { name: timer.name.text }));
      const away = turn.feed.state === "live" && turn.goesTo !== null && turn.goesTo.kind !== "here";
      icon.replaceChildren(restIcon(away ? "chat" : "sparkle", 14));
      by.textContent = turn.said?.by === "voice" ? v.youSaid : turn.said?.by === "typed" ? v.youTyped : v.youAsked;
      title.textContent = said;
      // With no text of its own, Peika's line is the answer.
      who.hidden = !question || text === "";
      whoText.textContent = line;
      drawText(text !== "" ? text : question ? line : "");
      undoButton.hidden = !answer?.undo;
      timersButton.hidden = timer === null;
      followButton.hidden = timer !== null || said === "";
      copyButton.hidden = timer !== null;
      if (entering && answer !== null) start(foldFor(snap.prefs.feed.state === "live" ? snap.prefs.foldAfter : 6, sub.hidden ? "" : drawn));
      else tick(now());
    },
    more: () => more,
    hold(by, on) {
      if (held[by] === on) return;
      const was = isHeld();
      held[by] = on;
      if (fold === null) return;
      const at = now();
      if (!was && isHeld()) fold = foldHold(fold, at);
      else if (was && !isHeld()) fold = foldResume(fold, at);
      armEnd();
      drawFold(at);
    },
    leave() {
      stopAll();
      held.hover = false;
      held.focus = false;
    },
    fold: () => (fold === null ? null : { left: foldLeft(fold, now()), held: fold.since === null }),
  };
}
