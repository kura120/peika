// Listening, Thinking and Done in the contract (src/contract/): the voice's
// pause and what it heard, the one ask (`turn`) with its steps, where it goes
// and its answer, the loudness bands, the fold-after preference, and the two
// asks (`voice-send`, `stop-turn`). Plain Node, no DOM.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FOLD_DEFAULT,
  FOLD_MAX,
  FOLD_MIN,
  LEVEL_BANDS,
  MAX_ANSWER,
  MAX_SAID,
  MAX_STEPS,
  createStandIn,
  readAsk,
  readIsland,
  readLevel,
} from "../src/contract/index.ts";

const LIVE = { state: "live" };
const island = (patch) => readIsland({ ...createStandIn({ now: () => 1_000 }).snapshot(), ...patch });
const turnOf = (turn) => island({ turn: { feed: LIVE, stop: { ok: true }, ...turn } }).turn;
const voiceOf = (voice) => island({ voice: { feed: LIVE, interrupt: { ok: true }, stop: { ok: true }, mute: { ok: true }, ...voice } }).voice;
const step = (id, state = "working", label = `Step ${id}`) => ({ id, label: { text: label, source: "peika" }, state });

test("the voice: a pause only while it listens, with a start before its end; heard is a label", () => {
  assert.deepEqual(voiceOf({ state: "listening", sending: { since: 10, until: 1510 } }).sending, { since: 10, until: 1510 });
  assert.equal(voiceOf({ state: "thinking", sending: { since: 10, until: 1510 } }).sending, null, "not while it thinks");
  for (const bad of [{ since: 10, until: 10 }, { since: 20, until: 10 }, { since: "10", until: 20 }, { since: 0, until: 5 }, { since: NaN, until: 5 }, null, 4]) {
    assert.equal(voiceOf({ state: "listening", sending: bad }).sending, null, JSON.stringify(bad));
  }
  assert.equal(voiceOf({ state: "idle", heard: { text: "set a timer", source: "outside" } }).heard?.text, "set a timer");
  assert.equal(voiceOf({ state: "idle" }).heard, null);
  const down = island({ voice: { feed: { state: "unavailable", words: { text: "No microphone.", source: "peika" } }, sending: { since: 1, until: 2 } } }).voice;
  assert.equal(down.sending, null);
  assert.equal(down.heard, null);
});

test("the turn: no id is no turn; steps keep their order, drop doubles and broken ones, and stop at the bound", () => {
  const none = turnOf({ said: { text: "hello", by: "voice" }, steps: [step("a")] });
  assert.equal(none.id, null);
  assert.deepEqual(none.steps, []);
  assert.equal(none.said, null);

  const many = Array.from({ length: MAX_STEPS + 5 }, (_, at) => step(`s${at}`, "done"));
  assert.equal(turnOf({ id: "t-1", steps: many }).steps.length, MAX_STEPS);

  const steps = turnOf({ id: "t-1", steps: [step("a", "done"), step("a", "working"), { id: "b" }, step("c", "nonsense"), "x", step("d", "failed")] }).steps;
  assert.deepEqual(steps.map((one) => [one.id, one.state]), [["a", "done"], ["c", "unknown"], ["d", "failed"]]);
});

test("the turn: what was said is cut at its bound and says who typed it; goes-to is here, an agent or a model", () => {
  const long = "word ".repeat(MAX_SAID);
  const t = turnOf({ id: "t-1", said: { text: long, by: "typed" } });
  assert.ok(t.said.text.text.length <= MAX_SAID);
  assert.equal(t.said.by, "typed");
  assert.equal(t.said.text.source, "outside", "the user's words are outside text");
  assert.equal(turnOf({ id: "t-1", said: { text: "hi", by: "shouted" } }).said.by, "unknown");

  assert.deepEqual(turnOf({ id: "t-1", goesTo: { kind: "here" } }).goesTo, { kind: "here" });
  const away = turnOf({ id: "t-1", goesTo: { kind: "agent", id: "claude-code", name: { text: "Claude Code", source: "outside" } } }).goesTo;
  assert.equal(away.kind, "agent");
  assert.equal(away.id, "claude-code");
  assert.equal(away.name.text, "Claude Code");
  for (const bad of [{ kind: "agent" }, { kind: "elsewhere", id: "x" }, "here", null]) assert.equal(turnOf({ id: "t-1", goesTo: bad }).goesTo, null, JSON.stringify(bad));
});

test("the turn: an answer has a line and a text cut at its bound; undo and timer are ids or nothing", () => {
  const text = "a".repeat(MAX_ANSWER + 500);
  const a = turnOf({ id: "t-1", answer: { line: { text: "Done.", source: "peika" }, text: { text, source: "outside" }, undo: "h-1", timerId: "tm-1" } }).answer;
  assert.ok(a.text.text.length <= MAX_ANSWER);
  assert.equal(a.line.text, "Done.");
  assert.equal(a.undo, "h-1");
  assert.equal(a.timerId, "tm-1");
  const plain = turnOf({ id: "t-1", answer: { line: { text: "Done.", source: "peika" }, text: { text: "ok", source: "peika" }, undo: 4, timerId: "" } }).answer;
  assert.equal(plain.undo, null);
  assert.equal(plain.timerId, null);
  assert.equal(turnOf({ id: "t-1", answer: { text: { text: "no line", source: "peika" } } }).answer, null);
});

test("the turn: a feed that is not live is no turn, and the real host says so", () => {
  const down = island({ turn: { feed: { state: "unavailable", words: { text: "Not yet.", source: "peika" } }, id: "t-1", steps: [step("a")] } }).turn;
  assert.equal(down.feed.state, "unavailable");
  assert.equal(down.id, null);
  assert.deepEqual(down.steps, []);
  assert.equal(island({ turn: "nonsense" }).turn.id, null);
});

test("the level: six bands, each between 0 and 1, all or none", () => {
  const six = [0.1, 0.5, 2, -1, 0.333, 0.9];
  assert.equal(LEVEL_BANDS, 6);
  assert.deepEqual(readLevel({ level: 0.5, who: "you", bands: six }).bands, [0.1, 0.5, 1, 0, 0.33, 0.9]);
  for (const bad of [[0.1, 0.2], [...six, 0.4], [0.1, 0.2, 0.3, "x", 0.5, 0.6], [0.1, 0.2, 0.3, NaN, 0.5, 0.6], "bands"]) {
    const read = readLevel({ level: 0.5, who: "you", bands: bad });
    assert.equal(read.level, 0.5);
    assert.equal("bands" in read, false, JSON.stringify(bad));
  }
});

test("prefs: fold-after is a whole number of seconds from 3 to 15, else 6", () => {
  assert.deepEqual([FOLD_MIN, FOLD_MAX, FOLD_DEFAULT], [3, 15, 6]);
  const fold = (value) => island({ prefs: { feed: LIVE, foldAfter: value } }).prefs.foldAfter;
  assert.equal(fold(3), 3);
  assert.equal(fold(15), 15);
  for (const bad of [2, 16, 4.5, "6", null, NaN]) assert.equal(fold(bad), 6, String(bad));
  assert.equal(createStandIn().snapshot().prefs.foldAfter, 6);
});

test("the asks: voice-send and stop-turn carry nothing; set-pref takes fold-after in range only", () => {
  assert.deepEqual(readAsk({ type: "voice-send", text: "sneaked in" }), { type: "voice-send" });
  assert.deepEqual(readAsk({ type: "stop-turn", id: "t-1" }), { type: "stop-turn" });
  assert.deepEqual(readAsk({ type: "set-pref", pref: "foldAfter", value: 9 }), { type: "set-pref", pref: "foldAfter", value: 9 });
  for (const value of [2, 16, 6.5, "6"]) assert.equal(readAsk({ type: "set-pref", pref: "foldAfter", value }), null, String(value));
  assert.equal(readAsk({ type: "copy-answer" }), null, "Copy is the page's own clipboard, on the click");
});

test("the stand-in: a spoken ask listens, pauses, thinks and ends Done only through its own steps; voice-send sends at once", async () => {
  let now = 1_000;
  const stand = createStandIn({ now: () => now, turns: true });
  stand.controls.setVoice("listening", "Set a timer for five minutes", { final: true, sending: { since: now, until: now + 1500 } });
  assert.notEqual(stand.snapshot().voice.sending, null);
  const sent = await stand.ask({ type: "voice-send" });
  assert.equal(sent.ok, true);
  stand.controls.setTurn({ id: "t-9", said: { text: { text: "hi", source: "outside" }, by: "typed" }, steps: [], goesTo: { kind: "here" }, answer: null, stop: { ok: true } });
  assert.equal(stand.snapshot().turn.id, "t-9");
  await stand.ask({ type: "stop-turn" });
  assert.equal(stand.snapshot().turn.id, null, "Stop ends the turn");
  stand.dispose?.();
});
