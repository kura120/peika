// State 2 of the island: a request waits. The theme is told only that one
// exists and one line about it. Peika's own window draws the request and its
// buttons; this row only lets the user open the island.

import type { RequestInfo, SessionRow } from "../contract/index";
import { bdi, el, sizedDot } from "./closed";
import type { Words } from "./words";

/**
 * The line starts with the session's name ("web"); the agent's name is the fallback.
 * The row's only button opens the island; it never answers the request. The
 * summary is read out through its own status element.
 */
export function drawRequest(request: RequestInfo, sessions: readonly SessionRow[], onOpen: () => void, words: Words["island"]): HTMLElement {
  const from = sessions.find((row) => row.id === request.sessionId)?.title ?? request.from;
  const line = (): (Node | string)[] => [bdi(from), " · ", bdi(request.summary)];
  const hit = el("button", "pk-island-hit pk-request");
  hit.type = "button";
  hit.addEventListener("click", onOpen);
  const visible = el("span", "pk-request-text");
  visible.append(...line());
  visible.setAttribute("aria-hidden", "true");
  hit.append(el("span", "pk-hidden", words.openIsland), sizedDot("needsYou"), visible);
  const status = el("span", "pk-hidden");
  status.append(...line());
  status.setAttribute("role", "status");
  const wrap = el("div", "pk-request-wrap");
  wrap.append(hit, status);
  return wrap;
}
