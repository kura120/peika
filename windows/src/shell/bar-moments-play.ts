// The moments, played. A moment is a class that carries a CSS animation, or a
// Web Animation (the pass of light), and both end by themselves: the class is
// taken off at `animationend`, the animation is dropped when it finishes. No
// timer and no frame is asked for here: the delay of a pass is the animation's
// own `delay`, and the throttle reads the clock it is given. At rest, after a
// moment ends, nothing is running and nothing is left on a node.

import type { Disposer } from "./dispose";
import type { Moment } from "./bar-moments";
import { h } from "./bar-dom";

/** The same kind of moment does not play again within this many ms. */
export const THROTTLE_MS = 2000;
const EASE = "cubic-bezier(.35, 0, .3, 1)";

/** One pass of light: the overlay that shows it only while it runs, and the band that moves. */
export interface Pass {
  readonly shine: HTMLElement;
  readonly band: HTMLElement;
  readonly delay: number;
  readonly duration: number;
}

/** What is on screen to play on. Each is asked when a moment plays, so only what is there is used. */
export interface MomentNodes {
  dots(): readonly HTMLElement[];
  /** The glow layer of each plate on show. */
  glows(): readonly HTMLElement[];
  passes(kind: "open" | "home"): readonly Pass[];
  /** The row a moment is about, when it is on screen. */
  rows(target: string | undefined): readonly HTMLElement[];
  /** Where an answer settles when its row is not there. */
  settle(): readonly HTMLElement[];
  timers(): readonly HTMLElement[];
  lights(): readonly HTMLElement[];
}

export interface MomentsDeps {
  readonly own: Disposer;
  /** The theme root: `data-motion` is read from it. */
  readonly root: HTMLElement;
  readonly now: () => number;
  readonly visible: () => boolean;
  readonly closing: () => boolean;
  readonly rtl: boolean;
  readonly nodes: MomentNodes;
}

export interface Moments {
  play(list: readonly Moment[]): void;
  /** Ends every moment that is running, now. */
  stop(): void;
  /** How many moments are running. */
  running(): number;
}

/** The layers a plate carries from the day it is built: empty and invisible until a moment plays. */
export interface Layers {
  readonly shine: HTMLElement | null;
  readonly band: HTMLElement | null;
  readonly glow: HTMLElement;
}

export function addLayers(plate: HTMLElement, withShine: boolean): Layers {
  const glow = h("span", "pk-bar-glow");
  glow.setAttribute("aria-hidden", "true");
  let shine: HTMLElement | null = null;
  let band: HTMLElement | null = null;
  if (withShine) {
    band = h("span", "pk-bar-shine-band");
    shine = h("span", "pk-bar-shine", band);
    shine.setAttribute("aria-hidden", "true");
    plate.append(shine);
  }
  plate.append(glow);
  return { shine, band, glow };
}

interface Run {
  readonly end: () => void;
  /** The node it plays on has left the page. */
  readonly gone: () => boolean;
}

const detached = (node: Node): boolean => (node as { isConnected?: boolean }).isConnected === false;

export function createMoments(deps: MomentsDeps): Moments {
  const { own, root, now, nodes } = deps;
  const runs = new Set<Run>();
  const lastAt = new Map<string, number>();

  /** Adds the class to the node; it comes off at the animation's end, or at once when nothing started. */
  const tag = (node: HTMLElement, name: string): boolean => {
    if (node.classList.contains(name)) return false;
    node.classList.add(name);
    const offs: (() => void)[] = [];
    let over = false;
    const run: Run = {
      end: () => {
        if (over) return;
        over = true;
        runs.delete(run);
        for (const off of offs) off();
        node.classList.remove(name);
      },
      gone: () => detached(node),
    };
    // The end of this moment's own animation: on the node, or on a part of it (the timer's clock).
    const onEnd = (event: Event): void => {
      const target = event.target;
      const ended = (event as { animationName?: string }).animationName;
      if (target !== null && node.contains(target as Node) && (ended === undefined || ended.startsWith(`${name}-`))) run.end();
    };
    offs.push(own.listen(node, "animationend", onEnd), own.listen(node, "animationcancel", onEnd));
    runs.add(run);
    // Nothing to animate here (the node is not shown): do not wait for an end that will not come.
    if (typeof node.getAnimations === "function" && node.getAnimations({ subtree: true }).length === 0) {
      run.end();
      return false;
    }
    return true;
  };

  const tagAll = (list: readonly HTMLElement[], name: string): boolean => {
    let played = false;
    for (const node of list) if (tag(node, name)) played = true;
    return played;
  };

  /** One pass: the overlay's opacity and the band's transform, both Web Animations, both dropped when they finish. */
  const pass = (one: Pass): boolean => {
    if (typeof one.band.animate !== "function" || typeof one.shine.animate !== "function") return false;
    const from = deps.rtl ? "translateX(110%)" : "translateX(-110%)";
    const to = deps.rtl ? "translateX(-330%)" : "translateX(330%)";
    const timing = { duration: one.duration, delay: one.delay, fill: "none" as const };
    const fade = one.shine.animate([{ opacity: 0 }, { opacity: 1, offset: 0.14 }, { opacity: 1, offset: 0.86 }, { opacity: 0 }], { ...timing, easing: "linear" });
    const move = one.band.animate([{ transform: from }, { transform: to }], { ...timing, easing: EASE });
    const list = [fade, move];
    let left = list.length;
    const offs: (() => void)[] = [];
    let over = false;
    const run: Run = {
      end: () => {
        if (over) return;
        over = true;
        runs.delete(run);
        for (const off of offs) off();
        for (const animation of list) animation.cancel();
      },
      gone: () => detached(one.shine),
    };
    const settle = (): void => {
      left -= 1;
      if (left <= 0) run.end();
    };
    for (const animation of list) offs.push(own.listen(animation, "finish", settle), own.listen(animation, "cancel", settle));
    runs.add(run);
    return true;
  };

  const start = (moment: Moment): boolean => {
    switch (moment.kind) {
      case "start": {
        const dots = tagAll(nodes.dots(), "pk-moment-start");
        const glows = tagAll(nodes.glows(), "pk-moment-start");
        return dots || glows;
      }
      case "open":
      case "home": {
        let played = false;
        for (const one of nodes.passes(moment.kind)) if (pass(one)) played = true;
        return played;
      }
      case "request": {
        const dots = tagAll(nodes.dots(), "pk-moment-request");
        const glows = tagAll(nodes.glows(), "pk-moment-request");
        return dots || glows;
      }
      case "answer": {
        const rows = nodes.rows(moment.target);
        return tagAll(rows.length > 0 ? rows : nodes.settle(), "pk-moment-answer");
      }
      case "finish": {
        // The row bows out when it is still on screen; the dot's pulse plays either way.
        const rows = tagAll(nodes.rows(moment.target), "pk-moment-finish");
        const dots = tagAll(nodes.dots(), "pk-moment-finish");
        return rows || dots;
      }
      case "timer":
        return tagAll(nodes.timers(), "pk-moment-timer");
      case "quiet":
        return tagAll(nodes.lights(), "pk-moment-quiet");
    }
  };

  const play = (list: readonly Moment[]): void => {
    if (own.disposed) return;
    prune();
    for (const moment of list) {
      // Under "reduced", or with no resolver at all, nothing moves.
      if (root.dataset["motion"] !== "full") continue;
      if (!deps.visible() || deps.closing()) continue;
      const at = now();
      const last = lastAt.get(moment.kind);
      if (last !== undefined && at - last < THROTTLE_MS) continue;
      if (start(moment)) lastAt.set(moment.kind, at);
    }
  };

  /** A moment whose node has gone is over: its class went with the node. */
  const prune = (): void => {
    for (const run of [...runs]) if (run.gone()) run.end();
  };

  const stop = (): void => {
    for (const run of [...runs]) run.end();
  };
  own.add(stop);
  return { play, stop, running: () => (prune(), runs.size) };
}
