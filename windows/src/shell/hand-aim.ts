// One hand from the camera, as numbers: where it points, a pinch, how near it
// is, and which of two hands leads. No DOM and no clock of its own (every call
// brings its time in milliseconds), so a slow camera behaves as a fast one.
//
// The palm does the pointing. The point between thumb and finger jumps by a
// card's height as they close; the palm stays put. A hand leads only in the
// pose you mean it with (up, index out, the other fingers in), held a moment,
// so hands that move about in front of the camera do nothing.

export interface Mark { x: number; y: number; z: number }
export interface Move {
  /** Where the hand points, mirrored, in picture heights. */
  x: number;
  y: number;
  /** The spot in the hand that is drawn there, the same way. */
  spot: { x: number; y: number };
  pinch: boolean;
  /** Thumb to index, against the width of the hand. */
  gap: number;
  /** How near the hand is: up as it comes to the camera, a natural log. */
  near: number;
  /** How far it was pulled back since it took control, the same way. */
  pulled: number;
}

const NOWHERE: Mark = { x: 0, y: 0, z: 0 };
/** One of the model's 21 points: 0 the wrist, 4 the thumb's tip, 8 the index's, 9 the middle knuckle. */
export const joint = (points: readonly Mark[], i: number): Mark => points[i] ?? NOWHERE;

const CLOSE = 0.34; // thumb to index, against the width between their middle joints
const OPEN = 0.5;
const SURE_MS = 45; // a doubtful pinch or release must last this long
const SURELY_CLOSED = 0.27;
const SURELY_OPEN = 0.62;
const LEVER = 0.1; // how far above the middle of the palm it points from, in picture heights: tilting the hand counts a little too
const CUT = 1.2; // higher follows closer, lower shakes less
const BETA = 9;

/** 1€ filter: steady when the hand is slow, quick when it moves. */
function steady(minCut: number, beta: number) {
  let value: number | null = null;
  let rate = 0;
  const mix = (cut: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
  return (next: number, dt: number): number => {
    if (value === null) return (value = next);
    rate += mix(1, dt) * ((next - value) / dt - rate);
    return (value += mix(minCut + beta * Math.abs(rate), dt) * (next - value));
  };
}

export function readHand() {
  let last = 0;
  let fx = steady(CUT, BETA);
  let fy = steady(CUT, BETA);
  let fn = steady(1.2, 2);
  let pinch = false;
  let since = 0;
  let lead = { x: 0, y: 0 }; // from the palm to between the fingers: fixed while the hand is in control
  let grip = { x: 0, y: 0 }; // the same against the size of the hand, for drawing it
  let fresh = true;
  let home = 0; // how near it was when it took control
  let led = false;
  return {
    get pinch() { return pinch; },
    forget(): void {
      last = 0;
      fx = steady(CUT, BETA);
      fy = steady(CUT, BETA);
      fn = steady(1.2, 2);
      pinch = false;
      since = 0;
      fresh = true;
      led = false;
    },
    /** `ratio` is the picture's width over its height; `leads` while this hand is in control. */
    read(p: readonly Mark[], ratio: number, t: number, leads = false): Move {
      const far = (a: number, b: number) => Math.hypot((joint(p, a).x - joint(p, b).x) * ratio, joint(p, a).y - joint(p, b).y, (joint(p, a).z - joint(p, b).z) * ratio);
      const size = Math.max(far(0, 9), far(5, 17) * 1.3, 1e-4);
      const dt = last ? Math.min(0.1, Math.max(0.004, (t - last) / 1000)) : 0.033;
      last = t;
      const gap = far(4, 8) / Math.max(far(2, 6), far(3, 7), 1e-4);

      // The palm does the pointing: it stays put when the thumb and finger close,
      // where the point between them jumps by a card's height.
      const mean = (ids: number[]) => ({ x: ids.reduce((q, i) => q + (1 - joint(p, i).x) * ratio, 0) / ids.length, y: ids.reduce((q, i) => q + joint(p, i).y, 0) / ids.length });
      const palm = mean([0, 5, 9, 13, 17]), knuckles = mean([5, 9, 13, 17]), wrist = mean([0]), tips = mean([4, 8]);
      const long = Math.max(1e-4, Math.hypot(knuckles.x - wrist.x, knuckles.y - wrist.y));
      const base = { x: palm.x + ((knuckles.x - wrist.x) / long) * LEVER, y: palm.y + ((knuckles.y - wrist.y) / long) * LEVER };
      const learn = (off: { x: number; y: number }, by: number, tau: number) => {
        const k = fresh ? 1 : 1 - Math.exp(-dt / tau);
        off.x += ((tips.x - base.x) / by - off.x) * k;
        off.y += ((tips.y - base.y) / by - off.y) * k;
      };
      // Only from open fingers, so a pinch teaches it nothing.
      if (fresh || (gap > OPEN && !leads)) learn(lead, 1, 0.12);
      if (fresh || (gap > OPEN && !pinch)) learn(grip, size, 0.5);
      const near = fn(Math.log(size), dt);
      led ||= leads;
      if (!led) home = fresh ? near : home + (near - home) * (1 - Math.exp(-dt / 0.15));
      fresh = false;
      const x = fx(base.x + lead.x, dt);
      const y = fy(base.y + lead.y, dt);
      const spot = { x: base.x + grip.x * size, y: base.y + grip.y * size };

      const wants = pinch ? gap < OPEN : gap < CLOSE;
      if (pinch ? gap > SURELY_OPEN : gap < SURELY_CLOSED) {
        pinch = wants;
        since = 0;
      } else if (wants === pinch) since = 0;
      else if (!since) since = t;
      else if (t - since >= SURE_MS) {
        pinch = wants;
        since = 0;
      }
      return { x, y, spot, pinch, gap, near, pulled: home - near };
    },
  };
}

export interface Found { points: Mark[]; side: string }
export interface Track {
  id: number;
  side: string;
  points: Mark[];
  move: Move;
  /** 0 to 1: how far it is towards taking control. */
  ready: number;
}
interface Kept extends Track {
  hand: ReturnType<typeof readHand>;
  x: number; y: number; vx: number; vy: number; size: number;
  seen: number;
  since: number; // when it took up the pose, 0 if it has not
  left: number; // when it dropped the pose, 0 if it has not
  led: number; // when it last had control
  other: number; // pictures in a row that call it the other hand
}

const TAKE_MS = 320; // hold the pose this long to take control
const AGAIN_MS = 110; // less for the hand that just had it
const LEAVE_MS = 380; // out of the pose this long gives it up
const GONE_MS = 250;

/** The pose you mean it with: hand up, index out, the other fingers curled in.
 *  An open, resting or hanging hand is not it. */
function pose(p: readonly Mark[], ratio: number): { up: number; curl: number; index: number } {
  const far = (a: number, b: number) => Math.hypot((joint(p, a).x - joint(p, b).x) * ratio, joint(p, a).y - joint(p, b).y, (joint(p, a).z - joint(p, b).z) * ratio);
  const straight = (a: number) => far(a, a + 3) / Math.max(1e-4, far(a, a + 1) + far(a + 1, a + 2) + far(a + 2, a + 3));
  return {
    up: (joint(p, 0).y - joint(p, 9).y) / Math.max(1e-4, Math.hypot((joint(p, 0).x - joint(p, 9).x) * ratio, joint(p, 0).y - joint(p, 9).y)),
    curl: (straight(9) + straight(13)) / 2,
    index: straight(5),
  };
}

/** Keeps the two hands apart, also when they cross, and says which one leads. */
export function watchHands() {
  let all: Kept[] = [];
  let lead: Kept | null = null;
  let ids = 0;
  const middle = (p: Mark[], ratio: number) => ({
    x: (1 - [0, 5, 9, 13, 17].reduce((q, i) => q + joint(p, i).x, 0) / 5) * ratio,
    y: [0, 5, 9, 13, 17].reduce((q, i) => q + joint(p, i).y, 0) / 5,
    size: Math.max(1e-4, Math.hypot((joint(p, 0).x - joint(p, 9).x) * ratio, joint(p, 0).y - joint(p, 9).y), Math.hypot((joint(p, 5).x - joint(p, 17).x) * ratio, joint(p, 5).y - joint(p, 17).y) * 1.3),
  });
  return {
    forget(): void {
      all = [];
      lead = null;
    },
    update(found: Found[], ratio: number, t: number): { tracks: Track[]; lead: Track | null } {
      let seen = found.map((f) => ({ ...f, ...middle(f.points, ratio) }));
      // The model can find one hand twice.
      seen = seen.filter((a, i) => !seen.slice(0, i).some((b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.35 * b.size && a.side === b.side));
      // Each hand goes on from where it was heading; the closest pairs first.
      const pairs = all
        .flatMap((k) =>
          seen.map((s) => {
            const dt = Math.min(0.15, (t - k.seen) / 1000);
            const off = Math.hypot(s.x - k.x - k.vx * dt, s.y - k.y - k.vy * dt);
            return { k, s, off, cost: off + (s.side === k.side ? 0 : 0.18) };
          }),
        )
        .filter((q) => q.off < 0.4)
        .sort((a, b) => a.cost - b.cost);
      const used = new Set<unknown>();
      const now: Kept[] = [];
      for (const { k, s } of pairs) {
        if (used.has(k) || used.has(s)) continue;
        used.add(k).add(s);
        k.other = s.side === k.side ? 0 : k.other + 1;
        if (k.other >= 3) {
          used.delete(s); // this is really the other hand, in its place
          continue;
        }
        const dt = Math.max(0.01, (t - k.seen) / 1000);
        k.vx += ((s.x - k.x) / dt - k.vx) * 0.5;
        k.vy += ((s.y - k.y) / dt - k.vy) * 0.5;
        Object.assign(k, { x: s.x, y: s.y, size: s.size, points: s.points, seen: t, move: k.hand.read(s.points, ratio, t, k === lead) });
        now.push(k);
      }
      for (const s of seen) {
        if (used.has(s)) continue;
        const hand = readHand();
        now.push({ id: ++ids, side: s.side, points: s.points, move: hand.read(s.points, ratio, t), ready: 0, hand, x: s.x, y: s.y, vx: 0, vy: 0, size: s.size, seen: t, since: 0, left: 0, led: -1e9, other: 0 });
      }
      // A short gap is the camera blinking.
      for (const k of all) if (!now.includes(k) && k.other < 3 && t - k.seen < GONE_MS) now.push(k);
      all = now;

      const [one, two] = all;
      const together = one !== undefined && two !== undefined && Math.hypot(one.x - two.x, one.y - two.y) < 1.15 * Math.max(one.size, two.size);
      for (const k of all) {
        if (k.seen !== t) continue;
        const { up, curl, index } = pose(k.points, ratio);
        const rush = Math.hypot(k.vx, k.vy) / k.size;
        if (k === lead) {
          k.led = t;
          const fine = !together && (k.move.pinch || (up > 0.55 && curl < 0.945));
          if (fine) k.left = 0;
          else k.left ||= t;
          if (together || (k.left && t - k.left > LEAVE_MS)) lead = null;
          if (k !== lead) k.since = k.left = 0;
          if (together) k.led = -1e9;
        } else {
          const meant = !together && !k.move.pinch && k.move.gap > 0.4 && up > 0.75 && curl < 0.915 && index > 0.7 && rush < 5;
          k.since = meant ? k.since || t : 0;
        }
        k.ready = k === lead ? 1 : k.since ? Math.min(1, (t - k.since) / (t - k.led < 2000 ? AGAIN_MS : TAKE_MS)) : 0;
      }
      if (lead && !all.includes(lead)) lead = null;
      if (!lead) {
        lead = all.find((k) => k.ready >= 1 && k.seen === t) ?? null;
        if (lead) lead.left = 0;
      }
      return { tracks: all, lead };
    },
  };
}
