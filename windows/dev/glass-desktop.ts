// The glass page over the real desktop (proto-shell/, `npm run glass:desktop`),
// as dev/proto/desktop.ts is for the prototype. Does nothing in a browser tab.
// In the shell's window it:
//   * drops the page's wallpaper, so the owner's own desktop shows through;
//   * tells the shell where the page takes the mouse (the rest of the window
//     is click-through): the press areas the shell itself sends its host
//     (`set-press-areas`), what of the bar at rest is on show, and the dev
//     panel. Each time that may have changed (a DOM change, the end of a
//     transition, a resize, a new set of press areas); never per frame;
//   * hears the cursor from the shell while it is near the bar (the window is
//     click-through there, so the page gets no pointer events) and hands it to
//     the page, which passes it to the theme's `cursor` stream: the rim light
//     and "the pointer near the bar keeps it open" follow it.

import { listen } from "@tauri-apps/api/event";
import type { Rect } from "../src/contract/index";

interface TauriInternals {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
}
const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;

/** What of the theme takes the mouse when it is on show, measured (the press areas may lag a transition). */
const SHOWN = '.pk-bar-theme[data-size="rest"] .pk-rest-bar, .pk-bar-theme [data-on="true"]';

type Box = [number, number, number, number];

export interface Desktop {
  /** Something that takes the mouse may have changed: report the shape again (coalesced). */
  changed(): void;
  /** The shell's own press areas, in the theme's pixels, as it just sent them to its host. */
  areas(areas: readonly Rect[]): void;
}

/** In the shell's window: the desktop side, else null. `cursor` gets the pointer in the window's pixels, or null as it goes. */
export function desktop(parts: { theme(): HTMLElement | null; panel: HTMLElement; cursor(p: { x: number; y: number } | null): void }): Desktop | null {
  if (!tauri) return null;
  const shell = tauri;
  document.documentElement.classList.add("desk");

  const visible = (el: Element): boolean => {
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.pointerEvents !== "none" && Number(cs.opacity) > 0.01;
  };
  const box = (r: { left: number; top: number; width: number; height: number }): Box => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];

  let told: readonly Rect[] = [];
  let last = "";
  let queued = false;
  const report = (): void => {
    queued = false;
    const theme = parts.theme();
    const origin = theme?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const rects: Box[] = told.map((r) => box({ left: origin.left + r.x, top: origin.top + r.y, width: r.width, height: r.height }));
    for (const el of document.querySelectorAll(SHOWN)) if (visible(el)) rects.push(box(el.getBoundingClientRect()));
    if (visible(parts.panel)) rects.push(box(parts.panel.getBoundingClientRect()));
    const bar = document.querySelector('.pk-bar-theme[data-size="rest"] .pk-rest-bar') ?? document.querySelector(".pk-bar-theme .pk-bar");
    const drop = bar && visible(bar) ? box(bar.getBoundingClientRect()) : null;
    // The same box told and measured is sent once.
    const unique = [...new Map(rects.filter((r) => r[2] > 0 && r[3] > 0).map((r) => [r.join(","), r])).values()];
    const shape = { rects: unique, full: false, drop, scale: 1 };
    const json = JSON.stringify(shape);
    if (json === last) return;
    last = json;
    void shell.invoke("set_shape", { shape }).catch(() => {});
  };
  const soon = (): void => {
    if (queued) return;
    queued = true;
    setTimeout(report, 0);
  };

  new MutationObserver(soon).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden", "data-on", "data-form", "data-size"] });
  for (const type of ["transitionrun", "transitionend", "transitioncancel", "animationend", "resize"]) window.addEventListener(type, soon, true);
  soon();

  // The cursor near the bar, while the window is click-through (window px = CSS px).
  void listen<{ x: number; y: number }>("cursor", ({ payload }) => parts.cursor(payload)).catch((err: unknown) => console.warn("glass: no cursor from the shell", err));

  // Quit from the window: Ctrl+Alt+Q (also: the tray icon, Ctrl+C in the terminal).
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === "KeyQ") {
        e.preventDefault();
        void shell.invoke("quit").catch(() => {});
      }
    },
    true,
  );

  return {
    changed: soon,
    areas(areas) {
      told = areas;
      soon();
    },
  };
}
