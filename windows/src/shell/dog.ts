// The dog on the bar: he looks over the frame's top edge with his paws on it,
// and a click on him opens Home. He ducks behind it in the small form and
// while you type. The picture is in dog-draw.ts, what he does in dog-moods.ts.
//
// At rest he is still: the canvas is drawn once. What moves is a duck or a peek
// (they end) and, every few seconds, one flick of one ear; in between one
// timeout is waiting and no frame. He moves on only while he listens, thinks or
// speaks. With motion reduced, or a page nobody sees, each mood is one picture.

import { h } from "./bar-dom";
import type { Disposer } from "./dispose";
import { follow } from "./bar-voice-model";
import { CANVAS, DOWN, STILL, UP, drawDog, drawMini, type DogAct, type DogPose } from "./dog-draw";
import { mixActs, PLAYS, wordsAt, type Mood } from "./dog-moods";
import { seg, easeInOut, easeOut, type Loop } from "./loop";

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
  /** Up over the edge, or down behind it; `quick` when the edge under him goes at once. */
  set(up: boolean, quick?: boolean): void;
  isUp(): boolean;
  /** What he does while he is up. Another `key` plays the same mood again. */
  feel(mood: Mood, key?: string): void;
  mood(): Mood;
  /** How loud the voice is now: yours while he listens, his own while he speaks. */
  level(level: number): void;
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
/** His ears' spring: how stiff, how damped, and how much a move of his head pulls them. */
const EAR_K = 420;
const EAR_D = 13;
const EAR_PULL = 0.011;
/** The squash as he lands on the edge, ms. */
const LAND_MS = 300;
const squashAt = (t: number): number => 0.07 * Math.sin(Math.PI * Math.min(1, t / LAND_MS) * 2) * (1 - t / LAND_MS);
/** From one mood into the next. */
const BLEND_MS = 240;
/** His eyes close as he ducks, and open as he comes up. */
const DOZE_MS = 80;
const OPEN_MS = 560;
/** No loudness told for this long: nobody measures it, so his mouth goes by itself. */
const LEVEL_MS = 260;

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
  let act: DogAct = STILL;
  let drawnAt = 0;
  /** The way up or down, or a flick, while it is under way. */
  let way: { readonly ms: number; readonly at: (u: number) => DogPose; t: number } | null = null;
  let mood: Mood = "rest";
  let key = "";
  /** The time in the mood, and what he did before it; null once he is still in it. */
  let play: { t: number; readonly from: DogAct } | null = null;
  let stopTick: (() => void) | null = null;
  let stopWait: (() => void) | null = null;
  let turn = 0;
  let goal = 0;
  let loud = 0;
  /** Since the last loudness (ms). */
  let quietFor = Infinity;
  // His ears hang a little behind his head, on a spring, so a move ends softly instead of dead.
  let lag = 0;
  let lagV = 0;
  let headWas: number | null = null;
  /** A squash as he lands (ms into it), or null. */
  let landing: number | null = null;

  const draw = (): void => {
    if (!ctx) return;
    const scale = scaleNow();
    const width = Math.round(CANVAS.width * scale);
    if (canvas.width !== width) {
      canvas.width = width;
      canvas.height = Math.round(CANVAS.height * scale);
    }
    drawnAt = scale;
    // What the spring and the squash add: not kept in `act`, so a mood blends from what he does, not from a bounce.
    const shown = lag === 0 && landing === null ? act : { ...act, earL: act.earL + lag, earR: act.earR + lag, squash: act.squash + (landing === null ? 0 : squashAt(landing)) };
    drawDog(ctx, pose, scale, shown);
  };
  const still = (): boolean => loop.reduced() || hidden();

  const settle = (): void => {
    stopTick?.();
    stopTick = null;
    way = null;
    play = null;
    lag = 0;
    lagV = 0;
    headWas = null;
    landing = null;
    pose = up ? UP : DOWN;
    act = PLAYS[mood].still;
    draw();
  };
  function tick(_now: number, dt: number): boolean {
    if (still()) {
      settle();
      return false;
    }
    if (way !== null) {
      way.t += dt;
      const u = Math.min(1, way.t / way.ms);
      pose = way.at(u);
      if (u >= 1) {
        // Up: he lands on the edge with a little squash.
        if (way.ms === RISE_MS) landing = 0;
        way = null;
        pose = up ? UP : DOWN;
      }
    }
    if (landing !== null) {
      landing += dt;
      if (landing >= LAND_MS) landing = null;
    }
    if (play !== null) {
      const { ms, at } = PLAYS[mood];
      const blend = mood === "sleep" ? DOZE_MS : play.from.eyes < 0.5 && mood !== "yawn" ? OPEN_MS : BLEND_MS;
      play.t += dt;
      quietFor += dt;
      const told = quietFor < LEVEL_MS;
      loud = follow(loud, told ? goal : mood === "speak" ? wordsAt(play.t) : 0, dt, 30, 70);
      const t = Math.min(play.t, ms);
      act = mixActs(play.from, at(t, loud), easeInOut(Math.min(1, play.t / blend)));
      if (play.t >= Math.max(ms, blend)) play = null;
    }
    // Nobody sees him behind the bar.
    if (!up && way === null) {
      play = null;
      lag = 0;
      lagV = 0;
      landing = null;
    }
    // The spring: where his head is (units, up is more) pulls the ears the other way as it moves.
    const head = (1 - pose.head) * -300 + act.lift;
    // Up flings them out a little, down lets them fall in.
    if (headWas !== null) lagV += (head - headWas) * EAR_PULL;
    headWas = head;
    const s = Math.min(dt, 32) / 1000;
    lagV += (-EAR_K * lag - EAR_D * lagV) * s;
    lag += lagV * s;
    if (Math.abs(lag) < 0.002 && Math.abs(lagV) < 0.02 && way === null && play === null) {
      lag = 0;
      lagV = 0;
    }
    draw();
    if (way !== null || play !== null || lag !== 0 || landing !== null) return true;
    headWas = null;
    stopTick = null;
    wait();
    return false;
  }
  function go(): void {
    stopWait?.();
    stopWait = null;
    if (still()) {
      settle();
      return;
    }
    stopTick ??= loop.want(tick);
  }
  /** Still again: the next flick of an ear, or the mood once more. */
  function wait(): void {
    stopWait?.();
    stopWait = null;
    if (!up || still() || own.disposed) return;
    const { again } = PLAYS[mood];
    if (again === undefined && mood !== "rest" && mood !== "tell") return;
    stopWait = own.timeout(
      () => {
        stopWait = null;
        if (!up || stopTick !== null) return;
        if (again !== undefined) play = { t: 0, from: act };
        else {
          const left = turn % 2 === 1;
          turn += 1;
          way = { ms: FLICK_MS, t: 0, at: (u) => ({ ...UP, earL: left ? flickAt(u) : 0, earR: left ? 0 : flickAt(u) }) };
        }
        go();
      },
      again ?? FLICK_GAPS[turn % FLICK_GAPS.length] ?? FLICK_GAPS[0],
    );
  }
  if (typeof document !== "undefined") {
    own.listen(document, "visibilitychange", () => {
      settle();
      // Seen again: what goes on goes on.
      if (up && !still() && PLAYS[mood].ms === Infinity) {
        play = { t: 0, from: act };
        go();
      } else wait();
    });
  }

  return {
    node,
    set(next, quick = false) {
      if (next === up) return;
      up = next;
      if (up) node.dataset["up"] = "true";
      else delete node.dataset["up"];
      node.tabIndex = up ? 0 : -1;
      const from = pose;
      way = up ? { ms: RISE_MS, t: 0, at: (u) => risePose(from, u) } : { ms: quick ? DUCK_MS * 0.6 : DUCK_MS, t: 0, at: (u) => duckPose(from, u) };
      if (up) play = { t: 0, from: act };
      go();
    },
    isUp: () => up,
    feel(next, nextKey = "") {
      if (next === mood && nextKey === key) return;
      mood = next;
      key = nextKey;
      node.dataset["mood"] = mood;
      if (!up && way === null) {
        // Behind the bar he changes unseen; asleep, he opens his eyes as he comes up.
        if (mood === "sleep") act = PLAYS.sleep.still;
        return;
      }
      play = { t: 0, from: act };
      go();
    },
    mood: () => mood,
    level(next) {
      goal = Number.isFinite(next) ? Math.min(1, Math.max(0, next)) : 0;
      quietFor = 0;
    },
    areas: () => (up ? [ears, head] : []),
    refresh() {
      if (loop.reduced() && (stopTick !== null || stopWait !== null)) {
        stopWait?.();
        stopWait = null;
        settle();
      } else if (!still() && up && stopTick === null && PLAYS[mood].ms === Infinity) {
        play = { t: 0, from: act };
        go();
      } else if (scaleNow() !== drawnAt) draw();
      if (stopTick === null && stopWait === null && up) wait();
    },
  };
}

/** His head alone, for a small place. It is a still picture, drawn when it changes. */
export interface MiniDog {
  readonly node: HTMLElement;
  wake(awake: boolean): void;
}
export function miniDog(size: number, awake: boolean): MiniDog {
  const node = h("canvas", "pk-dog-mini");
  node.setAttribute("aria-hidden", "true");
  // Sharp enough for any screen: it is so small that it costs nothing.
  node.width = size * MAX_SCALE;
  node.height = size * MAX_SCALE;
  const ctx = typeof node.getContext === "function" ? node.getContext("2d") : null;
  let shown: boolean | null = null;
  const wake = (next: boolean): void => {
    if (next === shown) return;
    shown = next;
    node.dataset["awake"] = String(next);
    if (ctx) drawMini(ctx, node.width, next);
  };
  wake(awake);
  return { node, wake };
}
