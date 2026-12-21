// Peika's orb: the state it shows, and when it is drawn. The picture is in
// orb-draw.ts. One OrbSet per mounted theme owns everything that moves:
//   - an orb draws once when its state changes (and when its size, the pixel
//     ratio or the motion setting changes);
//   - one frame loop, through the theme's Disposer like the voice's, runs only
//     while an orb that is on show is Listening or Thinking, the page is
//     visible and motion is allowed; in every other state no timer and no
//     frame is pending, once the fade into or out of Quiet (DIM_MS) is over;
//   - the bar's own orb (`alive`) is the one exception at rest: its colours
//     drift and it breathes, about 24 small pictures a second on a timer, only
//     while it is on show, the page is visible and motion is allowed;
//   - from one state to another it changes over MIX_MS: the rings grow out of
//     the sphere and sink back into it;
//   - the voice's loudness is listened to only while the rings are drawn.
// Dispose stops all of it.

import type { Snapshot, ThemeStreams } from "../contract/index";
import { needsYou } from "./bar-model";
import { h } from "./bar-dom";
import type { Disposer } from "./dispose";
import { easeInOut } from "./loop";
import { drawEdge, drawOrb, mixPose, ORB_SPREAD, poseOf, type OrbPose, type OrbState } from "./orb-draw";

export type { OrbState } from "./orb-draw";
export { ORB_STATES } from "./orb-draw";

/**
 * Which of the five states the theme shows, from what the snapshot says.
 * The voice, while it hears, speaks or thinks, comes first (Peika speaks with
 * the rings it listens with); then a request or a question that waits for the
 * user; then quiet mode; else resting. A feed that is not live says nothing.
 */
export function orbStateOf(snap: Pick<Snapshot, "voice" | "quick" | "jobs" | "questions" | "requestRoom">): OrbState {
  const voice = snap.voice;
  if (voice.feed.state === "live") {
    if (voice.state === "listening" || voice.state === "speaking") return "listening";
    if (voice.state === "thinking") return "thinking";
  }
  const held = snap.requestRoom.feed.state === "live" && snap.requestRoom.count > 0;
  if (held || needsYou(snap)) return "needs";
  if (snap.quick.feed.state === "live" && snap.quick.quiet) return "quiet";
  return "resting";
}

/** Into Quiet and out of it the orb dims and lights up: one picture fades into the other. */
const DIM_MS = 450;
const dims = (from: OrbState, to: OrbState): boolean => (from === "quiet" || to === "quiet") && !moves(from) && !moves(to);

const moves = (state: OrbState): boolean => state === "listening" || state === "thinking";

/** Into Listening, Thinking and back. */
const MIX_MS = 420;
const mixes = (from: OrbState, to: OrbState): boolean => from !== "quiet" && to !== "quiet" && (moves(from) || moves(to));

/** Frames closer than this draw nothing (a screen of 120 or 144 a second gets about 60 to 70). */
const GAP_MS = 12;
/** At rest its colours drift slowly: 24 pictures a second, on a timer. */
const IDLE_MS = 42;
const MAX_DT = 0.1;
/** With no loudness for this long while the rings are out, Peika speaks (or listens with none told): the rings move by themselves. */
const SILENT_MS = 400;
/** The life of the bar's orb: one turn of its colours, and one breath, in seconds. */
const DRIFT_S = 18;
const BREATH_S = 5.2;
/** One turn of the arc, in seconds. */
const TURN_S = 1.4;
const TAU = Math.PI * 2;
const MAX_SCALE = 3;

export interface Orb {
  /** The place it fills: a box of `size` px that the canvas overflows, without taking part in the layout. */
  readonly node: HTMLElement;
  /** ORB_SPREAD times the box, centred on it. */
  readonly canvas: HTMLCanvasElement;
  readonly size: number;
  state(): OrbState;
  set(state: OrbState): void;
  /** Waking from the small form: draws it once more with its colours turned by `turn` radians and its glow times `glow`; (0, 1) is the plain picture. */
  wake(turn: number, glow: number): void;
  /** Takes it out of the set (its canvas stays where it is). */
  remove(): void;
}

export interface Edge {
  readonly node: HTMLCanvasElement;
  set(on: boolean): void;
  /** The plate may have a new size. */
  refresh(): void;
  remove(): void;
}

export interface OrbDeps {
  readonly own: Disposer;
  readonly streams: ThemeStreams;
  /** The theme's root, where `data-motion` is. */
  readonly theme: HTMLElement;
  /** Tests and previews: a clock in ms, whether the page is hidden, the pixel ratio. */
  readonly clock?: () => number;
  readonly hidden?: () => boolean;
  readonly scale?: () => number;
}

export interface OrbSet {
  /** A canvas of `size` px that shows the state it is given; `shown` says whether it is on screen now. A `fixed` one keeps its state when the set changes; one that is `alive` moves at rest too, while that says so. */
  orb(size: number, shown: () => boolean, state?: OrbState, fixed?: boolean, view?: (state: OrbState) => OrbState, alive?: () => boolean): Orb;
  /** The warm rim for a plate: it shows only while the set's state is `needs`. */
  edge(plate: HTMLElement, radius: number): Edge;
  /** Every orb and edge of the set takes this state. */
  set(state: OrbState): void;
  state(): OrbState;
  /** What is on show, the pixel ratio or a plate's size may have changed. */
  refresh(): void;
  /** The theme's `data-motion` changed. */
  motionChanged(): void;
  /** Whether a frame is waiting, for a development page. */
  loopOn(): boolean;
  dispose(): void;
}

interface Entry {
  readonly orb: Orb;
  readonly shown: () => boolean;
  readonly ctx: CanvasRenderingContext2D | null;
  state: OrbState;
  /** `size|scale|state|reduced` of the picture on the canvas. */
  drawn: string;
  readonly fixed: boolean;
  /** How this orb shows the set's state (the bar at rest never turns warm). */
  readonly view: (state: OrbState) => OrbState;
  readonly alive: (() => boolean) | null;
  /** What is drawn now, and the change under way (its start is null until the first frame). */
  pose: OrbPose;
  mixing: { readonly from: OrbPose; start: number | null } | null;
  /** The wake's turn and glow, while it plays. */
  turn: number;
  glow: number;
  /** While it dims: what was on the canvas, the picture it fades into, and when it began (null until the first frame). */
  fade: { readonly from: HTMLCanvasElement; readonly to: HTMLCanvasElement; start: number | null } | null;
}

export function createOrbSet(deps: OrbDeps): OrbSet {
  const mine = deps.own.child();
  const clock = deps.clock ?? ((): number => performance.now());
  const hidden = deps.hidden ?? ((): boolean => typeof document !== "undefined" && document.visibilityState === "hidden");
  const scaleNow = (): number => {
    const raw = deps.scale ? deps.scale() : typeof window === "undefined" ? 1 : window.devicePixelRatio;
    return Math.min(MAX_SCALE, Math.max(1, Number.isFinite(raw) && raw > 0 ? raw : 1));
  };
  const systemReduces = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  // The theme's own setting (written by bar-motion.ts); without one, what the system says.
  const reduced = (): boolean => {
    const set = deps.theme.dataset["motion"];
    return set === undefined ? systemReduces?.matches === true : set === "reduced";
  };

  const entries = new Set<Entry>();
  const edges = new Set<{ readonly node: HTMLCanvasElement; readonly plate: HTMLElement; readonly radius: number; readonly ctx: CanvasRenderingContext2D | null; drawn: string; on: boolean }>();
  let theState: OrbState = "resting";
  let spin = 0;
  let target = 0;
  let level = 0;
  let level2 = 0;
  /** Seconds of life drawn so far: the drift goes on from where it stood. */
  let life = 0;
  let heardAt = -Infinity;
  let last: number | null = null;
  let cancelIdle: (() => void) | null = null;
  /** The picture at rest has just been drawn by its own timer. */
  let drifting = false;
  let cancelFrame: (() => void) | null = null;
  let leaveStream: (() => void) | null = null;
  let stopped = false;

  const canvasOf = (className: string): { node: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } => {
    const node = h("canvas", className);
    node.setAttribute("aria-hidden", "true");
    const ctx = typeof node.getContext === "function" ? node.getContext("2d") : null;
    return { node, ctx };
  };

  const frameOf = (e: Entry, scale: number, calm: boolean) => {
    const plain = { state: e.state, size: e.orb.size, scale, spin, level, level2, reduced: calm, turn: e.turn, glowScale: e.glow };
    const posed = e.mixing === null ? plain : { ...plain, pose: e.pose };
    if (e.alive === null || calm || e.state === "quiet") return posed;
    const wave = (seconds: number, shift = 0): number => Math.sin((life * TAU) / seconds + shift);
    return {
      ...posed,
      turn: e.turn + (life * TAU) / DRIFT_S,
      glowScale: e.glow * (1 + 0.2 * wave(BREATH_S, -0.6)),
      breath: 1 + 0.03 * wave(BREATH_S),
      driftX: 0.2 * wave(7.3),
      driftY: 0.2 * wave(9.1, 1.2),
    };
  };

  const sizeCanvas = (e: Entry, scale: number): void => {
    const px = Math.round(e.orb.size * ORB_SPREAD * scale);
    if (e.orb.canvas.width !== px) {
      e.orb.canvas.width = px;
      e.orb.canvas.height = px;
      e.drawn = "";
    }
  };

  const keyOf = (e: Entry, scale: number, calm: boolean): string => `${e.orb.size}|${scale}|${e.state}|${calm}|${e.turn}|${e.glow}`;

  /** Draws the picture again only if what it shows is not what is on the canvas. */
  const paint = (e: Entry, force = false): void => {
    if (!e.ctx) return;
    const scale = scaleNow();
    const calm = reduced();
    sizeCanvas(e, scale);
    // A moving picture is drawn by the loop; a still one is kept while nothing it shows has changed.
    const key = keyOf(e, scale, calm);
    if (!force && key === e.drawn) return;
    e.drawn = key;
    e.fade = null;
    drawOrb(e.ctx, frameOf(e, scale, calm));
  };

  /** Gives an orb its next state: at once, or fading when it goes into Quiet or out of it. */
  const change = (e: Entry, next: OrbState): void => {
    const was = e.state;
    const from = e.pose;
    e.state = next;
    e.pose = poseOf(next);
    e.mixing = null;
    if (e.ctx && mixes(was, next) && !stopped && !mine.disposed && !hidden() && !reduced() && e.shown()) {
      // From what it shows now, even halfway through another change: nothing jumps.
      e.fade = null;
      e.pose = from;
      e.mixing = { from, start: null };
      return;
    }
    if (!e.ctx || !dims(was, next) || stopped || mine.disposed || hidden() || reduced() || !e.shown()) {
      paint(e);
      return;
    }
    const scale = scaleNow();
    sizeCanvas(e, scale);
    const old = canvasOf("");
    const to = canvasOf("");
    if (!old.ctx || !to.ctx) {
      paint(e);
      return;
    }
    for (const one of [old.node, to.node]) {
      one.width = e.orb.canvas.width;
      one.height = e.orb.canvas.height;
    }
    // What is on the canvas now, even halfway through another fade: nothing jumps.
    old.ctx.drawImage(e.orb.canvas, 0, 0);
    drawOrb(to.ctx, frameOf(e, scale, false));
    e.drawn = keyOf(e, scale, false);
    e.fade = { from: old.node, to: to.node, start: null };
  };

  /** One moment of a fade; the last one is the plain picture. */
  const dim = (e: Entry, at: number): void => {
    if (!e.fade || !e.ctx) return;
    e.fade.start ??= at;
    const u = (at - e.fade.start) / DIM_MS;
    if (u >= 1) {
      paint(e, true);
      return;
    }
    const m = easeInOut(Math.max(0, u));
    const c = e.ctx;
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, e.orb.canvas.width, e.orb.canvas.height);
    // Added up, the two parts make one whole: the orb never thins out halfway.
    c.globalCompositeOperation = "lighter";
    c.globalAlpha = 1 - m;
    c.drawImage(e.fade.from, 0, 0);
    c.globalAlpha = m;
    c.drawImage(e.fade.to, 0, 0);
    c.restore();
  };

  const paintEdge = (edge: { readonly node: HTMLCanvasElement; readonly plate: HTMLElement; readonly radius: number; readonly ctx: CanvasRenderingContext2D | null; drawn: string; on: boolean }): void => {
    edge.node.dataset["on"] = String(edge.on);
    if (!edge.ctx) return;
    const width = edge.plate.offsetWidth || 0;
    const height = edge.plate.offsetHeight || 0;
    const scale = scaleNow();
    const key = `${width}x${height}@${scale}|${edge.on}`;
    if (key === edge.drawn || width <= 0 || height <= 0) return;
    edge.drawn = key;
    edge.node.width = Math.round(width * scale);
    edge.node.height = Math.round(height * scale);
    drawEdge(edge.ctx, width, height, scale, edge.radius, edge.on);
  };

  const live = (): Entry[] => [...entries].filter((e) => e.ctx !== null && e.shown() && (moves(e.state) || e.mixing !== null));
  const resting = (): Entry[] => [...entries].filter((e) => e.ctx !== null && e.alive !== null && e.fade === null && e.mixing === null && !moves(e.state) && e.state !== "quiet" && e.shown() && e.alive());
  const fading = (): Entry[] => [...entries].filter((e) => e.fade !== null && e.shown());
  /** The loop is wanted: something on show moves or dims, the page is seen, and motion is allowed. */
  const wantLoop = (): boolean => !stopped && !mine.disposed && !hidden() && !reduced() && (live().length > 0 || fading().length > 0);
  const wantIdle = (): boolean => !stopped && !mine.disposed && !hidden() && !reduced() && resting().length > 0;
  const wantStream = (): boolean => wantLoop() && live().some((e) => e.state === "listening");

  function tick(): void {
    cancelFrame = null;
    if (!wantLoop()) {
      last = null;
      run();
      return;
    }
    const at = clock();
    for (const e of fading()) dim(e, at);
    if (live().length === 0) {
      last = null;
      run();
      return;
    }
    if (last !== null && at - last < GAP_MS) {
      ask();
      return;
    }
    const dt = last === null ? 1 / 60 : Math.min(MAX_DT, Math.max(0, (at - last) / 1000));
    last = at;
    spin = (spin + (dt * TAU) / TURN_S) % TAU;
    life += dt;
    // The rings are never still: a slow swell under what is heard; with nothing told, the lilt of a voice.
    const s = at / 1000;
    const swell = 0.12 + 0.08 * Math.sin(s * 2.1);
    const lilt = 0.42 + 0.2 * Math.sin(s * 5.3) + 0.16 * Math.sin(s * 8.9 + 1);
    const want = leaveStream === null ? 0 : at - heardAt > SILENT_MS ? lilt : Math.max(target, swell);
    level += (want - level) * (1 - Math.exp(-dt * (want > level ? 13 : 6)));
    level2 += (level - level2) * (1 - Math.exp(-dt * 7));
    const scale = scaleNow();
    for (const e of live()) {
      if (e.mixing) {
        e.mixing.start ??= at;
        const u = (at - e.mixing.start) / MIX_MS;
        if (u >= 1) {
          e.mixing = null;
          e.pose = poseOf(e.state);
        } else e.pose = mixPose(e.mixing.from, poseOf(e.state), easeInOut(Math.max(0, u)));
      }
      sizeCanvas(e, scale);
      e.drawn = "";
      if (e.ctx) drawOrb(e.ctx, frameOf(e, scale, false));
      if (!moves(e.state) && e.mixing === null) e.drawn = keyOf(e, scale, false);
    }
    if (wantLoop()) ask();
    else {
      last = null;
      run();
    }
  }

  /** One picture of the orb at rest, and the next one asked for. */
  function drift(): void {
    cancelIdle = null;
    if (!wantLoop() && wantIdle()) {
      life += IDLE_MS / 1000;
      drawResting();
    }
    drifting = true;
    run();
    drifting = false;
  }

  function drawResting(): void {
    const scale = scaleNow();
    for (const e of resting()) {
      sizeCanvas(e, scale);
      if (e.ctx) drawOrb(e.ctx, frameOf(e, scale, false));
      e.drawn = keyOf(e, scale, false);
    }
  }

  function ask(): void {
    if (cancelFrame || mine.disposed) return;
    cancelFrame = mine.frame(tick);
  }

  /** Starts and stops what the state needs: the frame loop and the loudness. Nothing else is ever running. */
  function run(): void {
    if (mine.disposed) return;
    // A fade nobody can see, or with motion off, is over.
    const still = stopped || hidden() || reduced();
    for (const e of entries) {
      if (!(e.fade || e.mixing) || !(still || !e.shown())) continue;
      e.mixing = null;
      e.pose = poseOf(e.state);
      paint(e, true);
    }
    if (wantLoop()) ask();
    else if (cancelFrame) {
      cancelFrame();
      cancelFrame = null;
      last = null;
    }
    if (!cancelFrame && wantIdle()) {
      // Back from a still moment, or from the other orb: its colours are where that one left them.
      if (!cancelIdle && !drifting) drawResting();
      cancelIdle ??= mine.timeout(drift, IDLE_MS);
    }
    else if (cancelIdle) {
      cancelIdle();
      cancelIdle = null;
    }
    if (wantStream() && !leaveStream) {
      leaveStream = mine.add(
        deps.streams.voiceLevel((sample) => {
          target = Number.isFinite(sample.level) ? Math.min(1, Math.max(0, sample.level)) : 0;
          heardAt = clock();
        }),
      );
    } else if (!wantStream() && leaveStream) {
      leaveStream();
      leaveStream = null;
      target = 0;
      heardAt = -Infinity;
    }
    // While the rings sink back they settle; with no loop they are forgotten.
    if (!cancelFrame) {
      level = 0;
      level2 = 0;
    }
  }

  const redrawAll = (force: boolean): void => {
    for (const e of entries) paint(e, force);
    for (const edge of edges) paintEdge(edge);
  };

  if (typeof document !== "undefined") mine.listen(document, "visibilitychange", () => run());
  mine.add(() => {
    stopped = true;
    cancelFrame = null;
    cancelIdle = null;
    leaveStream = null;
  });

  return {
    orb(size, shown, state, fixed = false, view = (one: OrbState): OrbState => one, alive) {
      const { node: canvas, ctx } = canvasOf("pk-orb-canvas");
      const node = h("span", size >= 40 ? "pk-orb pk-orb-big" : "pk-orb", canvas);
      node.setAttribute("aria-hidden", "true");
      const entry: Entry = {
        orb: {
          node,
          canvas,
          size,
          state: () => entry.state,
          set(next) {
            if (next === entry.state) return;
            change(entry, next);
            run();
          },
          wake(turn, glow) {
            entry.turn = Number.isFinite(turn) ? turn : 0;
            entry.glow = Number.isFinite(glow) ? glow : 1;
            paint(entry);
          },
          remove() {
            entries.delete(entry);
            run();
          },
        },
        shown,
        ctx,
        state: state ?? view(theState),
        drawn: "",
        fixed,
        view,
        alive: alive ?? null,
        pose: poseOf(state ?? view(theState)),
        mixing: null,
        turn: 0,
        glow: 1,
        fade: null,
      };
      entries.add(entry);
      paint(entry);
      run();
      return entry.orb;
    },
    edge(plate, radius) {
      const { node, ctx } = canvasOf("pk-orb-edge");
      const edge = { node, plate, radius, ctx, drawn: "", on: theState === "needs" };
      edges.add(edge);
      paintEdge(edge);
      return {
        node,
        set(on) {
          if (on === edge.on) return;
          edge.on = on;
          paintEdge(edge);
        },
        refresh: () => paintEdge(edge),
        remove() {
          edges.delete(edge);
          node.remove();
        },
      };
    },
    set(state) {
      theState = state;
      for (const e of entries) {
        const shows = e.view(state);
        if (e.state === shows || e.fixed) continue;
        change(e, shows);
      }
      for (const edge of edges) {
        edge.on = state === "needs";
        paintEdge(edge);
      }
      run();
    },
    state: () => theState,
    refresh() {
      redrawAll(false);
      run();
    },
    motionChanged() {
      redrawAll(false);
      run();
    },
    loopOn: () => cancelFrame !== null,
    dispose() {
      mine.dispose();
    },
  };
}
