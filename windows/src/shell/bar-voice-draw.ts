// Strokes one picture of the veil on a 2D canvas. Far threads are thinner and
// dimmer: that is the depth. In the dark the strokes add up like light; in the
// light they are ink. It holds nothing and starts nothing.

import { POINTS, VEIL, veilPair, weight, type Colour, type Shape, type Veil, type VeilColours } from "./bar-voice-model";

const rgba = (c: Colour, alpha: number): string => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${alpha < 0.004 ? 0 : Math.min(1, alpha).toFixed(3)})`;
const TAU = Math.PI * 2;

export interface DrawOptions {
  /** Device px per logical px. */
  readonly scale: number;
  /** Where the dot is in the canvas, in logical px from its left edge. */
  readonly origin: number;
  /** px of sideways lean per px of fall. */
  readonly lean: number;
  /** More contrast: thicker lines. */
  readonly strong: boolean;
}

export function clearVeil(c: CanvasRenderingContext2D, scale: number): void {
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, VEIL.width, VEIL.height);
}

export function drawVeil(c: CanvasRenderingContext2D, v: Veil, shape: Shape, colours: VeilColours, opts: DrawOptions): void {
  clearVeil(c, opts.scale);
  if (shape.count === 0) return;
  const [A, B] = veilPair(v, colours);
  const mute = weight(v, "muted");
  const heard = weight(v, "listening") + weight(v, "speaking");
  const glow = v.reduced && heard > 0 ? 0.45 + (0.55 * Math.round(v.level * 4)) / 4 : 1;
  const extra = opts.strong ? 0.5 : 0;
  const P = shape.points;
  c.save();
  c.setTransform(opts.scale, 0, opts.lean * opts.scale, opts.scale, opts.origin * opts.scale, VEIL.y * opts.scale);
  c.lineCap = "round";
  c.lineJoin = "round";
  if (colours.dark) c.globalCompositeOperation = "lighter";
  for (const i of shape.order) {
    const near = shape.near[i] ?? 0;
    const strength = shape.strength[i] ?? 0;
    const cut = shape.cut[i] ?? 99;
    const alpha = (0.1 + 0.9 * near * near) * strength * glow * (shape.thin[i] ?? 1);
    const at = i * POINTS * 3;
    const px = (j: number): number => P[at + j * 3] ?? 0;
    const py = (j: number): number => P[at + j * 3 + 1] ?? 0;
    const ex = px(POINTS - 1);
    const ey = py(POINTS - 1);
    const light = c.createLinearGradient(0, 0, ex * 0.6, Math.max(4, ey));
    light.addColorStop(0, rgba(A, alpha * 0.3));
    light.addColorStop(0.3, rgba(A, alpha * 0.75));
    light.addColorStop(0.68, rgba(B, alpha));
    light.addColorStop(1, rgba(A, alpha * 0.62));
    c.beginPath();
    c.moveTo(px(0), py(0));
    for (let j = 1; j < POINTS; j++) {
      if (j === cut + 1) c.moveTo(px(j), py(j));
      else if (j < POINTS - 1 && j !== cut) c.quadraticCurveTo(px(j), py(j), (px(j) + px(j + 1)) / 2, (py(j) + py(j + 1)) / 2);
      else c.lineTo(px(j), py(j));
    }
    c.strokeStyle = light;
    c.lineWidth = 0.55 + extra + 1.15 * near * (0.55 + 0.45 * strength);
    c.stroke();
    if (colours.dark && near > 0.62 && strength > 0.7) {
      c.globalAlpha = 0.13;
      c.lineWidth = 4.5;
      c.stroke();
      c.globalAlpha = 1;
    }
    if (near > 0.25 && shape.un > 0.3) {
      c.beginPath();
      c.arc(ex, ey, (0.55 + near) * shape.un, 0, TAU);
      c.fillStyle = rgba(B, alpha * 1.25);
      c.fill();
    }
  }
  c.globalCompositeOperation = "source-over";
  // Muted: the threads are tied off.
  if (mute > 0.02) {
    c.globalAlpha = mute;
    c.strokeStyle = rgba(B, 1);
    c.lineWidth = 1.5;
    for (let k = 0; k < 4; k++) {
      const y = shape.length * 0.335 + k * 2.4;
      c.beginPath();
      c.moveTo(-4.5, y + 0.8);
      c.quadraticCurveTo(0, y + 2.6, 4.5, y);
      c.stroke();
    }
    c.globalAlpha = 1;
  }
  c.restore();
}
