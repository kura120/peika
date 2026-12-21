// Peika's orb, drawn: one picture per call, on a 2D canvas, from numbers. It
// holds nothing and starts nothing; orb.ts decides when a picture is drawn.
// Its slates live here and only here.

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
  /** Waking from the small form: radians added to the slates' turn (its colours swirl in). */
  readonly turn?: number;
  /** Waking: a factor on the glow's strength. */
  readonly glowScale?: number;
  /** Part of the way from one state to another (`mixPose`); without it, the state's own. */
  readonly pose?: OrbPose;
  /** Its life at rest: how large the sphere is, and where the middle of its colours has drifted (in radii). */
  readonly breath?: number;
  readonly driftX?: number;
  readonly driftY?: number;
}

/** What a state looks like, as numbers that can be mixed: its colours, its rings and its arc. */
export interface OrbPose {
  readonly look: Look;
  /** 0 to 1: how far the two rings have come out of the sphere. */
  readonly rings: number;
  /** 0 to 1: how much of the arc is there. */
  readonly arc: number;
}

/** The canvas is this many times the sphere, so the glow, rings and arc reach outside it (the glow's blur is 22 to 30 px on a 30 px sphere). */
export const ORB_SPREAD = 2.6;
const TAU = Math.PI * 2;
const ARC = (150 * Math.PI) / 180;

const SLATE = "#5F7DA6";
const ACCENT = "#8BA8CE";
const PALE = "#D3DEEC";
const AMBER = "#EAB062";
const COPPER = "#C98A3C";
const GOLD = "#F6D9A5";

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
export interface Look {
  /** The sphere's colours around it, from 3 o'clock turning clockwise, closed on itself. */
  readonly stops: readonly Stop[];
  /** How far the gradient is turned back (Figma's gradient transform). */
  readonly phi: number;
  /** The glow: the sphere's own light, blurred behind it. */
  readonly glow: { readonly hex: string; readonly alpha: number; readonly blur: number } | null;
  /** The inner shadows: a light from the lower right, a dark shade from the upper left. */
  readonly inner: readonly Shadow[];
}

/** Slate, from deep to pale and back: one hue, so the turn still shows. */
const SLATES: readonly Stop[] = [[SLATE, 0], [ACCENT, 0.35], [PALE, 0.7], [SLATE, 1]];
const LIGHT: Shadow = { rgb: [255, 255, 255], alpha: 0.65, x: -3, y: -4, blur: 6 };
const DEEP: Shadow = { rgb: [18, 26, 40], alpha: 0.45, x: 4, y: 6, blur: 10 };
const rot = (a: number, c: number): number => Math.atan2(c, a);

/** The prototype's orb (dev/proto/orb.ts, from the Figma component set "Peika orb"). */
function lookOf(state: OrbState): Look {
  switch (state) {
    case "needs":
      return { stops: [[AMBER, 0], [COPPER, 0.4], [GOLD, 0.75], [AMBER, 1]], phi: rot(0.825, 0.565), glow: { hex: AMBER, alpha: 0.7, blur: 28 }, inner: [LIGHT, DEEP] };
    case "quiet":
      return { stops: [["#6B727B", 0], ["#545B64", 0.5], ["#6B727B", 1]], phi: 0, glow: null, inner: [LIGHT] };
    case "listening":
      return { stops: SLATES, phi: rot(0.362, 0.932), glow: { hex: ACCENT, alpha: 0.65, blur: 26 }, inner: [LIGHT, DEEP] };
    case "thinking":
      return { stops: SLATES, phi: rot(-0.737, 0.675), glow: { hex: PALE, alpha: 0.7, blur: 30 }, inner: [LIGHT, DEEP] };
    default:
      return { stops: SLATES, phi: 0, glow: { hex: ACCENT, alpha: 0.55, blur: 22 }, inner: [LIGHT, DEEP] };
  }
}

export const poseOf = (state: OrbState): OrbPose => ({ look: lookOf(state), rings: state === "listening" ? 1 : 0, arc: state === "thinking" ? 1 : 0 });

const mix = (a: number, b: number, m: number): number => a + (b - a) * m;
const mixHex = (a: string, b: string, m: number): string =>
  `#${[1, 3, 5].map((at) => Math.round(mix(parseInt(a.slice(at, at + 2), 16), parseInt(b.slice(at, at + 2), 16), m)).toString(16).padStart(2, "0")).join("")}`;

/** The pose `m` of the way from one to the other. Two looks with different numbers of colours are not mixed: the second is taken. */
export function mixPose(a: OrbPose, b: OrbPose, m: number): OrbPose {
  const rings = mix(a.rings, b.rings, m);
  const arc = mix(a.arc, b.arc, m);
  const from = a.look;
  const to = b.look;
  if (from.stops.length !== to.stops.length || from.glow === null || to.glow === null) return { look: to, rings, arc };
  return {
    look: {
      stops: to.stops.map(([hex, at], i) => [mixHex(from.stops[i]?.[0] ?? hex, hex, m), mix(from.stops[i]?.[1] ?? at, at, m)] as const),
      phi: mix(from.phi, to.phi, m),
      glow: { hex: mixHex(from.glow.hex, to.glow.hex, m), alpha: mix(from.glow.alpha, to.glow.alpha, m), blur: mix(from.glow.blur, to.glow.blur, m) },
      inner: to.inner,
    },
    rings,
    arc,
  };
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
  const full = size / 2;
  const R = full * (f.breath ?? 1);
  const { look, rings, arc } = f.pose ?? poseOf(f.state);
  const circle = (): void => {
    c.beginPath();
    c.arc(mid, mid, R, 0, TAU);
  };
  c.save();
  if (f.state === "quiet") c.globalAlpha = 0.55;

  // The sphere: the slates turning once around it.
  const fill =
    typeof c.createConicGradient === "function"
      ? c.createConicGradient(-look.phi + (f.turn ?? 0), mid + full * (f.driftX ?? 0), mid + full * (f.driftY ?? 0))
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
  if (!f.reduced && rings > 0) {
    // Two rings that are never gone (7:6 and 7:7, as the prototype's orb.ts draws them): 1.5 px inside
    // strokes at 74 and 92 of the 96 px box round a 48 px sphere; the inner one follows the voice
    // quickly and brightens, the outer one a little later.
    c.lineWidth = 1.5;
    const a = clamp01(f.level);
    const b = clamp01(f.level2);
    // Coming and going, they grow out of the sphere and sink back into it.
    const out = (radius: number): number => mix(full, radius, rings);
    c.strokeStyle = rgba(ACCENT, Math.min(1, 0.5 * (1 + 0.8 * a)) * rings);
    c.beginPath();
    c.arc(mid, mid, out(((full * 74) / 48 - 0.75) * (1 + 0.16 * a)), 0, TAU);
    c.stroke();
    c.strokeStyle = rgba(ACCENT, Math.min(1, 0.25 * (1 + 1.2 * b)) * rings);
    c.beginPath();
    c.arc(mid, mid, out(((full * 92) / 48 - 0.75) * (1 + 0.2 * b)), 0, TAU);
    c.stroke();
  }
  if (!f.reduced && arc > 0) {
    c.lineWidth = Math.max(1.5, size * 0.06);
    c.lineCap = "round";
    c.strokeStyle = rgba(ACCENT, 0.95 * arc);
    c.beginPath();
    c.arc(mid, mid, full * 1.2, f.spin, f.spin + ARC * arc);
    c.stroke();
  }
  c.restore();
}

/**
 * The warm rim of a plate that has a request waiting: the left, the bottom
 * and the right edge (the top is the screen's), amber to copper to gold. Nothing
 * is drawn when nothing waits.
 */
export function drawEdge(c: CanvasRenderingContext2D, width: number, height: number, scale: number, radius: number, on: boolean): void {
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, width, height);
  if (!on || width <= 0 || height <= 0) return;
  const r = Math.min(radius, width / 2, height);
  const g = c.createLinearGradient(0, 0, width, 0);
  g.addColorStop(0, rgba(AMBER, 1));
  g.addColorStop(0.5, rgba(COPPER, 1));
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
