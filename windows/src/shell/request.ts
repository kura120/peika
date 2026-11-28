// State 2 of the island: a request waits. The theme is told only that one
// exists and one line about it. Peika's own window draws the request and its
// buttons, so this row has nothing to press.

import type { RequestInfo, SessionRow } from "../contract/index";
import { el, sizedDot } from "./closed";

/** The line starts with the session's name ("web"); the agent's name is the fallback. */
export function drawRequest(request: RequestInfo, sessions: readonly SessionRow[]): HTMLElement {
  const from = sessions.find((row) => row.id === request.sessionId)?.title ?? request.from;
  const node = el("div", "pk-request");
  node.setAttribute("role", "status");
  node.append(sizedDot("needsYou"), el("span", "pk-request-text", `${from} · ${request.summary}`));
  return node;
}
