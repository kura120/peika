// Tooltips for the resting bar: one small glass bubble with an arrow, above
// its target (below when there is no room), kept inside the theme. Any element
// inside `scope` with `data-pk-tip` has one. The first waits 500 ms of hover or
// keyboard focus; once one has shown, the next shows at once while the pointer
// moves between controls; 500 ms with none shown and the wait comes back. Esc
// hides it. No timer runs and nothing is drawn while nothing is pointed at.

import { h } from "./bar-dom";
import type { Disposer } from "./dispose";

export const TIP_WAIT_MS = 500;
export const TIP_COOL_MS = 500;
const EDGE = 8;
const GAP = 8;

/** Sets what an element's tooltip says, and its accessible name. */
export function setTip(el: HTMLElement, text: string, name = true): void {
  el.dataset["pkTip"] = text;
  if (name) el.setAttribute("aria-label", text);
}

export interface Tips {
  readonly node: HTMLElement;
  hide(): void;
  /** Whether the bubble shows, for tests. */
  shown(): boolean;
}

const tipOf = (target: EventTarget | null, scope: HTMLElement): HTMLElement | null => {
  let node = target as HTMLElement | null;
  while (node && node !== scope) {
    if (node.dataset?.["pkTip"] !== undefined) return node;
    node = node.parentElement;
  }
  return null;
};

export function createTips(own: Disposer, scope: HTMLElement): Tips {
  const text = h("span", "pk-tip-text");
  const arrow = h("i", "pk-tip-arrow");
  const node = h("div", "pk-tip", text, arrow);
  node.setAttribute("role", "tooltip");
  node.setAttribute("aria-hidden", "true");
  scope.append(node);

  let target: HTMLElement | null = null;
  let byKey = false;
  let shown = false;
  let warm = false;
  let wait: (() => void) | null = null;
  let cool: (() => void) | null = null;

  const place = (t: HTMLElement): void => {
    const s = scope.getBoundingClientRect();
    const r = t.getBoundingClientRect();
    const cx = r.left - s.left + r.width / 2;
    const w = node.offsetWidth;
    const hh = node.offsetHeight;
    const left = Math.max(EDGE, Math.min(s.width - EDGE - w, cx - w / 2));
    let y = r.top - s.top - GAP - hh;
    const below = y < EDGE;
    if (below) y = r.bottom - s.top + GAP;
    node.dataset["below"] = String(below);
    node.style.setProperty("--tip-x", `${Math.round(left)}px`);
    node.style.setProperty("--tip-y", `${Math.round(y)}px`);
    node.style.setProperty("--tip-arrow", `${Math.round(Math.max(10, Math.min(w - 10, cx - left)))}px`);
  };

  const show = (t: HTMLElement, now: boolean): void => {
    cool?.();
    cool = null;
    text.textContent = t.dataset["pkTip"] ?? "";
    node.dataset["now"] = String(now);
    place(t);
    node.dataset["on"] = "true";
    shown = true;
    warm = true;
  };

  const hide = (): void => {
    wait?.();
    wait = null;
    target = null;
    byKey = false;
    if (!shown) return;
    shown = false;
    delete node.dataset["on"];
    // Moving on to another control within the cool-down shows its tooltip at once.
    cool?.();
    cool = own.timeout(() => {
      cool = null;
      warm = false;
    }, TIP_COOL_MS);
  };

  const enter = (t: HTMLElement, key: boolean): void => {
    if (t === target) return;
    wait?.();
    wait = null;
    target = t;
    byKey = key;
    if (warm) show(t, true);
    else
      wait = own.timeout(() => {
        wait = null;
        if (target === t && t.isConnected !== false) show(t, false);
      }, TIP_WAIT_MS);
  };

  own.listen(scope, "pointerover", (event) => {
    const e = event as PointerEvent;
    if (e.pointerType === "touch") return;
    const t = tipOf(e.target, scope);
    if (t) enter(t, false);
    else if (target && !byKey) hide();
  });
  own.listen(scope, "pointerleave", () => {
    if (!byKey) hide();
  });
  own.listen(scope, "focusin", (event) => {
    const f = event.target as HTMLElement | null;
    const t = tipOf(f, scope);
    const visible = typeof f?.matches === "function" ? f.matches(":focus-visible") : false;
    if (t && visible) enter(t, true);
    else if (byKey) hide();
  });
  own.listen(scope, "focusout", () => {
    if (byKey) hide();
  });
  own.listen(scope, "pointerdown", () => hide());
  // Esc hides it. One opened by the keys eats that Esc, so what is open stays open.
  own.listen(
    scope,
    "keydown",
    (event) => {
      const e = event as KeyboardEvent;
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
  own.add(() => node.remove());
  return { node, hide, shown: () => shown };
}
