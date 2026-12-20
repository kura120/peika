// Voice in the Plain theme: the host's areas from what the page's voice
// reports (src/host/voice.ts), and the whole way from Rust's events through
// the runtime to the snapshot and the box (src/plain-voice.ts, src/shell/).

import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calls, emit, sent } from "./tauri.mjs";
import { installFakeDom } from "./fakedom.mjs";

const dom = installFakeDom();
const { DEFAULT_SETTINGS, State } = await import("../src/core/state.ts");
const { createHost } = await import("../src/host/host.ts");
const { turnsOf, voiceAreas } = await import("../src/host/voice.ts");
const { plainVoice, MISS_MS } = await import("../src/plain-voice.ts");
const { VoiceTurns } = await import("../src/voice/turn.ts");
const { readIsland, MAX_CHOICES, MAX_LINE, MAX_SAID, MAX_STEPS } = await import("../src/contract/index.ts");
const { mountBar } = await import("../src/shell/bar.ts");

const settled = async () => {
  for (let i = 0; i < 12; i += 1) await new Promise((next) => setImmediate(next));
};
const REPORT = { state: "ready", reason: null, words: null, heard: null, question: null, turn: null };
/** Puts an answer in the place of the three tiers, which have their own tests. */
let tiers = null;
const answers = (fn) => {
  tiers = fn;
};
VoiceTurns.prototype.hear = async function (sentence, how) {
  return await tiers.call(this, how, sentence);
};
const done = (message, outcome = "success") => ({ taken: true, rest: false, result: { outcome, message } });

const open = [];
beforeEach(() => {
  calls.length = 0;
  State.settings = structuredClone(DEFAULT_SETTINGS);
});
afterEach(() => {
  for (const one of open.splice(0)) one();
});

/** The page as boot-plain.ts joins it: voice, host and bar. */
async function page({ bar = true } = {}) {
  const paused = { on: false };
  const opened = [];
  let handle = null;
  const voice = plainVoice({ host: () => host, bar: () => handle, paused, setPaused: async (on) => void (paused.on = on), openSettings: () => opened.push("voice") });
  const host = createHost({ sessions: async () => ({ version: 1, revision: 1, sessions: [] }), requests: async () => ({ version: 1, revision: 1, requests: [] }), follow: async () => () => {}, voice: voice.port }, {});
  const root = dom.root();
  const esc = { asked: [], held: true };
  const holdEsc = async (on) => {
    esc.asked.push(on);
    return on && esc.held;
  };
  if (bar) handle = mountBar(root, host, { locale: "en", onTalk: () => voice.talk(), holdEsc });
  await host.ready();
  await voice.start(structuredClone(DEFAULT_SETTINGS));
  emit("voice-status", "listening");
  open.push(() => {
    voice.dispose();
    handle?.dispose();
    host.dispose();
  });
  const snap = () => host.snapshot();
  const say = (phase, text = "", more = {}) => emit("voice", { phase, text, ...more });
  return { voice, host, snap, say, opened, paused, handle: () => handle, root, esc };
}

// ---------------------------------------------------------------- the areas

test("every state voice can be in passes the contract's reader, and says what can be done in it", async () => {
  const { host } = await page({ bar: false });
  const whole = host.snapshot();
  for (const state of ["ready", "listening", "thinking", "speaking", "stopped", "muted", "error"]) {
    const { voice, questions } = voiceAreas({ ...REPORT, state, reason: state === "stopped" ? "The voice is off." : null });
    const read = readIsland({ ...whole, voice, questions });
    assert.deepEqual(read.voice, voice, state);
    assert.equal(voice.open, ["listening", "thinking", "speaking"].includes(state), state);
    assert.equal(voice.stop.ok, voice.open, state);
    assert.equal(voice.interrupt.ok, state === "speaking" || state === "thinking", state);
    assert.equal(voice.mute.ok, false, "there is no voice-only mute, and the theme does not offer one");
  }
});

test("a question, its answers and a turn keep to the contract's bounds", async () => {
  const { host } = await page({ bar: false });
  const long = "word ".repeat(2000);
  const areas = voiceAreas({
    ...REPORT,
    state: "listening",
    words: { text: long, final: false },
    question: { id: "voice-q-1", text: long, choices: Array.from({ length: 9 }, (_, at) => ({ label: `${at} ${long}`, hint: at === 0 ? long : "" })), freeText: false, at: 5 },
    turn: { id: "voice-1", said: long, steps: Array.from({ length: 20 }, (_, at) => ({ id: `s${at}`, label: long, state: "done" })), answer: `${long}\n${long}` },
  });
  const read = readIsland({ ...host.snapshot(), voice: areas.voice, questions: areas.questions, turn: areas.turn });
  assert.deepEqual(read.voice, areas.voice);
  assert.deepEqual(read.questions, areas.questions);
  assert.deepEqual(read.turn, areas.turn);
  assert.ok(areas.voice.words.text.text.length <= MAX_SAID && areas.voice.words.text.text.startsWith("…"), "the newest words stay");
  assert.equal(areas.questions.questions[0].choices.length, MAX_CHOICES);
  assert.ok(areas.questions.questions[0].text.text.length <= MAX_LINE);
  assert.equal(areas.turn.steps.length, MAX_STEPS);
  assert.equal(areas.turn.steps.at(-1).id, "s19", "the newest steps");
});

test("the turn on show: voice's over a typed one, the newer of two, and an old answer is not brought back", () => {
  const turn = (id, answer = null) => ({ feed: { state: "live" }, id, said: null, steps: [], goesTo: null, answer, stop: { ok: true } });
  const text = { line: { source: "peika", text: "ok" }, text: { source: "peika", text: "ok" }, undo: null, timerId: null };
  const t = turnsOf();
  assert.equal(t.now(), null);
  t.typed(turn("chat-1", text));
  assert.equal(t.now().id, "chat-1");
  t.voice(turn("voice-1"));
  assert.equal(t.now().id, "voice-1");
  t.voice(null);
  assert.equal(t.now().id, null, "the answer from before is gone");
  t.voice(turn("voice-2", text));
  t.typed(turn(null));
  assert.equal(t.now().id, "voice-2", "a chat with nothing to show takes nothing away");
  t.typed(turn("chat-2"));
  assert.equal(t.now().id, "chat-2");
  t.voice(turn("voice-2", text));
  assert.equal(t.now().id, "chat-2", "voice's old answer, told of again as its state changes, stays under it");
  t.typed(turn("chat-2", text));
  t.voice(turn("voice-2", text));
  assert.deepEqual([t.now().id, t.now().answer], ["chat-2", text]);
  t.typed(turn("chat-2"));
  t.voice(turn("voice-3"));
  t.voice(null);
  assert.equal(t.now().id, "chat-2", "a typed one still under way comes back");
});

// ------------------------------------------------------------ the whole way

test("a command: listening with its words, thinking with its steps, the answer, and ready again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { snap, say, handle } = await page();
  assert.equal(snap().voice.state, "ready");
  let go;
  answers(async (how) => {
    how.taken();
    how.waiting("Looking");
    await new Promise((ok) => (go = ok));
    return done("It is ten past four.");
  });
  say("woke");
  assert.equal(snap().voice.state, "listening");
  say("partial", "what time");
  assert.deepEqual([snap().voice.words.text.text, snap().voice.words.final], ["what time", false]);
  say("final", "what time is it", { turn: 1 });
  await settled();
  assert.equal(snap().voice.state, "thinking");
  assert.equal(snap().turn.said.text.text, "what time is it");
  assert.equal(snap().turn.said.by, "voice");
  assert.equal(snap().turn.steps.at(-1).label.text, "Looking");
  assert.equal(snap().turn.steps.at(-1).state, "working");
  assert.equal(snap().turn.stop.ok, true);
  go();
  await settled();
  assert.equal(snap().turn.answer.line.text, "It is ten past four.");
  assert.ok(snap().turn.steps.every((step) => step.state === "done"));
  assert.equal(snap().voice.state, "ready");
  t.mock.timers.tick(30_000);
  await settled();
  assert.equal(snap().voice.open, false);
  assert.equal(handle().at(), "rest");
});

test("a command that fails says so in a step, and one that takes its place starts anew", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { snap, say } = await page({ bar: false });
  answers((how) => {
    how.taken();
    return done("That cannot be shown right now", "failure");
  });
  say("woke");
  say("final", "open the wardrobe", { turn: 1 });
  await settled();
  assert.equal(snap().turn.steps.at(-1).state, "failed");
  const first = snap().turn.id;
  say("woke");
  assert.equal(snap().turn.id, null);
  say("final", "again", { turn: 2 });
  await settled();
  assert.notEqual(snap().turn.id, first);
});

test("nothing heard is said for a few seconds and then let go", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { snap, say } = await page({ bar: false });
  say("woke");
  say("missed");
  assert.equal(snap().voice.state, "ready");
  assert.ok(snap().voice.heard.text.length > 0);
  assert.equal(snap().turn.id, null, "no turn, no answer");
  t.mock.timers.tick(MISS_MS);
  assert.equal(snap().voice.heard, null);
});

test("Stop ends what runs: Rust is told, the turn is gone, and a late answer is for nobody", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, snap, say } = await page({ bar: false });
  let go;
  answers(async (how) => {
    how.taken();
    how.waiting("Looking");
    await new Promise((ok) => (go = ok));
    return done("Too late.");
  });
  assert.equal((await host.ask({ type: "voice-stop" })).ok, false, "nothing is open");
  say("woke");
  say("final", "look it up", { turn: 1 });
  await settled();
  calls.length = 0;
  assert.deepEqual(await host.ask({ type: "stop-turn" }), { ok: true });
  assert.equal(snap().voice.open, false);
  assert.equal(snap().turn.id, null);
  assert.equal(sent("voice_cancel").length, 1);
  go();
  await settled();
  assert.equal(snap().turn.id, null);
});

test("a question: its answers in order, a press goes on with the turn, a wrong one is refused", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, snap, say } = await page({ bar: false });
  let answered;
  answers(async function (how) {
    how.taken();
    answered = await this.askUser({ kind: "choice", question: "Which one?", options: [{ id: "a b", label: "One", hint: "the first" }, { id: "é", label: "Two" }] });
    return done("Two, then.");
  });
  assert.equal(snap().questions.feed.state, "unavailable");
  say("woke");
  say("final", "open it", { turn: 1 });
  await settled();
  const [question] = snap().questions.questions;
  assert.equal(snap().voice.state, "listening");
  assert.equal(question.text.text, "Which one?");
  assert.deepEqual(question.choices.map((one) => [one.id, one.label.text, one.note?.text ?? null]), [["c1", "One", "the first"], ["c2", "Two", null]]);
  assert.equal((await host.ask({ type: "answer-question", id: question.id, choiceIds: ["c9"] })).ok, false);
  assert.equal(answered, undefined);
  assert.equal(sent("voice_talk").length, 1, "only the runtime listens for the answer");
  assert.deepEqual(await host.ask({ type: "answer-question", id: question.id, choiceIds: ["c2"] }), { ok: true });
  await settled();
  assert.deepEqual(answered, { kind: "choice", id: "é" });
  assert.equal(snap().questions.questions.length, 0);
  assert.equal(snap().turn.answer.line.text, "Two, then.");
});

test("yes and no are two answers; words are confirmed as shown", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, snap, say } = await page({ bar: false });
  let answered;
  let question = { kind: "yes_no", question: "Sure?" };
  answers(async function (how) {
    how.taken();
    answered = await this.askUser(question);
    return done("ok");
  });
  say("woke");
  say("final", "do it", { turn: 1 });
  await settled();
  assert.deepEqual(snap().questions.questions[0].choices.map((one) => one.label.text), ["Yes", "No"]);
  await host.ask({ type: "answer-question", id: snap().questions.questions[0].id, choiceIds: ["c2"] });
  await settled();
  assert.deepEqual(answered, { kind: "yes_no", yes: false });
  question = { kind: "text", question: "What shall it say?", value: "milk" };
  say("woke");
  say("final", "note it", { turn: 2 });
  await settled();
  const asked = snap().questions.questions[0];
  assert.equal(asked.freeText, true);
  assert.equal(snap().voice.words.text.text, "milk");
  assert.equal((await host.ask({ type: "answer-question", id: asked.id, choiceIds: [], text: " " })).ok, false);
  await host.ask({ type: "answer-question", id: asked.id, choiceIds: [], text: "milk and eggs" });
  await settled();
  assert.deepEqual(answered, { kind: "text", value: "milk and eggs" });
});

test("Talk asks Rust to listen only when the voice is on; else it opens Peika's window on Voice", async () => {
  const { voice, opened, snap } = await page({ bar: false });
  voice.talk();
  assert.equal(sent("voice_talk").length, 1);
  for (const [status, state] of [["off", "stopped"], ["paused", "muted"], ["microphone", "error"], ["noEngine", "error"], ["failed", "error"]]) {
    emit("voice-status", status);
    assert.equal(snap().voice.state, state, status);
    assert.ok(snap().voice.reason.text.length > 0, status);
    voice.talk();
  }
  assert.equal(sent("voice_talk").length, 1);
  assert.equal(opened.length, 5);
});

test("the level reaches a listener only while voice listens, and ends at zero", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, say } = await page({ bar: false });
  const heard = [];
  const stop = host.streams.voiceLevel((sample) => heard.push(sample));
  emit("voice-level", 0.4);
  assert.equal(heard.length, 0);
  say("woke");
  emit("voice-level", 0.4567);
  assert.deepEqual(heard, [{ level: 0.46, who: "you" }]);
  say("cancelled");
  assert.deepEqual(heard.at(-1), { level: 0, who: "you" });
  const n = heard.length;
  stop();
  say("woke");
  emit("voice-level", 0.9);
  assert.equal(heard.length, n);
});

test("a view voice opens is the bar's own, once the turn is over; one the theme lacks is said not to be", async (t) => {
  const { handle, say, snap } = await page();
  let came;
  let view = "overview";
  answers(async function (how) {
    how.taken();
    came = await this.registry.execute({ name: "show_view", arguments: { view } }, { origin: "local", ask: async () => ({ kind: "dropped" }), working: () => {} });
    return came.status === "done" ? done("Here.") : done("No.", "failure");
  });
  say("woke");
  say("final", "open home", { turn: 1 });
  await new Promise((ok) => setTimeout(ok, 400));
  assert.equal(came.status, "done");
  assert.equal(handle().at(), "home", "and the box that goes does not close it");
  assert.equal(snap().turn.id, null);
  view = "wardrobe";
  say("woke");
  say("final", "open the wardrobe", { turn: 2 });
  await settled();
  assert.equal(came.status, "failed");
  assert.equal(snap().turn.steps.at(-1).state, "failed");
  void t;
});

test("a question takes the box: its rows are pressed once, and the box goes on with the turn", async () => {
  const { root, say, snap } = await page();
  let answered;
  answers(async function (how) {
    how.taken();
    answered = await this.askUser({ kind: "choice", question: "Which one?", options: [{ id: "a", label: "One" }, { id: "b", label: "Two" }] });
    return done("Two, then.");
  });
  say("woke");
  say("final", "open it", { turn: 1 });
  await new Promise((ok) => setTimeout(ok, 250));
  const walk = [...root.walk()];
  const box = walk.find((node) => node.classList.contains("pk-ask"));
  assert.equal(box.dataset["face"], "question");
  const rows = [...box.walk()].filter((node) => node.classList.contains("pk-q-row"));
  assert.equal(rows.length, 2);
  assert.match(rows[1].textContent, /2.*Two.*Ctrl Shift 2/);
  rows[1].fire("click");
  rows[1].fire("click");
  await settled();
  assert.deepEqual(answered, { kind: "choice", id: "b" });
  await new Promise((ok) => setTimeout(ok, 250));
  assert.equal(snap().turn.answer.line.text, "Two, then.");
  assert.equal(box.dataset["face"], "done");
});

test("closing the answer, and Stop, hush Peika; keys are named only when they reach the box", async () => {
  const { host, root, say, snap } = await page();
  answers((how) => {
    how.taken();
    return done("A long answer.");
  });
  document.hasFocus = () => false;
  let stopped = 0;
  const node = () => ({ gain: {}, connect: (to) => to, start() {}, stop: () => void (stopped += 1), disconnect() {} });
  globalThis.AudioContext = class {
    state = "running";
    destination = node();
    createBuffer = () => ({ getChannelData: () => new Float32Array(48000) });
    createBufferSource = node;
    createGain = node;
  };
  try {
    say("woke");
    await new Promise((ok) => setTimeout(ok, 150));
    const box = [...root.walk()].find((node) => node.classList.contains("pk-ask"));
    const keys = () => [...box.walk()].filter((node) => node.tagName === "KBD" && ["Esc", "V"].includes(node.textContent) && !node.hidden);
    assert.equal(box.dataset["keys"], "false");
    assert.equal(keys().length, 2, "only those the CSS hides: the pause's Cancel, which voice never shows, and Done's Close");
    say("final", "tell me", { turn: 1 });
    await settled();
    emit("voice-speech", { sampleRate: 24000, pcm: Buffer.alloc(960).toString("base64") });
    assert.equal(snap().voice.state, "speaking");
    await new Promise((ok) => setTimeout(ok, 150));
    assert.equal(box.dataset["face"], "done");
    [...box.walk()].find((node) => node.classList.contains("pk-done-close")).fire("click");
    await settled();
    assert.equal(snap().voice.state, "ready");
    assert.equal(stopped, 1);
    emit("voice-speech", { sampleRate: 24000, pcm: Buffer.alloc(960).toString("base64") });
    assert.equal(snap().voice.state, "speaking");
    assert.deepEqual(await host.ask({ type: "voice-stop" }), { ok: true });
    assert.equal(snap().voice.state, "ready");
    assert.equal(stopped, 2);
    assert.equal(box.dataset["face"], "rest");
  } finally {
    delete document.hasFocus;
    delete globalThis.AudioContext;
  }
});

test("an answer over another program's window closes with Esc: held only while it is up, named only when it is held", async () => {
  const { root, say, snap, esc, handle: bar } = await page();
  answers((how) => {
    how.taken();
    return done("An answer.");
  });
  document.hasFocus = () => false;
  const box = () => [...root.walk()].find((node) => node.classList.contains("pk-ask"));
  const ask = async (turn) => {
    say("woke");
    await settled();
    const before = esc.asked.length;
    say("final", "tell me", { turn });
    await settled();
    await new Promise((ok) => setTimeout(ok, 300));
    assert.equal(box().dataset["face"], "done");
    return esc.asked.slice(before);
  };
  try {
    assert.deepEqual(await ask(1), [true], "only the answer takes it");
    assert.equal(box().dataset["keys"], "true");
    bar().closeAnswer();
    await settled();
    assert.equal(box().dataset["face"], "rest");
    assert.deepEqual(esc.asked, [true, false], "given back as it folds");
    bar().closeAnswer();
    assert.equal(snap().voice.state, "ready");
    await new Promise((ok) => setTimeout(ok, 500));
    // Another program has it: the button does not promise it.
    esc.held = false;
    assert.deepEqual(await ask(2), [true]);
    assert.equal(box().dataset["keys"], "false");
    bar().setAway(true);
    assert.equal(esc.asked.at(-1), false, "nothing is held for what nobody sees");
  } finally {
    delete document.hasFocus;
  }
});

test("at rest nothing runs, and nothing is left once it is taken down", async (t) => {
  const { voice, say } = await page({ bar: false });
  const set = t.mock.method(globalThis, "setTimeout");
  emit("voice-level", 0.5);
  emit("voice-status", "off");
  emit("voice-status", "listening");
  await settled();
  // The host tells the bar at most ten times a second: one timer at most, and it ends.
  assert.ok(set.mock.callCount() <= 1);
  say("woke");
  voice.dispose();
});

test("no command of voice in Plain answers a request, and the theme never asks to open the microphone by itself", () => {
  const code = readFileSync(new URL("../src/plain-voice.ts", import.meta.url), "utf8");
  for (const banned of ["approvalDecision", "approvalAnswer", "approvalDecline", "approval_"]) assert.ok(!code.includes(banned), banned);
  assert.equal(code.match(/voiceTalk\(/g).length, 1, "only Talk");
});
