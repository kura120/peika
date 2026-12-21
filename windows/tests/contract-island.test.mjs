// The new island's part of the contract (src/contract/): the checks for data
// from outside, the asks, the stand-in's behaviour and its sample data.
// Plain Node, no DOM.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MAX_CHANGES_PER_SECOND,
  MAX_CHOICES,
  MAX_HAPPENED,
  MAX_ID,
  MAX_JOBS,
  MAX_NAME,
  MAX_PEOPLE,
  MAX_QUESTIONS,
  MAX_REQUEST_NOTES,
  MAX_SHELF,
  MAX_USES,
  createStandIn,
  live,
  no,
  ours,
  outside,
  readAsk,
  readIsland,
  unavailable,
  yes,
} from "../src/contract/index.ts";
import { readHappenedState, readJobs, readLights, readPeople, readQuestions, readRequestRoom, readShelf } from "../src/contract/check.ts";
import { sample } from "../src/contract/sample.ts";

const AREAS = ["lights", "jobs", "questions", "requestRoom", "people", "happened", "shelf"];
const LONELY_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const FEED_LIVE = { state: "live" };

const job = (id, extra = {}) => ({ id, title: "A job", doing: "Doing it", stop: { ok: true }, pause: { ok: true }, ...extra });
const jobsOf = (list) => ({ feed: FEED_LIVE, jobs: list, stopEverything: { ok: true } });
const shelfOf = (list, room = 3) => ({ feed: FEED_LIVE, items: list, room });
const item = (id, extra = {}) => ({ id, name: "a.png", send: { ok: true }, dragOut: { ok: true }, ...extra });
const question = (id, extra = {}) => ({ id, text: "Which?", choices: [], answerHere: { ok: true }, ...extra });

const walk = (value, visit, path = "") => {
  if (value === null || typeof value !== "object") return;
  for (const [key, inner] of Object.entries(value)) {
    visit(key, inner, path);
    walk(inner, visit, `${path}.${key}`);
  }
};

const labels = (snapshot) => {
  const found = [];
  walk(snapshot, (key, inner) => {
    if (inner && typeof inner === "object" && typeof inner.text === "string" && "source" in inner) found.push(inner);
    // A null reason or words, and the voice's words object (its text is a label found above), are not labels themselves.
    if ((key === "words" || key === "reason") && inner !== null && typeof inner.text !== "object") found.push(inner);
  });
  return found;
};

// ---- readers ---------------------------------------------------------------

test("an unknown key never passes a reader", () => {
  const shelf = readShelf(shelfOf([item("a", { token: "SECRET", path: "C:\\x", url: "https://x" })]));
  assert.ok(!JSON.stringify(shelf).includes("SECRET"));
  assert.deepEqual(Object.keys(shelf.items[0]).sort(), ["at", "bytes", "dragOut", "from", "heldFor", "id", "kind", "name", "send"]);
  const jobs = readJobs({ ...jobsOf([job("j", { token: "SECRET" })]), token: "SECRET" });
  assert.ok(!JSON.stringify(jobs).includes("SECRET"));
  assert.equal(readAsk({ type: "show", token: "SECRET" }).token, undefined);
  assert.equal(readAsk({ type: "stop-job", id: "j", token: "SECRET" }).token, undefined);
});

test("a text is cut at its bound with an ellipsis and never inside a surrogate pair", () => {
  const long = "😀".repeat(100);
  for (const name of [long, `${"a".repeat(MAX_NAME - 2)}😀😀`]) {
    const read = readShelf(shelfOf([item("a", { name })])).items[0].name.text;
    assert.ok(read.length <= MAX_NAME, `${read.length}`);
    assert.ok(read.endsWith("…"));
    assert.ok(!LONELY_SURROGATE.test(read));
  }
  assert.equal(readShelf(shelfOf([item("a", { name: "short" })])).items[0].name.text, "short");
});

test("control and bidirectional characters are replaced or removed", () => {
  const read = readShelf(shelfOf([item("a", { name: "a\u0000b\u0007c\u007fd\u0085e\u202ef\u2066g\u2069h" })])).items[0].name.text;
  assert.equal(read, "a b c d efgh");
  assert.ok(!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(read));
});

test("a plain string becomes an outside label, and a source that is not peika becomes outside", () => {
  const read = readJobs(jobsOf([job("a", { title: "Plain" }), job("b", { title: { text: "Ours", source: "peika" } }), job("c", { title: { text: "Odd", source: "x" } }), job("d", { title: { text: "Odd", source: undefined } })]));
  assert.deepEqual(read.jobs.map((one) => one.title.source), ["outside", "peika", "outside", "outside"]);
});

test("an unknown enum value becomes unknown, for every enum of the seven areas", () => {
  const who = { kind: "robot", id: "x", name: "N" };
  const lights = readLights({ feed: FEED_LIVE, lights: [{ id: "see", feed: FEED_LIVE, state: "weird", uses: [], turnOff: yes }] });
  assert.equal(lights.lights[0].state, "unknown");
  const lit = readLights({ feed: FEED_LIVE, lights: [{ id: "see", feed: FEED_LIVE, state: "in-use", uses: [{ id: "u", who, what: "w", since: 1, stop: yes }] }] });
  assert.equal(lit.lights[0].uses[0].who.kind, "unknown");
  const jobs = readJobs(jobsOf([job("a", { kind: "zzz", state: "zzz", startedBy: who })]));
  assert.deepEqual([jobs.jobs[0].kind, jobs.jobs[0].state, jobs.jobs[0].startedBy.kind], ["unknown", "unknown", "unknown"]);
  const room = readRequestRoom({ feed: FEED_LIVE, shown: true, count: 1, notes: [{ id: "r", kind: "zzz", at: 1 }], place: null });
  assert.equal(room.notes[0].kind, "unknown");
  const people = readPeople({ feed: FEED_LIVE, people: [{ id: "p", kind: "zzz", name: "N", place: "zzz", state: "zzz" }] });
  assert.deepEqual([people.people[0].kind, people.people[0].place, people.people[0].state], ["unknown", "unknown", "unknown"]);
  const shelf = readShelf(shelfOf([item("a", { kind: "zzz", from: "zzz" })]));
  assert.deepEqual([shelf.items[0].kind, shelf.items[0].from], ["unknown", "unknown"]);
  const happened = readHappenedState({ feed: FEED_LIVE, items: [{ id: "h", text: "t", who }] });
  assert.equal(happened.items[0].who.kind, "unknown");
  assert.equal(happened.items[0].undo.state, "none");
});

test("every list is cut at its bound", () => {
  const many = (make, count) => Array.from({ length: count }, (_, at) => make(`i${at}`));
  assert.equal(readJobs(jobsOf(many(job, 100))).jobs.length, MAX_JOBS);
  assert.equal(readShelf(shelfOf(many(item, 100))).items.length, MAX_SHELF);
  assert.equal(readQuestions({ feed: FEED_LIVE, questions: many(question, 100) }).questions.length, MAX_QUESTIONS);
  const choices = many((id) => ({ id, label: "L" }), 100);
  assert.equal(readQuestions({ feed: FEED_LIVE, questions: [question("q", { choices })] }).questions[0].choices.length, MAX_CHOICES);
  assert.equal(readPeople({ feed: FEED_LIVE, people: many((id) => ({ id, name: "N" }), 100) }).people.length, MAX_PEOPLE);
  assert.equal(readHappenedState({ feed: FEED_LIVE, items: many((id) => ({ id, text: "t" }), 100) }).items.length, MAX_HAPPENED);
  assert.equal(readRequestRoom({ feed: FEED_LIVE, count: 1, notes: many((id) => ({ id }), 100) }).notes.length, MAX_REQUEST_NOTES);
  const uses = many((id) => ({ id, what: "w", stop: yes }), 100);
  const lights = readLights({ feed: FEED_LIVE, lights: [{ id: "see", feed: FEED_LIVE, state: "in-use", uses, turnOff: yes }] });
  assert.equal(lights.lights[0].uses.length, MAX_USES);
  assert.equal(readShelf(shelfOf([], 99)).room, MAX_SHELF);
});

test("a bad item is dropped and the others stay, and a bad id drops its item", () => {
  const read = readJobs(jobsOf([job("ok-1"), null, 5, "x", job("has space"), job("a/b"), job("x".repeat(MAX_ID + 1)), job(""), { title: "no id" }, job("ok-2")]));
  assert.deepEqual(read.jobs.map((one) => one.id), ["ok-1", "ok-2"]);
  assert.equal(readJobs(jobsOf([job("x".repeat(MAX_ID))])).jobs.length, 1);
});

test("a name keeps only what follows the last slash or backslash", () => {
  const names = ["C:\\Users\\x\\a.png", "/home/x/a.png", "dir\\sub/a.png"];
  for (const name of names) assert.equal(readShelf(shelfOf([item("a", { name })])).items[0].name.text, "a.png");
  assert.equal(readJobs(jobsOf([job("a", { title: "C:\\x\\Plan" })])).jobs[0].title.text, "Plan");
});

test("progress, count and place are checked", () => {
  for (const progress of [{ done: 5, of: 3 }, { done: Number.NaN, of: 4 }, { done: 0, of: 0 }, { done: -1, of: 4 }, { done: 1, of: Infinity }, "x", null]) {
    assert.equal(readJobs(jobsOf([job("a", { progress })])).jobs[0].progress, null);
  }
  assert.deepEqual(readJobs(jobsOf([job("a", { progress: { done: 4, of: 4 } })])).jobs[0].progress, { done: 4, of: 4 });
  assert.equal(readRequestRoom({ feed: FEED_LIVE, count: 99 }).count, 16);
  assert.equal(readRequestRoom({ feed: FEED_LIVE, count: -3 }).count, 0);
  assert.equal(readRequestRoom({ feed: FEED_LIVE, count: Number.NaN }).count, 0);
  const place = (top) => ({ edge: "top", align: "center", top, width: 368, height: 220 });
  assert.equal(readRequestRoom({ feed: FEED_LIVE, count: 1, place: place(5000) }).place, null);
  assert.equal(readRequestRoom({ feed: FEED_LIVE, count: 1, place: place(-1) }).place, null);
  assert.deepEqual(readRequestRoom({ feed: FEED_LIVE, count: 1, place: place(52) }).place, place(52));
});

test("a Support that is not ok and has no readable reason gets one", () => {
  const read = readJobs(jobsOf([job("a", { stop: { ok: false }, pause: "yes" })])).jobs[0];
  assert.equal(read.stop.ok, false);
  assert.equal(read.stop.reason.text, "Koro does not say why.");
  assert.equal(read.pause.ok, false);
});

test("a missing or invalid area is unavailable, with words", () => {
  for (const value of [undefined, null, 4, "x", [], {}, { feed: "live" }]) {
    const read = readJobs(value);
    assert.equal(read.feed.state, "unavailable");
    assert.ok(read.feed.words.text.length > 0);
    assert.deepEqual(read.jobs, []);
  }
  assert.equal(readJobs(undefined).feed.words.text, "Koro has nothing to say about this yet.");
  assert.equal(readShelf({ feed: { state: "unavailable", words: "Not yet." }, items: [item("a")], room: 3 }).items.length, 0);
});

test("a hostile whole value gives seven unavailable areas and does not throw", () => {
  const throwing = {};
  for (const area of AREAS) Object.defineProperty(throwing, area, { get() { throw new Error("no"); }, enumerable: true });
  const everything = new Proxy({}, { get() { throw new Error("no"); }, has() { throw new Error("no"); }, ownKeys() { throw new Error("no"); } });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const hostile of [null, undefined, 7, [], "x", true, throwing, everything, revoked.proxy, Symbol("s")]) {
    const read = readIsland(hostile);
    assert.deepEqual(Object.keys(read).slice(0, AREAS.length), AREAS);
    for (const area of AREAS) assert.equal(read[area].feed.state, "unavailable", area);
    assert.equal(read.lights.lights.length, 3);
  }
});

test("a throwing getter inside an area costs the item, not the read", () => {
  const bad = {};
  Object.defineProperty(bad, "id", { get() { throw new Error("no"); } });
  const read = readJobs(jobsOf([bad, job("ok")]));
  assert.deepEqual(read.jobs.map((one) => one.id), ["ok"]);
  const partly = job("p");
  Object.defineProperty(partly, "title", { get() { throw new Error("no"); } });
  assert.equal(readJobs(jobsOf([partly])).jobs[0].title.text, "");
});

test("a list is walked no further than its bound plus a small margin", () => {
  let touched = 0;
  const target = Array.from({ length: 5000 }, (_, at) => ({ id: "bad id" }));
  const spy = new Proxy(target, { get(from, key) { if (typeof key === "string" && /^\d+$/.test(key)) touched += 1; return from[key]; } });
  assert.equal(readJobs(jobsOf(spy)).jobs.length, 0);
  assert.ok(touched <= MAX_JOBS + 8, `${touched}`);
  const huge = new Array(1_000_000_000);
  const started = Date.now();
  assert.equal(readJobs(jobsOf(huge)).jobs.length, 0);
  assert.ok(Date.now() - started < 1000);
  const hugeAnswer = readAsk({ type: "answer-question", id: "q", choiceIds: new Array(1_000_000_000) });
  assert.equal(hugeAnswer, null);
  const long = readShelf(shelfOf([item("a", { name: "x".repeat(10_000_000) })]));
  assert.ok(long.items[0].name.text.length <= MAX_NAME);
});

test("the lights always come back as three, in order", () => {
  const order = (read) => read.lights.map((one) => one.id);
  assert.deepEqual(order(readLights(undefined)), ["see", "hear", "act"]);
  const onlyAct = readLights({ feed: FEED_LIVE, lights: [{ id: "act", feed: FEED_LIVE, state: "idle", turnOff: yes }, { id: "zzz" }] });
  assert.deepEqual(order(onlyAct), ["see", "hear", "act"]);
  assert.deepEqual(onlyAct.lights.map((one) => one.state), ["unknown", "unknown", "idle"]);
  assert.equal(onlyAct.lights[0].feed.state, "unavailable");
  const shuffled = readLights({ feed: FEED_LIVE, lights: sample().lights.lights.slice().reverse() });
  assert.deepEqual(order(shuffled), ["see", "hear", "act"]);
});

test("a text that hides its end behind characters that are taken away still says that it was cut", () => {
  const hidden = `ok${"\u202E".repeat(400)} and delete the rest`;
  const read = readIsland({ happened: { feed: { state: "live" }, items: [{ id: "h", at: 1, text: hidden, who: {} }] } });
  assert.equal(read.happened.items[0].text.text, "ok…");
  const source = readFileSync(new URL("../src/contract/check.ts", import.meta.url), "utf8");
  assert.ok(!/[\u202A-\u202E\u2066-\u2069]/.test(source), "no bidirectional character is written in the file itself");
});

test("the readers are idempotent on good data: readIsland(sample()) equals sample()", () => {
  const first = sample();
  const read = readIsland(first);
  for (const area of AREAS) assert.deepEqual(read[area], first[area], area);
  assert.deepEqual(readIsland(read), read);
});

// ---- asks ------------------------------------------------------------------

const OLD = ["show", "hide", "resize", "send-words", "open-session", "open-settings", "set-permission", "set-driver", "clear-marks", "undo", "forget"];
const NEW = ["stop-use", "set-light", "stop-job", "pause-job", "stop-everything", "answer-question", "shelf-take-drop", "shelf-remove", "shelf-send", "shelf-drag-out"];

const EXAMPLES = {
  show: {},
  hide: {},
  resize: { width: 400, height: 300 },
  "send-words": { text: "hi", to: { kind: "session", id: "s-web" } },
  "open-session": { id: "s-web" },
  "open-settings": {},
  "set-permission": { modelId: "m-chat", group: "see-screen", level: "ask" },
  "set-driver": { id: "d-notes", on: true },
  "clear-marks": {},
  undo: { entryId: "h-1" },
  forget: { entryId: "h-1" },
  "stop-use": { light: "see", useId: "u-see-1" },
  "set-light": { light: "see", on: false },
  "stop-job": { id: "j-summer" },
  "pause-job": { id: "j-column", paused: true },
  "stop-everything": {},
  "answer-question": { id: "q-pier", choiceIds: ["c-town"] },
  "shelf-take-drop": {},
  "shelf-remove": { id: "sh-1" },
  "shelf-send": { id: "sh-1", to: { kind: "model", id: "m-chat" } },
  "shelf-drag-out": { id: "sh-1" },
};

test("the accepted ask names are exactly the old eleven and the new ten", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/contract/asks.ts", import.meta.url)), "utf8");
  // The second part's eighteen asks are checked in contract-island-more.test.mjs.
  const SECOND = ["music-control", "start-timer", "stop-timer", "card-action", "go-on", "choose-answerer", "keep-here", "run-result", "voice-interrupt", "voice-stop", "voice-mute", "set-press-areas", "set-dot-places", "set-quiet", "set-voice", "set-look", "set-mode", "set-motion", "set-bar-choice", "set-pref", "hide-for", "set-hotkey", "voice-send", "stop-turn", "show-request", "open-chat", "new-chat", "send-chat", "choose-chat-model", "choose-folder", "stop-chat", "leave-chats", "list-models", "delete-chat", "open-pull", "shelf-open", "shelf-undo-remove", "capture-paste", "capture-copy", "capture-ask", "capture-draw", "capture-close", "set-field", "set-secret", "field-action"];
  const named = [...new Set([...source.matchAll(/type: "([a-z-]+)"/g)].map((match) => match[1]))].filter((name) => !SECOND.includes(name)).sort();
  assert.deepEqual(named, [...OLD, ...NEW].sort());
  assert.equal(NEW.length, 10);
  for (const type of [...OLD, ...NEW]) {
    const read = readAsk({ type, ...EXAMPLES[type] });
    assert.ok(read !== null, type);
    assert.deepEqual(read, { type, ...EXAMPLES[type] });
  }
});

test("readAsk refuses what answers a request, reads a secret or changes a caller", () => {
  for (const type of ["answer-request", "answer-permission", "press-allow", "close-request", "read-secret", "set-caller", "constructor", "__proto__", "", 4]) {
    assert.equal(readAsk({ type, id: "r-1" }), null, String(type));
  }
  assert.equal(readAsk({ type: "stop-use", useId: "u" }), null);
  assert.equal(readAsk({ type: "answer-question", id: "q", choiceIds: "c" }), null);
  assert.equal(readAsk({ type: "answer-question", id: "q", choiceIds: Array.from({ length: 100 }, (_, at) => `c${at}`) }), null);
  assert.equal(readAsk({ type: "answer-question", id: "q", choiceIds: ["bad id"] }), null);
  assert.equal(readAsk({ type: "answer-question", id: "q", choiceIds: [], text: 5 }), null);
  assert.equal(readAsk({ type: "set-light", light: "feel", on: true }), null);
  assert.equal(readAsk({ type: "stop-job", id: "bad id" }), null);
  assert.equal(readAsk({ type: "resize", width: Number.NaN, height: 5 }), null);
  assert.equal(readAsk({ type: "resize", width: 10001, height: 5 }), null);
  assert.equal(readAsk({ type: "send-words", text: "x".repeat(4001), to: { kind: "peika" } }), null);
  assert.equal(readAsk({ type: "shelf-send", id: "a", to: { kind: "everyone" } }), null);
  for (const hostile of [null, undefined, 5, "show", [], new Proxy({}, { get() { throw new Error("no"); } })]) assert.equal(readAsk(hostile), null);
});

// ---- the stand-in ----------------------------------------------------------

const listen = (host) => {
  const notices = [];
  host.subscribe((change) => notices.push(change));
  return notices;
};
const isFrozenAllTheWayDown = (value) => {
  if (value === null || typeof value !== "object") return true;
  return Object.isFrozen(value) && Object.values(value).every(isFrozenAllTheWayDown);
};

test("stop-use removes one use and records it with nothing to undo, and a use that cannot be stopped is refused", async () => {
  const host = createStandIn();
  const notices = listen(host);
  assert.deepEqual(await host.ask({ type: "stop-use", light: "see", useId: "u-see-1" }), { ok: true });
  const snapshot = host.snapshot();
  assert.equal(snapshot.lights.lights[0].uses.length, 0);
  assert.equal(snapshot.lights.lights[0].state, "idle");
  const top = snapshot.happened.items[0];
  assert.equal(top.undo.state, "none");
  assert.ok(top.undo.reason.text.length > 0);
  assert.equal(notices.length, 1);
  assert.deepEqual(Object.keys(notices[0]).sort(), ["happened", "lights"]);

  const fresh = createStandIn();
  const before = fresh.snapshot();
  const refused = await fresh.ask({ type: "stop-use", light: "hear", useId: "u-hear-1" });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "Koro stops listening when you stop talking.");
  assert.equal((await fresh.ask({ type: "stop-use", light: "see", useId: "nope" })).ok, false);
  assert.equal(fresh.snapshot(), before);
});

test("set-light off clears the uses; on only waits for a click and changes nothing", async () => {
  const host = createStandIn();
  assert.deepEqual(await host.ask({ type: "set-light", light: "see", on: false }), { ok: true });
  assert.equal(host.snapshot().lights.lights[0].state, "off-by-you");
  assert.equal(host.snapshot().lights.lights[0].uses.length, 0);
  const notices = listen(host);
  const before = host.snapshot();
  assert.deepEqual(await host.ask({ type: "set-light", light: "see", on: true }), { ok: true, waitingForClick: true });
  assert.equal(host.snapshot(), before);
  assert.equal(notices.length, 0);
  const act = await host.ask({ type: "set-light", light: "act", on: false });
  assert.equal(act.ok, false);
  assert.ok(act.reason.length > 0);
});

test("stop-job and pause-job are refused with the job's own reason, and change nothing", async () => {
  const host = createStandIn();
  const before = host.snapshot();
  assert.deepEqual(await host.ask({ type: "pause-job", id: "j-summer", paused: true }), { ok: false, reason: "Codex cannot be paused." });
  assert.equal((await host.ask({ type: "pause-job", id: "nope", paused: true })).ok, false);
  assert.equal((await host.ask({ type: "stop-job", id: "nope" })).ok, false);
  assert.equal(host.snapshot(), before);
  host.controls.addJob({ ...structuredClone(before.jobs.jobs[0]), id: "j-fixed", stop: no("This one cannot be stopped.") });
  const held = host.snapshot();
  assert.deepEqual(await host.ask({ type: "stop-job", id: "j-fixed" }), { ok: false, reason: "This one cannot be stopped." });
  assert.equal(host.snapshot(), held);
  assert.deepEqual(await host.ask({ type: "pause-job", id: "j-column", paused: true }), { ok: true });
  assert.equal(host.snapshot().jobs.jobs.find((one) => one.id === "j-column").state, "paused");
  assert.deepEqual(await host.ask({ type: "stop-job", id: "j-column" }), { ok: true });
  assert.ok(!host.snapshot().jobs.jobs.some((one) => one.id === "j-column"));
  assert.ok(host.snapshot().lights.lights[0].uses.every((use) => use.job?.id !== "j-column"));
});

test("stop-everything empties the jobs, the uses and the questions", async () => {
  const host = createStandIn();
  const notices = listen(host);
  assert.deepEqual(await host.ask({ type: "stop-everything" }), { ok: true });
  const snapshot = host.snapshot();
  assert.equal(snapshot.jobs.jobs.length, 0);
  assert.equal(snapshot.questions.questions.length, 0);
  assert.ok(snapshot.lights.lights.every((light) => light.uses.length === 0));
  assert.equal(snapshot.happened.items[0].undo.state, "none");
  assert.equal(notices.length, 1);
});

test("answer-question only proposes: bad answers are refused and nothing changes", async () => {
  const host = createStandIn();
  host.controls.addQuestion({
    ...structuredClone(sample().questions.questions[0]),
    id: "q-text",
    freeText: false,
  });
  const before = host.snapshot();
  const notices = listen(host);
  const refusals = [
    { type: "answer-question", id: "q-pier", choiceIds: ["c-other"] },
    { type: "answer-question", id: "q-pier", choiceIds: ["c-town", "c-north"] },
    { type: "answer-question", id: "q-pier", choiceIds: ["c-town"], text: "my own words" },
    { type: "answer-question", id: "q-name", choiceIds: [], text: "Harbour" },
    { type: "answer-question", id: "nope", choiceIds: ["c-town"] },
    { type: "answer-question", id: "q-pier", choiceIds: [] },
    { type: "answer-question", id: "q-pier", choiceIds: "c-town" },
  ];
  for (const ask of refusals) {
    const result = await host.ask(ask);
    assert.equal(result.ok, false, JSON.stringify(ask));
    assert.ok(result.reason.length > 0);
  }
  assert.equal((await host.ask(refusals[3])).reason, "Answer this one in Koro's own window.");
  assert.equal(host.snapshot(), before);
  assert.equal(notices.length, 0);
});

test("a good answer waits for the click, and only the click removes the question", async () => {
  const host = createStandIn();
  const before = host.snapshot();
  const notices = listen(host);
  assert.deepEqual(await host.ask({ type: "answer-question", id: "q-pier", choiceIds: ["c-town"] }), { ok: true, waitingForClick: true });
  assert.equal(host.snapshot(), before);
  assert.equal(notices.length, 0);
  host.controls.resolveQuestion("q-pier", false);
  assert.equal(host.snapshot(), before);
  host.controls.resolveQuestion("q-pier", true);
  assert.equal(host.snapshot(), before, "a click on nothing that was proposed does nothing");
  await host.ask({ type: "answer-question", id: "q-pier", choiceIds: ["c-north"] });
  host.controls.resolveQuestion("q-pier", true);
  assert.ok(!host.snapshot().questions.questions.some((one) => one.id === "q-pier"));
  assert.equal(host.snapshot().happened.items[0].undo.state, "none");
  assert.equal(notices.length, 1);
  assert.deepEqual(Object.keys(notices[0]).sort(), ["happened", "questions"]);
});

test("the shelf takes a drop until it is full, and refuses with words", async () => {
  const host = createStandIn();
  const room = host.snapshot().shelf.room;
  for (let at = 0; at < room; at += 1) assert.deepEqual(await host.ask({ type: "shelf-take-drop" }), { ok: true });
  assert.equal(host.snapshot().shelf.items.length, MAX_SHELF);
  const before = host.snapshot();
  const full = await host.ask({ type: "shelf-take-drop" });
  assert.equal(full.ok, false);
  assert.ok(full.reason.length > 0);
  assert.equal(host.snapshot(), before);
  assert.equal(new Set(before.shelf.items.map((one) => one.id)).size, MAX_SHELF);
});

test("shelf-remove, shelf-send and shelf-drag-out refuse what they cannot do, each with a reason", async () => {
  const host = createStandIn();
  const before = host.snapshot();
  const refused = [
    await host.ask({ type: "shelf-remove", id: "nope" }),
    await host.ask({ type: "shelf-send", id: "sh-1", to: { kind: "session", id: "nope" } }),
    await host.ask({ type: "shelf-send", id: "sh-1", to: { kind: "model", id: "nope" } }),
    await host.ask({ type: "shelf-send", id: "nope", to: { kind: "next-words" } }),
    await host.ask({ type: "shelf-drag-out", id: "sh-1" }),
    await host.ask({ type: "shelf-drag-out", id: "nope" }),
  ];
  for (const result of refused) {
    assert.equal(result.ok, false);
    assert.ok(result.reason.length > 0);
  }
  assert.equal(refused[4].reason, "Dragging out is not built yet.");
  assert.equal(host.snapshot(), before);
  assert.deepEqual(await host.ask({ type: "shelf-send", id: "sh-1", to: { kind: "next-words" } }), { ok: true });
  assert.equal(host.snapshot().shelf.items[0].heldFor, "next-words");
  assert.deepEqual(await host.ask({ type: "shelf-remove", id: "sh-2" }), { ok: true });
  assert.equal(host.snapshot().shelf.room, 23);
  assert.equal(host.snapshot().happened.items[0].undo.reason.text, "Only Koro's copy was removed.");
});

test("nothing throws on bad input, and every refusal has a reason", async () => {
  const host = createStandIn();
  for (const bad of [null, undefined, 3, "stop-job", {}, { type: "answer-request", id: "r-1" }, { type: "stop-job" }, { type: "stop-use", light: "see" }, { type: 5 }, [], { type: "shelf-send", id: "sh-1", to: null }]) {
    const result = await host.ask(bad);
    assert.equal(result.ok, false);
    assert.ok(result.reason.length > 0);
  }
});

test("one notice per change, with only the changed areas, and snapshots stay frozen all the way down", async () => {
  const host = createStandIn();
  const notices = listen(host);
  assert.ok(isFrozenAllTheWayDown(host.snapshot()));
  await host.ask({ type: "stop-job", id: "j-summer" });
  assert.equal(notices.length, 1);
  assert.deepEqual(Object.keys(notices[0]).sort(), ["happened", "jobs", "lights"]);
  await host.ask({ type: "shelf-take-drop" });
  assert.equal(notices.length, 2);
  assert.deepEqual(Object.keys(notices[1]), ["shelf"]);
  host.controls.addJob(structuredClone(sample().jobs.jobs[0]));
  host.controls.setRequestRoom({ feed: live, shown: false, count: 0, notes: [], place: null });
  host.controls.setLight("see", "idle", []);
  assert.equal(notices.length, 5);
  for (const notice of notices) assert.ok(Object.values(notice).every(isFrozenAllTheWayDown));
  assert.ok(isFrozenAllTheWayDown(host.snapshot()));
  assert.throws(() => { "use strict"; host.snapshot().shelf.items.push(1); });
  assert.ok(MAX_CHANGES_PER_SECOND === 10);
});

// ---- a request cannot be answered through the contract ----------------------

test("the room a request takes carries nothing that answers, and only the place of its window", () => {
  const room = createStandIn().snapshot().requestRoom;
  walk(room, (key) => assert.ok(!/answer|approve|allow|deny|press|accept|button/i.test(key), key));
  assert.deepEqual(Object.keys(room.place), ["edge", "align", "top", "width", "height"]);
  assert.deepEqual(Object.keys(room).sort(), ["count", "feed", "notes", "place", "shown"]);
  assert.deepEqual(Object.keys(room.notes[0]).sort(), ["at", "id", "kind"]);
  assert.ok(createStandIn().snapshot().requests.some((request) => request.id === room.notes[0].id));
  const source = readFileSync(fileURLToPath(new URL("../src/contract/asks.ts", import.meta.url)), "utf8");
  const types = [...source.matchAll(/type: "([a-z-]+)"/g)].map((match) => match[1]);
  // A theme may hand over a key the user typed in Settings (`set-secret`); nothing ever gives one back.
  assert.ok(!types.some((type) => /request|allow|approve|deny|press|secret|caller/.test(type) && type !== "set-permission" && type !== "set-press-areas" && type !== "show-request" && type !== "set-secret"));
  assert.ok(!types.some((type) => /^answer/.test(type) && type !== "answer-question"));
});

test("answering a question never reaches a request or a permission", async () => {
  const host = createStandIn();
  const requests = host.snapshot().requests;
  const permissions = host.snapshot().permissions;
  await host.ask({ type: "answer-question", id: "q-pier", choiceIds: ["c-town"] });
  host.controls.resolveQuestion("q-pier", true);
  await host.ask({ type: "stop-everything" });
  assert.equal(host.snapshot().requests, requests);
  assert.equal(host.snapshot().permissions, permissions);
});

// ---- nothing pretends -------------------------------------------------------

test("the sample marks what the real app cannot do yet, with words", () => {
  const snapshot = createStandIn().snapshot();
  const act = snapshot.lights.lights.find((light) => light.id === "act");
  assert.equal(act.feed.state, "unavailable");
  assert.ok(act.feed.words.text.length > 0);
  assert.equal(act.uses.length, 0);
  for (const one of snapshot.shelf.items) {
    assert.equal(one.dragOut.ok, false);
    assert.ok(one.dragOut.reason.text.length > 0);
  }
  const second = snapshot.questions.questions[1];
  assert.equal(second.answerHere.ok, false);
  assert.ok(second.answerHere.reason.text.length > 0);
  assert.equal(snapshot.lights.lights.map((light) => light.id).join(), "see,hear,act");
});

test("setFeed with words sends a notice with an empty list and the words, for every area", () => {
  for (const area of AREAS) {
    const host = createStandIn();
    const notices = listen(host);
    host.controls.setFeed(area, unavailable("Not fed yet."));
    assert.equal(notices.length, 1, area);
    assert.deepEqual(Object.keys(notices[0]), [area]);
    const told = notices[0][area];
    assert.equal(told.feed.state, "unavailable");
    assert.equal(told.feed.words.text, "Not fed yet.");
    const list = { lights: "lights", jobs: "jobs", questions: "questions", requestRoom: "notes", people: "people", happened: "items", shelf: "items" }[area];
    for (const one of told[list]) assert.ok(area === "lights" && one.uses.length === 0 && one.state === "unknown", area);
    if (area !== "lights") assert.equal(told[list].length, 0, area);
    assert.deepEqual(readIsland(host.snapshot())[area], host.snapshot()[area]);
  }
});

// ---- hygiene ----------------------------------------------------------------

test("no property name in the sample hints at a secret, a path, a link or a command line", () => {
  walk(sample(), (key) => assert.ok(!/secret|token|password|html|path|url|href|command/i.test(key), key));
});

test("every label is within its bound and free of control characters, and ids are unique per kind", () => {
  const snapshot = sample();
  for (const label of labels(snapshot).map((one) => (typeof one === "string" ? { text: one } : one))) {
    // A conversation keeps its lines and tabs, and is longer (bounds.ts).
    assert.ok(label.text.length <= 4000);
    assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(label.text));
  }
  const unique = (ids) => assert.equal(new Set(ids).size, ids.length, ids.join());
  unique(snapshot.jobs.jobs.map((one) => one.id));
  unique(snapshot.questions.questions.map((one) => one.id));
  unique(snapshot.people.people.map((one) => one.id));
  unique(snapshot.happened.items.map((one) => one.id));
  unique(snapshot.shelf.items.map((one) => one.id));
  unique(snapshot.lights.lights.flatMap((light) => light.uses.map((use) => use.id)));
  for (const one of [...snapshot.jobs.jobs, ...snapshot.questions.questions, ...snapshot.shelf.items]) assert.ok(one.id.length <= MAX_ID);
  assert.ok(labels(snapshot).length > 20);
  assert.ok(snapshot.shelf.items.length + snapshot.shelf.room <= MAX_SHELF);
});

test("outside and ours mark who wrote a text", () => {
  assert.deepEqual(outside("a"), { text: "a", source: "outside" });
  assert.deepEqual(ours("a"), { text: "a", source: "peika" });
  assert.deepEqual(no("why").reason, { text: "why", source: "peika" });
});
