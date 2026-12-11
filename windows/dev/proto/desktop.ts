// The prototype over the real desktop (proto-shell/, `npm run proto:desktop`).
// Does nothing in a browser tab. In the shell's window it:
//   * drops the fake wallpaper, so the owner's own desktop shows through;
//   * shows the stage at 1:1, its top edge on the screen's, centred;
//   * tells the shell where the page takes the mouse — the rest of the
//     window is click-through — each time that may have changed: a DOM
//     change, the end of a transition, a resize. Never per frame: at rest
//     nothing runs here.
// Loaded before main.ts (proto.html), so its scale is right from the first frame.

interface TauriInternals {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
}
const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;

/** What takes the mouse when it is shown (pointer-events, as the prototype already sets them). */
const INTERACTIVE = "#bar, #stage .pill, #sugg, #qmenu, #req, #qpill, #dev";
/** Covers that take the whole screen while on. */
const FULL = "#dimHome.on, #dimReq.on, #video.on, #home.on";

type Rect = [number, number, number, number];

if (tauri) {
  document.documentElement.classList.add("desk");
  // main.ts fits the 1440 × 900 stage to the window; here it must stay 1:1.
  // innerWidth / innerHeight are replaceable on window, and only fit() reads them.
  Object.defineProperty(window, "innerWidth", { configurable: true, get: () => 1440 });
  Object.defineProperty(window, "innerHeight", { configurable: true, get: () => 900 });

  const style = document.createElement("style");
  style.textContent = `
    html.desk, html.desk body { background: transparent; }
    html.desk #wall { display: none; }
    html.desk #viewport { place-items: start center; }
    html.desk #plane { transform: none !important; }
    html.desk #stage { border-radius: 0; }
    /* The scrims cover the real screen, not only the 1440 × 900 stage. */
    html.desk .dim { position: fixed; }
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

  let last = "";
  let queued = false;
  const report = (): void => {
    queued = false;
    const rects: Rect[] = [];
    for (const el of document.querySelectorAll(INTERACTIVE)) if (visible(el)) rects.push(box(el));
    const full = document.querySelector(FULL) !== null;
    const bar = document.getElementById("bar");
    const shape = { rects, full, drop: bar && !bar.classList.contains("gone") ? box(bar) : null };
    const json = JSON.stringify(shape);
    if (json === last) return;
    last = json;
    void tauri.invoke("set_shape", { shape }).catch(() => {});
  };
  /** Coalesces a burst of changes into one report, after the page has settled for this task. */
  const soon = (): void => {
    if (queued) return;
    queued = true;
    setTimeout(report, 0);
  };

  new MutationObserver(soon).observe(document.documentElement, {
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
