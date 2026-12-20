// One ask, by voice or typed, in the Peika glass look: the frame of the resting
// bar opens downwards and holds one box that shows Listening (8:307), Thinking (9:296)
// or Done (9:430), and folds back into the bar when it is over. Everything is
// read from the snapshot (`voice` and `turn`) and asked through `host.ask`.
// The box never ends or sends a turn on its own clock: only Enter, a click, or
// the pause the voice reports (`voice.sending`) do. Copy uses the clipboard on
// the click; Undo is the `undo` ask.
//
// Frames come only from the one loop (loop.ts): the wave while the voice's
// level moves, a working step's ring while it works, the box's fold once.
// Done's fold is one timeout and one CSS animation; then nothing runs.

import type { Snapshot, ThemeHost, ThemeStreams, VoiceState } from "../contract/index";
import type { Ticker } from "./bar-ticker";
import { h, type BarWords } from "./bar-dom";
import { buildDone } from "./bar-done";
import { buildQuestion } from "./bar-question";
import { buildThinking } from "./bar-thinking";
import { askFace, follow, HEARD_LINE, HEARD_LINES, heardHeight, heardNothing, QUIET_LEVEL, sameStart, sendLeft, splitWords, WAVE, WAVE_STEP, wavePath, wordRuns, type Face, type Foot } from "./bar-voice-model";
import { countRing, wavePicture } from "./bar-voice-draw";
import { cue } from "./cues";
import type { Disposer } from "./dispose";
import { createLoop, easeOut, linear } from "./loop";
import type { Mood } from "./dog-moods";
import { createTips } from "./tip";

/** For a development page: what each picture of the wave costs. */
export interface VoiceDev {
  onFrame?: (ms: number, count: number) => void;
  /** Kept for the older preview page; the box has no threads. */
  threads?: number;
}

export interface AskDeps {
  readonly own: Disposer;
  readonly snapshot: () => Snapshot;
  readonly ask: ThemeHost["ask"];
  readonly streams: ThemeStreams;
  /** How loud the voice is, yours or Peika's own: for the dog. */
  readonly loudness: (level: number) => void;
  readonly words: BarWords;
  readonly locale: string;
  readonly now: () => number;
  readonly ticker: Ticker;
  readonly theme: HTMLElement;
  /** The one frame the box is put into (bar-rest.ts): it is told the face and the heights, and changes its size. */
  readonly frame: HTMLElement;
  readonly uid: number;
  /** Talk again (Try again, V): the app opens the microphone; the box sends nothing. Without it there is no Try again. */
  readonly onTalk?: (() => void) | undefined;
  /** Esc for the answer while another program has the keyboard (BarOptions). */
  readonly holdEsc?: ((on: boolean) => Promise<boolean>) | undefined;
  /** The window is put away: no key is held for what nobody sees. */
  readonly away: () => boolean;
  readonly openHome: () => void;
  /** Ask a follow-up: the resting bar takes the question. */
  readonly followUp: (about: string) => void;
  /** The box came, went or changed its size: the bar places it and tells Peika its press areas. */
  readonly changed: () => void;
  readonly dev?: VoiceDev | undefined;
  /** Tests: a clock for the frame loop. */
  readonly clock?: () => number;
}

/** What the dog does, and what for. */
export interface DogMood {
  readonly mood: Mood;
  readonly key: string;
}

export interface AskView {
  /** The box, without a glass of its own: in the frame while it is up. */
  readonly stage: HTMLElement;
  /** Whether the box is on show (folding away counts). */
  up(): boolean;
  face(): Face;
  foot(): Foot;
  /** The snapshot changed. */
  refresh(): void;
  motionChanged(): void;
  /** Whether Esc is the box's. */
  escStops(): boolean;
  esc(): void;
  closeAnswer(): void;
  awayChanged(): void;
  /** Enter: sends what was heard in the pause after speech. Returns whether it was the box's. */
  enter(): boolean;
  /** V: Try again when nothing was heard. Returns whether it was the box's. */
  talk(): boolean;
  hasFocus(): boolean;
  /** What the dog on the frame's edge does for this ask; `key` is new when he does it anew. */
  mood(): DogMood;
  /** What a click on him does, when that is the box's: he stops the listening, or tries again. Null: it is the bar's. */
  dogTip(): string | null;
  /** The click on him. Returns whether it was the box's. */
  dogClick(): boolean;
  readonly dev: {
    frames(): number;
    pending(): boolean;
    fold(): { readonly left: number; readonly held: boolean } | null;
    turning(): boolean;
  };
}

/** The box folds back into the bar (the prototype's fold of a big change). */
const FOLD_MS = 340;
const LEVEL_UP = 45;
const LEVEL_DOWN = 130;
/** A click on a button of the box also gives it the keyboard: the keys are named once the click has done its work. */
const FOCUS_MS = 250;
/** The voice says nothing for this long: the wave may settle. */
const SILENT_MS = 200;

export function createAsk(deps: AskDeps): AskView {
  const { own, words, theme, frame } = deps;
  const v = words.voice;
  const reduced = (): boolean => theme.dataset["motion"] === "reduced";
  const loop = createLoop({ own, reduced, ...(deps.clock ? { clock: deps.clock } : {}) });

  // ------------------------------------------------------------- the box
  const box = h("div", "pk-ask");
  const faceIs = (f: Face): void => {
    box.dataset["face"] = f;
    frame.dataset["face"] = f;
  };
  faceIs("rest");
  box.setAttribute("role", "region");
  const tips = createTips(own, box);

  let mounted = false;
  let folding: (() => void) | null = null;
  let face: Face = "rest";
  let foot: Foot = "listen";
  let missed = false;
  let folded: string | null = null;
  let voiceBefore: VoiceState | null = null;

  // ------------------------------------------------------------- Listening
  const line = h("div", "pk-said-line");
  const said = h("div", "pk-said", line);
  said.setAttribute("aria-live", "polite");
  const missText = h("div", "pk-said-miss", v.missed);
  const wave = wavePicture();
  const stopHint = h("span", "pk-lfoot-hint", v.sayStop);
  const stopKey = h("kbd", "pk-kbd", "Esc");
  const footListen = h("div", "pk-lfoot pk-lfoot-listen", h("span", "pk-lfoot-live", v.listening), h("span", "pk-lfoot-dot", "·"), stopHint, stopKey);
  const count = countRing(14);
  const sendNow = h("button", "pk-lnk", v.sendNow);
  sendNow.type = "button";
  const cancel = h("button", "pk-ask-btn pk-lbtn", v.cancel, h("kbd", "pk-kbd pk-kbd-sm", "Esc"));
  cancel.type = "button";
  const footSend = h("div", "pk-lfoot pk-lfoot-send", count.svg, h("span", "pk-lfoot-live", v.sending), h("span", "pk-lfoot-dot", "·"), sendNow, cancel);
  const tryKey = h("kbd", "pk-kbd pk-kbd-sm", "V");
  const tryAgain = h("button", "pk-ask-btn pk-lbtn", v.tryAgain, tryKey);
  tryAgain.type = "button";
  const missHint = h("span", "pk-lfoot-hint", v.orPress);
  const missKey = h("kbd", "pk-kbd", "Esc");
  const footMiss = h("div", "pk-lfoot pk-lfoot-miss", tryAgain, missHint, missKey);
  const listening = h("div", "pk-ask-pane pk-listen", said, missText, wave.svg, footListen, footSend, footMiss);
  listening.dataset["pane"] = "listening";

  /** Said "OK Peika", the box is up while another app has the keyboard: its keys are named only when they reach it. */
  let escWanted = false;
  let escHeld = false;
  /** An answer is up and the keyboard is elsewhere: Esc is taken for it, and given back as it goes. */
  const wantEsc = (on: boolean): void => {
    if (on === escWanted || deps.holdEsc === undefined) return;
    escWanted = on;
    const named = (held: boolean): void => {
      if (own.disposed || escWanted !== on) return;
      escHeld = held;
      syncKeys();
    };
    deps.holdEsc(on).then(named, () => named(false));
  };
  own.add(() => wantEsc(false));
  const syncKeys = (): void => {
    // The click that closes it gives it the keyboard too: the button does not change under the pointer.
    if (folding !== null) return;
    const here = typeof document.hasFocus !== "function" || document.hasFocus();
    stopHint.textContent = here ? v.sayStop : v.sayStopOrPress;
    for (const one of [stopKey, tryKey, missHint, missKey]) one.hidden = !here;
    const answer = mounted && face === "done";
    wantEsc(answer && !here && !deps.away());
    box.dataset["keys"] = String(here || (answer && escHeld));
  };
  own.listen(window, "focus", () => own.timeout(syncKeys, FOCUS_MS));
  own.listen(window, "blur", syncKeys);

  // ------------------------------------------------------------- Question, Thinking, Done
  const question = buildQuestion({ own, words, ask: deps.ask, cancel: () => tell({ type: "voice-stop" }) });
  const thinking = buildThinking({ own, words, loop, stop: () => stopTurn() });
  const done = buildDone({
    own,
    words,
    locale: deps.locale,
    now: deps.now,
    ticker: deps.ticker,
    ask: deps.ask,
    uid: deps.uid,
    fold: () => foldNow(),
    close: () => closeDone(),
    followUp: (about) => {
      deps.followUp(about);
      foldNow();
    },
    openHome: () => {
      foldNow();
      deps.openHome();
    },
    reduced,
  });
  box.append(listening, question.node, thinking.node, done.node);
  own.add(() => {
    box.remove();
  });

  const tell = (request: Parameters<ThemeHost["ask"]>[0]): void => {
    deps.ask(request).then(undefined, () => {});
  };

  // ------------------------------------------------------------- the words
  let shown: string[] = [];
  let spans: HTMLElement[] = [];
  let glide: (() => void) | null = null;
  let lines = 1;

  /** The box is as tall as the words heard; within one ask it only grows, so words heard again differently do not make it jump. */
  const growFor = (words: number): void => {
    const now = words === 0 ? 1 : Math.max(1, Math.round((line.offsetHeight || 0) / HEARD_LINE));
    lines = words === 0 ? 1 : Math.max(lines, now);
    said.dataset["full"] = String(lines > HEARD_LINES);
    frame.style.setProperty("--pk-l-h", `${heardHeight(lines)}px`);
  };

  /** The words as heard: the newest settle in, the last few stay pale until confirmed. */
  const drawWords = (voice: VoiceState): void => {
    const heard = voice.words !== null && voice.words.by !== "peika" ? voice.words : null;
    const next = heard === null ? [] : splitWords(heard.text.text);
    const keep = sameStart(shown, next);
    const moving = keep > 0 && next.length > keep && !reduced() && face === "listening";
    const before = moving ? spans.slice(0, keep).map((span) => span.getBoundingClientRect()) : [];
    // What changed is drawn again; the start that is the same stays as it is.
    for (const span of spans.slice(keep)) {
      const gap = span.previousSibling;
      if (gap && gap.nodeType === 3) gap.remove();
      span.remove();
    }
    spans = spans.slice(0, keep);
    for (let at = keep; at < next.length; at += 1) {
      const span = h("span", "pk-word", next[at] ?? "");
      if (face === "listening") span.dataset["arrive"] = "true";
      if (at > 0) line.append(" ");
      line.append(span);
      spans.push(span);
    }
    shown = next;
    const runs = wordRuns(heard?.text.text ?? "", heard?.final === true);
    spans.forEach((span, at) => (span.dataset["firm"] = String(runs[at]?.firm === true)));
    growFor(next.length);
    // The words already there glide to their new places as a new one joins (FLIP).
    if (!moving) return;
    const shifts = before.map((was, at) => {
      const span = spans[at];
      const now = span?.getBoundingClientRect();
      return span && now ? { span, dx: was.left - now.left, dy: was.top - now.top } : null;
    });
    const live = shifts.filter((one): one is { span: HTMLElement; dx: number; dy: number } => one !== null && (Math.abs(one.dx) >= 0.2 || Math.abs(one.dy) >= 0.2));
    if (live.length === 0) return;
    glide?.();
    for (const one of live) {
      one.span.style.setProperty("--pk-dx", `${one.dx.toFixed(2)}px`);
      one.span.style.setProperty("--pk-dy", `${one.dy.toFixed(2)}px`);
    }
    const down = live.some((one) => Math.abs(one.dy) >= 0.2);
    glide = loop.tween(
      down ? 380 : 300,
      (k) => {
        for (const one of live) one.span.style.setProperty("--pk-glide", (1 - k).toFixed(4));
      },
      easeOut,
      () => {
        glide = null;
        for (const one of live) for (const name of ["--pk-dx", "--pk-dy", "--pk-glide"]) one.span.style.removeProperty(name);
      },
    );
  };

  // ------------------------------------------------------------- the wave
  let goal = 0;
  let level = 0;
  /** The level at each step back, the newest first: what the bars show from the middle outwards. */
  const past: number[] = new Array<number>(WAVE.half + 1).fill(0);
  let heardAt = -Infinity;
  let part = 0;
  let stopWave: (() => void) | null = null;
  let leaveLevel: (() => void) | null = null;
  const clockNow = (): number => (deps.clock ? deps.clock() : typeof performance !== "undefined" ? performance.now() : Date.now());

  const drawStill = (k: number): void => wave.bars.setAttribute("d", wavePath(past.map(() => k), k, 0));

  const waveTick = (_now: number, dt: number): boolean => {
    if (!mounted || face !== "listening" || reduced()) {
      stopWave = null;
      return false;
    }
    const started = clockNow();
    // In the pause, with nothing heard, or with no sample for a while, it runs down.
    const silent = foot !== "listen" || clockNow() - heardAt > SILENT_MS;
    level = follow(level, silent ? 0 : goal, dt, LEVEL_UP, LEVEL_DOWN);
    part += dt / WAVE_STEP;
    for (; part >= 1; part -= 1) {
      past.pop();
      past.unshift(level);
    }
    wave.bars.setAttribute("d", wavePath(past, level, part));
    deps.dev?.onFrame?.(clockNow() - started, 1);
    // The voice keeps it moving; once it is silent and the wave has settled, it stops until the next sample.
    const settled = level < QUIET_LEVEL && past.every((one) => one < QUIET_LEVEL);
    if (silent && settled) {
      drawStill(0);
      stopWave = null;
      return false;
    }
    return true;
  };

  const wakeWave = (): void => {
    if (!mounted || face !== "listening") return;
    if (reduced()) {
      // Reduced motion: the wave as the file draws it, still.
      drawStill(0.6);
      return;
    }
    stopWave ??= loop.want(waveTick);
  };

  const speaks = (): boolean => {
    const { voice } = deps.snapshot();
    return voice.feed.state === "live" && voice.state === "speaking";
  };
  function mood(): DogMood {
    if (!mounted || folding !== null) return { mood: "rest", key: "" };
    if (face === "listening") return { mood: foot === "miss" ? "puzzled" : "listen", key: "" };
    if (face === "question") return { mood: "listen", key: "" };
    if (face === "thinking") return { mood: "think", key: "" };
    if (speaks()) return { mood: "speak", key: "" };
    const { turn } = deps.snapshot();
    const key = turn.id ?? "";
    if (done.node.dataset["kind"] === "timer") return { mood: "attend", key };
    return { mood: turn.steps.some((step) => step.state === "failed") ? "puzzled" : "tell", key };
  }

  const syncLevel = (): void => {
    const want = mounted && folding === null && ((face === "listening" && foot !== "miss") || face === "question" || (face === "done" && speaks()));
    if (want && leaveLevel === null) {
      leaveLevel = own.add(
        deps.streams.voiceLevel((sample) => {
          goal = Number.isFinite(sample.level) ? Math.min(1, Math.max(0, sample.level)) : 0;
          heardAt = clockNow();
          deps.loudness(goal);
          wakeWave();
        }),
      );
    } else if (!want && leaveLevel !== null) {
      leaveLevel();
      leaveLevel = null;
      goal = 0;
    }
    if (mounted && face === "listening") wakeWave();
    else if (stopWave !== null) {
      stopWave();
      stopWave = null;
    }
  };

  // ------------------------------------------------------------- the pause
  let sendKey = "";
  let sends = 0;
  const drawSend = (voice: VoiceState, now: number): void => {
    const sending = voice.sending;
    if (sending === null) {
      sendKey = "";
      return;
    }
    const key = `${sending.since}|${sending.until}`;
    if (key === sendKey) return;
    sendKey = key;
    sends += 1;
    // The ring runs down to the time the voice gave: a CSS animation from where it stands now.
    const left = sendLeft(sending, now);
    count.svg.style.setProperty("--pk-send-start", (100 * (1 - left)).toFixed(2));
    count.svg.style.setProperty("--pk-send-ms", `${Math.max(0, Math.round(sending.until - now))}ms`);
    footSend.dataset["run"] = sends % 2 === 0 ? "b" : "a";
  };

  // ------------------------------------------------------------- faces
  const panes: Readonly<Record<Exclude<Face, "rest">, HTMLElement>> = { listening, question: question.node, thinking: thinking.node, done: done.node };

  const labelFor = (f: Face): string => (f === "listening" || f === "question" ? v.listening : f === "thinking" ? v.thinking : f === "done" ? v.done : "");

  function foldAway(): void {
    if (!mounted || folding !== null) return;
    wantEsc(false);
    faceIs("rest");
    // In Quiet, or hidden for an hour, what waits under it is the small dot, not the pill.
    const s = deps.snapshot();
    const small = (s.quick.feed.state === "live" && s.quick.quiet) || (s.prefs.feed.state === "live" && (s.prefs.hiddenUntil ?? 0) > deps.now());
    frame.dataset["back"] = small ? "small" : "full";
    for (const pane of Object.values(panes)) pane.dataset["on"] = "false";
    question.leave();
    thinking.leave();
    done.leave();
    syncLevel();
    let ended = false;
    const cancel = loop.tween(FOLD_MS, () => {}, linear, () => {
      ended = true;
      folding = null;
      mounted = false;
      delete box.dataset["enter"];
      tips.hide();
        deps.changed();
    });
    // Under reduced motion the tween has already ended: nothing is folding.
    if (ended) return;
    folding = cancel;
    deps.changed();
  }

  function foldNow(): void {
    const turn = deps.snapshot().turn;
    if (face === "done" && turn.id !== null) folded = turn.id;
    refresh();
  }

  /** Closed by the user: Peika stops saying it too. A fold of its own lets it finish. */
  function closeDone(): void {
    const { voice } = deps.snapshot();
    if (voice.feed.state === "live" && voice.state === "speaking" && voice.interrupt.ok) tell({ type: "voice-interrupt" });
    foldNow();
  }

  function stopTurn(): void {
    const s = deps.snapshot();
    if (s.turn.feed.state === "live" && s.turn.id !== null && s.turn.stop.ok) tell({ type: "stop-turn" });
    else if (s.voice.feed.state === "live" && s.voice.open && s.voice.stop.ok) tell({ type: "voice-stop" });
  }

  function refresh(): void {
    if (own.disposed) return;
    const s = deps.snapshot();
    const voice = s.voice;
    if (heardNothing(voiceBefore, voice)) {
      missed = true;
      cue("error");
    }
    // Listened to again, or the voice itself let it go.
    if (voice.feed.state === "live" && (voice.state === "listening" || (missed && voice.heard === null))) missed = false;
    voiceBefore = voice;
    const was = mounted ? face : "rest";
    const wasFoot = foot;
    const next = askFace(s, { missed, folded });
    face = next.face;
    foot = next.foot;
    if (face !== was || (face === "listening" && foot !== wasFoot)) {
      if (face === "listening" && foot !== "miss" && (was !== "listening" || wasFoot === "miss")) cue("listenStart");
      else if (face === "thinking" && was === "listening") cue("send");
      else if (face === "done") cue(s.turn.steps.some((step) => step.state === "failed") ? "error" : "done");
      else if (face === "rest" && was === "listening") cue("listenStop");
    }
    if (face === "rest") {
      foldAway();
      return;
    }
    const entering = !mounted || folding !== null;
    if (folding !== null) {
      folding();
      folding = null;
    }
    if (!mounted) {
      mounted = true;
      // The frame grows.
      box.dataset["enter"] = String(!reduced());
    }
    faceIs(face);
    box.dataset["foot"] = foot;
    box.setAttribute("aria-label", labelFor(face));
    for (const [name, pane] of Object.entries(panes)) {
      const on = name === face;
      const changed = pane.dataset["on"] !== String(on);
      pane.dataset["on"] = String(on);
      if (changed && !on && name === "question") question.leave();
      if (changed && !on && name === "thinking") thinking.leave();
      if (changed && !on && name === "done") done.leave();
    }
    if (face === "listening") {
      tryAgain.hidden = deps.onTalk === undefined;
      drawWords(foot === "miss" ? { ...voice, words: null } : voice);
      drawSend(voice, deps.now());
    }
    syncKeys();
    if (face === "question") {
      question.show(s);
      frame.style.setProperty("--pk-q-h", `${question.height()}px`);
    }
    if (face === "thinking") {
      thinking.show(s, was === "thinking" || !entering);
      frame.style.setProperty("--pk-t-h", `${thinking.height()}px`);
    }
    if (face === "done") {
      done.show(s, was !== "done" || entering);
      frame.style.setProperty("--pk-more", `${done.more()}px`);
    }
    syncLevel();
    deps.changed();
  }

  // ------------------------------------------------------------- input
  const talk = (): boolean => {
    if (face !== "listening" || foot !== "miss") return false;
    missed = false;
    deps.onTalk?.();
    refresh();
    return true;
  };
  own.listen(sendNow, "click", () => tell({ type: "voice-send" }));
  own.listen(cancel, "click", () => tell({ type: "voice-stop" }));
  own.listen(tryAgain, "click", () => talk());
  // Done waits while the pointer is over the box, or the keyboard's focus is in it.
  own.listen(box, "pointerenter", () => done.hold("hover", true));
  own.listen(box, "pointerleave", () => done.hold("hover", false));
  own.listen(box, "focusin", (event) => {
    const target = event.target as Element | null;
    done.hold("focus", target !== null && typeof target.matches === "function" && target.matches(":focus-visible"));
  });
  own.listen(box, "focusout", (event) => {
    const next = (event as FocusEvent).relatedTarget as Node | null;
    done.hold("focus", next !== null && box.contains(next));
  });

  return {
    stage: box,
    up: () => mounted,
    face: () => (mounted ? face : "rest"),
    foot: () => foot,
    refresh,
    motionChanged() {
      if (reduced()) {
        glide?.();
        if (stopWave !== null) {
          stopWave();
          stopWave = null;
        }
        if (face === "listening") drawStill(0.6);
      }
      thinking.motionChanged();
      syncLevel();
    },
    closeAnswer() {
      if (mounted && face === "done") closeDone();
    },
    awayChanged: syncKeys,
    escStops: () => mounted && face !== "rest",
    esc() {
      if (face === "listening") {
        if (foot === "miss") {
          missed = false;
          refresh();
        } else tell({ type: "voice-stop" });
      } else if (face === "question") tell({ type: "voice-stop" });
      else if (face === "thinking") stopTurn();
      else if (face === "done") closeDone();
    },
    enter() {
      if (!mounted || face !== "listening" || foot !== "send") return false;
      tell({ type: "voice-send" });
      return true;
    },
    talk,
    hasFocus: () => {
      const active = typeof document !== "undefined" ? document.activeElement : null;
      return active !== null && box.contains(active);
    },
    mood,
    dogTip: () => (!mounted || folding !== null || face !== "listening" ? null : foot === "miss" ? (deps.onTalk ? v.tryAgain : null) : v.stopListening),
    dogClick() {
      if (!mounted || folding !== null || face !== "listening") return false;
      if (foot !== "miss") tell({ type: "voice-stop" });
      else if (deps.onTalk) talk();
      else return false;
      return true;
    },
    dev: {
      frames: () => loop.frames(),
      pending: () => loop.running(),
      fold: () => done.fold(),
      turning: () => thinking.turning(),
    },
  };
}
