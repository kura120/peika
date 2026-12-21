// Timers: started from the theme (`start-timer`), counted down by the theme
// from `endsAt`, stopped by `stop-timer`. When one ends it is `done` for
// DONE_KEEP_MS (the theme says so and Koro asks for attention), then it goes;
// `stop-timer` clears a done one at once. They live while Koro runs: a restart
// forgets them. One timer at a time waits, for the next end or clearing.

import { MAX_NAME, MAX_TIMERS, live, no, outside, yes, type Ask, type AskResult, type TimerItem, type TimersState } from "../contract/index";
import { deepFreeze } from "./freeze";

/** How long a timer that ended stays, ms. */
export const DONE_KEEP_MS = 60_000;

export interface HostTimers {
  state(): TimersState;
  /** An ask about timers, done; null when it is not one. */
  ask(ask: Ask): AskResult | null;
  dispose(): void;
}

const refuse = (reason: string): AskResult => ({ ok: false, reason });

export function hostTimers(now: () => number, tell: (timers: TimersState) => void, ended: (one: TimerItem) => void = () => undefined): HostTimers {
  let items: TimerItem[] = [];
  let count = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const state = (): TimersState => deepFreeze({ feed: live, items: [...items], start: items.length < MAX_TIMERS ? yes : no("There are already eight timers. Stop one first.") });

  /** When a done one goes: DONE_KEEP_MS after it ended. */
  const goesAt = (one: TimerItem): number => (one.state === "done" ? one.endsAt + DONE_KEEP_MS : one.endsAt);

  const step = (): void => {
    if (disposed) return;
    timer = null;
    const at = now();
    let changed = false;
    const done: TimerItem[] = [];
    items = items.flatMap((one) => {
      if (one.state === "running" && one.endsAt <= at) {
        changed = true;
        const over = { ...one, state: "done" as const };
        done.push(over);
        return [over];
      }
      if (one.state === "done" && goesAt(one) <= at) {
        changed = true;
        return [];
      }
      return [one];
    });
    if (changed) tell(state());
    for (const one of done) ended(one);
    arm();
  };

  /** The one timer: until the next end or clearing. */
  const arm = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (disposed || items.length === 0) return;
    const next = Math.min(...items.map(goesAt));
    timer = setTimeout(step, Math.max(0, next - now()));
  };

  return {
    state,
    ask(ask) {
      if (disposed) return null;
      switch (ask.type) {
        case "start-timer": {
          if (items.length >= MAX_TIMERS) return refuse("There are already eight timers. Stop one first.");
          const name = (ask.name ?? "").trim().slice(0, MAX_NAME);
          const at = now();
          items = [...items, { id: `timer-${++count}`, name: outside(name), endsAt: at + ask.minutes * 60_000, total: ask.minutes * 60, state: "running" }];
          arm();
          tell(state());
          return { ok: true };
        }
        case "stop-timer": {
          if (!items.some((one) => one.id === ask.id)) return refuse("That timer is not running any more.");
          items = items.filter((one) => one.id !== ask.id);
          arm();
          tell(state());
          return { ok: true };
        }
        default:
          return null;
      }
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
