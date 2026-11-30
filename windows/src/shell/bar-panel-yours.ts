// Your bar: what the bar shows. First the parts that did not fit and were
// dropped (each opens its panel), then the eleven parts in contract order,
// each with Always, When in use or Never. A press sends one `set-bar-choice`
// and the row follows the snapshot, not the press.

import type { BarChoice, BarMode, BarPart } from "../contract/index";
import { actionWith, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { moveFocus } from "./bar-model";
import { light as lightBlock } from "./enamel-parts";
import { dirOf } from "./locale";

const MODES: readonly Exclude<BarMode, "unknown">[] = ["always", "when-in-use", "never"];

export function buildYours(ctx: PanelContext): PanelView {
  const words = ctx.words.yours;
  const memory = ctx.memory;
  const rtl = dirOf(ctx.locale) === "rtl";
  const body = h("div", "pk-bar-yours");
  body.setAttribute("tabindex", "-1");

  const nameOf = (part: BarPart): string => {
    switch (part) {
      case "who": return ctx.words.who.title;
      case "running": return ctx.words.running.item;
      case "lights": return ctx.words.lights.title;
      case "ask": return ctx.words.ask;
      default: return words.parts[part];
    }
  };

  const partRow = (choice: BarChoice, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement => {
    const key = `bar:${choice.part}`;
    const name = nameOf(choice.part);
    const row = h("div", "pk-bar-part", h("span", "pk-bar-strong", name));
    if (choice.locked) {
      row.append(h("span", "pk-bar-muted", words.modes.always), h("span", "pk-bar-muted", words.locked));
      return row;
    }
    const group = h("div", "pk-bar-modes");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", name);
    const radios: HTMLButtonElement[] = [];
    const checkedMode = MODES.includes(choice.mode as never) ? choice.mode : null;
    for (const mode of MODES) {
      const on = mode === checkedMode;
      const radio = reg(
        `${key}:${mode}`,
        actionWith([words.modes[mode]], {
          disabled: memory.pending.has(key),
          onClick: () => send(ctx, key, { type: "set-bar-choice", part: choice.part, mode }, render),
        }),
      );
      radio.setAttribute("role", "radio");
      radio.setAttribute("aria-checked", String(on));
      radio.setAttribute("tabindex", on || (checkedMode === null && mode === "always") ? "0" : "-1");
      radio.classList.add("pk-bar-radio");
      radios.push(radio);
      group.append(radio);
    }
    group.addEventListener("keydown", (event) => {
      const at = radios.findIndex((one) => one === document.activeElement);
      const key2 = (event as KeyboardEvent).key;
      if (at < 0 || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(key2)) return;
      const arrow = key2 === "ArrowUp" ? "ArrowLeft" : key2 === "ArrowDown" ? "ArrowRight" : key2;
      radios[moveFocus(arrow, at, radios.length, rtl)]?.focus();
      event.preventDefault();
    });
    row.append(group);
    if (memory.failed.has(key)) row.append(h("p", "pk-bar-status", ctx.words.failed));
    return row;
  };

  const render = keyedRender(
    body,
    (reg) => {
      const out: (Node | string)[] = [];
      const dropped = ctx.dropped();
      const droppedList = h("div", "pk-bar-droplist");
      for (const one of dropped) {
        const open = actionWith([one.text], { onClick: () => ctx.openPart(one.part) });
        open.classList.add("pk-bar-dropped");
        if (one.need) open.append(h("span", "pk-bar-need"));
        for (const id of one.lights) open.append(lightBlock(id, true, ctx.words.lights.names[id]));
        droppedList.append(reg(`dropped:${one.part}`, open));
      }
      if (dropped.length > 0) out.push(droppedList);
      out.push(h("p", "pk-bar-muted", words.note));
      const snap = ctx.snapshot().bar;
      if (snap.feed.state === "unavailable") {
        out.push(labelNode(snap.feed.words, "pk-bar-muted"));
      } else {
        const list = h("div", "pk-bar-parts");
        for (const choice of snap.choices) list.append(partRow(choice, reg));
        out.push(list);
      }
      // Quick controls have no item in the bar: they are reached from here, swapping this panel for theirs.
      const quick = actionWith([words.parts.quick], { onClick: () => ctx.openPart("quick") });
      quick.classList.add("pk-bar-quick-open");
      out.push(h("div", "pk-bar-foot", reg("quick-open", quick)));
      return out;
    },
    () => body.focus(),
  );
  render();
  return { node: body, refresh: render, hasData: () => true, formOpen: () => false, closeForm() {} };
}

export const YOURS: PanelDef = { title: (words) => words.yours.title, build: buildYours };
