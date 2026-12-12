// Peika's sounds, made in code with the Web Audio API: no sound file, nothing
// borrowed. One small family, soft and warm like the glass: sine bells with a
// faint glassy overtone, a few muted triangle notes, breaths of filtered noise,
// all in D major (D, F#, A, B), through a short synthetic room and a limiter.
//
// One function per cue. Each checks the switches (Settings → Notifications):
// interface sounds on, the volume, Quiet (only the needs-you cue may sound in
// Quiet, if "Even in Quiet" is on). The AudioContext is made on the first
// click or key (browsers keep it mute until then); a cue asked for while it
// may not play yet is dropped, never queued. Between cues the context is
// suspended: no node runs while nothing sounds.

export type NeedsSound = "chime" | "knock" | "two" | "none";
export const NEEDS_SOUNDS: ReadonlyArray<readonly [NeedsSound, string]> = [
  ["chime", "Soft chime"],
  ["knock", "Knock"],
  ["two", "Two notes"],
  ["none", "None"],
];

export interface SoundPrefs {
  /** Interface sounds: everything but the needs-you cue. */
  ui: boolean;
  /** 0 to 100: drives the master gain. */
  volume: number;
  /** The needs-you cue. */
  needs: NeedsSound;
  /** The needs-you cue sounds in Quiet too. */
  evenInQuiet: boolean;
}

const KEY = "peika-proto.sounds";
const DEFAULTS: SoundPrefs = { ui: true, volume: 60, needs: "chime", evenInQuiet: true };

function load(): SoundPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<SoundPrefs>;
    return {
      ui: typeof p.ui === "boolean" ? p.ui : DEFAULTS.ui,
      volume: typeof p.volume === "number" && p.volume >= 0 && p.volume <= 100 ? p.volume : DEFAULTS.volume,
      needs: NEEDS_SOUNDS.some(([k]) => k === p.needs) ? (p.needs as NeedsSound) : DEFAULTS.needs,
      evenInQuiet: typeof p.evenInQuiet === "boolean" ? p.evenInQuiet : DEFAULTS.evenInQuiet,
    };
  } catch {
    return { ...DEFAULTS };
  }
}
const prefs = load();

export const soundPrefs = (): Readonly<SoundPrefs> => prefs;
export function setSoundPref<K extends keyof SoundPrefs>(k: K, v: SoundPrefs[K]): void {
  prefs[k] = v;
  localStorage.setItem(KEY, JSON.stringify(prefs));
  if (k === "volume" && ac && master) master.gain.setTargetAtTime(gainOf(prefs.volume), ac.currentTime, 0.03);
}

/** Whether Peika is in Quiet now (main.ts tells: the Quiet switch, or a video full screen). */
let quietNow: () => boolean = () => false;
export function soundsQuiet(f: () => boolean): void {
  quietNow = f;
}

/** The volume as a gain: a square law, so the slider's middle is about half as loud. 60 % = 0.5, 100 % = 1.4. */
const gainOf = (v: number): number => 1.4 * Math.pow(Math.max(0, Math.min(100, v)) / 100, 2);

// ── The context ──────────────────────────────────────────────────────────

let ac: AudioContext | null = null;
let master: GainNode | null = null;
/** Where every voice goes: dry to the master, and a little to the room. */
let bus: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
/** The room's tail, after the last note. */
const TAIL = 1.5;
let busyUntil = 0;
let sleepId = 0;

function audio(): AudioContext | null {
  if (ac) return ac;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  const c = new Ctor({ latencyHint: "interactive" });
  ac = c;
  master = c.createGain();
  master.gain.value = gainOf(prefs.volume);
  // A safety net, not a sound: nothing here should reach it.
  const limit = c.createDynamicsCompressor();
  limit.threshold.value = -10;
  limit.knee.value = 6;
  limit.ratio.value = 12;
  limit.attack.value = 0.002;
  limit.release.value = 0.2;
  bus = c.createGain();
  bus.gain.value = 1;
  const room = c.createConvolver();
  room.buffer = roomIR(c, 1.4);
  const send = c.createGain();
  send.gain.value = 0.2;
  bus.connect(master);
  bus.connect(send).connect(room).connect(master);
  master.connect(limit).connect(c.destination);
  // White noise, 1 s, for the breaths and knocks.
  noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return c;
}

/** A small, soft room: stereo noise, darkened, dying away over `secs`. */
function roomIR(c: AudioContext, secs: number): AudioBuffer {
  const n = Math.floor(c.sampleRate * secs);
  const b = c.createBuffer(2, n, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let y = 0;
    for (let i = 0; i < n; i++) {
      // A one-pole low-pass on the noise: a warm tail, no hiss.
      y += 0.28 * (Math.random() * 2 - 1 - y);
      d[i] = y * Math.pow(1 - i / n, 3.2);
    }
  }
  return b;
}

/** Keeps the context awake until `until` (context time), then suspends it. */
function hold(until: number): void {
  if (!ac) return;
  busyUntil = Math.max(busyUntil, until);
  window.clearTimeout(sleepId);
  const sleep = (): void => {
    if (!ac) return;
    const left = busyUntil - ac.currentTime;
    if (left > 0.02) sleepId = window.setTimeout(sleep, left * 1000 + 40);
    else void ac.suspend().catch(() => {});
  };
  sleepId = window.setTimeout(sleep, Math.max(0, until - ac.currentTime) * 1000 + 40);
}

/** The first click or key makes the context (and leaves it asleep until a cue). */
function unlock(): void {
  removeEventListener("pointerdown", unlock, true);
  removeEventListener("keydown", unlock, true);
  const c = audio();
  if (!c) return;
  void c.resume().then(
    () => hold(c.currentTime + 0.05),
    () => {},
  );
}
addEventListener("pointerdown", unlock, true);
addEventListener("keydown", unlock, true);

type Kind = "ui" | "needs";
function allowed(kind: Kind, preview: boolean): boolean {
  if (prefs.volume <= 0) return false;
  if (preview) return true;
  if (kind === "needs") return prefs.needs !== "none" && (!quietNow() || prefs.evenInQuiet);
  return prefs.ui && !quietNow();
}

/**
 * Plays a cue `len` seconds long, built at context time `at`. If the context
 * may not run yet (no click or key so far), the cue is dropped: a sound that
 * comes late is worse than none.
 */
function play(kind: Kind, len: number, build: (c: AudioContext, at: number) => void, preview = false): void {
  if (!allowed(kind, preview)) return;
  const c = audio();
  if (!c) return;
  const asked = performance.now();
  const run = (): void => {
    if (c.state !== "running" || performance.now() - asked > 250) return;
    const at = c.currentTime + 0.012;
    build(c, at);
    hold(at + len + TAIL);
  };
  if (c.state === "running") run();
  else void c.resume().then(run, () => {});
}

// ── Voices ───────────────────────────────────────────────────────────────

interface Tone {
  f: number;
  /** Glides to this frequency over `glide` seconds. */
  to?: number;
  glide?: number;
  type?: OscillatorType;
  peak: number;
  attack?: number;
  /** Seconds from the peak to silence (an exponential fall). */
  decay: number;
  /** A low-pass, Hz. */
  lp?: number;
  pan?: number;
  detune?: number;
}

/** Disconnects a voice's nodes once its source ends: nothing lingers. */
function wire(src: AudioScheduledSourceNode, chain: AudioNode[], pan = 0): void {
  if (!ac || !bus) return;
  let node: AudioNode = src;
  for (const n of chain) node = node.connect(n);
  const nodes: AudioNode[] = [src, ...chain];
  if (pan) {
    const p = ac.createStereoPanner();
    p.pan.value = pan;
    node = node.connect(p);
    nodes.push(p);
  }
  node.connect(bus);
  src.onended = () => nodes.forEach((n) => n.disconnect());
}

function envelope(c: AudioContext, at: number, peak: number, attack: number, decay: number): GainNode {
  const g = c.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  g.gain.setValueAtTime(0, at + attack + decay + 0.01);
  return g;
}

function tone(c: AudioContext, at: number, o: Tone): void {
  const osc = c.createOscillator();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(o.f, at);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, at + (o.glide ?? 0.1));
  if (o.detune) osc.detune.value = o.detune;
  const attack = o.attack ?? 0.006;
  const chain: AudioNode[] = [];
  if (o.lp) {
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = o.lp;
    f.Q.value = 0.5;
    chain.push(f);
  }
  chain.push(envelope(c, at, o.peak, attack, o.decay));
  wire(osc, chain, o.pan);
  osc.start(at);
  osc.stop(at + attack + o.decay + 0.03);
}

/** A soft glass bell: the note, a faint octave and a fainter twelfth that die first. */
function bell(c: AudioContext, at: number, f: number, peak: number, decay: number, pan = 0): void {
  tone(c, at, { f, peak, decay, attack: 0.005, pan });
  tone(c, at, { f: f * 2, peak: peak * 0.16, decay: decay * 0.45, attack: 0.004, pan });
  tone(c, at, { f: f * 3, peak: peak * 0.05, decay: decay * 0.25, attack: 0.003, pan });
}

/** A muted mallet note: a triangle through a low-pass, and a tiny click. */
function mallet(c: AudioContext, at: number, f: number, peak: number, decay: number, lp = 2200, pan = 0): void {
  tone(c, at, { f, type: "triangle", peak, decay, attack: 0.004, lp, pan });
  tone(c, at, { f: f * 4, peak: peak * 0.05, decay: 0.05, attack: 0.002, pan });
}

/** A breath of noise through a band-pass that slides from f0 to f1. */
function breath(c: AudioContext, at: number, o: { f0: number; f1: number; q: number; peak: number; attack: number; decay: number; pan?: number }): void {
  if (!noiseBuf) return;
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  f.Q.value = o.q;
  f.frequency.setValueAtTime(o.f0, at);
  f.frequency.exponentialRampToValueAtTime(o.f1, at + o.attack + o.decay);
  wire(src, [f, envelope(c, at, o.peak, o.attack, o.decay)], o.pan);
  src.start(at);
  src.stop(at + o.attack + o.decay + 0.03);
}

// Notes (Hz), D major.
const F4 = 349.23;
const A4 = 440;
const D4 = 293.66;
const D5 = 587.33;
const E5 = 659.25;
const FS5 = 739.99;
const A5 = 880;
const B5 = 987.77;
const D6 = 1174.66;
const FS6 = 1479.98;

// ── Cues ─────────────────────────────────────────────────────────────────

/** Start-up, with the animation (startup.ts): a breath as the orb wakes, a warm fifth under it, three notes rising as the bar draws out, a glint with the greeting. */
export function startup(): void {
  play("ui", 2.4, (c, t) => {
    breath(c, t, { f0: 350, f1: 1600, q: 0.9, peak: 0.05, attack: 0.45, decay: 0.6 });
    tone(c, t + 0.12, { f: D4, peak: 0.05, attack: 0.3, decay: 1.7, lp: 1500, pan: -0.15 });
    tone(c, t + 0.12, { f: A4, peak: 0.035, attack: 0.3, decay: 1.7, lp: 1500, pan: 0.15 });
    bell(c, t + 0.55, D5, 0.07, 1.0, -0.25);
    bell(c, t + 0.72, FS5, 0.075, 1.0, 0);
    bell(c, t + 0.9, A5, 0.08, 1.0, 0.25);
    tone(c, t + 1.12, { f: D6, peak: 0.03, attack: 0.01, decay: 1.2, detune: -4, pan: 0.1 });
    tone(c, t + 1.12, { f: D6, peak: 0.03, attack: 0.01, decay: 1.2, detune: 4, pan: 0.1 });
  });
}

/** Home or Settings opens: a short sine that slides up a fifth, with a puff of air. */
export function open(): void {
  play("ui", 0.25, (c, t) => {
    tone(c, t, { f: D5, to: A5, glide: 0.09, peak: 0.06, attack: 0.004, decay: 0.2, lp: 3000 });
    breath(c, t, { f0: 2000, f1: 4000, q: 0.7, peak: 0.018, attack: 0.02, decay: 0.1 });
  });
}

/** Home or Settings closes: the same, sliding down, a little softer. */
export function close(): void {
  play("ui", 0.25, (c, t) => {
    tone(c, t, { f: A5, to: D5, glide: 0.12, peak: 0.05, attack: 0.004, decay: 0.22, lp: 3000 });
    breath(c, t, { f0: 3500, f1: 1800, q: 0.7, peak: 0.015, attack: 0.02, decay: 0.1 });
  });
}

/** Listening starts: two bells up a fourth, quick (A5, D6). */
export function listenStart(): void {
  play("ui", 0.55, (c, t) => {
    bell(c, t, A5, 0.075, 0.35);
    bell(c, t + 0.075, D6, 0.07, 0.45);
  });
}

/** Listening ends without sending (stopped, cancelled): the same two, down. */
export function listenStop(): void {
  play("ui", 0.45, (c, t) => {
    bell(c, t, D6, 0.06, 0.3);
    bell(c, t + 0.075, A5, 0.06, 0.35);
  });
}

/** What was heard is sent: a breath that rises, and a tiny high tick as it leaves. */
export function send(): void {
  play("ui", 0.4, (c, t) => {
    breath(c, t, { f0: 700, f1: 2600, q: 1.1, peak: 0.065, attack: 0.05, decay: 0.22 });
    tone(c, t + 0.12, { f: FS6, peak: 0.035, attack: 0.003, decay: 0.12 });
  });
}

/** Done: a fifth (D5 + A5) and the octave above it a beat later. */
export function done(): void {
  play("ui", 1.45, (c, t) => {
    bell(c, t, D5, 0.05, 1.1, -0.1);
    bell(c, t, A5, 0.045, 1.1, 0.1);
    bell(c, t + 0.11, D6, 0.06, 1.3);
  });
}

/** An agent needs you: the chosen two-note cue. `preview`: Settings' "Hear it" (plays whatever the switches say). */
export function needs(preview = false, which: NeedsSound = prefs.needs): void {
  if (which === "none") return;
  play(
    "needs",
    1.1,
    (c, t) => {
      if (which === "chime") {
        // A soft door chime, down a fourth: A5, then E5; each with its octave below, faintly.
        bell(c, t, A5, 0.1, 0.7, -0.1);
        tone(c, t, { f: A5 / 2, peak: 0.03, decay: 0.6, attack: 0.006 });
        bell(c, t + 0.2, E5, 0.1, 0.9, 0.1);
        tone(c, t + 0.2, { f: E5 / 2, peak: 0.03, decay: 0.8, attack: 0.006 });
      } else if (which === "knock") {
        // Two soft knocks on wood: a low thump that drops, and a muffled click.
        for (const [dt, k] of [[0, 1], [0.15, 0.82]] as const) {
          tone(c, t + dt, { f: 240, to: 150, glide: 0.05, peak: 0.13 * k, attack: 0.002, decay: 0.11, lp: 900 });
          breath(c, t + dt, { f0: 1400, f1: 1200, q: 2, peak: 0.03 * k, attack: 0.001, decay: 0.03 });
        }
      } else {
        // Two mallet notes up a fourth, like a question: F#5, then B5.
        mallet(c, t, FS5, 0.11, 0.4);
        mallet(c, t + 0.16, B5, 0.11, 0.45);
      }
    },
    preview,
  );
}

/** A toast, or Undo: a soft tick that drops a little. */
export function toast(): void {
  play("ui", 0.18, (c, t) => tone(c, t, { f: 990, to: 740, glide: 0.05, peak: 0.05, attack: 0.003, decay: 0.12 }));
}

/** Files land on the shelf: a soft low thump, and a glint. */
export function drop(): void {
  play("ui", 0.6, (c, t) => {
    tone(c, t, { f: 190, to: 95, glide: 0.09, peak: 0.1, attack: 0.003, decay: 0.16, lp: 600 });
    bell(c, t + 0.07, D6, 0.035, 0.5);
  });
}

/** Didn't catch that: a muted minor third down, low and short (A4, F4). */
export function error(): void {
  play("ui", 0.5, (c, t) => {
    mallet(c, t, A4, 0.08, 0.32, 1100);
    mallet(c, t + 0.13, F4, 0.07, 0.32, 1100);
  });
}

/**
 * A request answered (round 10). Yes: a small bell that settles up a fourth
 * (A5 → D6, the listen-start pair, softer). No: one low muted note, a tap,
 * never a buzz — saying no is not an error.
 */
export function answer(kind: "yes" | "no"): void {
  play("ui", 0.6, (c, t) => {
    if (kind === "yes") {
      bell(c, t, A5, 0.05, 0.3);
      bell(c, t + 0.07, D6, 0.055, 0.45);
    } else {
      mallet(c, t, D4 * 2, 0.07, 0.28, 1200);
    }
  });
}

// ── Notifications (round 10) ─────────────────────────────────────────────
// Softer than the needs-you cue, each its own shape, all in D major. Interface
// sounds: off with them, and silent in Quiet (the card waits in Home then).

export type NoteSound = "finished" | "failed" | "timer" | "mail" | "shelf" | "peika";

export function note(kind: NoteSound): void {
  play("ui", 1.3, (c, t) => {
    if (kind === "finished") {
      // A small resolved third, low and warm: F#5 over D5.
      bell(c, t, D5, 0.045, 0.8, -0.1);
      bell(c, t + 0.09, FS5, 0.05, 1.0, 0.1);
    } else if (kind === "failed") {
      // Two muted mallets stepping down a tone, short: noticed, not alarming.
      mallet(c, t, E5, 0.06, 0.3, 1400);
      mallet(c, t + 0.14, D5, 0.06, 0.4, 1400);
    } else if (kind === "timer") {
      // A kitchen timer, as a soft bell: three quick taps of A5, then D6.
      for (let i = 0; i < 3; i++) bell(c, t + i * 0.13, A5, 0.045, 0.22);
      bell(c, t + 0.42, D6, 0.055, 0.8);
    } else if (kind === "mail") {
      // Paper: a short breath that falls, and a light high tick.
      breath(c, t, { f0: 3200, f1: 1600, q: 0.8, peak: 0.035, attack: 0.02, decay: 0.14 });
      tone(c, t + 0.08, { f: FS6, peak: 0.028, attack: 0.003, decay: 0.16 });
    } else if (kind === "shelf") {
      tone(c, t, { f: 190, to: 110, glide: 0.08, peak: 0.07, attack: 0.003, decay: 0.12, lp: 600 });
      bell(c, t + 0.06, A5, 0.03, 0.45);
    } else {
      // Peika itself: a glint, D6 then F#6, faint and bright.
      tone(c, t, { f: D6, peak: 0.03, attack: 0.008, decay: 0.7, detune: -4 });
      tone(c, t + 0.08, { f: FS6, peak: 0.025, attack: 0.008, decay: 0.8, detune: 4 });
    }
  });
}

/** After the volume changes: the toast tick at the new level. */
export function sample(): void {
  play("ui", 0.18, (c, t) => tone(c, t, { f: 990, to: 740, glide: 0.05, peak: 0.05, attack: 0.003, decay: 0.12 }), true);
}

/** Every cue, for the dev panel (played whatever the switches say). */
export const CUES: ReadonlyArray<readonly [string, () => void]> = [
  ["Start-up", () => withPreview(startup)],
  ["Open", () => withPreview(open)],
  ["Close", () => withPreview(close)],
  ["Listen", () => withPreview(listenStart)],
  ["Stop", () => withPreview(listenStop)],
  ["Send", () => withPreview(send)],
  ["Done", () => withPreview(done)],
  ["Needs: chime", () => needs(true, "chime")],
  ["Needs: knock", () => needs(true, "knock")],
  ["Needs: two notes", () => needs(true, "two")],
  ["Toast", () => withPreview(toast)],
  ["Drop", () => withPreview(drop)],
  ["Error", () => withPreview(error)],
  ["Allowed", () => withPreview(() => answer("yes"))],
  ["Denied", () => withPreview(() => answer("no"))],
  ["Note: finished", () => withPreview(() => note("finished"))],
  ["Note: failed", () => withPreview(() => note("failed"))],
  ["Note: timer", () => withPreview(() => note("timer"))],
  ["Note: mail", () => withPreview(() => note("mail"))],
  ["Note: shelf", () => withPreview(() => note("shelf"))],
  ["Note: Peika", () => withPreview(() => note("peika"))],
];
/** Runs a cue as a preview: the switches and Quiet are ignored (the volume is not). */
function withPreview(f: () => void): void {
  const was = { ui: prefs.ui, q: quietNow };
  prefs.ui = true;
  quietNow = () => false;
  try {
    f();
  } finally {
    prefs.ui = was.ui;
    quietNow = was.q;
  }
}
