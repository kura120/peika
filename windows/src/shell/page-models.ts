// The Models page: one row per model, drawn from the snapshot. A model is
// added in Peika's own window; the contract has no ask for it, so there is
// no button here.

import type { ModelRow, Snapshot, ThemeHost } from "../contract/index";
import { smallDot } from "./controls";
import { el, safeColor } from "./closed";
import type { Disposer } from "./dispose";
import type { PageView, WindowPage } from "./window";
import { WINDOW_TEXT } from "./window-text";

const T = WINDOW_TEXT.models;

function row(model: ModelRow): HTMLElement {
  const item = el("li", "pk-win-row");
  const mark = smallDot("default");
  mark.style.background = safeColor(model.color);
  item.append(mark, el("span", "pk-win-row-name", model.name), el("span", "pk-win-row-sub", model.job));
  return item;
}

function mount(parent: HTMLElement, host: ThemeHost, _own: Disposer): PageView {
  const holder = el("div");
  parent.append(holder, el("p", "pk-win-note", T.note));

  const draw = (models: readonly ModelRow[]): void => {
    if (models.length === 0) {
      holder.replaceChildren(el("p", "pk-win-empty", T.none));
      return;
    }
    const list = el("ul", "pk-win-list");
    list.setAttribute("aria-label", T.list);
    list.append(...models.map(row));
    holder.replaceChildren(list);
  };
  draw(host.snapshot().models);

  return {
    update(change: Partial<Snapshot>): void {
      if (change.models !== undefined) draw(change.models);
    },
  };
}

export const modelsPage: WindowPage = { id: "models", label: T.label, group: "ai", mount };
