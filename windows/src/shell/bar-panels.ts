// The one panel at a time: a registry from a part to its title and body, and
// the frame every panel sits in (a plate under its item: not modal, with a
// title and a close button; the body exists only while the panel is open).
// The ask panel has no title bar: its field is at the top.

import { h, type PanelContext, type PanelDef, type PanelPart, type PanelView } from "./bar-dom";
import { closeIcon } from "./bar-icons";
import { ASK } from "./bar-panel-ask";
import { HAPPENED } from "./bar-panel-happened";
import { LIGHTS } from "./bar-panel-lights";
import { MUSIC } from "./bar-panel-music";
import { QUICK } from "./bar-panel-quick";
import { RUNNING } from "./bar-panel-running";
import { SHELF } from "./bar-panel-shelf";
import { TIMERS } from "./bar-panel-timers";
import { TODAY } from "./bar-panel-today";
import { USAGE } from "./bar-panel-usage";
import { WHO } from "./bar-panel-who";
import { YOURS } from "./bar-panel-yours";
import { display } from "./enamel-parts";

export const REGISTRY: Readonly<Record<PanelPart, PanelDef>> = {
  running: RUNNING,
  who: WHO,
  lights: LIGHTS,
  bar: YOURS,
  ask: ASK,
  music: MUSIC,
  timers: TIMERS,
  usage: USAGE,
  today: TODAY,
  happened: HAPPENED,
  shelf: SHELF,
  quick: QUICK,
};

export interface Frame {
  readonly part: PanelPart;
  readonly node: HTMLElement;
  readonly view: PanelView;
  /** The panel had something to show; losing it all closes it. */
  hadData: boolean;
}

/** Builds the dialog for a part. The caller inserts it, places it and owns its disposer. */
export function buildFrame(part: PanelPart, id: string, ctx: PanelContext): Frame {
  const def = REGISTRY[part];
  const title = def.title(ctx.words);
  const node = h("section", "pk-plate pk-bar-panel");
  if (part === "ask") node.classList.add("pk-bar-panel-ask");
  node.id = id;
  node.setAttribute("role", "dialog");
  node.setAttribute("aria-label", title);
  const view = def.build(ctx);
  if (def.bare === true) {
    node.append(h("div", "pk-bar-panel-body", view.node));
  } else {
    const close = h("button", "pk-bar-close");
    close.type = "button";
    close.setAttribute("aria-label", ctx.words.close);
    close.append(closeIcon("pk-bar-close-icon"));
    ctx.own.listen(close, "click", () => ctx.close());
    node.append(h("div", "pk-bar-panel-head", display("h2", title, "normal"), close), h("div", "pk-bar-panel-body", view.node));
  }
  view.attach?.(node);
  return { part, node, view, hadData: view.hasData() };
}
