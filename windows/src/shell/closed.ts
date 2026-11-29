// State 1 of the island: closed. Three forms, picked from the snapshot. The
// helpers at the top are shared by the request and open states.

import type { Snapshot, WaitingItem } from "../contract/index";
import { smallDot } from "./controls";
import { dot, type DotState } from "./dot";
import type { Words } from "./words";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** An agent's colour is data: only a plain hex colour is used, anything else falls back. */
export function safeColor(value: string): string {
  return /^#[0-9a-fA-F]{3,8}$/.test(value) ? value : "var(--text-muted)";
}

/** The dot cropped to its disc, so `px` is the disc's width and a ring spills into the padding. */
export function sizedDot(state: DotState, px = 10): SVGSVGElement {
  const svg = dot(state);
  svg.setAttribute("viewBox", "26 16 12 12");
  svg.setAttribute("width", String(px));
  svg.setAttribute("height", String(px));
  svg.setAttribute("class", `${svg.getAttribute("class") ?? ""} pk-dot-island`.trim());
  return svg;
}

export const needsYou = (snapshot: Snapshot): boolean => snapshot.sessions.some((row) => row.state === "needs-you");

export const islandDotState = (snapshot: Snapshot): DotState => (needsYou(snapshot) ? "needsYou" : "resting");

/** The button that opens the island, in one of its three forms. */
export function drawClosed(snapshot: Snapshot, finished: WaitingItem | null, onOpen: () => void, words: Words["island"]): HTMLButtonElement {
  const working = snapshot.sessions.filter((row) => row.state === "working");
  const form = finished ? "finished" : working.length > 0 ? "working" : "quiet";
  const node = el("button", `pk-island-hit pk-closed pk-closed-${form}`);
  node.type = "button";
  node.addEventListener("click", onOpen);
  node.append(el("span", "pk-hidden", words.openIsland), sizedDot(islandDotState(snapshot)));

  if (finished) {
    node.append(el("span", "pk-closed-text", finished.text));
  } else if (working.length > 0) {
    const row = el("span", "pk-closed-agents");
    for (const session of working) {
      const mark = smallDot("closed");
      mark.style.background = safeColor(session.agent.color);
      row.append(mark);
    }
    row.append(el("span", "pk-hidden", `${working.length} ${words.working.toLowerCase()}`));
    node.append(row);
  }
  return node;
}
