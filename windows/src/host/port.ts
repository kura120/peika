// What the host reads from the app, as a small port, so a test or a development
// page can give it a fake. The real one is `real.ts`. Nothing here answers a
// request: the port can read the two tables and follow their events, and read
// and save the settings a theme draws by, and that is all.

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

/** The `plain` part of the settings: what the Plain theme keeps. */
export interface PlainSettings {
  readonly quiet: boolean;
  readonly mode: string;
  readonly motion: string;
  readonly look: string;
  /** The bar's choices the user changed, by part. */
  readonly bar: Readonly<Record<string, string>>;
  readonly shrinkAfter: number;
  readonly statusChip: string;
  readonly foldAfter: number;
}

/** What to change; everything else stays as it is, and the bar's choices are added to the ones kept. */
export interface SettingsChange {
  readonly plain?: Partial<PlainSettings>;
  /** Only ever off: turning the voice on gives the microphone, which is the user's click in Peika's window. */
  readonly voiceOff?: true;
}

export interface SettingsPort {
  /** All of Peika's settings now; null when the app did not answer. Never throws. */
  read(): Promise<unknown>;
  /** Saves a change over the settings as they are now. */
  save(change: SettingsChange): Promise<void>;
}

export interface HostPort {
  /** The table now; null when the app did not answer. Never throws. */
  sessions(): Promise<SessionsPayload | null>;
  requests(): Promise<RequestsPayload | null>;
  /** Follows an event. Resolves to the function that stops following. */
  follow(event: "kernel-sessions" | "kernel-requests" | "settings-changed", handler: (payload: unknown) => void): Promise<() => void>;
  /** Without it the quick controls, the bar's choices and the preferences are not fed. */
  readonly settings?: SettingsPort;
}
