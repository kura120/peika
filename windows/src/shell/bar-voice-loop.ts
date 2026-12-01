// The one animation loop of the veil, and the only place that asks for its
// frames. It runs while the picture changes and stops with the last still one
// drawn: no frame is pending when nobody talks, when the page is hidden, or
// when the voice is ready. It also counts what a frame costs, and takes fewer
// threads when a frame costs too much.

import { isMoving, isSilent, LADDER, median, stepVeil, type Veil } from "./bar-voice-model";
import type { Disposer } from "./dispose";

/** Frames closer than this draw nothing: 60 a second at most, 30 while listening to silence. */
const GAP_MS = 15;
const SILENT_GAP_MS = 31;
const MAX_DT = 0.05;
const WINDOW = 60;
const BUDGET_MS = 8;

export interface LoopDeps {
  readonly veil: Veil;
  readonly draw: (threads: number) => void;
  readonly clear: () => void;
  /** ms, for what a frame costs. */
  readonly clock: () => number;
  /** ms, when the frame is; the cost clock without it. */
  readonly frameClock?: () => number;
  readonly hidden: () => boolean;
  /** The veil closed to nothing: cleared, and no frame follows. */
  readonly closed: () => void;
  readonly onFrame?: ((ms: number, threads: number) => void) | undefined;
  /** For a development page: the threads to begin with. */
  readonly threads?: number | undefined;
}

export interface VoiceLoop {
  /** Asks for a frame unless one is pending. */
  start(): void;
  stop(): void;
  /** A new opening: all the threads again. */
  reset(): void;
  threads(): number;
}

export function createVoiceLoop(own: Disposer, deps: LoopDeps): VoiceLoop {
  const frameClock = deps.frameClock ?? deps.clock;
  const first = (): number => Math.max(0, LADDER.findIndex((count) => count === deps.threads));
  let rung = first();
  let costs: number[] = [];
  let last: number | null = null;
  let pending = false;
  let cancel: (() => void) | null = null;

  const ask = (): void => {
    if (pending || own.disposed || deps.hidden()) return;
    pending = true;
    cancel = own.frame(tick);
  };
  const threads = (): number => LADDER[rung] ?? LADDER[0];

  const weigh = (ms: number): void => {
    costs.push(ms);
    if (costs.length > WINDOW) costs.shift();
    if (costs.length < WINDOW || rung >= LADDER.length - 1 || median(costs) <= BUDGET_MS) return;
    rung += 1;
    costs = [];
  };

  function tick(): void {
    pending = false;
    cancel = null;
    if (deps.hidden()) {
      last = null;
      return;
    }
    const at = frameClock();
    if (last !== null && at - last < (isSilent(deps.veil) ? SILENT_GAP_MS : GAP_MS)) {
      ask();
      return;
    }
    const dt = last === null ? 1 / 60 : Math.min(MAX_DT, Math.max(0, (at - last) / 1000));
    last = at;
    const began = deps.clock();
    stepVeil(deps.veil, dt);
    if (deps.veil.open === 0 && deps.veil.state === "ready") {
      last = null;
      deps.clear();
      deps.closed();
      return;
    }
    const drawn = threads();
    deps.draw(drawn);
    const ms = deps.clock() - began;
    weigh(ms);
    deps.onFrame?.(ms, drawn);
    if (isMoving(deps.veil)) ask();
    else last = null;
  }

  return {
    start: ask,
    stop() {
      cancel?.();
      cancel = null;
      pending = false;
      last = null;
    },
    reset() {
      rung = first();
      costs = [];
    },
    threads,
  };
}
