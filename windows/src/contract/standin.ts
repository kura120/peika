// A stand-in for Peika that serves sample data, so a page can run in a plain
// browser while the real thing is built in Rust. It follows the same rules as
// the real one: snapshots cannot be written to, an ask always resolves, and a
// request is answered only by a click in Peika's own window (here, `controls`).

import type { Ask, AskResult } from "./asks";
import { MAX_CURSOR_PER_SECOND, MAX_FIND_PER_SECOND, MAX_FOUND, MAX_HAPPENED, MAX_LEVEL_PER_SECOND, MAX_QUERY, MAX_TIMERS } from "./bounds";
import { isVoiceOpen, readAsk, readCursor } from "./check";
import type { ThemeHost } from "./host";
import type { AgentQuestion, Happened, Job, Light, LightId, LightUse, Presence, RequestRoom, ShelfItem } from "./island";
import type { FindResult, Found, IslandSize, MusicState, Point, Rect, TimerItem, VoiceName } from "./island-more";
import type { Feed, Support } from "./label";
import { no, ours, outside, yes } from "./label";
import { sample } from "./sample";
import type { CursorSample, LevelSample } from "./stream";
import { createRateLimit } from "./stream";
import type { SessionRow, Snapshot } from "./types";
import { CONTRACT_VERSION } from "./version";

/** The seventeen areas of the new island. */
export type IslandArea =
  | "lights"
  | "jobs"
  | "questions"
  | "requestRoom"
  | "people"
  | "happened"
  | "shelf"
  | "music"
  | "timers"
  | "usage"
  | "today"
  | "conversations"
  | "line"
  | "voice"
  | "quick"
  | "bar"
  | "prefs";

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
  /** Sets what the voice is doing, and the words so far. Opening it starts the level stream if someone listens. */
  setVoice(state: VoiceName, words?: string): void;
  setMusic(partial: Partial<Omit<MusicState, "feed">>): void;
  /** Stands for the user's click in Peika's own window on a change of answerer that was waiting. */
  resolveAnswerer(clicked: boolean): void;
  /** The last press areas set for a size (a copy), or an empty list. */
  pressAreas(size: IslandSize): Rect[];
  /** The last dot places set (a copy), or null. */
  dotPlaces(): { rest: Point; bar: Point; home: Point } | null;
  /** Stands for the pointer near the theme's window (the host's cursor feed): a point, or null as it goes. Rate-limited as the real one is. */
  cursorAt(point: CursorSample): void;
  /** How many timers the stand-in has running: the level stream's interval and replies still to come. */
  liveTimers(): number;
}

export interface StandInOptions {
  /** The clock, in ms since 1970. Without it, the real one. */
  now?: () => number;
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
    case "music":
      return { music: { ...now.music, feed, app: null, track: null, playing: false, position: null, duration: null, volume: null } };
    case "timers":
      return { timers: { ...now.timers, feed, items: [] } };
    case "usage":
      return { usage: { feed, meters: [] } };
    case "today":
      return { today: { feed, cards: [] } };
    case "conversations":
      return { conversations: { feed, items: [] } };
    case "line":
      return { line: { ...now.line, feed, answerer: null, goesWith: [] } };
    case "voice":
      return { voice: { ...now.voice, feed, state: "unknown", open: false, words: null, reason: null } };
    case "quick":
      return { quick: { ...now.quick, feed, quiet: false, voiceOn: false, mode: "unknown", motion: "unknown", look: "", looks: [] } };
    case "bar":
      return { bar: { feed, choices: [] } };
    case "prefs":
      return { prefs: { feed, shrinkAfter: 0, statusChip: "unknown", hiddenUntil: null } };
  }
};

/** A small fixed list for `find`: nothing real is searched. */
const FIND_LIST: readonly { readonly kind: Found["kind"]; readonly name: string; readonly place: string | null; readonly mine: boolean; readonly needsClick: boolean }[] = [
  { kind: "app", name: "Table", place: null, mine: false, needsClick: false },
  { kind: "file", name: "Fares 2027.table", place: "Documents", mine: false, needsClick: false },
  { kind: "command", name: "Set a timer for 10 minutes", place: null, mine: true, needsClick: false },
  { kind: "command", name: "Send the draft", place: null, mine: true, needsClick: true },
];

/** Tracks the stand-in's player moves through. */
interface Track {
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly duration: number;
}
const LOW_TIDE: Track = { title: "Low Tide", artist: "The Quay Band", album: "Slack Water", duration: 212 };
const TRACKS: readonly Track[] = [
  LOW_TIDE,
  { title: "Harbour Lights", artist: "The Quay Band", album: "Slack Water", duration: 187 },
  { title: "Night Ferry", artist: "Marta Vale", album: "Crossings", duration: 241 },
];

const LEVEL_EVERY_MS = 33;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export function createStandIn(options?: StandInOptions): StandIn {
  const now = options?.now ?? Date.now;
  let state: Snapshot = freeze(sample(now()));
  const listeners = new Set<(change: Partial<Snapshot>) => void>();
  let replies = 0;
  let pendingReplies = 0;
  let finds = 0;
  /** What the last `find` returned: only ids and whether they need a click. Never the query. */
  let lastFound = new Map<string, boolean>();
  const findTimes: number[] = [];
  /** A change of answerer that waits for the user's click in Peika's own window. */
  let pendingAnswerer: string | null = null;
  const areasBySize = new Map<IslandSize, Rect[]>();
  let dots: { rest: Point; bar: Point; home: Point } | null = null;
  // The level stream: one interval, only while a listener exists and the voice is open.
  const levelListeners = new Set<(sample: LevelSample) => void>();
  // The cursor: no timer at all; a point passes when someone listens and the rate allows it, and `null` always passes.
  const cursorListeners = new Set<(sample: CursorSample) => void>();
  const cursorPass = createRateLimit(MAX_CURSOR_PER_SECOND, now);
  let levelTimer: ReturnType<typeof setInterval> | null = null;
  let levelPass: (() => boolean) | null = null;
  let phase = 0;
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
    syncLevel();
  };

  const emitLevel = (one: LevelSample): void => {
    for (const listener of [...levelListeners]) {
      try {
        listener(one);
      } catch {
        // A listener that throws costs only its own sample.
      }
    }
  };

  /** Starts the interval only when someone listens and the voice is open; stops it when either ends. */
  function syncLevel(): void {
    if (levelListeners.size > 0 && state.voice.open) {
      if (levelTimer !== null) return;
      levelPass = createRateLimit(MAX_LEVEL_PER_SECOND, now);
      levelTimer = setInterval(() => {
        if (levelPass === null || !levelPass()) return;
        phase += 0.35;
        emitLevel({ level: round2(0.5 + 0.4 * Math.sin(phase)), who: state.voice.state === "speaking" ? "peika" : "you" });
      }, LEVEL_EVERY_MS);
      return;
    }
    if (levelTimer === null) return;
    clearInterval(levelTimer);
    levelTimer = null;
    levelPass = null;
    // The voice closed with someone still listening: one last zero, then silence.
    if (levelListeners.size > 0) emitLevel({ level: 0, who: "you" });
  }

  const hasSession = (id: string): boolean => state.sessions.some((row) => row.id === id);

  /** What happened, newest first, with nothing to undo. */
  const happened = (text: string, reason: string): Happened[] => {
    const item: Happened = {
      id: `ha-s${++events}`,
      at: now(),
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

  /** Words for an area that is not fed, or null when it is. */
  const gone = (feed: Feed): string | null => (feed.state === "live" ? null : feed.words.text);
  let started = 0;

  const applyAnswerer = (person: Presence): void => {
    pendingAnswerer = null;
    change({
      line: { ...state.line, answerer: { id: person.modelId ?? person.id, name: person.name, place: person.place } },
      people: { ...state.people, people: state.people.people.map((one) => ({ ...one, current: one.id === person.id })) },
    });
  };

  /** Words handed to someone off this computer leave it, which only the user's click may do. */
  const moveTo = (person: Presence): AskResult => {
    if (person.place !== "this-computer" && state.line.answerer?.place !== "online") {
      pendingAnswerer = person.id;
      return { ok: true, waitingForClick: true };
    }
    applyAnswerer(person);
    return { ok: true };
  };

  const ask = async (raw: Ask): Promise<AskResult> => {
    const request = readAsk(raw);
    if (request === null) return refuse("Peika does not know that ask.");
    switch (request.type) {
      case "send-words": {
        if (request.to.kind === "session" && !hasSession(request.to.id)) return refuse("Peika has no such session.");
        const question = request.text;
        pendingReplies += 1;
        setTimeout(() => {
          pendingReplies -= 1;
          change({ answer: { id: `a-${++replies}`, question, text: "Sample reply: this is what an answer looks like." } });
        }, REPLY_DELAY_MS);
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
          at: now(),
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
      case "music-control": {
        const music = state.music;
        const away = gone(music.feed);
        if (away !== null) return refuse(away);
        const support = request.action === "play-pause" ? music.playPause : request.action === "next" ? music.next : music.previous;
        if (!support.ok) return refuse(why(support));
        const at = now();
        if (request.action === "play-pause") {
          let position = music.position;
          if (position !== null) {
            const run = music.playing ? Math.max(0, at - position.at) / 1000 : 0;
            position = { seconds: Math.min(music.duration ?? Number.POSITIVE_INFINITY, position.seconds + run), at };
          }
          change({ music: { ...music, playing: !music.playing, position } });
          return { ok: true };
        }
        const index = TRACKS.findIndex((one) => one.title === music.track?.title.text);
        const track = TRACKS[(Math.max(index, 0) + (request.action === "next" ? 1 : TRACKS.length - 1)) % TRACKS.length] ?? LOW_TIDE;
        change({
          music: {
            ...music,
            track: { title: outside(track.title), artist: outside(track.artist), album: outside(track.album) },
            position: { seconds: 0, at },
            duration: track.duration,
          },
        });
        return { ok: true };
      }
      case "start-timer": {
        const away = gone(state.timers.feed);
        if (away !== null) return refuse(away);
        if (!state.timers.start.ok) return refuse(why(state.timers.start));
        if (state.timers.items.length >= MAX_TIMERS) return refuse(`There are already ${MAX_TIMERS} timers.`);
        const name = request.name?.trim() ?? "";
        const item: TimerItem = {
          id: `ti-s${++started}`,
          name: outside(name === "" ? "Timer" : name),
          endsAt: now() + request.minutes * 60_000,
          total: request.minutes * 60,
          state: "running",
        };
        change({ timers: { ...state.timers, items: [...state.timers.items, item] } });
        return { ok: true };
      }
      case "stop-timer": {
        if (!state.timers.items.some((one) => one.id === request.id)) return refuse("Peika has no such timer.");
        change({ timers: { ...state.timers, items: state.timers.items.filter((one) => one.id !== request.id) } });
        return { ok: true };
      }
      case "card-action": {
        const card = state.today.cards.find((one) => one.id === request.id);
        if (card === undefined) return refuse("Peika has no such card.");
        if (card.action === null) return refuse("This card has nothing to do.");
        return card.action.support.ok ? { ok: true } : refuse(why(card.action.support));
      }
      case "go-on": {
        const row = state.conversations.items.find((one) => one.id === request.id);
        if (row === undefined) return refuse("Peika has no such conversation.");
        if (!row.goOn.ok) return refuse(why(row.goOn));
        const person = row.with.id === null ? undefined : state.people.people.find((one) => one.modelId === row.with.id);
        return person === undefined ? { ok: true } : moveTo(person);
      }
      case "choose-answerer": {
        const person = state.people.people.find((one) => one.modelId === request.modelId);
        return person === undefined ? refuse("Peika has no such model.") : moveTo(person);
      }
      case "keep-here": {
        const away = gone(state.line.feed);
        if (away !== null) return refuse(away);
        if (!state.line.keepHere.ok) return refuse(why(state.line.keepHere));
        const person = state.people.people.find((one) => one.kind === "model" && one.place === "this-computer");
        if (person === undefined) return refuse("No model on this computer is ready.");
        applyAnswerer(person);
        return { ok: true };
      }
      case "run-result": {
        const needsClick = lastFound.get(request.id);
        if (needsClick === undefined) return refuse("That result is out of date; look again.");
        return needsClick ? { ok: true, waitingForClick: true } : { ok: true };
      }
      case "voice-interrupt": {
        const voice = state.voice;
        const away = gone(voice.feed);
        if (away !== null) return refuse(away);
        if (!voice.interrupt.ok) return refuse(why(voice.interrupt));
        if (voice.state !== "speaking" && voice.state !== "thinking") return refuse("Nothing is being said.");
        change({ voice: { ...voice, state: "ready", open: false, words: null, reason: null } });
        return { ok: true };
      }
      case "voice-stop": {
        const voice = state.voice;
        const away = gone(voice.feed);
        if (away !== null) return refuse(away);
        if (!voice.open) return refuse(voice.stop.ok ? "Nothing is open to stop." : why(voice.stop));
        if (!voice.stop.ok) return refuse(why(voice.stop));
        change({ voice: { ...voice, state: "stopped", open: false, words: null, reason: ours("You stopped it.") } });
        return { ok: true };
      }
      case "voice-mute": {
        const voice = state.voice;
        const away = gone(voice.feed);
        if (away !== null) return refuse(away);
        if (!voice.mute.ok) return refuse(why(voice.mute));
        // Giving the microphone back is asked in Peika's own window.
        if (!request.muted) return { ok: true, waitingForClick: true };
        change({ voice: { ...voice, state: "muted", open: false, words: null, reason: null } });
        return { ok: true };
      }
      case "set-press-areas":
        areasBySize.set(request.size, request.areas.map((one) => ({ ...one })));
        return { ok: true };
      case "set-dot-places": {
        const { rest, bar, home } = request.places;
        dots = { rest: { ...rest }, bar: { ...bar }, home: { ...home } };
        return { ok: true };
      }
      case "set-quiet": {
        const away = gone(state.quick.feed);
        if (away !== null) return refuse(away);
        change({ quick: { ...state.quick, quiet: request.on } });
        return { ok: true };
      }
      case "set-voice": {
        const quick = state.quick;
        const away = gone(quick.feed);
        if (away !== null) return refuse(away);
        if (!quick.voice.ok) return refuse(why(quick.voice));
        // Turning it on gives the microphone, so it is asked in Peika's own window.
        if (request.on) return { ok: true, waitingForClick: true };
        change(
          state.voice.open
            ? { quick: { ...quick, voiceOn: false }, voice: { ...state.voice, state: "stopped", open: false, words: null, reason: ours("The voice is off.") } }
            : { quick: { ...quick, voiceOn: false } },
        );
        return { ok: true };
      }
      case "set-look": {
        const look = state.quick.looks.find((one) => one.id === request.id);
        if (look === undefined) return refuse("Peika has no such look.");
        if (!look.ready) return refuse("That look is not ready yet.");
        change({ quick: { ...state.quick, look: look.id } });
        return { ok: true };
      }
      case "set-mode": {
        const away = gone(state.quick.feed);
        if (away !== null) return refuse(away);
        change({ quick: { ...state.quick, mode: request.mode } });
        return { ok: true };
      }
      case "set-motion": {
        const away = gone(state.quick.feed);
        if (away !== null) return refuse(away);
        change({ quick: { ...state.quick, motion: request.motion } });
        return { ok: true };
      }
      case "set-bar-choice": {
        const choice = state.bar.choices.find((one) => one.part === request.part);
        if (choice === undefined) return refuse("Peika has no such part.");
        if (choice.locked && request.mode === "never") return refuse("This part stays on the bar.");
        change({ bar: { ...state.bar, choices: state.bar.choices.map((one) => (one.part === request.part ? { ...one, mode: request.mode } : one)) } });
        return { ok: true };
      }
      case "set-pref": {
        const away = gone(state.prefs.feed);
        if (away !== null) return refuse(away);
        change({ prefs: request.pref === "shrinkAfter" ? { ...state.prefs, shrinkAfter: request.value } : { ...state.prefs, statusChip: request.value } });
        return { ok: true };
      }
      case "hide-for": {
        const away = gone(state.prefs.feed);
        if (away !== null) return refuse(away);
        // The real host hides its window and shows it again when the time is up; the stand-in only keeps the time.
        change({ prefs: { ...state.prefs, hiddenUntil: request.minutes === 0 ? null : now() + request.minutes * 60_000 } });
        return { ok: true };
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
    setVoice(next, words) {
      if (state.voice.feed.state !== "live") return;
      const open = isVoiceOpen(next);
      change({
        voice: {
          ...state.voice,
          state: next,
          open,
          words: words === undefined ? null : { text: outside(words), by: next === "speaking" ? "peika" : "you", final: false },
          reason: next === "error" ? ours("The voice did not work.") : next === "stopped" ? ours("You stopped it.") : null,
          stop: open ? yes : no("Nothing is open to stop."),
        },
      });
    },
    setMusic(partial) {
      change({ music: structuredClone({ ...state.music, ...partial }) });
    },
    resolveAnswerer(clicked) {
      const id = pendingAnswerer;
      pendingAnswerer = null;
      if (id === null || !clicked) return;
      const person = state.people.people.find((one) => one.id === id);
      if (person !== undefined) applyAnswerer(person);
    },
    cursorAt(point) {
      if (cursorListeners.size === 0) return;
      const sample = readCursor(point);
      if (sample !== null && !cursorPass()) return;
      for (const listener of [...cursorListeners]) {
        try {
          listener(sample);
        } catch {
          // A listener that throws costs only its own sample.
        }
      }
    },
    pressAreas: (size) => (areasBySize.get(size) ?? []).map((one) => ({ ...one })),
    dotPlaces: () => (dots === null ? null : { rest: { ...dots.rest }, bar: { ...dots.bar }, home: { ...dots.home } }),
    liveTimers: () => (levelTimer === null ? 0 : 1) + pendingReplies,
  };

  /** Read only, from a small fixed list. The query is used for this one match and kept nowhere. */
  const find = async (query: string): Promise<FindResult> => {
    const at = now();
    for (let first = findTimes[0]; first !== undefined && at - first >= 1000; first = findTimes[0]) findTimes.shift();
    if (findTimes.length >= MAX_FIND_PER_SECOND) return { ok: false, reason: ours("Looking too fast; wait a moment.") };
    findTimes.push(at);
    const text = typeof query === "string" ? query.slice(0, MAX_QUERY).trim().toLowerCase() : "";
    finds += 1;
    const found = new Map<string, boolean>();
    const list: Found[] = [];
    if (text !== "") {
      for (const one of FIND_LIST) {
        if (list.length >= MAX_FOUND || !` ${one.name.toLowerCase()}`.includes(` ${text}`)) continue;
        const id = `f${finds}-${list.length}`;
        found.set(id, one.needsClick);
        const label = one.mine ? ours : outside;
        list.push({ id, kind: one.kind, name: label(one.name), place: one.place === null ? null : outside(one.place), needsClick: one.needsClick });
      }
    }
    lastFound = found;
    const result: FindResult = { ok: true, items: list };
    deepFreeze(result);
    return result;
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
    find,
    streams: {
      voiceLevel(listener) {
        if (typeof listener !== "function") return () => {};
        const mine = (one: LevelSample): void => listener(one);
        levelListeners.add(mine);
        syncLevel();
        let left = false;
        return () => {
          if (left) return;
          left = true;
          levelListeners.delete(mine);
          syncLevel();
        };
      },
      cursor(listener) {
        if (typeof listener !== "function") return () => {};
        const mine = (one: CursorSample): void => listener(one);
        cursorListeners.add(mine);
        return () => {
          cursorListeners.delete(mine);
        };
      },
    },
    controls,
  };
}
