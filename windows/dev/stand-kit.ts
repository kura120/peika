// Development pages only: what the bar preview (bar-preview.ts) and the glass
// page (glass.ts) share to drive the stand-in. A host over a stand-in that can
// also be shown a state the stand-in cannot reach by itself, and the few
// states the bar at rest is shown in.

import type { Snapshot, StandIn, ThemeHost, ThemeStreams } from "../src/contract/index";

export function div(className: string, ...children: (Node | string)[]): HTMLDivElement {
  const node = document.createElement("div");
  node.className = className;
  node.append(...children);
  return node;
}

export interface HeldHost {
  /** What the theme is mounted on: the stand-in, with `patch` and what is held laid over its snapshot. */
  readonly host: ThemeHost;
  /** Shows the theme this over the stand-in's own (a job leaving, a request the stand-in cannot add), until the next mount. */
  hold(part: Partial<Snapshot>): void;
}

/**
 * The stand-in as a theme's host. `patch` is what the theme is shown instead,
 * for a state the stand-in cannot reach; `hold` adds to it later and tells the
 * theme, the way a host with that state would.
 */
export function heldHost(stand: StandIn, options: { patch?: (snap: Snapshot) => Partial<Snapshot>; streams?: ThemeStreams } = {}): HeldHost {
  let held: Partial<Snapshot> = {};
  const listeners = new Set<(change: Partial<Snapshot>) => void>();
  const patch = options.patch;
  const host: ThemeHost = {
    version: stand.version,
    ask: stand.ask,
    find: stand.find,
    streams: options.streams ?? stand.streams,
    snapshot: (): Snapshot => {
      const now = stand.snapshot();
      return { ...now, ...(patch === undefined ? {} : patch(now)), ...held };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      const off = stand.subscribe(listener);
      return () => {
        listeners.delete(listener);
        off();
      };
    },
  };
  return {
    host,
    hold(part) {
      held = { ...held, ...part };
      for (const listener of [...listeners]) listener({});
    },
  };
}

// ------------------------------------------------------- the bar at rest

/** At rest, nobody waiting: four agents at work, as the prototype's first picture. */
export function calm(stand: StandIn): void {
  stand.controls.resolveRequest("r-1");
  stand.controls.setRequestRoom({ ...stand.snapshot().requestRoom, shown: false, count: 0 });
  stand.controls.setSessionState("s-web", "working");
  stand.controls.setSessionState("s-api", "working");
  stand.controls.addSession({ id: "s-docs", title: "docs", agent: { id: "claude-code", name: "Claude Code", color: "#D97757" }, state: "working", detail: "Writing a page" });
}

/** At rest, nobody waiting and nothing running: every session done. */
export function idle(stand: StandIn): void {
  stand.controls.resolveRequest("r-1");
  for (const id of ["s-web", "s-peika", "s-api"]) stand.controls.setSessionState(id, "done");
}

/** Nothing asks: no question, no job that needs you. */
export const settled = (snap: Snapshot): Partial<Snapshot> => ({
  jobs: { ...snap.jobs, jobs: snap.jobs.jobs.map((one) => ({ ...one, needsYou: false })) },
  questions: { ...snap.questions, questions: [] },
});

/** Settled, and hidden for a while from now. */
export const hiddenFor = (minutes: number) => (snap: Snapshot): Partial<Snapshot> => ({ ...settled(snap), prefs: { ...snap.prefs, hiddenUntil: Date.now() + minutes * 60_000 } });
