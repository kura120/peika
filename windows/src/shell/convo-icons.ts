// The icons of a session's detail and Chats, drawn as the prototype's
// (dev/proto/icons.ts): a 16 px grid, 1.5 px strokes, round caps and joins,
// in the text colour; solid shapes are filled. One set for these two pages.

const NS = "http://www.w3.org/2000/svg";

type Attrs = Readonly<Record<string, string | number>>;
type Shape = readonly [tag: string, attrs: Attrs];

const S = { stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" } as const;
const F = { fill: "currentColor" } as const;

const ICONS = {
  stop: [["rect", { ...F, x: 4, y: 4, width: 8, height: 8, rx: 2 }]],
  stopAll: [
    ["circle", { ...S, cx: 8, cy: 8, r: 6.25 }],
    ["rect", { ...F, x: 5.75, y: 5.75, width: 4.5, height: 4.5, rx: 1 }],
  ],
  chevron: [["path", { ...S, d: "M6 4L10 8L6 12" }]],
  plus: [["path", { ...S, d: "M8 3.75V12.25M3.75 8H12.25" }]],
  needs: [
    ["circle", { cx: 8, cy: 8, r: 6.75, fill: "currentColor", "fill-opacity": 0.2 }],
    ["circle", { ...S, cx: 8, cy: 8, r: 6.25, "stroke-opacity": 0.55 }],
    ["path", { ...S, d: "M8 4.9V8.6" }],
    ["circle", { ...F, cx: 8, cy: 11, r: 0.95 }],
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
  agents: [
    ["rect", { ...S, x: 1.75, y: 2.75, width: 12.5, height: 10.5, rx: 2 }],
    ["path", { ...S, d: "M4.75 6.25L6.75 8L4.75 9.75M8.25 10H11.25" }],
  ],
  search: [["path", { ...S, d: "M7.25 12C9.87 12 12 9.87 12 7.25C12 4.63 9.87 2.5 7.25 2.5C4.63 2.5 2.5 4.63 2.5 7.25C2.5 9.87 4.63 12 7.25 12ZM10.75 10.75L13.5 13.5" }]],
  x: [["path", { ...S, d: "M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" }]],
  check: [["path", { ...S, d: "M3.5 8.5L6.5 11.25L12.5 4.75" }]],
  down: [["path", { ...S, d: "M4.5 6.25L8 9.75L11.5 6.25" }]],
  folder: [["path", { ...S, d: "M2.25 4.75C2.25 4.06 2.81 3.5 3.5 3.5H6.25L7.75 5H12.5C13.19 5 13.75 5.56 13.75 6.25V11.25C13.75 11.94 13.19 12.5 12.5 12.5H3.5C2.81 12.5 2.25 11.94 2.25 11.25V4.75Z" }]],
  branch: [
    ["circle", { ...S, cx: 5, cy: 3.75, r: 1.5 }],
    ["circle", { ...S, cx: 5, cy: 12.25, r: 1.5 }],
    ["circle", { ...S, cx: 11, cy: 5.25, r: 1.5 }],
    ["path", { ...S, d: "M5 5.25V10.75M11 6.75C11 8.9 9.6 9.6 7.25 9.75C6.1 9.85 5.3 10.2 5 10.75" }],
  ],
  pr: [
    ["circle", { ...S, cx: 4.5, cy: 3.75, r: 1.5 }],
    ["circle", { ...S, cx: 4.5, cy: 12.25, r: 1.5 }],
    ["circle", { ...S, cx: 11.5, cy: 12.25, r: 1.5 }],
    ["path", { ...S, d: "M4.5 5.25V10.75M11.5 10.75V6.25C11.5 5.42 10.83 4.75 10 4.75H7.5M8.75 3.5L7.5 4.75L8.75 6" }],
  ],
  copy: [
    ["rect", { ...S, x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.75 }],
    ["path", { ...S, d: "M10.5 5.5V3.75C10.5 3.06 9.94 2.5 9.25 2.5H3.75C3.06 2.5 2.5 3.06 2.5 3.75V9.25C2.5 9.94 3.06 10.5 3.75 10.5H5.5" }],
  ],
  send: [["path", { ...S, d: "M8 13V3.5M4 7.5L8 3.5L12 7.5" }]],
  file: [["path", { ...S, d: "M4.25 2.25H9.25L12.25 5.25V12.75C12.25 13.44 11.69 14 11 14H4.25C3.56 14 3 13.44 3 12.75V3.5C3 2.81 3.56 2.25 4.25 2.25ZM9 2.5V5.5H12" }]],
  trash: [["path", { ...S, d: "M3 4.5H13M6.25 4.5V3.25C6.25 2.84 6.59 2.5 7 2.5H9C9.41 2.5 9.75 2.84 9.75 3.25V4.5M4.5 4.5L5.1 12.6C5.15 13.15 5.6 13.5 6.1 13.5H9.9C10.4 13.5 10.85 13.15 10.9 12.6L11.5 4.5" }]],
  diff: [["path", { ...S, d: "M8 2.75V8.25M5.25 5.5H10.75M5.25 12H10.75" }]],
  find: [["path", { ...S, d: "M2.5 3.5H8M2.5 7H5.5M2.5 10.5H5M10.25 12.5C11.77 12.5 13 11.27 13 9.75C13 8.23 11.77 7 10.25 7C8.73 7 7.5 8.23 7.5 9.75C7.5 11.27 8.73 12.5 10.25 12.5ZM12.25 11.75L13.75 13.25" }]],
  terminal: [
    ["rect", { ...S, x: 2, y: 3, width: 12, height: 10, rx: 2 }],
    ["path", { ...S, d: "M5 6.5L7 8.25L5 10M8.75 10H11" }],
  ],
  pencil: [["path", { ...S, d: "M10.25 3.25L12.75 5.75M3 13L3.6 10.4L10.9 3.1C11.4 2.6 12.15 2.6 12.65 3.1L12.9 3.35C13.4 3.85 13.4 4.6 12.9 5.1L5.6 12.4L3 13Z" }]],
  globe: [
    ["circle", { ...S, cx: 8, cy: 8, r: 5.75 }],
    ["path", { ...S, d: "M2.25 8H13.75M8 2.25C9.6 3.9 10.4 5.85 10.4 8C10.4 10.15 9.6 12.1 8 13.75C6.4 12.1 5.6 10.15 5.6 8C5.6 5.85 6.4 3.9 8 2.25Z" }],
  ],
  eye: [
    ["path", { ...S, d: "M1.75 8C3.15 5.25 5.35 3.75 8 3.75C10.65 3.75 12.85 5.25 14.25 8C12.85 10.75 10.65 12.25 8 12.25C5.35 12.25 3.15 10.75 1.75 8Z" }],
    ["circle", { ...S, cx: 8, cy: 8, r: 2 }],
  ],
} as const satisfies Record<string, readonly Shape[]>;

export type ConvoIcon = keyof typeof ICONS;
export function convoIcon(name: ConvoIcon, size = 16): SVGSVGElement {
  const svg = document.createElementNS(NS, "svg");
  for (const [key, value] of Object.entries({ width: size, height: size, viewBox: "0 0 16 16", fill: "none", class: `pk-ic pk-ic-${name}`, "aria-hidden": "true", focusable: "false" })) svg.setAttribute(key, String(value));
  for (const [tag, attrs] of ICONS[name] as readonly Shape[]) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    svg.append(node);
  }
  return svg as SVGSVGElement;
}
