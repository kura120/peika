// The shelf: what Peika holds for the user, each with its name, where it came
// from, when, how big, whether it is held for the next words, "Send" and
// "Remove". The whole panel is a drop target: a drop sends one
// `shelf-take-drop` and never reads what was dropped (Peika takes what the
// system handed it). Removing takes away Peika's copy only, and a line says so.

import type { ShelfItem, ShelfState } from "../contract/index";
import { MAX_SHELF } from "../contract/index";
import { actionWith, h,keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { dropTarget } from "./bar-controls";
import { formatBytes, formatClock } from "./bar-model";
import { fill } from "./locale";

/** A drop can be taken: the shelf is fed and has room. */
export const canTake = (shelf: Pick<ShelfState, "feed" | "room">): boolean => shelf.feed.state === "live" && shelf.room > 0;

export function buildShelf(ctx: PanelContext): PanelView {
  const words = ctx.words.shelf;
  const memory = ctx.memory;
  const body = h("div", "pk-bar-shelf");
  body.setAttribute("tabindex", "-1");

  const dropKey = "shelf-drop";
  const take = (): void => send(ctx, dropKey, { type: "shelf-take-drop" }, render);

  const row = (item: ShelfItem, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement => {
    const sendKey = `shelf-send:${item.id}`;
    const removeKey = `shelf-remove:${item.id}`;
    const facts: string[] = [];
    if (item.from === "dropped") facts.push(words.dropped);
    else if (item.from === "captured") facts.push(words.captured);
    facts.push(formatClock(item.at, ctx.now(), ctx.locale));
    const size = formatBytes(item.bytes);
    if (size !== null) facts.push(size);
    const kind = item.kind === "picture" ? ctx.words.asking.picture : item.kind === "file" ? ctx.words.asking.kinds.file : null;
    const copy = h("span", "pk-bar-copy", labelNode(item.name, "pk-bar-strong"));
    const line = h("span", "pk-bar-muted pk-bar-facts");
    line.append(...(kind === null ? [] : [h("span", "pk-bar-fact", kind)]), ...facts.map((text) => h("span", "pk-bar-fact", text)));
    copy.append(line);
    if (item.heldFor === "next-words") copy.append(h("span", "pk-bar-tag", words.held));
    const actions = h(
      "div",
      "pk-bar-actions",
      reg(
        sendKey,
        actionWith([ctx.words.send], {
          disabled: !item.send.ok || memory.pending.has(sendKey),
          ...(item.send.ok ? {} : { title: item.send.reason.text }),
          onClick: () => send(ctx, sendKey, { type: "shelf-send", id: item.id, to: { kind: "next-words" } }, render),
        }),
      ),
      reg(
        removeKey,
        actionWith([ctx.words.remove], {
          disabled: memory.pending.has(removeKey),
          title: words.removeTitle,
          onClick: () => send(ctx, removeKey, { type: "shelf-remove", id: item.id }, render),
        }),
      ),
    );
    const out = h("div", "pk-bar-row pk-bar-shelf-row", copy, actions);
    if (memory.failed.has(sendKey) || memory.failed.has(removeKey)) out.append(h("p", "pk-bar-status", ctx.words.failed));
    return out;
  };

  const render = keyedRender(
    body,
    (reg) => {
      const shelf = ctx.snapshot().shelf;
      if (shelf.feed.state === "unavailable") return [labelNode(shelf.feed.words, "pk-bar-muted")];
      const out: (Node | string)[] = [];
      const zone = h("div", "pk-bar-drop");
      zone.append(
        h("span", "pk-bar-strong", words.drop),
        h("span", "pk-bar-muted", ...(shelf.room > 0 ? [fill(words.room, { count: shelf.room })] : [words.full])),
      );
      out.push(zone);
      if (memory.failed.has(dropKey)) out.push(h("p", "pk-bar-status", ctx.words.failed));
      if (shelf.items.length === 0) {
        out.push(h("p", "pk-bar-muted", words.none));
        return out;
      }
      for (const item of shelf.items.slice(0, MAX_SHELF)) out.push(row(item, reg));
      out.push(h("p", "pk-bar-muted pk-bar-stays", words.stays));
      return out;
    },
    () => body.focus(),
  );
  render();
  return {
    node: body,
    refresh: render,
    hasData: () => true,
    formOpen: () => false,
    closeForm() {},
    attach(frame) {
      dropTarget(ctx.own, frame, () => canTake(ctx.snapshot().shelf), take);
    },
  };
}

export const SHELF: PanelDef = { title: (words) => words.yours.parts.shelf, build: buildShelf };
