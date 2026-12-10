// The glass building blocks. Each takes final strings (a label the caller
// already has in the right language) and builds nodes with text content only.
// A block's own listeners live and die with its node.

import { glassIcon, svgNode } from "./glass-icons";

/** The agents that have a colour of their own; any other id gets the plain one. */
export const AGENT_MARKS: readonly string[] = ["claude", "gemini", "local", "codex"];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

export function plate(...children: (Node | string)[]): HTMLDivElement {
  const node = el("div", "pk-plate");
  node.append(...children);
  return node;
}

export interface ActionOptions {
  kind?: "quiet" | "primary";
  disabled?: boolean;
  onClick?: () => void;
}

export function action(label: string, opts: ActionOptions = {}): HTMLButtonElement {
  const primary = opts.kind === "primary";
  const node = el("button", primary ? "pk-action pk-action-primary" : "pk-action");
  node.type = "button";
  node.textContent = label;
  if (opts.disabled) node.disabled = true;
  const click = opts.onClick;
  if (click) node.addEventListener("click", () => click());
  return node;
}

export interface ToggleOptions {
  onChange?: (on: boolean) => void;
  disabled?: boolean;
}

export function toggle(label: string, on: boolean, opts: ToggleOptions = {}): HTMLButtonElement {
  const node = el("button", "pk-toggle");
  node.type = "button";
  node.setAttribute("role", "switch");
  node.setAttribute("aria-label", label);
  node.setAttribute("aria-checked", String(on));
  if (opts.disabled) node.disabled = true;
  node.addEventListener("click", () => {
    const next = node.getAttribute("aria-checked") !== "true";
    node.setAttribute("aria-checked", String(next));
    opts.onChange?.(next);
  });
  return node;
}

export interface FoldOptions {
  title: string;
  sub?: string;
  lead?: Node;
  open: boolean;
  body: () => Node;
  onToggle?: (open: boolean) => void;
}

let foldCount = 0;

/** A row that folds. Closed, its body is not in the document. */
export function fold(opts: FoldOptions): HTMLDivElement {
  const root = el("div", "pk-fold");
  const id = `pk-fold-body-${++foldCount}`;
  const head = el("button", "pk-fold-head");
  head.type = "button";
  head.setAttribute("aria-controls", id);
  const chevron = glassIcon("chevron", "pk-chevron");
  const copy = el("span", "pk-fold-text");
  const title = el("span", "pk-fold-title");
  title.textContent = opts.title;
  copy.append(title);
  if (opts.sub) {
    const sub = el("span", "pk-fold-sub");
    sub.textContent = opts.sub;
    copy.append(sub);
  }
  const lead = el("span", "pk-fold-lead");
  if (opts.lead) lead.append(opts.lead);
  head.append(lead, copy, chevron);
  root.append(head);

  let open = false;
  let bodyNode: HTMLElement | undefined;
  const set = (next: boolean): void => {
    open = next;
    head.setAttribute("aria-expanded", String(open));
    chevron.setAttribute("class", open ? "pk-chevron pk-chevron-open" : "pk-chevron");
    if (open && !bodyNode) {
      bodyNode = el("div", "pk-fold-body");
      bodyNode.id = id;
      bodyNode.append(opts.body());
      root.append(bodyNode);
    } else if (!open && bodyNode) {
      bodyNode.remove();
      bodyNode = undefined;
    }
  };
  set(opts.open);
  head.addEventListener("click", () => {
    set(!open);
    opts.onToggle?.(open);
  });
  return root;
}

export type LightKind = "see" | "hear" | "act";

/** On differs from off by shape too: a heavier stroke and a dot under the icon. */
export function light(kind: LightKind, on: boolean, label: string): HTMLSpanElement {
  const node = el("span", on ? "pk-light pk-light-on" : "pk-light");
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", label);
  node.append(glassIcon(kind, "pk-light-icon", on ? 1.9 : 1.5));
  if (on) node.append(el("span", "pk-light-dot"));
  return node;
}

export function key(label: string): HTMLElement {
  const node = el("kbd", "pk-key");
  node.textContent = label;
  return node;
}

export type DisplaySize = "normal" | "big" | "group";

const DISPLAY_CLASS: Record<DisplaySize, string> = {
  normal: "pk-display",
  big: "pk-display-big",
  group: "pk-display-group",
};

export function display(tag: "h1" | "h2" | "h3" | "p" | "div" | "span", content: string, size: DisplaySize = "normal"): HTMLElement {
  const node = el(tag, DISPLAY_CLASS[size]);
  node.textContent = content;
  return node;
}

export type LampKind = "lit" | "need" | "quiet";

/** The dot, 30 x 30. Lit is a disc with two fine rings; the others are rings, so they differ without colour. */
export function lamp(kind: LampKind): SVGSVGElement {
  const svg = svgNode("svg", {
    viewBox: "0 0 30 30",
    class: `pk-lamp pk-lamp-${kind}`,
    "aria-hidden": "true",
    focusable: "false",
  });
  const ring = (r: number, width: number, opacity?: number): SVGElement =>
    svgNode("circle", {
      cx: 15, cy: 15, r, fill: "none", stroke: "currentColor", "stroke-width": width,
      ...(opacity === undefined ? {} : { opacity }),
    });
  if (kind === "lit") {
    svg.append(
      svgNode("circle", { cx: 15, cy: 15, r: 4.5, fill: "currentColor" }),
      ring(8, 1, 0.55),
      ring(12.5, 1, 0.28),
    );
  } else {
    svg.append(ring(5, kind === "need" ? 3 : 2));
  }
  return svg as SVGSVGElement;
}

/** A flat disc in the agent's own colour (the colour comes from a class, never from a style attribute). */
export function agentMark(modelId: string): SVGSVGElement {
  const known = AGENT_MARKS.includes(modelId) ? ` pk-mark-${modelId}` : "";
  const svg = svgNode("svg", {
    viewBox: "0 0 22 22",
    class: `pk-mark${known}`,
    "aria-hidden": "true",
    focusable: "false",
  });
  svg.append(svgNode("circle", { cx: 11, cy: 11, r: 5.5, fill: "currentColor" }));
  return svg as SVGSVGElement;
}
