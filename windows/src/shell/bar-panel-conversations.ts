// Conversations: the last eight, each with its title, who it is with, when it
// was last touched, and "Go on". Used only by Home, not part of the bar. Nothing
// is opened or sent by itself: "Go on" sends one `go-on`, disabled with the
// reason when the host says it cannot, and when the host says it waits for the
// user's click the row only says "Confirm in Peika's window".

import type { ConversationRow } from "../contract/index";
import { actionWith, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { formatClock } from "./bar-model";

export const MAX_CONVERSATIONS = 8;

export function buildConversations(ctx: PanelContext): PanelView {
  const words = ctx.words.home;
  const memory = ctx.memory;
  const body = h("div", "pk-bar-conversations");
  body.setAttribute("tabindex", "-1");

  const row = (item: ConversationRow, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement => {
    const key = `go-on:${item.id}`;
    const copy = h(
      "span",
      "pk-bar-copy",
      labelNode(item.title, "pk-bar-strong"),
      h("span", "pk-bar-muted pk-bar-facts", labelNode(item.with.name, "pk-bar-fact"), h("span", "pk-bar-fact", formatClock(item.updatedAt, ctx.now(), ctx.locale))),
    );
    const line = h("div", "pk-bar-row", copy);
    line.append(
      reg(
        key,
        actionWith([words.goOn], {
          disabled: !item.goOn.ok || memory.pending.has(key) || memory.proposed.has(key),
          ...(item.goOn.ok ? {} : { title: item.goOn.reason.text }),
          onClick: () =>
            send(ctx, key, { type: "go-on", id: item.id }, render, (result) => {
              if (result.waitingForClick === true) memory.proposed.set(key, []);
            }),
        }),
      ),
    );
    const status = memory.proposed.has(key) ? h("p", "pk-bar-status", ctx.words.running.confirm) : memory.failed.has(key) ? h("p", "pk-bar-status", ctx.words.failed) : null;
    if (status) {
      status.setAttribute("role", "status");
      line.append(status);
    }
    return line;
  };

  const render = keyedRender(
    body,
    (reg) => {
      const state = ctx.snapshot().conversations;
      if (state.feed.state === "unavailable") return [labelNode(state.feed.words, "pk-bar-muted")];
      const items = [...state.items].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS);
      return items.map((item) => row(item, reg));
    },
    () => body.focus(),
  );
  render();
  return { node: body, refresh: render, hasData: () => ctx.snapshot().conversations.items.length > 0, formOpen: () => false, closeForm() {} };
}

export const CONVERSATIONS: PanelDef = { title: (words) => words.home.conversations, build: buildConversations };
