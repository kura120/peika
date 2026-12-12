// The dev panel's "Real mic level": the microphone's loudness drives the
// voice wave, nothing else. getUserMedia into an AnalyserNode, read each frame
// as a level and a few frequency bands; no recorder, nothing stored or sent.
// Off by default; the stream and the audio context close as soon as Listening
// ends.
//
// So that it visibly follows speech at any microphone gain (round 9), both are
// relative to the room: a noise floor that follows the quiet between words
// (falls at once, rises slowly), and a ceiling that follows the loudest recent
// speech (rises at once, falls over a few seconds). Normal talking then fills
// most of the height; the room's hiss sits under a small gate and reads as 0,
// so silence stays calm.

/** How many bands: low to high across the voice (log-spaced, 120 Hz to 5 kHz). */
export const BANDS = 6;

export interface Mic {
  /** The level now, 0 to 1 (0 until the microphone is open). */
  level(): number;
  /** The bands now, 0 to 1 each, low to high (valid after level()). */
  bands(): Float32Array;
  close(): void;
}

/** A loudness (dB) relative to a tracked floor and ceiling. */
class Range {
  private floor = NaN;
  private ceil = NaN;
  private readonly minSpan: number;
  constructor(minSpan: number) {
    this.minSpan = minSpan;
  }
  /** `db` now, `dt` ms since the last: 0 (the room) to 1 (the loudest recent). */
  read(db: number, dt: number): number {
    // Digital silence (the stream not flowing yet): no reading at all.
    if (!(db > -95)) return 0;
    // The first reading is the room (nobody speaks the instant Listening opens).
    if (Number.isNaN(this.floor)) {
      this.floor = db;
      this.ceil = db + this.minSpan;
    }
    // The floor drops to any quieter moment at once and creeps up (~1.5 dB/s),
    // so the gaps between words hold it down but a noisier room lifts it.
    this.floor = db < this.floor ? db : this.floor + Math.min(db - this.floor, 0.0015 * dt);
    // The ceiling jumps to a louder moment and sinks back over ~4 s.
    this.ceil = db > this.ceil ? db : this.ceil - (this.ceil - db) * Math.min(1, dt / 4000);
    const span = Math.max(this.minSpan, this.ceil - this.floor);
    const x = (db - this.floor - 4) / span;
    // A gate over the hiss, then a gentle curve so mid speech already shows big.
    return Math.pow(Math.max(0, Math.min(1, x / 0.92)), 0.8);
  }
}

export async function openMic(): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  an.smoothingTimeConstant = 0.1;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  const spec = new Float32Array(an.frequencyBinCount);
  // The bins of each band.
  const hz = ctx.sampleRate / an.fftSize;
  const edges = Array.from({ length: BANDS + 1 }, (_, i) => 120 * Math.pow(5000 / 120, i / BANDS));
  const bins = edges.slice(0, -1).map((lo, i) => [Math.max(1, Math.floor(lo / hz)), Math.max(Math.floor(lo / hz) + 1, Math.ceil(edges[i + 1] / hz))] as const);
  const whole = new Range(20);
  const ranges = bins.map(() => new Range(22));
  const out = new Float32Array(BANDS);
  let last = performance.now();
  let closed = false;
  return {
    level: () => {
      if (closed) return 0;
      const now = performance.now();
      const dt = Math.min(100, now - last);
      last = now;
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      const lvl = whole.read(20 * Math.log10(Math.max(1e-5, rms)), dt);
      an.getFloatFrequencyData(spec);
      bins.forEach(([a, b], i) => {
        // The band's power (from the bins' dB), as dB again.
        let p = 0;
        for (let j = a; j < b; j++) p += Math.pow(10, Math.max(-140, spec[j]) / 10);
        out[i] = ranges[i].read(10 * Math.log10(p / (b - a) + 1e-14), dt);
      });
      return lvl;
    },
    bands: () => out,
    close: () => {
      if (closed) return;
      closed = true;
      for (const t of stream.getTracks()) t.stop();
      src.disconnect();
      void ctx.close();
    },
  };
}
