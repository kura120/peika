// A stand-in for Peika that serves sample data, so a page can run in a plain
// browser while the real thing is built in Rust. It follows the same rules as
// the real one: snapshots cannot be written to, an ask always resolves, and a
// request is answered only by a click in Peika's own window (here, `controls`).

import type { Ask, AskResult, PrefChange } from "./asks";
import { LEVEL_BANDS, MAX_CURSOR_PER_SECOND, MAX_FIND_PER_SECOND, MAX_FOUND, MAX_HAPPENED, MAX_LEVEL_PER_SECOND, MAX_QUERY, MAX_TIMERS } from "./bounds";
import { isVoiceOpen, readAsk, readCursor } from "./check";
import { HOTKEY_DEFAULTS, HOTKEY_IDS, REFUSAL_TEXT, hotkeyRefusal } from "./hotkeys";
import type { ThemeHost } from "./host";
import type { AgentQuestion, Happened, Job, Light, LightId, LightUse, Presence, RequestRoom, ShelfItem } from "./island";
import type { FindResult, Found, IslandSize, PrefsState, MusicState, Point, Rect, StepState, TimerItem, TurnState, VoiceName, VoiceState } from "./island-more";
import type { Feed, Support } from "./label";
import { no, ours, outside, yes } from "./label";
import type { ChatRow, ConversationPart, SessionDetail } from "./island-chats";
import { sample } from "./sample";
import { sampleAnswer } from "./sample-chats";
import type { CursorSample, LevelSample } from "./stream";
import { createRateLimit } from "./stream";
import type { SessionRow, Snapshot } from "./types";
import { CONTRACT_VERSION } from "./version";

/** The preferences with one of them changed. */
const withPref = (prefs: PrefsState, change: PrefChange): PrefsState => {
  switch (change.pref) {
    case "shrinkAfter":
      return { ...prefs, shrinkAfter: change.value };
    case "foldAfter":
      return { ...prefs, foldAfter: change.value };
    case "statusChip":
      return { ...prefs, statusChip: change.value };
    case "size":
      return { ...prefs, size: change.value };
    case "notify":
      return { ...prefs, notify: { ...prefs.notify, [change.source]: change.value } };
    case "quietHours":
      return { ...prefs, quietHours: change.value };
    case "evenInQuiet":
      return { ...prefs, evenInQuiet: change.value };
    case "soundsUi":
      return { ...prefs, sounds: { volume: 60, needs: "chime", ...prefs.sounds, ui: change.value } };
    case "volume":
      return { ...prefs, sounds: { ui: true, needs: "chime", ...prefs.sounds, volume: change.value } };
    case "setting":
      return { ...prefs, settings: { ...prefs.settings, [change.key]: change.value } };
    case "needsSound":
      return { ...prefs, sounds: { ui: true, volume: 60, ...prefs.sounds, needs: change.value } };
  }
};

/** The twenty areas of the new island. */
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
  | "turn"
  | "quick"
  | "bar"
  | "prefs"
  | "details"
  | "chats";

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
  setVoice(state: VoiceName, words?: string, more?: { readonly final?: boolean; readonly sending?: VoiceState["sending"]; readonly heard?: string }): void;
  /** Shows a turn as it is (null: none), for a page that shows one moment. Stops a sample turn that plays. */
  setTurn(turn: Omit<TurnState, "feed"> | null): void;
  /**
   * Plays one of the prototype's sample turns, on the stand-in's own clock: the
   * oven sentence said aloud (words, the pause, the steps, the timer), nothing
   * heard, a typed timer, a question for Peika or one for an agent. A
   * `voice-stop`, `stop-turn` or another sample ends it.
   */
  playTurn(sample: SampleTurn, text?: string): void;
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
  /** Words sent to Peika play a sample turn (Thinking, then Done), for the preview pages. */
  turns?: boolean;
}

/** The prototype's sample turns (dev/proto/main.ts). */
export type SampleTurn = "oven" | "silence" | "timer" | "peika" | "agent";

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
    case "turn":
      return { turn: { ...now.turn, feed, id: null, said: null, steps: [], goesTo: null, answer: null } };
    case "prefs":
      return { prefs: { feed, shrinkAfter: 0, statusChip: "unknown", hiddenUntil: null, foldAfter: 6 } };
    case "details":
      return { details: { feed, items: [] } };
    case "chats":
      return { chats: { ...now.chats, feed, items: [], providers: [], folders: [], pulls: [] } };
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
  /** The shelf item removed last, and where it was, until it is put back or another goes. */
  let shelfGone: { readonly item: ShelfItem; readonly at: number } | null = null;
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
        // While a sample turn plays, the voice comes in bursts; between them only the room's hiss.
        const loud = talking === null || talking ? 0.5 + 0.4 * Math.sin(phase) : 0.03 + 0.02 * Math.sin(phase * 0.7);
        const bands: number[] = [];
        for (let at = 0; at < LEVEL_BANDS; at += 1) bands.push(round2(talking === false ? 0 : Math.max(0, 0.45 + 0.45 * Math.sin(phase * (0.6 + 0.13 * at) + at * 1.7))));
        emitLevel({ level: round2(loud), who: state.voice.state === "speaking" ? "peika" : "you", bands });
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

  // ------------------------------------------------- the sample turns
  /** Null: no sample plays (the level is the plain wave); else whether a word is being said. */
  let talking: boolean | null = null;
  let turns = 0;
  const scriptTimers = new Set<ReturnType<typeof setTimeout>>();
  /** The pause's end, while one runs: `voice-send` calls it at once. */
  let pendingSend: (() => void) | null = null;
  const later = (ms: number, run: () => void): ReturnType<typeof setTimeout> => {
    const handle = setTimeout(() => {
      scriptTimers.delete(handle);
      run();
    }, ms);
    scriptTimers.add(handle);
    return handle;
  };
  const endScript = (): void => {
    for (const handle of scriptTimers) clearTimeout(handle);
    scriptTimers.clear();
    pendingSend = null;
    talking = null;
  };
  const noTurn = (): TurnState => ({ ...state.turn, id: null, said: null, steps: [], goesTo: null, answer: null, stop: no("Nothing is under way.") });
  const clock = (at: number): string => {
    const d = new Date(at);
    return `${((d.getHours() + 11) % 12) + 1}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const voiceAs = (next: VoiceName, more: Partial<VoiceState> = {}): VoiceState => {
    const open = isVoiceOpen(next);
    return { ...state.voice, state: next, open, words: null, reason: null, sending: null, heard: null, stop: open ? yes : no("Nothing is open to stop."), ...more };
  };

  /** Thinking, step by step, then Done: the prototype's plan, the same for every sample. */
  function think(id: string, said: TurnState["said"], labels: readonly string[], goesTo: TurnState["goesTo"], finish: () => TurnState["answer"], voice: boolean): void {
    const shown: (StepState | null)[] = labels.map(() => null);
    const put = (): void => {
      const steps = labels.flatMap((label, at) => {
        const one = shown[at];
        return one === null || one === undefined ? [] : [{ id: `${id}-s${at}`, label: ours(label), state: one }];
      });
      change({ turn: { ...state.turn, id, said, steps, goesTo, answer: null, stop: yes } });
    };
    put();
    if (voice) change({ voice: voiceAs("thinking", { words: state.voice.words === null ? null : { ...state.voice.words, final: true } }) });
    const plan: [number, number, StepState][] = [[60, 0, "working"], [420, 0, "done"], [420, 1, "working"], [700, 2, "waiting"], [1100, 1, "done"], [1100, 2, "working"], [1500, 3, "waiting"], [2150, 2, "done"], [2150, 3, "working"], [2750, 3, "done"]];
    for (const [ms, at, next] of plan) {
      if (at >= labels.length) continue;
      later(ms, () => {
        shown[at] = next;
        put();
      });
    }
    later(3250, () => {
      talking = null;
      const answer = finish();
      change({ turn: { ...state.turn, answer, stop: no("It is done.") }, ...(voice ? { voice: voiceAs("ready") } : {}) });
    });
  }

  /** A timer from a turn: in the timers and in what happened, undoable. */
  const startSampleTimer = (name: string, minutes: number, line: string): TurnState["answer"] => {
    const timer: TimerItem = { id: `ti-t${turns}`, name: outside(name), endsAt: now() + minutes * 60_000, total: minutes * 60, state: "running" };
    const entry: Happened = { id: `ha-t${turns}`, at: now(), who: { kind: "peika", id: null, name: ours("Peika") }, text: ours(`Started the ${name.toLowerCase()} timer.`), undo: { state: "undoable" } };
    change({ timers: { ...state.timers, items: [...state.timers.items, timer].slice(-MAX_TIMERS) }, happened: { ...state.happened, items: [entry, ...state.happened.items].slice(0, MAX_HAPPENED) } });
    return { line: ours(line), text: ours(line), undo: entry.id, timerId: timer.id };
  };

  function playTurn(which: SampleTurn, text?: string): void {
    endScript();
    if (state.turn.feed.state !== "live") return;
    turns += 1;
    const id = `turn-${turns}`;
    change({ turn: noTurn() });
    if (which === "oven" || which === "silence") {
      if (state.voice.feed.state !== "live") return;
      change({ voice: voiceAs("listening") });
      if (which === "silence") {
        talking = false;
        later(3600, () => {
          talking = null;
          change({ voice: voiceAs("ready", { heard: ours("It was quiet: I heard no words.") }) });
        });
        return;
      }
      // The words as they are heard, the newest still pale (as the prototype times them).
      const words = "Set a timer for twenty minutes and remind me to check the oven".split(" ");
      let at = 520;
      words.forEach((word, i) => {
        const dur = 90 + 80 * Math.max(1, word.replace(/[^aeiouy]+/gi, " ").trim().split(" ").length) + 10 * word.length;
        later(at, () => (talking = true));
        later(at + dur * 0.7 + 90, () => {
          talking = false;
          change({ voice: { ...state.voice, words: { text: outside(words.slice(0, i + 1).join(" ")), by: "you", final: false } } });
        });
        at += dur + (i === 5 ? 430 : i === 8 ? 190 : 75);
      });
      const said = words.join(" ");
      later(at + 420, () => change({ voice: { ...state.voice, words: { text: outside(said), by: "you", final: true } } }));
      later(at + 650, () => {
        const since = now();
        const send = (): void => {
          pendingSend = null;
          think(id, { text: outside(said), by: "voice" }, ["Heard you", "A timer of 20 minutes, named “Oven”", "Starting the timer…", "A reminder when it ends"], { kind: "here" }, () => startSampleTimer("Oven", 20, `Done. Your oven timer ends at ${clock(now() + 20 * 60_000)}, and I’ll remind you then.`), true);
        };
        const handle = later(1500, send);
        pendingSend = () => {
          clearTimeout(handle);
          scriptTimers.delete(handle);
          send();
        };
        change({ voice: { ...state.voice, sending: { since, until: since + 1500 } } });
      });
      return;
    }
    const typed = text ?? (which === "timer" ? "timer 5" : which === "peika" ? "What changed in the summer site today?" : "Fix the failing test in summer-site");
    const said = { text: outside(typed), by: "typed" as const };
    if (which === "timer") {
      think(id, said, ["Read it", "A timer of 5 minutes", "Starting the timer…", "A reminder when it ends"], { kind: "here" }, () => startSampleTimer("Timer", 5, `Done. Your timer ends at ${clock(now() + 5 * 60_000)}, and I’ll remind you then.`), false);
    } else if (which === "peika") {
      think(id, said, ["Read it", "Looking at what’s on screen", "Writing the answer", "Keeping it in Conversations"], { kind: "here" }, () => ({ line: ours("Here’s what I found."), text: ours("Three pages changed today: the home page, the fares table and the contact form. The fares table has two new rows."), undo: null, timerId: null }), false);
    } else {
      const agent = { kind: "agent" as const, id: "claude-code", name: outside("Claude Code") };
      think(id, said, ["Read it", "Opening Claude Code in summer-site", "Sending it to Claude Code…", "Watching for its answer"], agent, () => ({ line: ours("Sent to Claude Code."), text: ours("Claude Code has it in summer-site · I’ll tell you when it answers"), undo: null, timerId: null }), false);
    }
  }

  // ------------------------------------------------- chats and a session's detail
  /** The timers of answers that stream: one per chat, a step every 110 ms (never a frame). */
  const chatTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let chatSeq = 0;
  const CHUNK_MS = 110;

  /** Replaces one chat and, when it is a running session's, that session's detail with the same parts. */
  const putChat = (id: string, edit: (row: ChatRow) => ChatRow): void => {
    const row = state.chats.items.find((one) => one.id === id);
    if (row === undefined) return;
    const next = edit(row);
    const detail = next.sessionId === null ? undefined : state.details.items.find((one) => one.sessionId === next.sessionId);
    change({
      chats: { ...state.chats, items: state.chats.items.map((one) => (one.id === id ? next : one)) },
      ...(detail === undefined
        ? {}
        : {
            details: {
              ...state.details,
              items: state.details.items.map((one): SessionDetail =>
                one === detail
                  ? { ...one, parts: next.parts, steps: next.parts.flatMap((part) => (part.kind === "tool" ? [{ id: part.id, label: part.label, state: part.live ? ("working" as const) : ("done" as const) }] : [])).slice(-8) }
                  : one,
              ),
            },
          }),
    });
  };
  const ended = (id: string): void => {
    const handle = chatTimers.get(id);
    if (handle !== undefined) clearTimeout(handle);
    chatTimers.delete(id);
  };
  /** Takes a streaming answer where it is: the text so far, no more to come. */
  const settle = (id: string, note: boolean): void => {
    ended(id);
    putChat(id, (row) => ({
      ...row,
      busy: false,
      stop: no("Nothing is being written."),
      parts: row.parts.map((part): ConversationPart =>
        part.kind === "agent" && part.streaming
          ? { ...part, streaming: false, text: outside(part.text.text === "" ? "Stopped." : note ? `${part.text.text}…` : part.text.text) }
          : part.kind === "tool" && part.live
            ? { ...part, live: false, ok: false, result: outside("stopped") }
            : part,
      ),
    }));
  };
  /** The sample answer to words sent to a chat: a tool call, then text that arrives a few words at a time. */
  const answer = (id: string, text: string): void => {
    const row = state.chats.items.find((one) => one.id === id);
    if (row === undefined) return;
    const reply = sampleAnswer(text, row.folderId !== null);
    const n = ++chatSeq;
    const at = now();
    const stage = (run: () => void, ms: number): void => {
      chatTimers.set(id, setTimeout(run, ms));
    };
    const stream = (): void => {
      const part: ConversationPart = { kind: "agent", id: `${id}-a${n}`, text: outside(""), at: now(), who: null, edits: [], streaming: true };
      putChat(id, (one) => ({ ...one, parts: [...one.parts, part] }));
      let shown = 0;
      const step = (): void => {
        if (shown >= reply.say.length) {
          chatTimers.delete(id);
          putChat(id, (one) => ({
            ...one,
            busy: false,
            stop: no("Nothing is being written."),
            parts: one.parts.map((p) => (p.id === part.id && p.kind === "agent" ? { ...p, streaming: false, edits: reply.edits } : p)),
          }));
          return;
        }
        const space = reply.say.indexOf(" ", shown + 2);
        shown += Math.max(1, space < 0 ? reply.say.length - shown : Math.min(space + 1 - shown, 9));
        const so = reply.say.slice(0, shown);
        putChat(id, (one) => ({ ...one, parts: one.parts.map((p) => (p.id === part.id && p.kind === "agent" ? { ...p, text: outside(so) } : p)) }));
        stage(step, CHUNK_MS);
      };
      stage(step, CHUNK_MS);
    };
    if (reply.tool === null) return stage(stream, 350);
    stage(() => {
      const call: ConversationPart = { kind: "tool", id: `${id}-t${n}`, tool: "edit", label: outside(reply.tool?.label ?? ""), result: null, ok: true, output: null, edits: [], at, live: true };
      putChat(id, (one) => ({ ...one, parts: [...one.parts, call] }));
      stage(() => {
        putChat(id, (one) => ({ ...one, parts: one.parts.map((p) => (p.id === call.id && p.kind === "tool" ? { ...p, live: false, result: outside(reply.tool?.result ?? ""), edits: reply.edits } : p)) }));
        stream();
      }, 900);
    }, 350);
  };

  const ask = async (raw: Ask): Promise<AskResult> => {
    const request = readAsk(raw);
    if (request === null) return refuse("Peika does not know that ask.");
    switch (request.type) {
      case "open-chat":
        return state.chats.items.some((one) => one.id === request.id) ? { ok: true } : refuse("Peika has no such chat.");
      case "new-chat": {
        const away = gone(state.chats.feed);
        if (away !== null) return refuse(away);
        if (!state.chats.newChat.ok) return refuse(why(state.chats.newChat));
        const provider = state.chats.providers.find((one) => one.id === (request.providerId ?? "claude-code")) ?? state.chats.providers[0];
        if (provider === undefined) return refuse("Peika has no provider to talk to.");
        const code = provider.place === "agent";
        const folderId = code ? (request.folderId ?? state.chats.folders[0]?.id ?? null) : null;
        const first = provider.models[0];
        if (first === undefined) return refuse("That provider has no model.");
        const row: ChatRow = {
          id: `c-new-${++chatSeq}`,
          title: ours("New chat"),
          folderId,
          branch: null,
          providerId: provider.id,
          model: first,
          owner: "peika",
          sessionId: null,
          updatedAt: now(),
          claude: code ? { folderId, effort: "default", mode: "ask" } : null,
          parts: [],
          busy: false,
          send: yes,
          stop: no("Nothing is being written."),
        };
        change({ chats: { ...state.chats, items: [row, ...state.chats.items] } });
        return { ok: true };
      }
      case "send-chat": {
        const row = state.chats.items.find((one) => one.id === request.id);
        if (row === undefined) return refuse("Peika has no such chat.");
        if (!row.send.ok) return refuse(why(row.send));
        if (row.busy) return refuse("It is still answering.");
        const words = request.text.trim();
        if (words === "") return refuse("Nothing to send.");
        const mine: ConversationPart = { kind: "user", id: `${row.id}-u${++chatSeq}`, text: outside(words), at: now() };
        putChat(row.id, (one) => ({
          ...one,
          title: one.parts.length === 0 && one.title.text === "New chat" ? outside(words.length > 38 ? `${words.slice(0, 36).replace(/\s\S*$/, "")}…` : words) : one.title,
          updatedAt: now(),
          busy: true,
          stop: yes,
          parts: [...one.parts, mine],
        }));
        answer(row.id, words);
        return { ok: true };
      }
      case "leave-chats":
        return { ok: true };
      case "list-models":
        return state.chats.providers.some((one) => one.id === request.providerId) ? { ok: true } : refuse("Peika has no such provider.");
      case "open-pull":
        return state.chats.pulls.some((one) => one.id === request.id && one.n !== null) ? { ok: true } : refuse("This branch has no pull request yet.");
      case "delete-chat": {
        const row = state.chats.items.find((one) => one.id === request.id);
        if (row === undefined) return refuse("Peika has no such chat.");
        if (row.owner !== "peika" || row.sessionId !== null || row.busy) return refuse("Claude Code keeps this one.");
        change({ chats: { ...state.chats, items: state.chats.items.filter((one) => one.id !== row.id) } });
        return { ok: true };
      }
      case "stop-chat": {
        const row = state.chats.items.find((one) => one.id === request.id);
        if (row === undefined) return refuse("Peika has no such chat.");
        if (!row.stop.ok) return refuse(why(row.stop));
        settle(row.id, true);
        return { ok: true };
      }
      case "choose-chat-model": {
        const row = state.chats.items.find((one) => one.id === request.id);
        const provider = state.chats.providers.find((one) => one.id === request.providerId);
        const model = provider?.models.find((one) => one.id === request.modelId);
        if (row === undefined || provider === undefined || model === undefined) return refuse("Peika has no such model.");
        if (!row.send.ok || row.sessionId !== null) return refuse(row.sessionId !== null ? "A running session keeps its own model." : why(row.send));
        const code = provider.place === "agent";
        // Moving to a model online is the user's own choice in the picker; nothing is sent by it.
        putChat(row.id, (one) => {
          const claude = code ? { folderId: one.claude?.folderId ?? state.chats.folders[0]?.id ?? null, effort: request.effort ?? one.claude?.effort ?? "default", mode: request.mode ?? one.claude?.mode ?? "ask" } : null;
          return { ...one, providerId: provider.id, model, claude, folderId: claude === null ? null : claude.folderId };
        });
        return { ok: true };
      }
      case "choose-folder": {
        const row = state.chats.items.find((one) => one.id === request.id);
        if (row === undefined) return refuse("Peika has no such chat.");
        if (row.claude === null) return refuse("Only Claude Code works in a folder.");
        if (request.folderId === undefined && !state.chats.chooseFolder.ok) return refuse(why(state.chats.chooseFolder));
        if (request.folderId === "none") {
          putChat(row.id, (one) => ({ ...one, folderId: null, claude: one.claude === null ? null : { ...one.claude, folderId: null } }));
          return { ok: true };
        }
        // Without a folder id the host's own dialog opens; here the dialog is stood for by one sample folder.
        const picked = request.folderId === undefined ? "f-picked" : request.folderId;
        let folders = state.chats.folders;
        if (request.folderId === undefined && !folders.some((one) => one.id === picked)) folders = [{ id: picked, name: outside("harbour-site"), where: outside("C:\\dev\\harbour-site"), usedAt: now() }, ...folders];
        else if (!folders.some((one) => one.id === picked)) return refuse("Peika has no such folder.");
        else folders = folders.map((one) => (one.id === picked ? { ...one, usedAt: now() } : one)).sort((a, b) => b.usedAt - a.usedAt);
        change({ chats: { ...state.chats, folders } });
        putChat(row.id, (one) => ({ ...one, folderId: picked, claude: one.claude === null ? null : { ...one.claude, folderId: picked } }));
        return { ok: true };
      }
      case "send-words": {
        if (request.to.kind === "session" && !hasSession(request.to.id)) return refuse("Peika has no such session.");
        const question = request.text;
        if (options?.turns === true && request.to.kind === "peika") playTurn(/^timer\b/i.test(question.trim()) ? "timer" : "peika", question);
        pendingReplies += 1;
        setTimeout(() => {
          pendingReplies -= 1;
          change({ answer: { id: `a-${++replies}`, question, text: "Sample reply: this is what an answer looks like." } });
        }, REPLY_DELAY_MS);
        return { ok: true };
      }
      case "open-session":
        return hasSession(request.id) ? { ok: true } : refuse("Peika has no such session.");
      case "show-request":
        // The window is Peika's own: nothing here is answered, only shown.
        return state.requests.some((one) => one.id === request.id) || state.questions.questions.some((one) => one.id === request.id) ? { ok: true } : refuse("Nothing waits under that id.");
      case "set-permission":
      case "set-driver":
        // Either needs the user's own click in Peika's window, so nothing changes here.
        return { ok: true, waitingForClick: true };
      case "show":
      case "hide":
      case "resize":
      case "open-settings":
      case "clear-marks":
      case "forget":
        return { ok: true };
      case "undo": {
        // A turn's answer that is taken back: its timer goes, and it can be undone no more.
        const answer = state.turn.answer;
        if (answer !== null && answer.undo === request.entryId) {
          change({
            turn: { ...state.turn, answer: { ...answer, undo: null, line: ours("Undone. No timer is set.") } },
            timers: { ...state.timers, items: state.timers.items.filter((one) => one.id !== answer.timerId) },
            happened: { ...state.happened, items: state.happened.items.map((one) => (one.id === request.entryId ? { ...one, undo: { state: "undone" } } : one)) },
          });
        }
        return { ok: true };
      }
      case "voice-send": {
        const voice = state.voice;
        const away = gone(voice.feed);
        if (away !== null) return refuse(away);
        if (voice.sending === null) return refuse("Nothing is waiting to be sent.");
        if (pendingSend !== null) pendingSend();
        else change({ voice: voiceAs("thinking", { words: voice.words }) });
        return { ok: true };
      }
      case "stop-turn": {
        const away = gone(state.turn.feed);
        if (away !== null) return refuse(away);
        if (!state.turn.stop.ok) return refuse(why(state.turn.stop));
        endScript();
        change({ turn: noTurn(), ...(state.voice.open ? { voice: voiceAs("ready") } : {}) });
        return { ok: true };
      }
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
        const gone = state.shelf.items.find((one) => one.id === request.id);
        if (gone === undefined) return refuse("Peika has no such item.");
        shelfGone = { item: { ...gone, heldFor: null }, at: state.shelf.items.indexOf(gone) };
        change({
          // The stand-in keeps no timer: it can be put back until the next removal.
          shelf: { ...state.shelf, items: state.shelf.items.filter((one) => one.id !== request.id), room: state.shelf.room + 1, undo: { name: gone.name, until: now() + 5000 } },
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
      case "shelf-undo-remove": {
        const back = shelfGone;
        if (back === null) return refuse("There is nothing to put back.");
        shelfGone = null;
        const items = [...state.shelf.items.slice(0, back.at), back.item, ...state.shelf.items.slice(back.at)];
        const { undo: _gone, ...rest } = state.shelf;
        change({ shelf: { ...rest, items, room: rest.room - 1 } });
        return { ok: true };
      }
      case "shelf-open": {
        // Nothing is opened here: the real app opens Koro's copy.
        return state.shelf.items.some((one) => one.id === request.id) ? { ok: true } : refuse("Peika has no such item.");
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
        // Nothing heard is sent: a sample that plays ends here.
        endScript();
        change({ voice: { ...voice, state: "stopped", open: false, words: null, reason: ours("You stopped it."), sending: null, heard: null, stop: no("Nothing is open to stop.") }, ...(state.turn.id !== null && state.turn.answer === null ? { turn: noTurn() } : {}) });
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
        change({ prefs: withPref(state.prefs, request) });
        return { ok: true };
      }
      case "set-hotkey": {
        const away = gone(state.prefs.feed);
        if (away !== null) return refuse(away);
        const why = hotkeyRefusal(request.combo);
        if (why !== null) return refuse(REFUSAL_TEXT[why]);
        const have = { ...HOTKEY_DEFAULTS, ...state.prefs.hotkeys };
        const taken = request.combo === "" ? undefined : HOTKEY_IDS.find((id) => id !== request.id && have[id] === request.combo);
        if (taken !== undefined) return refuse("Another hotkey has it.");
        change({ prefs: { ...state.prefs, hotkeys: { ...have, [request.id]: request.combo } } });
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
    setVoice(next, words, more) {
      if (state.voice.feed.state !== "live") return;
      endScript();
      const open = isVoiceOpen(next);
      change({
        voice: {
          ...state.voice,
          state: next,
          open,
          words: words === undefined ? null : { text: outside(words), by: next === "speaking" ? "peika" : "you", final: more?.final === true },
          reason: next === "error" ? ours("The voice did not work.") : next === "stopped" ? ours("You stopped it.") : null,
          sending: next === "listening" ? (more?.sending ?? null) : null,
          heard: more?.heard === undefined ? null : ours(more.heard),
          stop: open ? yes : no("Nothing is open to stop."),
        },
      });
    },
    setTurn(turn) {
      endScript();
      if (state.turn.feed.state !== "live") return;
      change({ turn: turn === null ? noTurn() : { ...structuredClone(turn), feed: state.turn.feed } });
    },
    playTurn,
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
    liveTimers: () => (levelTimer === null ? 0 : 1) + pendingReplies + scriptTimers.size + chatTimers.size,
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
