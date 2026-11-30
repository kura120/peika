// The two icons of the bar, in the hand of enamel-icons.ts: 20 x 20, a round
// stroke in the text colour. "More" is three filled dots; "close" is a cross.

import { svgNode } from "./enamel-icons";

export const CLOSE_PATH = "M5 5l10 10M15 5L5 15";
export const MORE_DOTS: readonly number[] = [4, 10, 16];

function icon(className: string): SVGSVGElement {
  return svgNode("svg", {
    viewBox: "0 0 20 20",
    class: className,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.5,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  }) as SVGSVGElement;
}

export function moreIcon(className: string): SVGSVGElement {
  const svg = icon(className);
  for (const cx of MORE_DOTS) svg.append(svgNode("circle", { cx, cy: 10, r: 1.7, fill: "currentColor", stroke: "none" }));
  return svg;
}

export function closeIcon(className: string): SVGSVGElement {
  const svg = icon(className);
  svg.append(svgNode("path", { d: CLOSE_PATH }));
  return svg;
}
