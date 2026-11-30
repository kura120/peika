// The engraving of the Enamel plates: 34 rings of a rose engine, drawn once on
// one bitmap and shared by every plate through a custom property. Pure
// geometry first (ring, engravingSpec, offsetFor), then the drawing over a
// small context interface, then the one-entry cache. Nothing here runs on a
// loop or a timer: the image is made when the mode or the scale changes.

import type { Disposer } from "./dispose";

export interface Point {
  x: number;
  y: number;
}

export interface EngravingSpec {
  rings: number;
  lobes: number;
  radiusFirst: number;
  radiusStep: number;
  radiusLast: number;
  amplitudeBase: number;
  amplitudeSlope: number;
  stroke: number;
  alphaFirst: number;
  alphaLast: number;
  steps: number;
  /** Side of the square bitmap, in CSS pixels; the dot is at its centre. */
  size: number;
}

const SPEC: EngravingSpec = {
  rings: 34,
  lobes: 24,
  radiusFirst: 22,
  radiusStep: 13,
  radiusLast: 22 + 13 * 33,
  amplitudeBase: 4,
  amplitudeSlope: 0.045,
  stroke: 0.7,
  alphaFirst: 0.75,
  alphaLast: 0.02,
  steps: 720,
  size: 960,
};

export function engravingSpec(): EngravingSpec {
  return { ...SPEC };
}

export const ringRadius = (k: number): number => SPEC.radiusFirst + SPEC.radiusStep * k;
export const ringAmplitude = (k: number): number => SPEC.amplitudeBase + SPEC.amplitudeSlope * ringRadius(k);
/** Neighbouring rings are in opposite phase. */
export const ringPhase = (k: number): number => (k % 2 === 0 ? 0 : Math.PI);
/** Alpha by t = radius / 451, straight lines between these stops. */
export const ALPHA_STOPS: readonly (readonly [number, number])[] = [[0, 0.75], [0.16, 0.36], [0.45, 0.11], [1, 0.02]];

export function alphaAt(t: number): number {
  for (let i = 1; i < ALPHA_STOPS.length; i++) {
    const a = ALPHA_STOPS[i - 1];
    const b = ALPHA_STOPS[i];
    if (!a || !b) continue;
    if (t <= b[0]) return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
  }
  return SPEC.alphaLast;
}

export const ringAlpha = (k: number): number => alphaAt(ringRadius(k) / SPEC.radiusLast);

/** The closed curve of ring k, around (0, 0): steps + 1 points, the last one the first. */
export function ring(k: number, steps: number = SPEC.steps): Point[] {
  const radius = ringRadius(k);
  const amplitude = ringAmplitude(k);
  const phase = ringPhase(k);
  const points: Point[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const r = radius + amplitude * Math.cos(SPEC.lobes * a + phase);
    points.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
  }
  const first = points[0];
  if (first) points.push({ x: first.x, y: first.y });
  return points;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the dot's centre is, counted from the plate's own top-left corner. */
export function offsetFor(plate: Box, dot: Box): Point {
  return {
    x: dot.left + dot.width / 2 - plate.left,
    y: dot.top + dot.height / 2 - plate.top,
  };
}

/** "#RRGGBB" as an rgba() string with the given alpha. */
export function withAlpha(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(4)})`;
}

export interface EngravingContext {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  stroke(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
}

/** Draws the 34 rings centred on the middle of the bitmap, `scale` device pixels per CSS pixel. */
export function drawEngraving(ctx: EngravingContext, scale: number, colour: string, steps: number = SPEC.steps): void {
  ctx.scale(scale, scale);
  ctx.translate(SPEC.size / 2, SPEC.size / 2);
  ctx.lineWidth = SPEC.stroke;
  for (let k = 0; k < SPEC.rings; k++) {
    const points = ring(k, steps);
    ctx.strokeStyle = withAlpha(colour, ringAlpha(k));
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!p) continue;
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.stroke();
  }
}

/**
 * The scale the bitmap is drawn at: 2 on dense screens (above a ratio of
 * 1.25), else 1, so the lines are crisp where pixels are small. The image
 * reaches the page as an object URL, so its size no longer counts against a
 * budget of characters, as the data URL did at scale 2.
 */
export function engravingScale(devicePixelRatio: number): 1 | 2 {
  return devicePixelRatio > 1.25 ? 2 : 1;
}

export interface EngravingCanvas {
  width: number;
  height: number;
  getContext(kind: "2d"): EngravingContext | null;
  toBlob(done: (blob: Blob | null) => void, type: string): void;
}

export type CanvasMaker = () => EngravingCanvas;

const makeCanvas: CanvasMaker = () => document.createElement("canvas");

export interface Rendered {
  blob: Blob;
  drawMs: number;
  encodeMs: number;
}

const now = (): number => performance.now();

/** Draws one bitmap and encodes it as a PNG blob. The canvas is emptied and dropped as soon as the encoder has it. */
export function renderEngraving(colour: string, scale: number, make: CanvasMaker = makeCanvas, steps: number = SPEC.steps): Promise<Rendered> {
  return new Promise<Rendered>((resolve, reject) => {
    const canvas = make();
    const side = SPEC.size * scale;
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      reject(new Error("the engraving needs a 2d canvas"));
      return;
    }
    const t0 = now();
    drawEngraving(ctx, scale, colour, steps);
    const t1 = now();
    canvas.toBlob((blob) => {
      const t2 = now();
      if (blob) resolve({ blob, drawMs: t1 - t0, encodeMs: t2 - t1 });
      else reject(new Error("the engraving could not be encoded"));
    }, "image/png");
    canvas.width = 0;
    canvas.height = 0;
  });
}

/** The two calls of `URL` the cache needs, so a test can count them. */
export interface UrlPort {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

export interface EngravingCache {
  /**
   * The css value for this mode, drawn once. `apply` is called with it
   * before the previous image's URL is revoked. A change of mode or scale
   * drops the old image; a result that arrives after yet another change is
   * revoked and never applied (the promise gives the newest one instead).
   */
  url(mode: string, colour: string, scale: number, apply?: (css: string) => void): Promise<string>;
  /** How many images are held: 0 or 1. */
  size(): number;
  /** Revokes the held image and forgets any drawing still to come. */
  clear(): void;
}

interface Wanted {
  key: string;
  appliers: ((css: string) => void)[];
  promise: Promise<string>;
}

export function createEngravingCache(make: CanvasMaker = makeCanvas, port: UrlPort = URL): EngravingCache {
  let held: { key: string; objectUrl: string; css: string } | undefined;
  let want: Wanted | undefined;
  return {
    url(mode, colour, scale, apply) {
      const key = `${mode}|${colour}|${scale}`;
      if (held?.key === key) {
        apply?.(held.css);
        return Promise.resolve(held.css);
      }
      if (want?.key === key) {
        if (apply) want.appliers.push(apply);
        return want.promise;
      }
      const entry: Wanted = { key, appliers: apply ? [apply] : [], promise: Promise.resolve("") };
      want = entry;
      entry.promise = renderEngraving(colour, scale, make).then(
        ({ blob }) => {
          const objectUrl = port.createObjectURL(blob);
          if (want !== entry) {
            port.revokeObjectURL(objectUrl);
            return want ? want.promise : (held?.css ?? "");
          }
          const css = `url("${objectUrl}")`;
          const previous = held;
          held = { key, objectUrl, css };
          want = undefined;
          for (const run of entry.appliers) run(css);
          if (previous) port.revokeObjectURL(previous.objectUrl);
          return css;
        },
        (error: unknown) => {
          if (want === entry) want = undefined;
          throw error;
        },
      );
      return entry.promise;
    },
    size: () => (held ? 1 : 0),
    clear() {
      if (held) port.revokeObjectURL(held.objectUrl);
      held = undefined;
      want = undefined;
    },
  };
}

const shared = createEngravingCache();

/** The shared one-entry cache of the app. */
export function engravingUrl(mode: string, colour: string, scale: number, apply?: (css: string) => void): Promise<string> {
  return shared.url(mode, colour, scale, apply);
}

/** Sets the image once on the root; every plate below inherits it. */
export function setEngraving(root: HTMLElement, url: string): void {
  root.style.setProperty("--look-engraving", url);
}

const PLATE = ".pk-plate";

/**
 * Gives every plate under `root` the offset of the dot, so the lines start at
 * the dot and run on across neighbouring plates. Runs once now and again when
 * the root or a plate changes size; the observer is released by `own`.
 * Returns the function that runs it by hand.
 */
export function placeEngraving(root: HTMLElement, dotEl: Element, own: Disposer): () => void {
  const place = (): void => {
    const dot = dotEl.getBoundingClientRect();
    for (const plate of root.querySelectorAll<HTMLElement>(PLATE)) {
      const at = offsetFor(plate.getBoundingClientRect(), dot);
      plate.style.setProperty("--look-ex", `${at.x.toFixed(1)}px`);
      plate.style.setProperty("--look-ey", `${at.y.toFixed(1)}px`);
    }
  };
  place();
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(place);
    observer.observe(root);
    for (const plate of root.querySelectorAll(PLATE)) observer.observe(plate);
    own.add(() => observer.disconnect());
  }
  return place;
}
