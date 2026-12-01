// Who's here: the people who may answer, where they are, what they are doing
// and, under each, what they may do. Read only: nothing here sends an ask.

import type { Presence } from "../contract/index";
import { h, keyedRender, labelNode, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { rosetteFor } from "./bar-model";
import { display } from "./enamel-parts";
import { rosette } from "./enamel-rosette";

export function buildWho(ctx: PanelContext): PanelView {
  const words = ctx.words.who;
  const body = h("div", "pk-bar-who");
  body.setAttribute("tabindex", "-1");

  const row = (person: Presence): HTMLElement => {
    const place = person.place === "unknown" ? null : words.places[person.place];
    const state = person.state === "unknown" ? null : words.states[person.state];
    const facts = h("span", "pk-bar-muted pk-bar-facts");
    const parts: (Node | string)[] = [];
    for (const text of [place, state]) if (text) parts.push(h("span", "pk-bar-fact", text));
    if (person.job) parts.push(labelNode(person.job, "pk-bar-fact"));
    facts.append(...parts);
    const head = h("div", "pk-bar-row", rosette(rosetteFor(person.modelId ?? person.id)), h("span", "pk-bar-copy", labelNode(person.name, "pk-bar-strong"), facts));
    if (person.current) head.append(h("span", "pk-bar-tag", words.now));
    const card = h("div", "pk-bar-person", head);
    const may = person.mayDo.filter((one) => Object.hasOwn(words.groups, one.group));
    if (may.length > 0) {
      const list = h("ul", "pk-bar-may");
      for (const one of may) list.append(h("li", "pk-bar-may-row", h("span", "", words.groups[one.group]), h("span", "pk-bar-level", words.levels[one.level])));
      card.append(display("h3", words.mayDo, "group"), list);
    }
    return card;
  };

  const render = keyedRender(
    body,
    () => {
      const snap = ctx.snapshot().people;
      if (snap.feed.state === "unavailable") return [labelNode(snap.feed.words, "pk-bar-muted")];
      if (snap.people.length === 0) return [h("p", "pk-bar-muted", words.nobody)];
      return snap.people.map(row);
    },
    () => body.focus(),
  );
  render();
  return {
    node: body,
    refresh: render,
    hasData() {
      const snap = ctx.snapshot().people;
      return snap.feed.state === "unavailable" || snap.people.length > 0;
    },
    formOpen: () => false,
    closeForm() {},
  };
}

export const WHO: PanelDef = { title: (words) => words.who.title, build: buildWho };
