// The small vector pictures of one ask, path for path as the prototype draws
// them (dev/proto/icons.ts): the voice's wave, the pause's count ring, the
// three step marks and Done's timer ring. Colours come from classes in
// bar-voice.css, never from here; what moves is set through attributes and
// custom properties by bar-voice.ts, bar-thinking.ts and bar-done.ts.

import { stillStrand, WAVE } from "./bar-voice-model";

const NS = "http://www.w3.org/2000/svg";

type Attrs = Readonly<Record<string, string | number>>;

function node<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs, ...children: SVGElement[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  el.append(...children);
  return el;
}

const picture = (width: number, height: number, className: string, ...children: SVGElement[]): SVGSVGElement =>
  node("svg", { width, height, viewBox: `0 0 ${width} ${height}`, fill: "none", class: className, "aria-hidden": "true", focusable: "false" }, ...children);

/** The voice wave (8:313): a teal strand and a violet one, drawn still until the voice moves them. */
export function wavePicture(): { readonly svg: SVGSVGElement; readonly teal: SVGPathElement; readonly violet: SVGPathElement } {
  const teal = node("path", { d: stillStrand(0, 1), "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", class: "pk-ask-strand pk-ask-teal" });
  const violet = node("path", { d: stillStrand(1, 1), "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", class: "pk-ask-strand pk-ask-violet" });
  return { svg: picture(WAVE.width, WAVE.height, "pk-ask-wave", teal, violet), teal, violet };
}

/** The pause's ring (beyond the file): a faint teal track and an arc that runs down. */
export function countRing(size = 14): { readonly svg: SVGSVGElement; readonly arc: SVGCircleElement } {
  const c = size / 2;
  const r = c - 1.5;
  const arc = node("circle", { cx: c, cy: c, r, "stroke-width": 1.5, "stroke-linecap": "round", transform: `rotate(-90 ${c} ${c})`, pathLength: 100, "stroke-dasharray": "100 100", class: "pk-ask-count-arc" });
  return { svg: picture(size, size, "pk-ask-count", node("circle", { cx: c, cy: c, r, "stroke-width": 1.5, class: "pk-ask-count-track" }), arc), arc };
}

/** A step that is done (9:307): a teal disc and a check. */
export const stepDone = (): SVGSVGElement =>
  picture(
    16,
    16,
    "pk-step-mark pk-step-done",
    node("path", { d: "M8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1C4.13401 1 1 4.13401 1 8C1 11.866 4.13401 15 8 15Z", class: "pk-step-disc" }),
    node("path", { d: "M5 8.2L7 10.2L11 5.8", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round", class: "pk-step-check" }),
  );

/** A step at work (9:317): a faint ring and a violet quarter that turns (its turn is a custom property). */
export const stepWork = (): SVGSVGElement =>
  picture(
    16,
    16,
    "pk-step-mark pk-step-work",
    node("path", { d: "M14 8C14 11.3137 11.3137 14 8 14C4.68629 14 2 11.3137 2 8C2 4.68629 4.68629 2 8 2C11.3137 2 14 4.68629 14 8Z", "stroke-width": 2, class: "pk-step-ring" }),
    node("path", { d: "M8 2C9.5913 2 11.1174 2.63214 12.2426 3.75736C13.3679 4.88258 14 6.4087 14 8", "stroke-width": 2, "stroke-linecap": "round", class: "pk-step-arc" }),
  );

/** A step still to come (9:322): a dashed ring. */
export const stepWait = (): SVGSVGElement =>
  picture(
    16,
    16,
    "pk-step-mark pk-step-wait",
    node("path", {
      d: "M13.927 7.06108C13.975 7.367 14 7.68058 14 8C14 8.31942 13.975 8.633 13.927 8.93892M12.8545 4.47309C12.4841 3.96424 12.0358 3.51585 11.5269 3.14552M8.93892 2.07304C8.633 2.02496 8.31942 2 8 2C7.68058 2 7.367 2.02496 7.06108 2.07304M4.47309 3.14552C3.96424 3.51585 3.51585 3.96424 3.14552 4.47309M2.07304 7.06108C2.02496 7.367 2 7.68058 2 8C2 8.31942 2.02496 8.633 2.07304 8.93892M3.14552 11.5269C3.51585 12.0358 3.96424 12.4841 4.47309 12.8545M7.06108 13.927C7.367 13.975 7.68058 14 8 14C8.31942 14 8.633 13.975 8.93892 13.927M11.5269 12.8545C12.0358 12.4841 12.4841 12.0358 12.8545 11.5269",
      "stroke-width": 1.5,
      class: "pk-step-dash",
    }),
  );

/** A step that failed (beyond the file): a red ring and a cross. */
export const stepFailed = (): SVGSVGElement =>
  picture(
    16,
    16,
    "pk-step-mark pk-step-failed",
    node("circle", { cx: 8, cy: 8, r: 6, "stroke-width": 1.5, class: "pk-step-fail-ring" }),
    node("path", { d: "M6 6L10 10M10 6L6 10", "stroke-width": 1.5, "stroke-linecap": "round", class: "pk-step-fail-cross" }),
  );

/**
 * Done's timer ring (9:436): a faint track and a violet arc (the file's gradient
 * starts below the ring, so all of the arc is its first colour); its length is
 * set with `stroke-dasharray`.
 */
export function timerRing(): { readonly svg: SVGSVGElement; readonly arc: SVGCircleElement } {
  const arc = node("circle", { cx: 22, cy: 22, r: 19, "stroke-width": 4, "stroke-linecap": "round", transform: "rotate(-90 22 22)", pathLength: 100, "stroke-dasharray": "48 100", class: "pk-ring-arc" });
  const track = node("path", { d: "M41 22C41 32.4934 32.4934 41 22 41C11.5066 41 3 32.4934 3 22C3 11.5066 11.5066 3 22 3C32.4934 3 41 11.5066 41 22Z", "stroke-width": 4, class: "pk-ring-track" });
  return { svg: picture(44, 44, "pk-ask-ring", track, arc), arc };
}
