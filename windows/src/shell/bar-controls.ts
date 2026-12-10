// Controls the panels share that the glass blocks do not give. The switch looks
// like the glass `toggle` but never flips by itself: `toggle` changes before the
// host has answered, and a theme only shows what the snapshot says, so this one
// changes `aria-checked` only when it is drawn again from a snapshot, and says
// it is busy between the press and the answer. The choice group is a row of
// radio buttons that follow the snapshot the same way. `dropTarget` marks and
// accepts a drop without ever reading what was dropped: Peika takes what the
// system handed it.

import { actionWith, h } from "./bar-dom";
import { moveFocus } from "./bar-model";
import type { Disposer } from "./dispose";

export interface SwitchOptions {
  readonly on: boolean;
  /** Pressed and not yet answered. */
  readonly busy: boolean;
  readonly disabled?: boolean;
  /** The reason, for a switch that cannot be pressed. */
  readonly title?: string;
  readonly onPress: () => void;
}

export function snapshotSwitch(label: string, opts: SwitchOptions): HTMLButtonElement {
  const node = h("button", "pk-toggle pk-bar-switch");
  node.type = "button";
  node.setAttribute("role", "switch");
  node.setAttribute("aria-label", label);
  node.setAttribute("aria-checked", String(opts.on));
  if (opts.busy) node.setAttribute("aria-busy", "true");
  if (opts.disabled) node.disabled = true;
  if (opts.title) node.title = opts.title;
  node.addEventListener("click", () => {
    if (!opts.busy && opts.disabled !== true) opts.onPress();
  });
  return node;
}

export interface Choice {
  readonly key: string;
  readonly content: (Node | string)[];
  readonly on: boolean;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onPick: () => void;
}

/** A group of radio buttons: one tab stop on the checked one, arrows move, nothing is picked by moving. */
export function choiceGroup(
  name: string,
  choices: readonly Choice[],
  reg: <T extends HTMLElement>(key: string, node: T) => T,
  rtl: boolean,
): HTMLElement {
  const group = h("div", "pk-bar-modes");
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", name);
  const radios: HTMLButtonElement[] = [];
  const checked = choices.findIndex((one) => one.on && one.disabled !== true);
  choices.forEach((choice, index) => {
    const radio = reg(
      choice.key,
      actionWith(choice.content, {
        ...(choice.disabled ? { disabled: true } : {}),
        ...(choice.title ? { title: choice.title } : {}),
        onClick: choice.onPick,
      }),
    );
    radio.classList.add("pk-bar-radio");
    radio.setAttribute("role", "radio");
    radio.setAttribute("aria-checked", String(choice.on));
    radio.setAttribute("tabindex", index === (checked < 0 ? 0 : checked) ? "0" : "-1");
    radios.push(radio);
    group.append(radio);
  });
  group.addEventListener("keydown", (event) => {
    const at = radios.findIndex((one) => one === document.activeElement);
    const key = (event as KeyboardEvent).key;
    if (at < 0 || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(key)) return;
    const arrow = key === "ArrowUp" ? "ArrowLeft" : key === "ArrowDown" ? "ArrowRight" : key;
    radios[moveFocus(arrow, at, radios.length, rtl)]?.focus();
    event.preventDefault();
  });
  return group;
}

/**
 * Makes `node` take a drop. It always cancels the browser's own handling (a
 * file dropped on a page would otherwise be opened), marks `is-over` while
 * something can be dropped, and on a drop calls `onDrop` once if `canDrop`.
 * It never touches `dataTransfer`.
 */
export function dropTarget(own: Disposer, node: HTMLElement, canDrop: () => boolean, onDrop: () => void): void {
  const over = (event: Event): void => {
    event.preventDefault();
    if (canDrop()) node.classList.add("is-over");
  };
  own.listen(node, "dragenter", over);
  own.listen(node, "dragover", over);
  own.listen(node, "dragleave", () => node.classList.remove("is-over"));
  own.listen(node, "drop", (event) => {
    event.preventDefault();
    node.classList.remove("is-over");
    if (canDrop()) onDrop();
  });
}
