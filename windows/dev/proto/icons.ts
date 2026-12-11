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
export function wave(big: boolean): { el: SVGSVGElement; set: (a: number, b: number) => void } {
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
  return { el, set };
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
  /** A rounded square: stop one thing. */
  stop: [["rect", { ...S, x: 4.25, y: 4.25, width: 7.5, height: 7.5, rx: 1.75 }]],
  /** A square in a ring: stop every running task. */
  stopAll: [
    ["circle", { ...S, cx: 8, cy: 8, r: 6.25 }],
    ["rect", { ...F, x: 5.75, y: 5.75, width: 4.5, height: 4.5, rx: 1 }],
  ],
  pause: [["path", { ...S, d: "M6 4.25V11.75M10 4.25V11.75" }]],
  play: [["path", { ...S, ...F, d: "M5.5 4.1V11.9C5.5 12.4 6 12.7 6.45 12.45L12.6 8.55C13 8.3 13 7.7 12.6 7.45L6.45 3.55C6 3.3 5.5 3.6 5.5 4.1Z" }]],
  prev: [
    ["path", { ...S, ...F, d: "M11.75 4.6V11.4C11.75 11.8 11.3 12.05 10.95 11.8L6.4 8.4C6.1 8.2 6.1 7.8 6.4 7.6L10.95 4.2C11.3 3.95 11.75 4.2 11.75 4.6Z" }],
    ["path", { ...S, d: "M4.25 4.25V11.75" }],
  ],
  next: [
    ["path", { ...S, ...F, d: "M4.25 4.6V11.4C4.25 11.8 4.7 12.05 5.05 11.8L9.6 8.4C9.9 8.2 9.9 7.8 9.6 7.6L5.05 4.2C4.7 3.95 4.25 4.2 4.25 4.6Z" }],
    ["path", { ...S, d: "M11.75 4.25V11.75" }],
  ],
  more: [
    ["circle", { ...F, cx: 3.5, cy: 8, r: 1.25 }],
    ["circle", { ...F, cx: 8, cy: 8, r: 1.25 }],
    ["circle", { ...F, cx: 12.5, cy: 8, r: 1.25 }],
  ],
  chevron: [["path", { ...S, d: "M6.5 4L10.5 8L6.5 12" }]],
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
} satisfies Record<string, readonly SvgNode[]>;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 16): SVGSVGElement {
  const el = svg(16, 16, ICONS[name], `ic ic-${name}`);
  el.setAttribute("width", String(size));
  el.setAttribute("height", String(size));
  el.setAttribute("aria-hidden", "true");
  return el;
}
