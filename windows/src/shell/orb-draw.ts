// Peika's orb, drawn: one picture per call, on a 2D canvas, from numbers. It
// holds nothing and starts nothing; orb.ts decides when a picture is drawn.
// The aurora is Peika's own, so the three values live here and only here.

/** What the orb shows. */
export type OrbState = "resting" | "listening" | "thinking" | "needs" | "quiet";
export const ORB_STATES: readonly OrbState[] = ["resting", "listening", "thinking", "needs", "quiet"];

export interface OrbFrame {
  readonly state: OrbState;
  /** The sphere's diameter in logical px: the size of the place it fills. The canvas is SPREAD times larger, centred on it, for the glow, rings and arc. */
  readonly size: number;
  /** Device px per logical px. */
  readonly scale: number;
  /** The turn of the arc, in radians. */
  readonly spin: number;
  /** The two rings, 0 to 1 (the second one follows the first a little later). */
  readonly level: number;
  readonly level2: number;
  /** No ring or arc movement: the state is shown by colour only. */
  readonly reduced: boolean;
  /** Waking from the small form: radians added to the aurora's turn (its colours swirl in). */
  readonly turn?: number;
  /** Waking: a factor on the glow's strength. */
  readonly glowScale?: number;
}

/** The canvas is this many times the sphere, so the glow, rings and arc reach outside it (the glow's blur is 22 to 30 px on a 30 px sphere). */
export const ORB_SPREAD = 2.6;
const TAU = Math.PI * 2;
const ARC = (150 * Math.PI) / 180;

const VIOLET = "#8B7CFF";
const TEAL = "#5EEAD4";
const PEACH = "#FDBA8C";
const AMBER = "#FDBA74";
const PINK = "#FB7185";
const GOLD = "#FDE68A";

/** A colour as #RRGGBB, with the alpha it is drawn at. */
const rgba = (hex: string, alpha: number): string => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${alpha.toFixed(3)})`;
const clamp01 = (n: number): number => (n > 0 ? (n < 1 ? n : 1) : 0);

type Stop = readonly [hex: string, at: number];
interface Shadow {
  readonly rgb: readonly [number, number, number];
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly blur: number;
}
interface Look {
  /** The sphere's colours around it, from 3 o'clock turning clockwise, closed on itself. */
  readonly stops: readonly Stop[];
  /** How far the gradient is turned back (Figma's gradient transform). */
  readonly phi: number;
  /** The glow: the sphere's own light, blurred behind it. */
  readonly glow: { readonly hex: string; readonly alpha: number; readonly blur: number } | null;
  /** The inner shadows: a light from the lower right, a violet shade from the upper left. */
  readonly inner: readonly Shadow[];
}

const AURORA: readonly Stop[] = [[VIOLET, 0], [TEAL, 0.35], [PEACH, 0.7], [VIOLET, 1]];
const LIGHT: Shadow = { rgb: [255, 255, 255], alpha: 0.65, x: -3, y: -4, blur: 6 };
const DEEP: Shadow = { rgb: [26, 13, 77], alpha: 0.45, x: 4, y: 6, blur: 10 };
const rot = (a: number, c: number): number => Math.atan2(c, a);

/** The prototype's orb (dev/proto/orb.ts, from the Figma component set "Peika orb"). */
function lookOf(state: OrbState): Look {
  switch (state) {
    case "needs":
      return { stops: [[AMBER, 0], [PINK, 0.4], [GOLD, 0.75], [AMBER, 1]], phi: rot(0.825, 0.565), glow: { hex: "#FC9959", alpha: 0.7, blur: 28 }, inner: [LIGHT, DEEP] };
    case "quiet":
      return { stops: [["#6B669E", 0], ["#4D737A", 0.5], ["#6B669E", 1]], phi: 0, glow: null, inner: [LIGHT] };
    case "listening":
      return { stops: AURORA, phi: rot(0.362, 0.932), glow: { hex: TEAL, alpha: 0.65, blur: 26 }, inner: [LIGHT, DEEP] };
    case "thinking":
      return { stops: AURORA, phi: rot(-0.737, 0.675), glow: { hex: "#8C7DFF", alpha: 0.7, blur: 30 }, inner: [LIGHT, DEEP] };
    default:
      return { stops: AURORA, phi: 0, glow: { hex: "#8C7DFF", alpha: 0.55, blur: 22 }, inner: [LIGHT, DEEP] };
  }
}

export function clearOrb(c: CanvasRenderingContext2D, side: number, scale: number): void {
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, side, side);
}

export function drawOrb(c: CanvasRenderingContext2D, f: OrbFrame): void {
  const { size, scale } = f;
  const side = size * ORB_SPREAD;
  clearOrb(c, side, scale);
  const mid = side / 2;
  const R = size / 2;
  const look = lookOf(f.state);
  const circle = (): void => {
    c.beginPath();
    c.arc(mid, mid, R, 0, TAU);
  };
  c.save();
  if (f.state === "quiet") c.globalAlpha = 0.55;

  // The sphere: the aurora turning once around it.
  const fill =
    typeof c.createConicGradient === "function"
      ? c.createConicGradient(-look.phi + (f.turn ?? 0), mid, mid)
      : c.createLinearGradient(mid - R, mid - R, mid + R, mid + R);
  for (const [hex, at] of look.stops) fill.addColorStop(at, rgba(hex, 1));

  // The glow: the sphere drawn once with its shadow, a soft light of its own colour around it. Shadows are in device px.
  if (look.glow) {
    const by = f.glowScale ?? 1;
    c.save();
    c.shadowColor = rgba(look.glow.hex, clamp01(look.glow.alpha * by));
    c.shadowBlur = look.glow.blur * by * scale;
    c.fillStyle = fill;
    circle();
    c.fill();
    c.restore();
  }
  c.fillStyle = fill;
  circle();
  c.fill();

  // The inner shadows: a ring drawn far to the left, its shadow moved back over the sphere and clipped to it.
  // They are the 30 px bar orb's; a smaller orb (a list's mark) gets them in proportion, or they would cover it.
  const k = Math.min(1, size / 30);
  for (const sh of look.inner) {
    const far = side * 2;
    c.save();
    circle();
    c.clip();
    c.shadowColor = `rgba(${sh.rgb[0]},${sh.rgb[1]},${sh.rgb[2]},${sh.alpha.toFixed(3)})`;
    c.shadowBlur = sh.blur * k * scale;
    c.shadowOffsetX = (sh.x * k + far) * scale;
    c.shadowOffsetY = sh.y * k * scale;
    c.fillStyle = "#000";
    c.beginPath();
    c.rect(mid - far - R - 60, mid - R - 60, 2 * R + 120, 2 * R + 120);
    c.arc(mid - far, mid, R, 0, TAU, true);
    c.fill("evenodd");
    c.restore();
  }

  // What moves, only when motion is allowed.
  if (!f.reduced && f.state === "listening") {
    // Two rings that are never gone (7:6 and 7:7, as the prototype's orb.ts draws them): 1.5 px inside
    // strokes at 74 and 92 of the 96 px box round a 48 px sphere; the inner one follows the voice
    // quickly and brightens, the outer one a little later.
    c.lineWidth = 1.5;
    const a = clamp01(f.level);
    const b = clamp01(f.level2);
    c.strokeStyle = rgba(TEAL, Math.min(1, 0.5 * (1 + 0.8 * a)));
    c.beginPath();
    c.arc(mid, mid, ((R * 74) / 48 - 0.75) * (1 + 0.09 * a), 0, TAU);
    c.stroke();
    c.strokeStyle = rgba(TEAL, Math.min(1, 0.25 * (1 + 1.2 * b)));
    c.beginPath();
    c.arc(mid, mid, ((R * 92) / 48 - 0.75) * (1 + 0.12 * b), 0, TAU);
    c.stroke();
  } else if (!f.reduced && f.state === "thinking") {
    c.lineWidth = Math.max(1.5, size * 0.06);
    c.lineCap = "round";
    c.strokeStyle = rgba(VIOLET, 0.95);
    c.beginPath();
    c.arc(mid, mid, R * 1.2, f.spin, f.spin + ARC);
    c.stroke();
  }
  c.restore();
}

/**
 * The warm rim of a plate that has a request waiting: the left, the bottom
 * and the right edge (the top is the screen's), amber to pink to gold. Nothing
 * is drawn when nothing waits.
 */
export function drawEdge(c: CanvasRenderingContext2D, width: number, height: number, scale: number, radius: number, on: boolean): void {
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, width, height);
  if (!on || width <= 0 || height <= 0) return;
  const r = Math.min(radius, width / 2, height);
  const g = c.createLinearGradient(0, 0, width, 0);
  g.addColorStop(0, rgba(AMBER, 1));
  g.addColorStop(0.5, rgba(PINK, 1));
  g.addColorStop(1, rgba(GOLD, 1));
  c.strokeStyle = g;
  c.lineJoin = "round";
  c.lineCap = "round";
  const path = (inset: number): void => {
    const x0 = inset;
    const x1 = width - inset;
    const y1 = height - inset;
    c.beginPath();
    c.moveTo(x0, 0);
    c.lineTo(x0, y1 - r);
    c.arcTo(x0, y1, x0 + r, y1, r);
    c.lineTo(x1 - r, y1);
    c.arcTo(x1, y1, x1, y1 - r, r);
    c.lineTo(x1, 0);
  };
  c.globalAlpha = 0.22;
  c.lineWidth = 5;
  path(2.5);
  c.stroke();
  c.globalAlpha = 0.95;
  c.lineWidth = 1.5;
  path(0.75);
  c.stroke();
  c.globalAlpha = 1;
}
