// The small icons of the resting bar, its suggestions and its menu: one set on
// a 16 px grid, 1.5 px strokes, round caps and joins, in the text colour.
// Solid shapes (stop, pause, play, the dots) are filled, so the set keeps one
// weight. Drawn as in the prototype (dev/proto/icons.ts).

const NS = "http://www.w3.org/2000/svg";

type Attrs = Readonly<Record<string, string | number>>;
type Shape = readonly [tag: string, attrs: Attrs];

const S = { stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" } as const;
const F = { fill: "currentColor" } as const;

const ICONS = {
  more: [
    ["circle", { ...F, cx: 3.5, cy: 8, r: 1.4 }],
    ["circle", { ...F, cx: 8, cy: 8, r: 1.4 }],
    ["circle", { ...F, cx: 12.5, cy: 8, r: 1.4 }],
  ],
  chevron: [["path", { ...S, d: "M6 4L10 8L6 12" }]],
  stop: [["rect", { ...F, x: 4, y: 4, width: 8, height: 8, rx: 2 }]],
  pause: [
    ["rect", { ...F, x: 4.5, y: 3.75, width: 2.75, height: 8.5, rx: 1.1 }],
    ["rect", { ...F, x: 8.75, y: 3.75, width: 2.75, height: 8.5, rx: 1.1 }],
  ],
  play: [["path", { ...S, ...F, d: "M4.8 4.1V11.9C4.8 12.4 5.3 12.7 5.75 12.45L11.9 8.55C12.3 8.3 12.3 7.7 11.9 7.45L5.75 3.55C5.3 3.3 4.8 3.6 4.8 4.1Z" }]],
  screen: [
    ["path", { ...S, d: "M1.75 8C3.15 5.25 5.35 3.75 8 3.75C10.65 3.75 12.85 5.25 14.25 8C12.85 10.75 10.65 12.25 8 12.25C5.35 12.25 3.15 10.75 1.75 8Z" }],
    ["circle", { ...F, cx: 8, cy: 8, r: 2.1 }],
  ],
  voice: [
    ["rect", { ...S, x: 5.75, y: 1.75, width: 4.5, height: 7.5, rx: 2.25 }],
    ["path", { ...S, d: "M3.25 7.5C3.25 10.12 5.38 12.25 8 12.25C10.62 12.25 12.75 10.12 12.75 7.5M8 12.25V14.25" }],
  ],
  control: [["path", { ...S, d: "M3.6 3.1L12.35 7.2L8.45 8.55L6.8 12.85L3.6 3.1Z" }]],
  settings: [
    ["path", { ...S, d: "M2.75 5H8.25M12.75 5H13.25M2.75 11H3.25M7.75 11H13.25" }],
    ["circle", { ...S, cx: 10.5, cy: 5, r: 1.75 }],
    ["circle", { ...S, cx: 5.5, cy: 11, r: 1.75 }],
  ],
  timer: [
    ["circle", { ...S, cx: 8, cy: 9, r: 5.25 }],
    ["path", { ...S, d: "M8 6.5V9L9.6 10M6.5 1.75H9.5M8 1.75V3.75" }],
  ],
  chat: [["path", { ...S, d: "M3.25 3.75H12.75C13.17 3.75 13.5 4.08 13.5 4.5V10C13.5 10.42 13.17 10.75 12.75 10.75H7.5L4.75 12.9V10.75H3.25C2.83 10.75 2.5 10.42 2.5 10V4.5C2.5 4.08 2.83 3.75 3.25 3.75Z" }]],
  sparkle: [["path", { ...S, d: "M8 2.25C8.35 5.4 9.6 6.65 12.75 7C9.6 7.35 8.35 8.6 8 11.75C7.65 8.6 6.4 7.35 3.25 7C6.4 6.65 7.65 5.4 8 2.25ZM12.5 11.25V13.75M11.25 12.5H13.75" }]],
  home: [
    ["rect", { ...S, x: 2.75, y: 2.75, width: 4.25, height: 4.25, rx: 1.2 }],
    ["rect", { ...S, x: 9, y: 2.75, width: 4.25, height: 4.25, rx: 1.2 }],
    ["rect", { ...S, x: 2.75, y: 9, width: 4.25, height: 4.25, rx: 1.2 }],
    ["rect", { ...S, x: 9, y: 9, width: 4.25, height: 4.25, rx: 1.2 }],
  ],
  quiet: [["path", { ...S, d: "M13.1 9.6C12.35 11.65 10.4 13.1 8.1 13.1C5.17 13.1 2.9 10.83 2.9 7.9C2.9 5.6 4.35 3.65 6.4 2.9C6.15 3.5 6 4.15 6 4.85C6 7.67 8.33 10 11.15 10C11.85 10 12.5 9.85 13.1 9.6Z" }]],
  hide: [["path", { ...S, d: "M6.35 4C6.88 3.84 7.43 3.75 8 3.75C10.65 3.75 12.85 5.25 14.25 8C13.8 8.88 13.27 9.64 12.65 10.27M4.4 5.1C3.35 5.82 2.45 6.79 1.75 8C3.15 10.75 5.35 12.25 8 12.25C9.15 12.25 10.21 11.97 11.15 11.43M6.6 6.65C6.24 7.01 6 7.48 6 8C6 9.1 6.9 10 8 10C8.52 10 8.99 9.78 9.35 9.42M2.5 2.5L13.5 13.5" }]],
  shield: [["path", { ...S, d: "M8 1.9L13.1 3.75V7.6C13.1 10.6 11 12.95 8 14.1C5 12.95 2.9 10.6 2.9 7.6V3.75L8 1.9Z" }]],

  plus: [["path", { ...S, d: "M8 3.75V12.25M3.75 8H12.25" }]],
  stopAll: [
    ["circle", { ...S, cx: 8, cy: 8, r: 6.25 }],
    ["rect", { ...F, x: 5.75, y: 5.75, width: 4.5, height: 4.5, rx: 1 }],
  ],
  prev: [
    ["path", { ...S, ...F, d: "M11.75 4.6V11.4C11.75 11.8 11.3 12.05 10.95 11.8L6.4 8.4C6.1 8.2 6.1 7.8 6.4 7.6L10.95 4.2C11.3 3.95 11.75 4.2 11.75 4.6Z" }],
    ["path", { ...S, d: "M4.25 4.25V11.75" }],
  ],
  next: [
    ["path", { ...S, ...F, d: "M4.25 4.6V11.4C4.25 11.8 4.7 12.05 5.05 11.8L9.6 8.4C9.9 8.2 9.9 7.8 9.6 7.6L5.05 4.2C4.7 3.95 4.25 4.2 4.25 4.6Z" }],
    ["path", { ...S, d: "M11.75 4.25V11.75" }],
  ],
  look: [
    ["circle", { ...S, cx: 8, cy: 8, r: 5.75 }],
    ["path", { ...F, d: "M8 2.25A5.75 5.75 0 0 1 8 13.75Z" }],
  ],
  undo: [["path", { ...S, d: "M5.75 3.75L3 6.5L5.75 9.25M3.25 6.5H9.5C11.57 6.5 13.25 8.18 13.25 10.25C13.25 11.21 12.89 12.08 12.29 12.75" }]],
  general: [
    ["rect", { ...S, x: 1.75, y: 4.75, width: 12.5, height: 6.5, rx: 3.25 }],
    ["circle", { ...F, cx: 10.9, cy: 8, r: 1.75 }],
  ],
  agents: [
    ["rect", { ...S, x: 1.75, y: 2.75, width: 12.5, height: 10.5, rx: 2 }],
    ["path", { ...S, d: "M4.75 6.25L6.75 8L4.75 9.75M8.25 10H11.25" }],
  ],
  bell: [["path", { ...S, d: "M4 11.25V7C4 4.79 5.79 3 8 3C10.21 3 12 4.79 12 7V11.25L13 12.25H3L4 11.25ZM6.6 13.75C6.9 14.2 7.4 14.5 8 14.5C8.6 14.5 9.1 14.2 9.4 13.75" }]],
  plug: [["path", { ...S, d: "M6 2.25V5.25M10 2.25V5.25M4.25 5.25H11.75V7.75C11.75 9.82 10.07 11.5 8 11.5C5.93 11.5 4.25 9.82 4.25 7.75V5.25ZM8 11.5V14" }]],
  keyboard: [
    ["rect", { ...S, x: 1.75, y: 3.75, width: 12.5, height: 8.5, rx: 1.75 }],
    ["path", { ...S, d: "M4.5 6.5H4.6M7 6.5H7.1M9.5 6.5H9.6M12 6.5H11.4M5.5 9.5H10.5" }],
  ],
  info: [
    ["circle", { ...S, cx: 8, cy: 8, r: 6.25 }],
    ["path", { ...S, d: "M8 7.4V11.1" }],
    ["circle", { ...F, cx: 8, cy: 5.1, r: 0.95 }],
  ],
  search: [["path", { ...S, d: "M7.25 12C9.87 12 12 9.87 12 7.25C12 4.63 9.87 2.5 7.25 2.5C4.63 2.5 2.5 4.63 2.5 7.25C2.5 9.87 4.63 12 7.25 12ZM10.75 10.75L13.5 13.5" }]],
  // Home by hand: a hand with its index up, as it takes control.
  hand: [["path", { ...S, d: "M6 9V3.1C6 2.44 6.5 1.9 7.1 1.9C7.7 1.9 8.2 2.44 8.2 3.1V7M8.2 7.4C8.2 6.1 10.3 6.1 10.3 7.4V8M10.3 8C10.3 6.8 12.4 6.8 12.4 8V10.5C12.4 12.6 10.9 14.1 8.9 14.1C7.2 14.1 6.3 13.4 5.5 12.2L3.7 9.5C3.1 8.5 4.4 7.6 5.2 8.4L6 9.2" }]],
  x: [["path", { ...S, d: "M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" }]],
  check: [["path", { ...S, d: "M3.5 8.5L6.5 11.25L12.5 4.75" }]],
  // The shelf: a file, a picture, open in its app, and held with the next words.
  file: [["path", { ...S, d: "M9.25 1.75H4.75C4.2 1.75 3.75 2.2 3.75 2.75V13.25C3.75 13.8 4.2 14.25 4.75 14.25H11.25C11.8 14.25 12.25 13.8 12.25 13.25V4.75L9.25 1.75ZM9.25 1.75V4.75H12.25" }]],
  picture: [
    ["rect", { ...S, x: 2.25, y: 3.25, width: 11.5, height: 9.5, rx: 1.5 }],
    ["circle", { ...F, cx: 5.75, cy: 6.5, r: 1.1 }],
    ["path", { ...S, d: "M2.5 11.25L6.25 8.5L8.75 10.25L10.75 8.75L13.5 10.75" }],
  ],
  open: [["path", { ...S, d: "M9.25 2.75H13.25V6.75M13.25 2.75L7.75 8.25M11.25 9.25V12.25C11.25 12.8 10.8 13.25 10.25 13.25H3.75C3.2 13.25 2.75 12.8 2.75 12.25V5.75C2.75 5.2 3.2 4.75 3.75 4.75H6.75" }]],
  clip: [["path", { ...S, d: "M10.75 5.5L6.4 9.85C5.95 10.3 5.95 11.02 6.4 11.47C6.85 11.92 7.57 11.92 8.02 11.47L12.6 6.9C13.5 6 13.5 4.55 12.6 3.65C11.7 2.75 10.25 2.75 9.35 3.65L4.6 8.4C3.2 9.8 3.2 12.05 4.6 13.45C6 14.85 8.25 14.85 9.65 13.45L13.25 9.85" }]],
  down: [["path", { ...S, d: "M4.5 6.25L8 9.75L11.5 6.25" }]],
  lock: [
    ["rect", { ...S, x: 3.25, y: 7, width: 9.5, height: 6.5, rx: 1.75 }],
    ["path", { ...S, d: "M5.25 7V5.25C5.25 3.73 6.48 2.5 8 2.5C9.52 2.5 10.75 3.73 10.75 5.25V7" }],
  ],
  needs: [
    ["circle", { cx: 8, cy: 8, r: 6.75, fill: "currentColor", "fill-opacity": 0.2 }],
    ["circle", { ...S, cx: 8, cy: 8, r: 6.25, "stroke-opacity": 0.55 }],
    ["path", { ...S, d: "M8 4.9V8.6" }],
    ["circle", { ...F, cx: 8, cy: 11, r: 0.95 }],
  ],
} as const satisfies Record<string, readonly Shape[]>;

export type RestIcon = keyof typeof ICONS;

/** One icon, `size` px square, hidden from assistive technology. */
export function restIcon(name: RestIcon, size = 16): SVGSVGElement {
  const svg = document.createElementNS(NS, "svg");
  for (const [key, value] of Object.entries({ width: size, height: size, viewBox: "0 0 16 16", fill: "none", class: `pk-ic pk-ic-${name}`, "aria-hidden": "true", focusable: "false" })) svg.setAttribute(key, String(value));
  for (const [tag, attrs] of ICONS[name] as readonly Shape[]) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    svg.append(node);
  }
  return svg as SVGSVGElement;
}
