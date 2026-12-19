// The resting bar's "···" menu: a glass popover under the button. Quiet, one
// Capabilities row ("Screen · Voice on, Control off") that opens a flyout
// beside the menu with the capability switches, Open Home, Settings and, apart,
// hiding Peika for an hour. A real menu for the keys: up and down (and Home,
// End) move, Enter or Space acts, Esc or Tab closes and gives the focus back to
// the button; right or Enter opens the flyout, left or Esc comes back. Every
// item asks Peika or opens the theme's own Home; none answers an agent.

import type { Snapshot, ThemeHost } from "../contract/index";
import { h } from "./bar-dom";
import { capList, capSummary } from "./caps";
import type { Disposer } from "./dispose";
import { restIcon } from "./rest-icons";
import type { Words } from "./words";

export interface MenuActions {
  readonly ask: ThemeHost["ask"];
  readonly snap: () => Snapshot;
  openHome(): void;
  openSettings(): void;
  hideForHour(): void;
  /** The menu opened or closed (the bar shows its chip and shadow by it). */
  toggled(open: boolean): void;
}

export interface Menu {
  readonly node: HTMLElement;
  /** The capabilities' flyout: placed beside `node`. */
  readonly fly: HTMLElement;
  open(anchor: HTMLElement, byKey: boolean): void;
  close(focusBack?: boolean): void;
  isOpen(): boolean;
  /** Open, and opened from the keys: no pointer needs to be on it. */
  byKeys(): boolean;
  flyOpen(): boolean;
  /** Redraws the switches and the summary from the snapshot. */
  sync(): void;
  /** The menu's items, in order, for tests. */
  items(): HTMLButtonElement[];
}

/** The next index for a key in a list of `count`, or null for a key that does not move. */
export function menuStep(key: string, at: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowDown") return (at + 1 + count) % count;
  if (key === "ArrowUp") return (at - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

export function buildMenu(own: Disposer, words: Words["bar"]["rest"], id: string, act: MenuActions): Menu {
  const list = h("div", "pk-menu-list");
  list.setAttribute("role", "menu");
  list.setAttribute("aria-label", words.more);
  const node = h("div", "pk-rest-glass pk-menu", h("span", "pk-glass-fill"), list);
  node.id = id;

  const caps = capList(own, act.ask, words.caps);
  const flyHead = h("div", "pk-fly-head", words.menu.caps);
  const fly = h("div", "pk-rest-glass pk-fly", h("span", "pk-glass-fill"), h("div", "pk-fly-body", flyHead, caps.node));
  fly.setAttribute("role", "group");
  fly.setAttribute("aria-label", words.menu.caps);

  let anchor: HTMLElement | null = null;
  let open = false;
  let flyOn = false;
  let outside: (() => void) | null = null;

  const item = (icon: Parameters<typeof restIcon>[0], label: Node, role: string): HTMLButtonElement => {
    const b = h("button", "pk-menu-item", h("span", "pk-menu-ic", restIcon(icon)), label);
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("role", role);
    return b;
  };

  // Quiet.
  const quiet = item("quiet", h("span", "pk-menu-label", words.menu.quiet), "menuitemcheckbox");
  quiet.append(h("i", "pk-switch", h("i")));
  // Capabilities: two lines and a chevron.
  const summary = h("span", "pk-menu-sum");
  const capsItem = item("shield", h("span", "pk-menu-label pk-menu-two", h("span", "", words.menu.caps), summary), "menuitem");
  capsItem.classList.add("pk-menu-caps");
  capsItem.setAttribute("aria-haspopup", "true");
  capsItem.setAttribute("aria-expanded", "false");
  capsItem.append(restIcon("chevron", 14));
  // Open Home, Settings, and apart, Hide.
  const homeKey = h("span", "pk-kbd pk-kbd-sm pk-menu-kbd", "Ctrl Shift K");
  homeKey.setAttribute("aria-hidden", "true");
  const home = item("home", h("span", "pk-menu-label", words.menu.home), "menuitem");
  home.append(homeKey);
  home.setAttribute("aria-keyshortcuts", "Control+Shift+K");
  const settings = item("settings", h("span", "pk-menu-label", words.menu.settings), "menuitem");
  const sep = h("i", "pk-menu-sep");
  sep.setAttribute("role", "separator");
  const hide = item("hide", h("span", "pk-menu-label", words.menu.hide), "menuitem");
  list.append(quiet, capsItem, home, settings, sep, hide);
  const buttons = [quiet, capsItem, home, settings, hide];

  const placeFly = (): void => {
    // Beside the menu, on its inline-start side, the row's top on its own.
    fly.style.setProperty("--fly-top", `${capsItem.offsetTop - 6}px`);
  };
  const openFly = (focus: boolean): void => {
    caps.sync(act.snap());
    placeFly();
    flyOn = true;
    fly.dataset["on"] = "true";
    capsItem.dataset["open"] = "true";
    capsItem.setAttribute("aria-expanded", "true");
    if (focus) caps.buttons()[0]?.focus({ preventScroll: true });
  };
  const closeFly = (focusBack: boolean): void => {
    if (!flyOn) return;
    flyOn = false;
    delete fly.dataset["on"];
    delete capsItem.dataset["open"];
    capsItem.setAttribute("aria-expanded", "false");
    if (focusBack) capsItem.focus({ preventScroll: true });
  };

  const sync = (): void => {
    const s = act.snap();
    const quietOn = s.quick.feed.state === "live" && s.quick.quiet;
    quiet.dataset["on"] = String(quietOn);
    quiet.setAttribute("aria-checked", String(quietOn));
    if (s.quick.feed.state !== "live") quiet.setAttribute("aria-disabled", "true");
    else quiet.removeAttribute("aria-disabled");
    summary.textContent = capSummary(s, words.caps);
    caps.sync(s);
  };

  function close(focusBack = false): void {
    if (!open) return;
    closeFly(false);
    open = false;
    delete node.dataset["on"];
    anchor?.setAttribute("aria-expanded", "false");
    outside?.();
    outside = null;
    act.toggled(false);
    if (focusBack) anchor?.focus();
  }

  own.listen(quiet, "click", () => {
    const s = act.snap();
    if (s.quick.feed.state !== "live") return;
    void act.ask({ type: "set-quiet", on: !s.quick.quiet }).catch(() => undefined);
  });
  own.listen(capsItem, "click", (event) => (flyOn ? closeFly(false) : openFly((event as MouseEvent).detail === 0)));
  own.listen(capsItem, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key !== "ArrowRight" && !(e.key === "ArrowLeft" && document.documentElement?.dir === "rtl")) return;
    e.preventDefault();
    e.stopPropagation();
    openFly(true);
  });
  own.listen(home, "click", () => {
    close(false);
    act.openHome();
  });
  own.listen(settings, "click", () => {
    close(false);
    act.openSettings();
  });
  own.listen(hide, "click", () => {
    close(false);
    act.hideForHour();
  });
  for (const b of buttons) {
    own.listen(b, "pointermove", () => {
      if (document.activeElement !== b) b.focus({ preventScroll: true });
    });
    // Another row under the pointer folds the flyout away.
    if (b !== capsItem) own.listen(b, "pointerenter", () => closeFly(false));
  }

  const focusAt = (i: number): void => buttons[i]?.focus({ preventScroll: true });
  own.listen(list, "keydown", (event) => {
    const e = event as KeyboardEvent;
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = menuStep(e.key, at, buttons.length);
    if (next !== null) focusAt(next);
    else if (e.key === "Escape" && flyOn) closeFly(true);
    else if (e.key === "Escape" || e.key === "Tab") close(true);
    else if (e.key === " " || e.key === "Enter") (document.activeElement as HTMLElement | null)?.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  own.listen(fly, "keydown", (event) => {
    const e = event as KeyboardEvent;
    const bs = caps.buttons();
    const at = bs.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" || e.key === "ArrowUp" ? menuStep(e.key, at, bs.length) : null;
    if (next !== null) bs[next]?.focus();
    else if (e.key === "ArrowLeft" || e.key === "Escape") closeFly(true);
    else if (e.key === "Tab") close(true);
    else if (e.key === " " || e.key === "Enter") (document.activeElement as HTMLElement | null)?.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  return {
    node,
    fly,
    open(a, byKey) {
      anchor = a;
      a.setAttribute("aria-expanded", "true");
      sync();
      open = true;
      node.dataset["on"] = "true";
      node.dataset["keys"] = String(byKey);
      // A press anywhere else closes it (the button toggles it itself).
      outside = own.listen(
        document,
        "pointerdown",
        (event) => {
          const t = event.target as Node | null;
          if (t && (node.contains(t) || fly.contains(t) || anchor?.contains(t))) return;
          close(false);
        },
        true,
      );
      act.toggled(true);
      focusAt(0);
    },
    close,
    isOpen: () => open,
    byKeys: () => open && node.dataset["keys"] === "true",
    flyOpen: () => flyOn,
    sync,
    items: () => [...buttons],
  };
}
