// Tooltips (beyond the file): one glass bubble for the whole stage, with a
// little arrow, above its target and kept on screen. Any element with
// `data-tip` has one. The first waits 500 ms of hover or keyboard focus; once
// one has shown, the next ones show at once while the pointer moves between
// icons; after 500 ms with none shown, the wait comes back. Esc hides it.
// No timer runs and no frame is drawn while nothing is pointed at.

import { h } from "./dom";
import { icon, type IconName } from "./icons";

const WAIT = 500;
const COOL = 500;
const EDGE = 8;
const GAP = 8;

/** Sets what an element's tooltip (and its accessible name) says. */
export function setTip(el: HTMLElement, text: string): void {
  el.dataset.tip = text;
  el.setAttribute("aria-label", text);
}

/** A button that is only an icon: its tooltip is its accessible name. */
export function iconButton(name: IconName, tip: string, onclick: (e: Event) => void, cls = "ib"): HTMLButtonElement {
  const b = h("button", { class: cls, type: "button", onclick }, icon(name));
  setTip(b, tip);
  return b;
}

export interface Tips {
  hide(): void;
}

export function tips(stage: HTMLElement, scale: () => number): Tips {
  const text = h("span", {});
  const arrow = h("i", { class: "arrow" });
  const el = h("div", { id: "tip", role: "tooltip", "aria-hidden": "true" }, text, arrow);
  stage.append(el);

  let target: HTMLElement | null = null;
  let byKey = false;
  let shown = false;
  let warm = false;
  let wait = 0;
  let cool = 0;

  const place = (t: HTMLElement): void => {
    const k = scale();
    const s = stage.getBoundingClientRect();
    const r = t.getBoundingClientRect();
    const cx = (r.left - s.left + r.width / 2) / k;
    const top = (r.top - s.top) / k;
    const bottom = (r.bottom - s.top) / k;
    const w = el.offsetWidth;
    const hh = el.offsetHeight;
    const left = Math.max(EDGE, Math.min(1440 - EDGE - w, cx - w / 2));
    let y = top - GAP - hh;
    const below = y < EDGE;
    if (below) y = bottom + GAP;
    el.classList.toggle("below", below);
    el.style.left = `${left}px`;
    el.style.top = `${y}px`;
    arrow.style.left = `${Math.max(10, Math.min(w - 10, cx - left))}px`;
  };

  const show = (t: HTMLElement, now: boolean): void => {
    window.clearTimeout(cool);
    text.textContent = t.dataset.tip ?? "";
    el.classList.toggle("now", now);
    place(t);
    el.classList.add("on");
    shown = true;
    warm = true;
  };

  const hide = (): void => {
    window.clearTimeout(wait);
    target = null;
    byKey = false;
    if (!shown) return;
    shown = false;
    el.classList.remove("on");
    // Moving on to another icon within COOL shows its tooltip at once.
    window.clearTimeout(cool);
    cool = window.setTimeout(() => (warm = false), COOL);
  };

  const enter = (t: HTMLElement, key: boolean): void => {
    if (t === target) return;
    window.clearTimeout(wait);
    target = t;
    byKey = key;
    if (warm) show(t, true);
    else wait = window.setTimeout(() => target === t && t.isConnected && show(t, false), WAIT);
  };

  document.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const t = (e.target as Element).closest<HTMLElement>("[data-tip]");
    if (t) enter(t, false);
    else if (target && !byKey) hide();
  });
  document.addEventListener("pointerleave", () => !byKey && hide());
  document.addEventListener("focusin", (e) => {
    const f = e.target as HTMLElement;
    const t = f.closest<HTMLElement>("[data-tip]");
    if (t && f.matches(":focus-visible")) enter(t, true);
    else if (byKey) hide();
  });
  document.addEventListener("focusout", () => byKey && hide());
  // A click changes what the control does next (Play ↔ Pause): say the new thing.
  document.addEventListener("click", () => {
    window.setTimeout(() => {
      if (!target) return;
      if (!target.isConnected || target.closest(".gone, #home:not(.on), #settings:not(.on), #session:not(.on), #chats:not(.on)")) return hide();
      if (shown) show(target, true);
    }, 0);
  });
  // Esc hides it. A tooltip opened by the keyboard eats that Esc, so Home
  // stays open; a hover tooltip lets it through.
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !shown) return;
      const key = byKey;
      hide();
      if (key) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    },
    true,
  );

  return { hide };
}
