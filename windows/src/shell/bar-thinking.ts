// Thinking (9:296): what was said or typed, each step as it happens (a check,
// a turning ring or a dashed ring), where the ask goes (here, or the agent it
// is sent to) and Stop. The steps are the contract's, in its order: a row is
// added at the end and never moves up. Only a step at work moves: its ring
// turns and a light passes along its words, through custom properties set by
// the one loop, and the loop stops as soon as no step works.

import type { Snapshot, TurnState } from "../contract/index";
import { rosetteFor } from "./bar-model";
import { h, type BarWords } from "./bar-dom";
import { shownSteps, stepLook, type StepLook } from "./bar-voice-model";
import { stepDone, stepFailed, stepWait, stepWork } from "./bar-voice-draw";
import type { Disposer } from "./dispose";
import { agentMark } from "./glass-parts";
import { fill } from "./locale";
import type { Loop } from "./loop";
import { restIcon } from "./rest-icons";
import { setTip } from "./tip";

export interface ThinkingDeps {
  readonly own: Disposer;
  readonly words: BarWords;
  readonly loop: Loop;
  /** Stop pressed: the box asks to stop the turn (or the voice). */
  readonly stop: () => void;
}

export interface ThinkingView {
  readonly node: HTMLElement;
  readonly stopButton: HTMLButtonElement;
  /** Draws the snapshot; `live` when the pane is on show (a step that ticks pops). */
  show(snap: Snapshot, live: boolean): void;
  /** The pane left: nothing turns. */
  leave(): void;
  /** The box's height for the steps on show. */
  height(): number;
  motionChanged(): void;
  /** Whether its loop runs, for tests. */
  turning(): boolean;
}

interface Row {
  readonly node: HTMLElement;
  readonly text: HTMLElement;
  look: StepLook | null;
}

/** One turn of a working step's ring, and one pass of the light along its words (the prototype's 900 ms and 1.6 s). */
const SPIN_MS = 900;
const SHINE_MS = 1600;

/** What the user said, by voice, typed or not known, from the turn or (with no turn) from the voice. */
const saidOf = (snap: Snapshot): { readonly text: string; readonly by: "voice" | "typed" | "unknown" } | null => {
  const turn = snap.turn;
  if (turn.feed.state === "live" && turn.said !== null) return { text: turn.said.text.text, by: turn.said.by };
  const words = snap.voice.feed.state === "live" ? snap.voice.words : null;
  return words === null ? null : { text: words.text.text, by: "voice" };
};

/** Where the ask goes, from the turn; a voice that thinks with no turn thinks here. */
const goesOf = (turn: TurnState): TurnState["goesTo"] => (turn.feed.state === "live" ? turn.goesTo : null);

export function buildThinking(deps: ThinkingDeps): ThinkingView {
  const { own, words, loop } = deps;
  const v = words.voice;
  const label = h("div", "pk-think-label");
  const quote = h("q", "pk-think-quote");
  const rule = h("i", "pk-think-rule");
  const list = h("div", "pk-think-steps");
  list.setAttribute("role", "list");
  list.setAttribute("aria-label", v.steps);
  const mark = h("span", "pk-think-mark");
  const whereText = h("span", "pk-think-where-text");
  const where = h("div", "pk-think-where", mark, whereText);
  const stopButton = h("button", "pk-ask-ib pk-think-stop", restIcon("stop"));
  stopButton.type = "button";
  const node = h("div", "pk-ask-pane pk-think", label, quote, rule, list, where, stopButton);
  node.dataset["pane"] = "thinking";
  own.listen(stopButton, "click", () => deps.stop());

  const rows = new Map<string, Row>();
  let turnId: string | null = null;
  let stopTurning: (() => void) | null = null;
  let markFor = "";

  const turning = (): boolean => [...rows.values()].some((row) => row.node.isConnected && row.look === "work");

  /** The ring turns and the light passes while a step works, and motion is allowed; else nothing runs. */
  const syncTurn = (): void => {
    const want = turning() && !loop.reduced() && node.dataset["on"] === "true";
    if (want && stopTurning === null) {
      let start = -1;
      stopTurning = loop.want((now) => {
        if (start < 0) start = now;
        const t = now - start;
        node.style.setProperty("--pk-spin", `${((t % SPIN_MS) / SPIN_MS) * 360}deg`);
        node.style.setProperty("--pk-shine", `${100 - ((t % SHINE_MS) / SHINE_MS) * 150}%`);
        const again = turning() && !loop.reduced() && node.dataset["on"] === "true";
        if (!again) stopTurning = null;
        return again;
      });
    } else if (!want && stopTurning !== null) {
      stopTurning();
      stopTurning = null;
    }
  };

  const rowFor = (id: string): Row => {
    const known = rows.get(id);
    if (known) return known;
    const marks = h("span", "pk-step-ico", stepDone(), stepWork(), stepWait(), stepFailed());
    const text = h("span", "pk-step-text");
    const row = { node: h("div", "pk-step", marks, text), text, look: null };
    row.node.setAttribute("role", "listitem");
    rows.set(id, row);
    return row;
  };

  return {
    node,
    stopButton,
    // 98 to the first step, 29 a step (the words and the mark), 51 under them (bar-voice.css).
    height: () => 149 + 29 * Math.max(1, list.children.length),
    show(snap, live) {
      const turn = snap.turn;
      const said = saidOf(snap);
      label.textContent = said === null ? "" : said.by === "voice" ? v.youSaid : said.by === "typed" ? v.youTyped : v.youAsked;
      quote.textContent = said?.text ?? "";
      quote.hidden = said === null;
      // A new turn starts a new list.
      const id = turn.feed.state === "live" ? turn.id : null;
      if (id !== turnId) {
        turnId = id;
        rows.clear();
        list.replaceChildren();
      }
      const steps = turn.feed.state === "live" ? shownSteps(turn.steps) : [];
      const kept = new Set(steps.map((step) => step.id));
      for (const [key, row] of rows) if (!kept.has(key)) row.node.remove();
      steps.forEach((step, at) => {
        const row = rowFor(step.id);
        const look = stepLook(step);
        if (row.node.parentNode !== list || list.children[at] !== row.node) list.insertBefore(row.node, list.children[at] ?? null);
        // A step shows in the order it comes; a new one rises in, a check pops (once, as it happens).
        if (row.look === null && live) row.node.dataset["arrive"] = "true";
        if (look === "done" && row.look !== null && row.look !== "done" && live) row.node.dataset["pop"] = "true";
        row.look = look;
        row.node.dataset["look"] = look;
        row.node.dataset["at"] = String(at);
        if (row.text.textContent !== step.label.text) row.text.textContent = step.label.text;
      });
      // Where it goes: here, or the agent (with its mark) it is sent to.
      const goes = goesOf(turn);
      const away = goes !== null && goes.kind !== "here" ? goes : null;
      where.dataset["away"] = String(away !== null);
      whereText.textContent = away === null ? v.here : fill(v.sendingTo, { name: away.name.text });
      const kind = away === null ? "" : rosetteFor(away.id);
      if (kind !== markFor) {
        markFor = kind;
        mark.replaceChildren(...(away === null ? [] : [agentMark(kind)]));
      }
      setTip(stopButton, away === null ? v.stopHere : fill(v.stopTo, { name: away.name.text }));
      const canStop = (turn.feed.state === "live" && turn.id !== null && turn.stop.ok) || (snap.voice.feed.state === "live" && snap.voice.state === "thinking" && snap.voice.stop.ok);
      stopButton.disabled = !canStop;
      syncTurn();
    },
    leave() {
      syncTurn();
    },
    motionChanged: () => syncTurn(),
    turning: () => stopTurning !== null,
  };
}
