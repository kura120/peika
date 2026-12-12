// The bar's quick menu (round 4): a glass popover under the "···" button.
// Quiet (kept in step with Home's), one Capabilities row, two ways out and,
// apart, hiding Peika. A real menu for the keys: ↑/↓ (and Home/End) move,
// Enter or Space acts, Esc or Tab closes and gives the focus back to the
// button.
//
// Round 12: the look left for Settings → Appearance, and the capabilities are
// one row ("Screen · Voice on, Control off") that opens a flyout beside the
// menu with the same list as Home's card (caps.ts): more capabilities never
// make the menu longer. → or Enter opens it, ← or Esc comes back.

import { h, glass } from "./dom";
import { icon, type IconName } from "./icons";
import { capList, capSummary, type CapName } from "./caps";

export type MenuItem =
  | { kind: "switch"; icon: IconName; label: string; get(): boolean; set(on: boolean): void }
  | { kind: "caps"; icon: IconName; label: string; get(n: CapName): boolean; set(n: CapName, on: boolean): void }
  | { kind: "act"; icon: IconName; label: string; hint?: string | (() => string); run(): void }
  | { kind: "sep" };

export interface Menu {
  el: HTMLElement;
  /** The capabilities' flyout: append it beside `el`. */
  fly: HTMLElement;
  open(anchor: HTMLElement, byKey: boolean): void;
  close(focusBack?: boolean): void;
  isOpen(): boolean;
  /** Redraws the switches from the state (after a change elsewhere). */
  sync(): void;
}

export function buildMenu(items: MenuItem[], onToggle: (open: boolean) => void = () => {}): Menu {
  const list = h("div", { class: "mn-list", role: "menu", "aria-label": "Peika" });
  const el = glass(h("div", { id: "qmenu", class: "glass" }, list));
  let anchor: HTMLElement | null = null;
  let open = false;
  const syncs: Array<() => void> = [];
  const buttons: HTMLButtonElement[] = [];
  // The flyout: built on the first "caps" item.
  const flyBody = h("div", { class: "fly-body" });
  const fly = glass(h("div", { id: "qfly", class: "glass", role: "dialog", "aria-label": "Capabilities" }, flyBody));
  let flyFor: HTMLButtonElement | null = null;
  let flyList: ReturnType<typeof capList> | null = null;
  const flyOpen = (): boolean => fly.classList.contains("on");
  function openFly(b: HTMLButtonElement, focus: boolean): void {
    flyFor = b;
    flyList?.sync();
    // Beside the menu, on its left, the row's top on its own.
    fly.style.left = `${el.offsetLeft - 8 - 272}px`;
    fly.style.top = `${el.offsetTop + b.offsetTop - 6}px`;
    fly.classList.add("on");
    b.classList.add("open");
    b.setAttribute("aria-expanded", "true");
    if (focus) flyList?.buttons()[0]?.focus({ preventScroll: true });
  }
  function closeFly(focusBack: boolean): void {
    if (!flyOpen()) return;
    fly.classList.remove("on");
    flyFor?.classList.remove("open");
    flyFor?.setAttribute("aria-expanded", "false");
    if (focusBack) flyFor?.focus({ preventScroll: true });
  }
  fly.addEventListener("keydown", (e) => {
    const bs = flyList?.buttons() ?? [];
    const i = bs.indexOf(document.activeElement as HTMLButtonElement);
    const k = e.key;
    if (k === "ArrowDown") bs[(i + 1) % bs.length]?.focus();
    else if (k === "ArrowUp") bs[(i - 1 + bs.length) % bs.length]?.focus();
    else if (k === "ArrowLeft" || k === "Escape") closeFly(true);
    else if (k === "Tab") close(true);
    else if (k === " " || k === "Enter") (document.activeElement as HTMLElement)?.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  for (const it of items) {
    if (it.kind === "sep") {
      list.append(h("i", { class: "mn-sep", role: "separator" }));
      continue;
    }
    const b = h("button", { class: "mn-item", type: "button", tabindex: "-1" }, h("span", { class: "mn-ic" }, icon(it.icon)), h("span", { class: "mn-label m13" }, it.label));
    if (it.kind === "switch") {
      b.setAttribute("role", "menuitemcheckbox");
      b.append(h("i", { class: "switch" }, h("i")));
      const sync = (): void => {
        const on = it.get();
        b.classList.toggle("on", on);
        b.setAttribute("aria-checked", String(on));
      };
      b.addEventListener("click", () => {
        it.set(!it.get());
        sync();
      });
      syncs.push(sync);
    } else if (it.kind === "caps") {
      // One row: the capabilities in a line; the flyout holds their switches.
      b.setAttribute("role", "menuitem");
      b.setAttribute("aria-haspopup", "dialog");
      b.setAttribute("aria-expanded", "false");
      b.classList.add("mn-caps");
      const sum = h("span", { class: "mn-sum m11 c2" });
      b.querySelector(".mn-label")!.replaceWith(h("span", { class: "mn-label mn-two" }, h("span", { class: "m13" }, it.label), sum));
      b.append(icon("chevron", 14));
      const list = capList({
        get: (n) => it.get(n),
        set: (n, v) => {
          it.set(n, v);
          syncAll();
        },
        compact: true,
        max: 6,
      });
      flyList = list;
      flyBody.replaceChildren(h("div", { class: "fly-hd m11 c2" }, "Capabilities"), list.el);
      const sync = (): void => {
        sum.textContent = capSummary((n) => it.get(n));
        list.sync();
      };
      b.addEventListener("click", (e) => (flyOpen() ? closeFly(false) : openFly(b, (e as MouseEvent).detail === 0)));
      b.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          openFly(b, true);
        }
      });
      syncs.push(sync);
    } else {
      b.setAttribute("role", "menuitem");
      if (it.hint) {
        // A hotkey can change (Settings): read it each time the menu opens.
        const k = h("span", { class: "kbd sm sb10 mn-kbd" });
        const hint = it.hint;
        const sync = (): void => {
          k.textContent = typeof hint === "function" ? hint() : hint;
          k.hidden = !k.textContent;
        };
        b.append(k);
        syncs.push(sync);
      }
      b.addEventListener("click", () => {
        close(false);
        it.run();
      });
    }
    b.addEventListener("pointermove", () => {
      if (document.activeElement !== b) b.focus({ preventScroll: true });
    });
    // Another row under the pointer folds the flyout away.
    if (it.kind !== "caps") b.addEventListener("pointerenter", () => closeFly(false));
    buttons.push(b);
    list.append(b);
  }

  const focusAt = (i: number): void => buttons[(i + buttons.length) % buttons.length].focus({ preventScroll: true });
  list.addEventListener("keydown", (e) => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const k = e.key;
    if (k === "Escape" && flyOpen()) closeFly(true);
    else if (k === "ArrowDown") focusAt(i + 1);
    else if (k === "ArrowUp") focusAt(i - 1);
    else if (k === "Home") focusAt(0);
    else if (k === "End") focusAt(buttons.length - 1);
    else if (k === "Escape") close(true);
    else if (k === "Tab") close(true);
    else if (k === " " || k === "Enter") (document.activeElement as HTMLElement)?.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  // A press anywhere else closes it (the button toggles it itself).
  const outside = (e: PointerEvent): void => {
    const t = e.target as Node;
    if (!el.contains(t) && !fly.contains(t) && !anchor?.contains(t)) close(false);
  };

  function close(focusBack = false): void {
    if (!open) return;
    closeFly(false);
    open = false;
    el.classList.remove("on");
    anchor?.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    onToggle(false);
    if (focusBack) anchor?.focus();
  }

  function syncAll(): void {
    syncs.forEach((s) => s());
  }

  return {
    el,
    fly,
    open(a, byKey) {
      anchor = a;
      a.setAttribute("aria-haspopup", "menu");
      a.setAttribute("aria-expanded", "true");
      syncs.forEach((s) => s());
      open = true;
      el.classList.add("on");
      el.classList.toggle("keys", byKey);
      document.addEventListener("pointerdown", outside, true);
      onToggle(true);
      focusAt(0);
    },
    close,
    isOpen: () => open,
    sync: () => syncs.forEach((s) => s()),
  };
}
