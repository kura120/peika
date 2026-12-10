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
}

/** The canvas is this many times the sphere, so the glow, rings and arc reach outside it. */
export const ORB_SPREAD = 1.8;
const TAU = Math.PI * 2;
const ARC = (150 * Math.PI) / 180;

const VIOLET = "#8B7CFF";
const TEAL = "#5EEAD4";
const PEACH = "#FDBA8C";
const AMBER = "#FDBA74";
const PINK = "#FB7185";
const GOLD = "#FDE68A";
const GREY = "#7A7894";
const GREY_LIGHT = "#9694B0";

/** A colour as #RRGGBB, with the alpha it is drawn at. */
const rgba = (hex: string, alpha: number): string => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${alpha.toFixed(3)})`;

/** The sphere's colours, in turn around it; the first comes round again at the end. */
function sphereStops(state: OrbState): readonly string[] {
  if (state === "needs") return [AMBER, PINK, GOLD, AMBER];
  if (state === "quiet") return [GREY, GREY_LIGHT, GREY, GREY];
  return [VIOLET, TEAL, PEACH, VIOLET];
}

/** The glow around the sphere: its colour and strength; none while quiet. */
function glowOf(f: OrbFrame): { hex: string; alpha: number } | null {
  switch (f.state) {
    case "quiet":
      return null;
    case "needs":
      return { hex: AMBER, alpha: 0.5 };
    case "listening":
      return { hex: TEAL, alpha: f.reduced ? 0.55 : 0.32 };
    case "thinking":
      return { hex: VIOLET, alpha: f.reduced ? 0.55 : 0.36 };
    default:
      return { hex: VIOLET, alpha: 0.3 };
  }
}

const clamp01 = (n: number): number => (n > 0 ? (n < 1 ? n : 1) : 0);

export function clearOrb(c: CanvasRenderingContext2D, side: number, scale: number): void {
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, side, side);
}

export function drawOrb(c: CanvasRenderingContext2D, f: OrbFrame): void {
  const { size } = f;
  const side = size * ORB_SPREAD;
  clearOrb(c, side, f.scale);
  const mid = side / 2;
  const R = size / 2;
  c.save();
  if (f.state === "quiet") c.globalAlpha = 0.55;

  // The glow: a soft light that fades out before the edge of the box.
  const glow = glowOf(f);
  if (glow) {
    const g = c.createRadialGradient(mid, mid, R * 0.7, mid, mid, mid);
    g.addColorStop(0, rgba(glow.hex, glow.alpha));
    g.addColorStop(1, rgba(glow.hex, 0));
    c.fillStyle = g;
    c.beginPath();
    c.arc(mid, mid, mid, 0, TAU);
    c.fill();
  }

  // The sphere: the aurora turning once around it, then the shade and the highlight.
  const stops = sphereStops(f.state);
  const fill =
    typeof c.createConicGradient === "function"
      ? c.createConicGradient(-Math.PI / 2, mid, mid)
      : c.createLinearGradient(mid - R, mid - R, mid + R, mid + R);
  stops.forEach((hex, i) => fill.addColorStop(i / (stops.length - 1), rgba(hex, 1)));
  c.fillStyle = fill;
  c.beginPath();
  c.arc(mid, mid, R, 0, TAU);
  c.fill();

  const shade = c.createRadialGradient(mid - R * 0.3, mid - R * 0.3, R * 0.3, mid - R * 0.3, mid - R * 0.3, R * 1.6);
  shade.addColorStop(0.45, "rgba(10,10,30,0)");
  shade.addColorStop(1, "rgba(10,10,30,0.5)");
  c.fillStyle = shade;
  c.beginPath();
  c.arc(mid, mid, R, 0, TAU);
  c.fill();

  const light = c.createRadialGradient(mid - R * 0.38, mid - R * 0.42, 0, mid - R * 0.38, mid - R * 0.42, R * 0.6);
  light.addColorStop(0, "rgba(255,255,255,0.6)");
  light.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = light;
  c.beginPath();
  c.arc(mid, mid, R, 0, TAU);
  c.fill();

  // What moves, only when motion is allowed.
  if (!f.reduced && f.state === "listening") {
    // Two rings that are never gone: at silence they sit just outside the sphere, at full level the outer one nears the canvas's edge.
    c.lineWidth = 1.5;
    const a = clamp01(f.level);
    const b = clamp01(f.level2);
    c.strokeStyle = rgba(TEAL, 0.5 * (0.6 + 0.4 * a));
    c.beginPath();
    c.arc(mid, mid, R * (1.1 + 0.35 * a), 0, TAU);
    c.stroke();
    c.strokeStyle = rgba(TEAL, 0.25 * (0.6 + 0.4 * b));
    c.beginPath();
    c.arc(mid, mid, R * (1.2 + 0.55 * b), 0, TAU);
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
