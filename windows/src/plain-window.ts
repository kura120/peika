// The island's window as the Plain theme drives it (boot-plain.ts): the
// theme's press areas become where the window takes the mouse, the window has
// the keyboard while the bar or Home is open, and show, hide and Koro's
// window go to the app. Nothing here answers a request.

import type { IslandSize, Rect } from "./contract/index";
import { Bridge, onEvent } from "./core/bridge";
import type { WindowDrive } from "./host/index";

/** A box in the window's logical px, as Rust takes it. */
type Box = readonly [number, number, number, number];

/** The press areas of the size on show, moved by where the theme sits in the window. */
export function windowAreas(areas: readonly Rect[], origin: { left: number; top: number }): Box[] {
  return areas
    .filter((r) => [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0)
    .map((r) => [r.x + origin.left, r.y + origin.top, r.width, r.height] as const);
}

export interface PlainWindow extends WindowDrive {
  dispose(): void;
}

/**
 * The window side of the theme. The bar sends the areas of each size when
 * they change, so the areas of every size are kept and the ones of the size on
 * show are sent, again when the size changes (the theme's `data-size`).
 */
export function plainWindow(
  root: HTMLElement,
  paused: { on: boolean },
  away: (on: boolean) => void = () => undefined,
  /** Opens the bar's own Settings on a section; false when the bar is not there yet. */
  settings: (section: "general" | "voice") => boolean = () => false,
): PlainWindow {
  const bySize = new Map<IslandSize, readonly Rect[]>();
  let sent = "";
  let open = false;
  /** Something of the theme's that takes typing has the caret, such as the bar's box at rest. */
  let typing = false;
  const theme = (): HTMLElement | null => root.querySelector<HTMLElement>(".pk-bar-theme");
  const size = (): IslandSize => {
    const now = theme()?.dataset["size"];
    return now === "bar" || now === "home" ? now : "rest";
  };
  const push = (): void => {
    const at = size();
    const origin = theme()?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const boxes = windowAreas(bySize.get(at) ?? [], origin);
    const key = JSON.stringify(boxes);
    if (key !== sent) {
      sent = key;
      void Bridge.setIslandAreas(boxes);
    }
    // The bar and Home take typing, and so does the box at rest while it has the caret: the window is then the active one,
    // so a click elsewhere takes the caret away (the window's blur). Otherwise the window gives the keyboard back.
    const nowOpen = at !== "rest" || typing;
    if (nowOpen !== open) {
      open = nowOpen;
      void Bridge.focusWindow(nowOpen);
    }
  };
  // Only a change of size or of the caret wakes it: nothing runs while the theme rests.
  const sizes = new MutationObserver(push);
  sizes.observe(root, { subtree: true, attributes: true, attributeFilter: ["data-size"] });
  const caret = (): void => {
    const now = document.activeElement;
    const was = typing;
    typing = (now instanceof HTMLInputElement || now instanceof HTMLTextAreaElement) && root.contains(now);
    if (typing !== was) push();
  };
  // After the event, when the caret has landed (a focusout comes before the next focusin).
  const later = (): void => void Promise.resolve().then(caret);
  root.addEventListener("focusin", later);
  root.addEventListener("focusout", later);
  // A press outside the island (the app's cursor watch): the caret goes, as it would in any window that lost the keyboard.
  let gone = false;
  const unlisten: Array<() => void> = [];
  const hear = (name: string, then: () => void): void => {
    void onEvent<null>(name, then).then((off) => {
      if (gone) off();
      else unlisten.push(off);
    });
  };
  hear("press-outside", () => {
    const now = document.activeElement;
    if (typing && now instanceof HTMLElement && root.contains(now)) now.blur();
    // Blurred in a window that lost the keyboard already, the box sends no event: look again.
    caret();
  });
  // The mouse left where the window takes it, and the window let it through at once: the page was never told. What it
  // still thinks the pointer is over hears it leave, as it would have.
  hear("pointer-away", () => {
    for (const el of [...root.querySelectorAll<HTMLElement>(":hover")].reverse()) {
      el.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    }
  });
  const shown = async (on: boolean): Promise<boolean> => {
    if (on && paused.on) {
      paused.on = false;
      await Bridge.setPaused(false);
    }
    away(!on);
    await Bridge.setCollapsed(!on);
    return true;
  };
  return {
    show: () => shown(true),
    hide: () => shown(false),
    openSettings: async (page) => {
      await shown(true);
      return settings(page);
    },
    pressAreas(at, areas) {
      bySize.set(at, areas);
      if (at === size()) push();
    },
    dotPlaces() {
      // The dot is drawn by the theme itself; Rust needs only the press areas.
    },
    dispose() {
      sizes.disconnect();
      root.removeEventListener("focusin", later);
      root.removeEventListener("focusout", later);
      gone = true;
      for (const off of unlisten) off();
    },
  };
}
