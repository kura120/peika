// What they can touch: the three lights (Seeing, Hearing, Acting), who uses
// each and what for, a Stop for one use, and one button to turn a light off or
// back on. The state follows the snapshot, never the press; turning a light on
// gives access again, so it is only proposed and waits for Peika's window.

import type { Light, LightUse } from "../contract/index";
import { actionWith, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { clockTime, rosetteFor } from "./bar-model";
import { fill } from "./locale";
import { display, light as lightBlock } from "./enamel-parts";
import { rosette } from "./enamel-rosette";

export function buildLights(ctx: PanelContext): PanelView {
  const words = ctx.words.lights;
  const memory = ctx.memory;
  const body = h("div", "pk-bar-lights-panel");
  body.setAttribute("tabindex", "-1");
  let here: HTMLElement | undefined;

  const useRow = (lightId: Light["id"], use: LightUse, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement => {
    const key = `use:${lightId}:${use.id}`;
    const row = h(
      "div",
      "pk-bar-row",
      rosette(rosetteFor(use.who.id)),
      h(
        "span",
        "pk-bar-copy",
        labelNode(use.who.name, "pk-bar-strong"),
        labelNode(use.what, "pk-bar-muted"),
        h("span", "pk-bar-muted", fill(words.since, { time: clockTime(use.since, ctx.locale) })),
      ),
      reg(
        key,
        actionWith([ctx.words.stop], {
          disabled: !use.stop.ok || memory.pending.has(key),
          ...(use.stop.ok ? {} : { title: use.stop.reason.text }),
          onClick: () => send(ctx, key, { type: "stop-use", light: lightId, useId: use.id }, render),
        }),
      ),
    );
    if (memory.failed.has(key)) row.append(h("p", "pk-bar-status", ctx.words.failed));
    return row;
  };

  const lightSection = (one: Light, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement => {
    const name = words.names[one.id];
    const state = words.states[one.state];
    const section = h("section", "pk-bar-light-section");
    if (ctx.arg === one.id) {
      section.classList.add("is-here");
      here = section;
    }
    section.append(
      h(
        "div",
        "pk-bar-row",
        lightBlock(one.id, one.state === "in-use", fill(words.label, { light: name, state })),
        h("span", "pk-bar-copy", display("h3", name, "normal"), h("span", "pk-bar-muted", state)),
      ),
    );
    if (one.feed.state === "unavailable") {
      section.append(labelNode(one.feed.words, "pk-bar-muted"));
      return section;
    }
    for (const use of one.uses) section.append(useRow(one.id, use, reg));
    const key = `light:${one.id}`;
    const proposed = memory.proposed.has(key);
    const turnOn = one.state === "off-by-you";
    if (turnOn || (one.turnOff.ok && one.state !== "unknown")) {
      const foot = h("div", "pk-bar-foot");
      foot.append(
        reg(
          key,
          actionWith([turnOn ? words.turnOn : words.turnOff], {
            disabled: memory.pending.has(key) || proposed,
            onClick: () =>
              send(ctx, key, { type: "set-light", light: one.id, on: turnOn }, render, () => {
                if (turnOn) memory.proposed.set(key, []);
              }),
          }),
        ),
      );
      if (proposed) foot.append(h("p", "pk-bar-status", ctx.words.running.confirm));
      else if (memory.failed.has(key)) foot.append(h("p", "pk-bar-status", ctx.words.failed));
      section.append(foot);
    }
    return section;
  };

  const render = keyedRender(
    body,
    (reg) => {
      const snap = ctx.snapshot().lights;
      here = undefined;
      for (const one of snap.lights) {
        const key = `light:${one.id}`;
        if (memory.proposed.has(key) && one.state !== "off-by-you") memory.proposed.delete(key);
      }
      if (snap.feed.state === "unavailable") return [labelNode(snap.feed.words, "pk-bar-muted")];
      return snap.lights.map((one) => lightSection(one, reg));
    },
    () => body.focus(),
  );
  render();
  here?.scrollIntoView?.({ block: "nearest" });
  return {
    node: body,
    refresh: render,
    hasData() {
      const snap = ctx.snapshot().lights;
      return snap.feed.state === "unavailable" || snap.lights.some((one) => one.state === "in-use" || one.state === "off-by-you");
    },
    formOpen: () => false,
    closeForm() {},
  };
}

export const LIGHTS: PanelDef = { title: (words) => words.lights.title, build: buildLights };
