// A stand-in for Peika that serves sample data, so a page can run in a plain
// browser while the real thing is built in Rust. It follows the same rules as
// the real one: snapshots cannot be written to, an ask always resolves, and a
// request is answered only by a click in Peika's own window (here, `controls`).

import type { Ask, AskResult } from "./asks";
import { MAX_HAPPENED } from "./bounds";
import { readAsk } from "./check";
import type { ThemeHost } from "./host";
import type { AgentQuestion, Happened, Job, Light, LightId, LightUse, RequestRoom, ShelfItem } from "./island";
import type { Feed, Support } from "./label";
import { no, ours, outside } from "./label";
import { sample } from "./sample";
import type { SessionRow, Snapshot } from "./types";
import { CONTRACT_VERSION } from "./version";

/** The seven areas of the new island. */
export type IslandArea = "lights" | "jobs" | "questions" | "requestRoom" | "people" | "happened" | "shelf";

/** Only for development pages: it stands for what the user does outside the theme. */
export interface StandInControls {
  /** Stands for Peika's own window being clicked. It is not on `ThemeHost`. */
  resolveRequest(id: string): void;
  addSession(row: SessionRow): void;
  setSessionState(id: string, state: SessionRow["state"]): void;
  /** Says an area is not fed (or is again); an unfed area has an empty list. */
  setFeed(area: IslandArea, feed: Feed): void;
  setLight(id: LightId, state: Light["state"], uses: readonly LightUse[]): void;
  addJob(job: Job): void;
  addQuestion(question: AgentQuestion): void;
  /** Stands for the user clicking, or not, on a proposed answer in Peika's own window. */
  resolveQuestion(id: string, clicked: boolean): void;
  setRequestRoom(room: RequestRoom): void;
}

export interface StandIn extends ThemeHost {
  readonly controls: StandInControls;
}

/** How long the sample reply takes, so a page can show its waiting state. */
const REPLY_DELAY_MS = 400;

const deepFreeze = (value: unknown): void => {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return;
  for (const inner of Object.values(value)) deepFreeze(inner);
  Object.freeze(value);
};

/** Freezes a snapshot all the way down, so a theme cannot write to anything it is shown. */
const freeze = (snapshot: Snapshot): Snapshot => {
  deepFreeze(snapshot);
  return snapshot;
};

const refuse = (reason: string): AskResult => ({ ok: false, reason });
const why = (support: Support): string => (support.ok ? "" : support.reason.text);

/** What an unfed area holds: no list, and the words in its feed. */
const emptied = (area: IslandArea, feed: Feed, now: Snapshot): Partial<Snapshot> => {
  switch (area) {
    case "lights":
      return { lights: { feed, lights: now.lights.lights.map((light) => ({ ...light, feed, state: "unknown", uses: [] })) } };
    case "jobs":
      return { jobs: { ...now.jobs, feed, jobs: [] } };
    case "questions":
      return { questions: { feed, questions: [] } };
    case "requestRoom":
      return { requestRoom: { feed, shown: false, count: 0, notes: [], place: null } };
    case "people":
      return { people: { feed, people: [] } };
    case "happened":
      return { happened: { feed, items: [] } };
    case "shelf":
      return { shelf: { feed, items: [], room: 0 } };
  }
};

export function createStandIn(): StandIn {
  let state: Snapshot = freeze(sample());
  const listeners = new Set<(change: Partial<Snapshot>) => void>();
  let replies = 0;
  let events = 0;
  let drops = 0;
  /** Answers proposed and waiting for the user's click in Peika's own window. */
  const proposed = new Set<string>();

  /** Replaces the parts that changed with new frozen values, then tells every listener what changed. */
  const change = (part: Partial<Snapshot>): void => {
    state = freeze({ ...state, ...part });
    const told: Partial<Snapshot> = {};
    for (const key of Object.keys(part)) Object.assign(told, { [key]: state[key as keyof Snapshot] });
    for (const listener of [...listeners]) listener(told);
  };

  const hasSession = (id: string): boolean => state.sessions.some((row) => row.id === id);

  /** What happened, newest first, with nothing to undo. */
  const happened = (text: string, reason: string): Happened[] => {
    const item: Happened = {
      id: `ha-s${++events}`,
      at: Date.now(),
      who: { kind: "you", id: null, name: ours("You") },
      text: ours(text),
      undo: { state: "none", reason: ours(reason) },
    };
    return [item, ...state.happened.items].slice(0, MAX_HAPPENED);
  };

  const withLights = (edit: (light: Light) => Light): Snapshot["lights"] => ({ ...state.lights, lights: state.lights.lights.map(edit) });
  const withoutJobUses = (jobId: string): Snapshot["lights"] =>
    withLights((light) => {
      const uses = light.uses.filter((use) => use.job?.id !== jobId);
      return uses.length === light.uses.length ? light : { ...light, uses, state: uses.length === 0 && light.state === "in-use" ? "idle" : light.state };
    });

  const ask = async (raw: Ask): Promise<AskResult> => {
    const request = readAsk(raw);
    if (request === null) return refuse("Peika does not know that ask.");
    switch (request.type) {
      case "send-words": {
        if (request.to.kind === "session" && !hasSession(request.to.id)) return refuse("Peika has no such session.");
        const question = request.text;
        setTimeout(() => change({ answer: { id: `a-${++replies}`, question, text: "Sample reply: this is what an answer looks like." } }), REPLY_DELAY_MS);
        return { ok: true };
      }
      case "open-session":
        return hasSession(request.id) ? { ok: true } : refuse("Peika has no such session.");
      case "set-permission":
      case "set-driver":
        // Either needs the user's own click in Peika's window, so nothing changes here.
        return { ok: true, waitingForClick: true };
      case "show":
      case "hide":
      case "resize":
      case "open-settings":
      case "clear-marks":
      case "undo":
      case "forget":
        return { ok: true };
      case "stop-use": {
        const light = state.lights.lights.find((one) => one.id === request.light);
        const use = light?.uses.find((one) => one.id === request.useId);
        if (light === undefined || use === undefined) return refuse("Peika has no such use.");
        if (!use.stop.ok) return refuse(why(use.stop));
        change({
          lights: withLights((one) => {
            if (one.id !== request.light) return one;
            const uses = one.uses.filter((other) => other.id !== request.useId);
            return { ...one, uses, state: uses.length === 0 ? "idle" : one.state };
          }),
          happened: { ...state.happened, items: happened("You stopped one use.", "A stop cannot be taken back.") },
        });
        return { ok: true };
      }
      case "set-light": {
        const light = state.lights.lights.find((one) => one.id === request.light);
        if (light === undefined || light.feed.state !== "live") return refuse("Peika cannot say what this light does yet.");
        // Turning one back on gives access again, so it is asked in Peika's own window.
        if (request.on) return { ok: true, waitingForClick: true };
        if (!light.turnOff.ok) return refuse(why(light.turnOff));
        change({ lights: withLights((one) => (one.id === request.light ? { ...one, state: "off-by-you", uses: [] } : one)) });
        return { ok: true };
      }
      case "stop-job": {
        const job = state.jobs.jobs.find((one) => one.id === request.id);
        if (job === undefined) return refuse("Peika has no such job.");
        if (!job.stop.ok) return refuse(why(job.stop));
        change({
          jobs: { ...state.jobs, jobs: state.jobs.jobs.filter((one) => one.id !== request.id) },
          lights: withoutJobUses(request.id),
          happened: { ...state.happened, items: happened("You stopped a job.", "A stop cannot be taken back.") },
        });
        return { ok: true };
      }
      case "pause-job": {
        const job = state.jobs.jobs.find((one) => one.id === request.id);
        if (job === undefined) return refuse("Peika has no such job.");
        if (!job.pause.ok) return refuse(why(job.pause));
        const next = request.paused ? "paused" : "running";
        change({ jobs: { ...state.jobs, jobs: state.jobs.jobs.map((one) => (one.id === request.id ? { ...one, state: next } : one)) } });
        return { ok: true };
      }
      case "stop-everything": {
        if (!state.jobs.stopEverything.ok) return refuse(why(state.jobs.stopEverything));
        proposed.clear();
        change({
          jobs: { ...state.jobs, jobs: [] },
          lights: withLights((light) => ({ ...light, uses: [], state: light.state === "in-use" ? "idle" : light.state })),
          questions: { ...state.questions, questions: [] },
          happened: { ...state.happened, items: happened("You stopped everything.", "A stop cannot be taken back.") },
        });
        return { ok: true };
      }
      case "answer-question": {
        // Only ever a proposal: nothing changes, and nobody is told, until the user's click.
        const question = state.questions.questions.find((one) => one.id === request.id);
        if (question === undefined) return refuse("Peika has no such question.");
        if (!question.answerHere.ok) return refuse(why(question.answerHere));
        const known = new Set(question.choices.map((choice) => choice.id));
        if (!request.choiceIds.every((id) => known.has(id))) return refuse("That is not one of the choices.");
        if (request.choiceIds.length > 1 && !question.multi) return refuse("This question takes one choice.");
        if (request.text !== undefined && !question.freeText) return refuse("This question takes no free words.");
        if (request.choiceIds.length === 0 && request.text === undefined) return refuse("There is no answer to give.");
        proposed.add(request.id);
        return { ok: true, waitingForClick: true };
      }
      case "shelf-take-drop": {
        if (state.shelf.feed.state !== "live") return refuse(state.shelf.feed.words.text);
        if (state.shelf.room <= 0) return refuse("The shelf is full.");
        const item: ShelfItem = {
          id: `sh-d${++drops}`,
          name: outside(`Dropped file ${drops}.txt`),
          kind: "file",
          from: "dropped",
          at: Date.now(),
          bytes: 1200,
          heldFor: null,
          send: { ok: true },
          dragOut: no("Dragging out is not built yet."),
        };
        change({ shelf: { ...state.shelf, items: [...state.shelf.items, item], room: state.shelf.room - 1 } });
        return { ok: true };
      }
      case "shelf-remove": {
        if (!state.shelf.items.some((one) => one.id === request.id)) return refuse("Peika has no such item.");
        change({
          shelf: { ...state.shelf, items: state.shelf.items.filter((one) => one.id !== request.id), room: state.shelf.room + 1 },
          happened: { ...state.happened, items: happened("You removed an item from the shelf.", "Only Peika's copy was removed.") },
        });
        return { ok: true };
      }
      case "shelf-send": {
        const item = state.shelf.items.find((one) => one.id === request.id);
        if (item === undefined) return refuse("Peika has no such item.");
        if (!item.send.ok) return refuse(why(item.send));
        const to = request.to;
        if (to.kind === "model" && !state.models.some((one) => one.id === to.id)) return refuse("Peika has no such model.");
        if (to.kind === "session" && !hasSession(to.id)) return refuse("Peika has no such session.");
        if (to.kind === "next-words") {
          change({ shelf: { ...state.shelf, items: state.shelf.items.map((one) => (one.id === request.id ? { ...one, heldFor: "next-words" } : one)) } });
        }
        return { ok: true };
      }
      case "shelf-drag-out": {
        const item = state.shelf.items.find((one) => one.id === request.id);
        if (item === undefined) return refuse("Peika has no such item.");
        return item.dragOut.ok ? { ok: true } : refuse(why(item.dragOut));
      }
      default:
        // A theme written in plain JavaScript may send what is not in the list.
        return refuse("Peika does not know that ask.");
    }
  };

  const controls: StandInControls = {
    resolveRequest(id) {
      if (!state.requests.some((row) => row.id === id)) return;
      change({ requests: state.requests.filter((row) => row.id !== id) });
    },
    addSession(row) {
      change({ sessions: [...state.sessions, structuredClone(row)] });
    },
    setSessionState(id, next) {
      if (!hasSession(id)) return;
      change({ sessions: state.sessions.map((row) => (row.id === id ? { ...row, state: next } : row)) });
    },
    setFeed(area, feed) {
      change(feed.state === "live" ? { [area]: { ...state[area], feed } } : emptied(area, feed, state));
    },
    setLight(id, next, uses) {
      change({ lights: withLights((light) => (light.id === id ? { ...light, state: next, uses: structuredClone([...uses]) } : light)) });
    },
    addJob(job) {
      change({ jobs: { ...state.jobs, jobs: [...state.jobs.jobs, structuredClone(job)] } });
    },
    addQuestion(question) {
      change({ questions: { ...state.questions, questions: [...state.questions.questions, structuredClone(question)] } });
    },
    resolveQuestion(id, clicked) {
      if (!proposed.has(id)) return;
      proposed.delete(id);
      if (!clicked) return;
      change({
        questions: { ...state.questions, questions: state.questions.questions.filter((one) => one.id !== id) },
        happened: { ...state.happened, items: happened("You answered a question.", "An answer cannot be taken back.") },
      });
    },
    setRequestRoom(room) {
      change({ requestRoom: structuredClone(room) });
    },
  };

  return {
    version: CONTRACT_VERSION,
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ask,
    controls,
  };
}
