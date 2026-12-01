// Timers: each with its name, the time left and Stop (Remove when it is done),
// and a form to start one. The theme never decides a timer is done: it shows
// what the snapshot says and holds 0:00 until the snapshot changes. The time
// left is rewritten once a second through the bar's one ticker, only while a
// timer is running and this panel is open.

import type { TimerItem } from "../contract/index";
import { MAX_NAME, MAX_TIMERS } from "../contract/index";
import { actionWith, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { anyRunning, cutName, formatLeft, parseMinutes } from "./bar-model";

/** One timer: its name, the time left (a text node the ticker rewrites, added to `counters`) and Stop, or Remove when it is done. */
export function timerRow(
  ctx: PanelContext,
  item: TimerItem,
  reg: <T extends HTMLElement>(key: string, node: T) => T,
  render: () => void,
  counters: { readonly node: Text; readonly endsAt: number }[],
): HTMLElement {
  const memory = ctx.memory;
  const key = `stop-timer:${item.id}`;
  const done = item.state === "done";
  const copy = h("span", "pk-bar-copy", labelNode(item.name, "pk-bar-strong"));
  const line = h("div", "pk-bar-row", copy);
  if (done) {
    line.append(h("span", "pk-bar-time", ctx.words.items.done));
  } else if (item.state === "running") {
    const text = document.createTextNode(formatLeft(item.endsAt, ctx.now()));
    counters.push({ node: text, endsAt: item.endsAt });
    line.append(h("span", "pk-bar-time", text));
  }
  line.append(
    reg(
      key,
      actionWith([done ? ctx.words.remove : ctx.words.stop], {
        disabled: memory.pending.has(key),
        onClick: () => send(ctx, key, { type: "stop-timer", id: item.id }, render),
      }),
    ),
  );
  if (memory.failed.has(key)) line.append(h("p", "pk-bar-status", ctx.words.failed));
  return line;
}

export function buildTimers(ctx: PanelContext): PanelView {
  const words = ctx.words.timers;
  const memory = ctx.memory;
  const body = h("div", "pk-bar-timers");
  body.setAttribute("tabindex", "-1");
  const minutes = h("input", "pk-bar-field pk-bar-minutes");
  minutes.type = "text";
  minutes.value = "";
  minutes.setAttribute("inputmode", "numeric");
  minutes.maxLength = 5;
  minutes.setAttribute("aria-label", words.minutes);
  const name = h("input", "pk-bar-field");
  name.type = "text";
  name.value = "";
  name.maxLength = MAX_NAME;
  name.setAttribute("aria-label", words.name);
  let invalid = false;
  /** The countdown text nodes of the last drawing, each with when it ends. */
  let counters: { readonly node: Text; readonly endsAt: number }[] = [];
  let release: (() => void) | null = null;

  const update = (now: number): void => {
    for (const one of counters) one.node.data = formatLeft(one.endsAt, now);
  };
  const sync = (): void => {
    const timers = ctx.snapshot().timers;
    const want = timers.feed.state === "live" && anyRunning(timers.items);
    if (want && release === null) release = ctx.retain(update);
    else if (!want && release !== null) {
      release();
      release = null;
    }
  };
  ctx.own.add(() => {
    release?.();
    release = null;
  });

  const startKey = "start-timer";
  const press = (): void => {
    if (memory.pending.has(startKey)) return;
    const count = parseMinutes(minutes.value);
    if (count === null) {
      invalid = true;
      render();
      return;
    }
    invalid = false;
    const label = cutName(name.value);
    send(ctx, startKey, { type: "start-timer", minutes: count, ...(label === undefined ? {} : { name: label }) }, render, () => {
      minutes.value = "";
      name.value = "";
    });
  };
  for (const field of [minutes, name]) {
    ctx.own.listen(field, "input", () => {
      if (!invalid) return;
      invalid = false;
      render();
    });
    ctx.own.listen(field, "keydown", (event) => {
      if ((event as KeyboardEvent).key !== "Enter" || (event as KeyboardEvent).isComposing) return;
      event.preventDefault();
      press();
    });
  }

  const row = (item: TimerItem, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement => timerRow(ctx, item, reg, () => render(), counters);

  const render = keyedRender(
    body,
    (reg) => {
      const timers = ctx.snapshot().timers;
      counters = [];
      if (timers.feed.state === "unavailable") return [labelNode(timers.feed.words, "pk-bar-muted")];
      const out: (Node | string)[] = [];
      for (const item of timers.items.slice(0, MAX_TIMERS)) out.push(row(item, reg));
      const full = timers.items.length >= MAX_TIMERS;
      const form = h(
        "div",
        "pk-bar-form",
        h("label", "pk-bar-labelled", h("span", "pk-bar-muted", words.minutes), reg("minutes", minutes)),
        h("label", "pk-bar-labelled pk-bar-grow", h("span", "pk-bar-muted", words.name), reg("name", name)),
        reg(
          "start",
          actionWith([words.start], {
            disabled: !timers.start.ok || full || memory.pending.has(startKey),
            ...(timers.start.ok ? {} : { title: timers.start.reason.text }),
            onClick: press,
          }),
        ),
      );
      out.push(form);
      const note = invalid ? words.range : full ? words.full : memory.failed.has(startKey) ? ctx.words.failed : null;
      if (note) {
        const status = h("p", "pk-bar-status", note);
        status.setAttribute("role", "status");
        out.push(status);
      }
      if (!timers.start.ok) out.push(labelNode(timers.start.reason, "pk-bar-muted"));
      return out;
    },
    () => body.focus(),
  );
  const draw = (): void => {
    render();
    sync();
  };
  draw();
  return {
    node: body,
    refresh: draw,
    hasData: () => true,
    formOpen: () => minutes.value !== "" || name.value !== "" || invalid,
    closeForm() {
      minutes.value = "";
      name.value = "";
      invalid = false;
      draw();
      body.focus();
    },
  };
}

export const TIMERS: PanelDef = { title: (words) => words.yours.parts.timers, build: buildTimers };
