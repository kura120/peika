// The moments of light: what happened between two snapshots, as a list. Pure:
// no DOM, no clock, no random, and the snapshots are only read. The player
// (bar-moments-play.ts) draws them. A moment is drawn from what the snapshot
// shows and from nothing else: a feed that is not live never makes one, since
// a feed going away is not a job finishing.

import type { Feed, Snapshot } from "../contract/index";

export type MomentKind = "start" | "open" | "home" | "request" | "answer" | "finish" | "timer" | "quiet";

export interface Moment {
  readonly kind: MomentKind;
  /** The row, job or timer it is about, when it is about one. */
  readonly target?: string;
}

export interface MomentFlags {
  /** The first snapshot since the bar was mounted. */
  readonly first: boolean;
  /** Jobs the user stopped here: when one leaves it is "stopped", not "finished". */
  readonly stopped?: ReadonlySet<string>;
}

const live = (feed: Feed): boolean => feed.state === "live";

/**
 * `prev === null` is the first snapshot after mount: the start-up, alone.
 * `open` and `home` are never read from a snapshot: the shell asks for them.
 */
export function moments(prev: Snapshot | null, next: Snapshot, flags: MomentFlags): Moment[] {
  if (prev === null) return flags.first ? [{ kind: "start" }] : [];
  const out: Moment[] = [];

  if (live(prev.requestRoom.feed) && live(next.requestRoom.feed) && next.requestRoom.count > prev.requestRoom.count) out.push({ kind: "request" });

  // An answer lands: a question leaves, a stop the snapshot confirms, an undo that went through.
  if (live(prev.questions.feed) && live(next.questions.feed)) {
    const left = new Set(next.questions.questions.map((one) => one.id));
    for (const one of prev.questions.questions) if (!left.has(one.id)) out.push({ kind: "answer", target: one.id });
  }
  if (live(prev.jobs.feed) && live(next.jobs.feed)) {
    const here = new Set(next.jobs.jobs.map((one) => one.id));
    for (const job of prev.jobs.jobs) {
      if (here.has(job.id)) continue;
      const stopped = job.state === "stopping" || flags.stopped?.has(job.id) === true;
      if (stopped) out.push({ kind: "answer", target: job.id });
      else if (job.kind === "agent" && job.state !== "unknown") out.push({ kind: "finish", target: job.id });
    }
  }
  if (live(prev.happened.feed) && live(next.happened.feed)) {
    const before = new Map(prev.happened.items.map((one) => [one.id, one.undo.state] as const));
    for (const one of next.happened.items) {
      const was = before.get(one.id);
      if (one.undo.state === "undone" && was !== undefined && was !== "undone") out.push({ kind: "answer", target: one.id });
    }
  }

  if (live(prev.timers.feed) && live(next.timers.feed)) {
    const before = new Map(prev.timers.items.map((one) => [one.id, one.state] as const));
    for (const one of next.timers.items) if (one.state === "done" && before.get(one.id) === "running") out.push({ kind: "timer", target: one.id });
  }

  if (live(prev.quick.feed) && live(next.quick.feed) && !prev.quick.quiet && next.quick.quiet) out.push({ kind: "quiet" });
  return out;
}
