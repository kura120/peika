// What happened in the Plain theme's host: the session history as rows, newest
// first, in plain sentences with no command, path or prompt in them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_HAPPENED, readIsland } from "../src/contract/index.ts";
import { createHost } from "../src/host/host.ts";
import { happenedItems, hostHappened } from "../src/host/happened.ts";
import { plainHappened } from "../src/plain-happened.ts";

const settle = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r));
};

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const S = NOW / 1000;

const turn = (over = {}) => ({ agent: "integration_claude", project: "coucou", start: S - 600, end: S - 300, filesChanged: 3, linesAdded: 10, linesRemoved: 2, commandsRun: 2, questions: 0, ...over });
const decision = (over = {}) => ({ agent: "agent_codex", date: S - 60, decision: "allow", ...over });
const facts = (turns = [turn()], decisions = [], prefs = {}) => ({ turns, decisions, prefs: { enabled: true, hideProjects: false, ...prefs } });

const words = plainHappened().port.words();
const names = plainHappened().port.agentName;
const rows = (f, now = NOW) => happenedItems(f, now, words, names);
const texts = (f) => rows(f).map((r) => r.text.text);

test("turns and decisions become sentences, newest first", () => {
  assert.deepEqual(texts(facts([turn()], [decision(), decision({ decision: "deny", date: S - 500, agent: "agent_gemini" })])), [
    "You approved a request from Codex.",
    "Claude Code finished work in coucou (files changed: 3, commands run: 2).",
    "You denied a request from Gemini CLI.",
  ]);
  const [first, second] = rows(facts([turn()], [decision()]));
  assert.equal(first.at, NOW - 60_000);
  assert.deepEqual([first.who.kind, second.who.kind, second.who.id, second.who.name.text], ["you", "agent", "integration_claude", "Claude Code"]);
  assert.deepEqual(second.undo, { state: "none", reason: { text: "Koro cannot undo this from here.", source: "peika" } });
  assert.notEqual(first.id, second.id);
});

test("only what happened is said: no counts of nothing, no empty project, an agent it does not know", () => {
  assert.deepEqual(texts(facts([turn({ filesChanged: 0, commandsRun: 0 })])), ["Claude Code finished work in coucou."]);
  assert.deepEqual(texts(facts([turn({ filesChanged: 0, project: "" })])), ["Claude Code finished work (commands run: 2)."]);
  assert.deepEqual(texts(facts([turn({ agent: "agent_new-thing", filesChanged: 0, commandsRun: 0 })])), ["An agent finished work in coucou."]);
});

test("hidden project names appear nowhere, and a name cannot fill another blank", () => {
  const hidden = rows(facts([turn()], [], { hideProjects: true }));
  assert.equal(JSON.stringify(hidden).includes("coucou"), false);
  assert.equal(hidden[0].text.text, "Claude Code finished work (files changed: 3, commands run: 2).");
  assert.equal(texts(facts([turn({ project: "{agent}{details}", filesChanged: 0, commandsRun: 0 })]))[0], "Claude Code finished work in {agent}{details}.");
  assert.equal(rows(facts([turn()]))[0].text.source, "outside");
});

test("the last day only, and no more than the card can hold", () => {
  assert.equal(rows(facts([turn({ end: S - 86_401, start: S - 90_000 })], [decision({ date: S - 86_401 })])).length, 0);
  const many = rows(facts(Array.from({ length: 80 }, (_, i) => turn({ end: S - i, start: S - 600 }))));
  assert.equal(many.length, MAX_HAPPENED);
  assert.equal(many[0].at, NOW);
  assert.equal(new Set(many.map((r) => r.id)).size, MAX_HAPPENED);
});

const fake = (first = facts()) => {
  const f = { facts: first, follow: null, opened: null, reads: 0 };
  f.port = {
    ...plainHappened().port,
    read: async () => ((f.reads += 1), f.facts),
    follow: async (h) => ((f.follow = h), () => (f.follow = null)),
    opened: (h) => ((f.opened = h), () => (f.opened = null)),
  };
  return f;
};

test("read at the start and again on each change; the contract reads it", async () => {
  const f = fake(facts([]));
  const told = [];
  const happened = hostHappened(f.port, () => NOW, (s) => told.push(s));
  await settle();
  assert.deepEqual(happened.state(), { feed: { state: "live" }, items: [] });
  f.facts = facts();
  f.follow();
  await settle();
  assert.equal(happened.state().items.length, 1);
  for (const s of told) assert.deepEqual(readIsland({ happened: s }).happened, s);
  happened.dispose();
  assert.equal(f.follow, null);
  assert.equal(f.opened, null);
});

test("history off says where to turn it on; an unreadable history says so", async () => {
  const f = fake(facts([turn()], [], { enabled: false }));
  const happened = hostHappened(f.port, () => NOW, () => undefined);
  await settle();
  assert.deepEqual(happened.state(), { feed: { state: "unavailable", words: { text: "Session history is off. Turn it on in Settings, under Agents.", source: "peika" } }, items: [] });
  f.facts = null;
  f.opened();
  await settle();
  assert.equal(happened.state().feed.words.text, "Koro cannot list what happened yet.");
  happened.dispose();
});

test("an opening of Home drops what is older than a day", async () => {
  const f = fake();
  let clock = NOW;
  const happened = hostHappened(f.port, () => clock, () => undefined);
  await settle();
  assert.equal(happened.state().items.length, 1);
  clock += 2 * 86_400_000;
  f.opened();
  await settle();
  assert.equal(happened.state().items.length, 0);
  happened.dispose();
});

test("the host puts it in the snapshot", async () => {
  const f = fake();
  const port = { sessions: async () => null, requests: async () => null, follow: async () => () => undefined, happened: f.port };
  const host = createHost(port, { now: () => NOW });
  await host.ready();
  await settle();
  assert.equal(host.snapshot().happened.items.length, 1);
  host.dispose();
});

test("the card's words are in every language", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  const { strings } = JSON.parse(read("src/i18n/extra.json"));
  const keys = [...read("src/plain-happened.ts").matchAll(/\bt\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(keys.length, Object.keys(words).length);
  for (const key of keys) {
    assert.deepEqual(Object.keys(strings[key] ?? {}).sort(), ["ar", "bn", "es", "fr", "hi", "id", "pt-BR", "ru", "zh-Hans"], key);
    const blanks = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const [lang, said] of Object.entries(strings[key])) assert.equal(blanks(said), blanks(key), `${lang}: ${key}`);
  }
});
