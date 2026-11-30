// WCAG contrast of two "#RRGGBB" colours, and of text over an engraving line.
// The test holds the token pairs to it; the preview page prints the worst case
// of the engraving.

import { ringAlpha, ringAmplitude, ringRadius } from "./enamel-engraving";

export type Rgb = [number, number, number];

export function toRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const channel = (v: number): number => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export function luminance(rgb: Rgb): number {
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `top` over `bottom` at `alpha`. */
export function blend(top: Rgb, bottom: Rgb, alpha: number): Rgb {
  return [0, 1, 2].map((i) => Math.round((top[i] ?? 0) * alpha + (bottom[i] ?? 0) * (1 - alpha))) as Rgb;
}

/** The highest alpha of any ring that can reach a point `distance` px from the dot. */
export function strongestAlphaFrom(distance: number, rings: number): number {
  let alpha = 0;
  for (let k = 0; k < rings; k++) {
    if (ringRadius(k) + ringAmplitude(k) >= distance) alpha = Math.max(alpha, ringAlpha(k));
  }
  return alpha;
}

/** Text over a full-strength engraving line, on the given surface. */
export function textOverEngraving(text: string, engrave: string, surface: string, distance: number, rings = 34): { alpha: number; ratio: number } {
  const alpha = strongestAlphaFrom(distance, rings);
  const under = blend(toRgb(engrave), toRgb(surface), alpha);
  return { alpha, ratio: contrast(toRgb(text), under) };
}
