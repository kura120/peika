// The dog on the bar: he looks over the bar's top edge with his paws on it,
// and a click on him opens Home. He ducks behind the bar while it is not the
// full bar at rest, and while you type. The picture is in dog-draw.ts.
//
// He is still: the canvas is drawn once when he is up. What moves is a duck or
// a peek (a tween that ends) and, every few seconds, one flick of one ear; in
// between one timeout is waiting and no frame. With motion reduced, or a page
// nobody sees, not even that.

import { h } from "./bar-dom";
import type { Disposer } from "./dispose";
import { CANVAS, DOWN, UP, drawDog, type DogPose } from "./dog-draw";
import { linear, seg, easeInOut, easeOut, type Loop } from "./loop";

export interface DogDeps {
  readonly own: Disposer;
  /** The bar's one frame loop; it says whether motion is reduced. */
  readonly loop: Loop;
  readonly hidden?: () => boolean;
  readonly scale?: () => number;
}

export interface Dog {
  /** He, as a button at the middle of the bar's top edge. Only his head and ears take the pointer. */
  readonly node: HTMLButtonElement;
  /** Up over the edge, or down behind it. */
  set(up: boolean): void;
  isUp(): boolean;
  /** What can be pressed: his ears and his head, none while he is down. */
  areas(): HTMLElement[];
  /** The pixel ratio or the motion setting may have changed. */
  refresh(): void;
}

export const RISE_MS = 460;
export const DUCK_MS = 160;
const FLICK_MS = 520;
/** From one flick to the next: uneven, so it never reads as a beat. */
export const FLICK_GAPS = [7200, 10400, 6300, 12100] as const;
const MAX_SCALE = 3;

/** A spring's last part: a little too far, then back. */
const over = (t: number): number => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);

/** Coming up, `u` from 0 to 1: the paws take the edge, then the head follows. */
export const risePose = (from: DogPose, u: number): DogPose => ({
  paws: from.paws + (1 - from.paws) * easeOut(seg(u, 0, 0.5)),
  head: from.head + (1 - from.head) * over(seg(u, 0.22, 1)),
  earL: from.earL * (1 - u) + 0.16 * Math.sin(Math.PI * seg(u, 0.4, 1)),
  earR: from.earR * (1 - u) + 0.16 * Math.sin(Math.PI * seg(u, 0.4, 1)),
});
/** Going down: the head first, the paws let go last. */
export const duckPose = (from: DogPose, u: number): DogPose => ({
  head: from.head * (1 - easeInOut(seg(u, 0, 0.75))),
  paws: from.paws * (1 - seg(u, 0.2, 1)),
  earL: from.earL * (1 - u),
  earR: from.earR * (1 - u),
});
/** One flick of an ear: out, back past its place, and still. */
export const flickAt = (u: number): number => 0.34 * Math.sin(Math.PI * 2.5 * u) * Math.pow(1 - u, 1.6);

export function createDog(deps: DogDeps): Dog {
  const { own, loop } = deps;
  const hidden = deps.hidden ?? ((): boolean => typeof document !== "undefined" && document.visibilityState === "hidden");
  const scaleNow = (): number => {
    const raw = deps.scale ? deps.scale() : typeof window === "undefined" ? 1 : window.devicePixelRatio;
    return Math.min(MAX_SCALE, Math.max(1, Number.isFinite(raw) && raw > 0 ? raw : 1));
  };
  const canvas = h("canvas", "pk-dog-canvas");
  canvas.setAttribute("aria-hidden", "true");
  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  const ears = h("span", "pk-dog-ears");
  const head = h("span", "pk-dog-head");
  const node = h("button", "pk-dog", canvas, ears, head);
  node.type = "button";
  node.tabIndex = -1;

  let up = false;
  let pose: DogPose = DOWN;
  let drawnAt = 0;
  let stopMove: (() => void) | null = null;
  let stopWait: (() => void) | null = null;
  let turn = 0;

  const draw = (next: DogPose): void => {
    pose = next;
    if (!ctx) return;
    const scale = scaleNow();
    const width = Math.round(CANVAS.width * scale);
    if (canvas.width !== width) {
      canvas.width = width;
      canvas.height = Math.round(CANVAS.height * scale);
    }
    drawnAt = scale;
    drawDog(ctx, pose, scale);
  };
  const still = (): boolean => loop.reduced() || hidden();

  const settle = (): void => {
    stopMove?.();
    stopMove = null;
    draw(up ? UP : DOWN);
  };
  function move(ms: number, at: (u: number) => DogPose): void {
    stopMove?.();
    stopMove = null;
    if (still()) {
      settle();
      wait();
      return;
    }
    stopMove = loop.tween(ms, (u) => draw(at(u)), linear, () => {
      stopMove = null;
      draw(up ? UP : DOWN);
      wait();
    });
  }
  /** The next flick of an ear. */
  function wait(): void {
    stopWait?.();
    stopWait = null;
    if (!up || still() || own.disposed) return;
    stopWait = own.timeout(() => {
      stopWait = null;
      const left = turn % 2 === 1;
      turn += 1;
      if (!up || stopMove !== null) return;
      move(FLICK_MS, (u) => ({ ...UP, earL: left ? flickAt(u) : 0, earR: left ? 0 : flickAt(u) }));
    }, FLICK_GAPS[turn % FLICK_GAPS.length] ?? FLICK_GAPS[0]);
  }
  if (typeof document !== "undefined") {
    own.listen(document, "visibilitychange", () => {
      settle();
      wait();
    });
  }

  return {
    node,
    set(next) {
      if (next === up) return;
      up = next;
      if (up) node.dataset["up"] = "true";
      else delete node.dataset["up"];
      node.tabIndex = up ? 0 : -1;
      stopWait?.();
      stopWait = null;
      const from = pose;
      if (up) move(RISE_MS, (u) => risePose(from, u));
      else move(DUCK_MS, (u) => duckPose(from, u));
    },
    isUp: () => up,
    areas: () => (up ? [ears, head] : []),
    refresh() {
      if (loop.reduced() && stopMove !== null) settle();
      else if (scaleNow() !== drawnAt) draw(pose);
      if (stopMove === null && (stopWait === null) === (up && !still())) wait();
    },
  };
}
