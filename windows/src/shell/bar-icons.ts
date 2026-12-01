// The icons of the bar, in the hand of enamel-icons.ts: 20 x 20, a round
// stroke in the text colour. "More" is three filled dots, "close" a cross, and
// the note and the clock stand for music and timers.

import { ENAMEL_PATHS, svgNode } from "./enamel-icons";
import type { VeilState } from "./bar-voice-model";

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

export const NOTE_PATH = "M8 15.5V5l8-1.8v10.3 M8 15.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M16 13.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z";
export const CLOCK_PATH = "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M10 6v4.2l2.8 1.8";

/** Music: a note. */
export function noteIcon(className: string): SVGSVGElement {
  const svg = icon(className);
  svg.append(svgNode("path", { d: NOTE_PATH }));
  return svg;
}

/** Timers: a clock. */
export function clockIcon(className: string): SVGSVGElement {
  const svg = icon(className);
  svg.append(svgNode("path", { d: CLOCK_PATH }));
  return svg;
}

/** The voice's states, each a different shape: an ear, three dots, a wave, a pause, a crossed ear, a cross. */
export const VOICE_PATHS: Readonly<Record<Exclude<VeilState, "thinking">, string>> = {
  listening: ENAMEL_PATHS.hear,
  speaking: "M3 8v4M6.5 5.5v9M10 3v14M13.5 5.5v9M17 8v4",
  stopped: "M7 4.5v11M13 4.5v11",
  muted: `${ENAMEL_PATHS.hear} M3 17.5L17 2.5`,
  error: CLOSE_PATH,
};

export function voiceIcon(state: VeilState, className: string): SVGSVGElement {
  if (state === "thinking") return moreIcon(className);
  const svg = icon(className);
  svg.append(svgNode("path", { d: VOICE_PATHS[state] }));
  return svg;
}
