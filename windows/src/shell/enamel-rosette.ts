// One rosette per model: two closed curves in opposite phase that cross like a
// woven ring, round a small disc. The colour comes from a class, never from a
// style attribute.

import { svgNode } from "./enamel-icons";

export const LOBES: Record<string, number> = { claude: 8, gemini: 4, local: 6, codex: 5 };
export const OTHER_LOBES = 7;

const POINTS = 121;

export const lobesFor = (id: string): number => LOBES[id] ?? OTHER_LOBES;

/** 121 points of r(a) = 6.6 + 3.1 cos(n a + phase) around (11, 11); the last is the first. */
export function rosettePoints(n: number, phase: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < POINTS; i++) {
    const a = (i / (POINTS - 1)) * Math.PI * 2;
    const r = 6.6 + 3.1 * Math.cos(n * a + phase);
    out.push({ x: 11 + r * Math.cos(a), y: 11 + r * Math.sin(a) });
  }
  return out;
}

export function rosettePath(n: number, phase: number): string {
  return rosettePoints(n, phase)
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
    .join("") + "Z";
}

export function rosette(modelId: string): SVGSVGElement {
  const known = Object.hasOwn(LOBES, modelId) ? ` pk-rosette-${modelId}` : "";
  const svg = svgNode("svg", {
    viewBox: "0 0 22 22",
    class: `pk-rosette${known}`,
    "aria-hidden": "true",
    focusable: "false",
  });
  const n = lobesFor(modelId);
  const line = { fill: "none", stroke: "currentColor", "stroke-width": 1.1 };
  svg.append(
    svgNode("path", { d: rosettePath(n, 0), ...line }),
    svgNode("path", { d: rosettePath(n, Math.PI), ...line }),
    svgNode("circle", { cx: 11, cy: 11, r: 1.4, fill: "currentColor" }),
  );
  return svg as SVGSVGElement;
}
