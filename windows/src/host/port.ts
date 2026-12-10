// What the host reads from the app, as a small port, so a test or a development
// page can give it a fake. The real one is `real.ts`. Nothing here answers a
// request: the port can read the two tables and follow their events, and that
// is all.

import type { RequestInfo, SessionRow } from "../contract/index";

/** The kernel's table of sessions, as `kernel_sessions` and the event `kernel-sessions` give it. */
export interface SessionsPayload {
  readonly version: number;
  readonly revision: number;
  readonly sessions: readonly SessionRow[];
}

/** The kernel's queue of requests, as `kernel_requests` and the event `kernel-requests` give it. */
export interface RequestsPayload {
  readonly version: number;
  readonly revision: number;
  readonly requests: readonly RequestInfo[];
}

export interface HostPort {
  /** The table now; null when the app did not answer. Never throws. */
  sessions(): Promise<SessionsPayload | null>;
  requests(): Promise<RequestsPayload | null>;
  /** Follows an event. Resolves to the function that stops following. */
  follow(event: "kernel-sessions" | "kernel-requests", handler: (payload: unknown) => void): Promise<() => void>;
}
