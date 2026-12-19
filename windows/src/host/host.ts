// The real `ThemeHost`. It keeps one frozen `Snapshot`, reads the two tables of
// the kernel once, then follows their events; it never polls. A table whose
// revision is not above the last one seen is ignored. What it tells
// `subscribe` is at most `MAX_CHANGES_PER_SECOND` times a second; the one timer
// it may hold exists only while a change waits for its turn, and `dispose`
// stops it, and every listener, for good.

import {
  CONTRACT_VERSION,
  MAX_CHANGES_PER_SECOND,
  createRateLimit,
  ours,
  type RequestInfo,
  type SessionRow,
  type Snapshot,
  type ThemeHost,
  type WaitingItem,
} from "../contract/index";
import { unfedAreas } from "./areas";
import { answerAsk } from "./asks";
import { driveAsk, type WindowDrive } from "./drive";
import { deepFreeze } from "./freeze";
import type { HostPort } from "./port";
import { readRequests, readSessions, revisionOf, tableOf } from "./rows";
import { nextWaiting } from "./waiting";

export interface HostOptions {
  /** The clock, in ms since 1970, for the rate limit; the real one without it. */
  readonly now?: () => number;
  /** What drives the theme's own window (show, hide, Peika's window, the geometry); without it those asks are refused. */
  readonly window?: WindowDrive;
}

export interface PeikaHost extends ThemeHost {
  /** Resolves when the first reading is in, or the app did not answer. Never rejects. */
  ready(): Promise<void>;
  /** Stops following and stops the timer. Safe to call twice. */
  dispose(): void;
}

type Listener = (change: Partial<Snapshot>) => void;

const NOOP = (): void => {};

export function createHost(port: HostPort, options: HostOptions = {}): PeikaHost {
  const now = options.now ?? Date.now;
  const allowed = createRateLimit(MAX_CHANGES_PER_SECOND, now);
  const gap = Math.ceil(1000 / MAX_CHANGES_PER_SECOND);
  const unfed = unfedAreas();

  let sessions: readonly SessionRow[] = deepFreeze([]);
  let requests: readonly RequestInfo[] = deepFreeze([]);
  let waiting: readonly WaitingItem[] = deepFreeze([]);
  /** The table as first and last read; null until a table has come. */
  let known: readonly SessionRow[] | null = null;
  const seen = { sessions: Number.NEGATIVE_INFINITY, requests: Number.NEGATIVE_INFINITY };

  const build = (): Snapshot => deepFreeze({ version: CONTRACT_VERSION, sessions, requests, waiting, ...unfed });
  let snap = build();

  const listeners = new Set<Listener>();
  let pending: { sessions?: readonly SessionRow[]; requests?: readonly RequestInfo[]; waiting?: readonly WaitingItem[] } = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const unfollow: (() => void)[] = [];

  const flush = (): void => {
    const change = deepFreeze({ ...pending }) as Partial<Snapshot>;
    pending = {};
    for (const listener of [...listeners]) {
      try {
        listener(change);
      } catch {
        // A theme's own mistake is not the host's; the others still hear.
      }
    }
  };

  const wait = (): void => {
    timer = setTimeout(() => {
      timer = null;
      if (disposed || Object.keys(pending).length === 0) return;
      if (allowed()) flush();
      else wait();
    }, gap);
  };

  const changed = (): void => {
    if (disposed || timer !== null || Object.keys(pending).length === 0) return;
    // Nobody listens: `snapshot()` is current, and nothing is held back or timed.
    if (listeners.size === 0) {
      pending = {};
      return;
    }
    if (allowed()) flush();
    else wait();
  };

  const sameIds = (left: readonly WaitingItem[], right: readonly WaitingItem[]): boolean =>
    left.length === right.length && left.every((one, at) => one.id === right[at]?.id);

  const take = (kind: "sessions" | "requests", payload: unknown): void => {
    if (disposed) return;
    const revision = revisionOf(payload);
    if (revision === null || revision <= seen[kind]) return;
    const list = tableOf(payload, kind);
    if (!Array.isArray(list)) return;
    seen[kind] = revision;
    if (kind === "sessions") {
      const rows = deepFreeze(readSessions(list));
      const next = deepFreeze([...nextWaiting(known, rows, waiting)]);
      known = rows;
      sessions = rows;
      pending.sessions = rows;
      if (!sameIds(waiting, next)) {
        waiting = next;
        pending.waiting = next;
      }
    } else {
      requests = deepFreeze(readRequests(list));
      pending.requests = requests;
    }
    snap = build();
    changed();
  };

  const follow = async (event: "kernel-sessions" | "kernel-requests"): Promise<void> => {
    try {
      const stop = await port.follow(event, (payload) => take(event === "kernel-sessions" ? "sessions" : "requests", payload));
      if (disposed) stop();
      else unfollow.push(stop);
    } catch {
      // Nothing to follow: the table stays as it is.
    }
  };

  const read = async (): Promise<void> => {
    const [fromSessions, fromRequests] = await Promise.all([
      port.sessions().catch(() => null),
      port.requests().catch(() => null),
    ]);
    take("sessions", fromSessions);
    take("requests", fromRequests);
  };

  // Listen first, then read, so nothing between the two is missed; the revision sorts out the order.
  const started = Promise.all([follow("kernel-sessions"), follow("kernel-requests")]).then(read).then(
    () => {},
    () => {},
  );

  return {
    version: CONTRACT_VERSION,
    snapshot: () => snap,
    subscribe(listener) {
      if (typeof listener !== "function" || disposed) return NOOP;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ask: async (ask) => {
      const drive = options.window;
      const driven = drive && !disposed ? await driveAsk(drive, ask) : null;
      return driven ?? answerAsk(ask);
    },
    find: async () => ({ ok: false, reason: ours("Searching is not built yet.") }),
    streams: { voiceLevel: () => NOOP, cursor: () => NOOP },
    ready: () => started,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = {};
      listeners.clear();
      for (const stop of unfollow.splice(0)) {
        try {
          stop();
        } catch {
          // Already gone.
        }
      }
    },
  };
}
