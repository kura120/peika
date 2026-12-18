// SoundEngine — port of SoundEngine.swift.
// The 29 WAVs are the macOS app's own files (see SOUNDS_DIR in vite.config.ts);
// they are served at /sounds/<name>.wav. Default volume 0.12, slider range 0–0.2,
// exactly like the Mac player, and several sounds may overlap.
// A file of the user's own in the sounds folder (src-tauri/src/sounds.rs)
// replaces a sound; one that doesn't decode falls back to the built-in one.

import { Bridge } from "./bridge";

export const SOUND_NAMES = [
  "peek", "open", "close", "hover", "blip", "slap", "annoyed", "dizzy", "greet",
  "work", "finish", "error", "approval", "question", "approve", "gulp", "tick",
  "send", "love", "pop", "proud", "wink", "yawn", "attach", "think", "search",
  "rate", "sleep", "greeting",
] as const;

export type SoundName = (typeof SOUND_NAMES)[number];

/**
 * How late a sound may still start when its file was not decoded yet. Past
 * this the moment it belonged to is gone, so it is dropped rather than heard
 * out of place.
 */
const LATE_MS = 750;

/**
 * Nothing is read or decoded up front: the audio context is made on the first
 * sound, and each sound is decoded the first time it plays, then kept. A
 * window that never plays a sound (the toasts, mostly) never holds an audio
 * thread or a decoded buffer.
 */
class SoundEngine {
  enabled = true;
  volume = 0.12;

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  /** One decode per sound, shared by every play that waits on it. */
  private loads = new Map<string, Promise<AudioBuffer | null>>();
  /** The sounds the user's folder replaces, read once per (re)load. */
  private own: Promise<Set<string>> | null = null;
  /** Bumped by `reload()`, so a decode started before it doesn't land after it. */
  private generation = 0;
  private idleTimer: number | null = null;
  /** The sounds a file of the user's own replaces, among those decoded so far. */
  customized = new Set<string>();
  /** Sounds still playing, by name, so one can be faded out (the greeting). */
  private playing = new Map<string, Set<{ src: AudioBufferSourceNode; gain: GainNode }>>();
  /** When each sound was last faded out: a play still waiting on its file from before then stays quiet. */
  private fadedAt = new Map<string, number>();

  /** The audio context, made the first time a sound needs it. Null where the webview has none. */
  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = this.volume;
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.master = master;
    return ctx;
  }

  /** Reads the sounds folder again (Settings → Reload sounds): each sound is decoded afresh the next time it plays. */
  async reload(): Promise<void> {
    this.generation++;
    this.buffers.clear();
    this.loads.clear();
    this.own = null;
    this.customized = new Set();
    await this.ownSounds();
  }

  private ownSounds(): Promise<Set<string>> {
    this.own ??= Bridge.customSounds(SOUND_NAMES).then(
      (names) => new Set(names ?? []),
      () => new Set<string>(),
    );
    return this.own;
  }

  /** `name` decoded, from the user's file when there is one that decodes, else the built-in one. */
  private load(name: string): Promise<AudioBuffer | null> {
    const ctx = this.context();
    if (!ctx) return Promise.resolve(null);
    let pending = this.loads.get(name);
    if (!pending) {
      const generation = this.generation;
      pending = this.decode(ctx, name).then((found) => {
        if (generation !== this.generation) return null;
        if (found) {
          this.buffers.set(name, found.buffer);
          if (found.own) this.customized.add(name);
        }
        return found?.buffer ?? null;
      });
      this.loads.set(name, pending);
    }
    return pending;
  }

  private async decode(ctx: AudioContext, name: string): Promise<{ buffer: AudioBuffer; own: boolean } | null> {
    if ((await this.ownSounds()).has(name)) {
      try {
        const bytes = await Bridge.customSound(name);
        if (bytes && bytes.byteLength > 0) return { buffer: await ctx.decodeAudioData(bytes), own: true };
      } catch {
        /* not a format this webview decodes: the built-in sound stays */
      }
    }
    try {
      const res = await fetch(`/sounds/${name}.wav`);
      if (!res.ok) return null;
      return { buffer: await ctx.decodeAudioData(await res.arrayBuffer()), own: false };
    } catch {
      /* a missing sound must never break the island */
      return null;
    }
  }

  /** WebView2 can hand us a suspended context; call after any user input. */
  resume() {
    if (this.idleTimer != null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    void this.ctx?.resume();
  }

  /**
   * Called when the island goes quiet. A running AudioContext keeps an audio
   * thread and its render quantum alive even with nothing playing, which shows
   * up as a steady trickle of CPU on a machine that is supposed to be idle.
   *
   * The delay covers the tail of whatever just played — suspending mid-sound
   * would clip it — and `play()` resumes the context on its own.
   */
  idle() {
    if (!this.ctx || this.ctx.state !== "running" || this.idleTimer != null) return;
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = null;
      void this.ctx?.suspend();
    }, 1500);
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(0.2, v));
    if (this.master) this.master.gain.value = this.volume;
  }

  setEnabled(on: boolean) {
    this.enabled = on;
  }

  play(name: SoundName | string) {
    if (!this.enabled) return;
    const buf = this.buffers.get(name);
    if (buf) {
      this.start(name, buf);
      return;
    }
    // Not decoded yet: decode it now and play it if it is still on time.
    const asked = performance.now();
    void this.load(name).then((loaded) => {
      if (!loaded || !this.enabled) return;
      if (performance.now() - asked > LATE_MS) return;
      if ((this.fadedAt.get(name) ?? -Infinity) >= asked) return;
      this.start(name, loaded);
    });
  }

  private start(name: string, buf: AudioBuffer) {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    if (this.idleTimer != null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (ctx.state === "suspended") void ctx.resume();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    src.connect(gain);
    gain.connect(master);
    const voice = { src, gain };
    let voices = this.playing.get(name);
    if (!voices) this.playing.set(name, (voices = new Set()));
    voices.add(voice);
    src.onended = () => {
      voices.delete(voice);
      gain.disconnect();
    };
    src.start();
  }

  /** Fades every playing copy of `name` to silence over `seconds`, then stops it. */
  fadeOut(name: string, seconds: number) {
    this.fadedAt.set(name, performance.now());
    const ctx = this.ctx;
    const voices = this.playing.get(name);
    if (!ctx || !voices) return;
    const t = ctx.currentTime;
    for (const { src, gain } of voices) {
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(gain.gain.value, t);
      gain.gain.linearRampToValueAtTime(0, t + seconds);
      try {
        src.stop(t + seconds);
      } catch {
        /* already stopped */
      }
    }
  }
}

export const Sound = new SoundEngine();
