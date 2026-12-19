// What is typed in the bar, sent to the chat by the host (src/host/chat.ts):
// the question, its answer, Stop, the saved conversations and who answers. A
// fake chat stands in for the app; nothing is sent anywhere.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { MAX_ANSWER, MAX_CONVERSATIONS, readIsland } from "../src/contract/index.ts";
import { PROVIDERS, urlExposure } from "../src/core/providers.ts";
import { DEFAULT_SETTINGS } from "../src/core/state.ts";
import { ANSWERERS, answererOf, conversationRows } from "../src/host/chat.ts";
import { createHost } from "../src/host/host.ts";
import { readOf, withChange } from "../src/host/real.ts";
import { watchLeaks } from "./leaks.mjs";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => { for (let at = 0; at < 6; at += 1) await tick(); };

let leaks;
beforeEach(() => { leaks = watchLeaks(); });
afterEach(() => { leaks.clear(); leaks.restore(); });

const SAVED = { id: "a1", title: "Fares", provider: "claudecode", model: "claude-opus-5-5", dir: "C:/dev/web", turns: [{ role: "user", content: "How much?" }, { role: "assistant", content: "Two\npounds." }] };
const ROWS = [
  { id: "a1", title: "Fares", provider: "claudecode", dir: "C:/dev/web", updated: 100 },
  { id: "claude:b2", title: "Pages", provider: "claudecode", dir: "", updated: 200, external: true },
];

const CHANGE = { path: "C:\\dev\\web\\src\\a.ts", add: 1, del: 1, isNew: false, rows: [{ sign: "-", line: 1, text: "one" }, { sign: "+", line: 1, text: "two" }], cut: false };
const FACTS = {
  session: "b2",
  branch: "feat/x",
  model: "claude-opus-5-5",
  startedAt: 900_000,
  steps: [
    { id: "t1", tool: "Edit", what: CHANGE.path, at: 950_000, ended: 951_000, failed: false },
    { id: "t2", tool: "Bash", what: "npm test", at: 960_000, ended: 962_100, failed: false },
    { id: "t3", tool: "mcp__docs__look_up", what: "", at: 970_000, ended: null, failed: false },
  ],
  changes: [{ ...CHANGE, step: "t1" }, { ...CHANGE, step: "t1" }],
};

async function open({ settings = {}, rows = ROWS, click = true, broken = false, sessions = null, facts = null, picks = null } = {}) {
  const handlers = new Map();
  const did = [];
  const kept = { now: structuredClone({ ...DEFAULT_SETTINGS, ...settings }) };
  const waits = [];
  const clock = { at: 1_000_000 };
  const list = { now: rows };
  const saved = structuredClone(SAVED);
  const live = { tell: null };
  const port = {
    sessions: async () => sessions,
    requests: async () => null,
    follow: async (event, handler) => (handlers.set(event, handler), () => handlers.delete(event)),
    settings: {
      read: async () => structuredClone(kept.now),
      save: async (change) => { if (!broken) kept.now = withChange(kept.now, change); },
    },
    chat: {
      send: (text) => (did.push(["send", text]), new Promise((resolve, reject) => waits.push({
        answer: (words, conversationId = null) => {
          saved.turns.push({ role: "user", content: text }, { role: "assistant", content: words });
          resolve({ text: words, conversationId });
        },
        fail: (why) => reject(new Error(why)),
      }))),
      stop: async () => void did.push(["stop"]),
      reset: async () => void did.push(["reset"]),
      conversations: async () => (did.push(["list"]), list.now),
      read: async (id) => {
        did.push(["read", id]);
        if (id === "claude:b2") throw new Error("This conversation is gone.");
        return { ...structuredClone(saved), facts };
      },
      open: async (id) => (did.push(["open", id]), structuredClone(saved)),
      live: async (handler) => ((live.tell = handler), () => void (live.tell = null)),
      remove: async (id) => (did.push(["remove", id]), void (list.now = list.now.filter((one) => one.id !== id))),
      models: async (provider) => {
        did.push(["models", provider]);
        if (provider === "openai") throw new Error("No API key.");
        return [{ id: "claude-opus-5-5", label: "Opus 5.5" }, { id: "org/other", label: "Other" }];
      },
      pulls: async (id) => (did.push(["pulls", id]), { remote: [{ number: 4, title: "Pages", branch: "feat/x", url: "https://example.com/4", draft: true }], local: [{ branch: "fix/y", pushed: false, current: true }] }),
      pickFolder: async () => picks,
      openSession: async (session, dir) => (did.push(["window", session, dir]), true),
      openUrl: async (url) => void did.push(["url", url]),
      confirm: async (title, change, action) => (did.push(["confirm", title, change, action]), click),
    },
  };
  const host = createHost(port, { now: () => (clock.at += 1000) });
  await host.ready();
  await settle();
  const sent = () => did.filter(([what]) => what === "send");
  return { host, did, sent, kept, waits, list, live, say: (text) => host.ask({ type: "send-words", text, to: { kind: "peika" } }), send: (event, payload) => handlers.get(event)?.(payload) };
}

const contractHolds = (snap) => {
  const read = readIsland(snap);
  for (const name of ["line", "conversations", "turn", "chats", "details"]) assert.deepEqual(read[name], snap[name], name);
};

test("at rest nothing is sent: the areas are fed, and no timer runs", async () => {
  const { host, sent } = await open();
  const snap = host.snapshot();
  assert.equal(sent().length, 0);
  for (const name of ["line", "conversations", "turn"]) assert.equal(snap[name].feed.state, "live", name);
  assert.deepEqual(snap.conversations.items.map((one) => [one.id, one.held, one.updatedAt]), [["claude:b2", "agent-app", 200_000], ["a1", "peika", 100_000]]);
  assert.deepEqual([snap.turn.id, snap.answer], [null, null]);
  contractHolds(snap);
  assert.deepEqual(leaks.counts(), { timers: 0, intervals: 0, frames: 0, listeners: 0 });
  host.dispose();
});

test("a question goes once, as typed; the turn works, then holds the answer", async () => {
  const { host, sent, waits, say } = await open();
  const heard = new Set();
  host.subscribe((change) => Object.keys(change).forEach((key) => heard.add(key)));
  assert.deepEqual(await say("  What now?  "), { ok: true });
  assert.deepEqual(sent(), [["send", "What now?"]]);
  let { turn } = host.snapshot();
  assert.deepEqual([turn.said.text.text, turn.said.by, turn.steps[0].state, turn.answer, turn.goesTo.name.text], ["What now?", "typed", "working", null, "Anthropic"]);
  contractHolds(host.snapshot());
  assert.equal((await say("And this?")).ok, false, "one at a time");
  assert.equal(sent().length, 1);
  waits[0].answer("Two things:\n- one\n- two");
  await settle();
  turn = host.snapshot().turn;
  assert.equal(turn.answer.text.text, "Two things:\n- one\n- two");
  assert.equal(turn.answer.text.source, "outside");
  assert.equal(turn.steps[0].state, "done");
  assert.deepEqual(host.snapshot().answer, { id: turn.id, question: "What now?", text: "Two things:\n- one\n- two" });
  contractHolds(host.snapshot());
  assert.ok(heard.has("turn") && heard.has("answer"));
  const first = turn.id;
  assert.equal((await say("Next")).ok, true);
  assert.notEqual(host.snapshot().turn.id, first, "a new turn");
  host.dispose();
});

test("nothing to say, or an agent to say it to, sends nothing", async () => {
  const { host, sent, say } = await open();
  assert.equal((await say("   ")).ok, false);
  assert.equal((await host.ask({ type: "send-words", text: "hi", to: { kind: "session", id: "s1" } })).ok, false);
  assert.equal(sent().length, 0);
  host.dispose();
});

test("a long answer is cut at the contract's length, and says so", async () => {
  const { host, waits, say } = await open();
  await say("Tell me all");
  waits[0].answer("x".repeat(MAX_ANSWER - 2) + "\u{1F600}" + "y".repeat(900));
  await settle();
  const { answer } = host.snapshot().turn;
  assert.ok(answer.text.text.length <= MAX_ANSWER && answer.text.text.endsWith("x…"), "never half a character");
  assert.match(answer.line.text, /the start of it/);
  contractHolds(host.snapshot());
  host.dispose();
});

test("a failure says why; a click that was not given leaves nothing", async () => {
  const { host, waits, say } = await open();
  await say("One");
  waits[0].fail("No API key — add it in Settings.");
  await settle();
  const { turn, answer } = host.snapshot();
  assert.deepEqual([turn.steps[0].state, turn.answer.text.text, answer], ["failed", "No API key — add it in Settings.", null]);
  await say("Two");
  waits[1].fail("not confirmed");
  await settle();
  assert.equal(host.snapshot().turn.id, null);
  host.dispose();
});

test("Stop ends a Claude Code answer for real; another's answer is let go of and not shown", async () => {
  const code = await open({ settings: { chatProvider: "claudecode" } });
  assert.equal((await code.host.ask({ type: "stop-turn" })).ok, false, "nothing to stop");
  await code.say("Work");
  assert.equal(code.host.snapshot().turn.goesTo.kind, "agent");
  assert.deepEqual(await code.host.ask({ type: "stop-turn" }), { ok: true });
  assert.ok(code.did.some(([what]) => what === "stop"));
  assert.equal(code.host.snapshot().turn.id, null);
  assert.equal((await code.say("Again")).ok, false, "it is still stopping");
  code.waits[0].fail("Stopped.");
  await settle();
  assert.equal(code.host.snapshot().turn.id, null, "and says nothing more");
  assert.equal((await code.say("Again")).ok, true);
  code.host.dispose();

  const other = await open();
  await other.say("Slow");
  await other.host.ask({ type: "stop-turn" });
  assert.ok(!other.did.some(([what]) => what === "stop"));
  assert.equal((await other.say("Next")).ok, true);
  other.waits[0].answer("Too late");
  await settle();
  assert.deepEqual([other.host.snapshot().turn.answer, other.host.snapshot().answer], [null, null]);
  assert.equal((await other.say("Third")).ok, false, "the second still runs");
  other.host.dispose();
});

test("Go on opens the conversation with who it was with, where it worked, and shows its last answer", async () => {
  const { host, did, kept, sent } = await open();
  assert.deepEqual(await host.ask({ type: "go-on", id: "a1" }), { ok: true }, "online to online: no click");
  assert.deepEqual([kept.now.chatProvider, kept.now.chatModels.claudecode, kept.now.claudeCodeDir], ["claudecode", "claude-opus-5-5", "C:/dev/web"]);
  assert.equal(kept.now.model, DEFAULT_SETTINGS.model);
  assert.ok(!did.some(([what]) => what === "confirm"));
  const snap = host.snapshot();
  assert.deepEqual([snap.line.answerer.id, snap.turn.said.text.text, snap.turn.answer.text.text], ["claudecode", "How much?", "Two\npounds."]);
  assert.equal(sent().length, 0, "opening sends nothing");
  contractHolds(snap);
  assert.equal((await host.ask({ type: "go-on", id: "nope" })).ok, false);
  host.dispose();
});

test("Chats lists the saved conversations by folder; opening one only reads it", async () => {
  const { host, did, sent, kept } = await open();
  let { chats } = host.snapshot();
  assert.equal(chats.feed.state, "live");
  assert.deepEqual(chats.items.map((c) => [c.id, c.parts.length, c.owner]), [["claude:b2", 0, "unknown"], ["a1", 0, "peika"]]);
  assert.deepEqual(chats.folders.map((f) => [f.name.text, f.where.text]), [["web", "C:/dev/web"]]);
  assert.deepEqual([chats.items[0].folderId, chats.items[1].folderId], [null, chats.folders[0].id]);
  contractHolds(host.snapshot());
  const before = structuredClone(kept.now);
  assert.deepEqual(await host.ask({ type: "open-chat", id: "a1" }), { ok: true });
  chats = host.snapshot().chats;
  assert.deepEqual(chats.items[1].parts.map((p) => [p.kind, p.text.text, p.text.source]), [["user", "How much?", "outside"], ["agent", "Two\npounds.", "outside"]]);
  assert.ok(!did.some(([what]) => ["open", "reset", "confirm"].includes(what)) && sent().length === 0);
  assert.deepEqual(kept.now, before, "who answers stays");
  assert.deepEqual(await host.ask({ type: "open-chat", id: "claude:b2" }), { ok: false, reason: "This conversation is gone." });
  assert.equal((await host.ask({ type: "open-chat", id: "nope" })).ok, false);
  contractHolds(host.snapshot());
  host.dispose();
});

test("a question typed in Chats goes on in that conversation, shows there and not over the bar", async () => {
  const { host, did, sent, waits, say } = await open();
  await host.ask({ type: "open-chat", id: "a1" });
  assert.equal((await host.ask({ type: "send-chat", id: "a1", text: "  " })).ok, false);
  assert.equal(sent().length, 0);
  assert.deepEqual(await host.ask({ type: "send-chat", id: "a1", text: "And two?" }), { ok: true });
  assert.deepEqual(did.filter(([what]) => what === "open" || what === "send"), [["open", "a1"], ["send", "And two?"]], "opened first, then sent");
  const row = () => host.snapshot().chats.items.find((c) => c.id === "a1");
  assert.deepEqual([row().busy, row().parts.at(-2).text.text, row().parts.at(-1).streaming], [true, "And two?", true]);
  assert.equal(host.snapshot().turn.id, null);
  contractHolds(host.snapshot());
  assert.equal((await say("Meanwhile")).ok, false, "one at a time, wherever it is asked");
  assert.equal((await host.ask({ type: "stop-turn" })).ok, false, "the bar's Stop is not this one's");
  waits[0].answer("Four.");
  await settle();
  assert.deepEqual([row().busy, row().parts.length, row().parts.at(-1).text.text], [false, 4, "Four."]);
  contractHolds(host.snapshot());
  await host.ask({ type: "send-chat", id: "a1", text: "Five?" });
  waits[1].fail("No API key.");
  await settle();
  assert.deepEqual([row().parts.at(-1).who.text, row().parts.at(-1).text.text], ["Peika", "No API key."], "a failure is Peika's line");
  await host.ask({ type: "send-chat", id: "a1", text: "Six?" });
  assert.deepEqual(await host.ask({ type: "stop-chat", id: "a1" }), { ok: true });
  assert.ok(did.some(([what]) => what === "stop"));
  assert.deepEqual([row().busy, row().parts.at(-1).text.text], [false, "Six?"]);
  waits[2].answer("Late");
  await settle();
  assert.equal(row().parts.at(-1).text.text, "Six?", "a stopped answer is not shown");
  host.dispose();
});

test("from this computer, a question in an online conversation waits for the click, and without it nothing goes", async () => {
  for (const click of [true, false]) {
    const { host, sent } = await open({ settings: { chatProvider: "ollama" }, click });
    assert.deepEqual(await host.ask({ type: "send-chat", id: "a1", text: "Hello" }), { ok: true, waitingForClick: true });
    await settle();
    assert.equal(sent().length, click ? 1 : 0);
    host.dispose();
  }
});

test("from this computer to an online one, Go on waits for the click, and without it nothing opens", async () => {
  for (const click of [true, false]) {
    const { host, did, kept } = await open({ settings: { chatProvider: "ollama" }, click });
    assert.deepEqual(await host.ask({ type: "go-on", id: "a1" }), { ok: true, waitingForClick: true });
    await settle();
    const asked = did.find(([what]) => what === "confirm");
    assert.match(asked[2], /Fares.*Claude Code, online/);
    assert.equal(did.some(([what]) => what === "open"), click);
    assert.equal(kept.now.chatProvider, click ? "claudecode" : "ollama");
    host.dispose();
  }
});

test("when who answers cannot be kept, the conversation does not go on with another one", async () => {
  const { host, did } = await open({ broken: true });
  assert.equal((await host.ask({ type: "go-on", id: "a1" })).ok, false);
  assert.deepEqual(did.at(-1), ["reset"]);
  assert.equal(host.snapshot().turn.id, null);
  host.dispose();
});

test("New chat starts over, but not while one answers", async () => {
  const { host, did, waits, say } = await open();
  await say("One");
  assert.equal((await host.ask({ type: "new-chat" })).ok, false);
  waits[0].answer("Yes");
  await settle();
  assert.deepEqual(await host.ask({ type: "new-chat" }), { ok: true });
  assert.ok(did.some(([what]) => what === "reset"));
  assert.deepEqual([host.snapshot().answer, host.snapshot().turn.id], [null, null]);
  host.dispose();
});

test("who answers: the same names as the app's own table, and where they are", async () => {
  assert.deepEqual(Object.keys(ANSWERERS).sort(), PROVIDERS.map((one) => one.id).sort());
  for (const one of PROVIDERS) assert.deepEqual([ANSWERERS[one.id].name, ANSWERERS[one.id].url ?? null], [one.name, one.urlField], one.id);
  const place = (settings) => answererOf(settings)?.place;
  for (const url of ["", "http://localhost:11434", "127.0.0.1:1234", "http://[::1]:8000", "https://models.example.com", "http://192.168.1.9:1234", "0.0.0.0"]) {
    assert.equal(place({ chatProvider: "custom", customUrl: url }), urlExposure(url) === "local" ? "this-computer" : "online", url);
  }
  assert.equal(place({ chatProvider: "openai" }), "online");
  assert.equal(place({ chatProvider: "ollama", chatModels: { ollama: "qwen3:8b" } }), "this-computer");
  assert.equal(place({ chatProvider: "ollama", chatModels: { ollama: "gpt-oss:120b-cloud" } }), "online");
  for (const odd of [null, {}, { chatProvider: 5 }, { chatProvider: "nobody" }, { chatProvider: "toString" }]) assert.equal(answererOf(odd), null);
  const { host, kept, send } = await open();
  send("settings-changed", { ...kept.now, chatProvider: "ollama" });
  assert.deepEqual([host.snapshot().line.answerer.id, host.snapshot().line.answerer.place], ["ollama", "this-computer"]);
  host.dispose();
});

test("odd rows are left out, and the list is bounded", () => {
  assert.deepEqual(conversationRows(null), []);
  assert.deepEqual(conversationRows([null, {}, { id: "a b", title: "x" }, { id: "ok" }]), []);
  assert.equal(conversationRows(Array.from({ length: 40 }, (_, at) => ({ id: `c${at}`, title: "t", provider: "claudecode", updated: at }))).length, MAX_CONVERSATIONS);
});

test("a host let go while an answer is on its way tells nothing more", async () => {
  const { host, waits, say } = await open();
  await say("One");
  const before = host.snapshot();
  host.dispose();
  waits[0].answer("Late");
  await settle();
  assert.equal(host.snapshot(), before);
  assert.equal((await say("Two")).ok, false);
  assert.deepEqual(leaks.counts(), { timers: 0, intervals: 0, frames: 0, listeners: 0 });
});

test("the conversation on show has its session: branch, model, steps and files, and its folder's pull requests", async () => {
  const { host, did, send } = await open({ facts: FACTS, rows: [{ ...ROWS[0], session: "b2" }, { id: "claude:c3", title: "App", provider: "claudecode", dir: "", updated: 5, external: true, session: "c3", entry: "claude-desktop" }, { id: "claude:d4", title: "Cli", provider: "claudecode", dir: "", updated: 4, external: true, session: "d4", entry: "cli" }] });
  assert.deepEqual(host.snapshot().chats.items.map((c) => c.owner), ["peika", "app", "terminal"]);
  assert.deepEqual(host.snapshot().details.items, []);
  await host.ask({ type: "open-chat", id: "a1" });
  await settle();
  contractHolds(host.snapshot());
  const { chats, details } = host.snapshot();
  const [one] = details.items;
  assert.deepEqual([one.sessionId, one.folder.text, one.branch.text, one.model.text, one.startedAt], ["a1", "web", "feat/x", "Opus 5.5", 900_000]);
  assert.deepEqual(one.parts.map((p) => [p.label.text, p.result?.text ?? null, p.live]), [["Edited src/a.ts", "+2 −2", false], ["npm test", "2.1 s", false], ["Used look up", null, false]]);
  assert.deepEqual(one.touched.map((f) => [f.file.text, f.add, f.del, f.diff.length]), [["src/a.ts", 2, 2, 4]], "a file is there once");
  assert.equal(chats.items[0].branch.text, "feat/x");
  assert.deepEqual(chats.pulls.map((p) => [p.n, p.state, p.branch.text]), [[4, "draft", "feat/x"], [null, "local", "fix/y"]]);
  assert.deepEqual(await host.ask({ type: "open-pull", id: chats.pulls[0].id }), { ok: true });
  assert.deepEqual(did.at(-1), ["url", "https://example.com/4"]);
  assert.equal((await host.ask({ type: "open-pull", id: chats.pulls[1].id })).ok, false);
  await host.ask({ type: "open-chat", id: "a1" });
  assert.equal(did.filter(([what]) => what === "pulls").length, 1, "asked once, not at each look");

  // It runs in its own window now: it is read again by what its session says, and takes no question meanwhile.
  const reads = () => did.filter(([what]) => what === "read").length;
  const before = reads();
  const row = (state) => ({ id: "claude-code:b2", title: "web", agent: { id: "claude-code", name: "Claude Code", color: "#D97757" }, state });
  send("kernel-sessions", { version: 1, revision: 1, sessions: [row("working")] });
  await settle();
  assert.equal(reads(), before + 1);
  const now = host.snapshot();
  assert.deepEqual([now.chats.items[0].sessionId, now.details.items[0].sessionId, now.details.items[0].parts.at(-1).live], ["claude-code:b2", "claude-code:b2", true]);
  assert.equal((await host.ask({ type: "send-chat", id: "a1", text: "Hi" })).ok, false);
  assert.deepEqual(await host.ask({ type: "open-session", id: "claude-code:b2" }), { ok: true });
  assert.deepEqual(did.at(-1), ["window", "b2", "C:/dev/web"]);
  await host.ask({ type: "leave-chats" });
  send("kernel-sessions", { version: 1, revision: 2, sessions: [row("done")] });
  await settle();
  assert.equal(reads(), before + 1, "nothing is read once Chats is closed");
  assert.equal(host.snapshot().chats.items[0].sessionId, null, "Peika's own chat is free again");
  host.dispose();
});

test("a new chat: who, which folder and how, then its answer as it is written, and one row once it is saved", async () => {
  const { host, did, sent, kept, waits, list, live } = await open({ picks: "C:/dev/new" });
  assert.deepEqual(await host.ask({ type: "new-chat" }), { ok: true });
  const fresh = () => host.snapshot().chats.items.find((c) => c.id.startsWith("new-"));
  const id = fresh().id;
  assert.deepEqual([fresh().title.source, fresh().providerId], ["peika", "anthropic"]);
  assert.deepEqual(await host.ask({ type: "list-models", providerId: "claudecode" }), { ok: true });
  await host.ask({ type: "list-models", providerId: "openai" });
  contractHolds(host.snapshot());
  const provider = (which) => host.snapshot().chats.providers.find((p) => p.id === which);
  assert.deepEqual(provider("claudecode").models.map((m) => m.id), ["claude-opus-5-5", "org:other"]);
  assert.equal(provider("openai").note.text, "No API key.");
  assert.ok(!provider("custom"), "a server without an address is not offered");

  await host.ask({ type: "choose-chat-model", id, providerId: "claudecode", modelId: "org:other" });
  assert.deepEqual([kept.now.chatProvider, kept.now.chatModels.claudecode], ["claudecode", "org/other"], "saved under its own name");
  await host.ask({ type: "choose-folder", id });
  assert.equal(kept.now.claudeCodeDir, "C:/dev/new");
  await host.ask({ type: "choose-chat-model", id, providerId: "claudecode", modelId: "org:other", effort: "high", mode: "accept-edits" });
  assert.deepEqual([kept.now.claudeCodeEffort, kept.now.claudeCodeMode], ["high", "acceptEdits"]);
  assert.deepEqual([fresh().claude.effort, fresh().claude.mode], ["high", "accept-edits"]);
  await host.ask({ type: "choose-folder", id, folderId: "none" });
  assert.equal(kept.now.claudeCodeDir, "");
  assert.equal(sent().length, 0, "choosing sends nothing");

  assert.deepEqual(await host.ask({ type: "send-chat", id, text: "Make it" }), { ok: true });
  await settle();
  live.tell({ text: "Ma" });
  live.tell({ change: CHANGE });
  assert.deepEqual([fresh().title.text, fresh().parts.at(-1).text.text, fresh().parts.at(-1).streaming, fresh().parts.at(-1).edits.length], ["Make it", "Ma", true, 1]);
  contractHolds(host.snapshot());
  list.now = [{ id: "z9", title: "Make it", provider: "claudecode", dir: "", updated: 900 }, ...list.now];
  waits[0].answer("Made.", "z9");
  await settle();
  assert.equal(live.tell, null, "no longer followed");
  assert.equal(host.snapshot().chats.items.length, 3, "one row for it");
  assert.deepEqual([fresh().id, fresh().busy, fresh().parts.at(-1).streaming], [id, false, false], "it keeps its place");
  assert.deepEqual(await host.ask({ type: "open-chat", id }), { ok: true });
  assert.deepEqual(did.filter(([what]) => what === "read").at(-1), ["read", "z9"], "read under the id it was saved with");
  assert.deepEqual(leaks.counts(), { timers: 0, intervals: 0, frames: 0, listeners: 0 });
  host.dispose();
});

test("a new chat moves from this computer to an online one only with the click", async () => {
  for (const click of [true, false]) {
    const { host, kept } = await open({ settings: { chatProvider: "ollama" }, click });
    await host.ask({ type: "new-chat" });
    await host.ask({ type: "list-models", providerId: "anthropic" });
    const id = host.snapshot().chats.items.find((c) => c.id.startsWith("new-")).id;
    assert.deepEqual(await host.ask({ type: "choose-chat-model", id, providerId: "anthropic", modelId: "claude-opus-5-5" }), { ok: true, waitingForClick: true });
    await settle();
    assert.equal(kept.now.chatProvider, click ? "anthropic" : "ollama");
    host.dispose();
  }
});

test("Peika's own chat can be deleted; Claude Code's cannot", async () => {
  const { host, did } = await open();
  assert.equal((await host.ask({ type: "delete-chat", id: "claude:b2" })).ok, false);
  assert.ok(!did.some(([what]) => what === "remove"));
  assert.deepEqual(await host.ask({ type: "delete-chat", id: "a1" }), { ok: true });
  assert.deepEqual(did.filter(([what]) => what === "remove"), [["remove", "a1"]]);
  assert.deepEqual(host.snapshot().chats.items.map((c) => c.id), ["claude:b2"]);
  host.dispose();
});

test("a saved conversation keeps who it is with, and may take another of their models", async () => {
  const { host, kept, did } = await open();
  await host.ask({ type: "list-models", providerId: "claudecode" });
  assert.equal((await host.ask({ type: "choose-chat-model", id: "a1", providerId: "anthropic", modelId: "x" })).ok, false);
  assert.deepEqual(await host.ask({ type: "choose-chat-model", id: "a1", providerId: "claudecode", modelId: "org:other" }), { ok: true });
  assert.equal(host.snapshot().chats.items.find((c) => c.id === "a1").model.name.text, "Other");
  assert.equal(kept.now.chatModels.claudecode, DEFAULT_SETTINGS.chatModels.claudecode, "nothing is saved until a question goes");
  assert.equal((await host.ask({ type: "choose-folder", id: "a1", folderId: "none" })).ok, false);
  await host.ask({ type: "send-chat", id: "a1", text: "Go" });
  assert.equal(kept.now.chatModels.claudecode, "org/other");
  assert.ok(did.some(([what]) => what === "send"));
  host.dispose();
});

test("a conversation from Rust: its edits become diffs, its times numbers, and no session is none", () => {
  const raw = { id: "a", title: "T", provider: "claudecode", model: "", dir: "C:/w", updated: 1, turns: [{ role: "user", content: "x" }, { role: "assistant", content: "y", edits: [{ tool: "Write", input: { file_path: "C:/w/a.txt", content: "one\ntwo" } }] }] };
  assert.equal(readOf({ ...raw, detail: null }).facts, null);
  const read = readOf({ ...raw, detail: { session: "s", branch: "main", model: "m", started: "2026-12-19T10:00:00.000Z", steps: [{ id: "t", tool: "Write", what: "C:/w/a.txt", at: "2026-12-19T10:00:01.000Z", ended: "", failed: false }], files: [{ tool: "Edit", input: { file_path: "C:/w/a.txt", old_string: "one", new_string: "1" }, step: "t" }] } });
  const [made] = read.turns[1].changes;
  assert.deepEqual([made.path, made.add, made.del], ["C:/w/a.txt", 2, 0]);
  assert.deepEqual([read.facts.startedAt, read.facts.steps[0].ended], [Date.parse("2026-12-19T10:00:00.000Z"), null]);
  assert.deepEqual([read.facts.changes[0].step, read.facts.changes[0].add, read.facts.changes[0].del], ["t", 1, 1]);
});
