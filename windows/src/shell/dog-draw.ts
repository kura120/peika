// The dog's picture, and nothing else: where each part is and how it is drawn,
// from a pose (no clock, no DOM). dog.ts moves him. The outline is the app
// icon's, in its own units (657 wide); EDGE is the line he looks over, the
// bar's top edge. His head and ears are behind that line; his paws hold it.

/** His width on the bar, and the canvas round him (px): room for the outline and for an ear that flicks up. */
export const DOG_W = 88;
const UNITS = 657;
const K = DOG_W / UNITS;
const EDGE_UNITS = 231;
/** How far he stands over the edge, and how far his paws come down over it (px). */
export const DOG_OVER = EDGE_UNITS * K;
export const DOG_PAWS = (277 - EDGE_UNITS) * K;
export const CANVAS = { width: 104, height: 54, edge: 41 } as const;
const LEFT = (CANVAS.width - DOG_W) / 2;

const FUR = "rgb(241 238 232)";
const INK = "rgb(38 42 48)";
/** Round him, so he reads on a white page as on a dark one. */
const LINE = "rgb(20 22 26 / .62)";

const EAR_L =
  "M267,11c-1.5,3.9-3.8,5.7-7.1,8.2C245.1,31.1,234.7,45.2,226,62c-0.3,0.6-0.6,1.2-1,1.9c-10.3,20.3-15.4,42.1-18.3,64.5c-0.1,0.8-0.2,1.6-0.3,2.5c-0.5,4.1-1,8.2-1.5,12.3c-1.7,14.6-5.1,24.9-16.9,34.5c-8.8,6-18.5,7.6-28.9,5.9c-15.7-3.4-27.3-12.7-36.3-25.7c-9.5-15.3-13-33.2-9.6-50.9C119.8,79.6,141,58.8,164,44c1.1-0.7,2.2-1.4,3.4-2.2C196.8,23.2,231.8,10.4,267,11Z";
const EAR_R =
  "M390,11c52,2.6,99.1,22.4,135.3,60.4C540,88,546,106.2,545,128c-1.2,16.4-10.1,31.4-21.7,42.6c-10.5,9.1-22.3,14-36.2,13.7c-10.3-1-18.5-6.2-25.3-13.7c-9.3-11.7-9.8-27.4-11.8-41.8c-1.9-13.2-4.2-26-7.9-38.8c-0.3-1.3-0.7-2.5-1.1-3.8C434.2,64.1,422.1,44.4,406,28c-0.7-0.7-1.4-1.5-2.2-2.3c-3.9-4-8-7.7-12.3-11.3c-0.5-0.5-1-1-1.5-1.4c0-0.7,0-1.3,0-2Z";
const HEAD =
  "M388.1,23.7c1.6,1.4,3.3,2.9,4.9,4.3c0.5,0.4,1,0.9,1.5,1.4c32.4,29.6,46,73.4,48.1,116.2c0.5,13,0.5,13,0.1,19.2c-0.7,10-0.7,10,2.1,13.6c2.5,2,2.5,2,5.2,3.7c13.1,8.5,23.1,23.7,28.9,37.9c0.3,1.7,0.7,3.3,1,5c-100,0-200,0-300,0c-0.3-0.7-0.7-1.3-1-2c1-2.7,2.1-5.3,3.4-7.9c0.4-0.8,0.7-1.5,1.1-2.3c6-12.2,15-23.5,25.5-32.2c3-2.6,3-2.6,4-5.6c0.1-1.5,0.1-3,0-4.5c0-0.9 0-1.8 0-2.7c0-1 0-2 0-3c-0.3-49.1,11.8-97,46.2-133.3C272.5,18.4,288.9,10.4,307,6c0.4-0.1,0.4-0.1,2.6-0.7c26.7-6.1,57,1.9,78.5,18.4Z";
const PAW_L =
  "M119.5,188c17.4,14.8,26.3,35.2,28.8,57.6c0.6,7.9,1,16-3.7,22.8c-5.5,6-11.7,8.6-19.9,9.1c-5.9-0.2-11-2.1-15.5-6c-6.7-7.2-6.6-15.9-7.3-25.4c-0.1-1.2-0.2-2.3-0.3-3.5c-0.2-2.8-0.4-5.7-0.6-8.5c0,0.4 0,0.4-0.2,2.4c-0.3,3.7-0.7,7.4-1,11.1c-0.1,1.3-0.2,2.5-0.3,3.8c-1.5,15-1.5,15-7.1,20.2c-5.7,4.5-11.5,5.9-18.7,5.8c-6.2-0.8-12.1-3.9-16.6-8.3c-2.5-4.3-3.5-7.9-3.9-12.9c-0.1-1.3-0.2-2.6-0.4-3.9c-0.1-1.3-0.2-2.7-0.4-4c-0.1-1.4-0.3-2.7-0.4-4.1c-0.3-3.3-0.6-6.7-0.9-10c0,0.8-0.1,1.5-0.1,2.3c-0.2,3.4-0.4,6.8-0.7,10.2c-0.1,1.2-0.1,2.4-0.2,3.6c-1,14.2-1,14.2-5.5,19.9c-7.1,5.6-13.3,8.1-22.4,7c-6.3-1.4-11.4-4.4-15.3-9.7C-0.2,254.8,4.3,236.9,8,224c6.3-19.2,19.9-35.6,37.9-44.8c24.9-11.9,52.1-8.3,73.5,8.8Z";
const PAW_R =
  "M577.4,171.8c12.2-0.4,23.8,2.4,34.6,8.2c0.4,0.2,0.4,0.2,2.4,1.2c17.5,9.4,28.5,26.9,34.3,45.4c3.6,12.4,6.9,26.9,1.5,39.1c-3.2,5.5-8.1,8.9-14.2,10.8c-7.6,1.7-13.3,0.7-20-3.1c-4-2.7-6.3-6.1-8.1-10.4c-0.4-2.4-0.6-4.8-0.8-7.2c-0.1-0.7-0.1-1.4-0.2-2.1c-0.2-2.2-0.4-4.3-0.6-6.5c-0.1-1.5-0.3-2.9-0.4-4.4c-0.3-3.6-0.6-7.2-1-10.8c0,0.8-0.1,1.6-0.1,2.4c-0.2,3.6-0.4,7.1-0.7,10.7c-0.1,1.2-0.1,2.4-0.2,3.7c-0.6,8.7-1.4,16.9-8,23.3c-6.9,4.1-13,5.8-21,5c-6.8-2-11.6-5.4-15.6-11.4c-2.1-5.2-2.2-10.3-2.6-15.9c-0.1-2.2-0.3-4.4-0.4-6.5c-0.1-1-0.1-1.9-0.2-2.9C556,238,556,238,555,237c0,0.7-0.1,1.3-0.1,2c-0.2,3-0.4,6-0.7,9c-0.1,1-0.1,2.1-0.2,3.1c-0.5,7-1.2,13.5-5.8,19.1c-6.3,5.2-11.3,7.3-19.6,7.1c-7.5-0.9-12.6-4.4-17.2-10.3c-5.6-8.1-3.8-18.2-2.2-27.3c3.5-18.1,9.8-33.3,22.8-46.7c0.8-0.9,1.7-1.8,2.5-2.7c12.2-11.3,26.3-17.4,42.9-18.5Z";
/** Under his head, behind the bar: nothing is cut off when he springs up a little too far. */
const NECK = "M190 212L466 212L500 300L156 300Z";

export interface DogPose {
  /** His head: 0 is behind the bar, 1 looks over it; a little more as he springs up. */
  readonly head: number;
  /** His paws: 0 is away, 1 holds the edge. */
  readonly paws: number;
  /** His ears, turned outwards (radians). */
  readonly earL: number;
  readonly earR: number;
}
export const UP: DogPose = { head: 1, paws: 1, earL: 0, earR: 0 };
export const DOWN: DogPose = { head: 0, paws: 0, earL: 0, earR: 0 };

const clamp = (n: number): number => Math.max(0, Math.min(1, n));
/** The share of the paws' way that is spent letting go of the edge, in front of the bar. */
const GRIP = 0.4;

/**
 * Where the paws are for `paws`: lifted off the edge in front of the bar (they
 * end just over it), then down behind it. `behind` says which; the two meet.
 */
export function pawsAt(paws: number): { readonly y: number; readonly behind: boolean } {
  const p = clamp(paws);
  const lift = DOG_PAWS + 1;
  if (p >= 1 - GRIP) return { y: -lift * ((1 - p) / GRIP), behind: false };
  return { y: -lift + (lift + 8) * (1 - p / (1 - GRIP)), behind: true };
}

/** How far down his head is (px). */
export const headAt = (head: number): number => (1 - head) * (DOG_OVER + 3);

type Shapes = { readonly earL: Path2D; readonly earR: Path2D; readonly head: Path2D; readonly neck: Path2D; readonly pawL: Path2D; readonly pawR: Path2D };
let shapes: Shapes | null = null;
const shapesNow = (): Shapes => (shapes ??= { earL: new Path2D(EAR_L), earR: new Path2D(EAR_R), head: new Path2D(HEAD), neck: new Path2D(NECK), pawL: new Path2D(PAW_L), pawR: new Path2D(PAW_R) });

/** Draws him on a cleared canvas of CANVAS px at `scale` device pixels each. */
export function drawDog(c: CanvasRenderingContext2D, pose: DogPose, scale: number): void {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, CANVAS.width * scale, CANVAS.height * scale);
  if (pose.head <= 0 && pose.paws <= 0) return;
  const s = shapesNow();
  /** A part in the picture's units, `y` px lower; `cut`: only what is over the edge shows. */
  const part = (y: number, cut: boolean, draw: () => void): void => {
    c.save();
    c.setTransform(scale, 0, 0, scale, 0, 0);
    if (cut) {
      c.beginPath();
      c.rect(0, 0, CANVAS.width, CANVAS.edge);
      c.clip();
    }
    c.translate(LEFT, CANVAS.edge - DOG_OVER + y);
    c.scale(K, K);
    draw();
    c.restore();
  };
  const turned = (x: number, y: number, by: number, draw: () => void): void => {
    c.save();
    c.translate(x, y);
    c.rotate(by);
    c.translate(-x, -y);
    draw();
    c.restore();
  };
  const each = (paint: (path: Path2D) => void): void => {
    turned(248, 32, pose.earL, () => paint(s.earL));
    turned(407, 32, -pose.earR, () => paint(s.earR));
    paint(s.neck);
    paint(s.head);
  };
  // The line round everything first, then the fur over it: it shows outside, and between his ears and his head.
  const outline = (path: Path2D): void => {
    c.strokeStyle = LINE;
    c.lineWidth = 2.4 / K;
    c.lineJoin = "round";
    c.stroke(path);
  };
  const fur = (path: Path2D): void => {
    c.fillStyle = FUR;
    c.fill(path);
  };
  if (pose.head > 0) {
    part(headAt(pose.head), true, () => {
      each(outline);
      each(fur);
      c.fillStyle = INK;
      for (const [x, y, rx, ry] of [[274, 137, 17, 17], [380, 137, 17, 17], [328, 197, 33, 20]] as const) {
        c.beginPath();
        c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        c.fill();
      }
    });
  }
  if (pose.paws > 0) {
    const at = pawsAt(pose.paws);
    part(at.y, at.behind, () => {
      for (const paw of [s.pawL, s.pawR]) {
        outline(paw);
        fur(paw);
      }
    });
  }
}
