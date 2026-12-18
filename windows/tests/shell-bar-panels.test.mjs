// The rest of the bar's panels (src/shell/bar-*.ts of the second part): the six
// items after the ask field, the ask panel that finds, runs and asks, music,
// timers with their one ticker, plan used, today, what happened, the shelf and
// quick controls. A fake DOM, a spy on `host.ask` and `host.find`, an injected
// clock, `watchLeaks`, the words in ten languages, and the sources as text.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { motionViolations, fadeKeyframes } from "./motion-css.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();
const M = await import("../src/shell/bar-model.ts");
const { mountBar } = await import("../src/shell/bar.ts");
const { createTicker } = await import("../src/shell/bar-ticker.ts");
const { Disposer } = await import("../src/shell/dispose.ts");
const { createStandIn, ours, outside, no, yes, MAX_TIMERS, MAX_HAPPENED, MAX_FOUND, MAX_QUERY } = await import("../src/contract/index.ts");
const { translate, shellWords } = await import("../src/shell/words.ts");
// Every language is drawn below: read them all first (the app reads only the one it shows).
await (await import("../src/shell/words.ts")).loadAllWords();
const { LOCALES, dirOf } = await import("../src/shell/locale.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const devDir = fileURLToPath(new URL("../dev/", import.meta.url));
const leaks = watchLeaks();

// ---------------------------------------------------- a fake layout to measure
const Proto = document.createElement("div").constructor.prototype;
let screen = { width: 1366, height: 768 };
const CELLS = { "pk-bar-who": 170, "pk-bar-running": 105, "pk-bar-lights": 80, "pk-bar-x": 100 };
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
Proto.getBoundingClientRect = function () {
  const c = this.className.split(" ");
  if (c.includes("pk-bar-theme")) return box(0, 0, screen.width, screen.height);
  if (c.includes("pk-bar-tab")) return box(651, 0, 64, 37);
  if (c.includes("pk-plate") && c.includes("pk-bar")) return box(336, 0, 700, 46);
  if (c.includes("pk-bar-panel")) return box(0, 0, c.includes("pk-bar-panel-ask") ? 432 : 360, 300);
  for (const [name, width] of Object.entries(CELLS)) if (c.includes(name)) return box(400, 0, width, 44);
  if (c.includes("pk-bar-dot")) return this.parentNode?.className.includes("pk-bar-tab") ? box(656, 3, 54, 30) : box(346, 2, 40, 44);
  if (c.includes("pk-bar-ask")) return box(560, 7, 200, 32);
  if (c.includes("pk-bar-item")) return box(600, 0, 50, 44);
  return box(0, 0, 0, 0);
};

afterEach(() => {
  leaks.clear();
  screen = { width: 1366, height: 768 };
  document.activeElement = null;
  document.listeners.clear();
});

// -------------------------------------------------------------------- helpers
const walk = (node) => [...node.walk()];
const byLabel = (node, label) => walk(node).find((e) => e.getAttribute("aria-label") === label);
const byClass = (node, name) => walk(node).filter((e) => e.classList.contains(name));
const byRole = (node, role) => walk(node).filter((e) => e.getAttribute("role") === role);
const byText = (node, text, tag = "BUTTON") => walk(node).find((e) => e.tagName === tag && e.textContent === text);
const textOf = (node) => node.textContent;
const flush = () => new Promise((resolve) => setImmediate(resolve));
const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const GEOMETRY = ["set-press-areas", "set-dot-places"];
const real = (calls) => calls.filter((call) => !GEOMETRY.includes(call.type));
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
const PAYLOADS = ["<img src=x onerror=x>", "javascript:alert(1)", "\"><svg onload=alert(1)>"];

/** A host over the stand-in with a spy on `ask` and `find`, an injected clock, and a way to change what the theme sees. */
function setup({ locale = "en", ask, find, patch: patched, dir, width, loud = false } = {}) {
  if (width) screen = { width, height: 768 };
  const clock = { now: Date.now() };
  const standIn = createStandIn({ now: () => clock.now });
  const calls = [];
  const finds = [];
  const homes = [];
  // `loud`: the bar as it was before it went calm: every part that has data shows (the plan meter stays the owner's "Never").
  const loudly = (snap) => ({ bar: { ...snap.bar, choices: snap.bar.choices.map((one) => (["music", "timers", "today", "happened", "shelf"].includes(one.part) ? { ...one, mode: "always" } : one)) } });
  const patch = loud ? (snap) => ({ ...loudly(snap), ...(typeof patched === "function" ? patched(snap) : (patched ?? {})) }) : patched;
  const view = () => (patch ? { ...standIn.snapshot(), ...(typeof patch === "function" ? patch(standIn.snapshot()) : patch) } : standIn.snapshot());
  const host = {
    version: standIn.version,
    snapshot: view,
    subscribe: (listener) => standIn.subscribe(listener),
    ask: (request) => {
      calls.push(request);
      return ask ? ask(request, standIn) : standIn.ask(request);
    },
    find: (query) => {
      finds.push(query);
      return find ? find(query, standIn) : standIn.find(query);
    },
    streams: standIn.streams,
  };
  const root = dom.root();
  const bar = mountBar(root, host, { locale, onHome: () => homes.push(1), now: () => clock.now, ...(dir ? { dir } : {}) });
  const theme = root.children[0];
  const toolbar = byRole(theme, "toolbar")[0];
  const open = () => byClass(theme, "pk-bar-tab")[0].find("BUTTON")[0].fire("click");
  const item = (label) => byLabel(toolbar, label);
  const panel = () => byRole(theme, "dialog")[0];
  const press = (label) => {
    item(label).fire("click");
    return panel();
  };
  const field = () => byClass(toolbar, "pk-bar-ask")[0];
  const input = () => byRole(theme, "combobox")[0];
  const typeText = (text) => {
    const box = input();
    box.value = text;
    box.fire("input");
  };
  const key = (target, k, init = {}) => target.fire("keydown", { key: k, ...init });
  return { root, theme, toolbar, bar, host, standIn, calls, finds, homes, open, item, panel, press, field, input, typeText, key, clock, controls: standIn.controls };
}

const SAMPLE = createStandIn().snapshot();
const TEA = "Timer: Tea";
const MUSIC = "Music: Low Tide, playing";
const askPanel = (s) => {
  s.open();
  s.field().fire("click");
  return s.panel();
};
const buttons = (node) => walk(node).filter((e) => e.tagName === "BUTTON");

// ============================================================ the pure model

test("visibleParts: the six parts, every mode, in use or not, live or unavailable", () => {
  const choice = (part, mode) => ({ part, mode, locked: false });
  const input = (mode, patch = {}) => ({ ...SAMPLE, bar: { feed: SAMPLE.bar.feed, choices: M.EXTRA_PARTS.map((part) => choice(part, mode)) }, ...patch });
  const feed = { state: "unavailable", words: ours("Not yet.") };
  const quiet = {
    music: { ...SAMPLE.music, playing: false },
    timers: { ...SAMPLE.timers, items: [] },
    usage: { ...SAMPLE.usage, meters: [] },
    today: { ...SAMPLE.today, cards: [] },
    happened: { ...SAMPLE.happened, items: [] },
    shelf: { ...SAMPLE.shelf, items: [] },
  };
  const down = Object.fromEntries(M.EXTRA_PARTS.map((part) => [part, { ...quiet[part], feed }]));
  const how = (v) => M.EXTRA_PARTS.map((part) => v[part]);

  // What is in use is stricter: a card that needs you, a meter at 90 or more, a held shelf item, a playing track, a timer. Never an event.
  const busy = {
    music: SAMPLE.music,
    timers: SAMPLE.timers,
    usage: { ...SAMPLE.usage, meters: [{ ...SAMPLE.usage.meters[0], usedPercent: 90 }] },
    today: { ...SAMPLE.today, cards: [{ ...SAMPLE.today.cards[0], attention: true }] },
    happened: SAMPLE.happened,
    shelf: { ...SAMPLE.shelf, items: [{ ...SAMPLE.shelf.items[0], heldFor: "next-words" }] },
  };
  assert.deepEqual(how(M.visibleParts(input("when-in-use", busy))), ["live", "live", "live", "live", "hidden", "live"], "in use: all but what happened, which never shows by itself");
  assert.deepEqual(how(M.visibleParts(input("when-in-use", quiet))), ["hidden", "hidden", "hidden", "hidden", "hidden", "hidden"], "a paused track is not in use; nothing else is");
  const calm = (key, value, expected) => assert.equal(M.visibleParts(input("when-in-use", { ...busy, [key]: value }))[key], expected);
  calm("today", { ...SAMPLE.today, cards: SAMPLE.today.cards.map((one) => ({ ...one, attention: false })) }, "hidden");
  calm("today", { ...SAMPLE.today, cards: SAMPLE.today.cards.map((one, i) => ({ ...one, attention: i === 0 })) }, "live");
  calm("usage", { ...SAMPLE.usage, meters: [{ ...SAMPLE.usage.meters[0], usedPercent: 89 }] }, "hidden");
  assert.equal(M.USAGE_HIGH, 90);
  calm("shelf", { ...SAMPLE.shelf, items: SAMPLE.shelf.items.map((one) => ({ ...one, heldFor: null })) }, "hidden");
  assert.equal(M.visibleParts(input("always", quiet)).happened, "live", "what happened shows with the owner's Always");
  assert.equal(M.visibleParts(input("when-in-use", { happened: { ...SAMPLE.happened, items: SAMPLE.happened.items } })).happened, "hidden", "never by itself, with events");
  assert.deepEqual(how(M.visibleParts(input("always", quiet))), ["live", "live", "live", "live", "live", "live"], "always shows even when idle");
  assert.deepEqual(how(M.visibleParts(input("never"))), ["hidden", "hidden", "hidden", "hidden", "hidden", "hidden"]);
  assert.deepEqual(how(M.visibleParts(input("always", down))), ["feed", "feed", "feed", "feed", "feed", "feed"], "an unavailable feed shows its words in place of a number");
  assert.deepEqual(how(M.visibleParts(input("when-in-use", down))), ["hidden", "hidden", "hidden", "hidden", "hidden", "hidden"], "and shows nothing when it is only when in use");
  assert.deepEqual(how(M.visibleParts(input("unknown", busy))), ["live", "live", "live", "live", "hidden", "live"], "unknown acts as when in use");
  assert.deepEqual(how(M.visibleParts(input("when-in-use", Object.fromEntries(M.EXTRA_PARTS.map((part) => [part, { ...busy[part], feed }]))))), ["hidden", "hidden", "hidden", "hidden", "hidden", "hidden"], "no part shows from an unavailable feed unless Always");
  assert.equal(M.visibleParts(input("when-in-use", { music: { ...SAMPLE.music, track: null } })).music, "hidden", "no track, not in use");
});

test("fitBar drops the six first, the shelf before the music, then lights, who, running", () => {
  const item = (id, width, priority) => ({ id, width, priority });
  const list = [{ id: "fixed", width: 300, priority: 99, fixed: true }, item("who", 170, M.PRIORITY.who), item("running", 105, M.PRIORITY.running), item("lights", 80, M.PRIORITY.lights), ...M.EXTRA_PARTS.map((id) => item(id, 100, M.PRIORITY[id]))];
  assert.deepEqual(M.fitBar(list, 5000).dropped, []);
  assert.deepEqual(M.fitBar(list, 1000).dropped, ["today", "happened", "shelf"], "the last of the six go first, the shelf before the music");
  const six = M.fitBar(list, 655);
  assert.deepEqual(six.dropped, [...M.EXTRA_PARTS], "all six before anything else");
  assert.ok(!six.dropped.includes("lights") && !six.dropped.includes("who"));
  const more = M.fitBar(list, 600);
  assert.deepEqual(more.dropped, ["lights", ...M.EXTRA_PARTS], "then the lights, then who and running");
  assert.deepEqual(M.fitBar(list, 400).dropped.slice(0, 2), ["who", "running"], "and last, who and running");
  assert.equal(M.fitBar([...list.slice(0, 1), { ...item("today", 100, 0), needs: true }], 350).needs, true, "a dropped need shows on More");
});

test("time: formatLeft is never negative, uses h:mm:ss from an hour, Latin digits; the position never passes the duration", () => {
  assert.equal(M.formatLeft(1_000_000 + 252_000, 1_000_000), "4:12");
  assert.equal(M.formatLeft(1_000_000, 1_000_000 + 5_000), "0:00", "never negative");
  assert.equal(M.formatLeft(1_000_000 + 500, 1_000_000), "0:01", "rounds up to a whole second");
  assert.equal(M.formatLeft(1_000_000 + 3_600_000, 1_000_000), "1:00:00");
  assert.equal(M.formatLeft(1_000_000 + 7_325_000, 1_000_000), "2:02:05");
  assert.equal(M.formatDuration(Number.NaN), "0:00");
  assert.match(M.formatLeft(1_000_000 + 83_000, 1_000_000), /^[0-9:]+$/);
  assert.equal(M.musicPosition({ position: { seconds: 74, at: 1000 }, playing: true, duration: 212 }, 11_000), 84);
  assert.equal(M.musicPosition({ position: { seconds: 74, at: 1000 }, playing: true, duration: 80 }, 99_000), 80, "never past the duration");
  assert.equal(M.musicPosition({ position: { seconds: 74, at: 1000 }, playing: false, duration: 212 }, 99_000), 74, "a paused track does not run");
  assert.equal(M.musicPosition({ position: null, playing: true, duration: 212 }, 5), null);
  assert.equal(M.musicPosition({ position: { seconds: 5, at: 9000 }, playing: true, duration: null }, 1000), 5, "a clock behind the snapshot never runs backwards");
});

test("parseMinutes takes whole numbers 1 to 1440 and nothing else; a name is cut at 80; moveActive; sizes and clock times", () => {
  for (const ok of ["1", "10", " 25 ", "1440", "0060"]) assert.ok(Number.isInteger(M.parseMinutes(ok)), ok);
  assert.equal(M.parseMinutes("1440"), 1440);
  for (const bad of ["", "0", "-5", "1441", "1.5", "1e2", "ten", "٣", "+5", "5 6", "99999", "00000"]) assert.equal(M.parseMinutes(bad), null, JSON.stringify(bad));
  assert.equal(M.cutName("x".repeat(200))?.length, 80);
  assert.equal(M.cutName("   "), undefined);
  assert.equal(M.cutName(`${"a".repeat(79)}\u{1F600}`)?.length, 79, "a character is never split");
  assert.equal(M.moveActive("ArrowDown", -1, 3), 0, "none is active at first; Down goes to the first");
  assert.equal(M.moveActive("ArrowDown", 2, 3), 2, "no wrap");
  assert.equal(M.moveActive("ArrowUp", 0, 3), -1, "Up from the first leaves none active");
  assert.equal(M.moveActive("ArrowUp", -1, 3), -1);
  assert.equal(M.moveActive("ArrowDown", -1, 0), -1);
  assert.equal(M.formatBytes(null), null);
  assert.equal(M.formatBytes(240_000), "234 KB");
  assert.equal(M.formatBytes(5_000_000), "4.8 MB");
  const noon = Date.UTC(2026, 10, 30, 12, 0);
  assert.equal(M.formatClock(noon + 2_700_000, noon, "en", "UTC"), "12:45 PM");
  assert.match(M.formatClock(noon + 86_400_000 * 2, noon, "en", "UTC"), /^Wed,? 12:00 PM$/);
  assert.match(M.formatClock(noon + 86_400_000 * 2, noon, "ar", "UTC"), /12:00/, "Latin digits in Arabic");
});

test("placePanel: align centre puts the panel on its item, clamped 8 from each edge", () => {
  const screenBox = { width: 1000, height: 700 };
  const room = null;
  assert.equal(M.placePanel({ x: 400, width: 200, barBottom: 46 }, { width: 432, height: 200 }, screenBox, room, false, "centre").x, 284);
  assert.equal(M.placePanel({ x: 0, width: 100, barBottom: 46 }, { width: 432, height: 200 }, screenBox, room, false, "centre").x, 8);
  assert.equal(M.placePanel({ x: 900, width: 100, barBottom: 46 }, { width: 432, height: 200 }, screenBox, room, true, "centre").x, 560);
  assert.equal(M.placePanel({ x: 400, width: 200, barBottom: 46 }, { width: 360, height: 200 }, screenBox, room).x, 248, "the default is unchanged");
});

// ================================================================ the items

test("the items after the field: order, labels, aria, separate counts, never a zero", () => {
  const s = setup({ loud: true });
  s.open();
  const labels = buttons(s.toolbar).map((e) => e.getAttribute("aria-label"));
  assert.deepEqual(labels, ["Open Home. Something needs you", "Who's here: Sample chat model answers", "Running: 4. Needs you", "Seeing: In use", "Hearing: In use", null, MUSIC, TEA, "Today: 3", "What happened", "Shelf: 2", "Your bar"]);
  for (const label of [MUSIC, TEA, "Today: 3", "What happened", "Shelf: 2"]) {
    const node = s.item(label);
    assert.equal(node.getAttribute("aria-haspopup"), "dialog");
    assert.equal(node.getAttribute("aria-expanded"), "false");
    assert.ok(node.getAttribute("aria-controls"));
  }
  const timer = s.item(TEA);
  assert.match(textOf(timer), /^4:12$/, "the time left of the soonest timer, no seconds in its label");
  assert.ok(!/\d/.test(timer.getAttribute("aria-label")));
  const today = s.item("Today: 3");
  assert.equal(byClass(today, "pk-bar-name")[0].textContent, "Today");
  assert.equal(byClass(today, "pk-bar-count")[0].textContent, "3", "the count is its own node beside the word");
  assert.equal(byClass(today, "pk-bar-need").length, 1, "the need ring");
  assert.equal(textOf(byLabel(s.theme, "Needs you") ?? { textContent: "" }) !== "x", true);
  assert.ok(today.getAttribute("aria-describedby"), "Needs you is its description");
  assert.equal(byClass(s.item("Shelf: 2"), "pk-bar-count")[0].textContent, "2");
  assert.equal(s.item("Shelf: 2").title, "", "no title for a plain item");
  assert.equal(s.item(MUSIC).title, "Low Tide", "the full title for the clipped one");
  const order = walk(s.toolbar).filter((e) => e.classList.contains("pk-bar-ask") || e.classList.contains("pk-bar-x")).map((e) => (e.classList.contains("pk-bar-ask") ? "ask" : e.className.match(/pk-bar-x-(\w+)/)[1]));
  assert.deepEqual(order, ["ask", "music", "timers", "today", "happened", "shelf"], "after the field, in the contract's order; plan used is never in the sample");
  s.bar.dispose();
});

test("a paused track is dimmed and says paused; a done timer says Done; no count of an empty list; feeds that are down show words", () => {
  const s = setup({
    patch: (snap) => ({ bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => ({ ...c, mode: ["music", "timers", "usage", "today", "happened", "shelf"].includes(c.part) ? "always" : c.mode })) } }),
  });
  s.open();
  s.controls.setMusic({ playing: false });
  const paused = s.item("Music: Low Tide, paused");
  assert.ok(paused.classList.contains("is-paused"));
  s.controls.setFeed("timers", { state: "live" });
  assert.ok(byClass(s.item("Plan used: 63%"), "pk-bar-count").length === 1, "the highest meter");
  assert.equal(textOf(s.item("Plan used: 63%")).replace(/\s/g, ""), "Used63%");
  s.bar.dispose();

  const quiet = setup({
    patch: (snap) => ({
      bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => ({ ...c, mode: ["music", "timers", "usage", "today", "happened", "shelf"].includes(c.part) ? "always" : c.mode })) },
      music: { ...snap.music, track: null, playing: false },
      timers: { ...snap.timers, items: [{ ...snap.timers.items[0], state: "done" }] },
      usage: { ...snap.usage, meters: [] },
      today: { ...snap.today, cards: [] },
      happened: { ...snap.happened, items: [] },
      shelf: { ...snap.shelf, items: [] },
    }),
  });
  quiet.open();
  assert.match(textOf(quiet.item(TEA)), /Done/);
  for (const [label, word] of [["Music", "Music"], ["Plan used", "Plan used"], ["Today", "Today"], ["Shelf", "Shelf"]]) {
    assert.equal(textOf(quiet.item(label)), word, `${label} without a count`);
  }
  const after = textOf(byClass(quiet.toolbar, "pk-bar-extras")[0]);
  assert.ok(!/\d/.test(after), `no zero after the field: ${after}`);
  quiet.bar.dispose();

  const down = setup({
    patch: (snap) => {
      const feed = { state: "unavailable", words: ours("Peika cannot say this yet.") };
      return {
        bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => ({ ...c, mode: ["music", "timers", "usage", "today", "happened", "shelf"].includes(c.part) ? "always" : c.mode })) },
        music: { ...snap.music, feed, track: null, playing: false },
        timers: { ...snap.timers, feed, items: [] },
        usage: { feed, meters: [] },
        today: { feed, cards: [] },
        happened: { feed, items: [] },
        shelf: { feed, items: [], room: 0 },
      };
    },
  });
  down.open();
  const bar = textOf(byClass(down.toolbar, "pk-bar-extras")[0]);
  assert.equal((bar.match(/Peika cannot say this yet\./g) ?? []).length, 6);
  assert.ok(!/\d/.test(bar), `no number in ${bar}`);
  down.bar.dispose();
});

test("small screens: the six are dropped first, the shelf first of them, and More lists them and carries the need", () => {
  const s = setup({ width: 800, loud: true });
  s.open();
  const labels = buttons(s.toolbar).map((e) => e.getAttribute("aria-label"));
  assert.ok(!labels.includes("Shelf: 2"), "the shelf went first");
  assert.ok(labels.includes("What happened") && labels.includes(MUSIC) && labels.includes(TEA) && labels.includes("Today: 3"), "the others stay while they fit");
  s.bar.dispose();

  const tiny = setup({ width: 450, loud: true });
  tiny.open();
  const kept = buttons(tiny.toolbar).map((e) => e.getAttribute("aria-label"));
  for (const label of [MUSIC, TEA, "Today: 3", "What happened", "Shelf: 2"]) assert.ok(!kept.includes(label), `${label} dropped`);
  assert.ok(kept.includes("Running: 4. Needs you"), "running is kept while the six go");
  const more = tiny.item("Your bar");
  assert.equal(byClass(more, "pk-bar-need").length, 1, "Today's need shows on More");
  const panel = tiny.press("Your bar");
  const rows = byClass(panel, "pk-bar-dropped").map((e) => e.textContent);
  assert.deepEqual(rows.slice(0, 5).sort(), [MUSIC, TEA, "Today: 3", "What happened", "Shelf: 2"].sort(), "the dropped six come first in Your bar");
  byClass(panel, "pk-bar-dropped").find((e) => e.textContent === TEA).fire("click");
  assert.equal(byRole(tiny.theme, "dialog").length, 1);
  assert.equal(byRole(tiny.theme, "dialog")[0].getAttribute("aria-label"), "Timers");
  tiny.bar.dispose();
});

// ============================================================== the ticker

test("the one ticker: no interval at rest or with the bar closed; one with a timer on show; one for the item and the panel together", async () => {
  const s = setup();
  leaks.counts().intervals === 0 || assert.fail("an interval at rest");
  assert.equal(leaks.counts().intervals, 0, "at rest");
  s.open();
  assert.equal(leaks.counts().intervals, 1, "a timer item on show");
  s.press(TEA);
  assert.equal(leaks.counts().intervals, 1, "the item and the panel together hold one");
  assert.equal(s.panel().getAttribute("aria-label"), "Timers");
  s.press(TEA);
  assert.equal(byRole(s.theme, "dialog").length, 0);
  assert.equal(leaks.counts().intervals, 1, "closing the panel keeps the item's");
  document.fire("keydown", { key: "Escape", target: s.theme });
  assert.equal(leaks.counts().intervals, 0, "closing the bar releases it");
  s.open();
  assert.equal(leaks.counts().intervals, 1);
  await s.standIn.ask({ type: "stop-timer", id: "ti-tea" });
  await flush();
  assert.equal(leaks.counts().intervals, 0, "the last timer gone");
  s.bar.dispose();
  assert.equal(leaks.counts().intervals, 0);
});

test("the ticker: a timer ending or dropped into More, and dispose, release it", () => {
  const s = setup({ width: 450 });
  s.open();
  assert.equal(leaks.counts().intervals, 0, "the item went into More: nothing to tick");
  s.press("Your bar");
  byClass(s.panel(), "pk-bar-dropped").find((e) => e.textContent === TEA).fire("click");
  assert.equal(leaks.counts().intervals, 1, "its panel is open");
  document.fire("keydown", { key: "Escape", target: s.theme });
  assert.equal(leaks.counts().intervals, 0);
  s.open();
  s.press("Your bar");
  byClass(s.panel(), "pk-bar-dropped").find((e) => e.textContent === TEA).fire("click");
  s.bar.dispose();
  assert.equal(leaks.counts().intervals, 0, "dispose");

  const done = setup({ width: 1366 });
  done.open();
  done.controls.setMusic({ playing: false });
  assert.equal(leaks.counts().intervals, 1);
  done.bar.dispose();
});

test("the tick rewrites text nodes only, never a label; the music position holds the same single interval", () => {
  const ticks = [];
  const original = globalThis.setInterval;
  globalThis.setInterval = (fn, ms) => {
    ticks.push(fn);
    return original(fn, ms);
  };
  try {
    const s = setup();
    s.open();
    const timer = s.item(TEA);
    const labelBefore = timer.getAttribute("aria-label");
    const time = byClass(timer, "pk-bar-time")[0];
    const node = time.childNodes[0];
    s.clock.now += 5_000;
    assert.equal(ticks.length, 1, "one interval");
    ticks[0]();
    assert.equal(textOf(time), "4:07");
    assert.equal(time.childNodes[0], node, "the same text node, rewritten");
    assert.equal(timer.getAttribute("aria-label"), labelBefore);
    assert.equal(byRole(s.theme, "alert").length + byRole(s.theme, "status").length + walk(s.theme).filter((e) => e.getAttribute("aria-live")).length, 0, "no live region");
    s.press(MUSIC);
    assert.equal(ticks.length, 1, "the music panel with a playing track adds no interval");
    const clock = byClass(s.panel(), "pk-bar-time")[0];
    assert.equal(textOf(clock), "1:19 / 3:32", "74 s and the 5 s that passed");
    s.clock.now += 7_000;
    ticks[0]();
    assert.equal(textOf(clock), "1:26 / 3:32");
    s.bar.dispose();
  } finally {
    globalThis.setInterval = original;
    leaks.clear();
  }
});

test("createTicker: retain starts one interval, a second holder shares it, the last release stops it, a release twice is safe", () => {
  const own = new Disposer();
  const ticker = createTicker(own, () => 42);
  const seen = [];
  assert.equal(leaks.counts().intervals, 0);
  const a = ticker.retain((at) => seen.push(["a", at]));
  const b = ticker.retain((at) => seen.push(["b", at]));
  assert.equal(leaks.counts().intervals, 1);
  assert.equal(ticker.holders, 2);
  a();
  a();
  assert.equal(leaks.counts().intervals, 1);
  b();
  assert.equal(leaks.counts().intervals, 0);
  own.dispose();
});

// ================================================================ ask panel

test("Ctrl K: from rest the caret goes into the resting bar; with the bar open it opens the ask panel, with preventDefault; Esc drops the draft and returns focus", () => {
  const s = setup();
  const atRest = document.fire("keydown", { key: "k", ctrlKey: true, target: s.theme });
  assert.equal(atRest.defaultPrevented, true);
  assert.equal(byRole(s.theme, "dialog").length, 0, "no panel from rest");
  assert.equal(document.activeElement, byClass(s.theme, "pk-rest-ask")[0], "the resting bar's field has the caret");
  s.open();
  const event = document.fire("keydown", { key: "k", ctrlKey: true, target: s.theme });
  assert.equal(event.defaultPrevented, true);
  const panel = s.panel();
  assert.equal(panel.getAttribute("aria-label"), "Ask, find or do");
  assert.equal(byClass(panel, "pk-bar-panel-head").length, 0, "no title bar");
  assert.equal(document.activeElement, s.input(), "the one panel that takes focus on opening");
  assert.equal(s.field().getAttribute("aria-expanded"), "true");
  s.typeText("a draft");
  assert.equal(document.fire("keydown", { key: "k", ctrlKey: true, target: s.theme }).defaultPrevented, true);
  assert.equal(byRole(s.theme, "dialog").length, 1, "Ctrl K again does not toggle it off");
  document.fire("keydown", { key: "Escape", target: s.input() });
  assert.equal(byRole(s.theme, "dialog").length, 0);
  assert.equal(document.activeElement, s.field(), "focus returns to the field's item");
  s.field().fire("click");
  assert.equal(s.input().value ?? "", "", "the draft is gone");
  assert.equal(real(s.calls).length, 0, "nothing was asked");
  assert.equal(s.finds.length, 0, "nothing was looked for");
  s.bar.dispose();
});

test("the field's markup: a combobox with its listbox; press opens, press again closes", () => {
  const s = setup();
  const panel = askPanel(s);
  const input = s.input();
  assert.equal(input.getAttribute("aria-label"), "Ask, find or do");
  assert.equal(input.getAttribute("aria-expanded"), "false");
  assert.equal(input.maxLength, 4000);
  assert.ok(input.getAttribute("aria-controls"));
  assert.equal(input.getAttribute("aria-activedescendant"), null);
  s.field().fire("click");
  assert.equal(byRole(s.theme, "dialog").length, 0, "the field toggles");
  s.bar.dispose();
});

test("find: five quick keys make one call after 150 ms; the query is cut at 200; no result is active at first", async () => {
  const s = setup();
  askPanel(s);
  for (const text of ["t", "ta", "tab", "tabl", "table"]) s.typeText(text);
  assert.equal(s.finds.length, 0, "nothing before the pause");
  await wait(230);
  assert.deepEqual(s.finds, ["table"]);
  const options = byRole(s.panel(), "option");
  assert.ok(options.length >= 1 && options.length <= MAX_FOUND);
  assert.ok(options.every((o) => o.getAttribute("aria-selected") === "false"), "none is active at first");
  assert.equal(s.input().getAttribute("aria-expanded"), "true");
  assert.equal(s.input().getAttribute("aria-activedescendant"), null);
  assert.equal(real(s.calls).length, 0, "nothing was run");
  s.typeText("q".repeat(300));
  await wait(230);
  assert.equal(s.finds.at(-1).length, MAX_QUERY);
  s.typeText("   ");
  await wait(230);
  assert.equal(s.finds.length, 2, "an empty query looks for nothing");
  assert.equal(byRole(s.panel(), "option").length, 0, "and shows the idle view");
  s.bar.dispose();
});

test("find: a reply for an old query is dropped, one call at a time, and the pause is under ten a second", async () => {
  const gates = [];
  const s = setup({
    find: (query) => {
      const gate = deferred();
      gates.push({ query, gate });
      return gate.promise;
    },
  });
  askPanel(s);
  s.typeText("ab");
  await wait(210);
  assert.equal(gates.length, 1);
  s.typeText("abc");
  await wait(210);
  assert.equal(gates.length, 1, "one call at a time: the next waits for the first");
  gates[0].gate.resolve({ ok: true, items: [{ id: "old", kind: "app", name: outside("Old answer"), place: null, needsClick: false }] });
  await flush();
  await flush();
  assert.ok(!textOf(s.panel()).includes("Old answer"), "a late reply for an old query is dropped");
  assert.equal(gates.length, 2, "then the latest query is looked up");
  assert.equal(gates[1].query, "abc");
  gates[1].gate.resolve({ ok: true, items: [{ id: "new", kind: "file", name: outside("New answer"), place: outside("Documents"), needsClick: false }] });
  await flush();
  assert.ok(textOf(s.panel()).includes("New answer"));
  s.bar.dispose();

  const fast = setup();
  askPanel(fast);
  const started = Date.now();
  for (let i = 0; i < 8; i += 1) {
    fast.typeText("x".repeat(i + 1));
    await wait(160);
  }
  const seconds = Math.max(1, (Date.now() - started) / 1000);
  assert.ok(fast.finds.length / seconds <= 10, `${fast.finds.length} calls in ${seconds}s`);
  fast.bar.dispose();
});

test("results: kind, name and place as text; Down moves the active row; Enter on it runs it once and sends no words", async () => {
  const s = setup();
  askPanel(s);
  s.typeText("t");
  await wait(230);
  const rows = byRole(s.panel(), "option");
  assert.equal(rows.length, 3);
  assert.ok(textOf(rows[0]).includes("App") && textOf(rows[0]).includes("Table"));
  assert.ok(textOf(rows[1]).includes("Command") && textOf(rows[1]).includes("Set a timer"));
  s.key(s.input(), "ArrowDown");
  assert.equal(byRole(s.panel(), "option")[0].getAttribute("aria-selected"), "true");
  assert.equal(s.input().getAttribute("aria-activedescendant"), byRole(s.panel(), "option")[0].id);
  s.key(s.input(), "ArrowDown");
  assert.equal(byRole(s.panel(), "option")[1].getAttribute("aria-selected"), "true", "the second row");
  s.key(s.input(), "ArrowUp");
  s.key(s.input(), "ArrowUp");
  assert.ok(byRole(s.panel(), "option").every((o) => o.getAttribute("aria-selected") === "false"), "Up from the first leaves none");
  s.key(s.input(), "ArrowDown");
  s.key(s.input(), "Enter");
  await flush();
  assert.deepEqual(real(s.calls).map((c) => c.type), ["run-result"]);
  assert.match(real(s.calls)[0].id, /^f\d+-0$/);
  s.key(s.input(), "Enter");
  await flush();
  assert.equal(real(s.calls).filter((c) => c.type === "send-words").length, 0, "no words were sent");
  assert.ok(!textOf(s.panel()).includes("Confirm"), "an ordinary result needs no confirmation");
  s.bar.dispose();
});

test("a key that ends a word being composed sends nothing, runs nothing and closes nothing", async () => {
  const s = setup();
  askPanel(s);
  s.typeText("t");
  await wait(230);
  s.input().fire("keydown", { key: "Enter", isComposing: true, target: s.input() });
  s.key(s.input(), "ArrowDown");
  s.input().fire("keydown", { key: "Enter", isComposing: true, target: s.input() });
  await flush();
  assert.deepEqual(real(s.calls), []);
  for (const name of ["../src/shell/bar.ts", "../src/shell/bar-panel-timers.ts"]) {
    assert.match(readFileSync(new URL(name, import.meta.url), "utf8"), /(?:"Escape"|"Enter") \|\| .*isComposing\) return;/, name);
  }
  s.bar.dispose();
});

test("results: a press on a row runs it once; a result that needs a click only says so", async () => {
  const s = setup();
  askPanel(s);
  s.typeText("send");
  await wait(230);
  const row = byRole(s.panel(), "option")[0];
  assert.ok(textOf(row).includes("Send the draft") && textOf(row).includes("Asks for your click in Peika's window"));
  row.fire("click");
  row.fire("click");
  await flush();
  assert.deepEqual(real(s.calls).map((c) => c.type), ["run-result"], "once");
  const status = byRole(s.panel(), "status")[0];
  assert.equal(textOf(status), "Confirm in Peika's window");
  assert.ok(!/sent|done|ran|opened/i.test(textOf(status)));
  s.bar.dispose();

  const waiting = setup({ ask: (request, standIn) => (request.type === "run-result" ? Promise.resolve({ ok: true, waitingForClick: true }) : standIn.ask(request)) });
  askPanel(waiting);
  waiting.typeText("table");
  await wait(230);
  byRole(waiting.panel(), "option")[0].fire("click");
  await flush();
  assert.equal(textOf(byRole(waiting.panel(), "status")[0]), "Confirm in Peika's window", "waitingForClick in the answer says the same");
  waiting.bar.dispose();
});

test("nothing runs or sends by typing, by time, or by Enter on an empty field", async () => {
  const s = setup();
  askPanel(s);
  s.typeText("table");
  await wait(400);
  s.key(s.input(), "Enter", {});
  s.typeText("");
  s.key(s.input(), "Enter");
  s.key(s.input(), "a");
  await flush();
  assert.equal(real(s.calls).filter((c) => c.type === "run-result").length, 0);
  assert.equal(real(s.calls).filter((c) => c.type === "send-words").length, 1, "only the Enter with words sent them");
  s.bar.dispose();

  const empty = setup();
  askPanel(empty);
  empty.key(empty.input(), "Enter");
  await flush();
  assert.equal(real(empty.calls).length, 0, "Enter on an empty field sends nothing");
  empty.bar.dispose();
});

test("a question: Enter with no active row sends the words once; the field clears only after ok; the reply is shown as text under Answer", async () => {
  const s = setup();
  askPanel(s);
  s.typeText(PAYLOADS[0]);
  s.key(s.input(), "Enter");
  s.key(s.input(), "Enter");
  assert.equal(s.input().disabled, true, "disabled while the ask is pending");
  await flush();
  const sent = real(s.calls).filter((c) => c.type === "send-words");
  assert.equal(sent.length, 1, "once");
  assert.deepEqual(sent[0], { type: "send-words", text: PAYLOADS[0], to: { kind: "peika" } });
  assert.equal(s.input().value, "", "cleared after ok");
  assert.equal(s.input().disabled, false);
  assert.equal(document.activeElement, s.input(), "focus is back in the field");
  await wait(450);
  const answer = byClass(s.panel(), "pk-bar-answer")[0];
  assert.equal(textOf(byClass(answer, "pk-bar-answer-head")[0]), "Answer");
  const bdis = walk(answer).filter((e) => e.tagName === "BDI");
  assert.deepEqual(bdis.map(textOf), [PAYLOADS[0], "Sample reply: this is what an answer looks like."], "the question as typed, then the reply, as text");
  assert.equal(walk(answer).filter((e) => e.tagName === "IMG").length, 0);
  assert.ok(real(s.calls).every((c) => ["send-words"].includes(c.type)), "nothing was run, spoken or opened");
  s.bar.dispose();

  const refused = setup({ ask: (request, standIn) => (request.type === "send-words" ? Promise.resolve({ ok: false, reason: "No." }) : standIn.ask(request)) });
  askPanel(refused);
  refused.typeText("keep me");
  refused.key(refused.input(), "Enter");
  await flush();
  assert.equal(refused.input().value, "keep me", "a refusal keeps the text");
  assert.ok(textOf(refused.panel()).includes("Peika could not do that."));
  refused.typeText("keep me!");
  assert.ok(!textOf(refused.panel()).includes("Peika could not do that."), "typing clears the words");
  refused.bar.dispose();
});

test("where it goes: the line, the chips and Keep it here follow the snapshot; keep-here once, waitingForClick says so; a line that is down still sends", async () => {
  const s = setup({ ask: (request, standIn) => (request.type === "keep-here" ? Promise.resolve({ ok: true, waitingForClick: true }) : standIn.ask(request)) });
  const panel = askPanel(s);
  const where = byClass(panel, "pk-bar-where")[0];
  assert.ok(textOf(where).includes("Goes to Claude"), textOf(where));
  assert.ok(textOf(where).includes("Online"));
  assert.deepEqual(byClass(where, "pk-bar-chip").map(textOf), ["Screen view"]);
  const keep = byText(where, "Keep it on this computer");
  keep.fire("click");
  keep.fire("click");
  await flush();
  assert.equal(real(s.calls).filter((c) => c.type === "keep-here").length, 1);
  assert.ok(textOf(s.panel()).includes("Confirm in Peika's window"));
  s.bar.dispose();

  const plain = setup({ patch: (snap) => ({ line: { ...snap.line, answerer: { ...snap.line.answerer, place: "this-computer" }, goesWith: [] } }) });
  const p = askPanel(plain);
  assert.ok(textOf(p).includes("On this computer") && textOf(p).includes("Words only"));
  assert.equal(byText(p, "Keep it on this computer"), undefined, "nothing to keep on a computer already");
  plain.bar.dispose();

  const chips = setup({
    patch: (snap) => ({ line: { ...snap.line, keepHere: no("Not now."), goesWith: [{ kind: "shelf-item", name: outside("Map.png") }, { kind: "picture", name: null }] } }),
  });
  const c = askPanel(chips);
  assert.deepEqual(byClass(c, "pk-bar-chip").map(textOf), ["Shelf item: Map.png", "Picture"]);
  assert.equal(byText(c, "Keep it on this computer"), undefined, "only when the host says it can");
  chips.bar.dispose();

  const down = setup({ patch: () => ({ line: { feed: { state: "unavailable", words: ours("The line is down.") }, answerer: null, goesWith: [], keepHere: no("x") } }) });
  const d = askPanel(down);
  assert.ok(textOf(d).includes("The line is down.") && textOf(d).includes("Where it goes is not known."));
  down.typeText("still sends");
  down.key(down.input(), "Enter");
  await flush();
  assert.equal(real(down.calls).filter((c) => c.type === "send-words").length, 1);
  down.bar.dispose();
});

test("a find that fails shows its reason; no results says Nothing found.", async () => {
  const s = setup({ find: () => Promise.resolve({ ok: false, reason: ours("Looking too fast; wait a moment.") }) });
  askPanel(s);
  s.typeText("a");
  await wait(230);
  assert.ok(textOf(s.panel()).includes("Looking too fast; wait a moment."));
  s.bar.dispose();
  const none = setup({ find: () => Promise.resolve({ ok: true, items: [] }) });
  askPanel(none);
  none.typeText("zzz");
  assert.ok(!textOf(none.panel()).includes("Nothing found."), "not before the reply");
  await wait(230);
  assert.ok(textOf(none.panel()).includes("Nothing found."));
  none.bar.dispose();
});

test("the ask field is text only for what comes from outside: no img, no attribute from a result", async () => {
  const items = PAYLOADS.map((p, i) => ({ id: `x${i}`, kind: "app", name: outside(p), place: outside(PAYLOADS[(i + 1) % 3]), needsClick: false }));
  const s = setup({ find: () => Promise.resolve({ ok: true, items }) });
  const panel = askPanel(s);
  s.typeText("x");
  await wait(230);
  for (const node of [panel, ...walk(panel)]) {
    assert.ok(node.tagName !== "IMG");
    for (const name of node.attributes.keys()) assert.ok(!/^on/.test(name) && name !== "href" && name !== "src", name);
  }
  for (const p of PAYLOADS) assert.equal(walk(s.panel()).filter((e) => e.tagName === "BDI" && e.textContent === p).length, 2, `${p} once as a name and once as a place`);
  s.bar.dispose();
});

// ================================================================== music

test("music: each button sends one music-control; the position runs, capped; no track and a down feed say so", async () => {
  const s = setup();
  s.open();
  const panel = s.press(MUSIC);
  assert.equal(panel.getAttribute("aria-label"), "Music");
  const text = textOf(panel);
  for (const word of ["Spotify", "Low Tide", "The Quay Band", "Slack Water", "Previous", "Pause", "Next"]) assert.ok(text.includes(word), word);
  assert.equal(byClass(panel, "pk-bar-progress")[0].getAttribute("aria-hidden"), "true");
  assert.equal(walk(panel).filter((e) => e.getAttribute("role") === "slider" || e.tagName === "INPUT").length, 0, "no volume control");
  for (const [label, action] of [["Previous", "previous"], ["Pause", "play-pause"], ["Next", "next"]]) {
    const before = real(s.calls).length;
    const button = byText(s.panel(), label) ?? byText(s.panel(), label === "Pause" ? "Play" : label);
    button.fire("click");
    button.fire("click");
    await flush();
    const added = real(s.calls).slice(before);
    assert.deepEqual(added, [{ type: "music-control", action }], label);
  }
  s.bar.dispose();

  const stuck = setup({ patch: (snap) => ({ music: { ...snap.music, next: no("Spotify will not skip."), previous: no("Nothing before.") } }) });
  stuck.open();
  const p = stuck.press(MUSIC);
  const next = byText(p, "Next");
  assert.equal(next.disabled, true);
  assert.equal(next.title, "Spotify will not skip.");
  assert.equal(real(stuck.calls).length, 0, "a disabled button asks nothing");
  stuck.bar.dispose();

  const idle = setup({
    patch: (snap) => ({ music: { ...snap.music, track: null, playing: false, position: null }, bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => (c.part === "music" ? { ...c, mode: "always" } : c)) } }),
  });
  idle.open();
  const q = idle.press("Music");
  assert.ok(textOf(q).includes("Nothing is playing."));
  assert.equal(buttons(q).filter((b) => ["Play", "Next"].includes(b.textContent)).length, 0);
  idle.bar.dispose();
});

// ================================================================= timers

test("timers: start-timer once with whole minutes and a name cut at 80; a value out of range sends nothing", async () => {
  const s = setup();
  s.open();
  const panel = s.press(TEA);
  assert.equal(panel.getAttribute("aria-label"), "Timers");
  const [minutes, name] = walk(panel).filter((e) => e.tagName === "INPUT");
  assert.equal(minutes.getAttribute("inputmode"), "numeric");
  assert.equal(name.maxLength, 80);
  const start = byText(panel, "Start");
  for (const bad of ["", "0", "1441", "1.5", "abc"]) {
    minutes.value = bad;
    start.fire("click");
    assert.ok(textOf(s.panel()).includes("Enter minutes from 1 to 1440."), bad);
  }
  assert.equal(real(s.calls).length, 0, "nothing was sent");
  const fields = walk(s.panel()).filter((e) => e.tagName === "INPUT");
  fields[0].value = " 25 ";
  fields[1].value = "n".repeat(120);
  byText(s.panel(), "Start").fire("click");
  byText(s.panel(), "Start").fire("click");
  await flush();
  const added = real(s.calls);
  assert.equal(added.length, 1, "once");
  assert.deepEqual(added[0], { type: "start-timer", minutes: 25, name: "n".repeat(80) });
  assert.equal(walk(s.panel()).filter((e) => e.tagName === "INPUT")[0].value, "", "cleared after ok");
  assert.equal(byClass(s.panel(), "pk-bar-row").length, 2, "the new timer follows the snapshot");
  s.bar.dispose();
});

test("timers: stop once; a done timer shows Done and Remove, only because the snapshot says so; a running one holds 0:00", async () => {
  const s = setup();
  s.open();
  const panel = s.press(TEA);
  assert.ok(textOf(panel).includes("4:12") && textOf(panel).includes("Tea"));
  s.clock.now += 400_000;
  s.controls.setFeed("timers", { state: "live" });
  assert.equal(textOf(byClass(s.panel(), "pk-bar-time")[0]), "0:00", "the clock passed the end: it holds 0:00");
  assert.ok(!textOf(s.panel()).includes("Done"), "and does not decide it is done");
  assert.ok(byText(s.panel(), "Stop"));
  byText(s.panel(), "Stop").fire("click");
  byText(s.panel(), "Stop")?.fire("click");
  await flush();
  assert.deepEqual(real(s.calls), [{ type: "stop-timer", id: "ti-tea" }], "once");
  s.bar.dispose();

  const done = setup({ patch: (snap) => ({ timers: { ...snap.timers, items: [{ ...snap.timers.items[0], state: "done" }] } }) });
  done.open();
  const p = done.press("Timer: Tea");
  assert.ok(textOf(p).includes("Done"));
  assert.ok(byText(p, "Remove"));
  assert.equal(byText(p, "Stop"), undefined);
  assert.equal(leaks.counts().intervals, 0, "a done timer needs no ticker");
  done.bar.dispose();
});

test("timers: eight timers disable Start with the words; a Start that cannot say why not; a down feed shows its words", () => {
  const eight = Array.from({ length: MAX_TIMERS }, (_, i) => ({ id: `t${i}`, name: outside(`T${i}`), endsAt: Date.now() + 60_000, total: 60, state: "running" }));
  const s = setup({ patch: (snap) => ({ timers: { ...snap.timers, items: eight } }) });
  s.open();
  const panel = s.press("Timer: T0");
  const start = byText(panel, "Start");
  assert.equal(start.disabled, true);
  assert.ok(textOf(panel).includes("There are 8 timers already."));
  assert.equal(real(s.calls).length, 0);
  s.bar.dispose();

  const no2 = setup({ patch: (snap) => ({ timers: { ...snap.timers, start: no("Timers are off.") } }) });
  no2.open();
  const p = no2.press(TEA);
  assert.equal(byText(p, "Start").disabled, true);
  assert.equal(byText(p, "Start").title, "Timers are off.");
  no2.bar.dispose();
});

// ====================================================== usage and today

test("plan used: a meter per row with its values; from 90 % a hollow mark; empty and down say so", () => {
  const meters = [
    { id: "m1", label: ours("Claude, five hours"), of: null, window: "five-hours", usedPercent: 41, resetsAt: Date.now() + 3 * 3_600_000 },
    { id: "m2", label: outside(PAYLOADS[0]), of: null, window: "week", usedPercent: 92, resetsAt: null },
    { id: "m3", label: ours("Full"), of: null, window: "day", usedPercent: 100, resetsAt: Date.now() },
  ];
  const s = setup({ patch: (snap) => ({ usage: { feed: snap.usage.feed, meters }, bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => (c.part === "usage" ? { ...c, mode: "always" } : c)) } }) });
  s.open();
  const panel = s.press("Plan used: 100%");
  assert.equal(panel.getAttribute("aria-label"), "Plan used");
  const rows = byRole(panel, "meter");
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((m) => [m.getAttribute("aria-valuemin"), m.getAttribute("aria-valuemax"), m.getAttribute("aria-valuenow")]), [["0", "100", "41"], ["0", "100", "92"], ["0", "100", "100"]]);
  assert.equal(rows[0].getAttribute("aria-label"), "Claude, five hours");
  assert.deepEqual(rows.map((m) => byClass(m, "pk-bar-meter-mark").length), [0, 1, 1], "the mark from 90 %");
  assert.ok(textOf(panel).includes("41% used") && textOf(panel).includes("92% used"));
  assert.equal(textOf(panel).match(/Resets/g).length, 2, "only where the reset is known");
  assert.ok(walk(panel).some((e) => e.tagName === "BDI" && e.textContent === PAYLOADS[0]));
  s.bar.dispose();

  const empty = setup({ patch: (snap) => ({ usage: { feed: snap.usage.feed, meters: [] }, bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => (c.part === "usage" ? { ...c, mode: "always" } : c)) } }) });
  empty.open();
  assert.ok(textOf(empty.press("Plan used")).includes("No plan is being counted."));
  empty.bar.dispose();
});

test("today: cards with their text, the need ring and Needs you, an action that sends card-action once, a disabled one with its reason", async () => {
  const cards = [
    { id: "c1", kind: "calendar", title: outside(PAYLOADS[0]), where: outside(PAYLOADS[1]), at: Date.now() + 1_800_000, attention: false, action: { label: outside(PAYLOADS[2]), support: yes } },
    { id: "c2", kind: "review", title: ours("A review"), where: ours("Reviews"), at: null, attention: true, action: { label: ours("Open"), support: no("Not from here.") } },
  ];
  const s = setup({ patch: (snap) => ({ today: { feed: snap.today.feed, cards } }) });
  s.open();
  const panel = s.press("Today: 2");
  const rows = byClass(panel, "pk-bar-row");
  assert.equal(rows.length, 2);
  assert.equal(byClass(rows[1], "pk-bar-need").length, 1);
  assert.ok(textOf(rows[1]).includes("Needs you"));
  const bdis = walk(panel).filter((e) => e.tagName === "BDI").map(textOf);
  for (const p of PAYLOADS) assert.ok(bdis.includes(p), p);
  const go = buttons(rows[0])[0];
  go.fire("click");
  go.fire("click");
  await flush();
  assert.deepEqual(real(s.calls), [{ type: "card-action", id: "c1" }]);
  const off = buttons(byClass(s.panel(), "pk-bar-row")[1])[0];
  assert.equal(off.disabled, true);
  assert.equal(off.title, "Not from here.");
  s.bar.dispose();
});

// ============================================================== happened

test("what happened: Undo sends one undo; undone and none have no button; waitingForClick says so; the list is capped at 50", async () => {
  const s = setup({ loud: true, ask: (request, standIn) => (request.type === "undo" ? Promise.resolve({ ok: true, waitingForClick: true }) : standIn.ask(request)) });
  s.open();
  const panel = s.press("What happened");
  const rows = byClass(panel, "pk-bar-row");
  assert.equal(rows.length, 3);
  const undo = byText(rows[0], "Undo");
  assert.ok(undo);
  assert.ok(byText(rows[1], "Undone", "SPAN"), "undone: its word");
  assert.equal(buttons(rows[1]).length, 0);
  assert.equal(buttons(rows[2]).length, 0);
  assert.ok(textOf(rows[2]).includes("An answer cannot be taken back."), "the reason");
  undo.fire("click");
  undo.fire("click");
  await flush();
  assert.deepEqual(real(s.calls), [{ type: "undo", entryId: "ha-3" }], "once per press");
  assert.ok(textOf(s.panel()).includes("Confirm in Peika's window"));
  assert.ok(!textOf(s.panel()).includes("Undone Undone"), "the row did not guess");
  s.bar.dispose();

  const many = Array.from({ length: 60 }, (_, i) => ({ id: `h${i}`, at: Date.now() - i * 1000, who: { kind: "you", id: null, name: ours("You") }, text: outside(i === 0 ? PAYLOADS[0] : `Thing ${i}`), undo: { state: "undoable" } }));
  const big = setup({ loud: true, patch: (snap) => ({ happened: { feed: snap.happened.feed, items: many } }) });
  big.open();
  const list = big.press("What happened");
  assert.equal(byClass(list, "pk-bar-row").length, MAX_HAPPENED);
  assert.ok(walk(list).some((e) => e.tagName === "BDI" && e.textContent === PAYLOADS[0]));
  big.bar.dispose();
});

// ================================================================== shelf

test("shelf: a drop sends one shelf-take-drop and never reads dataTransfer; the panel and the item are targets", async () => {
  const s = setup({ loud: true });
  s.open();
  const panel = s.press("Shelf: 2");
  assert.equal(panel.getAttribute("aria-label"), "Shelf");
  assert.ok(textOf(panel).includes("Drop here to keep it") && textOf(panel).includes("Room for 22 more"));
  // Any member read on what a drop carries throws; the fake DOM only copies the object onto the event.
  const refuse = () => { throw new Error("dataTransfer was read"); };
  const trap = { dataTransfer: new Proxy({}, { get: refuse, has: refuse, ownKeys: refuse, getOwnPropertyDescriptor: refuse }) };
  const over = panel.fire("dragover", trap);
  assert.equal(over.defaultPrevented, true, "the drop is allowed");
  assert.ok(panel.classList.contains("is-over"));
  panel.fire("dragleave", trap);
  assert.ok(!panel.classList.contains("is-over"));
  panel.fire("dragenter", trap);
  panel.fire("drop", trap);
  panel.fire("drop", trap);
  await flush();
  assert.equal(real(s.calls).filter((c) => c.type === "shelf-take-drop").length, 1, "once while it waits");
  assert.ok(!panel.classList.contains("is-over"));
  assert.equal(byClass(s.panel(), "pk-bar-shelf-row").length, 3, "the shelf follows the snapshot");
  const item = s.item("Shelf: 3");
  const before = real(s.calls).length;
  assert.equal(item.fire("dragover", trap).defaultPrevented, true);
  assert.ok(item.classList.contains("is-over"));
  item.fire("drop", trap);
  await flush();
  assert.equal(real(s.calls).length, before + 1, "a drop on the item asks once too");
  assert.equal(real(s.calls).at(-1).type, "shelf-take-drop");
  s.bar.dispose();
});

test("shelf: room 0 sends nothing on a drop; a down feed shows its words and takes nothing", async () => {
  const full = setup({ loud: true, patch: (snap) => ({ shelf: { ...snap.shelf, room: 0 } }) });
  full.open();
  const panel = full.press("Shelf: 2");
  assert.ok(textOf(panel).includes("The shelf is full."));
  assert.equal(panel.fire("dragover", {}).defaultPrevented, true, "still cancelled: the browser must not open the file");
  assert.ok(!panel.classList.contains("is-over"), "nothing to mark");
  panel.fire("drop", {});
  full.item("Shelf: 2").fire("drop", {});
  await flush();
  assert.equal(real(full.calls).length, 0);
  full.bar.dispose();

  const down = setup({
    patch: (snap) => ({
      shelf: { feed: { state: "unavailable", words: ours("The shelf is not here yet.") }, items: [], room: 0 },
      bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => (c.part === "shelf" ? { ...c, mode: "always" } : c)) },
    }),
  });
  down.open();
  const p = down.press("Shelf");
  assert.ok(textOf(p).includes("The shelf is not here yet."));
  p.fire("drop", {});
  await flush();
  assert.equal(real(down.calls).length, 0);
  down.bar.dispose();
});

test("shelf: items with their facts; Send once for the next words; Remove once and a line says the original stays; disabled with the reason", async () => {
  const items = [
    { id: "a", name: outside(PAYLOADS[0]), kind: "picture", from: "dropped", at: Date.now() - 60_000, bytes: 240_000, heldFor: "next-words", send: yes, dragOut: no("x") },
    { id: "b", name: ours("Notes"), kind: "text", from: "captured", at: Date.now() - 60_000, bytes: null, heldFor: null, send: no("Too big to send."), dragOut: no("x") },
  ];
  const s = setup({ patch: (snap) => ({ shelf: { ...snap.shelf, items } }) });
  s.open();
  const panel = s.press("Shelf: 2");
  const text = textOf(panel);
  for (const word of ["Dropped", "Captured", "234 KB", "Held for your next words", "Your original stays where it is.", "Picture"]) assert.ok(text.includes(word), word);
  assert.ok(walk(panel).some((e) => e.tagName === "BDI" && e.textContent === PAYLOADS[0]));
  const rows = byClass(panel, "pk-bar-shelf-row");
  const send = byText(rows[0], "Send");
  send.fire("click");
  send.fire("click");
  byText(rows[0], "Remove").fire("click");
  await flush();
  assert.deepEqual(real(s.calls), [{ type: "shelf-send", id: "a", to: { kind: "next-words" } }, { type: "shelf-remove", id: "a" }]);
  assert.equal(byText(rows[0], "Remove").title, "Remove from the shelf");
  const cannot = byText(byClass(s.panel(), "pk-bar-shelf-row")[1], "Send");
  assert.equal(cannot.disabled, true);
  assert.equal(cannot.title, "Too big to send.");
  s.bar.dispose();

  const empty = setup({
    patch: (snap) => ({ shelf: { ...snap.shelf, items: [] }, bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => (c.part === "shelf" ? { ...c, mode: "always" } : c)) } }),
  });
  empty.open();
  assert.ok(textOf(empty.press("Shelf")).includes("Nothing on the shelf."));
  empty.bar.dispose();
});

// ============================================================ quick controls

test("quick controls: a switch changes only from the snapshot and is busy between; the voice waits for Peika's window; a look not ready is disabled", async () => {
  const gate = deferred();
  const s = setup({
    ask: (request, standIn) => (request.type === "set-quiet" ? gate.promise : request.type === "set-voice" ? Promise.resolve({ ok: true, waitingForClick: true }) : standIn.ask(request)),
    patch: (snap) => ({ quick: { ...snap.quick, looks: [...snap.quick.looks, { id: "later", name: snap.quick.looks[0].name, ready: false }] } }),
  });
  s.open();
  s.press("Your bar");
  byText(s.panel(), "Quick controls").fire("click");
  assert.equal(byRole(s.theme, "dialog").length, 1, "swapped, still one panel");
  const panel = s.panel();
  assert.equal(panel.getAttribute("aria-label"), "Quick controls");
  const quiet = byLabel(panel, "Quiet");
  assert.equal(quiet.getAttribute("role"), "switch");
  assert.equal(quiet.getAttribute("aria-checked"), "false");
  quiet.fire("click");
  quiet.fire("click");
  assert.equal(byLabel(s.panel(), "Quiet").getAttribute("aria-checked"), "false", "not flipped by the press");
  assert.equal(byLabel(s.panel(), "Quiet").getAttribute("aria-busy"), "true", "busy until the answer");
  gate.resolve({ ok: true });
  await flush();
  assert.equal(real(s.calls).filter((c) => c.type === "set-quiet").length, 1);
  assert.equal(byLabel(s.panel(), "Quiet").getAttribute("aria-checked"), "false", "the host has not changed it, so it stays");
  assert.equal(byLabel(s.panel(), "Quiet").getAttribute("aria-busy"), null);

  const voice = byLabel(s.panel(), "Voice");
  assert.equal(voice.getAttribute("aria-checked"), "true", "the sample has it on");
  voice.fire("click");
  await flush();
  assert.deepEqual(real(s.calls).filter((c) => c.type === "set-voice"), [{ type: "set-voice", on: false }]);
  const looks = byRole(byRole(s.panel(), "radiogroup")[0], "radio");
  assert.equal(looks.length, 2);
  assert.equal(looks[0].getAttribute("aria-checked"), "true");
  assert.equal(looks[1].disabled, true);
  assert.ok(textOf(looks[1]).includes("Not ready yet"));
  looks[0].fire("click");
  assert.deepEqual(real(s.calls).filter((c) => c.type === "set-look"), [{ type: "set-look", id: "glass" }]);
  const modes = byRole(byRole(s.panel(), "radiogroup")[1], "radio");
  assert.deepEqual(modes.map(textOf), ["Follow the system", "LightNot available in this look", "Dark"]);
  assert.equal(modes[0].getAttribute("aria-checked"), "true");
  assert.equal(modes[1].disabled, true, "Light is listed but not available in the glass look");
  modes[2].fire("click");
  byText(s.panel(), "Settings").fire("click");
  byText(s.panel(), "Settings").fire("click");
  await flush();
  assert.deepEqual(real(s.calls).filter((c) => c.type === "set-mode" || c.type === "open-settings"), [{ type: "set-mode", mode: "dark" }, { type: "open-settings" }]);
  assert.equal(byRole(s.panel(), "radiogroup")[1].getAttribute("aria-label"), "Light or dark");
  s.bar.dispose();
});

test("quick controls: turning the voice on shows Confirm in Peika's window, and it stays off until the snapshot says on", async () => {
  const s = setup({
    ask: (request, standIn) => (request.type === "set-voice" ? Promise.resolve({ ok: true, waitingForClick: true }) : standIn.ask(request)),
    patch: (snap) => ({ quick: { ...snap.quick, voiceOn: false } }),
  });
  s.open();
  s.press("Your bar");
  byText(s.panel(), "Quick controls").fire("click");
  byLabel(s.panel(), "Voice").fire("click");
  await flush();
  assert.ok(textOf(s.panel()).includes("Confirm in Peika's window"));
  assert.equal(byLabel(s.panel(), "Voice").getAttribute("aria-checked"), "false");
  s.bar.dispose();

  const off = setup({ patch: (snap) => ({ quick: { ...snap.quick, voiceOn: false, voice: no("No microphone.") } }) });
  off.open();
  off.press("Your bar");
  byText(off.panel(), "Quick controls").fire("click");
  const v = byLabel(off.panel(), "Voice");
  assert.equal(v.disabled, true);
  assert.equal(v.title, "No microphone.");
  v.fire("click");
  assert.equal(real(off.calls).length, 0);
  off.bar.dispose();
});

// ====================================================== across the panels

test("opening, closing, data changing and time passing send nothing but the geometry", async () => {
  const s = setup({ loud: true });
  s.open();
  for (const label of [MUSIC, TEA, "Today: 3", "What happened", "Shelf: 2", "Your bar"]) {
    s.press(label);
    s.controls.setMusic({ playing: true });
    s.clock.now += 3_000;
  }
  s.field().fire("click");
  await wait(200);
  s.field().fire("click");
  document.fire("keydown", { key: "Escape", target: s.theme });
  await flush();
  assert.deepEqual(real(s.calls), []);
  assert.equal(s.finds.length, 0);
  const geometry = s.calls.filter((c) => GEOMETRY.includes(c.type));
  assert.ok(geometry.length > 0 && geometry.length < 30, `${geometry.length} geometry asks`);
  s.bar.dispose();
});

test("outside text in every new field is text: no img, no attribute from it, one bdi each", () => {
  const [a, b, c] = PAYLOADS;
  const s = setup({
    patch: (snap) => ({
      music: { ...snap.music, app: outside(a), track: { title: outside(b), artist: outside(c), album: outside(a) } },
      timers: { ...snap.timers, items: [{ ...snap.timers.items[0], name: outside(a) }] },
      usage: { feed: snap.usage.feed, meters: [{ id: "u", label: outside(b), of: null, window: "day", usedPercent: 50, resetsAt: null }] },
      today: { feed: snap.today.feed, cards: [{ id: "t", kind: "mail", title: outside(a), where: outside(b), at: null, attention: false, action: { label: outside(c), support: yes } }] },
      happened: { feed: snap.happened.feed, items: [{ id: "h", at: 1, who: { kind: "agent", id: null, name: outside(a) }, text: outside(b), undo: { state: "none", reason: outside(c) } }] },
      shelf: { ...snap.shelf, items: [{ id: "s", name: outside(a), kind: "file", from: "dropped", at: 1, bytes: null, heldFor: null, send: yes, dragOut: no("x") }] },
      bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((x) => ({ ...x, mode: x.locked ? x.mode : "always" })) },
    }),
  });
  s.open();
  const labels = buttons(s.toolbar).map((e) => e.getAttribute("aria-label")).filter((l) => l && (l.includes("<") || l.includes("javascript")));
  assert.ok(labels.length > 0, "the labels carry the text as a string only");
  for (const [label, expect] of [[`Music: ${b}, playing`, [b]], [`Timer: ${a}`, [a]], ["What happened", []], ["Shelf: 1", []], ["Today: 1", []]]) {
    const node = s.item(label);
    assert.ok(node, label);
    s.press(label);
    const panel = s.panel();
    for (const e of [panel, ...walk(panel), ...walk(node)]) {
      assert.notEqual(e.tagName, "IMG");
      for (const name of e.attributes.keys()) assert.ok(!/^on/.test(name) && name !== "href" && name !== "src", `${name} on ${e.tagName}`);
      assert.ok(!/<|javascript:/.test(e.className) && !/<|javascript:/.test(e.id));
    }
    for (const p of expect) assert.ok(walk(panel).some((e) => e.tagName === "BDI" && e.textContent === p), `${p} in a bdi in ${label}`);
    assert.deepEqual(walk(panel).filter((e) => e.tagName === "BDI").filter((e) => e.children.length > 0), [], "a bdi holds text only");
  }
  const music = s.press(`Music: ${b}, playing`);
  const bdis = walk(music).filter((e) => e.tagName === "BDI").map(textOf);
  assert.deepEqual(bdis.sort(), [a, a, b, c].sort(), "app, album, title and artist");
  s.bar.dispose();
});

test("each of the nine areas unavailable shows its words, no zero and no row", () => {
  const feed = { state: "unavailable", words: ours("Peika cannot say this yet.") };
  const s = setup({
    patch: (snap) => ({
      bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => ({ ...c, mode: c.locked ? c.mode : "always" })) },
      music: { ...snap.music, feed, track: null, playing: false },
      timers: { ...snap.timers, feed, items: [] },
      usage: { feed, meters: [] },
      today: { feed, cards: [] },
      happened: { feed, items: [] },
      shelf: { feed, items: [], room: 0 },
      quick: { ...snap.quick, feed },
      line: { ...snap.line, feed, answerer: null },
    }),
  });
  s.open();
  for (const label of ["Music", "Timers", "Plan used", "Today", "What happened", "Shelf"]) {
    const panel = s.press(label);
    assert.ok(textOf(panel).includes("Peika cannot say this yet."), label);
    assert.equal(byClass(panel, "pk-bar-row").length, 0, `${label} has no row`);
    assert.ok(!/\b0\b/.test(textOf(panel)), `${label} has no zero`);
    assert.equal(buttons(panel).filter((b) => b.getAttribute("aria-label") !== "Close").length, 0, `${label} has nothing to press`);
  }
  s.press("Your bar");
  byText(s.panel(), "Quick controls").fire("click");
  assert.ok(textOf(s.panel()).includes("Peika cannot say this yet."));
  assert.equal(byRole(s.panel(), "switch").length, 0);
  const ask = askPanelFrom(s);
  assert.ok(textOf(ask).includes("Where it goes is not known."));
  s.bar.dispose();
});

function askPanelFrom(s) {
  s.field().fire("click");
  if (!s.panel() || s.panel().getAttribute("aria-label") !== "Ask, find or do") s.field().fire("click");
  return s.panel();
}

// ==================================================================== words

test("in the ten languages: the new labels are the table's words, dir is rtl only for Arabic", () => {
  for (const code of LOCALES) {
    const s = setup({ locale: code, loud: true });
    assert.equal(s.theme.dir, code === "ar" ? "rtl" : "ltr", code);
    assert.equal(s.theme.dir, dirOf(code));
    s.open();
    const labels = buttons(s.toolbar).map((e) => e.getAttribute("aria-label"));
    const expected = [
      translate("Music: {title}, playing", code, { title: "Low Tide" }),
      translate("Timer: {name}", code, { name: "Tea" }),
      translate("Today: {count}", code, { count: 3 }),
      translate("What happened", code),
      translate("Shelf: {count}", code, { count: 2 }),
    ];
    for (const label of expected) assert.ok(labels.includes(label), `${code}: ${label}`);
    if (code !== "en") assert.notEqual(expected[0], "Music: Low Tide, playing");
    s.field().fire("click");
    assert.equal(s.panel().getAttribute("aria-label"), translate("Ask, find or do", code));
    assert.ok(textOf(s.panel()).includes(translate("Goes to {name}", code, { name: "Claude" })), code);
    assert.ok(/^[0-9:]+$/.test(textOf(byClass(s.item(translate("Timer: {name}", code, { name: "Tea" })), "pk-bar-time")[0])), "Latin digits");
    s.bar.dispose();
    assert.equal(s.root.children.length, 0);
  }
  assert.equal(shellWords("fr").bar.items.shelf, "Étagère : {count}");
  assert.equal(shellWords("fr").bar.asking.keepHere, "Garde-le sur cet ordinateur", "the theme says tu in French");
});

// ======================================================== css and sources

const read = (path) => readFileSync(path, "utf8");
const stripCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const barCss = stripCss(read(join(shellDir, "bar.css")));
const newFiles = ["bar-ticker.ts", "bar-controls.ts", "bar-panel-ask.ts", "bar-panel-music.ts", "bar-panel-timers.ts", "bar-panel-usage.ts", "bar-panel-today.ts", "bar-panel-happened.ts", "bar-panel-shelf.ts", "bar-panel-quick.ts"];

test("the new files exist flat with the bar- prefix; no timer by name, no frame, no markup writer, imports stay inside", () => {
  const all = readdirSync(shellDir);
  for (const file of newFiles) assert.ok(all.includes(file), file);
  for (const file of [...newFiles, "bar.ts", "bar-model.ts", "bar-dom.ts", "bar-panels.ts", "bar-text.ts", "bar-icons.ts", "bar-panel-yours.ts"]) {
    const raw = read(join(shellDir, file));
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const banned of ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "outerHTML", "insertAdjacentHTML", "cssText", "localStorage", "sessionStorage", "fetch(", "eval(", "new Function"]) assert.ok(!code.includes(banned), `${file} has ${banned}`);
    for (const m of raw.matchAll(/(?:from|import)\s+"([^"]+)"/g)) assert.ok(/^\.\//.test(m[1]) || m[1] === "../contract/index", `${file} imports ${m[1]}`);
    assert.ok(!/: any\b|as any|as unknown as/.test(code), `${file} has any`);
    assert.ok(!/\.dataTransfer\b/.test(code), `${file} reads dataTransfer`);
  }
  assert.ok(readFileSync(join(shellDir, "bar-ticker.ts"), "utf8").includes("own.interval"), "the one interval is the Disposer's");
  const ticks = all.filter((f) => /^bar.*\.ts$/.test(f)).filter((f) => /\.interval\(/.test(read(join(shellDir, f))));
  assert.deepEqual(ticks, ["bar-ticker.ts"], "the only interval in the bar is the ticker's");
});

test("bar.css: the new rules keep the first part's: .pk-look, tokens, weights, rem, no new motion, logical sides", () => {
  const rules = [...barCss.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].filter((m) => !/^\s*(from|to)\s*$/.test(m[1]));
  for (const [, selectors] of rules) for (const selector of selectors.split(",")) assert.match(selector.trim(), /^\.pk-look/, selector.trim());
  for (const [, token] of barCss.matchAll(/var\((--[\w-]+)/g)) assert.match(token, /^--look-/, token);
  for (const [, weight] of barCss.matchAll(/font-weight:\s*(\d+)/g)) assert.ok(["400", "500", "600"].includes(weight), weight);
  for (const m of barCss.matchAll(/font-size:\s*([^;]+);/g)) assert.ok(!/px/.test(m[1]), m[1]);
  assert.deepEqual(motionViolations(barCss), [], "no motion outside the motion attribute and its fallback");
  assert.equal((barCss.match(/@keyframes/g) ?? []).length, 3, "the first part's three keyframes, none new");
  assert.ok(!/\b(?:margin|padding|border|inset)-(?:left|right)\b/.test(barCss), "logical properties");
  for (const selector of [".pk-bar-meter-mark", ".pk-bar-option", ".is-over", ".pk-bar-drop", ".pk-bar-ask-input", ".pk-bar-switch", ".pk-bar-x-music", ".pk-bar-chip"]) assert.ok(barCss.includes(selector), selector);
  assert.match(barCss.split("forced-colors")[1], /pk-bar-meter-fill/);
  assert.match(barCss, /width: min\(27rem, calc\(100% - 16px\)\)/);
});

test("the tests read files with \\r?\\n: a CRLF checkout is read the same", () => {
  const self = read(fileURLToPath(import.meta.url));
  const lines = self.split(/\r?\n/);
  assert.ok(lines.length > 100);
  for (const file of newFiles) assert.equal(read(join(shellDir, file)).replace(/\r\n/g, "\n").includes("\r"), false, `${file} has a stray CR`);
  assert.ok(/\r?\n/.test(barCss));
});

test("the preview page has the new scenes and shows the live intervals", () => {
  const source = read(join(devDir, "bar-preview.ts"));
  for (const id of ["timer", "done", "music", "paused", "nomusic", "usage", "today", "happened", "shelf", "emptyshelf", "quick", "feedsmore", "everything"]) assert.ok(new RegExp(`id: "${id}"`).test(source), id);
  assert.match(source, /intervals/);
  assert.match(source, /createStandIn\(\)\.controls|stand\.controls/);
});

// ================================================================== leaks

test("mount, every panel, a timer, music, a drop, an undo, close, dispose: nothing is left", async () => {
  const s = setup({ loud: true });
  s.open();
  for (const label of [MUSIC, TEA, "Today: 3", "What happened", "Shelf: 2", "Your bar"]) s.press(label);
  byText(s.panel(), "Quick controls").fire("click");
  s.field().fire("click");
  s.typeText("table");
  await wait(230);
  s.key(s.input(), "ArrowDown");
  s.key(s.input(), "Enter");
  s.press("Shelf: 2").fire("drop", {});
  await flush();
  s.press("What happened");
  byText(s.panel(), "Undo")?.fire("click");
  await s.standIn.ask({ type: "start-timer", minutes: 5, name: "x" });
  await flush();
  document.fire("keydown", { key: "Escape", target: s.theme });
  document.fire("keydown", { key: "Escape", target: s.theme });
  s.bar.dispose();
  s.bar.dispose();
  await wait(450);
  leaks.assertNone("after dispose");
  assert.equal(s.root.children.length, 0);
  assert.equal([...document.listeners.values()].flat().length, 0);
  assert.equal(s.standIn.controls.liveTimers(), 0);
});

// ======================================================= the calmer bar (180)

const everythingList = (panel) => byRole(panel, "list").find((e) => e.classList.contains("pk-bar-everything-list"));
const everythingRows = (panel) => (everythingList(panel) ? byClass(everythingList(panel), "pk-bar-everything-row") : []);
const rowStates = (rows) => Object.fromEntries(rows.map((r) => [r.part, r.state.kind === "none" ? "" : (r.state.count ?? r.state.percent ?? r.state.label?.text ?? r.state.words?.text)]));
const allMode = (snap, mode) => ({ bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((one) => (one.locked ? one : { ...one, mode })) } });

test("everythingRows: one row for each hidden part, none for a shown or a dropped one, states from the snapshot", () => {
  const vis = M.visibleParts(SAMPLE);
  const rows = M.everythingRows(SAMPLE, vis, []);
  assert.deepEqual(rows.map((r) => r.part), ["usage", "happened", "shelf"], "the sample's hidden parts, in the list's order");
  assert.deepEqual(rowStates(rows), { usage: 63, happened: SAMPLE.happened.items.length, shelf: 2 });
  assert.deepEqual(M.everythingRows(SAMPLE, vis, ["shelf"]).map((r) => r.part), ["usage", "happened"], "a dropped part is not repeated");
  const never = { ...SAMPLE, ...allMode(SAMPLE, "never") };
  const all = M.everythingRows(never, M.visibleParts(never), []);
  assert.deepEqual(all.map((r) => r.part), [...M.EVERYTHING_PARTS], "nine rows when everything is hidden");
  assert.ok(all.length <= 9);
  assert.equal(rowStates(all).who, "Sample chat model");
  assert.equal(rowStates(all).music, "Low Tide");
  const quiet = { ...never, music: { ...SAMPLE.music, track: null }, timers: { ...SAMPLE.timers, items: [] }, shelf: { ...SAMPLE.shelf, items: [] }, jobs: { ...SAMPLE.jobs, jobs: [] } };
  const none = rowStates(M.everythingRows(quiet, M.visibleParts(quiet), []));
  for (const part of ["music", "timers", "shelf", "running"]) assert.equal(none[part], "", `${part}: nothing to say, no zero`);
  const feed = { state: "unavailable", words: ours("Not yet.") };
  const down = { ...never, shelf: { ...SAMPLE.shelf, feed, items: [] }, timers: { ...SAMPLE.timers, feed, items: [] } };
  const words = rowStates(M.everythingRows(down, M.visibleParts(down), []));
  assert.equal(words.shelf, "Not yet.", "an unavailable feed says its words, never a zero");
  assert.equal(words.timers, "Not yet.");
  const shown = { ...SAMPLE, ...allMode(SAMPLE, "always") };
  assert.deepEqual(M.everythingRows(shown, M.visibleParts(shown), []), [], "with every part shown there is no list");
});

test("Everything: in More below the dropped rows, a press opens that part's panel under More and sends nothing", () => {
  const s = setup();
  s.open();
  const panel = s.press("Your bar");
  const list = everythingList(panel);
  assert.ok(list, "the list");
  assert.equal(list.getAttribute("role"), "list");
  assert.equal(textOf(byClass(panel, "pk-bar-everything-title")[0]), "Everything");
  const rows = everythingRows(panel);
  assert.deepEqual(rows.map((r) => r.getAttribute("aria-label")), ["Plan used, 63%", `What happened, ${SAMPLE.happened.items.length}`, "Shelf, 2"]);
  assert.ok(rows.every((r) => r.tagName === "BUTTON"));
  assert.ok(walk(panel).indexOf(list) < walk(panel).indexOf(byClass(panel, "pk-bar-parts")[0]), "above the choices");
  const before = s.calls.length;
  rows[2].fire("click");
  assert.equal(byRole(s.theme, "dialog").length, 1, "one panel at a time");
  assert.equal(s.panel().getAttribute("aria-label"), "Shelf");
  assert.equal(s.item("Your bar").getAttribute("aria-expanded"), "true", "placed under More");
  assert.deepEqual(real(s.calls.slice(before)), [], "a press opens a panel and sends nothing");
  s.bar.dispose();
});

test("Everything: the dropped rows stay first and are not repeated; a panel survives the part coming into use", () => {
  const tiny = setup({ width: 450, loud: true });
  tiny.open();
  const panel = tiny.press("Your bar");
  assert.ok(byClass(panel, "pk-bar-dropped").length >= 5);
  const nodes = walk(panel);
  assert.ok(nodes.indexOf(byClass(panel, "pk-bar-droplist")[0]) < nodes.indexOf(everythingList(panel)), "dropped first");
  const listed = everythingRows(panel).map((e) => e.getAttribute("aria-label"));
  assert.ok(!listed.some((l) => l.startsWith("Shelf")), "the dropped shelf is not repeated");
  assert.ok(listed.some((l) => l.startsWith("Plan used")), "the one the owner hid is listed");
  tiny.bar.dispose();
  screen = { width: 1366, height: 768 };

  let held = false;
  const s = setup({ patch: (snap) => ({ shelf: { ...snap.shelf, items: snap.shelf.items.map((one) => ({ ...one, heldFor: held ? "next-words" : null })) } }) });
  s.open();
  everythingRows(s.press("Your bar"))[2].fire("click");
  assert.equal(s.panel().getAttribute("aria-label"), "Shelf");
  held = true;
  s.controls.setMusic({ playing: false });
  assert.equal(s.panel().getAttribute("aria-label"), "Shelf", "the panel stays when its part comes into use");
  assert.ok(s.item("Shelf: 2"), "and the item is in the bar now");
  s.bar.dispose();
});

test("Everything: absent with every part shown; the lights panel opens on a light", () => {
  const s = setup({ patch: (snap) => allMode(snap, "always") });
  s.open();
  assert.equal(everythingList(s.press("Your bar")), undefined);
  s.bar.dispose();
  const lit = setup({ patch: (snap) => ({ bar: { ...snap.bar, choices: snap.bar.choices.map((one) => (one.part === "lights" ? { ...one, mode: "never" } : one)) } }) });
  lit.open();
  const row = everythingRows(lit.press("Your bar")).find((r) => r.getAttribute("aria-label").startsWith("What they can touch"));
  assert.equal(row.getAttribute("aria-label"), "What they can touch, 2");
  row.fire("click");
  assert.equal(lit.panel().getAttribute("aria-label"), "What they can touch");
  lit.bar.dispose();
});

test("width: the sample's nominal width is under what the old rule gave, and every part the new rule hides is in Everything", () => {
  const vis = M.visibleParts(SAMPLE);
  const old = M.nominalWidth({ ...vis, happened: "live", shelf: "live" });
  const calm = M.nominalWidth(vis);
  assert.ok(calm < old, `${calm} < ${old}`);
  // Measured on the preview: 946 px, 59 rem. The 47.5 rem the issue aims for is not reached with this sample.
  assert.ok(calm <= 59.5, `the sample's nominal width is ${calm} rem`);
  assert.deepEqual(M.everythingRows(SAMPLE, vis, []).map((r) => r.part), M.EVERYTHING_PARTS.filter((part) => vis[part] === "hidden"));
  assert.ok(M.nominalWidth(M.visibleParts({ ...SAMPLE, ...allMode(SAMPLE, "always") })) > calm);
  const list = [{ id: "fixed", width: 324, priority: 99, fixed: true }, ...M.EXTRA_PARTS.map((id) => ({ id, width: 100, priority: M.PRIORITY[id] })), { id: "lights", width: 80, priority: M.PRIORITY.lights }, { id: "who", width: 170, priority: M.PRIORITY.who }];
  assert.ok(M.fitBar(list, 700).dropped.every((id) => M.EXTRA_PARTS.includes(id)), "with Always for everything the six still go before lights and who");
});

test("the facts: no separator can start a line, each fact is its own node", () => {
  assert.ok(!/content:\s*["']\s*·/.test(barCss), "no separator text");
  assert.ok(!/\.pk-bar-fact\s*\+\s*\.pk-bar-fact/.test(barCss));
  assert.match(barCss, /\.pk-bar-facts\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(barCss, /\.pk-bar-fact:not\(:last-child\)\s*\{[^}]*border-inline-end/);
  const s = setup({ loud: true });
  s.open();
  const lines = byClass(s.press("Shelf: 2"), "pk-bar-facts");
  assert.ok(lines.length >= 2);
  for (const line of lines) {
    const facts = line.children.filter((e) => e.classList.contains("pk-bar-fact"));
    assert.ok(facts.length >= 2, "source, time, size");
    assert.equal(textOf(line), facts.map((f) => textOf(f)).join(""), "no glued text between the facts");
    assert.ok(facts.every((f) => !/[·|]/.test(textOf(f))));
  }
  s.bar.dispose();
});

test("words: Everything is drawn in the ten languages", () => {
  for (const code of LOCALES) {
    const s = setup({ locale: code });
    s.open();
    const panel = s.press(translate("Your bar", code));
    assert.equal(textOf(byClass(panel, "pk-bar-everything-title")[0]), translate("Everything", code), code);
    if (code !== "en") assert.notEqual(translate("Everything", code), "Everything", code);
    s.bar.dispose();
  }
});

// ============================================================ the Motion row

const motionChoices = (s) => byRole(byRole(s.panel(), "radiogroup")[2], "radio");
const quickPanel = (s) => {
  s.open();
  s.press(translate("Your bar", s.locale ?? "en"));
  byText(s.panel(), "Quick controls").fire("click");
};

test("quick controls: the Motion row asks once, follows the snapshot, shows unknown as Follow the system, and drawing sends nothing", async () => {
  const gate = deferred();
  const s = setup({ ask: (request, standIn) => (request.type === "set-motion" ? gate.promise : standIn.ask(request)) });
  quickPanel(s);
  const motions = () => real(s.calls).filter((c) => c.type === "set-motion");
  assert.deepEqual(motions(), [], "drawing the row, opening more and the panel send nothing");
  assert.equal(byRole(s.panel(), "radiogroup")[2].getAttribute("aria-label"), "Motion");
  assert.deepEqual(motionChoices(s).map(textOf), ["Follow the system", "Full", "Reduced"]);
  assert.equal(motionChoices(s)[0].getAttribute("aria-checked"), "true");
  motionChoices(s)[2].fire("click");
  motionChoices(s)[2].fire("click");
  assert.equal(motions().length, 1, "a second press while it is pending sends nothing");
  assert.equal(motionChoices(s)[2].getAttribute("aria-checked"), "false", "not changed by the press");
  gate.resolve({ ok: true });
  await flush();
  assert.deepEqual(motions(), [{ type: "set-motion", motion: "reduced" }]);
  assert.equal(motionChoices(s)[0].getAttribute("aria-checked"), "true", "the host did not change it, so it stays");
  await s.standIn.ask({ type: "set-motion", motion: "full" });
  assert.equal(motionChoices(s)[1].getAttribute("aria-checked"), "true", "a new snapshot is followed");
  assert.equal(motions().length, 1, "a snapshot change sends nothing");
  s.bar.dispose();
  const odd = setup({ patch: (snap) => ({ quick: { ...snap.quick, motion: "unknown" } }) });
  quickPanel(odd);
  assert.equal(motionChoices(odd)[0].getAttribute("aria-checked"), "true", "unknown shows as Follow the system");
  odd.bar.dispose();
  const away = setup({ patch: (snap) => ({ quick: { ...snap.quick, feed: { state: "unavailable", words: ours("Gone.") }, motion: "unknown" } }) });
  away.open();
  away.press("Your bar");
  byText(away.panel(), "Quick controls").fire("click");
  assert.equal(byRole(away.panel(), "radiogroup").length, 0, "no row when the quick feed is not live");
  away.bar.dispose();
});

test("words: Motion, Full and Reduced are drawn in the ten languages", () => {
  for (const code of LOCALES) {
    const s = setup({ locale: code });
    s.open();
    s.press(translate("Your bar", code));
    byText(s.panel(), translate("Quick controls", code)).fire("click");
    const text = textOf(s.panel());
    for (const word of ["Motion", "Full", "Reduced"]) {
      assert.ok(text.includes(translate(word, code)), `${code}: ${word}`);
      if (code !== "en") assert.notEqual(translate(word, code), word, `${code}: ${word} is translated`);
    }
    s.bar.dispose();
  }
});
