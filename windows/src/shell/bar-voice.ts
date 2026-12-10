// The voice: the veil of threads that hangs from the dot, and the card that
// says the state, the words so far and what can be done. One set of nodes, put
// under the dot tab (the bar) or into Home's voice slot. It follows the
// snapshot, listens to the loudness only while it hears or speaks, and sends
// one ask for one press: nothing is sent because a state came or time passed.
// It never starts a microphone; Talk is the caller's.

import type { Ask, AskResult, Label, Snapshot, Support, ThemeStreams } from "../contract/index";
import { actionWith, fillNodes, h, keyedRender, labelNode, send, type BarWords, type Memory } from "./bar-dom";
import { voiceIcon } from "./bar-icons";
import { clearVeil, drawVeil } from "./bar-voice-draw";
import { createVoiceLoop } from "./bar-voice-loop";
import { hears, isMoving, isVeil, leanFor, newPart, newShape, newVeil, setLevel, setVeilState, shapeVeil, stepVeil, VEIL, veilColours, voiceLine, voiceWords, worthSaying, type VeilColours, type VeilState } from "./bar-voice-model";
import type { Disposer } from "./dispose";
import { plate } from "./glass-parts";
import type { OrbSet } from "./orb";

/** The words are read aloud at most this often. */
const SAY_MS = 1500;
/** Reduced motion: how often the loudness is looked at, and the fade of the canvas. */
const REDUCED_MS = 125;
const FADE_MS = 140;

/** For a development page only. */
export interface VoiceDev {
  /** The threads to begin with: 92, 60 or 36. */
  readonly threads?: number;
  /** Every picture drawn: what it cost, and with how many threads. */
  readonly onFrame?: (ms: number, threads: number) => void;
}

export interface VoiceDeps {
  readonly own: Disposer;
  readonly snapshot: () => Snapshot;
  readonly ask: (ask: Ask) => Promise<AskResult>;
  readonly streams: ThemeStreams;
  /** The theme's orbs: the tab's dot is one. */
  readonly orbs: OrbSet;
  readonly words: BarWords;
  readonly memory: Memory;
  readonly uid: number;
  readonly theme: HTMLElement;
  readonly now: () => number;
  readonly onTalk?: (() => void) | undefined;
  /** It came, went, or changed its size. */
  readonly changed: () => void;
  readonly dev?: VoiceDev | undefined;
}

export interface VoiceView {
  /** The tab, the veil and the card, for the bar. */
  readonly stage: HTMLElement;
  readonly tab: HTMLElement;
  readonly tabDot: HTMLElement;
  readonly panel: HTMLElement;
  readonly veil: HTMLElement;
  /** Something is on show, or still closing. */
  up(): boolean;
  /** Listening, thinking or speaking. */
  open(): boolean;
  /** Whether a veil would be drawn if there is room for it. */
  veiled(): boolean;
  refresh(): void;
  /** The theme's `data-motion` changed: draw again the way it says. */
  motionChanged(): void;
  /** Puts the nodes into Home's slot (and gives the focus back to Home's dot), or back into the stage. */
  attach(slot: HTMLElement | null, dot?: HTMLElement): void;
  /** Where the dot is in the veil's canvas, from its left edge, or null when there is no room for a veil. */
  room(origin: number | null): void;
  /** Esc would stop the voice: once for an opening, and only if it can be stopped. */
  escStops(): boolean;
  esc(): void;
  /** Hides what is stopped, muted or failed until the state changes. Sends nothing. */
  dismiss(): void;
  hasFocus(): boolean;
  /** The look's colours may have changed. */
  recolour(): void;
}

export function createVoice(deps: VoiceDeps): VoiceView {
  const { own, words, memory } = deps;
  const w = words.voice;
  const snap = (): Snapshot => deps.snapshot();

  // ------------------------------------------------------------- the nodes
  const tabDot = h("span", "pk-bar-dot", deps.orbs.orb(30, () => phase !== "none" && home === null).node);
  tabDot.setAttribute("role", "img");
  tabDot.setAttribute("aria-label", words.name);
  tabDot.setAttribute("tabindex", "-1");
  const tab = plate(tabDot);
  tab.classList.add("pk-voice-tab");
  const veilBox = h("div", "pk-voice-veil");
  veilBox.setAttribute("aria-hidden", "true");
  const iconBox = h("span", "pk-voice-icon");
  const line = h("span", "pk-voice-line");
  line.setAttribute("role", "status");
  const top = h("p", "pk-voice-top", iconBox, line);
  const wordsBox = h("div", "pk-voice-words");
  const said = h("div", "pk-bar-sr");
  said.setAttribute("aria-live", "polite");
  const buttons = h("div", "pk-voice-buttons");
  const panel = h("section", "pk-plate pk-voice-panel", top, wordsBox, said, buttons);
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", w.title);
  const stage = h("div", "pk-bar-stage pk-voice-stage", tab, veilBox, panel);

  // ----------------------------------------------------------------- state
  const veil = newVeil();
  const shape = newShape();
  let phase: "none" | "up" | "closing" = "none";
  let seen = "ready";
  /** The state on the card; it stays while the veil closes. */
  let shown: VeilState | null = null;
  /** The feed went while the card was up: its words, and no veil. */
  let feedWords: Label | null = null;
  let gone = false;
  let dismissed = false;
  let escUsed = false;
  let origin: number | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let colours: VeilColours | null = null;
  let tintOf: string | null = null;
  let cancelFade: (() => void) | null = null;
  let leaveStream: (() => void) | null = null;
  let stopLook: (() => void) | null = null;
  let lastStep = -1;
  /** The picture on the canvas is not the one there should be. */
  let dirty = true;
  let home: HTMLElement | null = null;
  const focusHome = (): void => (home ?? tabDot).focus();

  const media = (query: string, onChange: () => void): { readonly matches: boolean } => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return { matches: false };
    const list = window.matchMedia(query);
    own.listen(list, "change", onChange);
    return list;
  };
  const again = (): void => {
    dirty = true;
    run();
  };
  // Reduced motion is the theme's one attribute, written by bar-motion.ts; a
  // theme without it falls back to what the system says (no listener then).
  const systemReduces = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const reduced = {
    get matches(): boolean {
      const set = deps.theme.dataset["motion"];
      return set === undefined ? systemReduces?.matches === true : set === "reduced";
    },
  };
  const forced = media("(forced-colors: active)", () => {
    run();
    deps.changed();
  });
  const strong = media("(prefers-contrast: more)", again);
  const darkGuess = media("(prefers-color-scheme: dark)", () => {});
  const hidden = (): boolean => document.visibilityState === "hidden";
  const clock = (): number => performance.now();
  const frameClock = (): number => {
    const at = document.timeline?.currentTime;
    return typeof at === "number" ? at : clock();
  };

  // -------------------------------------------------------------- the veil
  const scaleNow = (): number => Math.min(2, Math.max(1, typeof window === "undefined" ? 1 : window.devicePixelRatio || 1));
  const readColours = (): VeilColours => {
    tintOf = snap().line.answerer?.id ?? null;
    const style = typeof getComputedStyle === "function" ? getComputedStyle(deps.theme) : null;
    colours = veilColours((name) => style?.getPropertyValue(name).trim() ?? "", tintOf, darkGuess.matches);
    return colours;
  };
  const draw = (threads: number): void => {
    if (!ctx || origin === null) return;
    dirty = false;
    shapeVeil(veil, threads, shape, strong.matches ? 0.25 : 0);
    drawVeil(ctx, veil, shape, colours ?? readColours(), { scale: scaleNow(), origin, lean: leanFor(origin), strong: strong.matches });
  };
  const loop = createVoiceLoop(own, {
    veil,
    draw,
    clear: () => {
      if (ctx) clearVeil(ctx, scaleNow());
    },
    clock,
    frameClock,
    hidden,
    closed: () => finish(),
    onFrame: deps.dev?.onFrame,
    threads: deps.dev?.threads,
  });
  const veiled = (): boolean => phase !== "none" && !gone && !forced.matches;
  /** The still picture of reduced motion. */
  const still = (): void => {
    stepVeil(veil, 0);
    lastStep = Math.round(veil.level * 4);
    const began = clock();
    draw(loop.threads());
    deps.dev?.onFrame?.(clock() - began, loop.threads());
  };

  /** A canvas only while there is a veil to draw; the size follows the pixel ratio. */
  function syncCanvas(): boolean {
    if (!veiled() || origin === null) {
      canvas?.remove();
      canvas = null;
      ctx = null;
      return false;
    }
    const scale = scaleNow();
    if (!canvas) {
      const made = h("canvas", "pk-voice-canvas");
      const got = typeof made.getContext === "function" ? made.getContext("2d") : null;
      if (!got) return false;
      canvas = made;
      ctx = got;
      veilBox.replaceChildren(made);
      dirty = true;
    }
    if (canvas.width !== VEIL.width * scale) {
      canvas.width = VEIL.width * scale;
      canvas.height = VEIL.height * scale;
      dirty = true;
    }
    return true;
  }

  /** Starts and stops what the state needs: the canvas, the loop, the stream, the slow look of reduced motion. */
  function run(): void {
    if (own.disposed) return;
    const drawing = syncCanvas();
    const listening = drawing && phase === "up" && veil.state !== "ready" && hears(veil.state) && !hidden();
    if (listening && !leaveStream) leaveStream = own.add(deps.streams.voiceLevel((sample) => setLevel(veil, sample.level)));
    else if (!listening && leaveStream) {
      leaveStream();
      leaveStream = null;
      setLevel(veil, 0);
    }
    veil.reduced = reduced.matches;
    if (listening && veil.reduced && !stopLook) {
      stopLook = own.interval(() => {
        if (Math.round(veil.target * 4) !== lastStep) still();
      }, REDUCED_MS);
    } else if (!(listening && veil.reduced) && stopLook) {
      stopLook();
      stopLook = null;
    }
    if (!drawing || hidden()) {
      loop.stop();
      if (!drawing && phase === "closing") finish();
    } else if (veil.reduced) {
      loop.stop();
      if (phase === "up" && dirty) still();
    } else if (dirty || isMoving(veil)) loop.start();
  }

  function finish(): void {
    if (phase === "none") return;
    cancelFade?.();
    cancelFade = null;
    cancelSay();
    phase = "none";
    gone = false;
    feedWords = null;
    shown = null;
    veil.open = 0;
    setVeilState(veil, "ready");
    delete veilBox.dataset["closing"];
    run();
    deps.changed();
  }

  /** Ready, or dismissed: the veil closes, then all of it goes. The weights stay where they were. */
  function close(): void {
    phase = "closing";
    setVeilState(veil, "ready");
    run();
    if (ctx === null || gone) finish();
    else if (veil.reduced) {
      veilBox.dataset["closing"] = "true";
      cancelFade = own.timeout(finish, FADE_MS);
    }
    deps.changed();
  }

  // -------------------------------------------------------------- the card
  const ctxOf = { memory, ask: deps.ask, own };
  const stopKey = "voice:stop";
  const press = (key: string, request: Ask, waits = false): void => {
    if (phase !== "up") return;
    memory.proposed.delete(key);
    // A status or a refusal changes the card's height, so its place and press areas follow.
    const render = (): void => {
      renderButtons();
      deps.changed();
    };
    send(ctxOf, key, request, render, (result) => {
      if (waits && result.waitingForClick === true) memory.proposed.set(key, []);
    });
  };
  const local = (): void => {
    if (phase === "up") dismiss();
  };

  const renderButtons = keyedRender(
    buttons,
    (reg) => {
      if (!shown) return [];
      const voice = snap().voice;
      const row = h("div", "pk-voice-row");
      const notes: HTMLElement[] = [];
      const add = (key: string, text: string, onClick: () => void, support: Support = { ok: true }, pending = "", primary = false): void => {
        const button = reg(key, actionWith([text], { disabled: !support.ok, onClick }));
        if (primary) button.classList.add("pk-action-primary");
        if (pending !== "" && memory.pending.has(pending)) button.setAttribute("aria-busy", "true");
        if (!support.ok) {
          const note = h("p", "pk-bar-muted", labelNode(support.reason));
          note.id = `pk-voice-${deps.uid}-${key}`;
          button.setAttribute("aria-describedby", note.id);
          notes.push(note);
        }
        row.append(button);
      };
      const stop = (text: string, key: string): void => add(key, text, () => press(stopKey, { type: "voice-stop" }), voice.stop, stopKey);
      const closeLocal = (): void => add("close", words.close, local);
      const talk = (): void => {
        const onTalk = deps.onTalk;
        if (onTalk) add("talk", w.talkAgain, () => onTalk(), undefined, "", true);
      };
      if (gone) closeLocal();
      else if (shown === "listening") {
        add("mute", w.mute, () => press("voice:mute", { type: "voice-mute", muted: true }), voice.mute, "voice:mute");
        stop(words.close, "close");
      } else if (shown === "thinking") stop(words.stop, "stop");
      else if (shown === "speaking") {
        add("interrupt", w.interrupt, () => press("voice:interrupt", { type: "voice-interrupt" }), voice.interrupt, "voice:interrupt", true);
        stop(words.stop, "stop");
      } else if (shown === "muted") {
        add("mute", w.unmute, () => press("voice:mute", { type: "voice-mute", muted: false }, true), voice.mute, "voice:mute", true);
        closeLocal();
      } else {
        talk();
        closeLocal();
      }
      const out: HTMLElement[] = [row, ...notes];
      const waiting = memory.proposed.has("voice:mute");
      if (waiting || ["voice:stop", "voice:interrupt", "voice:mute"].some((key) => memory.failed.has(key))) {
        const status = h("p", "pk-bar-status", waiting ? words.running.confirm : words.failed);
        status.setAttribute("role", "status");
        out.push(status);
      }
      return out;
    },
    () => focusHome(),
  );
  let lineKey = "";
  function renderLine(): void {
    const name = snap().line.answerer?.name ?? null;
    const what = gone || !shown ? null : voiceLine(shown, name !== null);
    const key = what === null ? `gone|${feedWords?.text ?? ""}` : `${what}|${what.endsWith("By") ? name?.text : ""}`;
    if (key === lineKey) return;
    lineKey = key;
    iconBox.replaceChildren(...(what === null || !shown ? [] : [voiceIcon(shown, "pk-voice-glyph")]));
    line.replaceChildren(...(what === null ? (feedWords ? [labelNode(feedWords)] : [w.title]) : name ? fillNodes(w.states[what], { name: labelNode(name) }) : [w.states[what]]));
  }

  let wordsKey = "";
  function renderWords(): void {
    const what = gone || !shown ? ({ kind: "none" } as const) : voiceWords(snap().voice, shown);
    const label: Label | null = what.kind === "label" ? what.label : what.kind === "hint" ? { text: w.hints[what.state], source: "peika" } : null;
    const key = label === null ? "" : `${label.source}|${label.text}`;
    if (key !== wordsKey) {
      wordsKey = key;
      wordsBox.classList.toggle("is-hint", what.kind === "hint");
      wordsBox.replaceChildren(...(label ? [labelNode(label)] : []));
    }
    say(label, what.kind !== "label" || what.final);
  }

  // The words are read aloud apart from the page: what is new, whole words, and not too often.
  let spoken = { text: "", final: true };
  let spokenAt = Number.NEGATIVE_INFINITY;
  let next: { label: Label; final: boolean } | null = null;
  let sayTimer: (() => void) | null = null;
  function say(label: Label | null, final: boolean): void {
    next = label ? { label, final } : null;
    if (!next || sayTimer || !worthSaying(spoken, { text: next.label.text, final })) return;
    const wait = SAY_MS - (deps.now() - spokenAt);
    if (wait <= 0) speak();
    else
      sayTimer = own.timeout(() => {
        sayTimer = null;
        speak();
      }, Math.min(SAY_MS, wait));
  }
  function speak(): void {
    if (!next || !worthSaying(spoken, { text: next.label.text, final: next.final })) return;
    said.replaceChildren(labelNode({ ...next.label, text: newPart(spoken.text, next.label.text) }));
    spoken = { text: next.label.text, final: next.final };
    spokenAt = deps.now();
  }
  function cancelSay(): void {
    sayTimer?.();
    sayTimer = null;
    next = null;
    spoken = { text: "", final: true };
    said.replaceChildren();
  }

  // ---------------------------------------------------------------- follow
  let buttonsKey = "";
  function renderCard(): void {
    renderLine();
    renderWords();
    const voice = snap().voice;
    const key = JSON.stringify([shown, gone, voice.stop, voice.mute, voice.interrupt, memory.proposed.has("voice:mute")]);
    if (key === buttonsKey) return;
    buttonsKey = key;
    renderButtons();
  }

  function refresh(): void {
    const voice = snap().voice;
    const state = voice.feed.state === "live" ? voice.state : "unknown";
    if (!voice.open) escUsed = false;
    if (state !== seen) {
      seen = state;
      dismissed = false;
      memory.proposed.delete("voice:mute");
      for (const key of [stopKey, "voice:interrupt", "voice:mute"]) memory.failed.delete(key);
      buttonsKey = "";
    }
    if (isVeil(state) && !dismissed) {
      const was = phase;
      cancelFade?.();
      cancelFade = null;
      delete veilBox.dataset["closing"];
      phase = "up";
      gone = false;
      feedWords = null;
      shown = state;
      if (veil.state !== state) {
        dirty = true;
        if (setVeilState(veil, state)) loop.reset();
      }
      if ((snap().line.answerer?.id ?? null) !== tintOf) {
        colours = null;
        dirty = true;
      }
      renderCard();
      // The caller puts it on the page and says where the veil goes before it runs.
      if (was === "none") deps.changed();
      run();
      if (was !== "none") deps.changed();
    } else if (state === "unknown" && phase === "up") {
      gone = true;
      feedWords = voice.feed.state === "unavailable" ? voice.feed.words : null;
      veil.open = 0;
      setVeilState(veil, "ready");
      renderCard();
      run();
      deps.changed();
    } else if (phase === "up") close();
  }

  function dismiss(): void {
    if (phase !== "up" || (snap().voice.open && !gone)) return;
    dismissed = true;
    close();
  }

  // A press on the tab keeps the focus where it is.
  own.listen(tab, "pointerdown", (event) => event.preventDefault());
  own.listen(document, "visibilitychange", () => run());

  return {
    stage,
    tab,
    tabDot,
    panel,
    veil: veilBox,
    up: () => phase !== "none",
    open: () => phase === "up" && !gone && snap().voice.open,
    veiled,
    refresh,
    motionChanged: again,
    attach(slot, dot) {
      home = dot ?? null;
      panel.classList.toggle("pk-plate", slot === null);
      for (const node of [veilBox, panel]) {
        node.remove();
        node.style.left = "";
        node.style.top = "";
      }
      if (slot) slot.append(veilBox, panel);
      else stage.append(veilBox, panel);
    },
    room(next) {
      if (next === origin && (canvas === null || canvas.width === VEIL.width * scaleNow())) return;
      dirty = true;
      origin = next;
      run();
    },
    escStops: () => phase === "up" && !gone && snap().voice.open && snap().voice.stop.ok && !escUsed,
    esc() {
      escUsed = true;
      press(stopKey, { type: "voice-stop" });
    },
    dismiss,
    hasFocus: () => {
      const active = document.activeElement;
      return active !== null && (panel.contains(active) || tab.contains(active));
    },
    recolour() {
      colours = null;
      if (phase !== "none") again();
    },
  };
}
