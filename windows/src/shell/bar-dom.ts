// What the bar and its panels share: small element helpers, a label set as
// text (a `bdi` when it came from outside), one ask per press, and a panel
// body that is rebuilt from the snapshot without losing the focus.

import type { Ask, AskResult, FindResult, Label, LightId, Snapshot } from "../contract/index";
import type { EverythingRow } from "./bar-model";
import type { Disposer } from "./dispose";
import { action } from "./enamel-parts";
import type { Locale } from "./locale";
import type { Words } from "./words";

export type BarWords = Words["bar"];
export type PanelPart = "running" | "who" | "lights" | "bar" | "ask" | "music" | "timers" | "usage" | "today" | "happened" | "shelf" | "quick";

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (children.length > 0) node.append(...children);
  return node;
}

/** A label as text. From outside it is a `bdi`, so its direction cannot leak into the words around it. */
export function labelNode(label: Label, className = ""): HTMLElement {
  const node = h(label.source === "outside" ? "bdi" : "span", className);
  node.textContent = label.text;
  return node;
}

/** A template with `{name}` places filled by nodes or text; what is not a place stays as it is. */
export function fillNodes(template: string, parts: Readonly<Record<string, Node | string>>): (Node | string)[] {
  const out: (Node | string)[] = [];
  let last = 0;
  for (const match of template.matchAll(/\{(\w+)\}/g)) {
    const name = match[1] ?? "";
    if (!Object.hasOwn(parts, name)) continue;
    if (match.index > last) out.push(template.slice(last, match.index));
    out.push(parts[name] ?? "");
    last = match.index + match[0].length;
  }
  if (last < template.length) out.push(template.slice(last));
  return out;
}

export interface ButtonOptions {
  disabled?: boolean;
  /** The reason, for a button that cannot be pressed. */
  title?: string;
  onClick?: () => void;
}

/** A quiet action whose content is nodes, so a label from outside can sit in a `bdi`. */
export function actionWith(children: (Node | string)[], opts: ButtonOptions = {}): HTMLButtonElement {
  const node = action("", { ...(opts.disabled ? { disabled: true } : {}), ...(opts.onClick ? { onClick: opts.onClick } : {}) });
  node.replaceChildren(...children);
  if (opts.title) node.title = opts.title;
  return node;
}

export interface DroppedRow {
  readonly part: "who" | "running" | "lights" | "music" | "timers" | "usage" | "today" | "happened" | "shelf";
  readonly text: string;
  readonly need: boolean;
  readonly lights: readonly LightId[];
}

/** What lives as long as the bar, so a panel opened again still knows what is already asked. */
export interface Memory {
  /** Keys of asks sent and not yet answered by the host. */
  readonly pending: Set<string>;
  /** Keys of asks the host refused. */
  readonly failed: Set<string>;
  /** Keys of proposals that wait for the user's click in Peika's window, with the ids chosen. */
  readonly proposed: Map<string, readonly string[]>;
}

export const newMemory = (): Memory => ({ pending: new Set(), failed: new Set(), proposed: new Map() });

export interface PanelContext {
  snapshot(): Snapshot;
  ask(ask: Ask): Promise<AskResult>;
  /** Read only and local; the host refuses more than ten a second. */
  find(query: string): Promise<FindResult>;
  /** The clock, in ms since 1970. */
  now(): number;
  /** Holds the bar's one ticker until the release is called; the panel also releases it when it closes. */
  retain(update: (now: number) => void): () => void;
  /** Released when the panel closes. */
  readonly own: Disposer;
  readonly words: BarWords;
  readonly locale: Locale;
  readonly memory: Memory;
  /** The light whose item opened the lights panel. */
  readonly arg: LightId | null;
  /** The parts the bar had to drop, for "Your bar". */
  dropped(): readonly DroppedRow[];
  /** The parts that are not drawn in the bar now and were not dropped for room, for "Everything". Read only. */
  everything(): readonly EverythingRow[];
  openPart(part: PanelPart): void;
  close(): void;
}

export interface PanelView {
  readonly node: HTMLElement;
  refresh(): void;
  /** Whether it has something to show; once it had, losing it all closes the panel. */
  hasData(): boolean;
  /** A form inside is open: Esc closes it before the panel. */
  formOpen(): boolean;
  closeForm(): void;
  /** The one place focus moves into a panel when it opens: the ask field. */
  focus?(): void;
  /** Called once with the panel's frame, for a panel that is a drop target as a whole. */
  attach?(frame: HTMLElement): void;
}

export interface PanelDef {
  title(words: BarWords): string;
  /** No title bar: the content starts at the top (the ask panel, whose field is the point). */
  readonly bare?: boolean;
  build(ctx: PanelContext): PanelView;
}

/**
 * Sends one ask for a press. The key stays pending until the host answers, so
 * a second press is no second ask, even if the panel was closed and opened
 * again. `onOk` and the memory are updated even when the panel has gone.
 */
export function send(
  ctx: Pick<PanelContext, "memory" | "ask" | "own">,
  key: string,
  request: Ask,
  render: () => void,
  onOk?: (result: Extract<AskResult, { ok: true }>) => void,
): void {
  const memory = ctx.memory;
  if (memory.pending.has(key)) return;
  memory.pending.add(key);
  memory.failed.delete(key);
  render();
  const settle = (result: AskResult | null): void => {
    memory.pending.delete(key);
    if (result?.ok === true) onOk?.(result);
    else memory.failed.add(key);
    if (!ctx.own.disposed) render();
  };
  ctx.ask(request).then(settle, () => settle(null));
}

const isDisabled = (node: HTMLElement): boolean => "disabled" in node && node.disabled === true;

/**
 * Rebuilds `container` from `build` and gives the focus back to the control
 * that had it (by key), or to `fallback` when that control is gone or disabled.
 */
export function keyedRender(
  container: HTMLElement,
  build: (reg: <T extends HTMLElement>(key: string, node: T) => T) => (Node | string)[],
  fallback: () => void,
): () => void {
  let keyed = new Map<string, HTMLElement>();
  return () => {
    const active = document.activeElement;
    let activeKey: string | undefined;
    if (active) for (const [key, node] of keyed) if (node === active) activeKey = key;
    const next = new Map<string, HTMLElement>();
    const nodes = build((key, node) => {
      next.set(key, node);
      return node;
    });
    container.replaceChildren(...nodes);
    keyed = next;
    if (activeKey === undefined) return;
    const target = next.get(activeKey);
    if (target && !isDisabled(target)) target.focus();
    else fallback();
  };
}
