// Capabilities: what Koro may do, as one list drawn from the snapshot's
// lights (see, hear, act). The "···" menu's row and its flyout read it, and a
// later Home card can too, so a new capability is one more entry here. A
// switch only asks: turning a light back on is confirmed in Koro's own
// window, so the switch shows what the snapshot says, never what was pressed.

import type { LightId, Snapshot, ThemeHost } from "../contract/index";
import { h } from "./bar-dom";
import type { Disposer } from "./dispose";
import { restIcon, type RestIcon } from "./rest-icons";
import { fill } from "./locale";
import { setTip } from "./tip";
import type { Words } from "./words";

export interface CapDef {
  readonly id: LightId;
  readonly icon: RestIcon;
}

export const CAPS: readonly CapDef[] = [
  { id: "see", icon: "screen" },
  { id: "hear", icon: "voice" },
  { id: "act", icon: "control" },
];

/** On, off, or not available (with the words that say why). */
export type CapState = { readonly kind: "on" } | { readonly kind: "off" } | { readonly kind: "unavailable"; readonly why: string };

export function capState(snap: Pick<Snapshot, "lights">, id: LightId): CapState {
  const light = snap.lights.lights.find((one) => one.id === id);
  if (snap.lights.feed.state !== "live") return { kind: "unavailable", why: snap.lights.feed.words.text };
  if (!light) return { kind: "unavailable", why: "" };
  if (light.feed.state !== "live") return { kind: "unavailable", why: light.feed.words.text };
  if (light.state === "unknown") return { kind: "unavailable", why: "" };
  // Only dictation has the microphone: the voice switch is off.
  if (id === "hear" && light.state === "in-use" && !light.turnOff.ok) return { kind: "off" };
  return light.state === "off-by-you" ? { kind: "off" } : { kind: "on" };
}

/** "Screen · Voice on, Control off": the state in a few words. Unavailable ones count as off. */
export function capSummary(snap: Pick<Snapshot, "lights">, words: Words["bar"]["rest"]["caps"]): string {
  const on = CAPS.filter((c) => capState(snap, c.id).kind === "on").map((c) => words[c.id].name);
  const off = CAPS.filter((c) => capState(snap, c.id).kind !== "on").map((c) => words[c.id].name);
  if (off.length === 0) return words.allOn;
  if (on.length === 0) return words.allOff;
  return fill(words.summary, { on: on.join(" · "), off: off.join(" · ") });
}

/** The Voice row's line where "on" or "off" would not be true: the microphone is closed, or dictation has it. */
function micLine(snap: Pick<Snapshot, "lights">, words: Words["bar"]["rest"]["caps"]["hear"]): string | null {
  const light = snap.lights.lights.find((one) => one.id === "hear");
  if (snap.lights.feed.state !== "live" || !light) return null;
  if (light.state === "idle") return words.idle;
  if (!light.uses.some((use) => use.id === "dictation")) return null;
  return light.turnOff.ok ? words.dictating : words.dictatingOff;
}

/** One capability's state in a line: what it does now, or why it cannot. */
export function capLine(snap: Pick<Snapshot, "lights">, id: LightId, words: Words["bar"]["rest"]["caps"]): string {
  const state = capState(snap, id);
  if (state.kind === "unavailable" && state.why !== "") return state.why;
  return (id === "hear" ? micLine(snap, words.hear) : null) ?? (state.kind === "on" ? words[id].on : words[id].off);
}

export interface CapList {
  readonly node: HTMLElement;
  /** Redraws every row from the snapshot. */
  sync(snap: Pick<Snapshot, "lights">): void;
  /** The rows that can be pressed, in order (for the keys). */
  buttons(): HTMLButtonElement[];
}

/** The rows: an icon well (the accent while on), the name, its state in a line and a switch; the whole row is the switch. */
export function capList(own: Disposer, ask: ThemeHost["ask"], words: Words["bar"]["rest"]["caps"]): CapList {
  const node = h("div", "pk-caps");
  node.setAttribute("role", "group");
  const rows = CAPS.map((c) => {
    const state = h("span", "pk-caps-state");
    const name = h("span", "pk-caps-name", words[c.id].name);
    const button = h("button", "pk-caps-row", h("i", "pk-caps-well", restIcon(c.icon)), h("span", "pk-caps-text", name, state), h("i", "pk-switch", h("i")));
    button.type = "button";
    button.setAttribute("role", "switch");
    let on = false;
    own.listen(button, "click", () => {
      if (button.getAttribute("aria-disabled") === "true") return;
      void ask({ type: "set-light", light: c.id, on: !on }).catch(() => undefined);
    });
    const sync = (snap: Pick<Snapshot, "lights">): void => {
      const s = capState(snap, c.id);
      on = s.kind === "on";
      const w = words[c.id];
      button.dataset["on"] = String(on);
      button.setAttribute("aria-checked", String(on));
      state.textContent = (c.id === "hear" ? micLine(snap, words.hear) : null) ?? (on ? w.on : w.off);
      if (s.kind === "unavailable") {
        button.setAttribute("aria-disabled", "true");
        setTip(button, s.why === "" ? `${w.name}: ${w.off}` : s.why, false);
        button.setAttribute("aria-label", `${w.name}: ${w.off}`);
      } else {
        button.removeAttribute("aria-disabled");
        setTip(button, on ? w.turnOff : w.turnOn, false);
        button.setAttribute("aria-label", `${w.name}: ${on ? w.on : w.off}`);
      }
    };
    return { button, sync };
  });
  node.append(...rows.map((r) => r.button));
  return {
    node,
    sync: (snap) => rows.forEach((r) => r.sync(snap)),
    buttons: () => rows.map((r) => r.button),
  };
}
