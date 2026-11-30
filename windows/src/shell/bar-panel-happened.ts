// What happened: the newest things first, up to fifty, each with who did it,
// the words, the time and what can be done about it: Undo, "Undone", or the
// reason it cannot be undone. A row follows the snapshot after a press and
// never a guess; an undo that needs the user's click only says so.

import type { Happened } from "../contract/index";
import { MAX_HAPPENED } from "../contract/index";
import { actionWith, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { formatClock } from "./bar-model";

export function buildHappened(ctx: PanelContext): PanelView {
  const words = ctx.words.happened;
  const memory = ctx.memory;
  const body = h("div", "pk-bar-happened");
  body.setAttribute("tabindex", "-1");

  const row = (item: Happened, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement => {
    const key = `undo:${item.id}`;
    const copy = h("span", "pk-bar-copy", labelNode(item.who.name, "pk-bar-strong"), labelNode(item.text), h("span", "pk-bar-muted", formatClock(item.at, ctx.now(), ctx.locale)));
    const line = h("div", "pk-bar-row", copy);
    if (item.undo.state === "undoable") {
      line.append(
        reg(
          key,
          actionWith([words.undo], {
            disabled: memory.pending.has(key) || memory.proposed.has(key),
            onClick: () =>
              send(ctx, key, { type: "undo", entryId: item.id }, render, (result) => {
                if (result.waitingForClick === true) memory.proposed.set(key, []);
              }),
          }),
        ),
      );
    } else if (item.undo.state === "undone") {
      line.append(h("span", "pk-bar-tag", words.undone));
    } else {
      line.append(labelNode(item.undo.reason, "pk-bar-muted pk-bar-reason"));
    }
    if (memory.proposed.has(key)) {
      const status = h("p", "pk-bar-status", ctx.words.running.confirm);
      status.setAttribute("role", "status");
      line.append(status);
    } else if (memory.failed.has(key)) {
      line.append(h("p", "pk-bar-status", ctx.words.failed));
    }
    return line;
  };

  const render = keyedRender(
    body,
    (reg) => {
      const happened = ctx.snapshot().happened;
      if (happened.feed.state === "unavailable") return [labelNode(happened.feed.words, "pk-bar-muted")];
      if (happened.items.length === 0) return [h("p", "pk-bar-muted", words.none)];
      for (const key of [...memory.proposed.keys()]) {
        if (key.startsWith("undo:") && !happened.items.some((one) => one.id === key.slice(5) && one.undo.state === "undoable")) memory.proposed.delete(key);
      }
      return happened.items.slice(0, MAX_HAPPENED).map((item) => row(item, reg));
    },
    () => body.focus(),
  );
  render();
  return { node: body, refresh: render, hasData: () => true, formOpen: () => false, closeForm() {} };
}

export const HAPPENED: PanelDef = { title: (words) => words.yours.parts.happened, build: buildHappened };
