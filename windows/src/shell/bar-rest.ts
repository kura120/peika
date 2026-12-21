// The bar at rest, in the Peika glass look: the 500 x 52 pill you type in,
// with the dog looking over its top edge (dog.ts), "Ask Peika anything", Ctrl K and, on hover,
// "···". Under it the status chip; typing opens the suggestions; "···" opens
// the menu and its Capabilities flyout. With nothing happening for a while
// (or hidden for an hour) it folds into its small form and colours up again
// as it wakes; in Quiet only Quiet's dot is left. The pointer lights the rim.
//
// Everything is read from the snapshot and asked through `host.ask`. Nothing
// here answers an agent or a request, and words are sent only on Enter or a
// click. At rest the only thing waiting is the auto-shrink's timeout; the rim
// light and the wake draw frames only while they move (loop.ts).

import type { Snapshot, ThemeHost } from "../contract/index";
import { buildSuggest, rowsFor } from "./ask-list";
import type { SectionId } from "./settings-model";
import { buildMenu } from "./bar-menu";
import { clockTime } from "./bar-model";
import { h } from "./bar-dom";
import { ASKED_MS, MORPH_VARS, SHRINK_MS, TURN_BACK_MS, WAKE_MS, idleLeft, mayShrink, morphVars, restForm, shrinkFrame, smallOrb, smallShape, turnBack, wakeFrame, type MorphFrame, type RestForm } from "./bar-small";
import { cue } from "./cues";
import type { Disposer } from "./dispose";
import { createDog, miniDog, type Dog } from "./dog";
import { YAWN_MS } from "./dog-moods";
import { fill } from "./locale";
import { createLoop, linear, type Loop } from "./loop";
import { playStartup, type Startup } from "./bar-startup";
import { dayPart } from "./bar-home-model";
import { restIcon } from "./rest-icons";
import { RIM_REACH, createRim, rimPoint, type Rim } from "./rim";
import { createTips, setTip, type Tips } from "./tip";
import type { DogMood } from "./bar-voice";
import type { Words } from "./words";

export interface RestDeps {
  readonly own: Disposer;
  readonly host: ThemeHost;
  readonly words: Words["bar"];
  /** The theme's root: tooltips live in it, `data-motion` is on it. */
  readonly theme: HTMLElement;
  /** The small form's button: the dog's head goes into it. */
  readonly dot: HTMLButtonElement;
  readonly locale: string;
  readonly now: () => number;
  /** Ids unique to this mount. */
  readonly uid: number;
  /** The bar is the resting bar: at rest, or under Home; not the toolbar, no voice in its place. */
  atRest(): boolean;
  /** Home is open: the bar stays full, its "···" shows, and it does not shrink. */
  inHome(): boolean;
  openHome(): void;
  /** A click on the dog: the ask's while it listens, Home otherwise. */
  onDog(): void;
  /** What the dog does for what the frame holds. */
  mood(): DogMood;
  /** Settings, at a section when one is given. */
  openSettings(section?: SectionId): void;
  /** A session in the list opens its detail (without it, it opens where it runs). */
  openDetail?: ((id: string) => void) | undefined;
  /** What is on show changed: the press areas and the dot's place are told again. */
  changed(): void;
  /** Tests: a clock for the frame loop. */
  readonly clock?: () => number;
  /** The app just started: the bar plays its start-up once (bar-startup.ts). */
  readonly startup?: boolean;
  /** Where the mouse is (page px), from the page or Koro's cursor feed; null when it went away. Other glass lights its rim by it. */
  readonly pointer?: (p: { readonly x: number; readonly y: number } | null) => void;
}

/** What the one frame holds: the resting bar's own words, an ask (bar-voice.ts), or what needs you (bar-needs.ts). */
export type Holds = "rest" | "ask" | "needs";

export interface RestView {
  /** The rest stage's content. */
  readonly node: HTMLElement;
  /** The pill (it keeps the class `pk-bar-tab`): the one frame. Its glass is drawn once; the ask and what needs you are contents put into it. */
  readonly tab: HTMLElement;
  /** The dog on its top edge: a click opens Home. */
  readonly dog: Dog;
  /** Something outside the resting bar that he goes by has changed, or the screen's scale. */
  syncDog(): void;
  /** Gives the frame to its contents. `atRest` must already say so; the frame changes its size from the one it has (bar-frame.css). */
  hold(kind: Holds): void;
  /** What can be pressed now, for the press areas. */
  areas(): HTMLElement[];
  /** The snapshot changed. */
  refresh(): void;
  /** Ctrl K: the caret in the bar, wherever Peika was (unhidden, woken, peeked at). */
  focusAsk(): void;
  /** Ask a follow-up: the caret in the field, which says what it follows (`placeholder`) until it is left empty. */
  followUp(placeholder: string): void;
  /** The bar left rest or came back to it. */
  sizeChanged(): void;
  /** The form on show, for tests and the preview. */
  form(): RestForm;
  /** The theme's motion setting changed. */
  motionChanged(): void;
  /** For the preview: the loop's frames, whether one is pending, and the shrink now (as if the time was up). */
  readonly dev: { frames(): number; pending(): boolean; shrinkNow(): void; wakeAt(ms: number): void };
}

/** Auto-shrink when Peika's preference is not fed: the prototype's default. */
const DEFAULT_SHRINK_S = 60;
const PEEK_FOLD_MS = 500;
/** The frame's own spring (bar-rest.css) has ended. */
const FRAME_MS = 280;
const HINT_MS = 4000;
/** In a wake: the glass has drawn out, and the dog comes up. */
const DOG_AT_MS = 400;

const runningOf = (s: Snapshot): number => s.sessions.filter((one) => one.state === "working").length;

export function buildRest(deps: RestDeps): RestView {
  const { own, host, theme, dot } = deps;
  const words = deps.words.rest;
  const ask = (request: Parameters<ThemeHost["ask"]>[0]): void => {
    void host.ask(request).catch(() => undefined);
  };
  const loop: Loop = createLoop({ own, reduced: () => theme.dataset["motion"] === "reduced", ...(deps.clock ? { clock: deps.clock } : {}) });
  const id = (name: string): string => `pk-rest-${deps.uid}-${name}`;

  // ------------------------------------------------------------- the pill
  const tab = h("div", "pk-bar-tab pk-rest-bar");
  tab.dataset["form"] = "full";
  tab.dataset["holds"] = "rest";
  const shadow = h("span", "pk-rest-sh");
  const glow = h("span", "pk-rest-gl");
  const fillLayer = h("span", "pk-glass-fill");
  const ring = h("span", "pk-rest-ring");
  for (const layer of [shadow, glow, fillLayer, ring]) layer.setAttribute("aria-hidden", "true");

  /** The bar's form. */
  let formNow: RestForm = "full";
  /** Koro waits down while the start-up has not let him rise; the start-up while it plays. */
  let bootDown = false;
  let startup: Startup | null = null;

  // The small form: his head alone, asleep.
  const asleep = miniDog(20, false);
  dot.classList.add("pk-rest-dot");
  dot.append(asleep.node);

  const input = h("input", "pk-rest-ask");
  input.type = "text";
  input.placeholder = words.ask;
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", words.ask);
  const ck = h("kbd", "pk-kbd pk-rest-ck", "Ctrl K");
  ck.setAttribute("aria-hidden", "true");
  const more = h("button", "pk-rest-more", restIcon("more"));
  more.type = "button";
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  more.setAttribute("aria-controls", id("menu"));
  setTip(more, words.more);
  const count = h("span", "pk-rest-count");
  count.setAttribute("aria-hidden", "true");
  const dog = createDog({ own, loop });
  own.listen(dog.node, "click", () => deps.onDog());
  // The dog and his small head first: one of them is the pill's first button.
  // A file of the shelf goes with the next words: a paperclip at the start of the box.
  const clip = h("span", "pk-rest-clip", restIcon("clip", 14));
  clip.setAttribute("aria-hidden", "true");
  tab.append(dog.node, dot, shadow, glow, fillLayer, ring, clip, input, ck, more, count);

  // ------------------------------------------------------ under the pill
  const chipDot = h("i", "pk-chip-dot");
  const chipText = h("span", "pk-chip-text");
  const chip = h("button", "pk-rest-glass pk-rest-chip", h("span", "pk-glass-fill"), chipDot, chipText);
  chip.type = "button";
  setTip(chip, words.status.open, false);

  const hintText = h("span", "pk-hint-text");
  const undo = h("button", "pk-rest-btn", words.undo);
  undo.type = "button";
  const hint = h("div", "pk-rest-glass pk-rest-hint", h("span", "pk-glass-fill"), hintText, undo);

  const quietCount = h("span", "pk-quiet-count");
  const quietDot = h("div", "pk-rest-glass pk-rest-quiet", h("span", "pk-glass-fill"), miniDog(20, false).node, quietCount);
  quietDot.tabIndex = 0;
  quietDot.setAttribute("role", "button");

  let menuOpen = false;
  // The Ask Peika row leads with his head: one picture, moved into the row each time the list is drawn.
  const askDog = miniDog(18, true).node;
  const suggest = buildSuggest(
    own,
    input,
    words,
    id("sugg"),
    () => {
      input.value = "";
      input.blur();
    },
    () => askDog,
  );
  const menu = buildMenu(own, words, id("menu"), {
    ask: host.ask,
    snap: () => host.snapshot(),
    openHome: () => deps.openHome(),
    openSettings: () => deps.openSettings(),
    hideForHour: () => {
      ask({ type: "hide-for", minutes: 60 });
      hintUntil = true;
      hintStop?.();
      hintStop = own.timeout(() => {
        hintStop = null;
        hintUntil = false;
        render();
      }, HINT_MS);
      render();
    },
    toggled: (open) => {
      menuOpen = open;
      if (!open) overMenu = false;
      tips.hide();
      render();
      // The menu kept a peek open: it folds now, unless the pointer is on the bar.
      if (!open && peek) foldPeekLater();
    },
  });

  const node = h("div", "pk-rest", tab, chip, hint, suggest.node, menu.node, menu.fly, quietDot);
  const tips: Tips = createTips(own, theme);

  // ---------------------------------------------------------------- state
  let shrunk = false;
  let peek = false;
  let hovered = false;
  let hintUntil = false;
  let hintStop: (() => void) | null = null;
  let idleStop: (() => void) | null = null;
  let peekStop: (() => void) | null = null;
  /** The pointer is on the menu or its flyout: the bar over them is in use. */
  let overMenu = false;
  let morphing: "wake" | "shrink" | null = null;
  /** The morph's small end is Quiet's dot (its box, and the count of who waits). */
  let morphQuiet = false;
  /** The moment on show, so a morph that turns back starts from it. */
  let shownFrame: MorphFrame | null = null;
  let drawnOnce = false;
  /** In a wake: the dog may come up. */
  let risen = false;
  /** The frame is being given back: it takes the form it belongs in at once, from the size it has. */
  let givenBack = false;
  /** What needed you is answered and Quiet is on: the frame folds as the small form first, then Quiet's dot takes over. */
  let folding: (() => void) | null = null;
  let wasQuiet: boolean | null = null;
  let morphStop: (() => void) | null = null;
  let chipHeld = false;
  let wakeHold: number | null = null;

  const snap = (): Snapshot => host.snapshot();
  /** What the empty box says: what it asks about when a file of the shelf goes with the next words. */
  const askLine = (): string => {
    const held = snap().shelf.items.find((one) => one.heldFor === "next-words");
    return held === undefined ? words.ask : fill(words.askAbout, { name: held.name.text });
  };
  const prefs = (s: Snapshot): { shrinkAfter: number; chip: "always" | "busy" | "never" } =>
    s.prefs.feed.state === "live"
      ? { shrinkAfter: s.prefs.shrinkAfter, chip: s.prefs.statusChip === "unknown" ? "always" : s.prefs.statusChip }
      : { shrinkAfter: DEFAULT_SHRINK_S, chip: "always" };
  const isHidden = (s: Snapshot): boolean => s.prefs.feed.state === "live" && s.prefs.hiddenUntil !== null && s.prefs.hiddenUntil > deps.now();
  const isQuiet = (s: Snapshot): boolean => s.quick.feed.state === "live" && s.quick.quiet;
  // Who waits for the user: a request first, then an agent's question, then a
  // session marked as needing you.
  const waitingOf = (s: Snapshot): { agent: string; n: number } | null => {
    const asked = s.questions.feed.state === "live" ? s.questions.questions : [];
    const n = s.requests.length + asked.length;
    if (s.requests.length > 0) return { agent: s.requests[0]?.from ?? "", n };
    if (asked.length > 0) return { agent: asked[0]?.from.name.text ?? "", n };
    const asking = s.sessions.filter((one) => one.state === "needs-you");
    return asking.length > 0 ? { agent: asking[0]?.agent.name ?? "", n: asking.length } : null;
  };
  // A window that lost the keyboard keeps its active element: the box is not typed in then.
  const focused = (): boolean => document.activeElement === input && (typeof document.hasFocus !== "function" || document.hasFocus());
  const focusInside = (): boolean => {
    const a = document.activeElement as Node | null;
    return a !== null && tab.contains(a);
  };
  const motionFull = (): boolean => theme.dataset["motion"] !== "reduced";

  // ------------------------------------------------------------- shrink
  // When the bar was last used. The pointer near it only stamps this (it moves
  // often); the timer, when it runs out, looks again and waits for the rest.
  let lastUsed = deps.now();
  const armIdle = (): void => {
    idleStop?.();
    idleStop = null;
    stopYawn();
    lastUsed = deps.now();
    waitIdle(prefs(snap()).shrinkAfter * 1000);
  };
  const waitIdle = (ms: number): void => {
    const s = snap();
    if (prefs(s).shrinkAfter <= 0 || shrunk || isHidden(s) || isQuiet(s) || !deps.atRest() || deps.inHome()) return;
    idleStop = own.timeout(() => {
      idleStop = null;
      // A pointer resting near the bar sends no moves: it is still in use.
      if (pointerNear) lastUsed = deps.now();
      const left = idleLeft(lastUsed, prefs(snap()).shrinkAfter, deps.now());
      if (left > 0) waitIdle(left);
      else yawnThenShrink();
    }, ms);
  };
  /** The pointer is near the bar (where the rim lights): the bar is in use. Null: it went away. */
  let pointerNear = false;
  const nearBar = (p: { readonly x: number; readonly y: number } | null): void => {
    const was = pointerNear;
    if (p === null || formNow !== "full" || !deps.atRest()) pointerNear = false;
    else {
      const r = tab.getBoundingClientRect();
      pointerNear = rimPoint({ left: r.left, top: r.top, width: r.width, height: r.height }, p, RIM_REACH).a > 0;
    }
    // Near until now: the minute counts from when it left.
    if (pointerNear || was) lastUsed = deps.now();
    if (pointerNear && yawning !== null) armIdle();
  };
  const shrinkInput = (s: Snapshot) => ({
    shrinkAfter: prefs(s).shrinkAfter,
    atRest: deps.atRest() && !deps.inHome(),
    form: formNow,
    hidden: isHidden(s),
    quiet: isQuiet(s),
    menuOpen,
    suggestOpen: suggest.isOpen(),
    hovered,
    focusInside: focusInside(),
    typed: input.value !== "",
    needsYou: waitingOf(s) !== null && s.requests.length > 0,
  });
  /** Folding on its own: he yawns first. Anything done on the bar, or the pointer near it, ends that. */
  let yawning: (() => void) | null = null;
  const stopYawn = (): void => {
    if (yawning === null) return;
    yawning();
    yawning = null;
    syncDog();
  };
  const yawnThenShrink = (): void => {
    if (yawning !== null) return;
    if (!motionFull() || !dog.isUp() || deps.mood().mood !== "rest" || !mayShrink(shrinkInput(snap()))) {
      shrinkNow(false);
      return;
    }
    yawning = own.timeout(() => {
      yawning = null;
      shrinkNow(false);
      syncDog();
    }, YAWN_MS);
    syncDog();
  };
  function shrinkNow(force: boolean): void {
    if (shrunk) return;
    const s = snap();
    const input0 = shrinkInput(s);
    const may = force ? mayShrink({ ...input0, shrinkAfter: Math.max(1, input0.shrinkAfter), hovered: false, focusInside: false, typed: false }) : mayShrink(input0);
    if (!may) {
      armIdle();
      return;
    }
    if (force && focused()) input.blur();
    shrunk = true;
    render();
  }
  const wake = (): void => {
    if (!shrunk) return;
    shrunk = false;
    render();
  };

  // --------------------------------------------------------------- morph
  // The morph ends where the form it leads to starts, but the forms have their
  // own transitions (the width springs): swapping them in as the morph's own
  // "no transition" goes would play the change a second time. So the swap is
  // made with transitions held (data-snap), the styles read once, then let go.
  const clearMorph = (then?: () => void): void => {
    tab.dataset["snap"] = "true";
    for (const name of MORPH_VARS) tab.style.removeProperty(name);
    delete tab.dataset["morph"];
    delete tab.dataset["lit"];
    asleep.wake(false);
    morphing = null;
    shownFrame = null;
    chipHeld = false;
    then?.();
    void tab.offsetWidth;
    delete tab.dataset["snap"];
  };

  function morph(dir: "wake" | "shrink", withQuiet: boolean, ms: number, done: () => void): void {
    const from = shownFrame;
    morphStop?.();
    const running = runningOf(snap());
    // In Quiet the number beside him is who waits, not what runs.
    const beside = withQuiet ? (waitingOf(snap())?.n ?? 0) : running;
    const smallBox = smallShape(beside);
    const orbAt = smallOrb(beside);
    rim.reset();
    morphing = dir;
    risen = false;
    morphQuiet = withQuiet;
    tab.dataset["morph"] = dir;
    // Woken, he opens his eyes; folding, the small head is asleep as it comes.
    asleep.wake(dir === "wake");
    if (dir === "wake") chipHeld = true;
    const total = dir === "wake" ? WAKE_MS : SHRINK_MS;
    const moment = dir === "wake" ? wakeFrame : shrinkFrame;
    const frame = (t: number): void => {
      const f = from ? turnBack(from, moment(total), t / total) : moment(t);
      shownFrame = f;
      for (const [name, value] of Object.entries(morphVars(f, smallBox, orbAt))) tab.style.setProperty(name, value);
      if (dir === "wake") tab.dataset["lit"] = "true";
      // He looks over the edge as the words come.
      if (dir === "wake" && t >= DOG_AT_MS && !risen) {
        risen = true;
        syncDog();
      }
    };
    frame(0);
    if (wakeHold !== null) {
      // The preview: a still of one moment; the next change ends it.
      frame(wakeHold);
      wakeHold = null;
      morphStop = () => {
        morphStop = null;
        clearMorph();
      };
      return;
    }
    let over = false;
    const stop = loop.tween(
      from ? Math.min(ms, TURN_BACK_MS) : ms,
      (u) => frame(u * total),
      linear,
      () => {
        over = true;
        morphStop = null;
        clearMorph(done);
      },
    );
    morphStop = () => {
      if (over) return;
      over = true;
      morphStop = null;
      stop();
      clearMorph();
    };
  }

  // --------------------------------------------------------------- frame
  function hold(kind: Holds): void {
    const was = tab.dataset["holds"] as Holds;
    if (kind === was) return;
    morphStop?.();
    folding?.();
    folding = null;
    if (was === "rest" && formNow === "quiet") {
      // Quiet's dot is a glass of its own: the frame takes its place, as small, and grows from there.
      tab.dataset["snap"] = "true";
      formNow = "small";
      tab.dataset["count"] = "false";
      setForm("small");
      setQuietDot(false);
      void tab.offsetWidth;
      delete tab.dataset["snap"];
    }
    tab.dataset["holds"] = kind;
    if (kind !== "rest") {
      settle();
      return;
    }
    // An ask that folded into the small form or Quiet's dot already has its size and place: nothing moves.
    const toDot = was === "needs" && deps.atRest() && !deps.inHome() && isQuiet(snap());
    const folded = (was === "ask" && tab.dataset["back"] === "small") || (toDot && !motionFull());
    if (folded) tab.dataset["snap"] = "true";
    if (toDot && motionFull()) {
      tab.dataset["folding"] = "true";
      const stop = own.timeout(() => {
        folding = null;
        delete tab.dataset["folding"];
        tab.dataset["snap"] = "true";
        render();
        void tab.offsetWidth;
        delete tab.dataset["snap"];
      }, FRAME_MS);
      folding = () => {
        stop();
        delete tab.dataset["folding"];
      };
    }
    givenBack = true;
    settle();
    givenBack = false;
    // Read once: if something waits it takes the frame next.
    void tab.offsetWidth;
    if (folded) delete tab.dataset["snap"];
    if (deps.atRest()) deps.changed();
  }

  /** The bar left rest or came back to it. */
  function settle(): void {
    if (!deps.atRest()) {
      morphStop?.();
      menu.close(false);
      suggest.open(false);
      idleStop?.();
      idleStop = null;
      stopYawn();
    }
    render();
  }

  // -------------------------------------------------------------- render
  function setForm(next: RestForm): void {
    tab.dataset["form"] = next === "quiet" ? "gone" : next;
    node.dataset["form"] = next;
  }

  /** He looks over the full bar, whatever it holds; he is down under Home, while you type, and in the small form and Quiet. */
  function syncDog(): void {
    const leaving = tab.dataset["holds"] === "ask" && tab.dataset["face"] === "rest" && tab.dataset["back"] === "small";
    const up = formNow === "full" && !bootDown && (morphing !== "wake" || risen) && folding === null && !leaving && !deps.inHome() && !focused();
    const { mood, key } = deps.mood();
    // He goes to sleep as the bar folds, and only ducks for anything else.
    const folds = formNow !== "full" || leaving || folding !== null;
    dog.feel(folds ? "sleep" : yawning !== null ? "yawn" : mood, key);
    dog.set(up, leaving || folding !== null);
    dog.refresh();
  }

  /** Quiet's dot, on or off. Where a morph takes over from it or ends in it, it changes at once: the two are the same picture. */
  function setQuietDot(on: boolean): void {
    quietDot.tabIndex = on ? 0 : -1;
    if (on === (quietDot.dataset["on"] === "true")) return;
    const held = morphing !== null || tab.dataset["snap"] === "true";
    if (held) quietDot.dataset["snap"] = "true";
    if (on) quietDot.dataset["on"] = "true";
    else delete quietDot.dataset["on"];
    if (!held) return;
    void quietDot.offsetWidth;
    delete quietDot.dataset["snap"];
  }

  function render(): void {
    const s = snap();
    const atRest = deps.atRest();
    const hidden = isHidden(s);
    const quiet = isQuiet(s);
    if (!atRest) {
      shrunk = false;
      peek = false;
    }
    // Home is the bar's company: it never wears the small form while Home is open.
    if (deps.inHome()) shrunk = false;
    // Quiet turned on from the menu: the bar stays while the menu is in use, then folds.
    if (quiet && wasQuiet === false && menuOpen) peek = true;
    if (!quiet && !hidden) peek = false;
    wasQuiet = quiet;
    // Under Home the bar stays in Quiet too ; it folds to the dot as Home closes.
    // While it holds something else the frame is the full one: only its contents give it another size.
    const own0 = tab.dataset["holds"] === "rest";
    const next = folding !== null ? "small" : restForm({ quiet: own0 && quiet && !deps.inHome(), hidden: own0 && hidden, shrunk, peek });
    const was = formNow;
    formNow = next;
    if (next !== was) {
      // The first picture is drawn as it is; a change between two small forms only fades.
      const canMorph = drawnOnce && atRest && motionFull() && !givenBack;
      const withQuiet = was === "quiet" || next === "quiet";
      const asked = withQuiet || hidden;
      if (next === "full" && canMorph) {
        setForm("full");
        morph("wake", withQuiet, asked ? ASKED_MS : WAKE_MS, render);
        if (!withQuiet) cue("open");
      } else if (was === "full" && canMorph) {
        morph("shrink", withQuiet, asked ? ASKED_MS : SHRINK_MS, render);
      } else {
        morphStop?.();
        setForm(next);
      }
      if (next !== "full") {
        if (focused()) input.blur();
        menu.close(false);
        suggest.open(false);
      }
    } else if (morphing === null) setForm(next);
    drawnOnce = true;

    // The count beside the small head, Quiet's count, the small form's names.
    const running = runningOf(s);
    const waiting = waitingOf(s);
    // On the way to Quiet's dot and back the count is the dot's: who waits.
    const beside = folding !== null || (morphing !== null && morphQuiet) ? (waiting?.n ?? 0) : running;
    count.textContent = beside > 0 ? String(beside) : "";
    tab.dataset["count"] = String(running > 0 && folding === null);
    quietCount.textContent = waiting ? String(waiting.n) : "";
    quietDot.dataset["count"] = String(waiting !== null);
    quietDot.setAttribute("aria-label", waiting ? fill(words.quietDot, { n: waiting.n }) : deps.words.name);
    setTip(dot, words.wake);

    // The status chip: who waits, or how many tasks run.
    chip.dataset["warn"] = String(waiting !== null);
    chipText.textContent = waiting
      ? waiting.n > 1
        ? fill(words.status.needsMore, { agent: waiting.agent, n: waiting.n })
        : fill(words.status.needs, { agent: waiting.agent })
      : running === 0
        ? words.status.none
        : fill(words.status.running, { n: running });
    const pref = prefs(s).chip;
    const wanted = pref === "always" || (pref === "busy" && (running > 0 || waiting !== null));
    const chipOn = atRest && !deps.inHome() && formNow === "full" && morphing === null && !chipHeld && wanted && !menuOpen && !suggest.isOpen();
    if (chipOn) chip.dataset["on"] = "true";
    else delete chip.dataset["on"];
    chip.tabIndex = chipOn ? 0 : -1;

    // Hidden: a word where the bar was, for a few seconds.
    const hintOn = atRest && hidden && hintUntil && formNow !== "full" && morphing === null;
    hintText.textContent = s.prefs.hiddenUntil === null ? "" : fill(words.hidden, { time: clockTime(s.prefs.hiddenUntil, deps.locale) });
    if (hintOn) hint.dataset["on"] = "true";
    else delete hint.dataset["on"];
    undo.tabIndex = hintOn ? 0 : -1;

    setQuietDot(atRest && formNow === "quiet" && morphing === null);

    syncDog();
    dot.tabIndex = atRest && formNow === "small" ? 0 : -1;
    const typeable = atRest && formNow === "full";
    input.tabIndex = typeable ? 0 : -1;
    more.tabIndex = typeable ? 0 : -1;
    tab.dataset["asking"] = String(focused());
    tab.dataset["held"] = String(snap().shelf.items.some((one) => one.heldFor === "next-words"));
    // A follow-up's own line stays while the caret is in the box.
    if (!focused() && input.value === "") input.placeholder = askLine();
    if (menuOpen) tab.dataset["hot"] = "true";
    else delete tab.dataset["hot"];
    if (menu.isOpen()) menu.sync();
    syncCursor();
    armIdle();
    if (atRest && !givenBack) deps.changed();
  }

  // ------------------------------------------------------------- the ask
  const refreshAsk = (): void => {
    const n = suggest.update(input.value, rowsFor(snap(), input.value, words, { ask: host.ask, openHome: () => deps.openHome(), openSettings: (section) => deps.openSettings(section), sections: deps.words.set.sections, openDetail: deps.openDetail, done: () => undefined }));
    suggest.open(focused() && n > 0);
    render();
  };
  own.listen(input, "focus", () => {
    tips.hide();
    menu.close(false);
    idleStop?.();
    refreshAsk();
  });
  const letGo = (): void => {
    // A follow-up that was not asked goes with the caret.
    if (input.value === "") input.placeholder = askLine();
    suggest.open(false);
    render();
    if (peek && !hovered) foldPeekLater();
  };
  own.listen(input, "blur", letGo);
  // A click outside Peika takes the window's focus but leaves the caret in the box: let go of it, so the bar stops looking typed in.
  // The page sends no second blur for it (the box had its blur as the window lost the keyboard), so it lets go here too.
  own.listen(window, "blur", () => {
    if (document.activeElement !== input) return;
    input.blur();
    letGo();
  });
  own.listen(input, "input", refreshAsk);
  own.listen(input, "keydown", (event) => {
    const e = event as KeyboardEvent;
    const k = e.key;
    if (e.isComposing) return;
    if (k === "ArrowDown" || k === "ArrowUp") {
      e.preventDefault();
      suggest.move(k === "ArrowDown" ? 1 : -1);
    } else if (k === "Enter") {
      e.preventDefault();
      // Nothing typed, nothing done.
      if (input.value.trim() !== "") {
        suggest.run();
        cue("send");
      }
    } else if (k === "Tab" && !e.shiftKey && suggest.isOpen()) {
      const row = suggest.current();
      if (row && row.complete !== input.value) {
        e.preventDefault();
        input.value = row.complete;
        refreshAsk();
      }
    } else if (k === "Escape") {
      e.preventDefault();
      // Esc clears, then lets go.
      if (input.value !== "") {
        input.value = "";
        refreshAsk();
      } else input.blur();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && k.toLowerCase() === "k") {
      e.preventDefault();
      input.select();
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && k.toLowerCase() === "k") {
      // Ctrl+Shift+K goes on to the bar: Home.
      return;
    }
    e.stopPropagation();
  });

  // ------------------------------------------------------------ pointers
  const foldPeekLater = (): void => {
    peekStop?.();
    peekStop = own.timeout(() => {
      peekStop = null;
      // A menu opened from the keys has no pointer on it: it is in use until it closes.
      if (focused() || hovered || overMenu || menu.byKeys()) return;
      peek = false;
      render();
    }, PEEK_FOLD_MS);
  };
  const keepPeek = (): void => {
    peekStop?.();
    peekStop = null;
  };
  // The menu hangs under the bar with a gap between them, which the fold's wait covers.
  for (const part of [menu.node, menu.fly]) {
    own.listen(part, "pointerenter", () => {
      overMenu = true;
      keepPeek();
    });
    own.listen(part, "pointerleave", () => {
      overMenu = false;
      if (peek) foldPeekLater();
    });
  }
  own.listen(tab, "pointerenter", () => {
    hovered = true;
    idleStop?.();
    idleStop = null;
    stopYawn();
    keepPeek();
    // Still folding into Quiet's dot: it turns back.
    if (formNow !== "small" && !(formNow === "quiet" && morphing !== null)) return;
    // The small form opens under the pointer: a shrunk bar for good, a hidden or quiet one for a peek.
    if (isHidden(snap()) || isQuiet(snap())) {
      peek = true;
      render();
    } else wake();
  });
  own.listen(tab, "pointerleave", () => {
    hovered = false;
    armIdle();
    const s = snap();
    if ((isQuiet(s) || isHidden(s)) && peek && !focused()) foldPeekLater();
  });
  own.listen(quietDot, "pointerenter", () => {
    peek = true;
    render();
  });
  own.listen(quietDot, "click", () => deps.openHome());
  own.listen(quietDot, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    deps.openHome();
  });
  own.listen(tab, "click", (event) => {
    const t = event.target as HTMLElement | null;
    if (t && typeof t.closest === "function" && t.closest("button,input")) return;
    if (formNow === "full" && deps.atRest()) input.focus();
  });
  own.listen(tab, "focusin", () => {
    idleStop?.();
    idleStop = null;
    stopYawn();
  });
  own.listen(tab, "focusout", () => armIdle());
  own.listen(dot, "click", () => {
    // The small form's head wakes it (a hidden one peeks).
    if (formNow !== "small") return;
    if (isHidden(snap())) peek = true;
    else shrunk = false;
    render();
  });
  own.listen(more, "click", (event) => {
    if (menu.isOpen()) menu.close(true);
    // A click from the keys (Enter, Space) has no pointer: detail is 0.
    else menu.open(more, (event as MouseEvent).detail === 0);
  });
  own.listen(chip, "click", () => deps.openHome());
  own.listen(undo, "click", () => {
    hintStop?.();
    hintStop = null;
    hintUntil = false;
    peek = false;
    ask({ type: "hide-for", minutes: 0 });
  });
  own.listen(theme, "keydown", () => {
    if (idleStop) armIdle();
  });

  // ------------------------------------------------------------ the rim
  const rim: Rim = createRim(loop, tab, () => {
    const r = tab.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  const rimOn = (): boolean => deps.atRest() && formNow === "full" && morphing === null && !loop.reduced();
  own.listen(theme, "pointermove", (event) => {
    const e = event as PointerEvent;
    if (e.pointerType !== "mouse") return;
    nearBar({ x: e.clientX, y: e.clientY });
    deps.pointer?.({ x: e.clientX, y: e.clientY });
    if (rimOn()) rim.aim({ x: e.clientX, y: e.clientY });
    else rim.release();
  });
  own.listen(theme, "pointerleave", () => {
    nearBar(null);
    deps.pointer?.(null);
    rim.release();
  });
  // Away from what the theme draws the window lets clicks through, so the page sees no pointer: Peika sends it.
  let cursorOff: (() => void) | null = null;
  function syncCursor(): void {
    // A host from before the cursor stream has none: the rim then follows the page's own pointer only.
    const want = rimOn() && typeof host.streams.cursor === "function";
    if (want && !cursorOff) {
      cursorOff = own.add(
        host.streams.cursor((p) => {
          if (p === null || !rimOn()) {
            if (p === null) nearBar(null);
            deps.pointer?.(null);
            rim.release();
            return;
          }
          const r = theme.getBoundingClientRect();
          nearBar({ x: r.left + p.x, y: r.top + p.y });
          deps.pointer?.({ x: r.left + p.x, y: r.top + p.y });
          rim.aim({ x: r.left + p.x, y: r.top + p.y });
        }),
      );
    } else if (!want && cursorOff) {
      cursorOff();
      cursorOff = null;
      nearBar(null);
      rim.release();
    }
  }

  // The start-up, once, when the app starts on the full bar. Koro stays down until it lets him rise.
  // Nothing of the bar's is asked here: the theme around it is still being built (the first draw syncs Koro).
  if (deps.startup === true && formNow === "full") {
    bootDown = true;
    startup = playStartup({
      loop,
      tab,
      words: deps.words.home[dayPart(new Date(deps.now()).getHours())],
      rise: () => {
        bootDown = false;
        syncDog();
      },
      end: () => {
        startup = null;
        syncDog();
      },
      listen: (target, type, handler, options) => own.listen(target, type, handler, options),
    });
  }

  own.add(() => {
    startup?.finish();
    morphStop?.();
    node.remove();
  });

  return {
    node,
    tab,
    dog,
    areas() {
      if (!deps.atRest()) return [];
      const list: HTMLElement[] = dog.areas();
      if (formNow !== "quiet" || morphing !== null) list.push(tab);
      for (const el of [chip, hint, suggest.node, menu.node, menu.fly, quietDot]) if (el.dataset["on"] === "true") list.push(el);
      return list;
    },
    refresh() {
      if (focused() || suggest.isOpen()) {
        const n = suggest.update(input.value, rowsFor(snap(), input.value, words, { ask: host.ask, openHome: () => deps.openHome(), openSettings: (section) => deps.openSettings(section), sections: deps.words.set.sections, openDetail: deps.openDetail, done: () => undefined }));
        suggest.open(focused() && n > 0);
      }
      render();
    },
    followUp(placeholder) {
      input.value = "";
      this.focusAsk();
      input.placeholder = placeholder;
    },
    focusAsk() {
      const s = snap();
      if (isHidden(s)) ask({ type: "hide-for", minutes: 0 });
      shrunk = false;
      if ((isQuiet(s) || isHidden(s)) && !peek) peek = true;
      render();
      input.focus();
      input.select();
    },
    hold,
    syncDog,
    sizeChanged: settle,
    form: () => formNow,
    motionChanged() {
      if (loop.reduced()) morphStop?.();
      render();
    },
    dev: {
      frames: () => loop.frames(),
      pending: () => loop.running(),
      shrinkNow: () => shrinkNow(true),
      wakeAt(ms) {
        if (formNow !== "small") shrinkNow(true);
        morphStop?.();
        wakeHold = ms;
        shrunk = false;
        render();
      },
    },
  };

}
