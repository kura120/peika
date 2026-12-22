// The Models page: one row per model, drawn from the snapshot. A model is
// added in Koro's own window; the contract has no ask for it, so there is
// no button here.

import type { ModelRow, Snapshot, ThemeHost } from "../contract/index";
import { smallDot } from "./controls";
import { data, safeColor } from "./closed";
import { h } from "./dom";
import type { Disposer } from "./dispose";
import type { PageView, WindowPage } from "./window";
import type { Words } from "./words";
import { WINDOW_TEXT } from "./window-text";

/** The English words: the page names itself with them, the window translates the name. */
const ENGLISH = WINDOW_TEXT.models;

function row(model: ModelRow): HTMLElement {
  const item = h("li", "pk-win-row");
  const mark = smallDot("default");
  mark.style.background = safeColor(model.color);
  item.append(mark, data("span", "pk-win-row-name", model.name), data("span", "pk-win-row-sub", model.job));
  return item;
}

function mount(parent: HTMLElement, host: ThemeHost, _own: Disposer, words: Words["window"]): PageView {
  const T = words.models;
  const holder = h("div");
  parent.append(holder, h("p", "pk-win-note", T.note));

  const draw = (models: readonly ModelRow[]): void => {
    if (models.length === 0) {
      holder.replaceChildren(h("p", "pk-win-empty", T.none));
      return;
    }
    const list = h("ul", "pk-win-list");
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

export const modelsPage: WindowPage = { id: "models", label: ENGLISH.label, group: "ai", mount };
