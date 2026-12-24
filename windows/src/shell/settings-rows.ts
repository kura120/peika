// The controls of Settings: a switch, a choice, a list that drops down, a
// slider, a button, a fixed word with a padlock and keycaps, and the row they
// sit in. Every control draws what the snapshot says and only asks; a switch
// never shows what was pressed, so a refusal leaves it where it was. Lists
// share one popover, kept on the stage under their button.

import type { Ask, AskResult, Snapshot } from "../contract/index";
import { h, send, type Memory } from "./bar-dom";
import { glassLayers } from "./card";
import type { Disposer } from "./dispose";
import { restIcon } from "./rest-icons";
import { sliderKey, sliderValue } from "./settings-model";
import { setTip } from "./tip";
import type { Words } from "./words";

export interface Kit {
  readonly own: Disposer;
  readonly words: Words["bar"];
  readonly locale: string;
  readonly snap: () => Snapshot;
  readonly ask: (request: Ask) => Promise<AskResult>;
  readonly memory: Memory;
  /** Redraws every control from the snapshot. */
  readonly again: () => void;
  /** Registers what draws a control from the snapshot. */
  readonly sync: (draw: (snap: Snapshot) => void) => void;
  readonly hideTip: () => void;
  /** The popover for lists, and the stage it sits on. */
  readonly pop: Pop;
}

/** One ask for a press; the key stays pending until the host answers. */
export const press = (kit: Kit, key: string, request: Ask): void => send({ memory: kit.memory, ask: (r) => kit.ask(r), own: kit.own }, key, request, kit.again);

// ----------------------------------------------------------------- a row

/** A row: what it is, a line that says what it does, and its controls. */
export function rowOf(label: string, line: string, ...controls: Array<Node | null>): HTMLElement {
  const name = h("span", "pk-set-l", label);
  const text = h("div", "pk-set-txt", name);
  if (line !== "") text.append(h("span", "pk-set-sub", line));
  const ctl = h("div", "pk-set-ctl");
  for (const one of controls) if (one !== null) ctl.append(one);
  return h("div", "pk-set-row", text, ctl);
}

/** A row's own line, to change as the snapshot does. */
export const lineOf = (row: HTMLElement): HTMLElement | null => row.querySelector<HTMLElement>(".pk-set-sub");

// ------------------------------------------------------------- a switch

export function switchOf(kit: Kit, label: string, get: (snap: Snapshot) => boolean, ask: (on: boolean) => Ask, key: string): HTMLButtonElement {
  const node = h("button", "pk-set-sw", h("i", "pk-switch", h("i")));
  node.type = "button";
  node.setAttribute("role", "switch");
  node.setAttribute("aria-label", label);
  kit.sync((snap) => {
    const on = get(snap);
    node.dataset["on"] = String(on);
    node.setAttribute("aria-checked", String(on));
    node.dataset["failed"] = String(kit.memory.failed.has(key));
  });
  kit.own.listen(node, "click", () => press(kit, key, ask(!get(kit.snap()))));
  return node;
}

// -------------------------------------------------------------- a choice

export type Options<T extends string> = ReadonlyArray<readonly [T, string]>;

export function choiceOf<T extends string>(kit: Kit, label: string, options: Options<T>, get: (snap: Snapshot) => T | null, ask: (value: T) => Ask, key: string): HTMLElement {
  const group = h("div", "pk-set-seg");
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", label);
  const buttons = options.map(([value, text], i) => {
    const node = h("button", "pk-set-seg-o", text);
    node.type = "button";
    node.setAttribute("role", "radio");
    kit.own.listen(node, "click", () => press(kit, key, ask(value)));
    kit.own.listen(node, "keydown", (event) => {
      const e = event as KeyboardEvent;
      const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (by === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const j = (i + by + options.length) % options.length;
      const next = options[j];
      if (next === undefined) return;
      press(kit, key, ask(next[0]));
      buttons[j]?.focus();
    });
    group.append(node);
    return node;
  });
  kit.sync((snap) => {
    const now = get(snap);
    buttons.forEach((node, i) => {
      const on = options[i]?.[0] === now;
      node.dataset["on"] = String(on);
      node.setAttribute("aria-checked", String(on));
      node.tabIndex = on || (now === null && i === 0) ? 0 : -1;
    });
  });
  return group;
}

// ------------------------------------------------------------- the popover

export interface Pop {
  readonly node: HTMLElement;
  /** Opens the list under `button`, or closes it when it was open for that button. */
  toggle(button: HTMLButtonElement, options: Options<string>, current: string, pick: (value: string) => void): void;
  /** Whether a list is open. */
  isOpen(): boolean;
  close(focusBack?: boolean): void;
}

/** One list for every dropdown: glass, under its button, kept on the stage. */
export function createPop(own: Disposer, stage: HTMLElement, hideTip: () => void): Pop {
  const list = h("div", "pk-set-pop-list");
  list.setAttribute("role", "listbox");
  list.tabIndex = -1;
  const node = h("div", "pk-card pk-set-pop", ...glassLayers(), list);
  let from: HTMLButtonElement | null = null;
  let at = 0;
  let options: Options<string> = [];
  let pick: (value: string) => void = () => undefined;
  const paint = (): void => {
    [...list.children].forEach((child, i) => {
      (child as HTMLElement).dataset["sel"] = String(i === at);
      child.setAttribute("aria-selected", String(i === at));
    });
    list.setAttribute("aria-activedescendant", `pk-set-pop-${at}`);
  };
  const outside = (event: Event): void => {
    const target = event.target as Node | null;
    if (target !== null && !node.contains(target) && !(from?.contains(target) ?? false)) close();
  };
  function close(focusBack = false): void {
    if (from === null) return;
    const button = from;
    from = null;
    delete node.dataset["on"];
    button.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (focusBack) button.focus();
  }
  const choose = (i: number): void => {
    const one = options[i];
    if (one === undefined) return;
    pick(one[0]);
    close(true);
  };
  own.listen(list, "keydown", (event) => {
    const e = event as KeyboardEvent;
    const k = e.key;
    if (k === "ArrowDown") at = (at + 1) % options.length;
    else if (k === "ArrowUp") at = (at - 1 + options.length) % options.length;
    else if (k === "Home") at = 0;
    else if (k === "End") at = options.length - 1;
    else if (k === "Enter" || k === " ") {
      e.preventDefault();
      e.stopPropagation();
      choose(at);
      return;
    } else if (k === "Escape" || k === "Tab") close(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
    paint();
    (list.children[at] as HTMLElement | undefined)?.scrollIntoView?.({ block: "nearest" });
  });
  own.add(() => document.removeEventListener("pointerdown", outside, true));
  return {
    node,
    isOpen: () => from !== null,
    close,
    toggle(button, opts, current, chosen) {
      if (from === button) return close();
      close();
      hideTip();
      from = button;
      options = opts;
      pick = chosen;
      at = Math.max(0, opts.findIndex((one) => one[0] === current));
      list.replaceChildren(
        ...opts.map(([value, text], i) => {
          const item = h("div", "pk-set-pop-o", h("span", "pk-set-pop-ck", value === current ? restIcon("check", 14) : ""), text);
          item.id = `pk-set-pop-${i}`;
          item.setAttribute("role", "option");
          item.addEventListener("pointermove", () => {
            if (at !== i) {
              at = i;
              paint();
            }
          });
          item.addEventListener("click", () => choose(i));
          return item;
        }),
      );
      list.setAttribute("aria-label", button.getAttribute("aria-label") ?? "");
      paint();
      // Stage coordinates: the stage is the window's size.
      const s = stage.getBoundingClientRect();
      const r = button.getBoundingClientRect();
      node.style.setProperty("--w", `${Math.max(r.width, 180)}px`);
      list.style.removeProperty("--room");
      node.dataset["on"] = "true";
      const wide = node.offsetWidth || Math.max(r.width, 180);
      node.style.setProperty("--x", `${Math.max(12, Math.min(r.left - s.left, s.width - 12 - wide))}px`);
      // Under the button; above it when there is more room there; scrolling when neither holds it.
      const hgt = node.offsetHeight;
      const below = r.bottom - s.top + 6;
      const roomBelow = s.height - 12 - below;
      const roomAbove = r.top - s.top - 6 - 12;
      const up = hgt > roomBelow && roomAbove > roomBelow;
      const room = up ? roomAbove : roomBelow;
      if (hgt > room) list.style.setProperty("--room", `${room - 10}px`);
      node.dataset["up"] = String(up);
      node.style.setProperty("--y", `${up ? r.top - s.top - 6 - Math.min(hgt, room) : below}px`);
      button.setAttribute("aria-expanded", "true");
      document.addEventListener("pointerdown", outside, true);
      list.focus({ preventScroll: true });
    },
  };
}

/** A button that opens the list. */
export function dropdownOf(kit: Kit, label: string, options: Options<string>, get: (snap: Snapshot) => string | null, ask: (value: string) => Ask, key: string, width = 220): HTMLButtonElement {
  const value = h("span", "pk-set-dd-v");
  const node = h("button", "pk-set-dd", value, restIcon("down"));
  node.type = "button";
  node.setAttribute("aria-haspopup", "listbox");
  node.setAttribute("aria-expanded", "false");
  node.dataset["w"] = String(width);
  node.style.setProperty("--w", `${width}px`);
  const open = (): void => kit.pop.toggle(node, options, get(kit.snap()) ?? "", (v) => press(kit, key, ask(v)));
  kit.own.listen(node, "click", open);
  kit.own.listen(node, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    e.stopPropagation();
    kit.pop.toggle(node, options, get(kit.snap()) ?? "", (v) => press(kit, key, ask(v)));
  });
  kit.sync((snap) => {
    const text = options.find((one) => one[0] === get(snap))?.[1] ?? "";
    value.textContent = text;
    node.setAttribute("aria-label", `${label}: ${text}`);
  });
  return node;
}

// -------------------------------------------------------------- a slider

/** `commit` is called once the value is chosen (the drag ends, or a key), not on every move. */
export function sliderOf(kit: Kit, label: string, min: number, max: number, step: number, get: (snap: Snapshot) => number | null, ask: (value: number) => Ask, key: string, format: (value: number) => string, commit?: () => void): HTMLElement {
  const fill = h("i", "pk-set-fi");
  const knob = h("i", "pk-set-kn");
  const node = h("div", "pk-set-sl", h("i", "pk-set-tr"), fill, knob);
  node.setAttribute("role", "slider");
  node.tabIndex = 0;
  node.setAttribute("aria-label", label);
  node.setAttribute("aria-valuemin", String(min));
  node.setAttribute("aria-valuemax", String(max));
  const out = h("span", "pk-set-sl-v");
  /** What is on the slider while it is dragged: the value to show before the host has answered. */
  let held: number | null = null;
  const shown = (snap: Snapshot): number => held ?? get(snap) ?? min;
  const draw = (snap: Snapshot): void => {
    const v = shown(snap);
    const p = (((v - min) / (max - min)) * 100).toFixed(2);
    fill.style.setProperty("--p", `${p}%`);
    knob.style.setProperty("--p", `${p}%`);
    out.textContent = format(v);
    node.setAttribute("aria-valuenow", String(v));
    node.setAttribute("aria-valuetext", format(v));
  };
  kit.sync(draw);
  const put = (v: number): void => {
    if (held === v) return;
    held = v;
    draw(kit.snap());
    press(kit, `${key}:${v}`, ask(v));
  };
  const at = (x: number): void => {
    const r = node.getBoundingClientRect();
    put(sliderValue(min, max, step, r.width > 0 ? (x - r.left) / r.width : 0));
  };
  const end = (): void => {
    if (node.dataset["drag"] !== "true") return;
    delete node.dataset["drag"];
    held = null;
    kit.again();
    commit?.();
  };
  kit.own.listen(node, "pointerdown", (event) => {
    const e = event as PointerEvent;
    node.setPointerCapture?.(e.pointerId);
    node.dataset["drag"] = "true";
    at(e.clientX);
  });
  kit.own.listen(node, "pointermove", (event) => {
    const e = event as PointerEvent;
    if (node.dataset["drag"] === "true") at(e.clientX);
  });
  kit.own.listen(node, "pointerup", end);
  kit.own.listen(node, "pointercancel", end);
  kit.own.listen(node, "keydown", (event) => {
    const e = event as KeyboardEvent;
    const next = sliderKey(e.key, shown(kit.snap()), min, max, step);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    put(next);
    held = null;
    commit?.();
  });
  return h("div", "pk-set-sl-wrap", node, out);
}

// ------------------------------------------------------- the small parts

export function buttonOf(kit: Kit, label: string, run: () => void, cls = ""): HTMLButtonElement {
  const node = h("button", `pk-set-btn ${cls}`.trim(), label);
  node.type = "button";
  kit.own.listen(node, "click", run);
  return node;
}

/** A setting nobody changes: a padlock and a word. */
export function fixedOf(word: string, tip: string): HTMLElement {
  const node = h("span", "pk-set-fixed", restIcon("lock", 14), word);
  node.tabIndex = 0;
  setTip(node, tip);
  return node;
}

/** Keys as keycaps. */
export const keycaps = (keys: readonly string[]): HTMLElement[] => keys.map((key) => h("span", "pk-set-kc", key));
