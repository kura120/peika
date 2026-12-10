// WCAG contrast of two "#RRGGBB" colours, and of text on the translucent glass
// fill over a dark background. The test holds the token pairs to it.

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

/** Text on the glass: the fill at `alpha` laid over `behind`, then the contrast of `text` on that. */
export function textOnGlass(text: string, fill: string, alpha: number, behind: string): number {
  const under = blend(toRgb(fill), toRgb(behind), alpha);
  return contrast(toRgb(text), under);
}
