// What a page shows while an ask that needs the user's click is out: pending,
// waiting for the click in Peika's window, or refused. The page never changes
// a value itself; a note ends when the snapshot's value is no longer the one
// it was asked from, or after 60 seconds (one timer, owned by the page).

import type { Ask, AskResult } from "../contract/index";
import type { Disposer } from "./dispose";

/** How long "Waiting for your click" stays if the snapshot does not change. */
export const WAITING_MS = 60_000;

export type AskState<V> = { kind: "pending" } | { kind: "waiting"; from: V } | { kind: "failed"; reason: string };

export interface AskTracker<V> {
  get(key: string): AskState<V> | undefined;
  /** Sends `ask` for the row `key`, whose value now is `from`. `focusKey` is the control to give focus back to. */
  start(key: string, from: V, ask: Ask, focusKey: string): void;
  /** Ends the waiting note of every row whose value is no longer the one it was asked from. */
  settle(valueOf: (key: string) => V): void;
}

export function createAskTracker<V>(
  ask: (ask: Ask) => Promise<AskResult>,
  own: Disposer,
  failedText: string,
  draw: (focusKey?: string) => void,
): AskTracker<V> {
  const states = new Map<string, AskState<V>>();
  const timers = new Map<string, () => void>();

  const forget = (key: string): void => {
    states.delete(key);
    timers.get(key)?.();
    timers.delete(key);
  };

  return {
    get: (key) => states.get(key),
    start(key, from, request, focusKey) {
      if (states.get(key)?.kind === "pending") return;
      forget(key);
      states.set(key, { kind: "pending" });
      draw(focusKey);
      const done = (next: AskState<V> | null): void => {
        if (own.disposed) return;
        forget(key);
        if (next) states.set(key, next);
        if (next?.kind === "waiting") {
          timers.set(key, own.timeout(() => { timers.delete(key); states.delete(key); draw(); }, WAITING_MS));
        }
        draw(focusKey);
      };
      ask(request).then(
        (result) => done(!result.ok ? { kind: "failed", reason: result.reason } : result.waitingForClick ? { kind: "waiting", from } : null),
        () => done({ kind: "failed", reason: failedText }),
      );
    },
    settle(valueOf) {
      for (const [key, state] of [...states]) if (state.kind === "waiting" && valueOf(key) !== state.from) forget(key);
    },
  };
}

/**
 * Which control gets focus after a rebuild. The one that had it; or the one
 * clicked (`focusKey`) only if focus is on nothing, or in that same row (the
 * keys of a row share the part before the last colon), so a user who moved on
 * is left where they are.
 */
export function focusAfterRebuild(keyed: ReadonlyMap<string, HTMLElement>, focusKey?: string): string | null {
  const active = (document as { activeElement?: Element | null }).activeElement ?? null;
  let had: string | null = null;
  if (active) for (const [k, v] of keyed) if (v === active) had = k;
  const rowKey = focusKey?.slice(0, focusKey.lastIndexOf(":"));
  if (had) return rowKey && focusKey && had.startsWith(`${rowKey}:`) ? focusKey : had;
  if (focusKey && (!active || active === document.body)) return focusKey;
  return null;
}
