// Plan used: one row per meter with its label, a bar, the words "{n}% used"
// and, when it is known, when it resets. From 90 % the end of the bar carries
// a hollow mark in the need colour, so the warning is a shape and not only a
// colour. A feed that is down shows its words, never a zero.

import type { UsageMeter } from "../contract/index";
import { MAX_METERS } from "../contract/index";
import { h, keyedRender, labelNode, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { formatClock } from "./bar-model";
import { fill } from "./locale";

export const percentOf = (meter: Pick<UsageMeter, "usedPercent">): number => Math.max(0, Math.min(100, Math.round(meter.usedPercent)));

export function buildUsage(ctx: PanelContext): PanelView {
  const words = ctx.words.usage;
  const body = h("div", "pk-bar-usage");
  body.setAttribute("tabindex", "-1");

  const row = (meter: UsageMeter): HTMLElement => {
    const n = percentOf(meter);
    const track = h("div", "pk-bar-meter");
    track.setAttribute("role", "meter");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(n));
    track.setAttribute("aria-label", meter.label.text);
    const bar = h("div", "pk-bar-meter-fill");
    bar.style.width = `${n}%`;
    track.append(bar);
    if (n >= 90) track.append(h("span", "pk-bar-need pk-bar-meter-mark"));
    const facts = h("div", "pk-bar-meter-facts", h("span", "", fill(words.used, { n })));
    if (meter.resetsAt !== null) facts.append(h("span", "pk-bar-muted", fill(words.resets, { time: formatClock(meter.resetsAt, ctx.now(), ctx.locale) })));
    return h("div", "pk-bar-meter-row", labelNode(meter.label, "pk-bar-strong"), track, facts);
  };

  const render = keyedRender(
    body,
    () => {
      const usage = ctx.snapshot().usage;
      if (usage.feed.state === "unavailable") return [labelNode(usage.feed.words, "pk-bar-muted")];
      if (usage.meters.length === 0) return [h("p", "pk-bar-muted", words.none)];
      return usage.meters.slice(0, MAX_METERS).map(row);
    },
    () => body.focus(),
  );
  render();
  return { node: body, refresh: render, hasData: () => true, formOpen: () => false, closeForm() {} };
}

export const USAGE: PanelDef = { title: (words) => words.yours.parts.usage, build: buildUsage };
