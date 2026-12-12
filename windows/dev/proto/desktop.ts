// The prototype over the real desktop (proto-shell/, `npm run proto:desktop`).
// Does nothing in a browser tab. In the shell's window it:
//   * drops the fake wallpaper, so the owner's own desktop shows through;
//   * shows the stage its top edge on the screen's, centred, at half the
//     growth of a fit to the screen (main.ts, baseScale: the window is the
//     work area) times Settings → Size;
//   * tells the shell where the page takes the mouse — the rest of the
//     window is click-through — each time that may have changed: a DOM
//     change, the end of a transition, a resize. Never per frame: at rest
//     nothing runs here. Rects are the page's CSS pixels, scale included;
//   * hears the cursor from the shell while it is near the bar (the window is
//     click-through there, so the page gets no pointer events) and passes it
//     on as "proto:cursor", for the bar's rim light (main.ts).
// Loaded before main.ts (proto.html), so the class is set before main.ts reads it.

import { listen } from "@tauri-apps/api/event";

interface TauriInternals {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
}
const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;

/** What takes the mouse when it is shown (pointer-events, as the prototype already sets them). */
const INTERACTIVE = "#bar, #stage .pill, #sugg, #qmenu, #req, #qpill, #notes .ncard:not(.folded), #notes .n-more, #dev";
/** Covers that take the whole screen while on (a session's detail and Chats, round 11, as Home: their scrim is #dimHome). */
const FULL = "#dimHome.on, #dimReq.on, #video.on, #home.on, #session.on, #chats.on";

type Rect = [number, number, number, number];

if (tauri) {
  document.documentElement.classList.add("desk");
  const style = document.createElement("style");
  style.textContent = `
    html.desk, html.desk body { background: transparent; overflow: hidden; }
    html.desk #wall { display: none; }
    html.desk #viewport { place-items: start center; }
    /* The stage is scaled, so position: fixed would only reach its edges: the
       scrims overflow it instead, far enough to cover the real screen around it. */
    html.desk #stage { border-radius: 0; overflow: visible; }
    html.desk .dim { inset: var(--desk-dim, 0); }
  `;
  document.head.append(style);

  const visible = (el: Element): boolean => {
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.pointerEvents !== "none" && Number(cs.opacity) > 0.01;
  };
  const box = (el: Element): Rect => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  };

  // The scrims cover the real screen around the scaled stage: exactly the
  // window (not a huge layer), in the stage's own pixels.
  let dimSides = "";
  const syncDim = (): void => {
    const st = document.getElementById("stage");
    if (!st) return;
    const r = st.getBoundingClientRect();
    const k = r.width / 1440 || 1;
    const px = (v: number): string => `${Math.min(0, Math.floor(v / k))}px`;
    const sides = `${px(-r.top)} ${px(r.right - window.innerWidth)} ${px(r.bottom - window.innerHeight)} ${px(-r.left)}`;
    if (sides === dimSides) return;
    dimSides = sides;
    document.documentElement.style.setProperty("--desk-dim", sides);
  };

  let last = "";
  let queued = false;
  const report = (): void => {
    queued = false;
    const rects: Rect[] = [];
    for (const el of document.querySelectorAll(INTERACTIVE)) if (visible(el)) rects.push(box(el));
    const full = document.querySelector(FULL) !== null;
    const bar = document.getElementById("bar");
    const stage = document.getElementById("stage");
    // The page's scale (fit × Size), for the shell's distances (the rim's reach).
    const scale = stage ? Math.round((stage.getBoundingClientRect().width / 1440) * 1000) / 1000 : 1;
    const shape = { rects, full, drop: bar && !bar.classList.contains("gone") ? box(bar) : null, scale };
    const json = JSON.stringify(shape);
    if (json === last) return;
    last = json;
    void tauri.invoke("set_shape", { shape }).catch(() => {});
  };
  /** Coalesces a burst of changes into one report, after the page has settled for this task. */
  const soon = (): void => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      syncDim();
      report();
    }, 0);
  };

  // A DOM change reports at once: the observer runs once the change's task is
  // done, before the next frame. An opening Home or Settings (a scrim) so
  // reaches the shell before its first frame, and the window takes the mouse
  // before the scrim starts to fade in (proto-shell, set_shape).
  new MutationObserver(() => {
    syncDim();
    report();
  }).observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden"],
  });
  for (const type of ["transitionend", "transitioncancel", "animationend", "resize"]) window.addEventListener(type, soon, true);
  // A transition under way: its box now, and again when it lands (transitionend).
  window.addEventListener("transitionrun", soon, true);
  addEventListener("DOMContentLoaded", soon);
  soon();

  // The cursor near the bar, while the window is click-through (window px = CSS px).
  void listen<{ x: number; y: number }>("cursor", ({ payload }) => {
    window.dispatchEvent(new CustomEvent("proto:cursor", { detail: payload }));
  }).catch((err: unknown) => console.warn("proto: no cursor from the shell", err));

  // Quit from the window: Ctrl+Alt+Q (also: the tray icon, Ctrl+C in the terminal).
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === "KeyQ") {
        e.preventDefault();
        void tauri.invoke("quit").catch(() => {});
      }
    },
    true,
  );
}

export {};
