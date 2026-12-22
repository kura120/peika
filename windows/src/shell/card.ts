// A card of glass, and the lights of a window's cards. `glassCard` makes the
// card: its shadow, its fill and its rim (card.css, rim.css), what it holds
// over them. A window's `createLights` lights the rim of every card in it near
// the pointer: it finds them itself, so a card made anywhere in the window has
// the light without asking. Frames only while a light eases (rim.ts); none at
// rest, and none under reduced motion.

import { h } from "./dom";
import type { Loop } from "./loop";
import { RIM_REACH, createRim, type Rim } from "./rim";

/** A card of glass with the soft light of Home and the pages; `cls` says which card it is. */
export function glassCard<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = h(tag, `pk-card pk-rim ${cls}`.trim(), ...glassLayers(), ...children);
  el.dataset["rim"] = "soft";
  return el;
}

/** The shadow and the fill under a card's own children; a screen reader skips them. */
export function glassLayers(): HTMLElement[] {
  const layers = [h("span", "pk-card-sh"), h("span", "pk-card-fill")];
  for (const layer of layers) layer.setAttribute("aria-hidden", "true");
  return layers;
}

export interface Lights {
  /** The pointer at (x, y), page px: the cards near it light up. */
  aim(x: number, y: number): void;
  /** The pointer went away: every light fades where it is. */
  release(): void;
  /** Every light out at once (the window closes). */
  reset(): void;
}

/** The lights of the cards `cards()` gives (those shown now); each card's light is made the first time it is aimed at. */
export function createLights(loop: Loop, cards: () => Iterable<HTMLElement>): Lights {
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
  return {
    aim(x, y) {
      if (loop.reduced()) return;
      // A card that was taken away takes its light with it.
      for (const [el, rim] of rims) {
        if (el.isConnected !== false) continue;
        rim.reset();
        rims.delete(el);
      }
      for (const el of cards()) rimOf(el).aim({ x, y });
    },
    release() {
      for (const rim of rims.values()) rim.release();
    },
    reset() {
      for (const rim of rims.values()) rim.reset();
    },
  };
}

/** The cards with a rim under `root` that are shown (no hidden card or ancestor), less those whose light is off. */
export function shownCards(root: ParentNode): HTMLElement[] {
  return ([...root.querySelectorAll(".pk-rim:not([data-light=\"off\"])")] as HTMLElement[]).filter((el) => !el.hidden && el.closest?.("[hidden]") == null);
}
