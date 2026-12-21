// The dog's icons, drawn in code: the app icon and the tray's glyphs, as RGBA.
// No dependencies (gen-icons.mjs writes the files).
//
// Two drawings. ART is the approved logo, traced: the dog peeking over an edge
// with both paws, for 48 px and up. Below that its paws leave the head four
// pixels tall, so `small` is drawn on the pixel grid instead: the head alone,
// as large as the square allows.

export const SLATE = [63, 85, 115]; // #3F5573
export const CREAM = [241, 238, 232]; // #F1EEE8
export const WHITE = [255, 255, 255];
export const AMBER = [227, 168, 87]; // #E3A857: something needs you, and nothing else

/** The logo's shapes, 655 by 290; the eyes and the nose are holes in the head. */
const ART = {
  head:
    "M388.13,23.69c1.64,1.41,3.27,2.85,4.87,4.31c.49,.44,.98,.89,1.49,1.35c32.37,29.57,45.97,73.41,48.13,116.21" +
    "c.54,12.96,.54,12.96,.08,19.21c-.68,9.97-.68,9.97,2.14,13.59c2.47,1.95,2.47,1.95,5.24,3.74" +
    "c13.13,8.53,23.06,23.67,28.92,37.9c.33,1.65,.66,3.3,1,5c-100,0-200,0-300,0c-.33-.66-.66-1.32-1-2" +
    "c1.04-2.71,2.13-5.26,3.38-7.87c.36-.77,.72-1.54,1.1-2.33c6.01-12.24,15.02-23.52,25.52-32.24" +
    "c3-2.56,3-2.56,4-5.56c.06-1.5,.06-3.01,.03-4.52c-.02-.91-.03-1.81-.04-2.75c-.02-.98-.04-1.97-.05-2.98" +
    "c-.33-49.12,11.75-96.99,46.19-133.31C272.5,18.36,288.93,10.44,307,6c.43-.11,.43-.11,2.59-.69" +
    "c26.72-6.08,56.99,1.86,78.54,18.38ZM262.69,127.75c-2.76,5.31-3.42,9.78-1.63,15.44" +
    "c2.25,5.19,5.69,7.71,10.75,10.19c5.3,1.03,9.77,1.12,14.48-1.8c4.09-3.36,6.81-6.2,7.71-11.58" +
    "c.47-5.26-.1-8.56-3-13c-4.4-4.35-7.58-6.17-13.75-6.31c-6.91,.07-10.1,1.76-14.56,7.06Zm104-.19" +
    "c-2.82,4.07-3.27,7.89-3.23,12.73c1.03,5.18,4.6,8.42,8.54,11.71c5,2.83,10.53,2.37,16,1c4.63-2.42,7.17-6.19,9-11" +
    "c1.54-5.44,.84-8.99-1.66-13.91c-2.24-3.49-4.41-5.63-8.34-7.09c-8.75-1.32-14.29-.11-20.31,6.56ZM297,187.38" +
    "c-1.37,3.6-1.65,6.85-1,10.62c3.34,7.1,9.88,10.42,17,13c13.8,3.53,26.79,2.93,39.5-3.87" +
    "c4.15-3.53,7.52-6.62,8.5-12.13c0-4.27-.76-6.42-3-10c-.66,0-1.32,0-2,0c0-.66,0-1.32,0-2" +
    "c-1.85-.97-3.71-1.92-5.56-2.87c-1.04-.54-2.07-1.07-3.13-1.62c-16.2-7.38-38.42-5.25-50.31,8.87Z",
  earRight:
    "M390,11c52,2.64,99.11,22.42,135.25,60.38C540,88.01,545.99,106.16,545,128c-1.17,16.38-10.15,31.38-21.7,42.63" +
    "c-10.51,9.1-22.31,13.96-36.21,13.68c-10.3-1.04-18.48-6.17-25.34-13.68c-9.32-11.7-9.79-27.45-11.83-41.8" +
    "c-1.88-13.16-4.17-26.05-7.92-38.83c-.35-1.27-.71-2.53-1.07-3.84C434.23,64.14,422.05,44.36,406,28" +
    "c-.72-.75-1.45-1.5-2.19-2.27c-3.92-4.01-8.02-7.71-12.34-11.28c-.49-.48-.97-.96-1.47-1.45c0-.66,0-1.32,0-2Z",
  earLeft:
    "M267,11c-1.52,3.87-3.81,5.68-7.06,8.19C245.05,31.11,234.67,45.18,226,62c-.32,.62-.64,1.24-.97,1.88" +
    "c-10.33,20.3-15.37,42.05-18.31,64.53c-.11,.82-.22,1.64-.33,2.49c-.53,4.09-1.04,8.18-1.52,12.28" +
    "c-1.75,14.59-5.1,24.89-16.88,34.45c-8.78,5.95-18.55,7.57-28.9,5.9c-15.67-3.4-27.32-12.66-36.34-25.71" +
    "c-9.48-15.28-13.03-33.22-9.56-50.88C119.75,79.6,140.99,58.82,164,44c1.11-.72,2.21-1.44,3.35-2.18" +
    "C196.78,23.22,231.83,10.44,267,11Z",
  pawLeft:
    "M119.46,187.96c17.4,14.83,26.31,35.16,28.83,57.59c.62,7.92,.98,15.97-3.74,22.75" +
    "c-5.52,6.04-11.72,8.63-19.92,9.08c-5.93-.18-10.96-2.07-15.46-5.96c-6.71-7.23-6.64-15.93-7.29-25.36" +
    "c-.09-1.16-.18-2.32-.27-3.52c-.21-2.84-.41-5.69-.61-8.54c-.03,.4-.03,.4-.21,2.44c-.33,3.69-.69,7.38-1.04,11.06" +
    "c-.11,1.27-.22,2.54-.33,3.84c-1.49,15.04-1.49,15.04-7.12,20.23c-5.71,4.46-11.53,5.9-18.71,5.75" +
    "c-6.25-.77-12.15-3.88-16.59-8.32c-2.53-4.35-3.49-7.94-3.95-12.93c-.12-1.29-.25-2.58-.38-3.91" +
    "c-.12-1.34-.24-2.69-.36-4.03c-.13-1.37-.26-2.74-.39-4.11c-.32-3.34-.62-6.68-.92-10.02" +
    "c-.04,.75-.09,1.49-.14,2.26c-.21,3.41-.44,6.83-.67,10.24c-.07,1.17-.14,2.35-.22,3.55" +
    "c-.99,14.2-.99,14.2-5.55,19.94c-7.07,5.6-13.35,8.05-22.42,7.01c-6.3-1.44-11.39-4.42-15.26-9.73" +
    "C-.17,254.76,4.33,236.93,8,224c6.26-19.23,19.9-35.62,37.94-44.81c24.89-11.88,52.08-8.32,73.52,8.77Z",
  pawRight:
    "M577.41,171.84c12.24-.42,23.83,2.41,34.59,8.16c.4,.2,.4,.2,2.44,1.2c17.52,9.36,28.5,26.92,34.34,45.38" +
    "c3.6,12.37,6.93,26.94,1.54,39.12c-3.18,5.53-8.14,8.9-14.16,10.82c-7.56,1.67-13.27,.66-20.03-3.09" +
    "c-3.97-2.66-6.31-6.08-8.13-10.43c-.36-2.38-.64-4.77-.85-7.17c-.07-.68-.13-1.37-.19-2.07" +
    "c-.21-2.17-.4-4.34-.58-6.51c-.14-1.48-.28-2.95-.41-4.43c-.33-3.6-.65-7.21-.97-10.82c-.04,.78-.09,1.55-.14,2.35" +
    "c-.21,3.55-.44,7.1-.67,10.65c-.07,1.22-.14,2.44-.22,3.7c-.59,8.73-1.38,16.89-7.97,23.3" +
    "c-6.86,4.11-12.99,5.83-21,5c-6.85-1.99-11.63-5.37-15.56-11.39c-2.08-5.22-2.23-10.35-2.56-15.92" +
    "c-.15-2.19-.3-4.37-.45-6.55c-.06-.97-.12-1.93-.18-2.92C556,238,556,238,555,237c-.04,.65-.09,1.31-.14,1.98" +
    "c-.21,3.01-.44,6.02-.67,9.02c-.07,1.03-.14,2.06-.22,3.12c-.55,7.02-1.19,13.48-5.8,19.12" +
    "c-6.31,5.2-11.34,7.29-19.58,7.06c-7.54-.88-12.57-4.44-17.21-10.31c-5.57-8.06-3.84-18.17-2.2-27.32" +
    "c3.51-18.1,9.84-33.35,22.82-46.67c.83-.89,1.65-1.77,2.5-2.69c12.22-11.3,26.28-17.37,42.91-18.47Z",
};
/** Where the logo sits in its 1024 tile. */
const PLACE = { x: 52.1, y: 376.74, scale: 1.4 };
const TILE = 1024;
const RADIUS = 236;

// ── Paths ─────────────────────────────────────────────────────────────────────

/** The outline of a path of M, m, C, c and Z, as polygons. */
function polygons(d) {
  const out = [];
  let points = [];
  let x = 0;
  let y = 0;
  for (const [, letter, rest] of d.matchAll(/([MmCcZz])([^MmCcZz]*)/g)) {
    const n = (rest.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
    if (letter === "M" || letter === "m") {
      [x, y] = letter === "M" ? n : [x + n[0], y + n[1]];
      points = [[x, y]];
      out.push(points);
    } else if (letter === "z" || letter === "Z") {
      [x, y] = points[0];
    } else {
      for (let i = 0; i + 5 < n.length; i += 6) {
        const [ox, oy] = letter === "c" ? [x, y] : [0, 0];
        const c = [x, y, ox + n[i], oy + n[i + 1], ox + n[i + 2], oy + n[i + 3], ox + n[i + 4], oy + n[i + 5]];
        for (let k = 1; k <= 8; k++) {
          const t = k / 8;
          const u = 1 - t;
          const at = (j) => u * u * u * c[j] + 3 * u * u * t * c[j + 2] + 3 * u * t * t * c[j + 4] + t * t * t * c[j + 6];
          points.push([at(0), at(1)]);
        }
        x = c[6];
        y = c[7];
      }
    }
  }
  return out;
}

const SHAPES = Object.values(ART).map(polygons);

/** Whether a point is in the logo (even-odd, so the eyes and the nose are not). */
function inLogo(x, y) {
  if (x < 0 || y < 0 || x > 660 || y > 300) return false;
  return SHAPES.some((shape) => {
    let inside = false;
    for (const ring of shape) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[i];
        const [bx, by] = ring[j];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
      }
    }
    return inside;
  });
}

// ── The small head ────────────────────────────────────────────────────────────

const inEllipse = (x, y, cx, cy, rx, ry, turn = 0) => {
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const dx = (x - cx) * c + (y - cy) * s;
  const dy = (y - cy) * c - (x - cx) * s;
  return (dx / rx) ** 2 + (dy / ry) ** 2 <= 1;
};

/** A point moved to the middle of the pixel (`half`) or the line between two, for an even shape at any size. */
const onGrid = (at, px, half) => (half ? (Math.floor(at / px) + 0.5) * px : Math.round(at / px) * px);

/**
 * The head alone in a 32-unit square, for `size` pixels: a dome, a muzzle a
 * little wider and a round chin (nothing is in front of him here, so nothing cuts
 * him off), ears that stand out and hang, a gap of one whole pixel between them,
 * and eyes and a nose that sit on the grid.
 */
function inSmall(x, y, size) {
  const px = 32 / size;
  const dx = Math.abs(x - 16);
  const gap = Math.max(1.3, px * 0.9);
  // Half the head's width at this height, the whole outline pushed out by `grow`.
  const half = (grow) => {
    const top = 4 - grow;
    const chin = 28 + grow;
    if (y < top || y > chin) return -1;
    const dome = Math.sqrt(1 - Math.max(0, (top + 8 - y) / 8) ** 2);
    const jaw = (1 - Math.max(0, (y - 20) / (chin - 20)) ** 2.4) ** (1 / 2.4);
    const muzzle = 1.2 * Math.min(1, Math.max(0, (y - 14) / 6));
    return (7.2 + muzzle + grow) * dome * jaw;
  };
  if (dx <= half(0)) {
    const eye = Math.max(1.35, px * 0.62);
    if (inEllipse(dx, y, onGrid(3.6, px, true), onGrid(16, px, true), eye, eye)) return false;
    return !inEllipse(x, y, 16, onGrid(22, px, true), Math.max(2.7, px * 1.1), Math.max(1.7, px * 0.62));
  }
  if (dx <= half(gap)) return false;
  return inEllipse(dx, y, 10.4, 13.2, 4.7, 8.2, -0.62);
}

// ── Pixels ────────────────────────────────────────────────────────────────────

/** Samples each pixel; `paint` gives a colour or null. Square samples, averaged by what they cover. */
function raster(size, paint) {
  const SS = size <= 64 ? 8 : 4;
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let hits = 0;
      for (let k = 0; k < SS * SS; k++) {
        const colour = paint(x + ((k % SS) + 0.5) / SS, y + (Math.floor(k / SS) + 0.5) / SS);
        if (colour === null) continue;
        hits++;
        for (let i = 0; i < 3; i++) sum[i] += colour[i];
      }
      if (hits === 0) continue;
      const o = (y * size + x) * 4;
      for (let i = 0; i < 3; i++) out[o + i] = Math.round(sum[i] / hits);
      out[o + 3] = Math.round((hits / (SS * SS)) * 255);
    }
  }
  return out;
}

/** The app icon: the dog on its slate tile. */
export function appIcon(size, tile = SLATE) {
  const small = size < 48;
  const s = size / TILE;
  // A margin of whole pixels, so the head stays on its grid.
  const edge = Math.round(size * 0.08);
  const inner = size - 2 * edge;
  return raster(size, (x, y) => {
    const r = RADIUS * s;
    const cx = Math.min(Math.max(x, r), size - r);
    const cy = Math.min(Math.max(y, r), size - r);
    if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return null;
    const dog = small
      ? inSmall(((x - edge) / inner) * 32, ((y - edge) / inner) * 32, inner)
      : inLogo((x / s - PLACE.x) / PLACE.scale, (y / s - PLACE.y) / PLACE.scale);
    return dog ? CREAM : tile;
  });
}

/** The tray's glyph, in white: `needs` adds the amber dot, `listening` the arc over the head. */
export function trayIcon(size, state) {
  const px = 32 / size;
  const down = onGrid(state === "listening" ? 3 : 0, px, false);
  return raster(size, (sx, sy) => {
    const x = sx * px;
    const y = sy * px;
    if (state === "needs") {
      const far = Math.hypot(x - 26, y - 6);
      if (far <= 5.6) return AMBER;
      if (far <= 5.6 + Math.max(2, px)) return null;
    }
    if (state === "listening") {
      const far = Math.hypot(x - 16, y - 16);
      if (y < 9 && Math.abs(x - 16) < 10 && far <= 15.5 && far >= 15.5 - Math.max(2.6, px * 1.2)) return WHITE;
      return inSmall(x, y - down, size) ? WHITE : null;
    }
    return inSmall(x, y - down, size) ? WHITE : null;
  });
}
