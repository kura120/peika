// Small DOM helpers: elements and SVG built from data, never from HTML text.

type Attrs = Record<string, string | number | boolean | undefined | ((e: Event) => void)>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.replace(/^on/, ""), v as EventListener);
    else if (k === "style") el.setAttribute("style", String(v));
    else if (k === "class") el.className = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids) if (kid) el.append(kid);
  return el;
}

/** A text node placed at Figma's x, y (the text box's top left). */
export function t(cls: string, text: string, x: number, y: number, extra = ""): HTMLDivElement {
  return h("div", { class: `t ${cls}`, style: `left:${x}px;top:${y}px;${extra}` }, text);
}

const NS = "http://www.w3.org/2000/svg";
export type SvgNode = readonly [string, Record<string, string | number>, ...SvgNode[]];

export function svg(w: number, hgt: number, nodes: readonly SvgNode[], cls = ""): SVGSVGElement {
  const root = document.createElementNS(NS, "svg");
  root.setAttribute("width", String(w));
  root.setAttribute("height", String(hgt));
  root.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
  root.setAttribute("fill", "none");
  if (cls) root.setAttribute("class", cls);
  const make = (n: SvgNode): Element => {
    const [tag, attrs, ...kids] = n;
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    for (const k of kids) el.append(make(k));
    return el;
  };
  for (const n of nodes) root.append(make(n));
  return root;
}

/** The layers of a glass surface under its content: shadow, glow, fill (see proto.css). */
export function glass<T extends HTMLElement>(el: T, parts: ReadonlyArray<"sh" | "gl" | "fill"> = ["sh", "gl", "fill"]): T {
  el.prepend(...parts.map((p) => h("i", { class: `g-${p}` })));
  return el;
}

/**
 * The light on a glass rim (round 3): sets --mx, --my (the point of the rim
 * nearest the pointer) and --la (how bright it is there) on `c`. The strength
 * comes only from the distance to that edge, inside or out: full at the edge,
 * nothing from `reach` px away, so crossing the edge is seamless.
 */
export function rimLight(c: HTMLElement, e: { clientX: number; clientY: number }, reach: number): void {
  const r = c.getBoundingClientRect();
  const k = r.width / (c.offsetWidth || 1);
  const w = r.width / k;
  const hh = r.height / k;
  let x = (e.clientX - r.left) / k;
  let y = (e.clientY - r.top) / k;
  let d: number;
  if (x >= 0 && x <= w && y >= 0 && y <= hh) {
    d = Math.min(x, w - x, y, hh - y);
    if (d === x) x = 0;
    else if (d === w - x) x = w;
    else if (d === y) y = 0;
    else y = hh;
  } else {
    const cx = Math.max(0, Math.min(w, x));
    const cy = Math.max(0, Math.min(hh, y));
    d = Math.hypot(x - cx, y - cy);
    x = cx;
    y = cy;
  }
  const t = Math.max(0, 1 - d / reach);
  const a = t * t * (3 - 2 * t);
  c.style.setProperty("--mx", `${x.toFixed(1)}px`);
  c.style.setProperty("--my", `${y.toFixed(1)}px`);
  c.style.setProperty("--la", a.toFixed(3));
}

/**
 * A Figma linear gradient as CSS. Figma's transform maps the node, normalised
 * to 0..1 on each axis, into gradient space; the gradient runs along its
 * first row. In pixels that is the direction (a / w, b / h), which CSS can
 * draw exactly with an angle and stop positions on its own gradient line.
 */
export function figmaLinear(m: readonly [number, number, number], w: number, hgt: number, stops: ReadonlyArray<readonly [string, number]>): string {
  const [a, b, c] = m;
  const gx = a / w;
  const gy = b / hgt;
  const n = Math.hypot(gx, gy);
  const ux = gx / n;
  const uy = gy / n;
  const deg = (Math.atan2(ux, -uy) * 180) / Math.PI;
  const L = Math.abs(w * ux) + Math.abs(hgt * uy);
  const centre = (w / 2) * ux + (hgt / 2) * uy;
  const at = (g: number): number => (((g - c) / n - centre) / L + 0.5) * 100;
  return `linear-gradient(${deg.toFixed(3)}deg, ${stops.map(([col, p]) => `${col} ${at(p).toFixed(3)}%`).join(", ")})`;
}
