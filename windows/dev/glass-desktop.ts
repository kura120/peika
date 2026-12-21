// The glass page over the real desktop (proto-shell/, `npm run glass:desktop`),
// as dev/proto/desktop.ts is for the prototype. Does nothing in a browser tab.
// In the shell's window it:
//   * drops the page's wallpaper, so the owner's own desktop shows through;
//   * sizes the page to the screen as the prototype does: the theme is drawn
//     for a 1440 × 900 screen, and on a larger one it grows half as much as a
//     full fit would, times Settings → Size. The shell zooms its webview by
//     that much (`set_zoom`), so the theme keeps working in its own CSS px and
//     stays sharp;
//   * tells the shell where the page takes the mouse (the rest of the window
//     is click-through): the press areas the shell itself sends its host
//     (`set-press-areas`), what of the bar at rest is on show, Peika's request
//     window and the dev panel; and, while Home, Settings or a page is up,
//     that the whole window takes it (`full`), so the shell takes the mouse at
//     once, before the opening's first frame. A DOM change reports at once;
//     a transition, a resize or a new set of press areas a moment later;
//     never per frame;
//   * hears the cursor from the shell while it is near the bar (the window is
//     click-through there, so the page gets no pointer events) and hands it to
//     the page, which passes it to the theme's `cursor` stream: the rim light
//     and "the pointer near the bar keeps it open" follow it.
// The shell speaks in the window's own px; the page, zoomed, in CSS px: the
// shape is sent times the zoom and the cursor comes back divided by it.

import { listen } from "@tauri-apps/api/event";
import type { Rect } from "../src/contract/index";

interface TauriInternals {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
}
const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;

/** What of the theme takes the mouse when it is on show, measured (the press areas may lag a transition). */
const SHOWN = '.pk-bar-theme[data-size="rest"] .pk-rest-bar, .pk-bar-theme [data-on="true"], .gl-request';
/** The theme at Home's size (Home, Settings, a page, Chats): it covers the screen and takes the mouse everywhere. */
const FULL = '.pk-bar-theme[data-size="home"]';

/** The screen the theme is drawn for (the prototype's stage). */
const DESIGN_W = 1440;
const DESIGN_H = 900;

type Box = [number, number, number, number];

/**
 * The zoom for a window of `w` × `h` (its own px) at Settings → Size `sizePct`:
 * as the prototype's stage on the desktop, which grows half as much as the
 * fit to the screen would (the full fit is too big there), never below 1
 * unless the fit itself is.
 */
export function zoomFor(w: number, h: number, sizePct: number): number {
  const fitted = Math.min(w / DESIGN_W, h / DESIGN_H);
  const base = fitted <= 1 ? fitted : 1 + (fitted - 1) / 2;
  const size = Number.isFinite(sizePct) && sizePct > 0 ? sizePct / 100 : 1;
  return Math.round(base * size * 1000) / 1000;
}

export interface Desktop {
  /** Settles once the page has its zoom, so the theme mounts at its own size. */
  readonly ready: Promise<void>;
  /** Something that takes the mouse, or Settings → Size, may have changed: report again (coalesced). */
  changed(): void;
  /** The shell's own press areas, in the theme's pixels, as it just sent them to its host. */
  areas(areas: readonly Rect[]): void;
}

/** In the shell's window: the desktop side, else null. `cursor` gets the pointer in the page's px, or null as it goes. `size` is Settings → Size, in %. */
export function desktop(parts: { theme(): HTMLElement | null; panel: HTMLElement; size(): number; cursor(p: { x: number; y: number } | null): void }): Desktop | null {
  if (!tauri) return null;
  const shell = tauri;
  document.documentElement.classList.add("desk");

  const visible = (el: Element): boolean => {
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.pointerEvents !== "none" && Number(cs.opacity) > 0.01;
  };

  // ------------------------------------------------------------ the zoom
  // The window's size in its own px, from the shell: the page's own reads
  // are already zoomed (and a reload keeps the webview's zoom).
  let zoom = 1;
  let windowSize: [number, number] | null = null;
  let zoomed = "";
  /** Applies the zoom for the window and Settings → Size; resolves once the page is at it. */
  const rezoom = async (): Promise<void> => {
    if (windowSize === null) return;
    const want = zoomFor(windowSize[0], windowSize[1], parts.size());
    const key = String(want);
    if (key === zoomed) return;
    zoomed = key;
    const landed = new Promise<void>((done) => {
      const finish = (): void => {
        window.removeEventListener("resize", finish);
        done();
      };
      window.addEventListener("resize", finish);
      // Zooming to what it already is (a reload) fires no resize.
      setTimeout(finish, 400);
    });
    try {
      await shell.invoke("set_zoom", { level: want });
    } catch (err) {
      console.warn("glass: the shell cannot zoom", err);
      zoomed = "";
      return;
    }
    zoom = want;
    await landed;
    soon();
  };
  const ready = (async (): Promise<void> => {
    try {
      const size = (await shell.invoke("window_size")) as [number, number];
      if (Array.isArray(size) && size[0] > 0 && size[1] > 0) windowSize = [size[0], size[1]];
    } catch (err) {
      console.warn("glass: no window size from the shell; drawn at 1:1", err);
    }
    await rezoom();
  })();

  // ------------------------------------------------------------ the shape
  /** A box in the page's px, in the window's own. */
  const box = (r: { left: number; top: number; width: number; height: number }): Box => [Math.round(r.left * zoom), Math.round(r.top * zoom), Math.round(r.width * zoom), Math.round(r.height * zoom)];

  let told: readonly Rect[] = [];
  let last = "";
  let queued = false;
  const report = (): void => {
    queued = false;
    const full = document.querySelector(FULL) !== null;
    const theme = parts.theme();
    const origin = theme?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const rects: Box[] = told.map((r) => box({ left: origin.left + r.x, top: origin.top + r.y, width: r.width, height: r.height }));
    for (const el of document.querySelectorAll(SHOWN)) if (visible(el)) rects.push(box(el.getBoundingClientRect()));
    if (visible(parts.panel)) rects.push(box(parts.panel.getBoundingClientRect()));
    const bar = document.querySelector('.pk-bar-theme[data-size="rest"] .pk-rest-bar') ?? document.querySelector(".pk-bar-theme .pk-bar");
    const drop = bar && visible(bar) ? box(bar.getBoundingClientRect()) : null;
    // The same box told and measured is sent once.
    const unique = [...new Map(rects.filter((r) => r[2] > 0 && r[3] > 0).map((r) => [r.join(","), r])).values()];
    const shape = { rects: unique, full, drop, scale: zoom };
    const json = JSON.stringify(shape);
    if (json === last) return;
    last = json;
    void shell.invoke("set_shape", { shape }).catch(() => {});
  };
  /** Coalesces a burst of changes into one report, after the page has settled for this task. */
  const soon = (): void => {
    if (queued) return;
    queued = true;
    setTimeout(report, 0);
  };

  // A DOM change reports at once: the observer runs once the change's task is
  // done, before the next frame. Home or Settings opening so reaches the shell
  // before its first frame, and the window takes the mouse before the opening
  // shows (proto-shell, set_shape: taking it re-frames the window on Windows).
  new MutationObserver(report).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden", "data-on", "data-form", "data-size"] });
  for (const type of ["transitionrun", "transitionend", "transitioncancel", "animationend", "resize"]) window.addEventListener(type, soon, true);
  soon();

  // The cursor near the bar, while the window is click-through (window px, the page's times the zoom).
  void listen<{ x: number; y: number }>("cursor", ({ payload }) => parts.cursor(payload === null ? null : { x: payload.x / zoom, y: payload.y / zoom })).catch((err: unknown) => console.warn("glass: no cursor from the shell", err));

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
    ready,
    changed() {
      void rezoom();
      soon();
    },
    areas(areas) {
      told = areas;
      soon();
    },
  };
}
