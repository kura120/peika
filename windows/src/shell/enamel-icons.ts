// The Enamel icons: one hand, 20 x 20, a round stroke in the text colour. Kept
// apart from icons.ts, which the plain theme owns.

const NS = "http://www.w3.org/2000/svg";

type Attrs = Record<string, string | number>;

export function svgNode(tag: string, attrs: Attrs): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

export type EnamelIcon = "see" | "hear" | "act" | "chevron";

export const ENAMEL_PATHS: Record<EnamelIcon, string> = {
  see: "M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z M10 12.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z",
  hear: "M6 8a4.2 4.2 0 0 1 8.4 0c0 3.2-3 3.6-3.4 6.4-.2 1.6-1.2 2.6-2.5 2.6A2.6 2.6 0 0 1 6 14.6 M8.2 8.4a2 2 0 0 1 4 0c0 1.2-1.2 1.6-1.6 2.6",
  act: "M8 10V4.2a1.3 1.3 0 0 1 2.6 0V9l4 .8c1 .2 1.6 1 1.5 2l-.5 3c-.2 1.4-1.2 2.2-2.6 2.2h-2.4c-1 0-1.8-.4-2.4-1.2L5 11.6c.9-1.2 2-1 3-.2",
  chevron: "M5 8l5 5 5-5",
};

export function enamelIcon(kind: EnamelIcon, className: string, strokeWidth = 1.5): SVGSVGElement {
  const svg = svgNode("svg", {
    viewBox: "0 0 20 20",
    class: className,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": strokeWidth,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  });
  svg.append(svgNode("path", { d: ENAMEL_PATHS[kind] }));
  return svg as SVGSVGElement;
}
