// The small vector pictures of the file, path for path (Figma's SVG export),
// and below them the action icons drawn for the prototype (not in the file).

import { svg, type SvgNode } from "./dom";

/** A step that is done (9:307): a teal disc at 18 % and a check. */
export const stepDone = (): SVGSVGElement =>
  svg(16, 16, [
    ["path", { d: "M8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1C4.13401 1 1 4.13401 1 8C1 11.866 4.13401 15 8 15Z", fill: "#5EEAD4", "fill-opacity": 0.18 }],
    ["path", { d: "M5 8.2L7 10.2L11 5.8", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round", stroke: "#5EEAD4" }],
  ]);

/** A step at work (9:317): a faint ring and a violet quarter that turns. */
export const stepWork = (): SVGSVGElement => {
  const s = svg(16, 16, [
    ["path", { d: "M14 8C14 11.3137 11.3137 14 8 14C4.68629 14 2 11.3137 2 8C2 4.68629 4.68629 2 8 2C11.3137 2 14 4.68629 14 8Z", "stroke-width": 2, stroke: "white", "stroke-opacity": 0.15 }],
    ["path", { d: "M8 2C9.5913 2 11.1174 2.63214 12.2426 3.75736C13.3679 4.88258 14 6.4087 14 8", "stroke-width": 2, "stroke-linecap": "round", stroke: "#8B7CFF" }],
  ]);
  s.classList.add("spin");
  return s;
};

/** A step still to come (9:322): a dashed ring. */
export const stepWait = (): SVGSVGElement =>
  svg(16, 16, [
    [
      "path",
      {
        d: "M13.927 7.06108C13.975 7.367 14 7.68058 14 8C14 8.31942 13.975 8.633 13.927 8.93892M12.8545 4.47309C12.4841 3.96424 12.0358 3.51585 11.5269 3.14552M8.93892 2.07304C8.633 2.02496 8.31942 2 8 2C7.68058 2 7.367 2.02496 7.06108 2.07304M4.47309 3.14552C3.96424 3.51585 3.51585 3.96424 3.14552 4.47309M2.07304 7.06108C2.02496 7.367 2 7.68058 2 8C2 8.31942 2.02496 8.633 2.07304 8.93892M3.14552 11.5269C3.51585 12.0358 3.96424 12.4841 4.47309 12.8545M7.06108 13.927C7.367 13.975 7.68058 14 8 14C8.31942 14 8.633 13.975 8.93892 13.927M11.5269 12.8545C12.0358 12.4841 12.4841 12.0358 12.8545 11.5269",
        "stroke-width": 1.5,
        stroke: "white",
        "stroke-opacity": 0.2,
      },
    ],
  ]);

/** The timer ring of Done (9:436): a faint track and a violet arc. `p` (0..1) is the part left. */
export function timerRing(): { el: SVGSVGElement; set: (p: number) => void } {
  const el = svg(44, 44, [
    ["path", { d: "M41 22C41 32.4934 32.4934 41 22 41C11.5066 41 3 32.4934 3 22C3 11.5066 11.5066 3 22 3C32.4934 3 41 11.5066 41 22Z", "stroke-width": 4, stroke: "white", "stroke-opacity": 0.12 }],
    [
      "defs",
      {},
      ["linearGradient", { id: "pk-ring", x1: 440.382, y1: 116.55, x2: 440.382, y2: 1554.85, gradientUnits: "userSpaceOnUse" }, ["stop", { "stop-color": "#8B7CFF" }], ["stop", { offset: 1, "stop-color": "#5EEAD4" }]],
    ],
    ["circle", { cx: 22, cy: 22, r: 19, "stroke-width": 4, "stroke-linecap": "round", stroke: "url(#pk-ring)", transform: "rotate(-90 22 22)", "pathLength": 100 }],
  ]);
  const arc = el.lastElementChild as SVGCircleElement;
  // Figma's arc runs from the top, clockwise, to (24.4, 40.85): 48 % of the turn.
  const set = (p: number): void => {
    const len = Math.max(0, Math.min(1, p)) * 48;
    arc.setAttribute("stroke-dasharray", `${len.toFixed(2)} 100`);
  };
  set(1);
  return { el, set };
}

/** The voice wave of Listening (8:313), 240 × 28. Returns a setter for its level. */
export function wave(big: boolean): {
  el: SVGSVGElement;
  set: (a: number, b: number) => void;
  live: (a: number, b: number, t: number, bands?: ArrayLike<number>) => void;
} {
  const A = big
    ? "M2 14C22 2 38 26 60 14C82 2 98 2 120 14C142 26 158 26 180 14C202 2 218 2 238 14"
    : "M2 12C10 4 14 20 22 12C30 4 34 4 42 12C50 20 54 20 62 12";
  const B = big
    ? "M2 14C22 24 38 4 60 14C82 24 98 24 120 14C142 4 158 4 180 14C202 24 218 24 238 14"
    : "M2 12C10 18 14 6 22 12C30 18 34 18 42 12C50 6 54 6 62 12";
  const mid = big ? 14 : 12;
  const op = big ? 0.85 : 0.8;
  const el = svg(big ? 240 : 64, big ? 28 : 24, [
    ["path", { d: A, "stroke-width": 2, "stroke-linecap": "round", stroke: "#5EEAD4", "stroke-opacity": op }],
    ["path", { d: B, "stroke-width": 2, "stroke-linecap": "round", stroke: "#8B7CFF", "stroke-opacity": op }],
  ]);
  el.style.overflow = "visible";
  const [pa, pb] = [el.children[0] as SVGPathElement, el.children[1] as SVGPathElement];
  // Scales the distance from the middle line: 1 is the drawing as in Figma.
  const scaled = (d: string, k: number): string => {
    let i = 0;
    return d.replace(/-?\d+(\.\d+)?/g, (n) => (i++ % 2 === 1 ? (mid + (Number(n) - mid) * k).toFixed(2) : n));
  };
  const set = (a: number, b: number): void => {
    pa.setAttribute("d", scaled(A, a));
    pb.setAttribute("d", scaled(B, b));
  };
  // Live (beyond the file): two strands of the same length as the drawing,
  // their height the voice level. Each strand is a sine under an envelope
  // that tapers to the ends and swells where a bulge travels along it, so
  // loud syllables roll across the wave instead of pumping it in place.
  // With `bands` (round 9: the voice's loudness low to high, 0 to 1 each),
  // each stretch of the wave also follows its own band, low on the left for
  // the teal strand and on the right for the violet one, so different parts
  // answer different sounds; the louder the voice, the more they lead.
  const W = big ? 236 : 60;
  const x0 = 2;
  const N = big ? 72 : 24;
  const maxAmp = big ? 12 : 8;
  /** The bands at u (0 to 1 along the strand), smoothly between their centres. */
  const bandAt = (bands: ArrayLike<number>, u: number): number => {
    const n = bands.length;
    const x = Math.max(0, Math.min(n - 1, u * n - 0.5));
    const i = Math.floor(x);
    const f = x - i;
    const g = f * f * (3 - 2 * f);
    return bands[i] * (1 - g) + bands[Math.min(n - 1, i + 1)] * g;
  };
  const strand = (level: number, t: number, s: 0 | 1, bands?: ArrayLike<number>): string => {
    const dir = s === 0 ? 1 : -1;
    // How much the bands lead: none in silence (the calm wave), most of it when loud.
    const mix = bands && bands.length ? Math.min(0.8, level * 0.95) : 0;
    const phase = dir * t * 0.0042 + (s === 0 ? 0 : Math.PI);
    const travel = t * 0.0016 + s * 1.7;
    let d = "";
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const taper = Math.pow(Math.sin(Math.PI * u), 0.85);
      let bulge = 0.72 + 0.28 * Math.sin(TAU * (u * 0.8) - travel) * Math.sin(TAU * (u * 0.33) + travel * 0.6);
      if (mix > 0 && bands) bulge = bulge * (1 - mix) + mix * (0.25 + 1.05 * bandAt(bands, s === 0 ? u : 1 - u));
      const y = mid - maxAmp * level * taper * bulge * Math.sin(TAU * u * 2 + phase);
      d += `${i ? "L" : "M"}${(x0 + W * u).toFixed(2)} ${y.toFixed(2)}`;
    }
    return d;
  };
  const live = (a: number, b: number, t: number, bands?: ArrayLike<number>): void => {
    pa.setAttribute("d", strand(a, t, 0, bands));
    pb.setAttribute("d", strand(b, t, 1, bands));
  };
  for (const p of [pa, pb]) p.setAttribute("stroke-linejoin", "round");
  return { el, set, live };
}
const TAU = Math.PI * 2;

/** A small countdown ring (beyond the file): `set(p)` with p from 1 to 0, eased by CSS. */
export function countRing(size = 14): { el: SVGSVGElement; arc: SVGCircleElement } {
  const c = size / 2;
  const r = c - 1.5;
  const el = svg(size, size, [
    ["circle", { cx: c, cy: c, r, "stroke-width": 1.5, stroke: "#5EEAD4", "stroke-opacity": 0.2 }],
    ["circle", { cx: c, cy: c, r, "stroke-width": 1.5, "stroke-linecap": "round", stroke: "#5EEAD4", transform: `rotate(-90 ${c} ${c})`, pathLength: 100, "stroke-dasharray": "100 100" }],
  ]);
  return { el, arc: el.lastElementChild as SVGCircleElement };
}

export const lock = (): SVGSVGElement =>
  svg(14, 14, [
    ["path", { d: "M4 6H10C10.8284 6 11.5 6.67157 11.5 7.5V11C11.5 11.8284 10.8284 12.5 10 12.5H4C3.17157 12.5 2.5 11.8284 2.5 11V7.5C2.5 6.67157 3.17157 6 4 6Z", "stroke-width": 1.3, stroke: "#A9AEC2" }],
    ["path", { d: "M4.5 6V4.5C4.5 3.83696 4.76339 3.20107 5.23223 2.73223C5.70107 2.26339 6.33696 2 7 2C7.66304 2 8.29893 2.26339 8.76777 2.73223C9.23661 3.20107 9.5 3.83696 9.5 4.5V6", "stroke-width": 1.3, stroke: "#A9AEC2" }],
  ]);

export const close = (): SVGSVGElement => svg(20, 20, [["path", { d: "M6 6L14 14M14 6L6 14", "stroke-width": 1.5, "stroke-linecap": "round", stroke: "#A9AEC2" }]]);

// ── The action icons (beyond the file) ───────────────────────────────────
// One set: a 16 px grid, 1.5 px strokes, round caps and joins, currentColor.
// Solid shapes (play, the transport triangles, the dots) are filled with
// currentColor as well, so the set keeps one weight.

const S = { stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" } as const;
const F = { fill: "currentColor" } as const;

const ICONS = {
  /** A solid rounded square: stop one thing (the same weight as pause and play). */
  stop: [["rect", { ...F, x: 4, y: 4, width: 8, height: 8, rx: 2 }]],
  /** A square in a ring: stop every running task. */
  stopAll: [
    ["circle", { ...S, cx: 8, cy: 8, r: 6.25 }],
    ["rect", { ...F, x: 5.75, y: 5.75, width: 4.5, height: 4.5, rx: 1 }],
  ],
  /** Two solid bars, 2.75 wide, so pause weighs what play and stop weigh. */
  pause: [
    ["rect", { ...F, x: 4.5, y: 3.75, width: 2.75, height: 8.5, rx: 1.1 }],
    ["rect", { ...F, x: 8.75, y: 3.75, width: 2.75, height: 8.5, rx: 1.1 }],
  ],
  /** Its box is centred at x 8.5, half a unit right: a triangle's weight sits
      left of its box, so this puts its centroid at 8. */
  play: [["path", { ...S, ...F, d: "M4.8 4.1V11.9C4.8 12.4 5.3 12.7 5.75 12.45L11.9 8.55C12.3 8.3 12.3 7.7 11.9 7.45L5.75 3.55C5.3 3.3 4.8 3.6 4.8 4.1Z" }]],
  prev: [
    ["path", { ...S, ...F, d: "M11.75 4.6V11.4C11.75 11.8 11.3 12.05 10.95 11.8L6.4 8.4C6.1 8.2 6.1 7.8 6.4 7.6L10.95 4.2C11.3 3.95 11.75 4.2 11.75 4.6Z" }],
    ["path", { ...S, d: "M4.25 4.25V11.75" }],
  ],
  next: [
    ["path", { ...S, ...F, d: "M4.25 4.6V11.4C4.25 11.8 4.7 12.05 5.05 11.8L9.6 8.4C9.9 8.2 9.9 7.8 9.6 7.6L5.05 4.2C4.7 3.95 4.25 4.2 4.25 4.6Z" }],
    ["path", { ...S, d: "M11.75 4.25V11.75" }],
  ],
  more: [
    ["circle", { ...F, cx: 3.5, cy: 8, r: 1.4 }],
    ["circle", { ...F, cx: 8, cy: 8, r: 1.4 }],
    ["circle", { ...F, cx: 12.5, cy: 8, r: 1.4 }],
  ],
  chevron: [["path", { ...S, d: "M6 4L10 8L6 12" }]],
  plus: [["path", { ...S, d: "M8 3.75V12.25M3.75 8H12.25" }]],
  /** An eye: Peika can see the screen. */
  screen: [
    ["path", { ...S, d: "M1.75 8C3.15 5.25 5.35 3.75 8 3.75C10.65 3.75 12.85 5.25 14.25 8C12.85 10.75 10.65 12.25 8 12.25C5.35 12.25 3.15 10.75 1.75 8Z" }],
    ["circle", { ...F, cx: 8, cy: 8, r: 2.1 }],
  ],
  /** A microphone: Peika can hear. */
  voice: [
    ["rect", { ...S, x: 5.75, y: 1.75, width: 4.5, height: 7.5, rx: 2.25 }],
    ["path", { ...S, d: "M3.25 7.5C3.25 10.12 5.38 12.25 8 12.25C10.62 12.25 12.75 10.12 12.75 7.5M8 12.25V14.25" }],
  ],
  /** A pointer: Peika can click and type. */
  control: [["path", { ...S, d: "M3.6 3.1L12.35 7.2L8.45 8.55L6.8 12.85L3.6 3.1Z" }]],
  /** Two sliders: settings. */
  settings: [
    ["path", { ...S, d: "M2.75 5H8.25M12.75 5H13.25M2.75 11H3.25M7.75 11H13.25" }],
    ["circle", { ...S, cx: 10.5, cy: 5, r: 1.75 }],
    ["circle", { ...S, cx: 5.5, cy: 11, r: 1.75 }],
  ],
  /** An arrow through a door: join (a session, a call). */
  join: [["path", { ...S, d: "M9.5 3.25H11.25C12.08 3.25 12.75 3.92 12.75 4.75V11.25C12.75 12.08 12.08 12.75 11.25 12.75H9.5M3.25 8H9.25M6.75 5.5L9.25 8L6.75 10.5" }]],
  /** The attention mark: someone needs you (amber, from its class). */
  needs: [
    ["circle", { cx: 8, cy: 8, r: 6.75, fill: "currentColor", "fill-opacity": 0.2 }],
    ["circle", { ...S, cx: 8, cy: 8, r: 6.25, "stroke-opacity": 0.55 }],
    ["path", { ...S, d: "M8 4.9V8.6" }],
    ["circle", { ...F, cx: 8, cy: 11, r: 0.95 }],
  ],
  // ── The bar (round 4) ──
  /** A stopwatch: set a timer. */
  timer: [
    ["circle", { ...S, cx: 8, cy: 9, r: 5.25 }],
    ["path", { ...S, d: "M8 6.5V9L9.6 10M6.5 1.75H9.5M8 1.75V3.75" }],
  ],
  /** A tray: the shelf, where dropped files wait. */
  shelf: [["path", { ...S, d: "M2.25 9.25L3.9 4.1C4.05 3.6 4.5 3.25 5.05 3.25H10.95C11.5 3.25 11.95 3.6 12.1 4.1L13.75 9.25M2.25 9.25V11.5C2.25 12.19 2.81 12.75 3.5 12.75H12.5C13.19 12.75 13.75 12.19 13.75 11.5V9.25M2.25 9.25H5.5L6.5 10.75H9.5L10.5 9.25H13.75" }]],
  /** A speech bubble: ask an agent. */
  chat: [["path", { ...S, d: "M3.25 3.75H12.75C13.17 3.75 13.5 4.08 13.5 4.5V10C13.5 10.42 13.17 10.75 12.75 10.75H7.5L4.75 12.9V10.75H3.25C2.83 10.75 2.5 10.42 2.5 10V4.5C2.5 4.08 2.83 3.75 3.25 3.75Z" }]],
  /** A four-point sparkle: ask Peika. */
  sparkle: [["path", { ...S, d: "M8 2.25C8.35 5.4 9.6 6.65 12.75 7C9.6 7.35 8.35 8.6 8 11.75C7.65 8.6 6.4 7.35 3.25 7C6.4 6.65 7.65 5.4 8 2.25ZM12.5 11.25V13.75M11.25 12.5H13.75" }]],
  /** A small grid: Home. */
  home: [
    ["rect", { ...S, x: 2.75, y: 2.75, width: 4.25, height: 4.25, rx: 1.2 }],
    ["rect", { ...S, x: 9, y: 2.75, width: 4.25, height: 4.25, rx: 1.2 }],
    ["rect", { ...S, x: 2.75, y: 9, width: 4.25, height: 4.25, rx: 1.2 }],
    ["rect", { ...S, x: 9, y: 9, width: 4.25, height: 4.25, rx: 1.2 }],
  ],
  /** A moon: quiet. */
  quiet: [["path", { ...S, d: "M13.1 9.6C12.35 11.65 10.4 13.1 8.1 13.1C5.17 13.1 2.9 10.83 2.9 7.9C2.9 5.6 4.35 3.65 6.4 2.9C6.15 3.5 6 4.15 6 4.85C6 7.67 8.33 10 11.15 10C11.85 10 12.5 9.85 13.1 9.6Z" }]],
  /** A half-filled circle: the look. */
  look: [
    ["circle", { ...S, cx: 8, cy: 8, r: 5.75 }],
    ["path", { ...F, d: "M8 2.25A5.75 5.75 0 0 1 8 13.75Z" }],
  ],
  /** An eye struck through: hide Peika. */
  hide: [["path", { ...S, d: "M6.35 4C6.88 3.84 7.43 3.75 8 3.75C10.65 3.75 12.85 5.25 14.25 8C13.8 8.88 13.27 9.64 12.65 10.27M4.4 5.1C3.35 5.82 2.45 6.79 1.75 8C3.15 10.75 5.35 12.25 8 12.25C9.15 12.25 10.21 11.97 11.15 11.43M6.6 6.65C6.24 7.01 6 7.48 6 8C6 9.1 6.9 10 8 10C8.52 10 8.99 9.78 9.35 9.42M2.5 2.5L13.5 13.5" }]],
  /** A bent arrow back: undo. */
  undo: [["path", { ...S, d: "M5.75 3.75L3 6.5L5.75 9.25M3.25 6.5H9.5C11.57 6.5 13.25 8.18 13.25 10.25C13.25 11.21 12.89 12.08 12.29 12.75" }]],
  // ── Settings (round 5) ──
  /** A switch: general settings. */
  general: [
    ["rect", { ...S, x: 1.75, y: 4.75, width: 12.5, height: 6.5, rx: 3.25 }],
    ["circle", { ...F, cx: 10.9, cy: 8, r: 1.75 }],
  ],
  /** A prompt in a window: the agents. */
  agents: [
    ["rect", { ...S, x: 1.75, y: 2.75, width: 12.5, height: 10.5, rx: 2 }],
    ["path", { ...S, d: "M4.75 6.25L6.75 8L4.75 9.75M8.25 10H11.25" }],
  ],
  /** A shield: what Peika may see, hear and do. */
  shield: [["path", { ...S, d: "M8 1.9L13.1 3.75V7.6C13.1 10.6 11 12.95 8 14.1C5 12.95 2.9 10.6 2.9 7.6V3.75L8 1.9Z" }]],
  /** A bell: notifications. */
  bell: [["path", { ...S, d: "M4 11.25V7C4 4.79 5.79 3 8 3C10.21 3 12 4.79 12 7V11.25L13 12.25H3L4 11.25ZM6.6 13.75C6.9 14.2 7.4 14.5 8 14.5C8.6 14.5 9.1 14.2 9.4 13.75" }]],
  /** A plug: integrations. */
  plug: [["path", { ...S, d: "M6 2.25V5.25M10 2.25V5.25M4.25 5.25H11.75V7.75C11.75 9.82 10.07 11.5 8 11.5C5.93 11.5 4.25 9.82 4.25 7.75V5.25ZM8 11.5V14" }]],
  /** A keyboard: hotkeys. */
  keyboard: [
    ["rect", { ...S, x: 1.75, y: 3.75, width: 12.5, height: 8.5, rx: 1.75 }],
    ["path", { ...S, d: "M4.5 6.5H4.6M7 6.5H7.1M9.5 6.5H9.6M12 6.5H11.4M5.5 9.5H10.5" }],
  ],
  /** An i in a ring: about. */
  info: [
    ["circle", { ...S, cx: 8, cy: 8, r: 6.25 }],
    ["path", { ...S, d: "M8 7.4V11.1" }],
    ["circle", { ...F, cx: 8, cy: 5.1, r: 0.95 }],
  ],
  /** A lens: search. */
  search: [["path", { ...S, d: "M7.25 12C9.87 12 12 9.87 12 7.25C12 4.63 9.87 2.5 7.25 2.5C4.63 2.5 2.5 4.63 2.5 7.25C2.5 9.87 4.63 12 7.25 12ZM10.75 10.75L13.5 13.5" }]],
  /** A cross: close, remove. */
  x: [["path", { ...S, d: "M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" }]],
  /** A check. */
  check: [["path", { ...S, d: "M3.5 8.5L6.5 11.25L12.5 4.75" }]],
  /** A chevron down: a list opens. */
  down: [["path", { ...S, d: "M4.5 6.25L8 9.75L11.5 6.25" }]],
  /** An arrow up: the folder above (the folder browser, round 12). */
  up: [["path", { ...S, d: "M8 12.75V3.5M4 7.5L8 3.5L12 7.5" }]],
  /** A drive (the folder browser). */
  drive: [
    ["rect", { ...S, x: 2.25, y: 8.5, width: 11.5, height: 4.5, rx: 1.25 }],
    ["path", { ...S, d: "M3.25 8.5L4.6 3.9C4.75 3.4 5.2 3 5.75 3H10.25C10.8 3 11.25 3.4 11.4 3.9L12.75 8.5M10.75 10.75H10.8" }],
  ],
  /** A folder with a plus: choose another folder. */
  folderPlus: [["path", { ...S, d: "M13.75 8V6.25C13.75 5.56 13.19 5 12.5 5H7.75L6.25 3.5H3.5C2.81 3.5 2.25 4.06 2.25 4.75V11.25C2.25 11.94 2.81 12.5 3.5 12.5H8.5M12 10V14M10 12H14" }]],
  /** A padlock: fixed, or kept safe. */
  lock: [
    ["rect", { ...S, x: 3.25, y: 7, width: 9.5, height: 6.5, rx: 1.75 }],
    ["path", { ...S, d: "M5.25 7V5.25C5.25 3.73 6.48 2.5 8 2.5C9.52 2.5 10.75 3.73 10.75 5.25V7" }],
  ],
  /** An envelope: mail. */
  mail: [["path", { ...S, d: "M3 3.75H13C13.69 3.75 14.25 4.31 14.25 5V11C14.25 11.69 13.69 12.25 13 12.25H3C2.31 12.25 1.75 11.69 1.75 11V5C1.75 4.31 2.31 3.75 3 3.75ZM2.25 4.5L8 8.75L13.75 4.5" }]],
  /** A note: music. */
  music: [["path", { ...S, d: "M6 12.25V3.75L13 2.5V11M6 12.25C6 13.22 5.22 14 4.25 14C3.28 14 2.5 13.22 2.5 12.25C2.5 11.28 3.28 10.5 4.25 10.5C5.22 10.5 6 11.28 6 12.25ZM13 11C13 11.97 12.22 12.75 11.25 12.75C10.28 12.75 9.5 11.97 9.5 11C9.5 10.03 10.28 9.25 11.25 9.25C12.22 9.25 13 10.03 13 11Z" }]],
  /** An arrow out of a box: opens elsewhere. */
  external: [["path", { ...S, d: "M9.25 2.75H13.25V6.75M13 3L7.5 8.5M11.75 9.5V12C11.75 12.69 11.19 13.25 10.5 13.25H4C3.31 13.25 2.75 12.69 2.75 12V5.5C2.75 4.81 3.31 4.25 4 4.25H6.5" }]],
  // ── Sessions and Chats (round 11) ──
  /** A folder: a project. */
  folder: [["path", { ...S, d: "M2.25 4.75C2.25 4.06 2.81 3.5 3.5 3.5H6.25L7.75 5H12.5C13.19 5 13.75 5.56 13.75 6.25V11.25C13.75 11.94 13.19 12.5 12.5 12.5H3.5C2.81 12.5 2.25 11.94 2.25 11.25V4.75Z" }]],
  /** A git branch. */
  branch: [
    ["circle", { ...S, cx: 5, cy: 3.75, r: 1.5 }],
    ["circle", { ...S, cx: 5, cy: 12.25, r: 1.5 }],
    ["circle", { ...S, cx: 11, cy: 5.25, r: 1.5 }],
    ["path", { ...S, d: "M5 5.25V10.75M11 6.75C11 8.9 9.6 9.6 7.25 9.75C6.1 9.85 5.3 10.2 5 10.75" }],
  ],
  /** A pull request. */
  pr: [
    ["circle", { ...S, cx: 4.5, cy: 3.75, r: 1.5 }],
    ["circle", { ...S, cx: 4.5, cy: 12.25, r: 1.5 }],
    ["circle", { ...S, cx: 11.5, cy: 12.25, r: 1.5 }],
    ["path", { ...S, d: "M4.5 5.25V10.75M11.5 10.75V6.25C11.5 5.42 10.83 4.75 10 4.75H7.5M8.75 3.5L7.5 4.75L8.75 6" }],
  ],
  /** Two sheets: copy. */
  copy: [
    ["rect", { ...S, x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.75 }],
    ["path", { ...S, d: "M10.5 5.5V3.75C10.5 3.06 9.94 2.5 9.25 2.5H3.75C3.06 2.5 2.5 3.06 2.5 3.75V9.25C2.5 9.94 3.06 10.5 3.75 10.5H5.5" }],
  ],
  /** An arrow up: send. */
  send: [["path", { ...S, d: "M8 13V3.5M4 7.5L8 3.5L12 7.5" }]],
  /** A page: a file. */
  file: [["path", { ...S, d: "M4.25 2.25H9.25L12.25 5.25V12.75C12.25 13.44 11.69 14 11 14H4.25C3.56 14 3 13.44 3 12.75V3.5C3 2.81 3.56 2.25 4.25 2.25ZM9 2.5V5.5H12" }]],
  /** A bin: delete. */
  trash: [["path", { ...S, d: "M3 4.5H13M6.25 4.5V3.25C6.25 2.84 6.59 2.5 7 2.5H9C9.41 2.5 9.75 2.84 9.75 3.25V4.5M4.5 4.5L5.1 12.6C5.15 13.15 5.6 13.5 6.1 13.5H9.9C10.4 13.5 10.85 13.15 10.9 12.6L11.5 4.5" }]],
  /** Plus over minus: a diff, the changes. */
  diff: [["path", { ...S, d: "M8 2.75V8.25M5.25 5.5H10.75M5.25 12H10.75" }]],
  /** A magnifier over lines: searched. */
  find: [["path", { ...S, d: "M2.5 3.5H8M2.5 7H5.5M2.5 10.5H5M10.25 12.5C11.77 12.5 13 11.27 13 9.75C13 8.23 11.77 7 10.25 7C8.73 7 7.5 8.23 7.5 9.75C7.5 11.27 8.73 12.5 10.25 12.5ZM12.25 11.75L13.75 13.25" }]],
  // ── Requests and notifications (round 10) ──
  /** A prompt: runs a command. */
  terminal: [
    ["rect", { ...S, x: 2, y: 3, width: 12, height: 10, rx: 2 }],
    ["path", { ...S, d: "M5 6.5L7 8.25L5 10M8.75 10H11" }],
  ],
  /** A pencil: changes a file. */
  pencil: [["path", { ...S, d: "M10.25 3.25L12.75 5.75M3 13L3.6 10.4L10.9 3.1C11.4 2.6 12.15 2.6 12.65 3.1L12.9 3.35C13.4 3.85 13.4 4.6 12.9 5.1L5.6 12.4L3 13Z" }]],
  /** A globe: the network. */
  globe: [
    ["circle", { ...S, cx: 8, cy: 8, r: 5.75 }],
    ["path", { ...S, d: "M2.25 8H13.75M8 2.25C9.6 3.9 10.4 5.85 10.4 8C10.4 10.15 9.6 12.1 8 13.75C6.4 12.1 5.6 10.15 5.6 8C5.6 5.85 6.4 3.9 8 2.25Z" }],
  ],
  /** An eye: reads only. */
  eye: [
    ["path", { ...S, d: "M1.75 8C3.15 5.25 5.35 3.75 8 3.75C10.65 3.75 12.85 5.25 14.25 8C12.85 10.75 10.65 12.25 8 12.25C5.35 12.25 3.15 10.75 1.75 8Z" }],
    ["circle", { ...S, cx: 8, cy: 8, r: 2 }],
  ],
  /** A question in a bubble: an agent asks. */
  ask: [["path", { ...S, d: "M3.25 3.75H12.75C13.17 3.75 13.5 4.08 13.5 4.5V10C13.5 10.42 13.17 10.75 12.75 10.75H7.5L4.75 12.9V10.75H3.25C2.83 10.75 2.5 10.42 2.5 10V4.5C2.5 4.08 2.83 3.75 3.25 3.75ZM6.6 6C6.75 5.4 7.3 5 8 5C8.8 5 9.4 5.5 9.4 6.15C9.4 7.1 8 7.15 8 8M8 9.4V9.45" }]],
  /** Left and right: the queue of requests. */
  left: [["path", { ...S, d: "M10 4L6 8L10 12" }]],
  right: [["path", { ...S, d: "M6 4L10 8L6 12" }]],
  /** A triangle with a bang: something failed. */
  alert: [["path", { ...S, d: "M8 2.75L14 13H2L8 2.75ZM8 6.75V9.25M8 11.1V11.15" }]],
  /** An arrow into a tray: an update is ready. */
  update: [["path", { ...S, d: "M8 2.5V9.5M5 6.75L8 9.75L11 6.75M3 10.5V12C3 12.69 3.56 13.25 4.25 13.25H11.75C12.44 13.25 13 12.69 13 12V10.5" }]],
  /** A check in a circle: finished. */
  done: [
    ["circle", { ...S, cx: 8, cy: 8, r: 5.75 }],
    ["path", { ...S, d: "M5.6 8.2L7.25 9.8L10.5 6.4" }],
  ],
} satisfies Record<string, readonly SvgNode[]>;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 16): SVGSVGElement {
  const el = svg(16, 16, ICONS[name], `ic ic-${name}`);
  el.setAttribute("width", String(size));
  el.setAttribute("height", String(size));
  el.setAttribute("aria-hidden", "true");
  return el;
}
