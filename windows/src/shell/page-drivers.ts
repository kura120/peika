// The Drivers page: one card per driver. The switch shows the snapshot's value;
// a click asks Koro, which asks the user for a click in its own window, and the
// switch follows the snapshot. A driver is added in Koro's own window: the
// contract has no ask for it, so there is no button here. A driver's id is
// never shown, and its kind only as a plain word from the table below.

import type { DriverRow, Snapshot, ThemeHost } from "../contract/index";
import { createAskTracker, focusAfterRebuild } from "./ask-state";
import { data } from "./closed";
import { h } from "./dom";
import { switchControl } from "./controls";
import type { Disposer } from "./dispose";
import type { PageView, WindowPage } from "./window";
import type { Words } from "./words";
import { WINDOW_TEXT } from "./window-text";

/** The English words: the page names itself with them, the window translates the name. */
const ENGLISH = WINDOW_TEXT.drivers;

/** The longest list of sentences a card shows. */
export const MAX_SENTENCES = 20;

const STATE_COLOR: Record<DriverRow["state"], string> = {
  running: "var(--iris)",
  stopped: "var(--text-muted)",
  failed: "var(--red)",
};

function sentences(title: string, items: readonly string[], nothing: string): HTMLElement {
  const block = h("div", "pk-win-drv-lines");
  block.append(h("h3", "pk-win-drv-sub", title));
  if (items.length === 0) {
    block.append(h("p", "pk-win-drv-none", nothing));
    return block;
  }
  const list = h("ul", "pk-win-drv-list");
  list.append(...items.slice(0, MAX_SENTENCES).map((text) => data("li", "pk-win-drv-line", text)));
  block.append(list);
  return block;
}

function mount(parent: HTMLElement, host: ThemeHost, own: Disposer, words: Words["window"]): PageView {
  const T = words.drivers;
  // Tables, not a default arm: a new kind, origin or state is a compile error here.
  const KIND: Record<DriverRow["kind"], string> = T.kinds;
  const ORIGIN: Record<DriverRow["origin"], string> = T.origins;
  const STATE: Record<DriverRow["state"], string> = T.states;
  const keyed = new Map<string, HTMLElement>();
  const root = h("div", "pk-win-drivers");
  parent.append(root);

  const onOf = (id: string): boolean | undefined => host.snapshot().drivers.find((d) => d.id === id)?.on;
  const tracker = createAskTracker<boolean | undefined>((request) => host.ask(request), own, T.failed, (focusKey) => draw(focusKey));

  function card(driver: DriverRow): HTMLElement {
    const state = tracker.get(driver.id);
    const node = h("article", "pk-win-drv");
    node.setAttribute("aria-label", driver.name);

    const origin = h("span", driver.origin === "added-by-you" ? "pk-win-tag pk-win-tag-strong" : "pk-win-tag", ORIGIN[driver.origin]);
    const mark = h("span", "pk-dot pk-dot-row");
    mark.setAttribute("aria-hidden", "true");
    mark.style.background = STATE_COLOR[driver.state];
    const status = h("span", "pk-win-drv-state");
    status.append(mark, h("span", undefined, STATE[driver.state]));
    const toggle = switchControl(driver.name, driver.on, {
      disabled: state?.kind === "pending",
      onChange: (next) => tracker.start(driver.id, driver.on, { type: "set-driver", id: driver.id, on: next }, `${driver.id}:switch`),
    });
    keyed.set(`${driver.id}:switch`, toggle);

    const head = h("div", "pk-win-drv-head");
    const who = h("div", "pk-win-drv-who");
    who.append(data("h2", "pk-win-drv-name", driver.name));
    const meta = h("div", "pk-win-drv-meta");
    meta.append(h("span", "pk-win-tag", KIND[driver.kind]), origin, status);
    who.append(meta);
    head.append(who, toggle);

    const body = h("div", "pk-win-drv-body");
    body.append(sentences(T.needs, driver.needs, T.nothing), sentences(T.adds, driver.adds, T.nothing));
    node.append(head, body);
    if (state?.kind === "waiting") node.append(h("p", "pk-win-drv-note", T.waiting));
    else if (state?.kind === "failed") node.append(data("p", "pk-win-drv-note pk-win-perm-error", state.reason));
    return node;
  }

  /** Rebuilds the page; focus goes back as `focusAfterRebuild` says. */
  function draw(focusKey?: string): void {
    const key = focusAfterRebuild(keyed, focusKey);
    keyed.clear();
    const drivers = host.snapshot().drivers;
    if (drivers.length === 0) {
      root.replaceChildren(h("p", "pk-win-empty", T.none));
      return;
    }
    root.replaceChildren(...drivers.map(card));
    if (key) keyed.get(key)?.focus();
  }
  draw();

  return {
    update(change: Partial<Snapshot>): void {
      if (change.drivers === undefined) return;
      tracker.settle(onOf);
      draw();
    },
  };
}

export const driversPage: WindowPage = { id: "drivers", label: ENGLISH.label, group: "addons", mount };
