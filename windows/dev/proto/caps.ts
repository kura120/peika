// Capabilities (round 12): what Peika may do, as one list. Home's
// Capabilities card, the bar's "···" menu (its Capabilities flyout) and
// Settings → Permissions all draw from it and share one state, so a new
// capability is one more entry here: no new button, no new space. Past
// `max` rows a list folds the rest behind "+N more".

import { h } from "./dom";
import { icon, type IconName } from "./icons";

export interface CapDef {
  readonly id: string;
  readonly icon: IconName;
  readonly label: string;
  /** Its state in a line, on / off. */
  readonly on: string;
  readonly off: string;
  /** What a click does, while it is on / off (the tooltip). */
  readonly turnOff: string;
  readonly turnOn: string;
  readonly start: boolean;
}

export const CAPS = [
  { id: "screen", icon: "screen", label: "Screen", on: "Watching the Claude window", off: "Off · sees nothing", turnOff: "Stop looking at the Claude window", turnOn: "Let me see the Claude window", start: true },
  { id: "voice", icon: "voice", label: "Voice", on: "Listening for “Hey Peika”", off: "Off · not listening", turnOff: "Stop listening for “Hey Peika”", turnOn: "Listen for “Hey Peika” again", start: true },
  { id: "control", icon: "control", label: "Control", on: "Clicks and types for you", off: "Off · can’t click", turnOff: "Stop me from clicking and typing", turnOn: "Let me click and type for you", start: false },
] as const satisfies readonly CapDef[];

export type CapName = (typeof CAPS)[number]["id"];

/** "Screen · Voice on, Control off": the state in a few words (the menu's row). */
export function capSummary(get: (n: CapName) => boolean): string {
  const on = CAPS.filter((c) => get(c.id)).map((c) => c.label);
  const off = CAPS.filter((c) => !get(c.id)).map((c) => c.label);
  if (!off.length) return "All on";
  if (!on.length) return "All off";
  return `${on.join(" · ")} on, ${off.join(" · ")} off`;
}

export interface CapList {
  readonly el: HTMLElement;
  /** Redraws every row from the state. */
  sync(): void;
  /** The rows' buttons, in order (for the keys). */
  buttons(): HTMLButtonElement[];
}

/**
 * The rows: an icon well (teal while on), the name, its state in a line and a
 * switch; the whole row is the switch. `compact`: smaller, for the menu.
 */
export function capList(o: { get(n: CapName): boolean; set(n: CapName, on: boolean): void; max?: number; compact?: boolean }): CapList {
  const max = o.max ?? Infinity;
  let open = false;
  const el = h("div", { class: `cap-list${o.compact ? " compact" : ""}`, role: "group", "aria-label": "Capabilities" });
  const rows = CAPS.map((c) => {
    const st = h("span", { class: "m11 cap-st" });
    const b = h(
      "button",
      { class: "cap-row", type: "button", role: "switch" },
      h("i", { class: "well" }, icon(c.icon)),
      h("span", { class: "cap-txt" }, h("span", { class: "sb13 c1" }, c.label), st),
      h("i", { class: "switch" }, h("i")),
    );
    b.addEventListener("click", () => o.set(c.id, !o.get(c.id)));
    return { c, b, st };
  });
  const more = h("button", { class: "cap-more m12 c2", type: "button" });
  more.addEventListener("click", () => {
    open = !open;
    sync();
  });
  el.append(...rows.map((r) => r.b), more);
  function sync(): void {
    rows.forEach(({ c, b, st }, i) => {
      const v = o.get(c.id);
      b.classList.toggle("on", v);
      b.setAttribute("aria-checked", String(v));
      st.textContent = v ? c.on : c.off;
      b.dataset.tip = v ? c.turnOff : c.turnOn;
      b.setAttribute("aria-label", `${c.label}: ${v ? c.on : c.off}`);
      b.hidden = !open && i >= max;
    });
    const extra = rows.length - max;
    more.hidden = extra <= 0;
    more.textContent = open ? "Show fewer" : `+${extra} more`;
  }
  sync();
  return { el, sync, buttons: () => rows.filter((r) => !r.b.hidden).map((r) => r.b) };
}
