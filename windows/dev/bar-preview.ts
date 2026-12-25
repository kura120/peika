// The Koro glass look has its own page with the prototype's dev panel:
// dev/glass.html. Here only the "At rest" scenes are in that look; the others
// are folded under "Before glass (old look)" and kept for comparing.
//
// Dev harness: the bar (rest and bar, every panel) over the stand-in, in a frame
// of a chosen width, with a strip of scenes. Not part of the app bundle;
// nothing in the app imports it. A scene replaces the stand-in with a new one
// and drives it through its `controls` (and, where it stands for the user's own
// choice in Koro's window, its `ask`), so the bar is only ever shown what a
// host could tell it. A state the stand-in cannot reach (a timer that is done,
// a shelf full of items) is told through `patch`, which changes only what the
// theme is shown, the way a host with that state would.
//   ?width=1366|800|400   ?scene=<id>   ?mode=light|dark|system   ?text=200
//   ?dir=rtl   ?lang=<code>   ?home=1 (open Home when the page starts)
//   ?threads=92|60|36 (the veil's threads to begin with)
//   ?orb (instead of the bar: the orb's five states side by side; with ?motion=reduced|full)
// The voice scenes drive the stand-in and a made-up loudness; there is no microphone.

import "../src/shell/font.css";
import "../src/shell/glass-tokens.css";
import "../src/shell/glass-blocks.css";
import "../src/shell/rim.css";
import "../src/shell/card.css";
import "../src/shell/bar.css";
import "../src/shell/bar-home.css";
import "../src/shell/home-open.css";
import "../src/shell/settings.css";
import "../src/shell/bar-rest.css";
import "../src/shell/bar-voice.css";
import "../src/shell/moments.css";
import "../src/shell/bar-needs.css";
import "../src/shell/bar-frame.css";
import "../src/shell/notes.css";
import "../src/shell/pages.css";
import "../src/shell/convo.css";
import "./bar-preview.css";
import { createStandIn, no, ours, outside, yes, type AgentQuestion, type BarPart, type Job, type LevelSample, type LightUse, type ShelfItem, type Snapshot, type StandIn, type ThemeStreams, type UsageMeter, type VoiceName } from "../src/contract/index";
import { mountBar, type BarHandle } from "../src/shell/bar";
import { languagePicker, pickedLocale } from "./lang";
import { showOrbs } from "./orb-preview";
import { calm, div, heldHost, hiddenFor, idle, settled, type HeldHost } from "./stand-kit";

// The intervals this page has alive, counted from here on: the bar's one ticker is the only one it may start.
const alive = new Set<number>();
const startInterval = window.setInterval.bind(window);
const stopInterval = window.clearInterval.bind(window);
window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
  const id = startInterval(handler, timeout, ...args);
  alive.add(id);
  return id;
}) as typeof window.setInterval;
window.clearInterval = (id?: number) => {
  if (id !== undefined) alive.delete(id);
  stopInterval(id);
};

// The animation frames this page has asked for, counted from here on: the bar and Home ask for none.
let frames = 0;
const pendingFrames = new Set<number>();
const askFrame = window.requestAnimationFrame.bind(window);
const dropFrame = window.cancelAnimationFrame.bind(window);
window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
  frames += 1;
  const id = askFrame((at) => {
    pendingFrames.delete(id);
    callback(at);
  });
  pendingFrames.add(id);
  return id;
}) as typeof window.requestAnimationFrame;
window.cancelAnimationFrame = (id: number) => {
  pendingFrames.delete(id);
  dropFrame(id);
};

const params = new URLSearchParams(location.search);
const root = document.documentElement;
const app = document.getElementById("app");
if (!app) throw new Error("no #app");

// -------------------------------------------------------------- the scenes

const NOW = Date.now();

const job = (id: string, title: string, doing: string, extra: Partial<Job> = {}): Job => ({
  id,
  kind: "agent",
  owner: { id: "claude-code", name: outside("Claude Code") },
  startedBy: { kind: "you", id: null, name: ours("You") },
  startedAt: NOW - 300_000,
  sessionId: null,
  title: outside(title),
  doing: outside(doing),
  progress: null,
  state: "running",
  needsYou: false,
  stop: yes,
  pause: no("This one cannot be paused."),
  ...extra,
});

const question = (id: string, text: string, extra: Partial<AgentQuestion> = {}): AgentQuestion => ({
  id,
  from: { kind: "agent", id: "gemini-cli", name: outside("Gemini CLI") },
  sessionId: null,
  jobId: null,
  text: outside(text),
  choices: [],
  multi: false,
  freeText: false,
  at: NOW - 30_000,
  answerHere: yes,
  ...extra,
});

const LONG_WORD = "Reorganisationsmassnahmenplanungsunterlagen_und_noch_mehr_Buchstaben_ohne_Leerzeichen";
const LONG_RU = "Подготовка многостраничного отчёта о результатах ежеквартальной проверки всех региональных подразделений";

type ChoiceMode = "always" | "when-in-use" | "never";

interface Scene {
  id: string;
  label: string;
  /** Opens Home when the scene starts (the same two presses a person makes). */
  home?: boolean;
  /** With Home: folds the sections that are open. */
  fold?: boolean;
  /** Opens the bar (not Home) first: what the scene does comes while it is open. */
  bar?: boolean;
  /** A made-up loudness instead of the stand-in's. */
  levels?: boolean;
  /** A moment to cause a little after the scene has mounted (once the opening pass is over). */
  drive?: "request" | "answer" | "finish" | "timer" | "quiet";
  /** The bar at rest: shrinks it now, or shows a still of its wake. */
  rest?: "small" | "wake";
  apply(stand: StandIn): void;
  /** What the theme is shown instead, for a state the stand-in cannot reach. */
  patch?(snap: Snapshot): Partial<Snapshot>;
}

const FIRST: readonly BarPart[] = ["who", "running", "lights"];
const SECOND: readonly BarPart[] = ["music", "timers", "usage", "today", "happened", "shelf"];
const setChoices = (stand: StandIn, mode: ChoiceMode, parts: readonly BarPart[] = FIRST): void => {
  for (const part of parts) void stand.ask({ type: "set-bar-choice", part, mode });
};

const shelfItem = (n: number, extra: Partial<ShelfItem> = {}): ShelfItem => ({
  id: `sh-p${n}`,
  name: outside(n % 3 === 0 ? `Screen picture ${n}` : `Harbour notes ${n}.txt`),
  kind: n % 3 === 0 ? "picture" : "file",
  from: n % 3 === 0 ? "captured" : "dropped",
  at: NOW - n * 600_000,
  bytes: n % 4 === 0 ? 3_400_000 : n % 3 === 0 ? null : 18_000 * n,
  heldFor: n === 1 ? "next-words" : null,
  send: yes,
  dragOut: no("Dragging out is not built yet."),
  ...extra,
});

const meter = (id: string, label: string, percent: number, hours: number): UsageMeter => ({
  id,
  label: ours(label),
  of: null,
  window: "five-hours",
  usedPercent: percent,
  resetsAt: NOW + hours * 3_600_000,
});

/** The sample with no request held, no question and nothing running. */
function quiet(stand: StandIn): void {
  void stand.ask({ type: "stop-everything" });
  for (const one of stand.snapshot().questions.questions) stand.controls.resolveQuestion(one.id, false);
  stand.controls.setRequestRoom({ feed: { state: "live" }, shown: false, count: 0, notes: [], place: null });
}

// ------------------------------------------------------------ the voice

/** The loudness of a made-up sentence: syllables that rise and fall, in words with gaps. */
function madeUpLevel(seconds: number): number {
  const word = seconds % 1.9;
  if (word > 1.5) return 0;
  // Syllables run into each other: between two the voice does not fall silent.
  const at = seconds / 0.21;
  const n = Math.floor(at);
  const k = (at - n) ** 2 * (3 - 2 * (at - n));
  const strength = (i: number): number => 0.4 + 0.55 * Math.abs(Math.sin(i * 12.9898));
  const ends = Math.min(1, word / 0.12, (1.5 - word) / 0.2);
  return Math.round((strength(n) * (1 - k) + strength(n + 1) * k) * ends * 100) / 100;
}

/** A stream of the made-up loudness while someone listens and the voice hears or speaks. */
const madeUpStream = (of: StandIn): ThemeStreams => ({
  voiceLevel(listener: (sample: LevelSample) => void) {
    const began = performance.now();
    const timer = window.setInterval(() => {
      const state = of.snapshot().voice.state;
      if (state === "listening" || state === "speaking") listener({ level: madeUpLevel((performance.now() - began) / 1000), who: state === "speaking" ? "peika" : "you" });
    }, 1000 / 60);
    return () => window.clearInterval(timer);
  },
  // The pointer as the stand-in has it, so the rim light still follows it.
  cursor: (listener) => of.streams.cursor(listener),
});

const ASKED = "Which boat gets us home before six on Saturday";
const ANSWER = "Take the 13:25. The 17:50 lands too late,";
const VOICE_WORDS: Partial<Record<VoiceName, string>> = { listening: ASKED, thinking: ASKED, speaking: ANSWER };
const speak = (stand: StandIn, state: VoiceName): void => {
  quiet(stand);
  stand.controls.setVoice(state, VOICE_WORDS[state]);
};
/** Who answers, as the line would say it. */
const answeredBy = (id: string, name: string) => (snap: Snapshot): Partial<Snapshot> => ({ line: { ...snap.line, answerer: { id, name: outside(name), place: "online" } } });

/** A whole conversation on the page's own timer: hears, thinks, speaks, and is ready again. */
let conversation: number | undefined;
function converse(stand: StandIn): void {
  quiet(stand);
  const began = performance.now();
  let last = "";
  const step = (): void => {
    const s = (performance.now() - began) / 1000;
    const said = (text: string, from: number): string => text.split(" ").slice(0, Math.max(0, Math.floor((s - from) / 0.28))).join(" ");
    const [state, words]: [VoiceName, string | undefined] = s < 4 ? ["listening", said(ASKED, 0.6) || undefined] : s < 6 ? ["thinking", ASKED] : s < 10 ? ["speaking", said(ANSWER, 6) || undefined] : ["ready", undefined];
    const now = `${state}|${words ?? ""}`;
    // Stopped, interrupted or muted by a press: the made-up conversation is over.
    if (last !== "" && stand.snapshot().voice.state !== last.split("|")[0]) {
      window.clearInterval(conversation);
      conversation = undefined;
      return;
    }
    if (now !== last) stand.controls.setVoice(state, words);
    last = now;
    if (state === "ready") {
      window.clearInterval(conversation);
      conversation = undefined;
    }
  };
  conversation = window.setInterval(step, 100);
  step();
}

const voiceScenes = (where: string, label: string, opts: Pick<Scene, "home" | "bar">): Scene[] => [
  ...(["listening", "thinking", "speaking", "stopped", "muted", "error"] as const).map((state): Scene => ({ id: `${where}${state}`, label: `${label}: ${state}`, ...opts, levels: true, apply: (stand) => speak(stand, state) })),
  ...([["gemini", "Gemini"], ["local", "Local model"], ["codex", "Codex"], ["other", "Someone else"]] as const).map(([id, name]): Scene => ({ id: `${where}${id}`, label: `${label}: ${name} speaks`, ...opts, levels: true, apply: (stand) => speak(stand, "speaking"), patch: answeredBy(id, name) })),
  { id: `${where}talk`, label: `${label}: conversation`, ...opts, levels: true, apply: (stand) => converse(stand) },
];

/** Koro's own window, at the top centre. */
const requestAt = (stand: StandIn, width: number): void =>
  stand.controls.setRequestRoom({ feed: { state: "live" }, shown: true, count: 1, notes: [], place: { edge: "top", align: "center", top: 52, width, height: 220 } });

const VOICE_SCENES: readonly Scene[] = [
  ...voiceScenes("voice", "Voice", { bar: true }),
  ...voiceScenes("homevoice", "Voice in Home", { home: true }),
  { id: "voicerest", label: "Voice from rest", levels: true, apply: (stand) => speak(stand, "listening") },
  {
    id: "voicerequest",
    label: "Voice, request: veil dropped",
    bar: true,
    levels: true,
    apply(stand) {
      speak(stand, "speaking");
      requestAt(stand, 420);
    },
  },
  {
    id: "voicemoved",
    label: "Voice, request: card moved",
    bar: true,
    levels: true,
    apply(stand) {
      speak(stand, "speaking");
      setChoices(stand, "always", [...FIRST, ...SECOND]);
      requestAt(stand, 420);
    },
  },
  {
    id: "homevoicerequest",
    label: "Voice in Home, request",
    home: true,
    levels: true,
    apply(stand) {
      speak(stand, "speaking");
      requestAt(stand, 420);
    },
  },
  {
    id: "voicelong",
    label: "Voice, long words",
    bar: true,
    levels: true,
    apply(stand) {
      quiet(stand);
      stand.controls.setVoice("speaking", Array.from({ length: 9 }, () => LONG_RU).join(" "));
    },
    patch: answeredBy("claude", "Claude <img src=x onerror=alert(1)> of the harbour office"),
  },
  {
    id: "voicenostop",
    label: "Voice, cannot be stopped",
    bar: true,
    levels: true,
    apply: (stand) => speak(stand, "speaking"),
    patch: (snap) => ({ voice: { ...snap.voice, stop: no("Only the app it runs in can stop it."), interrupt: no("It cannot be interrupted.") } }),
  },
];

const REST_SCENES: readonly Scene[] = [
  { id: "rest", label: "At rest: four running", apply: calm, patch: settled },
  { id: "rest-small", label: "At rest: shrunk to its small form", rest: "small", apply: calm, patch: settled },
  { id: "rest-wake", label: "At rest: waking, 300 ms in (still)", rest: "wake", apply: calm, patch: settled },
  { id: "rest-dot", label: "At rest: small with nothing running", rest: "small", patch: settled, apply: idle },
  { id: "rest-quiet", label: "At rest: Quiet's dot", patch: settled, apply(stand) { void stand.ask({ type: "set-quiet", on: true }); } },
  { id: "rest-hidden", label: "At rest: hidden for an hour", apply: calm, patch: hiddenFor(60) },
  { id: "rest-needs", label: "At rest: Codex needs you", apply() {} },
];
const SCENES: readonly Scene[] = [
  ...REST_SCENES,
  ...VOICE_SCENES,
  { id: "sample", label: "Sample", apply() {} },
  {
    id: "asks",
    label: "Agent asks",
    apply(stand) {
      stand.controls.addQuestion(
        question("q-pages", "Which pages should I rebuild first?", {
          multi: true,
          choices: [
            { id: "c-home", label: outside("Home"), note: null },
            { id: "c-fares", label: outside("Fares"), note: outside("The busiest one.") },
            { id: "c-contact", label: outside("Contact"), note: null },
          ],
        }),
      );
      stand.controls.addQuestion(question("q-title", "What should the report be called?", { freeText: true }));
    },
  },
  {
    id: "nothing",
    label: "Nothing running",
    apply(stand) {
      void stand.ask({ type: "stop-everything" });
      setChoices(stand, "always");
    },
  },
  {
    id: "feeds",
    label: "Feeds unavailable",
    apply(stand) {
      setChoices(stand, "always");
      for (const area of ["people", "jobs", "questions", "lights"] as const) {
        stand.controls.setFeed(area, { state: "unavailable", words: ours("Koro cannot say this yet.") });
      }
    },
  },
  {
    id: "yours",
    label: "Bar unavailable",
    apply(stand) {
      stand.controls.setFeed("bar", { state: "unavailable", words: ours("Koro cannot change the bar yet.") });
    },
  },
  {
    id: "long",
    label: "Long names",
    patch: (snap) => ({
      shelf: { ...snap.shelf, items: [shelfItem(1, { name: outside(LONG_WORD) }), shelfItem(2, { name: outside(LONG_RU) })] },
      happened: { ...snap.happened, items: [{ ...snap.happened.items[0]!, who: { kind: "agent", id: null, name: outside(LONG_WORD) }, text: outside(LONG_RU) }, ...snap.happened.items.slice(1)] },
      today: { ...snap.today, cards: [{ ...snap.today.cards[0]!, title: outside(LONG_RU), where: outside(LONG_WORD) }, ...snap.today.cards.slice(1)] },
    }),
    apply(stand) {
      stand.controls.addJob(job("j-long", LONG_WORD, LONG_WORD, { owner: { id: "local-model", name: outside(LONG_WORD) } }));
      stand.controls.addJob(job("j-ru", LONG_RU, LONG_RU, { needsYou: true }));
      const use: LightUse = {
        id: "u-long",
        who: { kind: "agent", id: "gemini-cli", name: outside(LONG_WORD) },
        what: outside(LONG_RU),
        job: null,
        since: NOW - 3_600_000,
        stop: yes,
      };
      stand.controls.setLight("see", "in-use", [use]);
      stand.controls.setMusic({ track: { title: outside(LONG_WORD), artist: outside(LONG_RU), album: outside(LONG_WORD) }, app: outside(LONG_WORD) });
      void stand.ask({ type: "start-timer", minutes: 7, name: LONG_RU.slice(0, 80) });
      setChoices(stand, "always", SECOND);
      stand.controls.addQuestion(
        question("q-long", LONG_RU, {
          from: { kind: "agent", id: null, name: outside(LONG_WORD) },
          choices: [
            { id: "c-a", label: outside(LONG_WORD), note: outside(LONG_RU) },
            { id: "c-b", label: outside("Ok"), note: null },
          ],
        }),
      );
    },
  },
  {
    id: "everything",
    label: "Everything on",
    apply: (stand) => setChoices(stand, "always", [...FIRST, ...SECOND]),
  },
  {
    id: "timer",
    label: "Timers",
    apply(stand) {
      void stand.ask({ type: "start-timer", minutes: 12, name: "Pasta" });
      void stand.ask({ type: "start-timer", minutes: 95, name: "Laundry" });
    },
  },
  {
    id: "done",
    label: "Timer done",
    apply: () => {},
    patch: (snap) => ({ timers: { ...snap.timers, items: [{ id: "ti-done", name: outside("Tea"), endsAt: NOW - 5_000, total: 300, state: "done" }, { id: "ti-pasta", name: outside("Pasta"), endsAt: Date.now() + 700_000, total: 720, state: "running" }] } }),
  },
  { id: "music", label: "Music playing", apply: (stand) => setChoices(stand, "always", ["music"]) },
  {
    id: "paused",
    label: "Music paused",
    apply(stand) {
      setChoices(stand, "always", ["music"]);
      stand.controls.setMusic({ playing: false });
    },
  },
  {
    id: "nomusic",
    label: "No music",
    apply(stand) {
      setChoices(stand, "always", ["music"]);
      stand.controls.setMusic({ track: null, playing: false, position: null, duration: null });
    },
  },
  {
    id: "usage",
    label: "Plan used high",
    apply: (stand) => setChoices(stand, "always", ["usage"]),
    patch: (snap) => ({ usage: { feed: snap.usage.feed, meters: [meter("u1", "Claude, five hours", 94, 1.5), meter("u2", "Claude, this week", 63, 80), { ...meter("u3", "Codex, this week", 18, 40), resetsAt: null }] } }),
  },
  { id: "today", label: "Today", apply: (stand) => setChoices(stand, "always", ["today"]) },
  { id: "happened", label: "What happened", apply: (stand) => setChoices(stand, "always", ["happened"]) },
  {
    id: "shelf",
    label: "Shelf",
    apply: (stand) => setChoices(stand, "always", ["shelf"]),
    patch: (snap) => ({ shelf: { ...snap.shelf, items: [1, 2, 3, 4, 5, 6].map((n) => shelfItem(n)), room: 18 } }),
  },
  {
    id: "fullshelf",
    label: "Shelf full",
    apply: (stand) => setChoices(stand, "always", ["shelf"]),
    patch: (snap) => ({ shelf: { ...snap.shelf, items: Array.from({ length: 24 }, (_, i) => shelfItem(i + 1)), room: 0 } }),
  },
  {
    id: "emptyshelf",
    label: "Shelf empty",
    apply(stand) {
      setChoices(stand, "always", ["shelf"]);
      void stand.ask({ type: "shelf-remove", id: "sh-1" });
      void stand.ask({ type: "shelf-remove", id: "sh-2" });
    },
  },
  {
    id: "quick",
    label: "Quiet on",
    apply(stand) {
      void stand.ask({ type: "set-quiet", on: true });
    },
  },
  {
    id: "feedsmore",
    label: "Feeds down (the rest)",
    apply(stand) {
      setChoices(stand, "always", [...FIRST, ...SECOND]);
      for (const area of ["music", "timers", "usage", "today", "happened", "shelf", "quick", "line"] as const) {
        stand.controls.setFeed(area, { state: "unavailable", words: ours("Koro cannot say this yet.") });
      }
    },
  },
  {
    id: "plan89",
    label: "Plan used 89",
    apply: (stand) => setChoices(stand, "when-in-use", ["usage"]),
    patch: (snap) => ({ usage: { feed: snap.usage.feed, meters: [meter("u1", "Claude, five hours", 89, 1.5), meter("u2", "Claude, this week", 63, 80)] } }),
  },
  {
    id: "plan90",
    label: "Plan used 90",
    apply: (stand) => setChoices(stand, "when-in-use", ["usage"]),
    patch: (snap) => ({ usage: { feed: snap.usage.feed, meters: [meter("u1", "Claude, five hours", 90, 1.5), meter("u2", "Claude, this week", 63, 80)] } }),
  },
  {
    id: "cardplain",
    label: "Card, no need",
    patch: (snap) => ({ today: { ...snap.today, cards: snap.today.cards.map((one) => ({ ...one, attention: false })) } }),
    apply() {},
  },
  {
    id: "cardneed",
    label: "Card needs you",
    patch: (snap) => ({ today: { ...snap.today, cards: snap.today.cards.map((one, i) => ({ ...one, attention: i === 0 })) } }),
    apply() {},
  },
  {
    id: "shelfplain",
    label: "Shelf, not held",
    patch: (snap) => ({ shelf: { ...snap.shelf, items: [2, 3].map((n) => shelfItem(n)) } }),
    apply() {},
  },
  {
    id: "shelfheld",
    label: "Shelf, held",
    patch: (snap) => ({ shelf: { ...snap.shelf, items: [1, 2, 3].map((n) => shelfItem(n)) } }),
    apply() {},
  },
  { id: "hiddenall", label: "Everything hidden", apply: (stand) => setChoices(stand, "never", [...FIRST, ...SECOND]) },
  { id: "homequiet", label: "Home quiet", home: true, apply: (stand) => quiet(stand) },
  {
    id: "homequestion",
    label: "Home question",
    home: true,
    apply(stand) {
      quiet(stand);
      stand.controls.addQuestion(
        question("q-home", "Which pages should I rebuild first?", {
          choices: [
            { id: "c-home", label: outside("Home"), note: null },
            { id: "c-fares", label: outside("Fares"), note: null },
            { id: "c-contact", label: outside("Contact"), note: null },
          ],
        }),
      );
    },
  },
  { id: "homerequest", label: "Home request held", home: true, apply() {} },
  {
    id: "homeneeds",
    label: "Home needs you",
    home: true,
    apply(stand) {
      quiet(stand);
      stand.controls.addJob(job("j-need", "Rebuild the fares page", "Waiting for you", { needsYou: true }));
    },
  },
  {
    id: "homebusy",
    label: "Home busy",
    home: true,
    apply(stand) {
      // Jobs keep running; only the request and the questions are put away, so the sentence is about a job.
      for (const one of stand.snapshot().questions.questions) stand.controls.resolveQuestion(one.id, false);
      stand.controls.setRequestRoom({ feed: { state: "live" }, shown: false, count: 0, notes: [], place: null });
      setChoices(stand, "always", [...FIRST, ...SECOND]);
      void stand.ask({ type: "start-timer", minutes: 12, name: "Pasta" });
    },
    patch: (snap) => ({
      shelf: { ...snap.shelf, items: [1, 2, 3].map((n) => shelfItem(n)) },
      usage: { feed: snap.usage.feed, meters: [meter("u1", "Claude, five hours", 94, 1.5), meter("u2", "Claude, this week", 63, 80)] },
    }),
  },
  { id: "homefolded", label: "Home folded", home: true, fold: true, apply: (stand) => quiet(stand) },
  {
    id: "homeempty",
    label: "Home empty wings",
    home: true,
    apply: (stand) => quiet(stand),
    patch: (snap) => ({
      people: { ...snap.people, people: [] },
      usage: { ...snap.usage, meters: [] },
      today: { ...snap.today, cards: [] },
      happened: { ...snap.happened, items: [] },
      shelf: { ...snap.shelf, items: [] },
      timers: { ...snap.timers, items: [] },
      music: { ...snap.music, playing: false },
      conversations: { ...snap.conversations, items: [] },
    }),
  },
  {
    id: "homefeeds",
    label: "Home feeds unavailable",
    home: true,
    apply(stand) {
      setChoices(stand, "always", [...FIRST, ...SECOND]);
      for (const area of ["requestRoom", "questions", "jobs", "people", "lights", "usage", "today", "happened", "shelf", "timers", "music", "conversations", "quick"] as const) {
        stand.controls.setFeed(area, { state: "unavailable", words: ours("Koro cannot say this yet.") });
      }
    },
  },
  { id: "moment-start", label: "Moment: start-up", apply() {} },
  { id: "moment-open", label: "Moment: the bar opening", bar: true, apply() {} },
  { id: "moment-home", label: "Moment: Home arriving", home: true, apply() {} },
  { id: "moment-request", label: "Moment: a request arriving", bar: true, drive: "request", apply() {} },
  { id: "moment-answer", label: "Moment: an answer landing", bar: true, drive: "answer", apply() {} },
  { id: "moment-finish", label: "Moment: an agent finishing", bar: true, drive: "finish", apply() {} },
  { id: "moment-timer", label: "Moment: a timer ending", bar: true, drive: "timer", apply() {} },
  { id: "moment-quiet", label: "Moment: quiet mode on", bar: true, drive: "quiet", apply() {} },
  { id: "always", label: "Bar: always", apply: (stand) => setChoices(stand, "always") },
  { id: "never", label: "Bar: never", apply: (stand) => setChoices(stand, "never") },
  {
    id: "off",
    label: "A light turned off",
    apply(stand) {
      void stand.ask({ type: "set-light", light: "hear", on: false });
    },
  },
];

// ------------------------------------------------------------ the page

const locale = pickedLocale();
const frame = div("bv-frame");
const readout = div("bv-readout");
const homeLine = div("bv-readout");
const motionLine = div("bv-readout");
/** `?motion=follow|full|reduced`; anything else is `follow`. */
const motionFrom = (value: string | null): "follow" | "full" | "reduced" => (value === "full" || value === "reduced" ? value : "follow");
let motionChoice = motionFrom(params.get("motion"));
let stand: StandIn = createStandIn();
let handle: BarHandle | null = null;
let homes = 0;
let talks = 0;
let sceneId = SCENES.some((one) => one.id === params.get("scene")) ? (params.get("scene") ?? "rest") : "rest";
let width = ["1366", "800", "400"].includes(params.get("width") ?? "") ? Number(params.get("width")) : 1366;
let direction: "ltr" | "rtl" = params.get("dir") === "rtl" ? "rtl" : "ltr";

/** Reports once the handlers of a press or a change have run. */
function watch(): void {
  void Promise.resolve().then(report);
}

/** What the last ten seconds or so of pictures cost, and when they were drawn. */
let drawn = 0;
let threads = 0;
let costs: number[] = [];
let times: number[] = [];
const wantedThreads = [92, 60, 36].find((count) => String(count) === params.get("threads"));
const voiceLine = div("bv-readout");
function onVoiceFrame(ms: number, count: number): void {
  drawn += 1;
  threads = count;
  costs.push(ms);
  times.push(performance.now());
  if (costs.length > 900) {
    costs = costs.slice(-600);
    times = times.slice(-600);
  }
}
const part = (list: readonly number[], k: number): number => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * k))] ?? 0;
function voiceReport(): string {
  const gaps = times.slice(1).map((at, i) => at - (times[i] ?? at));
  return `voice: pictures ${drawn}; script ms median ${part(costs, 0.5).toFixed(2)} p95 ${part(costs, 0.95).toFixed(2)}; frame ms median ${part(gaps, 0.5).toFixed(1)} p95 ${part(gaps, 0.95).toFixed(1)}; threads ${threads}; frame pending ${pendingFrames.size > 0}; frames asked ${frames}; intervals ${alive.size}; forced colours: no canvas, the card only`;
}
// Read by a press, not by a timer: the page must be still when the voice is.
const voiceButton = document.createElement("button");
voiceButton.type = "button";
voiceButton.textContent = "Read the voice's cost";
// The resting bar's frames, read by a press: at rest nothing may be pending.
const restLine = div("bv-readout");
const restButton = document.createElement("button");
restButton.type = "button";
restButton.textContent = "Read the resting bar's frames";
restButton.addEventListener("click", () => {
  restLine.textContent = `rest: ${handle?.rest.form() ?? "-"}; frames so far ${handle?.rest.frames() ?? 0}; a frame pending ${handle?.rest.pending() ?? false}`;
});
voiceButton.addEventListener("click", () => {
  voiceLine.textContent = voiceReport();
});

// ------------------------------------------------------------ the moments

/** What the page shows instead of the stand-in's, for what the stand-in cannot do by itself (a job leaving, a timer ending). */
let view: HeldHost | null = null;
let mounted = 0;
/** Each moment is caused by changing what the snapshot shows, and nothing else. */
const drives: Record<NonNullable<Scene["drive"]>, () => void> = {
  request() {
    const room = stand.snapshot().requestRoom;
    stand.controls.setRequestRoom({ ...room, feed: { state: "live" }, shown: true, count: room.count + 1 });
  },
  answer() {
    const first = stand.snapshot().questions.questions[0];
    if (first) stand.controls.resolveQuestion(first.id, false);
  },
  finish() {
    const jobs = stand.snapshot().jobs;
    const gone = jobs.jobs.find((one) => one.kind === "agent");
    view?.hold({ jobs: { ...jobs, jobs: jobs.jobs.filter((one) => one.id !== gone?.id) } });
  },
  timer() {
    const timers = stand.snapshot().timers;
    view?.hold({ timers: { ...timers, items: timers.items.map((one) => ({ ...one, state: "done" as const })) } });
  },
  quiet() {
    void stand.ask({ type: "set-quiet", on: true });
  },
};
/** A pause that is an animation's own: no timer. */
const pause = (ms: number): Promise<void> => frame.animate([{ opacity: 1 }, { opacity: 1 }], { duration: ms }).finished.then(() => undefined);
const click = (selector: string): void => frame.querySelector<HTMLElement>(selector)?.click();
/** Ctrl+Shift+K: Home opens under the resting bar. */
const openHome = (): void => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "K", ctrlKey: true, shiftKey: true, bubbles: true }));
const STEPS: readonly { name: string; run(): void }[] = [
  { name: "start-up", run: () => mount() },
  { name: "the bar opening", run: () => click(".pk-bar-tab .pk-bar-dot") },
  { name: "Home arriving", run: openHome },
  { name: "a request arriving", run: () => { drives.request(); } },
  { name: "an answer landing", run: drives.answer },
  { name: "an agent finishing", run: drives.finish },
  { name: "a timer ending", run: drives.timer },
  { name: "quiet mode on", run: drives.quiet },
];
const momentsLine = div("bv-readout");
const momentsButton = document.createElement("button");
momentsButton.type = "button";
momentsButton.textContent = "Play the moments";
let playing = false;
momentsButton.addEventListener("click", () => {
  if (playing) return;
  playing = true;
  momentsButton.setAttribute("aria-disabled", "true");
  const names: string[] = [];
  void (async () => {
    for (const [at, step] of STEPS.entries()) {
      if (at > 0) await pause(2500);
      step.run();
      names.push(step.name);
      momentsLine.textContent = `moments: ${names.join(", ")}`;
    }
    playing = false;
    momentsButton.removeAttribute("aria-disabled");
  })();
});

// Koro's window lets clicks through away from what the theme draws, so it sends the pointer (the rim light follows it): the frame stands in.
frame.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse") return;
  const box = frame.getBoundingClientRect();
  stand.controls.cursorAt({ x: event.clientX - box.left, y: event.clientY - box.top });
});
frame.addEventListener("pointerleave", () => stand.controls.cursorAt(null));

function mount(): void {
  handle?.dispose();
  const turn = ++mounted;
  window.clearInterval(conversation);
  conversation = undefined;
  drawn = 0;
  costs = [];
  times = [];
  frame.replaceChildren(
    div("bv-desk", div("bv-window", "A window on the desktop, behind the bar."), div("bv-window", "Another window."), div("bv-window", "A third one.")),
  );
  stand = createStandIn();
  stand.subscribe(watch);
  if (motionChoice !== "follow") void stand.ask({ type: "set-motion", motion: motionChoice });
  const scene = SCENES.find((one) => one.id === sceneId);
  if (scene?.bar !== true) scene?.apply(stand);
  const patch = scene?.patch;
  view = heldHost(stand, { ...(patch === undefined ? {} : { patch }), ...(scene?.levels === true ? { streams: madeUpStream(stand) } : {}) });
  const host = view.host;
  handle = mountBar(frame, host, { locale, dir: direction, onHome: () => { homes += 1; report(); }, onTalk: () => { talks += 1; report(); }, voice: { onFrame: onVoiceFrame, ...(wantedThreads === undefined ? {} : { threads: wantedThreads }) } });
  if (scene?.home === true || params.get("home") === "1") {
    openHome();
  }
  if (scene?.bar === true) {
    frame.querySelector<HTMLElement>(".pk-bar-tab .pk-bar-dot")?.click();
    scene.apply(stand);
  }
  if (scene?.rest === "small") handle.rest.shrinkNow();
  if (scene?.rest === "wake") handle.rest.wakeAt(300);
  const driven = scene?.drive;
  if (driven !== undefined) {
    void pause(1400).then(() => {
      if (turn === mounted) drives[driven]();
    });
  }
  report();
}

/** Bar width at this frame, the last geometry told to Koro, and the home presses. */
function report(): void {
  const bar = frame.querySelector(".pk-bar");
  const size = frame.querySelector(".pk-bar-theme")?.getAttribute("data-size") ?? "rest";
  const rect = bar?.getBoundingClientRect();
  const areas = stand.controls.pressAreas(size === "home" ? "home" : size === "bar" ? "bar" : "rest");
  const dots = stand.controls.dotPlaces();
  readout.textContent = `size ${size}; frame ${Math.round(frame.getBoundingClientRect().width)} px; bar ${size === "bar" && rect ? Math.round(rect.width) : "-"} px wide; press areas ${JSON.stringify(areas)}; dots ${JSON.stringify(dots)}; intervals ${alive.size}; frames drawn ${frames}; rest ${handle?.rest.form() ?? "-"}, its frames ${handle?.rest.frames() ?? 0}, one pending ${handle?.rest.pending() ?? false}`;
  drawRequest();
  const system = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduces" : "allows";
  motionLine.textContent = `motion: data-motion=${frame.querySelector(".pk-bar-theme")?.getAttribute("data-motion") ?? "none"}; the system ${system} motion; the setting is ${stand.snapshot().quick.motion}`;
  homeLine.textContent = `Home opened: ${homes} time${homes === 1 ? "" : "s"}; Talk pressed: ${talks}`;
}

/** Stands for Koro's own request window, where the snapshot says it is, so a panel moving clear of it can be seen. */
function drawRequest(): void {
  const room = stand.snapshot().requestRoom;
  const place = room.shown ? room.place : null;
  let box = frame.querySelector<HTMLElement>(".bv-request");
  if (!place) {
    box?.remove();
    return;
  }
  if (!box) {
    box = div("bv-request", "Koro's own window: a request is waiting for your click.");
    frame.insertBefore(box, frame.querySelector(".pk-bar-theme"));
  }
  box.style.width = `${place.width}px`;
  box.style.height = `${place.height}px`;
  box.style.top = `${place.top}px`;
  box.style.left = `${(frame.getBoundingClientRect().width - place.width) / 2}px`;
}

function group(label: string, options: [string, string][], current: string, pick: (value: string) => void): HTMLElement {
  const wrap = div("bv-group");
  const name = document.createElement("span");
  name.textContent = label;
  wrap.append(name);
  const buttons: [HTMLButtonElement, string][] = options.map(([value, text]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.setAttribute("aria-pressed", String(value === current));
    button.addEventListener("click", () => {
      for (const [other, v] of buttons) other.setAttribute("aria-pressed", String(v === value));
      pick(value);
    });
    wrap.append(button);
    return [button, value];
  });
  return wrap;
}

/**
 * The scenes: the ones in the Koro glass look (the bar at rest) first, the
 * rest folded under "Before glass (old look)". One scene is pressed across both.
 */
function sceneGroups(): HTMLElement[] {
  const pick = (value: string): void => {
    sceneId = value;
    for (const button of document.querySelectorAll<HTMLButtonElement>(".bv-scenes button")) button.setAttribute("aria-pressed", String(button.dataset["scene"] === value));
    mount();
  };
  const buttons = (list: readonly Scene[]): HTMLButtonElement[] =>
    list.map((one) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = one.label;
      button.dataset["scene"] = one.id;
      button.setAttribute("aria-pressed", String(one.id === sceneId));
      button.addEventListener("click", () => pick(one.id));
      return button;
    });
  const label = (text: string): HTMLSpanElement => {
    const name = document.createElement("span");
    name.textContent = text;
    return name;
  };
  const glass = div("bv-group bv-scenes", label("Scene (glass)"), ...buttons(REST_SCENES));
  const old = document.createElement("details");
  old.className = "bv-old";
  // Open from the start only when the page starts on one of them.
  old.open = !REST_SCENES.some((one) => one.id === sceneId);
  const summary = document.createElement("summary");
  summary.textContent = "Before glass (old look)";
  old.append(summary, div("bv-group bv-scenes", ...buttons(SCENES.filter((one) => !REST_SCENES.includes(one)))));
  return [glass, old];
}

const setTheme = (value: string): void => {
  if (value === "system") delete root.dataset["theme"];
  else root.dataset["theme"] = value;
};
const startTheme = params.get("mode");
if (startTheme === "light" || startTheme === "dark") root.dataset["theme"] = startTheme;
if (params.get("text") === "200") root.style.fontSize = "200%";

const toolbar = div(
  "bv-bar",
  group("Screen", [["1366", "1366"], ["800", "800"], ["400", "400"]], String(width), (value) => {
    width = Number(value);
    frame.style.width = `${width}px`;
    report();
  }),
  ...sceneGroups(),
  group("Theme", [["system", "System"], ["light", "Light"], ["dark", "Dark"]], startTheme === "light" || startTheme === "dark" ? startTheme : "system", setTheme),
  group("Text", [["100", "100%"], ["200", "200%"]], params.get("text") === "200" ? "200" : "100", (value) => {
    root.style.fontSize = `${value}%`;
  }),
  group("Motion", [["follow", "Follow the system"], ["full", "Full"], ["reduced", "Reduced"]], motionChoice, (value) => {
    motionChoice = motionFrom(value);
    void stand.ask({ type: "set-motion", motion: motionChoice });
  }),
  group("Direction", [["ltr", "LTR"], ["rtl", "RTL"]], direction, (value) => {
    direction = value === "rtl" ? "rtl" : "ltr";
    mount();
  }),
  languagePicker(),
);

if (params.has("orb")) {
  showOrbs(app, params, { frames: () => frames, pending: () => pendingFrames.size, intervals: () => alive.size });
} else {
  frame.style.width = `${width}px`;
  app.append(toolbar, div("bv-stage", frame, readout, motionLine, homeLine, momentsButton, momentsLine, voiceLine, voiceButton, restLine, restButton));
  frame.addEventListener("click", watch);
  document.addEventListener("keyup", watch);
  mount();
  if (typeof ResizeObserver === "function") new ResizeObserver(watch).observe(frame);
}
