// The real host (src/host/): its snapshot, its feeds, its asks and what it
// leaves running. A fake port stands in for the app; nothing of the app runs.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_CHANGES_PER_SECOND, readIsland } from "../src/contract/index.ts";
import { createHost } from "../src/host/host.ts";
import { realPort } from "../src/host/real.ts";
import { emit } from "./tauri.mjs";
import { watchLeaks } from "./leaks.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let leaks;
beforeEach(() => { leaks = watchLeaks(); });
afterEach(() => { leaks.clear(); leaks.restore(); });

const row = (id, state, extra = {}) => ({ id, title: id, agent: { id: "claude-code", name: "Claude Code", color: "#D97757" }, state, ...extra });
const req = (id) => ({ id, sessionId: "s1", from: "Claude Code", summary: "Claude Code wants to run a command" });

/** A port with a table of each kind, and the events the kernel would send. */
function fakePort(first = {}) {
  const handlers = new Map();
  const port = {
    follows: 0,
    stopped: 0,
    reads: 0,
    sessions: async () => { port.reads += 1; return first.sessions ?? null; },
    requests: async () => { port.reads += 1; return first.requests ?? null; },
    follow: async (event, handler) => {
      port.follows += 1;
      handlers.set(event, handler);
      return () => { port.follows -= 1; port.stopped += 1; handlers.delete(event); };
    },
    send: (event, payload) => handlers.get(event)?.(payload),
  };
  return port;
}
const table = (revision, sessions) => ({ version: 1, revision, sessions });
const queue = (revision, requests) => ({ version: 1, revision, requests });

/** A host with a clock the test moves. */
async function open(first) {
  const port = fakePort(first);
  const clock = { at: 1_000_000 };
  const host = createHost(port, { now: () => clock.at });
  await host.ready();
  return { port, host, clock };
}

test("a snapshot from the host passes the contract's reader, and every other area says why it is not fed", async () => {
  const { host } = await open({ sessions: table(1, [row("s1", "working")]), requests: queue(1, [req("r1")]) });
  const snap = host.snapshot();
  assert.equal(snap.version, 1);
  assert.deepEqual(readIsland(snap), {
    lights: snap.lights, jobs: snap.jobs, questions: snap.questions, requestRoom: snap.requestRoom, people: snap.people, happened: snap.happened,
    shelf: snap.shelf, music: snap.music, timers: snap.timers, usage: snap.usage, today: snap.today, conversations: snap.conversations,
    line: snap.line, voice: snap.voice, turn: snap.turn, quick: snap.quick, bar: snap.bar, prefs: snap.prefs, details: snap.details, chats: snap.chats,
  });
  const areas = readIsland(snap);
  // Timers need no port: the host keeps them.
  assert.equal(areas.timers.feed.state, "live");
  delete areas.timers;
  for (const [name, area] of Object.entries(areas)) {
    assert.equal(area.feed.state, "unavailable", name);
    assert.equal(area.feed.words.source, "peika", name);
    assert.ok(area.feed.words.text.length > 0, name);
  }
  assert.equal(snap.lights.lights.length, 3);
  host.dispose();
});

test("sessions and requests are read, then followed; waiting follows from them", async () => {
  const { host, port, clock } = await open({ sessions: table(1, [row("s1", "working"), row("s2", "done")]), requests: queue(4, [req("r1")]) });
  assert.deepEqual(host.snapshot().sessions.map((one) => one.id), ["s1", "s2"]);
  assert.deepEqual(host.snapshot().requests.map((one) => one.id), ["r1"]);
  assert.deepEqual(host.snapshot().waiting, [], "a session already done at the first reading tells nothing");
  const heard = [];
  host.subscribe((change) => heard.push(change));
  clock.at += 1000;
  port.send("kernel-sessions", table(2, [row("s1", "done", { detail: "Edited 2 files" }), row("s2", "done")]));
  assert.equal(heard.length, 1);
  assert.deepEqual(Object.keys(heard[0]).sort(), ["sessions", "waiting"]);
  const [item] = host.snapshot().waiting;
  assert.equal(item.kind, "finished");
  assert.equal(item.text, "s1 finished");
  assert.equal(host.snapshot().waiting.length, 1);
  clock.at += 1000;
  port.send("kernel-requests", queue(5, []));
  assert.deepEqual(heard[1], { requests: [] });
  clock.at += 1000;
  port.send("kernel-sessions", table(3, [row("s1", "failed"), row("s2", "working")]));
  assert.deepEqual(host.snapshot().waiting.map((one) => [one.kind, one.attention]), [["failed", true]]);
  clock.at += 1000;
  port.send("kernel-sessions", table(4, []));
  assert.deepEqual(host.snapshot().waiting, []);
  host.dispose();
});

test("a revision that is not above the last seen is ignored, before the first reading and after", async () => {
  const { host, port, clock } = await open({ sessions: table(5, [row("s1", "working")]), requests: queue(2, []) });
  const heard = [];
  host.subscribe((change) => heard.push(change));
  clock.at += 1000;
  port.send("kernel-sessions", table(5, [row("s9", "working")]));
  port.send("kernel-sessions", table(4, [row("s8", "working")]));
  port.send("kernel-sessions", { version: 1, sessions: [row("s7", "working")] });
  port.send("kernel-sessions", { version: 1, revision: "9", sessions: [row("s7", "working")] });
  port.send("kernel-sessions", null);
  assert.equal(heard.length, 0);
  assert.deepEqual(host.snapshot().sessions.map((one) => one.id), ["s1"]);
  port.send("kernel-sessions", table(6, [row("s2", "working")]));
  assert.deepEqual(host.snapshot().sessions.map((one) => one.id), ["s2"]);
  host.dispose();

  // An event that comes before the first reading wins over an older reading.
  const port2 = fakePort({ sessions: table(3, [row("old", "working")]) });
  const late = createHost(port2);
  await wait(0);
  port2.send("kernel-sessions", table(7, [row("new", "working")]));
  await late.ready();
  assert.deepEqual(late.snapshot().sessions.map((one) => one.id), ["new"]);
  late.dispose();
});

test("rows from the kernel are copied by known keys and cut to size", async () => {
  const long = "x".repeat(900);
  const { host } = await open({
    sessions: table(1, [{ ...row("s1", "sleeping"), title: long, secret: "no", agent: { id: "a", name: "A", color: "red", token: "no" } }, null, 7, { title: "no id" }]),
    requests: queue(1, [{ ...req("r1"), summary: long, extra: "no" }]),
  });
  const [one] = host.snapshot().sessions;
  assert.equal(host.snapshot().sessions.length, 1);
  assert.equal(one.state, "idle");
  assert.equal(one.title.length, 80);
  assert.equal(one.agent.color, "#888888");
  assert.deepEqual(Object.keys(one).sort(), ["agent", "id", "state", "title"]);
  assert.deepEqual(Object.keys(one.agent).sort(), ["color", "id", "name"]);
  assert.equal(host.snapshot().requests[0].summary.length, 200);
  assert.ok(!("extra" in host.snapshot().requests[0]));
  host.dispose();
});

test("the snapshot is frozen, and a change is frozen", async () => {
  const { host, port, clock } = await open({ sessions: table(1, [row("s1", "working")]), requests: queue(1, [req("r1")]) });
  const snap = host.snapshot();
  assert.throws(() => { snap.sessions[0].state = "done"; }, TypeError);
  assert.throws(() => { snap.sessions.push(row("x", "idle")); }, TypeError);
  assert.throws(() => { snap.lights.lights[0].state = "idle"; }, TypeError);
  assert.throws(() => { snap.version = 2; }, TypeError);
  const heard = [];
  host.subscribe((change) => heard.push(change));
  clock.at += 1000;
  port.send("kernel-requests", queue(2, [req("r2")]));
  assert.throws(() => { heard[0].requests = []; }, TypeError);
  assert.notEqual(host.snapshot(), snap);
  host.dispose();
});

test("changes come at the contract's rate: the first at once, the rest together after the gap", async () => {
  assert.equal(MAX_CHANGES_PER_SECOND, 10);
  const { host, port, clock } = await open({ sessions: table(1, []), requests: queue(1, []) });
  const heard = [];
  host.subscribe((change) => heard.push(change));
  clock.at += 1000;
  port.send("kernel-sessions", table(2, [row("a", "working")]));
  assert.equal(heard.length, 1);
  clock.at += 10;
  port.send("kernel-sessions", table(3, [row("a", "working"), row("b", "working")]));
  port.send("kernel-requests", queue(2, [req("r1")]));
  assert.equal(heard.length, 1, "held back");
  assert.equal(host.snapshot().sessions.length, 2, "but the snapshot is current");
  assert.equal(leaks.counts().timers, 1);
  clock.at += 200;
  await wait(150);
  assert.equal(heard.length, 2);
  assert.deepEqual(Object.keys(heard[1]).sort(), ["requests", "sessions"]);
  assert.equal(heard[1].sessions.length, 2);
  assert.equal(leaks.counts().timers, 0, "no timer once the change is told");
  host.dispose();
});

test("a listener that throws does not stop the others; the function subscribe returns stops it", async () => {
  const { host, port, clock } = await open({ sessions: table(1, []), requests: queue(1, []) });
  let heard = 0;
  host.subscribe(() => { throw new Error("theme bug"); });
  const stop = host.subscribe(() => { heard += 1; });
  clock.at += 1000;
  port.send("kernel-requests", queue(2, [req("r1")]));
  assert.equal(heard, 1);
  stop();
  clock.at += 1000;
  port.send("kernel-requests", queue(3, []));
  assert.equal(heard, 1);
  host.dispose();
});

test("an app that does not answer leaves the tables empty and the host working", async () => {
  const port = fakePort();
  port.sessions = async () => { throw new Error("gone"); };
  const host = createHost(port);
  await host.ready();
  assert.deepEqual(host.snapshot().sessions, []);
  port.send("kernel-sessions", table(1, [row("s1", "working")]));
  assert.equal(host.snapshot().sessions.length, 1);
  host.dispose();
  const failing = createHost({ ...fakePort(), follow: async () => { throw new Error("no events"); } });
  await failing.ready();
  failing.dispose();
});

/** One of every ask of the contract, read from its own file so a new one fails here until it is listed. */
const SAMPLES = {
  show: {}, hide: {}, resize: { width: 300, height: 100 }, "send-words": { text: "hi", to: { kind: "peika" } }, "open-session": { id: "s1" }, "open-settings": {},
  "set-permission": { modelId: "m", group: "see-screen", level: "allow" }, "set-driver": { id: "d", on: true }, "clear-marks": {}, undo: { entryId: "h1" },
  forget: { entryId: "h1" }, "stop-use": { light: "see", useId: "u" }, "set-light": { light: "see", on: false }, "stop-job": { id: "j" }, "pause-job": { id: "j", paused: true },
  "stop-everything": {}, "answer-question": { id: "q", choiceIds: ["c"] }, "shelf-take-drop": {}, "shelf-remove": { id: "x" }, "shelf-send": { id: "x", to: { kind: "next-words" } },
  "shelf-drag-out": { id: "x" }, "music-control": { action: "next" }, "start-timer": { minutes: 5 }, "stop-timer": { id: "t" }, "card-action": { id: "c" }, "go-on": { id: "c" },
  "choose-answerer": { modelId: "m" }, "keep-here": {}, "run-result": { id: "f" }, "voice-interrupt": {}, "voice-stop": {}, "voice-mute": { muted: true },
  "set-press-areas": { size: "bar", areas: [{ x: 0, y: 0, width: 10, height: 10 }] }, "set-dot-places": { places: { rest: { x: 1, y: 1 }, bar: { x: 1, y: 1 }, home: { x: 1, y: 1 } } },
  "set-quiet": { on: true }, "set-voice": { on: true }, "set-look": { id: "glass" }, "set-mode": { mode: "dark" }, "set-motion": { motion: "reduced" }, "set-bar-choice": { part: "music", mode: "never" },
  "set-pref": { pref: "shrinkAfter", value: 30 }, "set-hotkey": { id: "talk", combo: "Ctrl+Alt+T" }, "hide-for": { minutes: 60 }, "voice-send": {}, "stop-turn": {}, "show-request": { id: "r" },
  "open-chat": { id: "c" }, "new-chat": {}, "send-chat": { id: "c", text: "hi" }, "choose-chat-model": { id: "c", providerId: "p", modelId: "m" }, "choose-folder": { id: "c" }, "stop-chat": { id: "c" },
  "leave-chats": {}, "list-models": { providerId: "p" }, "delete-chat": { id: "c" }, "open-pull": { id: "p" }, "shelf-open": { id: "x" }, "shelf-undo-remove": {}, "capture-paste": {}, "capture-copy": {}, "capture-ask": {}, "capture-draw": {}, "capture-close": {},
  "set-field": { id: "chat.model", value: "x" }, "set-secret": { id: "chat.key.anthropic", value: "" }, "field-action": { id: "agents.claude.connect" },
};

test("every ask of the contract is answered with a reason in plain words, and none throws or hangs", async () => {
  const names = [...readFileSync(ROOT + "src/contract/asks.ts", "utf8").matchAll(/\btype: "([a-z-]+)"/g)].map((m) => m[1]);
  assert.ok(names.length >= 40, String(names.length));
  assert.deepEqual([...names].sort(), Object.keys(SAMPLES).sort());
  const { host } = await open({});
  for (const name of names) {
    const result = await Promise.race([host.ask({ type: name, ...SAMPLES[name] }), wait(500).then(() => "hung")]);
    assert.notEqual(result, "hung", name);
    // A timer is the one thing the host does with no port at all.
    if (name === "start-timer") {
      assert.equal(result.ok, true, name);
      continue;
    }
    assert.equal(result.ok, false, name);
    assert.ok(result.reason.length > 4 && result.reason.length <= 160, name);
    assert.ok(!/approval|kernel|hook|capabilit/i.test(result.reason), name);
  }
  for (const bad of [null, undefined, 5, "show", {}, { type: "nope" }, { type: "answer-request", id: "r", allow: true }, { type: "send-words" }, [], { type: "__proto__" }]) {
    const result = await host.ask(bad);
    assert.equal(result.ok, false);
    assert.ok(result.reason.length > 0);
  }
  assert.deepEqual(await host.find("anything"), { ok: false, reason: { text: "Searching is not built yet.", source: "peika" } });
  host.dispose();
});

test("the asks file has one case for every ask, and a closed default", () => {
  const source = readFileSync(ROOT + "src/host/asks.ts", "utf8");
  for (const name of Object.keys(SAMPLES)) assert.ok(source.includes(`case "${name}":`), name);
  assert.match(source, /default:\s*\n\s*return assertClosed\(ask\)/);
});

test("nothing runs at rest, and nothing is left after dispose", async () => {
  const port = fakePort({ sessions: table(1, [row("a", "working")]), requests: queue(1, []) });
  const host = createHost(port);
  await host.ready();
  assert.equal(port.follows, 2, "two events followed");
  assert.deepEqual(leaks.counts(), { timers: 0, intervals: 0, frames: 0, listeners: 0 });
  const stop = host.subscribe(() => {});
  host.streams.voiceLevel(() => {})();
  await host.ask({ type: "show" });
  assert.deepEqual(leaks.counts(), { timers: 0, intervals: 0, frames: 0, listeners: 0 });
  port.send("kernel-sessions", table(2, [row("a", "done")]));
  port.send("kernel-sessions", table(3, [row("a", "working")]));
  assert.equal(leaks.counts().timers, 1, "one timer while a change waits");
  host.dispose();
  assert.deepEqual(leaks.counts(), { timers: 0, intervals: 0, frames: 0, listeners: 0 });
  assert.equal(port.follows, 0);
  assert.equal(port.stopped, 2);
  host.dispose();
  stop();
  assert.equal(port.stopped, 2);
});

test("a dispose before the events are followed still lets go of them, and a disposed host takes nothing", async () => {
  const port = fakePort({ sessions: table(1, [row("a", "working")]) });
  const host = createHost(port);
  host.dispose();
  await host.ready();
  assert.equal(port.follows, 0);
  assert.equal(port.stopped, 2);
  assert.deepEqual(host.snapshot().sessions, []);
  let heard = 0;
  host.subscribe(() => { heard += 1; })();
  assert.equal(heard, 0);
  assert.deepEqual(leaks.counts(), { timers: 0, intervals: 0, frames: 0, listeners: 0 });
});

test("the real port reads the two commands and follows the two events of the bridge", async () => {
  const { calls } = await import("./tauri.mjs");
  const before = calls.length;
  const host = createHost(realPort());
  await host.ready();
  const names = calls.slice(before).map(([name]) => name);
  assert.ok(names.includes("kernel_sessions") && names.includes("kernel_requests"), names.join());
  emit("kernel-sessions", table(1, [row("s1", "working")]));
  emit("kernel-requests", queue(1, [req("r1")]));
  assert.equal(host.snapshot().sessions.length, 1);
  assert.equal(host.snapshot().requests.length, 1);
  host.dispose();
});

// ---- what the folders must not hold --------------------------------------------

const without = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const files = (dir, ext) => readdirSync(ROOT + dir).filter((name) => ext.test(name)).map((name) => join(ROOT, dir, name));
const APPROVAL = /approval_(?:decision|answer|decline)|approval_/;

test("the files of host/ and shell/ name none of the approval commands (read as text, with a sample first)", () => {
  assert.ok(APPROVAL.test('invoke("approval_decision")') && APPROVAL.test("approval_answer") && APPROVAL.test("approval_decline"), "the check sees a made-up sample");
  const sources = [...files("src/host", /\.ts$/), ...files("src/shell", /\.(?:ts|css|json)$/), ...files("dev", /^host-preview\./)];
  assert.ok(sources.length > 60, String(sources.length));
  for (const file of sources) {
    const text = readFileSync(file, "utf8");
    assert.ok(!APPROVAL.test(text), `${file} names an approval command`);
    assert.ok(!/\bapprovalDecision\b|\bapprovalAnswer\b|\bapprovalDecline\b/.test(text), `${file} names a bridge call that answers`);
  }
});

test("the files of host/ hold no markup writer, no network, no storage, no frame, no interval, and no any", () => {
  const BANNED = ["innerHTML", "outerHTML", "insertAdjacentHTML", "cssText", "localStorage", "sessionStorage", "fetch(", "eval(", "new Function", "requestAnimationFrame", "setInterval", "as any", ": any", "as unknown as"];
  for (const file of files("src/host", /\.ts$/)) {
    const code = without(readFileSync(file, "utf8"));
    for (const banned of BANNED) assert.ok(!code.includes(banned), `${file} has ${banned}`);
  }
});

const HOST_DIR = resolve(ROOT, "src/host");
const IMPORT = /(?:\bfrom\s+|\bimport\s*\(?\s*)["']([^"']+)["']/g;
/** Whether a file's import reaches src/host/, by where it resolves to. */
const reachesHost = (file, specifier) => {
  if (!specifier.startsWith(".")) return false;
  const target = resolve(dirname(file), specifier);
  return target === HOST_DIR || target.startsWith(HOST_DIR + sep);
};

test("shell/ never imports host/, and host/ imports only the contract, the bridge (with its diffs) and itself", () => {
  assert.deepEqual([...'import x from "../host/host"'.matchAll(IMPORT)].map((m) => m[1]), ["../host/host"], "the check sees a made-up sample");
  assert.ok(reachesHost(join(ROOT, "src/shell/bar.ts"), "../host/host") && reachesHost(join(ROOT, "src/shell/bar.ts"), "../host"), "and resolves a made-up import");
  assert.ok(!reachesHost(join(ROOT, "src/contract/index.ts"), "./host"), "the contract's own host.ts is not this folder");
  const shell = files("src/shell", /\.ts$/);
  assert.ok(shell.length > 50);
  for (const file of [...shell, ...files("src/contract", /\.ts$/)]) {
    for (const m of readFileSync(file, "utf8").matchAll(IMPORT)) assert.ok(!reachesHost(file, m[1]), `${file} imports ${m[1]}`);
  }
  for (const file of files("src/host", /\.ts$/)) {
    for (const m of readFileSync(file, "utf8").matchAll(IMPORT)) {
      assert.ok(m[1].startsWith("./") || m[1] === "../contract/index" || (["../core/bridge", "../core/diff"].includes(m[1]) && file.endsWith("real.ts")), `${file} imports ${m[1]}`);
    }
  }
});

test("nothing outside host/ imports host/ but the Plain start, its window, its voice and its settings rows", () => {
  const PLAIN = [join(ROOT, "src/boot-plain.ts"), join(ROOT, "src/plain-window.ts"), join(ROOT, "src/plain-voice.ts"), join(ROOT, "src/plain-settings.ts")];
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith(".ts") ? [join(dir, entry.name)] : []));
  const all = walk(ROOT + "src");
  assert.ok(all.length > 100);
  for (const file of all) {
    if (file.startsWith(HOST_DIR + sep) || PLAIN.includes(file)) continue;
    for (const m of readFileSync(file, "utf8").matchAll(IMPORT)) assert.ok(!reachesHost(file, m[1]), `${file} imports ${m[1]}`);
  }
});

test("the development page mounts the bar over the host with a fake port, and the page is in no bundle", () => {
  const page = readFileSync(ROOT + "dev/host-preview.ts", "utf8");
  assert.match(page, /mountBar\(/);
  assert.match(page, /createHost\(/);
  assert.ok(!/realPort/.test(page));
  assert.match(readFileSync(ROOT + "dev/host-preview.html", "utf8"), /host-preview\.ts/);
  assert.ok(!readFileSync(ROOT + "vite.config.ts", "utf8").includes("host-preview"));
});
