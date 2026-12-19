// The bar at rest, in the Peika glass look: the 500 x 52 pill you type in,
// with Peika's orb at its start, "Ask Peika anything", Ctrl K and, on hover,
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
import { MORPH_VARS, SHRINK_MS, WAKE_MS, idleLeft, mayShrink, morphVars, restForm, shrinkFrame, smallOrb, smallShape, wakeFrame, type RestForm } from "./bar-small";
import { cue } from "./cues";
import type { Disposer } from "./dispose";
import { fill } from "./locale";
import { createLoop, linear, type Loop } from "./loop";
import type { Orb, OrbSet } from "./orb";
import { restIcon } from "./rest-icons";
import { RIM_REACH, createRim, rimPoint, type Rim } from "./rim";
import { createTips, setTip, type Tips } from "./tip";
import type { Words } from "./words";

export interface RestDeps {
  readonly own: Disposer;
  readonly host: ThemeHost;
  readonly words: Words["bar"];
  /** The theme's root: tooltips live in it, `data-motion` is on it. */
  readonly theme: HTMLElement;
  readonly orbs: OrbSet;
  /** Peika's orb as a button, its live orb inside. */
  readonly dot: HTMLButtonElement;
  /** That live orb: the wake turns its colours. */
  readonly live: Orb;
  readonly locale: string;
  readonly now: () => number;
  /** Ids unique to this mount. */
  readonly uid: number;
  /** The bar is the resting bar: at rest, or under Home; not the toolbar, no voice in its place. */
  atRest(): boolean;
  /** Home is open: the bar stays full, its "···" shows, and it does not shrink. */
  inHome(): boolean;
  /** The orb was pressed in the full bar. */
  openBar(): void;
  openHome(): void;
  /** Settings, at a section when one is given. */
  openSettings(section?: SectionId): void;
  /** A session in the list opens its detail (without it, it opens where it runs). */
  openDetail?: ((id: string) => void) | undefined;
  /** What is on show changed: the press areas and the dot's place are told again. */
  changed(): void;
  /** Tests: a clock for the frame loop. */
  readonly clock?: () => number;
}

export interface RestView {
  /** The rest stage's content. */
  readonly node: HTMLElement;
  /** The pill (it keeps the class `pk-bar-tab`). */
  readonly tab: HTMLElement;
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
const HINT_MS = 4000;

const runningOf = (s: Snapshot): number => s.sessions.filter((one) => one.state === "working").length;

export function buildRest(deps: RestDeps): RestView {
  const { own, host, theme, orbs, dot } = deps;
  const words = deps.words.rest;
  const ask = (request: Parameters<ThemeHost["ask"]>[0]): void => {
    void host.ask(request).catch(() => undefined);
  };
  const loop: Loop = createLoop({ own, reduced: () => theme.dataset["motion"] === "reduced", ...(deps.clock ? { clock: deps.clock } : {}) });
  const id = (name: string): string => `pk-rest-${deps.uid}-${name}`;

  // ------------------------------------------------------------- the pill
  const tab = h("div", "pk-bar-tab pk-rest-bar");
  tab.dataset["form"] = "full";
  const shadow = h("span", "pk-rest-sh");
  const glow = h("span", "pk-rest-gl");
  const fillLayer = h("span", "pk-glass-fill");
  const ring = h("span", "pk-rest-ring");
  for (const layer of [shadow, glow, fillLayer, ring]) layer.setAttribute("aria-hidden", "true");

  /** The bar's form. Before the orbs: with motion on, making one asks at once which orbs are on show. */
  let formNow: RestForm = "full";

  // The orb: the live one, and the small form's grey one over it (it shows while small).
  let small = false;
  const grey: Orb = orbs.orb(30, () => deps.atRest() && small, "quiet", true);
  grey.node.classList.add("pk-rest-grey");
  dot.classList.add("pk-rest-dot");
  dot.append(grey.node);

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
  // The orb first: it is the pill's first button (and its first child), as the rest tab's dot was.
  tab.append(dot, shadow, glow, fillLayer, ring, input, ck, more, count);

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

  const quietOrb = orbs.orb(30, () => deps.atRest() && formNow === "quiet", "quiet", true);
  const quietCount = h("span", "pk-quiet-count");
  const quietDot = h("div", "pk-rest-glass pk-rest-quiet", h("span", "pk-glass-fill"), quietOrb.node, quietCount);
  quietDot.tabIndex = 0;
  quietDot.setAttribute("role", "button");

  let menuOpen = false;
  // The Ask Peika row leads with Peika's own orb, small: one canvas, moved into the row each time the list is drawn.
  let suggestOpen = (): boolean => false;
  const askOrb: Orb = orbs.orb(16, () => deps.atRest() && suggestOpen(), "resting", true);
  askOrb.node.classList.add("pk-sugg-orb");
  const suggest = buildSuggest(
    own,
    input,
    words,
    id("sugg"),
    () => {
      input.value = "";
      input.blur();
    },
    () => askOrb.node,
  );
  suggestOpen = () => suggest.isOpen();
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
      tips.hide();
      render();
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
  let morphing: "wake" | "shrink" | null = null;
  let morphStop: (() => void) | null = null;
  let chipHeld = false;
  let wakeHold: number | null = null;

  const snap = (): Snapshot => host.snapshot();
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
  const focused = (): boolean => document.activeElement === input;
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
      else shrinkNow(false);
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
    dot.style.removeProperty("--oc");
    grey.wake(0, 1);
    deps.live.wake(0, 1);
    morphing = null;
    then?.();
    void tab.offsetWidth;
    delete tab.dataset["snap"];
  };

  function morph(dir: "wake" | "shrink", done: () => void): void {
    morphStop?.();
    const running = runningOf(snap());
    const smallBox = smallShape(running);
    const orbAt = smallOrb(running);
    rim.reset();
    morphing = dir;
    tab.dataset["morph"] = dir;
    if (dir === "wake") chipHeld = true;
    const total = dir === "wake" ? WAKE_MS : SHRINK_MS;
    const frame = (t: number): void => {
      const f = dir === "wake" ? wakeFrame(t) : shrinkFrame(t);
      for (const [name, value] of Object.entries(morphVars(f, smallBox, orbAt))) tab.style.setProperty(name, value);
      if (dir === "wake") tab.dataset["lit"] = "true";
      // The live orb shows as the colour comes back; it swirls in under a soft glow.
      dot.style.setProperty("--oc", f.colour.toFixed(3));
      if (dir === "wake") deps.live.wake(f.twirl, 1 + 0.8 * f.glow);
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
      total,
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

  // -------------------------------------------------------------- render
  function setForm(next: RestForm): void {
    tab.dataset["form"] = next === "quiet" ? "gone" : next;
    small = next === "small";
    node.dataset["form"] = next;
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
    const next = restForm({ quiet, hidden, shrunk, peek });
    const was = formNow;
    formNow = next;
    if (next !== was) {
      const canMorph = atRest && motionFull();
      if (was === "small" && next === "full" && canMorph) {
        setForm("full");
        morph("wake", () => {
          chipHeld = false;
          render();
        });
        cue("open");
      } else if (was === "full" && next === "small" && canMorph) {
        morph("shrink", () => {
          setForm("small");
          deps.changed();
        });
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

    // The count beside the small orb, Quiet's count, the small form's names.
    const running = runningOf(s);
    count.textContent = running > 0 ? String(running) : "";
    tab.dataset["count"] = String(running > 0);
    const waiting = waitingOf(s);
    quietCount.textContent = waiting ? String(waiting.n) : "";
    quietDot.setAttribute("aria-label", waiting ? fill(words.quietDot, { n: waiting.n }) : deps.words.name);
    if (formNow === "small") setTip(dot, words.wake);
    else dot.dataset["pkTip"] = dot.getAttribute("aria-label") ?? "";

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
    const hintOn = atRest && hidden && hintUntil;
    hintText.textContent = s.prefs.hiddenUntil === null ? "" : fill(words.hidden, { time: clockTime(s.prefs.hiddenUntil, deps.locale) });
    if (hintOn) hint.dataset["on"] = "true";
    else delete hint.dataset["on"];
    undo.tabIndex = hintOn ? 0 : -1;

    if (atRest && formNow === "quiet") quietDot.dataset["on"] = "true";
    else delete quietDot.dataset["on"];
    quietDot.tabIndex = atRest && formNow === "quiet" ? 0 : -1;

    const typeable = atRest && formNow === "full";
    input.tabIndex = typeable ? 0 : -1;
    more.tabIndex = typeable ? 0 : -1;
    tab.dataset["asking"] = String(focused());
    if (menuOpen) tab.dataset["hot"] = "true";
    else delete tab.dataset["hot"];
    if (menu.isOpen()) menu.sync();
    syncCursor();
    armIdle();
    if (atRest) deps.changed();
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
  own.listen(input, "blur", () => {
    // A follow-up that was not asked goes with the caret.
    if (input.value === "") input.placeholder = words.ask;
    suggest.open(false);
    render();
    if (peek && !hovered) foldPeekLater();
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
      if (focused() || hovered) return;
      peek = false;
      render();
    }, PEEK_FOLD_MS);
  };
  own.listen(tab, "pointerenter", () => {
    hovered = true;
    idleStop?.();
    idleStop = null;
    peekStop?.();
    peekStop = null;
    if (formNow !== "small") return;
    // The small form opens under the pointer: a shrunk bar for good, a hidden one for a peek.
    if (isHidden(snap())) {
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
    if (formNow === "full") input.focus();
  });
  own.listen(tab, "focusin", () => {
    idleStop?.();
    idleStop = null;
  });
  own.listen(tab, "focusout", () => armIdle());
  own.listen(dot, "click", () => {
    // The small form's orb wakes it (a hidden one peeks); the full bar's opens the bar.
    if (formNow === "small") {
      if (isHidden(snap())) peek = true;
      else shrunk = false;
      render();
      return;
    }
    deps.openBar();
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
    if (rimOn()) rim.aim({ x: e.clientX, y: e.clientY });
    else rim.release();
  });
  own.listen(theme, "pointerleave", () => {
    nearBar(null);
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
            rim.release();
            return;
          }
          const r = theme.getBoundingClientRect();
          nearBar({ x: r.left + p.x, y: r.top + p.y });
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

  own.add(() => {
    morphStop?.();
    node.remove();
  });

  return {
    node,
    tab,
    areas() {
      if (!deps.atRest()) return [];
      const list: HTMLElement[] = [];
      if (formNow !== "quiet") list.push(tab);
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
    sizeChanged() {
      if (!deps.atRest()) {
        morphStop?.();
        menu.close(false);
        suggest.open(false);
        idleStop?.();
        idleStop = null;
      }
      render();
    },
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
