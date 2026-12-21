// The frame a session's detail and Chats share: Home's scrim and Home's
// opening. A full page of glass cards under the resting bar, which stays on
// top as the ask line. The cards surface one after the other from the top left
// and leave in the same order backwards (the same timing as Home's, from
// bar-home-model.ts); the screen dims under them; the rim light follows the
// pointer on every card. Motion is CSS (pages.css) with its delays set here as
// custom properties; the only frames are the rim light's, drawn while a light
// moves. A page is built when it opens and let go when it has closed.

import type { Rect, ThemeHost } from "../contract/index";
import { h } from "./bar-dom";
import { HOME_TOP, homeTiming, surfaceOrder } from "./bar-home-model";
import { requestRect } from "./bar-model";
import { convoIcon, type ConvoIcon } from "./convo-icons";
import type { Disposer } from "./dispose";
import { createLoop, type Loop } from "./loop";
import { RIM_REACH, createRim, type Rim } from "./rim";
import { setTip } from "./tip";

export const PAGE_WIDTH = 980;
export const PAGE_HEIGHT = 668;
/** Chats, with a session at its right. */
export const CHATS_WIDTH = 1240;
/** From this width on, the session fits beside the list and the conversation. */
export const CHATS_THREE = 1040;
/** Below this width the left column of a detail makes room for the conversation. */
export const PAGE_NARROW = 820;

export interface PageDeps {
  readonly own: Disposer;
  readonly host: ThemeHost;
  readonly theme: HTMLElement;
  readonly snapshot: () => ReturnType<ThemeHost["snapshot"]>;
  readonly reduced: () => boolean;
  /** Tests: a clock for the rim light's loop. */
  readonly clock?: () => number;
}

export interface Page {
  readonly node: HTMLElement;
  readonly loop: Loop;
  /** The cards surface; `delay` waits for the page that is leaving. */
  open(delay: number): void;
  /** The cards leave in order; the milliseconds it takes. */
  close(handoff: boolean): number;
  closeMs(): number;
  layout(): void;
  /** The head and the grid, in the theme's coordinates: what the user can press. */
  content(): Rect[];
  readonly shown: boolean;
  readonly dev: { frames(): number; pending(): boolean; cards(): number };
}

/** A card of glass: a shadow, a fill, and a rim that the pointer lights. */
export function card(cls: string, ...children: (Node | string)[]): HTMLElement {
  const el = h("div", `pk-pc pk-pg-reveal ${cls}`.trim());
  el.append(h("span", "pk-pc-sh"), h("span", "pk-pc-fill"), ...children);
  return el;
}

export function createPage(deps: PageDeps, o: { readonly cls: string; readonly label: string; readonly head: HTMLElement; readonly grid: HTMLElement; readonly extra?: readonly HTMLElement[]; readonly width?: number }): Page {
  const { own, theme } = deps;
  const node = h("div", `pk-pg ${o.cls}`);
  node.setAttribute("role", "dialog");
  node.setAttribute("aria-label", o.label);
  node.inert = true;
  const dim = h("div", "pk-pg-dim");
  dim.setAttribute("aria-hidden", "true");
  const body = h("div", "pk-pg-body", o.head, o.grid);
  node.append(dim, body, ...(o.extra ?? []));

  const loop = createLoop({ own, reduced: deps.reduced, ...(deps.clock ? { clock: deps.clock } : {}) });
  let on = false;
  let closeTotal = 0;

  const cards = (): HTMLElement[] => [...node.querySelectorAll(".pk-pc")] as HTMLElement[];
  const rims = new Map<HTMLElement, Rim>();
  const rimOf = (el: HTMLElement): Rim => {
    let rim = rims.get(el);
    if (rim === undefined) {
      rim = createRim(loop, el, () => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      }, RIM_REACH);
      rims.set(el, rim);
    }
    return rim;
  };
  const aim = (x: number, y: number): void => {
    if (!on || loop.reduced()) return;
    for (const el of cards()) if (el.closest?.("[hidden]") == null) rimOf(el).aim({ x, y });
  };
  const release = (): void => {
    for (const rim of rims.values()) rim.release();
  };
  own.listen(node, "pointermove", (event) => {
    const e = event as PointerEvent;
    if (e.pointerType === "mouse") aim(e.clientX, e.clientY);
  });
  own.listen(node, "pointerleave", release);
  // Away from the cards the window lets clicks through, so the page sees no pointer: Peika sends it.
  if (typeof deps.host.streams.cursor === "function") {
    own.add(
      deps.host.streams.cursor((p) => {
        if (p === null) return release();
        const r = theme.getBoundingClientRect();
        aim(r.left + p.x, r.top + p.y);
      }),
    );
  }

  const layout = (): void => {
    const box = theme.getBoundingClientRect();
    // A page keeps its place when Peika's request window comes up: the window sits over it, and the page dims behind.
    const top = HOME_TOP;
    node.dataset["behind"] = requestRect(deps.snapshot().requestRoom, box.width) === null ? "off" : "on";
    const width = Math.max(0, Math.min(o.width ?? PAGE_WIDTH, box.width - 32));
    // The head is 36 px with a 25 px gap above the cards; 12 px are left under them.
    const height = Math.max(360, Math.min(PAGE_HEIGHT, box.height - top - 36 - 25 - 12));
    node.dataset["mode"] = box.width < PAGE_NARROW ? "narrow" : "wide";
    node.style.setProperty("--pk-pg-w", `${width}px`);
    node.style.setProperty("--pk-pg-top", `${top}px`);
    node.style.setProperty("--pk-pg-h", `${height}px`);
  };

  const reveals = (): HTMLElement[] => [...node.querySelectorAll(".pk-pg-reveal")].filter((el) => (el as HTMLElement).closest?.("[hidden]") == null) as HTMLElement[];
  const timeFor = (): ReturnType<typeof homeTiming> & { items: HTMLElement[] } => {
    const items = reveals();
    const boxes = items.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top };
    });
    return { ...homeTiming(surfaceOrder(boxes), deps.reduced()), items };
  };
  const setDelays = (t: ReturnType<typeof timeFor>, delay: number): void => {
    t.items.forEach((el, i) => {
      el.style.setProperty("--d", `${(t.enter[i] ?? 0) + delay}ms`);
      el.style.setProperty("--dc", `${t.leave[i] ?? 0}ms`);
    });
    node.style.setProperty("--greet-out", `${t.greetOut}ms`);
  };

  layout();
  return {
    node,
    loop,
    open(delay) {
      layout();
      node.inert = false;
      node.removeAttribute("data-leaving");
      node.dataset["hand"] = delay > 0 ? "true" : "false";
      node.dataset["next"] = "false";
      const t = timeFor();
      setDelays(t, deps.reduced() ? 0 : delay);
      // The cards are in the page, unseen, before they surface: one read flushes that picture.
      void node.getBoundingClientRect();
      on = true;
      node.dataset["on"] = "true";
    },
    close(handoff) {
      const t = timeFor();
      setDelays(t, 0);
      // Handed to another page, the scrim stays: it is that page's too.
      node.style.setProperty("--greet-out", handoff ? "0ms" : `${t.greetOut}ms`);
      closeTotal = t.closeMs;
      node.dataset["next"] = handoff ? "true" : "false";
      on = false;
      release();
      for (const rim of rims.values()) rim.reset();
      if (node.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      node.inert = true;
      node.dataset["on"] = "false";
      node.dataset["leaving"] = "true";
      return closeTotal;
    },
    closeMs: () => closeTotal,
    layout,
    content() {
      const origin = theme.getBoundingClientRect();
      return [o.head, o.grid].map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height };
      });
    },
    get shown() {
      return on;
    },
    dev: { frames: () => loop.frames(), pending: () => loop.running(), cards: () => cards().length },
  };
}

/** A button of the pages: a label with an icon, or any nodes. */
export function pbutton(cls: string, run: () => void, own: Disposer, ...kids: (Node | string)[]): HTMLButtonElement {
  const b = h("button", `pk-pb ${cls}`.trim(), ...kids);
  b.type = "button";
  own.listen(b, "click", (event) => {
    event.stopPropagation();
    if (!b.disabled) run();
  });
  return b;
}

/** A square icon button with a tip that is also its name. */
export function pibutton(own: Disposer, name: ConvoIcon, tip: string, cls: string, run: () => void): HTMLButtonElement {
  const b = h("button", `pk-pib ${cls}`.trim(), convoIcon(name));
  b.type = "button";
  setTip(b, tip);
  own.listen(b, "click", (event) => {
    event.stopPropagation();
    if (!b.disabled) run();
  });
  return b;
}
