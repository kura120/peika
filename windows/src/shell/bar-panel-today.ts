// Today: the cards of the day, each with its title and where, the time if
// there is one, the need ring and "Needs you" when it wants the user, and the
// card's own action. The host opens whatever the action is: the theme never
// gets an address, it only asks for the card's id.

import type { TodayCard } from "../contract/index";
import { MAX_CARDS } from "../contract/index";
import { actionWith, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { formatClock } from "./bar-model";

/** One card: title, where, the time, "Needs you", and its own action. */
export function cardRow(ctx: PanelContext, card: TodayCard, reg: <T extends HTMLElement>(key: string, node: T) => T, render: () => void): HTMLElement {
  const memory = ctx.memory;
  const key = `card:${card.id}`;
  const copy = h("span", "pk-bar-copy", labelNode(card.title, "pk-bar-strong"), labelNode(card.where, "pk-bar-muted"));
  const line = h("div", "pk-bar-row", copy);
  if (card.at !== null) line.append(h("span", "pk-bar-tag", formatClock(card.at, ctx.now(), ctx.locale)));
  if (card.attention) line.append(h("span", "pk-bar-tag", h("span", "pk-bar-need"), ctx.words.needsYou));
  if (card.action) {
    const support = card.action.support;
    line.append(
      reg(
        key,
        actionWith([labelNode(card.action.label)], {
          disabled: !support.ok || memory.pending.has(key),
          ...(support.ok ? {} : { title: support.reason.text }),
          onClick: () => send(ctx, key, { type: "card-action", id: card.id }, render),
        }),
      ),
    );
  }
  if (memory.failed.has(key)) line.append(h("p", "pk-bar-status", ctx.words.failed));
  return line;
}

export function buildToday(ctx: PanelContext): PanelView {
  const words = ctx.words.today;
  const body = h("div", "pk-bar-today");
  body.setAttribute("tabindex", "-1");

  const row = (card: TodayCard, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement => cardRow(ctx, card, reg, () => render());

  const render = keyedRender(
    body,
    (reg) => {
      const today = ctx.snapshot().today;
      if (today.feed.state === "unavailable") return [labelNode(today.feed.words, "pk-bar-muted")];
      if (today.cards.length === 0) return [h("p", "pk-bar-muted", words.none)];
      return today.cards.slice(0, MAX_CARDS).map((card) => row(card, reg));
    },
    () => body.focus(),
  );
  render();
  return { node: body, refresh: render, hasData: () => true, formOpen: () => false, closeForm() {} };
}

export const TODAY: PanelDef = { title: (words) => words.yours.parts.today, build: buildToday };
