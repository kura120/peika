// The rest of the new island's part of the contract (src/contract/): music,
// timers, usage, today, conversations, the ask line, voice, quick controls,
// the bar's choices, `find`, the level stream and the asks for all of them.
// Plain Node, no DOM. The stand-in gets a fixed clock unless a test needs the
// real one (the level stream).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MAX_BAR,
  MAX_CARDS,
  MAX_CONVERSATIONS,
  MAX_FOUND,
  MAX_GOES_WITH,
  MAX_LOOKS,
  MAX_METERS,
  MAX_TIMERS,
  MAX_WORDS,
  createRateLimit,
  createStandIn,
  no,
  ours,
  readAsk,
  readFind,
  readIsland,
  readLevel,
  unavailable,
} from "../src/contract/index.ts";
import {
  readBar,
  readConversations,
  readLine,
  readMusic,
  readQuick,
  readTimers,
  readToday,
  readUsage,
  readVoice,
} from "../src/contract/check.ts";
import { sample } from "../src/contract/sample.ts";

const NOW = 1_700_000_000_000;
const LIVE = { state: "live" };
const NEW_AREAS = ["music", "timers", "usage", "today", "conversations", "line", "voice", "quick", "bar"];
const ALL_AREAS = ["lights", "jobs", "questions", "requestRoom", "people", "happened", "shelf", ...NEW_AREAS, "prefs"];
// Written as code points so that no control or bidirectional character sits in this file.
const BIDI = String.fromCharCode(0x202e) + String.fromCharCode(0x2066);
const BELL = String.fromCharCode(7);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fixed = () => createStandIn({ now: () => NOW });
const listen = (host) => {
  const heard = [];
  host.subscribe((change) => heard.push(change));
  return heard;
};
const many = (count, make) => Array.from({ length: count }, (_, at) => make(at));
const walk = (value, visit) => {
  if (value === null || typeof value !== "object") return;
  for (const [key, inner] of Object.entries(value)) {
    visit(key, inner);
    walk(inner, visit);
  }
};
const keys = (value) => Object.keys(value).sort();

// ---- readers -----------------------------------------------------------------

const meter = (id, extra = {}) => ({ id, label: "A meter", usedPercent: 10, ...extra });
const usageOf = (list) => ({ feed: LIVE, meters: list });

test("usedPercent is an integer from 0 to 100, and a meter with no number is dropped", () => {
  const read = readUsage(usageOf([meter("a", { usedPercent: 140 }), meter("b", { usedPercent: -5 }), meter("c", { usedPercent: 12.6 }), meter("d", { usedPercent: Number.NaN }), meter("e", { usedPercent: "9" })]));
  assert.deepEqual(read.meters.map((one) => [one.id, one.usedPercent]), [["a", 100], ["b", 0], ["c", 13]]);
});

test("music: volume, position and duration with bad values become null", () => {
  const read = (extra) => readMusic({ feed: LIVE, track: { title: "T" }, ...extra });
  assert.equal(read({ volume: 140 }).volume, 100);
  assert.equal(read({ volume: -3 }).volume, 0);
  assert.equal(read({ volume: 40.4 }).volume, 40);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "x", null, undefined]) assert.equal(read({ volume: bad }).volume, null);
  assert.equal(read({ position: { seconds: -1, at: 5 } }).position, null);
  assert.equal(read({ position: { seconds: Number.NaN, at: 5 } }).position, null);
  assert.equal(read({ position: { seconds: 4, at: Number.NaN } }).position, null);
  assert.deepEqual(read({ position: { seconds: 4, at: 5 } }).position, { seconds: 4, at: 5 });
  assert.equal(read({ duration: -1 }).duration, null);
  assert.equal(read({ duration: Number.NaN }).duration, null);
  assert.equal(read({ duration: 30 }).duration, 30);
  assert.equal(read({ track: { artist: "no title" } }).track, null);
});

test("timers: a total of 0 or a bad end drops the timer, and the list is cut at its bound", () => {
  const timer = (id, extra = {}) => ({ id, name: "Tea", endsAt: 5, total: 60, state: "running", ...extra });
  const read = readTimers({ feed: LIVE, items: [timer("a", { total: 0 }), timer("b", { endsAt: Number.NaN }), timer("c", { total: -1 }), timer("d")], start: { ok: true } });
  assert.deepEqual(read.items.map((one) => one.id), ["d"]);
  assert.equal(readTimers({ feed: LIVE, items: many(30, (at) => timer(`t${at}`)) }).items.length, MAX_TIMERS);
});

test("every list is cut at its bound and drops bad items", () => {
  assert.equal(readUsage(usageOf(many(30, (at) => meter(`m${at}`)))).meters.length, MAX_METERS);
  assert.equal(readToday({ feed: LIVE, cards: many(30, (at) => ({ id: `c${at}`, title: "A card" })) }).cards.length, MAX_CARDS);
  assert.equal(readConversations({ feed: LIVE, items: many(30, (at) => ({ id: `v${at}`, title: "A talk" })) }).items.length, MAX_CONVERSATIONS);
  assert.equal(readLine({ feed: LIVE, goesWith: many(30, () => ({ kind: "picture" })) }).goesWith.length, MAX_GOES_WITH);
  assert.equal(readQuick({ feed: LIVE, looks: many(30, (at) => ({ id: `l${at}`, name: "Look", ready: true })) }).looks.length, MAX_LOOKS);
  assert.equal(readFind({ ok: true, items: many(30, (at) => ({ id: `f${at}`, name: "Thing" })) }).items.length, MAX_FOUND);
  assert.deepEqual(readUsage(usageOf([meter("bad id"), null, 4, meter("ok")])).meters.map((one) => one.id), ["ok"]);
});

test("bar choices: one per part, a repeat keeps its first, an unknown part is dropped, none is unavailable", () => {
  const read = readBar({
    feed: LIVE,
    choices: [
      { part: "ask", mode: "always", locked: true },
      { part: "ask", mode: "never", locked: false },
      { part: "teleport", mode: "always" },
      { part: "music", mode: "sometimes" },
      { part: "usage", mode: "never" },
    ],
  });
  assert.deepEqual(read.choices, [
    { part: "ask", mode: "always", locked: true },
    { part: "music", mode: "unknown", locked: false },
    { part: "usage", mode: "never", locked: false },
  ]);
  const parts = ["who", "running", "lights", "ask", "music", "timers", "usage", "today", "happened", "shelf", "quick"];
  assert.equal(readBar({ feed: LIVE, choices: [...parts, ...parts].map((part) => ({ part, mode: "always" })) }).choices.length, MAX_BAR);
  const none = readBar({ feed: LIVE, choices: [{ part: "nope", mode: "always" }] });
  assert.equal(none.feed.state, "unavailable");
  assert.ok(none.feed.words.text.length > 0);
  assert.deepEqual(none.choices, []);
});

test("the voice's words keep their end, and start with the mark that the start was cut", () => {
  const text = `${"a".repeat(1990)}the end of it`;
  const read = readVoice({ feed: LIVE, state: "listening", words: { text, by: "you", final: false } });
  assert.equal(read.words.text.text.length, MAX_WORDS);
  assert.ok(read.words.text.text.startsWith("…"));
  assert.ok(read.words.text.text.endsWith("the end of it"));
  assert.equal(read.words.text.source, "outside");
  // What is taken away does not hide the cut.
  const padded = readVoice({ feed: LIVE, state: "listening", words: { text: `a${BIDI.repeat(1500)}`, by: "you" } });
  assert.ok(padded.words.text.text.startsWith("…"));
  assert.ok(!/[\u202a-\u202e\u2066-\u2069]/.test(padded.words.text.text));
  const short = readVoice({ feed: LIVE, state: "listening", words: { text: "hello", by: "peika", final: true } });
  assert.deepEqual(short.words, { text: { text: "hello", source: "outside" }, by: "peika", final: true });
  // A split pair at the cut is not left behind.
  const pairs = readVoice({ feed: LIVE, state: "listening", words: { text: "😀".repeat(900), by: "you" } });
  assert.ok(!/(?<![\ud800-\udbff])[\udc00-\udfff]/.test(pairs.words.text.text));
});

test("open is computed from the state, whatever the value says", () => {
  for (const [name, open] of [["ready", false], ["listening", true], ["thinking", true], ["speaking", true], ["stopped", false], ["muted", false], ["error", false], ["whatever", false]]) {
    assert.equal(readVoice({ feed: LIVE, state: name, open: !open }).open, open, name);
  }
  assert.equal(readVoice({ feed: LIVE, state: "ready", open: true }).open, false);
  assert.equal(readVoice({ feed: unavailable("no"), state: "listening", open: true }).open, false);
});

test("level is clamped to 0..1 with two decimals, and anything else is null", () => {
  assert.deepEqual(readLevel({ level: 7, who: "you" }), { level: 1, who: "you" });
  assert.deepEqual(readLevel({ level: -1, who: "peika" }), { level: 0, who: "peika" });
  assert.deepEqual(readLevel({ level: 0.12345, who: "what" }), { level: 0.12, who: "unknown" });
  for (const bad of [{ level: "x" }, { level: Number.NaN }, null, 7, "x", [], undefined]) assert.equal(readLevel(bad), null);
});

test("a found name keeps what follows the last slash, and a place too", () => {
  const read = readFind({ ok: true, items: [{ id: "a", kind: "file", name: "C:\\Users\\me\\Fares.table", place: "/home/me/Documents", needsClick: 1 }] });
  assert.equal(read.items[0].name.text, "Fares.table");
  assert.equal(read.items[0].place.text, "Documents");
  assert.equal(read.items[0].needsClick, false);
  assert.equal(readFind({ ok: false, reason: "Too fast." }).ok, false);
  assert.equal(readFind(null).ok, false);
  assert.ok(readFind({ ok: false }).reason.text.length > 0);
});

test("control and bidirectional characters are taken away from every text", () => {
  const dirty = `Low${BELL}${BIDI} Tide`;
  const read = readMusic({ feed: LIVE, track: { title: dirty, artist: dirty }, app: dirty });
  for (const label of [read.track.title, read.track.artist, read.app]) {
    assert.ok(!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(label.text));
  }
  assert.equal(read.track.title.text, "Low  Tide");
  // A text padded with what is taken away still ends with the mark that it was cut.
  const padded = readMusic({ feed: LIVE, track: { title: `${BIDI.repeat(300)}abc` } });
  assert.ok(padded.track.title.text.endsWith("…"));
});

test("an unknown key never passes a reader", () => {
  const extra = { token: "SECRET", path: "C:\\x", url: "https://x", html: "<b>" };
  const read = readIsland({
    music: { feed: LIVE, track: { title: "T", ...extra }, ...extra, playPause: { ok: true, ...extra } },
    timers: { feed: LIVE, items: [{ id: "a", endsAt: 1, total: 1, ...extra }], ...extra },
    usage: usageOf([meter("a", extra)]),
    today: { feed: LIVE, cards: [{ id: "a", title: "T", action: { label: "Go", ...extra }, ...extra }], ...extra },
    conversations: { feed: LIVE, items: [{ id: "a", title: "T", with: { id: "m", ...extra }, ...extra }] },
    line: { feed: LIVE, answerer: { id: "a", ...extra }, goesWith: [{ kind: "picture", ...extra }], ...extra },
    voice: { feed: LIVE, state: "ready", words: { text: "x", ...extra }, ...extra },
    quick: { feed: LIVE, looks: [{ id: "a", ...extra }], ...extra },
    bar: { feed: LIVE, choices: [{ part: "ask", mode: "always", ...extra }], ...extra },
  });
  const text = JSON.stringify(read);
  for (const word of ["SECRET", "C:\\\\x", "https://x", "<b>"]) assert.ok(!text.includes(word), word);
  assert.deepEqual(keys(read.music), ["app", "duration", "feed", "next", "playPause", "playing", "position", "previous", "track", "volume"]);
  assert.deepEqual(keys(read.music.track), ["album", "artist", "title"]);
  assert.deepEqual(keys(read.timers), ["feed", "items", "start"]);
  assert.deepEqual(keys(read.timers.items[0]), ["endsAt", "id", "name", "state", "total"]);
  assert.deepEqual(keys(read.usage.meters[0]), ["id", "label", "of", "resetsAt", "usedPercent", "window"]);
  assert.deepEqual(keys(read.today.cards[0]), ["action", "at", "attention", "id", "kind", "title", "where"]);
  assert.deepEqual(keys(read.today.cards[0].action), ["label", "support"]);
  assert.deepEqual(keys(read.conversations.items[0]), ["goOn", "held", "id", "title", "updatedAt", "with"]);
  assert.deepEqual(keys(read.conversations.items[0].with), ["id", "name"]);
  assert.deepEqual(keys(read.line), ["answerer", "feed", "goesWith", "keepHere"]);
  assert.deepEqual(keys(read.line.answerer), ["id", "name", "place"]);
  assert.deepEqual(keys(read.line.goesWith[0]), ["kind", "name"]);
  assert.deepEqual(keys(read.voice), ["feed", "heard", "interrupt", "mute", "open", "reason", "sending", "state", "stop", "words"]);
  assert.deepEqual(keys(read.voice.words), ["by", "final", "text"]);
  assert.deepEqual(keys(read.quick), ["feed", "look", "looks", "mode", "motion", "quiet", "voice", "voiceOn"]);
  assert.deepEqual(keys(read.quick.looks[0]), ["id", "name", "ready"]);
  assert.deepEqual(keys(read.bar.choices[0]), ["locked", "mode", "part"]);
  assert.deepEqual(keys(readFind({ ok: true, items: [{ id: "a", name: "N", ...extra }], ...extra }).items[0]), ["id", "kind", "name", "needsClick", "place"]);
  assert.deepEqual(keys(readLevel({ level: 0.5, ...extra })), ["level", "who"]);
});

test("an unknown enum value becomes unknown, for each enum", () => {
  const odd = "from-a-newer-host";
  assert.equal(readUsage(usageOf([meter("a", { window: odd })])).meters[0].window, "unknown");
  assert.equal(readTimers({ feed: LIVE, items: [{ id: "a", endsAt: 1, total: 1, state: odd }] }).items[0].state, "unknown");
  assert.equal(readToday({ feed: LIVE, cards: [{ id: "a", title: "T", kind: odd }] }).cards[0].kind, "unknown");
  assert.equal(readConversations({ feed: LIVE, items: [{ id: "a", title: "T", held: odd }] }).items[0].held, "unknown");
  assert.equal(readLine({ feed: LIVE, goesWith: [{ kind: odd }] }).goesWith[0].kind, "unknown");
  assert.equal(readLine({ feed: LIVE, answerer: { id: "a", place: odd } }).answerer.place, "unknown");
  assert.equal(readVoice({ feed: LIVE, state: odd }).state, "unknown");
  assert.equal(readQuick({ feed: LIVE, mode: odd }).mode, "unknown");
  assert.equal(readBar({ feed: LIVE, choices: [{ part: "ask", mode: odd }] }).choices[0].mode, "unknown");
  assert.equal(readFind({ ok: true, items: [{ id: "a", name: "N", kind: odd }] }).items[0].kind, "unknown");
  assert.equal(readLevel({ level: 1, who: odd }).who, "unknown");
});

test("a hostile whole value gives nine unavailable areas and does not throw", () => {
  const throwing = {};
  for (const area of NEW_AREAS) Object.defineProperty(throwing, area, { get() { throw new Error("no"); }, enumerable: true });
  const everything = new Proxy({}, { get() { throw new Error("no"); }, has() { throw new Error("no"); }, ownKeys() { throw new Error("no"); } });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const hostile of [null, undefined, 7, [], "x", true, throwing, everything, revoked.proxy, Symbol("s")]) {
    const read = readIsland(hostile);
    for (const area of NEW_AREAS) assert.equal(read[area].feed.state, "unavailable", area);
    assert.deepEqual([read.timers.items, read.usage.meters, read.today.cards, read.conversations.items, read.bar.choices, read.quick.looks], [[], [], [], [], [], []]);
    assert.equal(read.voice.open, false);
    assert.equal(readFind(hostile).ok, false);
    assert.equal(readLevel(hostile), null);
    assert.equal(readAsk(hostile), null);
  }
  const bad = {};
  Object.defineProperty(bad, "id", { get() { throw new Error("no"); } });
  assert.equal(readUsage(usageOf([bad, meter("ok")])).meters.length, 1);
});

test("readIsland(sample()) equals sample(), for all seventeen areas", () => {
  const first = sample();
  const read = readIsland(first);
  for (const area of ALL_AREAS) assert.deepEqual(read[area], first[area], area);
  assert.deepEqual(readIsland(read), read);
});

// ---- asks ---------------------------------------------------------------------

const GOOD = {
  "music-control": { action: "next" },
  "start-timer": { minutes: 10, name: "Tea" },
  "stop-timer": { id: "ti-tea" },
  "card-action": { id: "td-harbour" },
  "go-on": { id: "cv-pages" },
  "choose-answerer": { modelId: "m-chat" },
  "keep-here": {},
  "run-result": { id: "f1-0" },
  "voice-interrupt": {},
  "voice-stop": {},
  "voice-mute": { muted: true },
  "set-press-areas": { size: "bar", areas: [{ x: 0, y: 0, width: 300, height: 40 }] },
  "set-dot-places": { places: { rest: { x: 10, y: 10 }, bar: { x: 20, y: 10 }, home: { x: 30, y: 10 } } },
  "set-quiet": { on: true },
  "set-voice": { on: false },
  "set-look": { id: "glass" },
  "set-mode": { mode: "dark" },
  "set-motion": { motion: "reduced" },
  "set-bar-choice": { part: "usage", mode: "always" },
};

test("the accepted ask names are exactly the old, part one's and these nineteen", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/contract/asks.ts", import.meta.url)), "utf8");
  const named = [...new Set([...source.matchAll(/type: "([a-z-]+)"/g)].map((match) => match[1]))].sort();
  const expected = [
    "show", "hide", "resize", "send-words", "open-session", "open-settings", "set-permission", "set-driver", "clear-marks", "undo", "forget",
    "stop-use", "set-light", "stop-job", "pause-job", "stop-everything", "answer-question", "shelf-take-drop", "shelf-remove", "shelf-send", "shelf-drag-out",
    "music-control", "start-timer", "stop-timer", "card-action", "go-on", "choose-answerer", "keep-here", "run-result", "voice-interrupt", "voice-stop",
    "voice-mute", "set-press-areas", "set-dot-places", "set-quiet", "set-voice", "set-look", "set-mode", "set-motion", "set-bar-choice",
    // The fourth addition (contract-prefs.test.mjs).
    "set-pref", "hide-for",
    // Settings (contract-settings.test.mjs).
    "set-hotkey",
    // Listening, Thinking and Done (contract-turn.test.mjs).
    "voice-send", "stop-turn",
    // Home: brings Koro's own request window forward (contract-home.test.mjs).
    "show-request",
    // A session's detail and Chats (contract-chats.test.mjs).
    "open-chat", "new-chat", "send-chat", "choose-chat-model", "choose-folder", "stop-chat", "leave-chats", "list-models", "delete-chat", "open-pull",
    // The shelf opens a copy and puts back the one just removed (host-shelf.test.mjs).
    "shelf-open", "shelf-undo-remove",
    // The capture card (host-shelf.test.mjs).
    "capture-paste", "capture-copy", "capture-ask", "capture-draw", "capture-close",
    // The host's own rows of Settings (contract-fields.test.mjs).
    "set-field", "set-secret", "field-action",
  ].sort();
  assert.deepEqual(named, expected);
  assert.equal(Object.keys(GOOD).length, 19);
  assert.deepEqual(readAsk({ type: "keep-here" }), { type: "keep-here" });
  for (const type of ["answer-request", "answer-permission", "press-allow", "close-request", "read-secret", "set-caller", "music-seek", "set-volume"]) {
    assert.equal(readAsk({ type, id: "r-1" }), null, type);
  }
});

test("every new ask is accepted in its good shape, copied by known keys", () => {
  for (const [type, fields] of Object.entries(GOOD)) {
    assert.deepEqual(readAsk({ type, ...fields }), { type, ...fields }, type);
    assert.deepEqual(readAsk({ type, ...fields, token: "SECRET" }), { type, ...fields }, type);
  }
  assert.deepEqual(readAsk({ type: "start-timer", minutes: 1440 }), { type: "start-timer", minutes: 1440 });
  assert.deepEqual(readAsk({ type: "start-timer", minutes: 5, name: `Te${BELL}a` }), { type: "start-timer", minutes: 5, name: "Te a" });
});

test("each bound broken is refused", () => {
  const bad = [
    { type: "music-control", action: "seek" },
    { type: "music-control" },
    { type: "start-timer", minutes: 0 },
    { type: "start-timer", minutes: 1441 },
    { type: "start-timer", minutes: 2.5 },
    { type: "start-timer", minutes: "5" },
    { type: "start-timer", minutes: Number.NaN },
    { type: "start-timer", minutes: 5, name: "x".repeat(81) },
    { type: "start-timer", minutes: 5, name: 4 },
    { type: "stop-timer", id: "bad id" },
    { type: "card-action" },
    { type: "go-on", id: 4 },
    { type: "choose-answerer", modelId: "" },
    { type: "run-result", id: "x".repeat(65) },
    { type: "voice-mute" },
    { type: "voice-mute", muted: "yes" },
    { type: "set-press-areas", size: "bar", areas: [] },
    { type: "set-press-areas", size: "bar", areas: many(17, () => ({ x: 0, y: 0, width: 1, height: 1 })) },
    { type: "set-press-areas", size: "bar", areas: [{ x: 0, y: 0, width: 0, height: 5 }] },
    { type: "set-press-areas", size: "bar", areas: [{ x: 0, y: 0, width: 5, height: 0 }] },
    { type: "set-press-areas", size: "bar", areas: [{ x: Number.NaN, y: 0, width: 5, height: 5 }] },
    { type: "set-press-areas", size: "bar", areas: [{ x: 0, y: -1, width: 5, height: 5 }] },
    { type: "set-press-areas", size: "bar", areas: [{ x: 4001, y: 0, width: 5, height: 5 }] },
    { type: "set-press-areas", size: "bar", areas: [{ x: 0, y: 0, width: 4001, height: 5 }] },
    { type: "set-press-areas", size: "bar", areas: [{ x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 5 }] },
    { type: "set-press-areas", size: "bar", areas: [{ x: 0, y: 0, width: 5, height: 5 }, { x: 0 }] },
    { type: "set-press-areas", size: "huge", areas: [{ x: 0, y: 0, width: 5, height: 5 }] },
    { type: "set-press-areas", size: "bar", areas: { length: 1 } },
    { type: "set-dot-places", places: { rest: { x: 1, y: 1 }, bar: { x: 1, y: 1 } } },
    { type: "set-dot-places", places: { rest: { x: 1, y: 1 }, bar: { x: 1, y: 1 }, home: { x: 4001, y: 1 } } },
    { type: "set-dot-places", places: { rest: { x: 1, y: 1 }, bar: { x: Number.NaN, y: 1 }, home: { x: 1, y: 1 } } },
    { type: "set-dot-places" },
    { type: "set-quiet", on: 1 },
    { type: "set-voice" },
    { type: "set-look" },
    { type: "set-mode", mode: "sepia" },
    { type: "set-mode", mode: "unknown" },
    { type: "set-motion", motion: "unknown" },
    { type: "set-motion" },
    { type: "set-bar-choice", part: "nowhere", mode: "always" },
    { type: "set-bar-choice", part: "ask", mode: "unknown" },
    { type: "set-bar-choice", part: "ask" },
  ];
  for (const one of bad) assert.equal(readAsk(one), null, JSON.stringify(one));
  // The edges themselves are fine.
  const edge = { type: "set-press-areas", size: "home", areas: many(16, () => ({ x: 4000, y: 0, width: 4000, height: 1 })) };
  assert.deepEqual(readAsk(edge), edge);
});

// ---- the stand-in -------------------------------------------------------------

test("music-control flips playing, moves the track, and a support that is not ok is refused with its reason", async () => {
  const host = fixed();
  const before = host.snapshot().music;
  assert.equal(before.playing, true);
  assert.deepEqual(await host.ask({ type: "music-control", action: "play-pause" }), { ok: true });
  assert.equal(host.snapshot().music.playing, false);
  await host.ask({ type: "music-control", action: "play-pause" });
  assert.equal(host.snapshot().music.playing, true);
  await host.ask({ type: "music-control", action: "next" });
  assert.notEqual(host.snapshot().music.track.title.text, before.track.title.text);
  assert.deepEqual(host.snapshot().music.position, { seconds: 0, at: NOW });
  await host.ask({ type: "music-control", action: "previous" });
  assert.equal(host.snapshot().music.track.title.text, before.track.title.text);
  host.controls.setMusic({ next: no("Nothing comes next.") });
  const refused = await host.ask({ type: "music-control", action: "next" });
  assert.deepEqual(refused, { ok: false, reason: "Nothing comes next." });
  host.controls.setFeed("music", unavailable("Music is not fed yet."));
  assert.equal((await host.ask({ type: "music-control", action: "play-pause" })).ok, false);
});

test("timers: start adds one, a ninth is refused, stop removes, an unknown id is refused, and nothing ticks", async () => {
  const host = fixed();
  assert.equal(host.snapshot().timers.items.length, 1);
  assert.equal(host.snapshot().timers.items[0].endsAt, NOW + 252_000);
  assert.deepEqual(await host.ask({ type: "start-timer", minutes: 10, name: "Pasta" }), { ok: true });
  const added = host.snapshot().timers.items[1];
  assert.equal(added.name.text, "Pasta");
  assert.equal(added.endsAt, NOW + 600_000);
  assert.equal(added.total, 600);
  assert.equal(added.state, "running");
  for (let count = 0; count < 6; count += 1) await host.ask({ type: "start-timer", minutes: 1 });
  assert.equal(host.snapshot().timers.items.length, MAX_TIMERS);
  const full = await host.ask({ type: "start-timer", minutes: 1 });
  assert.equal(full.ok, false);
  assert.ok(full.reason.length > 0);
  assert.deepEqual(await host.ask({ type: "stop-timer", id: "ti-tea" }), { ok: true });
  assert.equal(host.snapshot().timers.items.some((one) => one.id === "ti-tea"), false);
  const unknown = await host.ask({ type: "stop-timer", id: "nope" });
  assert.equal(unknown.ok, false);
  assert.ok(unknown.reason.length > 0);
  assert.equal(host.controls.liveTimers(), 0);
});

test("card-action: ok when the card's action is ok, refused otherwise", async () => {
  const host = fixed();
  assert.deepEqual(await host.ask({ type: "card-action", id: "td-harbour" }), { ok: true });
  assert.equal((await host.ask({ type: "card-action", id: "td-mail" })).ok, false);
  assert.equal((await host.ask({ type: "card-action", id: "nope" })).ok, false);
});

test("choose-answerer changes the answerer and who is current; online from this computer waits for a click", async () => {
  const host = fixed();
  const heard = listen(host);
  assert.equal(host.snapshot().line.answerer.place, "online");
  // Online to this computer: no click.
  assert.deepEqual(await host.ask({ type: "choose-answerer", modelId: "m-chat" }), { ok: true });
  assert.deepEqual(
    [host.snapshot().line.answerer.id, host.snapshot().line.answerer.place, host.snapshot().people.people.filter((one) => one.current).map((one) => one.id)],
    ["m-chat", "this-computer", ["p-chat"]],
  );
  assert.deepEqual(Object.keys(heard.at(-1)).sort(), ["line", "people"]);
  // This computer to online: nothing changes until the user's click.
  const line = host.snapshot().line;
  const people = host.snapshot().people;
  const count = heard.length;
  assert.deepEqual(await host.ask({ type: "choose-answerer", modelId: "m-eyes" }), { ok: true, waitingForClick: true });
  assert.equal(host.snapshot().line, line);
  assert.equal(host.snapshot().people, people);
  assert.equal(heard.length, count);
  host.controls.resolveAnswerer(false);
  assert.equal(host.snapshot().line, line);
  host.controls.resolveAnswerer(true);
  assert.equal(host.snapshot().line, line);
  // The click that was not given is gone: a click now moves nothing.
  await host.ask({ type: "choose-answerer", modelId: "m-eyes" });
  host.controls.resolveAnswerer(true);
  assert.deepEqual([host.snapshot().line.answerer.id, host.snapshot().line.answerer.place], ["m-eyes", "online"]);
  assert.deepEqual(host.snapshot().people.people.filter((one) => one.current).map((one) => one.id), ["p-eyes"]);
  const unknown = await host.ask({ type: "choose-answerer", modelId: "m-nobody" });
  assert.equal(unknown.ok, false);
  assert.ok(unknown.reason.length > 0);
});

test("with nobody to answer, an online model still waits for a click", async () => {
  const host = createStandIn();
  host.controls.setFeed("line", unavailable("The line is not fed yet."));
  assert.equal(host.snapshot().line.answerer, null);
  assert.deepEqual(await host.ask({ type: "choose-answerer", modelId: "m-eyes" }), { ok: true, waitingForClick: true });
  assert.equal(host.snapshot().line.answerer, null);
});

test("go-on and keep-here move the answerer, with the same click when words would leave this computer", async () => {
  const host = fixed();
  const refused = await host.ask({ type: "go-on", id: "cv-fares" });
  assert.equal(refused.ok, false);
  assert.ok(refused.reason.length > 0);
  assert.equal((await host.ask({ type: "go-on", id: "nope" })).ok, false);
  // From online, a conversation with a model on this computer moves at once.
  assert.deepEqual(await host.ask({ type: "go-on", id: "cv-timetable" }), { ok: true });
  assert.equal(host.snapshot().line.answerer.id, "m-chat");
  // From this computer to an online model: a click.
  const line = host.snapshot().line;
  assert.deepEqual(await host.ask({ type: "go-on", id: "cv-pages" }), { ok: true, waitingForClick: true });
  assert.equal(host.snapshot().line, line);
  host.controls.resolveAnswerer(true);
  assert.equal(host.snapshot().line.answerer.id, "m-eyes");
  // Keep it here: back to a model on this computer, no click.
  assert.deepEqual(await host.ask({ type: "keep-here" }), { ok: true });
  assert.equal(host.snapshot().line.answerer.place, "this-computer");
  host.controls.setFeed("line", unavailable("The line is not fed yet."));
  assert.equal((await host.ask({ type: "keep-here" })).ok, false);
});

test("find, run-result: an id of an older find is refused, and a result that needs a click waits for it", async () => {
  const host = createStandIn({ now: (() => { let at = NOW; return () => (at += 200); })() });
  const first = await host.find("tab");
  assert.equal(first.ok, true);
  assert.deepEqual(first.items.map((one) => one.name.text), ["Table"]);
  assert.deepEqual(await host.ask({ type: "run-result", id: first.items[0].id }), { ok: true });
  const sent = await host.find("send");
  assert.equal(sent.items[0].needsClick, true);
  assert.deepEqual(await host.ask({ type: "run-result", id: sent.items[0].id }), { ok: true, waitingForClick: true });
  const old = await host.ask({ type: "run-result", id: first.items[0].id });
  assert.equal(old.ok, false);
  assert.ok(old.reason.length > 0);
  assert.equal((await host.ask({ type: "run-result", id: "f99-0" })).ok, false);
});

test("voice: interrupt, stop, mute and the voice setting follow the rules, and a click is never claimed", async () => {
  const host = fixed();
  const refuse = async (ask) => {
    const result = await host.ask(ask);
    assert.equal(result.ok, false, ask.type);
    assert.ok(result.reason.length > 0, ask.type);
  };
  await refuse({ type: "voice-stop" });
  await refuse({ type: "voice-interrupt" });
  host.controls.setVoice("speaking", "Here is the answer");
  assert.equal(host.snapshot().voice.open, true);
  assert.deepEqual(host.snapshot().voice.words, { text: { text: "Here is the answer", source: "outside" }, by: "peika", final: false });
  assert.deepEqual(await host.ask({ type: "voice-interrupt" }), { ok: true });
  assert.deepEqual([host.snapshot().voice.state, host.snapshot().voice.open], ["ready", false]);
  host.controls.setVoice("listening");
  await refuse({ type: "voice-interrupt" });
  assert.deepEqual(await host.ask({ type: "voice-stop" }), { ok: true });
  assert.deepEqual([host.snapshot().voice.state, host.snapshot().voice.open], ["stopped", false]);
  host.controls.setVoice("thinking");
  assert.deepEqual(await host.ask({ type: "voice-mute", muted: true }), { ok: true });
  assert.equal(host.snapshot().voice.state, "muted");
  // Unmuting gives the microphone again: a click, and nothing changes.
  const before = host.snapshot();
  assert.deepEqual(await host.ask({ type: "voice-mute", muted: false }), { ok: true, waitingForClick: true });
  assert.equal(host.snapshot().voice, before.voice);
  // Turning the voice on waits for a click; turning it off closes it.
  assert.deepEqual(await host.ask({ type: "set-voice", on: true }), { ok: true, waitingForClick: true });
  assert.equal(host.snapshot().quick, before.quick);
  host.controls.setVoice("listening");
  assert.deepEqual(await host.ask({ type: "set-voice", on: false }), { ok: true });
  assert.deepEqual([host.snapshot().quick.voiceOn, host.snapshot().voice.state, host.snapshot().voice.open], [false, "stopped", false]);
});

test("quick controls and the bar: quiet, mode, look, and a locked part may not be never", async () => {
  const host = fixed();
  assert.deepEqual(await host.ask({ type: "set-quiet", on: true }), { ok: true });
  assert.equal(host.snapshot().quick.quiet, true);
  assert.deepEqual(await host.ask({ type: "set-mode", mode: "dark" }), { ok: true });
  assert.equal(host.snapshot().quick.mode, "dark");
  const unknown = await host.ask({ type: "set-look", id: "engraved" });
  assert.deepEqual(unknown, { ok: false, reason: "Koro has no such look." });
  assert.equal(host.snapshot().quick.look, "glass");
  assert.equal((await host.ask({ type: "set-look", id: "nope" })).ok, false);
  assert.deepEqual(await host.ask({ type: "set-look", id: "glass" }), { ok: true });
  for (const part of ["ask", "quick"]) {
    const result = await host.ask({ type: "set-bar-choice", part, mode: "never" });
    assert.equal(result.ok, false, part);
    assert.ok(result.reason.length > 0);
    assert.equal(host.snapshot().bar.choices.find((one) => one.part === part).mode, "always");
  }
  assert.deepEqual(await host.ask({ type: "set-bar-choice", part: "usage", mode: "always" }), { ok: true });
  assert.equal(host.snapshot().bar.choices.find((one) => one.part === "usage").mode, "always");
  assert.deepEqual(await host.ask({ type: "set-bar-choice", part: "music", mode: "never" }), { ok: true });
  assert.deepEqual(await host.ask({ type: "set-bar-choice", part: "ask", mode: "when-in-use" }), { ok: true });
});

test("press areas are kept per size, a bad set is refused whole and leaves the old one; dot places are kept", async () => {
  const host = fixed();
  assert.deepEqual(host.controls.pressAreas("bar"), []);
  assert.equal(host.controls.dotPlaces(), null);
  const bar = [{ x: 0, y: 0, width: 100, height: 30 }, { x: 140, y: 0, width: 100, height: 30 }];
  assert.deepEqual(await host.ask({ type: "set-press-areas", size: "bar", areas: bar }), { ok: true });
  assert.deepEqual(await host.ask({ type: "set-press-areas", size: "rest", areas: [{ x: 5, y: 5, width: 20, height: 20 }] }), { ok: true });
  assert.deepEqual(host.controls.pressAreas("bar"), bar);
  assert.deepEqual(host.controls.pressAreas("rest"), [{ x: 5, y: 5, width: 20, height: 20 }]);
  assert.deepEqual(host.controls.pressAreas("home"), []);
  const refused = await host.ask({ type: "set-press-areas", size: "bar", areas: [{ x: 0, y: 0, width: 5, height: 5 }, { x: 0, y: 0, width: 0, height: 5 }] });
  assert.equal(refused.ok, false);
  assert.ok(refused.reason.length > 0);
  assert.deepEqual(host.controls.pressAreas("bar"), bar);
  const places = { rest: { x: 10, y: 10 }, bar: { x: 20, y: 10 }, home: { x: 30, y: 10 } };
  assert.deepEqual(await host.ask({ type: "set-dot-places", places }), { ok: true });
  assert.deepEqual(host.controls.dotPlaces(), places);
  assert.equal((await host.ask({ type: "set-dot-places", places: { rest: places.rest, bar: places.bar } })).ok, false);
  assert.deepEqual(host.controls.dotPlaces(), places);
  // What was kept is a copy.
  host.controls.pressAreas("bar")[0].x = 999;
  assert.equal(host.controls.pressAreas("bar")[0].x, 0);
});

test("nothing throws on bad input, every refusal has a reason, and snapshots stay frozen", async () => {
  const host = fixed();
  const throwing = {};
  Object.defineProperty(throwing, "type", { get() { throw new Error("no"); } });
  for (const bad of [null, undefined, 4, "x", [], throwing, { type: "start-timer" }, { type: "set-press-areas" }, { type: "constructor" }, { type: "set-bar-choice", part: "ask", mode: "never", extra: 1 }]) {
    const result = await host.ask(bad);
    if (!result.ok) assert.ok(result.reason.length > 0);
  }
  assert.equal((await host.ask({ type: "start-timer", minutes: 0 })).ok, false);
  assert.equal((await host.ask({ type: "answer-request", id: "r-1", allow: true })).ok, false);
  const snapshot = host.snapshot();
  for (const area of NEW_AREAS) assert.ok(Object.isFrozen(snapshot[area]), area);
  assert.ok(Object.isFrozen(snapshot.music.track));
  assert.ok(Object.isFrozen(snapshot.bar.choices[0]));
  assert.throws(() => {
    "use strict";
    snapshot.timers.items.push({});
  });
  host.controls.setVoice("listening", "words");
  assert.ok(Object.isFrozen(host.snapshot().voice.words));
});

// ---- find ----------------------------------------------------------------------

test("find matches by the start of any word, at most eight, from a fixed list", async () => {
  let at = NOW;
  const host = createStandIn({ now: () => (at += 150) });
  const names = async (query) => (await host.find(query)).items.map((one) => one.name.text);
  assert.deepEqual(await names("fa"), ["Fares 2027.table"]);
  assert.deepEqual(await names("TIMER"), ["Set a timer for 10 minutes"]);
  assert.deepEqual(await names("set a ti"), ["Set a timer for 10 minutes"]);
  assert.deepEqual(await names("send"), ["Send the draft"]);
  assert.deepEqual(await names("able"), []);
  assert.deepEqual(await names(""), []);
  assert.deepEqual(await names("   "), []);
  assert.deepEqual(await names("t"), ["Table", "Set a timer for 10 minutes", "Send the draft"]);
  assert.ok((await host.find("t")).items.length <= MAX_FOUND);
  assert.equal((await host.find(7)).ok, true);
  const long = await host.find("table".padEnd(400, "x"));
  assert.deepEqual(long.items, []);
  const file = (await host.find("fares")).items[0];
  assert.deepEqual([file.kind, file.place.text, file.needsClick], ["file", "Documents", false]);
});

test("find keeps nothing: the query is in no snapshot, no notice and no history", async () => {
  const host = fixed();
  const heard = listen(host);
  const query = "zqxjv-unique-query";
  const result = await host.find(query);
  assert.deepEqual(result, { ok: true, items: [] });
  await host.find(`${query} table`);
  assert.deepEqual(heard, []);
  assert.ok(!JSON.stringify(host.snapshot()).includes("zqxjv"));
  assert.ok(!JSON.stringify(host.snapshot().history).includes("zqxjv"));
  assert.ok(!JSON.stringify(host.snapshot().happened).includes("zqxjv"));
});

test("an eleventh find within one second is refused with words; later it works again", async () => {
  let at = NOW;
  const host = createStandIn({ now: () => at });
  for (let count = 0; count < 10; count += 1) assert.equal((await host.find("t")).ok, true, String(count));
  const eleventh = await host.find("t");
  assert.equal(eleventh.ok, false);
  assert.ok(eleventh.reason.text.length > 0);
  assert.equal((await host.find("t")).ok, false);
  at += 1000;
  assert.equal((await host.find("t")).ok, true);
});

test("no find result has a key or a value that looks like a path or an address", async () => {
  const host = fixed();
  const items = [];
  for (const query of ["t", "fa", "s"]) items.push(...(await host.find(query)).items);
  assert.ok(items.length > 0);
  walk(items, (key, value) => {
    assert.ok(!/path|url|href|uri|address|folder|command/i.test(key), key);
    if (typeof value === "string") assert.ok(!/[\\/]|:\/\//.test(value), value);
  });
  assert.deepEqual(keys(items[0]), ["id", "kind", "name", "needsClick", "place"]);
});

// ---- the stream ----------------------------------------------------------------

test("createRateLimit: 60 a second at most, never two within 16 ms; a slower caller passes every time", () => {
  let at = 0;
  const passes = [];
  const fast = createRateLimit(60, () => at);
  for (at = 0; at < 500; at += 1) if (fast()) passes.push(at);
  assert.ok(passes.length <= 30, String(passes.length));
  assert.ok(passes.length >= 25);
  for (let index = 1; index < passes.length; index += 1) assert.ok(passes[index] - passes[index - 1] >= 16);
  const slow = createRateLimit(60, () => at);
  let count = 0;
  for (let step = 0; step < 100; step += 1) {
    at = step * 20;
    if (slow()) count += 1;
  }
  assert.equal(count, 100);
  // A clock that is stuck lets one through; one that is not a number lets none.
  const stuck = createRateLimit(10, () => 5);
  assert.deepEqual([stuck(), stuck()], [true, false]);
  assert.equal(createRateLimit(10, () => Number.NaN)(), false);
  assert.equal(createRateLimit(0, () => 5)(), false);
});

test("the level stream: nothing while the voice is not open, samples while open, one last 0 at the close, then silence", async () => {
  const host = createStandIn();
  const heard = listen(host);
  const samples = [];
  const stop = host.streams.voiceLevel((one) => samples.push(one));
  try {
    assert.equal(host.controls.liveTimers(), 0);
    await wait(120);
    assert.deepEqual(samples, []);
    host.controls.setVoice("listening");
    assert.equal(host.controls.liveTimers(), 1);
    const noticed = heard.length;
    await wait(250);
    assert.ok(samples.length >= 1 && samples.length <= 10, String(samples.length));
    for (const one of samples) {
      assert.ok(one.level >= 0 && one.level <= 1);
      assert.equal(one.level, Math.round(one.level * 100) / 100);
      assert.ok(["you", "peika"].includes(one.who));
    }
    // The stream is not state: no notice carries a sample, and the snapshot holds none.
    assert.equal(heard.length, noticed);
    assert.ok(!/"level":[0-9]/.test(JSON.stringify(host.snapshot())));
    host.controls.setVoice("ready");
    const total = samples.length;
    assert.equal(samples.at(-1).level, 0);
    assert.equal(host.controls.liveTimers(), 0);
    await wait(150);
    assert.equal(samples.length, total);
    assert.equal(samples.length > 0 && samples.filter((one) => one.level === 0).length >= 1, true);
  } finally {
    stop();
  }
});

test("the level stream has no timer without a listener, and none once the last listener leaves", async () => {
  const host = createStandIn();
  host.controls.setVoice("listening");
  assert.equal(host.controls.liveTimers(), 0);
  const seen = [];
  const stopA = host.streams.voiceLevel((one) => seen.push(one));
  const stopB = host.streams.voiceLevel(() => {});
  try {
    assert.equal(host.controls.liveTimers(), 1);
    stopA();
    stopA();
    assert.equal(host.controls.liveTimers(), 1);
    stopB();
    assert.equal(host.controls.liveTimers(), 0);
    const count = seen.length;
    await wait(100);
    assert.equal(seen.length, count);
    // Closing with no listener sends nothing and starts nothing.
    host.controls.setVoice("ready");
    assert.equal(host.controls.liveTimers(), 0);
    assert.equal(seen.at(-1)?.level === 0 && seen.length > count, false);
    // A listener that throws costs only its own sample.
    host.controls.setVoice("speaking");
    const stopC = host.streams.voiceLevel(() => { throw new Error("no"); });
    await wait(80);
    stopC();
    assert.equal(host.controls.liveTimers(), 0);
    assert.equal(typeof host.streams.voiceLevel(7), "function");
  } finally {
    stopA();
    stopB();
    host.controls.setVoice("ready");
  }
});

test("voice-stop and set-voice off also close the stream", async () => {
  const host = createStandIn();
  const samples = [];
  const stop = host.streams.voiceLevel((one) => samples.push(one));
  try {
    host.controls.setVoice("listening");
    assert.equal(host.controls.liveTimers(), 1);
    await host.ask({ type: "voice-stop" });
    assert.equal(host.controls.liveTimers(), 0);
    assert.equal(samples.at(-1).level, 0);
    host.controls.setVoice("thinking");
    assert.equal(host.controls.liveTimers(), 1);
    await host.ask({ type: "set-voice", on: false });
    assert.equal(host.controls.liveTimers(), 0);
  } finally {
    stop();
  }
});

// ---- nothing pretends ------------------------------------------------------------

test("an area that is not fed has an empty list and words, for all seventeen areas", () => {
  const empty = {
    lights: (area) => area.lights.every((one) => one.uses.length === 0 && one.state === "unknown"),
    jobs: (area) => area.jobs.length === 0,
    questions: (area) => area.questions.length === 0,
    requestRoom: (area) => area.notes.length === 0 && !area.shown,
    people: (area) => area.people.length === 0,
    happened: (area) => area.items.length === 0,
    shelf: (area) => area.items.length === 0,
    music: (area) => area.track === null && area.app === null && !area.playing && area.position === null,
    timers: (area) => area.items.length === 0,
    usage: (area) => area.meters.length === 0,
    today: (area) => area.cards.length === 0,
    conversations: (area) => area.items.length === 0,
    line: (area) => area.answerer === null && area.goesWith.length === 0,
    voice: (area) => area.state === "unknown" && !area.open && area.words === null,
    quick: (area) => area.looks.length === 0 && !area.voiceOn,
    bar: (area) => area.choices.length === 0,
    prefs: (area) => area.shrinkAfter === 0 && area.statusChip === "unknown" && area.hiddenUntil === null,
  };
  assert.deepEqual(Object.keys(empty), ALL_AREAS);
  for (const area of ALL_AREAS) {
    const host = fixed();
    const heard = listen(host);
    host.controls.setFeed(area, unavailable("Not fed yet."));
    assert.equal(heard.length, 1, area);
    assert.deepEqual(Object.keys(heard[0]), [area]);
    const told = heard[0][area];
    assert.deepEqual([told.feed.state, told.feed.words.text], ["unavailable", "Not fed yet."], area);
    assert.ok(empty[area](told), area);
    assert.deepEqual(readIsland(host.snapshot())[area], host.snapshot()[area], area);
  }
});

test("the voice's stop and an unknown look say why, in words", async () => {
  const snapshot = sample();
  assert.equal(snapshot.voice.stop.ok, false);
  assert.ok(snapshot.voice.stop.reason.text.length > 0);
  const host = fixed();
  assert.deepEqual(snapshot.quick.looks.map((one) => [one.id, one.ready]), [["glass", true]], "one look, and it is ready");
  const result = await host.ask({ type: "set-look", id: "later" });
  assert.equal(result.ok, false);
  assert.ok(result.reason.length > 0);
});

// ---- hygiene ---------------------------------------------------------------------

test("no property name in the new areas hints at a secret, a path, a link or a command line", () => {
  const snapshot = sample();
  for (const area of NEW_AREAS) walk(snapshot[area], (key) => assert.ok(!/secret|token|password|html|path|url|href|command/i.test(key), key));
});

test("every label of the new areas is within its bound and free of control characters; ids are unique per kind", () => {
  const snapshot = sample();
  let count = 0;
  for (const area of NEW_AREAS) {
    walk(snapshot[area], (key, inner) => {
      if (inner && typeof inner === "object" && typeof inner.text === "string" && "source" in inner) {
        count += 1;
        assert.ok(inner.text.length <= 500, key);
        assert.ok(["peika", "outside"].includes(inner.source));
        assert.ok(!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(inner.text), inner.text);
      }
    });
  }
  assert.ok(count > 20);
  const unique = (ids) => assert.equal(new Set(ids).size, ids.length, ids.join());
  unique(snapshot.timers.items.map((one) => one.id));
  unique(snapshot.usage.meters.map((one) => one.id));
  unique(snapshot.today.cards.map((one) => one.id));
  unique(snapshot.conversations.items.map((one) => one.id));
  unique(snapshot.quick.looks.map((one) => one.id));
  unique(snapshot.bar.choices.map((one) => one.part));
  assert.equal(snapshot.bar.choices.length, MAX_BAR);
  assert.deepEqual(snapshot.bar.choices.filter((one) => one.locked).map((one) => one.part), ["ask", "quick"]);
  assert.deepEqual(snapshot.usage.meters.map((one) => one.usedPercent), [41, 63, 18]);
  assert.equal(snapshot.voice.state, "ready");
  assert.equal(snapshot.music.volume, null);
  assert.ok(sample(5).timers.items[0].endsAt === 5 + 252_000);
});

test("a source or test file of the contract holds no raw bidirectional or control character", () => {
  const folder = fileURLToPath(new URL("../src/contract/", import.meta.url));
  const files = [new URL("./contract-island-more.test.mjs", import.meta.url), ...["island-more.ts", "stream.ts", "check.ts", "standin.ts", "sample.ts", "asks.ts", "host.ts", "bounds.ts"].map((name) => new URL(`../src/contract/${name}`, import.meta.url))];
  assert.ok(folder.length > 0);
  for (const file of files) {
    const text = readFileSync(fileURLToPath(file), "utf8");
    assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text), file.pathname);
  }
});

test("ours marks Koro's own words for the new areas", () => {
  assert.deepEqual(ours("a"), { text: "a", source: "peika" });
  assert.equal(sample().quick.looks[0].name.source, "peika");
  assert.equal(sample().music.track.title.source, "outside");
});
