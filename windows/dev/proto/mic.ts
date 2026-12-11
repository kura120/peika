// The dev panel's "Real mic level": the microphone's loudness drives the
// voice wave, nothing else. getUserMedia into an AnalyserNode, read as a level
// each frame; no recorder, nothing stored or sent. Off by default; the stream
// and the audio context close as soon as Listening ends.

export interface Mic {
  /** The level now, 0 to 1 (0 until the microphone is open). */
  level(): number;
  close(): void;
}

export async function openMic(): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  an.smoothingTimeConstant = 0.2;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  let closed = false;
  return {
    level: () => {
      if (closed) return 0;
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      // Speech RMS is about 0.01 (quiet) to 0.2 (loud): a log scale over that.
      const db = 20 * Math.log10(Math.max(1e-5, rms));
      return Math.max(0, Math.min(1, (db + 50) / 38));
    },
    close: () => {
      if (closed) return;
      closed = true;
      for (const t of stream.getTracks()) t.stop();
      src.disconnect();
      void ctx.close();
    },
  };
}
