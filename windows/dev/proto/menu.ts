// The bar's quick menu (round 4): a glass popover under the "···" button.
// Switches for what Peika may do (kept in step with Home's chips and Quiet),
// the look, two ways out and, apart, hiding Peika. A real menu for the keys:
// ↑/↓ (and Home/End) move, Enter or Space acts, ←/→ pick the look, Esc or
// Tab closes and gives the focus back to the button.

import { h, glass } from "./dom";
import { icon, type IconName } from "./icons";

export type MenuItem =
  | { kind: "switch"; icon: IconName; label: string; get(): boolean; set(on: boolean): void }
  | { kind: "look"; icon: IconName; label: string; get(): boolean; set(frosted: boolean): void }
  | { kind: "act"; icon: IconName; label: string; hint?: string | (() => string); run(): void }
  | { kind: "sep" };

export interface Menu {
  el: HTMLElement;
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
    } else if (it.kind === "look") {
      b.setAttribute("role", "menuitem");
      const glassOpt = h("span", { class: "seg" }, "Glass");
      const frostOpt = h("span", { class: "seg" }, "Frosted");
      b.append(h("span", { class: "mn-seg m11" }, glassOpt, frostOpt));
      const sync = (): void => {
        const f = it.get();
        glassOpt.classList.toggle("on", !f);
        frostOpt.classList.toggle("on", f);
        b.setAttribute("aria-label", `Look: ${f ? "Frosted" : "Peika glass"}. Press to switch, or use the arrow keys.`);
      };
      b.addEventListener("click", (e) => {
        const t = e.target as HTMLElement;
        it.set(t === glassOpt ? false : t === frostOpt ? true : !it.get());
        sync();
      });
      b.addEventListener("keydown", (e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          it.set(e.key === "ArrowRight");
          sync();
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
    buttons.push(b);
    list.append(b);
  }

  const focusAt = (i: number): void => buttons[(i + buttons.length) % buttons.length].focus({ preventScroll: true });
  list.addEventListener("keydown", (e) => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const k = e.key;
    if (k === "ArrowDown") focusAt(i + 1);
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
    if (!el.contains(t) && !anchor?.contains(t)) close(false);
  };

  function close(focusBack = false): void {
    if (!open) return;
    open = false;
    el.classList.remove("on");
    anchor?.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    onToggle(false);
    if (focusBack) anchor?.focus();
  }

  return {
    el,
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
