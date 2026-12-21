// The fourth addition to the contract (src/contract/): the `prefs` area
// (auto-shrink, the status chip, until when Peika is hidden), the asks
// `set-pref` and `hide-for`, and the `cursor` stream. Plain Node, no DOM.

import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_CURSOR_PER_SECOND, MAX_HIDE_MINUTES, SHRINK_CHOICES, createStandIn, readAsk, readCursor, readIsland, unavailable } from "../src/contract/index.ts";
import { readPrefs } from "../src/contract/check.ts";
import { sample } from "../src/contract/sample.ts";

const NOW = 1_700_000_000_000;
const LIVE = { state: "live" };

test("prefs are read by known keys, and anything Peika does not offer falls back", () => {
  assert.deepEqual(readPrefs(sample().prefs), sample().prefs);
  assert.deepEqual([sample().prefs.shrinkAfter, sample().prefs.statusChip, sample().prefs.hiddenUntil, sample().prefs.foldAfter], [60, "always", null, 6]);
  assert.deepEqual(SHRINK_CHOICES, [0, 30, 60, 300]);
  for (const shrinkAfter of SHRINK_CHOICES) assert.equal(readPrefs({ feed: LIVE, shrinkAfter }).shrinkAfter, shrinkAfter);
  for (const shrinkAfter of [45, -1, 1e9, Number.NaN, "60", null]) assert.equal(readPrefs({ feed: LIVE, shrinkAfter }).shrinkAfter, 0, String(shrinkAfter));
  for (const statusChip of ["always", "busy", "never"]) assert.equal(readPrefs({ feed: LIVE, statusChip }).statusChip, statusChip);
  assert.equal(readPrefs({ feed: LIVE, statusChip: "sometimes" }).statusChip, "unknown");
  assert.equal(readPrefs({ feed: LIVE, hiddenUntil: NOW }).hiddenUntil, NOW);
  for (const hiddenUntil of [0, -5, Number.POSITIVE_INFINITY, "soon"]) assert.equal(readPrefs({ feed: LIVE, hiddenUntil }).hiddenUntil, null);
  const off = readPrefs({ feed: { state: "unavailable", words: { text: "Not yet.", source: "peika" } }, shrinkAfter: 30, hiddenUntil: NOW });
  assert.deepEqual([off.shrinkAfter, off.statusChip, off.hiddenUntil], [0, "unknown", null]);
  for (const hostile of [null, 5, [], new Proxy({}, { get() { throw new Error("no"); } })]) assert.equal(readPrefs(hostile).feed.state, "unavailable");
  assert.deepEqual(readIsland(sample()).prefs, sample().prefs);
});

test("set-pref and hide-for are read in their good shapes only", () => {
  assert.deepEqual(readAsk({ type: "set-pref", pref: "shrinkAfter", value: 300, token: "x" }), { type: "set-pref", pref: "shrinkAfter", value: 300 });
  assert.deepEqual(readAsk({ type: "set-pref", pref: "statusChip", value: "busy" }), { type: "set-pref", pref: "statusChip", value: "busy" });
  assert.deepEqual(readAsk({ type: "hide-for", minutes: 60 }), { type: "hide-for", minutes: 60 });
  assert.deepEqual(readAsk({ type: "hide-for", minutes: 0 }), { type: "hide-for", minutes: 0 });
  assert.deepEqual(readAsk({ type: "hide-for", minutes: MAX_HIDE_MINUTES }), { type: "hide-for", minutes: MAX_HIDE_MINUTES });
  const bad = [
    { type: "set-pref", pref: "shrinkAfter", value: 45 },
    { type: "set-pref", pref: "shrinkAfter", value: "60" },
    { type: "set-pref", pref: "statusChip", value: "sometimes" },
    { type: "set-pref", pref: "look", value: "glass" },
    { type: "set-pref" },
    { type: "hide-for", minutes: -1 },
    { type: "hide-for", minutes: 1.5 },
    { type: "hide-for", minutes: MAX_HIDE_MINUTES + 1 },
    { type: "hide-for" },
  ];
  for (const one of bad) assert.equal(readAsk(one), null, JSON.stringify(one));
});

test("the stand-in keeps the prefs and the hiding time, and says why when prefs are not fed", async () => {
  const host = createStandIn({ now: () => NOW });
  assert.deepEqual(await host.ask({ type: "set-pref", pref: "shrinkAfter", value: 30 }), { ok: true });
  assert.equal(host.snapshot().prefs.shrinkAfter, 30);
  assert.deepEqual(await host.ask({ type: "set-pref", pref: "statusChip", value: "never" }), { ok: true });
  assert.equal(host.snapshot().prefs.statusChip, "never");
  assert.deepEqual(await host.ask({ type: "hide-for", minutes: 60 }), { ok: true });
  assert.equal(host.snapshot().prefs.hiddenUntil, NOW + 3_600_000);
  assert.deepEqual(await host.ask({ type: "hide-for", minutes: 0 }), { ok: true });
  assert.equal(host.snapshot().prefs.hiddenUntil, null);
  assert.ok(Object.isFrozen(host.snapshot().prefs));
  host.controls.setFeed("prefs", unavailable("Not fed yet."));
  const refused = await host.ask({ type: "hide-for", minutes: 60 });
  assert.deepEqual(refused, { ok: false, reason: "Not fed yet." });
});

test("a cursor sample is a point in range rounded to tenths, or null", () => {
  assert.deepEqual(readCursor({ x: 10.04, y: -3.06, extra: 1 }), { x: 10, y: -3.1 });
  for (const gone of [null, undefined, {}, { x: 1 }, { x: Number.NaN, y: 1 }, { x: 1e9, y: 1 }, "1,2", new Proxy({}, { get() { throw new Error("no"); } })]) {
    assert.equal(readCursor(gone), null);
  }
});

test("the stand-in's cursor reaches only listeners, at most the rate, and always says it has gone", () => {
  let now = NOW;
  const host = createStandIn({ now: () => now });
  host.controls.cursorAt({ x: 1, y: 1 });
  const heard = [];
  const stop = host.streams.cursor((one) => heard.push(one));
  // A hundred points within one second, 10 ms apart: one in every gap of 1000 / MAX_CURSOR_PER_SECOND ms passes.
  for (let at = 0; at < 100; at++) {
    host.controls.cursorAt({ x: at, y: 2 });
    now += 10;
  }
  assert.ok(heard.length <= MAX_CURSOR_PER_SECOND && heard.length >= MAX_CURSOR_PER_SECOND - 6, String(heard.length));
  host.controls.cursorAt(null);
  assert.equal(heard.at(-1), null, "the last sample says the pointer went");
  now += 1000;
  host.controls.cursorAt({ x: 5, y: "x" });
  assert.equal(heard.at(-1), null, "a bad point is read as gone");
  stop();
  stop();
  const before = heard.length;
  host.controls.cursorAt({ x: 1, y: 1 });
  assert.equal(heard.length, before);
  assert.equal(host.controls.liveTimers(), 0, "the cursor runs no timer");
  assert.doesNotThrow(() => host.streams.cursor(5)());
});
