// The Plain theme's sounds: one when a request first appears, one when a
// session finishes or fails. Nothing that was already there when the page
// loaded sounds, and nothing sounds while Peika is paused. In Quiet, or hidden
// for an hour, only a request sounds: an agent is blocked on it. Over a
// fullscreen app a finished or failed session is silent, as in Classic
// (island/quiet.ts, Settings → General → "Quiet over fullscreen apps").
//
// The sounds are loaded the first time one plays, and the audio is put to
// sleep after it, so nothing runs while nothing sounds.

import type { Snapshot, ThemeHost } from "./contract/index";
import { Sound } from "./core/sound";
import { quietDecision, mayBeQuiet } from "./island/quiet";

export type PlainSound = "approval" | "question" | "finish" | "error";

export interface SoundPorts {
  /** The user's switch and volume, the fullscreen setting, and whether Peika is paused. */
  now(): { readonly paused: boolean; readonly quietWhenBusy: boolean };
  /** Whether a fullscreen app is in front, asked only when it matters. */
  busy(): Promise<boolean>;
  play(name: PlainSound): void;
}

type Heard = Pick<Snapshot, "requests" | "waiting">;

/** What is new since `before`: a request (its kind), and a session that ended. */
export function newSounds(before: Heard, after: Heard): { readonly request: "approval" | "question" | null; readonly ended: "finished" | "error" | null } {
  const asked = new Set(before.requests.map((one) => one.id));
  const told = new Set(before.waiting.map((one) => one.id));
  const request = after.requests.find((one) => !asked.has(one.id));
  const ended = after.waiting.filter((one) => !told.has(one.id) && (one.kind === "finished" || one.kind === "failed"));
  return {
    request: request === undefined ? null : request.risk === "ask" ? "question" : "approval",
    ended: ended.length === 0 ? null : ended.some((one) => one.kind === "failed") ? "error" : "finished",
  };
}

/** Follows the host from what it shows now. Returns the function that stops it. */
export function plainSounds(host: ThemeHost, ports: SoundPorts): () => void {
  let before: Heard = host.snapshot();
  let stopped = false;
  const stop = host.subscribe(() => {
    const snap = host.snapshot();
    const { request, ended } = newSounds(before, snap);
    before = snap;
    const { paused, quietWhenBusy } = ports.now();
    if (paused) return;
    // One sound at a time: a request matters more than a session that ended.
    if (request !== null) return ports.play(request);
    if (ended === null || snap.quick.quiet || snap.prefs.hiddenUntil !== null) return;
    const play = (busy: boolean): void => {
      if (!stopped && quietDecision(ended, busy, quietWhenBusy).sound) ports.play(ended === "error" ? "error" : "finish");
    };
    if (!mayBeQuiet(ended, quietWhenBusy)) play(false);
    else void ports.busy().then(play, () => play(false));
  });
  return () => {
    stopped = true;
    stop();
  };
}

/** Longer than any of the four sounds: then the audio goes to sleep. */
const SLEEP_MS = 2000;

/** Plays through the app's own sounds (core/sound.ts), each read the first time it plays. */
export function soundPlayer(): { play(name: PlainSound | "pop"): void; reload(): void; dispose(): void } {
  let sleep: number | null = null;
  let gone = false;
  const play = (name: PlainSound | "pop"): void => {
    if (!Sound.enabled) return;
    if (gone) return;
    // Each sound is read the first time it plays (core/sound.ts).
    Sound.play(name);
    if (sleep !== null) window.clearTimeout(sleep);
    sleep = window.setTimeout(() => {
      sleep = null;
      Sound.idle();
    }, SLEEP_MS);
  };
  return {
    play,
    reload: () => void Sound.reload().then(() => play("pop")),
    dispose() {
      gone = true;
      if (sleep !== null) window.clearTimeout(sleep);
      sleep = null;
      Sound.idle();
    },
  };
}
