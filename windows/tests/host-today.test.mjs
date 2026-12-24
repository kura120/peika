// Home's Today card in the Plain theme's host: reviews waiting for you and the
// checks on your own pull requests, from what the GitHub integration already
// read. No address reaches the snapshot; the host opens a row's pull request.

import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_CARDS, readIsland } from "../src/contract/index.ts";
import { DEFAULT_SETTINGS } from "../src/core/state.ts";
import { createHost } from "../src/host/host.ts";
import { todayOf, hostToday } from "../src/host/today.ts";
import { plainGithub } from "../src/plain-github.ts";

const settle = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r));
};

const words = plainGithub().port.words();
const pr = (n, over = {}) => ({ id: `santi/koro#${n}`, title: `Change ${n}`, url: `https://github.com/santi/koro/pull/${n}`, repo: "santi/koro", number: n, ci: "success", updatedAt: `2026-12-22T10:${String(n % 60).padStart(2, "0")}:00Z`, ...over });
const facts = (toReview = [], myPRs = [], over = {}) => ({ connected: true, pulse: { toReview, myPRs }, ...over });
const read = (f, on = true, failed = false) => todayOf(f, on, failed, words);

test("reviews and failing or running checks; what needs you first, then the newest", () => {
  const { state, links } = read(facts([pr(1)], [pr(2, { ci: "pending" }), pr(3, { ci: "failure" }), pr(4), pr(5, { ci: "unknown" })]));
  assert.equal(state.feed.state, "live");
  assert.deepEqual(state.cards.map((c) => [c.kind, c.title.text, c.where.text, c.attention]), [
    ["build", "Change 3", "koro · checks failed", true],
    ["review", "Change 1", "koro · review requested", true],
    ["build", "Change 2", "koro · checks running", false],
  ]);
  assert.equal(state.cards[0].at, Date.UTC(2026, 11, 22, 10, 3));
  assert.deepEqual(state.cards[0].action, { label: { text: "Open", source: "peika" }, support: { ok: true } });
  assert.equal(state.cards[0].title.source, "outside");
  assert.equal(links.get(state.cards[0].id), "https://github.com/santi/koro/pull/3");
  assert.equal(JSON.stringify(state).includes("http"), false);
});

test("no more than the card holds, a long title is cut, and only a GitHub address is kept", () => {
  const long = "x".repeat(500);
  const many = read(facts(Array.from({ length: 30 }, (_, i) => pr(i + 1, { title: long }))));
  assert.equal(many.state.cards.length, MAX_CARDS);
  assert.ok(many.state.cards[0].title.text.length <= 200 && many.state.cards[0].title.text.endsWith("…"));
  assert.equal(new Set(many.state.cards.map((c) => c.id)).size, MAX_CARDS);
  assert.deepEqual(readIsland({ today: many.state }).today, many.state);
  const odd = read(facts([pr(1, { url: "file:///c:/x" })]));
  assert.equal(odd.state.cards[0].action, null);
  assert.equal(odd.links.size, 0);
  assert.equal(read(facts([{ nonsense: true }])).state.cards.length, 0);
});

test("says in plain words why there is nothing to show", () => {
  const why = (f, on, failed) => read(f, on, failed).state.feed.words.text;
  assert.equal(why(null, true), "Koro cannot show today yet.");
  assert.equal(why(facts(), false), "GitHub is off. Turn it on in Settings, under Integrations.");
  assert.equal(why({ connected: false, pulse: null }, true), "GitHub is not connected. Add a token in Settings, under Integrations.");
  assert.equal(why(facts([pr(1)]), true, true), "Koro could not read GitHub. Check the token in Settings, under Integrations.");
  assert.equal(why({ connected: true, pulse: null }, true), "Koro has not heard from GitHub yet.");
  assert.deepEqual(read(facts()).state, { feed: { state: "live" }, cards: [] });
});

const fake = (first = facts([pr(1)])) => {
  const f = { facts: first, follow: null, opened: null, urls: [], asked: 0 };
  f.port = {
    ...plainGithub().port,
    read: async () => f.facts,
    follow: async (h) => ((f.follow = h), () => (f.follow = null)),
    opened: (h) => ((f.opened = h), () => (f.opened = null)),
    refresh: () => (f.asked += 1),
    open: async (url) => void f.urls.push(url),
  };
  return f;
};
const settings = (on) => ({ ...DEFAULT_SETTINGS, activeIntegrations: on ? ["integration_github"] : [] });

test("follows GitHub's updates and the switch; opening Home asks only for stale data", async () => {
  const f = fake();
  const today = hostToday(f.port, () => undefined);
  today.settingsChanged(settings(true));
  await settle();
  assert.equal(today.state().cards.length, 1);
  assert.equal(f.asked, 0);
  f.opened();
  assert.equal(f.asked, 1);
  f.follow(true);
  await settle();
  assert.equal(today.state().feed.state, "unavailable");
  f.follow(false);
  await settle();
  assert.equal(today.state().cards.length, 1);
  today.settingsChanged(settings(false));
  assert.equal(today.state().feed.state, "unavailable");
  f.opened();
  assert.equal(f.asked, 1, "nothing is asked while GitHub is off");
  today.settingsChanged(settings(true));
  assert.equal(f.asked, 2, "switched back on, it asks at once");
  today.dispose();
  assert.equal(f.follow, null);
  assert.equal(f.opened, null);
});

test("the host shows the cards and opens one itself", async () => {
  const f = fake();
  const port = { sessions: async () => null, requests: async () => null, follow: async () => () => undefined, settings: { read: async () => settings(true), save: async () => undefined }, github: f.port };
  const host = createHost(port);
  await host.ready();
  await settle();
  const [card] = host.snapshot().today.cards;
  assert.deepEqual(await host.ask({ type: "card-action", id: card.id }), { ok: true });
  assert.deepEqual(f.urls, ["https://github.com/santi/koro/pull/1"]);
  assert.equal((await host.ask({ type: "card-action", id: "nope" })).ok, false);
  assert.equal(f.urls.length, 1);
  host.dispose();
});

test("the card's words are in every language", async () => {
  const { readFileSync } = await import("node:fs");
  const at = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  const strings = { ...JSON.parse(at("src/i18n/strings.json")).strings, ...JSON.parse(at("src/i18n/extra.json")).strings };
  const keys = [...at("src/plain-github.ts").matchAll(/\bt\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(keys.length, Object.keys(words).length);
  for (const key of keys) {
    assert.deepEqual(Object.keys(strings[key] ?? {}).sort(), ["ar", "bn", "es", "fr", "hi", "id", "pt-BR", "ru", "zh-Hans"], key);
  }
});
