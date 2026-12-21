// The bar (src/shell/bar*.ts): the pure decisions, the bar and its four panels
// on a fake DOM driven through a spy on `host.ask`, the words in ten languages,
// the CSS and the sources as text, and what is left after dispose.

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
const { createStandIn, ours, outside, no, yes, unavailable, MAX_AREAS } = await import("../src/contract/index.ts");
const { translate, shellWords } = await import("../src/shell/words.ts");
// Every language is drawn below: read them all first (the app reads only the one it shows).
await (await import("../src/shell/words.ts")).loadAllWords();
const { LOCALES, dirOf } = await import("../src/shell/locale.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const devDir = fileURLToPath(new URL("../dev/", import.meta.url));
const leaks = watchLeaks();

// ---------------------------------------------------- a fake layout to measure
// The fake DOM measures nothing, so a rectangle is given by class: the screen,
// the rest tab, the bar and its cells, a panel's size, the two dots.

const Proto = document.createElement("div").constructor.prototype;
let screen = { width: 1366, height: 768 };
const CELLS = { "pk-bar-who": 170, "pk-bar-running": 105, "pk-bar-lights": 80 };
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
Proto.getBoundingClientRect = function () {
  const c = this.className.split(" ");
  if (c.includes("pk-bar-theme")) return box(0, 0, screen.width, screen.height);
  if (c.includes("pk-bar-tab")) return box(651, 0, 64, 37);
  if (c.includes("pk-plate") && c.includes("pk-bar")) return box(336, 0, 700, 46);
  if (c.includes("pk-bar-panel")) return box(0, 0, 360, 300);
  for (const [name, width] of Object.entries(CELLS)) if (c.includes(name)) return box(400, 0, width, 44);
  if (c.includes("pk-dog")) return box(653, 9, 60, 31);
  if (c.includes("pk-bar-dot")) return this.parentNode?.className.includes("pk-bar-tab") ? box(656, 3, 54, 30) : box(346, 2, 40, 44);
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
const GEOMETRY = ["set-press-areas", "set-dot-places"];
const real = (calls) => calls.filter((call) => !GEOMETRY.includes(call.type));
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};

/** A host over the stand-in with a spy on `ask`, and a way to change what the theme sees. */
const LATER = ["music", "timers", "usage", "today", "happened", "shelf"];
/** The six parts of the second issue are tested in shell-bar-panels.test.mjs; here they are chosen "never" so this file reads the first issue's bar. */
const hideLater = (snap) => ({ bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => (LATER.includes(c.part) ? { ...c, mode: "never" } : c)) } });

function setup({ locale = "en", ask, patch, dir, later = false } = {}) {
  const standIn = createStandIn();
  const calls = [];
  const homes = [];
  const view = () => {
    const base = standIn.snapshot();
    const hidden = later ? base : { ...base, ...hideLater(base) };
    return patch ? { ...hidden, ...(typeof patch === "function" ? patch(hidden) : patch) } : hidden;
  };
  const host = {
    version: standIn.version,
    snapshot: view,
    subscribe: (listener) => standIn.subscribe(listener),
    ask: (request) => {
      calls.push(request);
      return ask ? ask(request, standIn) : standIn.ask(request);
    },
    find: standIn.find,
    streams: standIn.streams,
  };
  const root = dom.root();
  const bar = mountBar(root, host, { locale, onHome: () => homes.push(1), ...(dir ? { dir } : {}) });
  const theme = root.children[0];
  const toolbar = byRole(theme, "toolbar")[0];
  const open = () => bar.openBar();
  const item = (label) => byLabel(toolbar, label);
  return { root, theme, toolbar, bar, host, standIn, calls, homes, open, item, controls: standIn.controls };
}

const SAMPLE = createStandIn().snapshot();
const RUNNING_LABEL = "Running: 4. Needs you";
const WHO_LABEL = "Who's here: Sample chat model answers";
const openPanel = (s, label) => {
  s.item(label).fire("click");
  return byRole(s.theme, "dialog")[0];
};

// ============================================================ the pure model

test("visibleParts: every mode, in use or not, feed live or not; ask and quick always", () => {
  const input = (choices, patch = {}) => ({ ...SAMPLE, bar: { feed: SAMPLE.bar.feed, choices }, ...patch });
  const choice = (part, mode) => ({ part, mode, locked: false });
  const idle = {
    people: { feed: SAMPLE.people.feed, people: SAMPLE.people.people.map((p) => ({ ...p, current: false })) },
    jobs: { ...SAMPLE.jobs, jobs: [] },
    questions: { feed: SAMPLE.questions.feed, questions: [] },
    lights: { ...SAMPLE.lights, lights: SAMPLE.lights.lights.map((l) => ({ ...l, state: "idle", uses: [] })) },
  };
  const whenInUse = [choice("who", "when-in-use"), choice("running", "when-in-use"), choice("lights", "when-in-use")];
  const all = (mode) => ["who", "running", "lights"].map((part) => choice(part, mode));

  const busy = M.visibleParts(input(whenInUse));
  assert.deepEqual([busy.who, busy.running, busy.lights], ["live", "live", "live"]);
  assert.deepEqual(busy.lightIds, ["see", "hear"], "only lights in use");
  assert.equal(busy.ask, true);
  assert.equal(busy.quick, true);

  const quiet = M.visibleParts(input(whenInUse, idle));
  assert.deepEqual([quiet.who, quiet.running, quiet.lights], ["hidden", "hidden", "hidden"]);
  assert.deepEqual(quiet.lightIds, []);

  const always = M.visibleParts(input(all("always"), idle));
  assert.deepEqual([always.who, always.running, always.lights], ["live", "live", "live"]);
  assert.deepEqual(always.lightIds, ["see", "hear", "act"], "always draws every light, in use or not");

  const never = M.visibleParts(input(all("never")));
  assert.deepEqual([never.who, never.running, never.lights], ["hidden", "hidden", "hidden"]);

  for (const odd of [all("unknown"), []]) {
    const acts = M.visibleParts(input(odd));
    assert.deepEqual([acts.who, acts.running, acts.lights], ["live", "live", "live"], "unknown or missing acts as when-in-use");
    assert.deepEqual(M.visibleParts(input(odd, idle)).who, "hidden");
  }
  assert.equal(M.modeOf([choice("ask", "never")], "ask"), "always");
  assert.equal(M.modeOf([choice("quick", "unknown")], "quick"), "always");

  const away = { state: "unavailable", words: ours("Not fed.") };
  const gone = { people: { feed: away, people: [] }, jobs: { ...SAMPLE.jobs, feed: away, jobs: [] }, lights: { ...SAMPLE.lights, feed: away } };
  const feedAlways = M.visibleParts(input(all("always"), gone));
  assert.deepEqual([feedAlways.who, feedAlways.running, feedAlways.lights], ["feed", "feed", "feed"]);
  assert.deepEqual(feedAlways.lightIds, []);
  for (const mode of ["when-in-use", "never", "unknown"]) {
    const hidden = M.visibleParts(input(all(mode), gone));
    assert.deepEqual([hidden.who, hidden.running, hidden.lights], ["hidden", "hidden", "hidden"], mode);
  }
});

test("needsYou, rosetteFor and clockTime", () => {
  assert.equal(M.needsYou(SAMPLE), true);
  const calm = { jobs: { ...SAMPLE.jobs, jobs: SAMPLE.jobs.jobs.map((j) => ({ ...j, needsYou: false })) }, questions: { feed: SAMPLE.questions.feed, questions: [] } };
  assert.equal(M.needsYou(calm), false);
  assert.equal(M.needsYou({ ...calm, questions: SAMPLE.questions }), true, "an open question needs the user");
  const away = { state: "unavailable", words: ours("x") };
  assert.equal(M.needsYou({ jobs: { ...SAMPLE.jobs, feed: away }, questions: { ...SAMPLE.questions, feed: away } }), false);
  assert.deepEqual(["claude-code", "gemini-cli", "codexa", "local-1", "m-chat", "", null, undefined, "Claude"].map(M.rosetteFor), ["claude", "gemini", "codex", "local", "other", "other", "other", "other", "claude"]);
  const at = Date.UTC(2023, 10, 14, 22, 13);
  assert.equal(M.clockTime(at, "en", "UTC"), "10:13 PM");
  assert.equal(M.clockTime(at, "zh-Hans", "UTC"), "22:13");
  for (const code of LOCALES) assert.match(M.clockTime(at, code, "UTC"), /(10|22)[:.]13/, code);
  assert.ok(!/[٠-٩۰-۹०-९০-৯]/.test(M.clockTime(at, "ar", "UTC") + M.clockTime(at, "hi", "UTC") + M.clockTime(at, "bn", "UTC")));
});

test("fitBar: lowest first, the later of two equals, never the fixed ones, all kept when they fit", () => {
  const item = (id, width, priority, extra = {}) => ({ id, width, priority, ...extra });
  const items = [
    item("fixed", 300, 99, { fixed: true }),
    item("running", 100, M.PRIORITY.running, { needs: true }),
    item("who", 100, M.PRIORITY.who),
    item("lights", 100, M.PRIORITY.lights, { lights: ["see", "hear"] }),
    item("music", 100, M.PRIORITY.later),
    item("timers", 100, M.PRIORITY.later),
  ];
  assert.deepEqual(M.fitBar(items, 800).dropped, []);
  assert.deepEqual(M.fitBar(items, 800).kept, ["fixed", "running", "who", "lights", "music", "timers"]);
  assert.deepEqual(M.fitBar(items, 700).dropped, ["timers"], "of two equals the later one goes first");
  assert.deepEqual(M.fitBar(items, 500).dropped, ["lights", "music", "timers"], "then lights, in bar order");
  const smaller = M.fitBar(items, 400);
  assert.deepEqual(smaller.dropped, ["who", "lights", "music", "timers"]);
  assert.deepEqual(smaller.lights, ["see", "hear"], "a dropped light in use is reported");
  assert.equal(smaller.needs, false);
  const tiny = M.fitBar(items, 10);
  assert.deepEqual(tiny.kept, ["fixed"], "the fixed ones are never dropped");
  assert.equal(tiny.needs, true, "a dropped need is reported");
  assert.deepEqual(M.fitBar([], 0).kept, []);
});

test("placePanel: halves, clamping, the request window, right to left", () => {
  const screenSize = { width: 1366, height: 768 };
  const size = { width: 360, height: 300 };
  const at = (x, width = 80, rtl = false, room = null) => M.placePanel({ x, width, barBottom: 46 }, size, screenSize, room, rtl);
  assert.deepEqual(at(500), { x: 492, y: 56 }, "left half: its left edge is the item's left minus 8");
  assert.deepEqual(at(900), { x: 628, y: 56 }, "right half: its right edge is the item's right plus 8");
  assert.deepEqual(at(2), { x: 8, y: 56 }, "kept 8 from the left edge");
  assert.deepEqual(at(1350, 14), { x: 998, y: 56 }, "kept 8 from the right edge");
  for (const x of [500, 900, 2, 640, 1200]) {
    const mirrored = at(1366 - x - 80, 80, true);
    const plain = at(x);
    assert.equal(mirrored.x, 1366 - plain.x - 360, `right to left mirrors at ${x}`);
  }
  const room = { feed: SAMPLE.requestRoom.feed, shown: true, count: 1, notes: [], place: { edge: "top", align: "center", top: 52, width: 368, height: 220 } };
  assert.deepEqual(at(500, 80, false, room), { x: 492, y: 284 }, "below the request window: 52 + 220 + 12");
  assert.deepEqual(at(2, 80, false, room), { x: 8, y: 56 }, "no overlap, no move");
  assert.deepEqual(at(500, 80, false, { ...room, shown: false }), { x: 492, y: 56 }, "a request window that is not shown changes nothing");
  assert.deepEqual(at(500, 80, false, { ...room, place: null }), { x: 492, y: 56 });
  assert.equal(M.roomBelow(284, 768), 476);
  assert.equal(M.roomBelow(900, 768), 0);
});

test("isElsewhere, escStep and moveFocus", () => {
  const rects = [{ x: 336, y: 0, width: 700, height: 46 }, { x: 500, y: 300, width: 360, height: 300 }];
  for (const point of [{ x: 336, y: 0 }, { x: 1035, y: 45 }, { x: 500, y: 300 }, { x: 859, y: 599 }]) assert.equal(M.isElsewhere(point, rects), false, JSON.stringify(point));
  for (const point of [{ x: 335, y: 10 }, { x: 1036, y: 10 }, { x: 600, y: 46 }, { x: 860, y: 400 }, { x: 0, y: 0 }]) assert.equal(M.isElsewhere(point, rects), true, JSON.stringify(point));
  assert.equal(M.isElsewhere({ x: 1, y: 1 }, []), true);
  assert.equal(M.escStep({ form: true, panel: true, bar: true }), "form");
  assert.equal(M.escStep({ form: false, panel: true, bar: true }), "panel");
  assert.equal(M.escStep({ form: false, panel: false, bar: true }), "bar");
  assert.equal(M.escStep({ form: false, panel: false, bar: false }), "none");
  assert.equal(M.moveFocus("ArrowRight", 1, 5, false), 2);
  assert.equal(M.moveFocus("ArrowLeft", 1, 5, false), 0);
  assert.equal(M.moveFocus("ArrowRight", 1, 5, true), 0, "swapped in right to left");
  assert.equal(M.moveFocus("ArrowLeft", 1, 5, true), 2);
  assert.equal(M.moveFocus("ArrowLeft", 0, 5, false), 0, "no wrap at the start");
  assert.equal(M.moveFocus("ArrowRight", 4, 5, false), 4, "no wrap at the end");
  assert.equal(M.moveFocus("Home", 3, 5, false), 0);
  assert.equal(M.moveFocus("End", 1, 5, true), 4);
  assert.equal(M.moveFocus("a", 3, 5, false), 3);
  assert.equal(M.moveFocus("End", 0, 0, false), 0);
});

test("pressAreas and dotPlaces: whole pixels, in range, never the request window, at most MAX_AREAS", () => {
  const [area] = M.pressAreas([{ x: 10.2, y: 0, width: 20.1, height: 30.4 }], null, 1366);
  assert.deepEqual(area, { x: 10, y: 0, width: 21, height: 31 });
  assert.deepEqual(M.pressAreas([{ x: 4100, y: 0, width: 50, height: 50 }, { x: 5, y: 5, width: 0, height: 20 }, { x: -20, y: -4, width: 60, height: 30 }], null, 1366), [{ x: 0, y: 0, width: 40, height: 26 }]);
  const room = { feed: SAMPLE.requestRoom.feed, shown: true, count: 1, notes: [], place: { edge: "top", align: "center", top: 20, width: 368, height: 100 } };
  const areas = M.pressAreas([{ x: 336, y: 0, width: 700, height: 46 }], room, 1366);
  assert.ok(areas.length >= 2);
  const hole = { x: 499, y: 20, width: 368, height: 100 };
  for (const a of areas) {
    const over = a.x < hole.x + hole.width && hole.x < a.x + a.width && a.y < hole.y + hole.height && hole.y < a.y + a.height;
    assert.equal(over, false, `${JSON.stringify(a)} touches the request window`);
    assert.ok(Number.isInteger(a.x) && Number.isInteger(a.y) && Number.isInteger(a.width) && Number.isInteger(a.height) && a.width > 0 && a.height > 0);
  }
  assert.equal(M.pressAreas(Array.from({ length: 40 }, (_, i) => ({ x: i * 10, y: 0, width: 5, height: 5 })), null, 1366).length, MAX_AREAS);
  assert.deepEqual(M.dotPlaces({ x: 683.4, y: 17.6 }, { x: 366, y: 23 }), { rest: { x: 683, y: 18 }, bar: { x: 366, y: 23 }, home: { x: 366, y: 23 } });
  assert.equal(M.sameAreas([area], [{ ...area }]), true);
  assert.equal(M.sameAreas([area], []), false);
  assert.equal(M.sameDots(null, M.dotPlaces({ x: 1, y: 1 }, { x: 2, y: 2 })), false);
});

// ============================================================ the bar, mounted

test("the structure: roles, one tab stop, the items in order, nothing drawn for the later parts", () => {
  const s = setup();
  assert.equal(s.theme.className, "pk-look pk-bar-theme");
  assert.equal(s.theme.dataset.look, "glass");
  assert.equal(s.theme.lang, "en");
  assert.equal(s.theme.dir, "ltr");
  assert.equal(s.toolbar.getAttribute("aria-label"), "Peika");
  assert.equal(s.toolbar.getAttribute("aria-orientation"), "horizontal");
  const items = walk(s.toolbar).filter((e) => e.tagName === "BUTTON");
  assert.deepEqual(items.map((e) => e.getAttribute("aria-label")), ["Open Home. Something needs you", WHO_LABEL, RUNNING_LABEL, "Seeing: In use", "Hearing: In use", null, "Your bar"]);
  assert.deepEqual(items.map((e) => e.getAttribute("tabindex")), ["0", "-1", "-1", "-1", "-1", "-1", "-1"], "one tab stop");
  const field = byClass(s.toolbar, "pk-bar-ask")[0];
  assert.equal(field.getAttribute("aria-expanded"), "false", "the field opens the ask panel");
  assert.equal(field.getAttribute("aria-disabled"), null);
  assert.equal(textOf(field), "Ask, find or doCtrl K");
  assert.equal(field.listeners.get("keydown"), undefined, "and binds no key of its own");
  assert.equal(document.listeners.get("keydown").length, 1, "the only key listener of the document is the one for Esc and Ctrl K");
  assert.equal(byClass(s.theme, "pk-dog")[0].getAttribute("aria-label"), "Open Home. Something needs you", "the dog");
  for (const word of ["Music", "Timers", "Plan used", "Today", "What happened", "Shelf", "Quick controls"]) assert.ok(!textOf(s.theme).includes(word), word);
  assert.equal(items[1].getAttribute("aria-controls") !== null, true);
  assert.equal(items[2].getAttribute("aria-expanded"), "false");
  s.bar.dispose();
});

test("the dog at rest opens Home, never the wide bar, and is down behind it; Home's close button takes Home away", () => {
  const s = setup();
  const dog = byClass(s.theme, "pk-dog")[0];
  assert.deepEqual([dog.dataset.up, dog.tabIndex], ["true", 0]);
  dog.fire("click");
  assert.equal(s.theme.dataset.size, "home");
  assert.equal(s.homes.length, 1);
  assert.deepEqual([dog.dataset.up, dog.tabIndex], [undefined, -1], "behind the bar");
  const close = byClass(s.theme, "pk-home-x")[0];
  assert.equal(close.getAttribute("aria-label"), "Close Home");
  assert.equal(document.activeElement, close, "a press opened it: the focus is on what closes it");
  close.fire("click");
  assert.equal(document.activeElement, dog, "and goes back to him");
  assert.equal(dog.dataset.up, "true");
  assert.equal(dog.getAttribute("aria-label"), "Open Home. Something needs you");
  assert.notEqual(s.theme.dataset.size, "bar");
  assert.equal(s.theme.dataset.size, "rest");
  s.bar.dispose();
});

test("the wide bar, when it is opened: its dot opens Home, tells onHome once and sends nothing else", () => {
  const s = setup();
  assert.equal(s.theme.dataset.size, "rest");
  const before = s.calls.length;
  s.open();
  assert.equal(s.theme.dataset.size, "bar");
  assert.equal(document.activeElement, byLabel(s.toolbar, "Open Home. Something needs you"), "the bar's dot has the focus");
  assert.equal(s.homes.length, 0, "opening is not Home");
  s.item("Open Home. Something needs you").fire("click");
  assert.equal(s.homes.length, 1);
  assert.equal(s.theme.dataset.size, "home", "Home opens without waiting for onHome");
  assert.deepEqual(real(s.calls.slice(before)), []);
  s.bar.dispose();
});

test("sends nothing by itself: only press areas and dot places, and only when they change", async () => {
  const s = setup();
  assert.deepEqual(s.calls.map((c) => c.type).sort(), ["set-dot-places", "set-press-areas"], "at mount");
  assert.equal(s.calls.find((c) => c.type === "set-press-areas").size, "rest");
  const at = s.calls.length;
  s.open();
  openPanel(s, RUNNING_LABEL);
  openPanel(s, WHO_LABEL);
  s.controls.addJob({ ...SAMPLE.jobs.jobs[0], id: "j-extra" });
  await flush();
  s.item(WHO_LABEL).fire("click");
  document.fire("keydown", { key: "Escape", target: s.toolbar });
  await flush();
  const after = s.calls.slice(at);
  assert.deepEqual(real(after), [], "no ask but geometry");
  const areas = after.filter((c) => c.type === "set-press-areas");
  assert.ok(areas.every((c) => c.size === "bar" || c.size === "rest"));
  for (let i = 1; i < areas.length; i++) assert.notDeepEqual(areas[i], areas[i - 1], "only when changed");
  const bar = areas.find((c) => c.size === "bar" && c.areas.length === 1);
  assert.deepEqual(bar.areas, [{ x: 336, y: 0, width: 700, height: 46 }], "the plate");
  const withPanel = areas.find((c) => c.areas.length === 2);
  assert.ok(withPanel, "the plate and the open panel");
  assert.ok(withPanel.areas.length <= MAX_AREAS);
  const dots = s.calls.filter((c) => c.type === "set-dot-places");
  assert.equal(dots.length, 1, "the dots did not move, so they were told once");
  assert.deepEqual(dots[0].places, { rest: { x: 683, y: 25 }, bar: { x: 366, y: 24 }, home: { x: 683, y: 25 } }, "at rest and under Home: the dog");
  s.bar.dispose();
});

test("one panel at a time: opening a second closes the first; pressing the open item closes it", () => {
  const s = setup();
  s.open();
  const running = openPanel(s, RUNNING_LABEL);
  assert.equal(running.getAttribute("aria-label"), "What's running");
  assert.equal(s.item(RUNNING_LABEL).getAttribute("aria-expanded"), "true");
  assert.equal(running.id, s.item(RUNNING_LABEL).getAttribute("aria-controls"));
  const who = openPanel(s, WHO_LABEL);
  assert.equal(byRole(s.theme, "dialog").length, 1, "one dialog in the document");
  assert.equal(who.getAttribute("aria-label"), "Who's here");
  assert.equal(s.item(RUNNING_LABEL).getAttribute("aria-expanded"), "false");
  assert.equal(s.item(WHO_LABEL).getAttribute("aria-expanded"), "true");
  s.item(WHO_LABEL).fire("click");
  assert.equal(byRole(s.theme, "dialog").length, 0, "the body does not exist when closed");
  assert.equal(document.activeElement, s.item(WHO_LABEL), "the focus goes back to the item");
  openPanel(s, "Seeing: In use");
  assert.equal(byRole(s.theme, "dialog")[0].getAttribute("aria-label"), "What they can touch");
  openPanel(s, "Your bar");
  assert.equal(byRole(s.theme, "dialog")[0].getAttribute("aria-label"), "Your bar");
  assert.equal(byRole(s.theme, "dialog").length, 1);
  const panel = byRole(s.theme, "dialog")[0];
  const order = s.theme.children.find((e) => e.classList.contains("pk-bar-stage-bar")).children;
  assert.deepEqual(order.map((e) => e.getAttribute("role")), ["toolbar", "dialog"], "the panel follows the bar in the document");
  assert.equal(byClass(panel, "pk-bar-close")[0].getAttribute("aria-label"), "Close");
  byClass(panel, "pk-bar-close")[0].fire("click");
  assert.equal(byRole(s.theme, "dialog").length, 0);
  s.bar.dispose();
});

test("Esc steps one at a time; a press elsewhere only closes; a press on a plate is inside", () => {
  const s = setup();
  s.open();
  openPanel(s, RUNNING_LABEL);
  document.fire("keydown", { key: "Escape", target: s.item(RUNNING_LABEL) });
  assert.equal(byRole(s.theme, "dialog").length, 0, "Esc closes the panel");
  assert.equal(s.theme.dataset.size, "bar");
  assert.equal(document.activeElement, s.item(RUNNING_LABEL), "to the item");
  document.fire("keydown", { key: "Escape", target: s.item(RUNNING_LABEL) });
  assert.equal(s.theme.dataset.size, "rest", "then the bar");
  assert.equal(document.activeElement, byClass(s.theme, "pk-dog")[0], "to the dog");
  const calls = s.calls.length;
  document.fire("keydown", { key: "Escape", target: document.body });
  assert.equal(s.theme.dataset.size, "rest", "nothing open: nothing to close");
  document.fire("keydown", { key: "Escape", target: dom.root() });
  document.fire("keydown", { key: "a", target: document.body });

  s.open();
  openPanel(s, RUNNING_LABEL);
  s.theme.fire("pointerdown", { clientX: 450, clientY: 20 });
  assert.equal(byRole(s.theme, "dialog").length, 1, "a press on the bar is inside");
  s.theme.fire("pointerdown", { clientX: 10, clientY: 500 });
  assert.equal(byRole(s.theme, "dialog").length, 0, "a press elsewhere closes the panel");
  assert.equal(s.theme.dataset.size, "bar");
  s.theme.fire("pointerdown", { clientX: 10, clientY: 500 });
  assert.equal(s.theme.dataset.size, "rest");
  assert.deepEqual(real(s.calls.slice(calls)), [], "Esc and a press elsewhere ask nothing");
  s.bar.dispose();
});

test("arrow keys, Home and End move the one tab stop; right to left swaps them; no wrap", () => {
  const s = setup();
  s.open();
  const buttons = () => walk(s.toolbar).filter((e) => e.tagName === "BUTTON");
  const press = (key, from) => s.toolbar.fire("keydown", { key, target: from });
  let at = buttons()[0];
  const labelAt = () => buttons().map((b) => b.getAttribute("tabindex"));
  document.activeElement = at;
  for (let i = 1; i < buttons().length; i++) {
    press("ArrowRight", buttons()[i - 1]);
    assert.equal(document.activeElement, buttons()[i]);
    buttons()[i].fire("focus");
    assert.equal(buttons()[i].getAttribute("tabindex"), "0");
  }
  assert.equal(labelAt().filter((x) => x === "0").length, 1, "still one tab stop");
  const last = buttons().at(-1);
  press("ArrowRight", last);
  assert.equal(document.activeElement, last, "no wrap at the end");
  press("Home", last);
  assert.equal(document.activeElement, buttons()[0]);
  press("ArrowLeft", buttons()[0]);
  assert.equal(document.activeElement, buttons()[0], "no wrap at the start");
  press("End", buttons()[0]);
  assert.equal(document.activeElement, last);
  const event = s.toolbar.fire("keydown", { key: "ArrowLeft", target: last });
  assert.equal(event.defaultPrevented, true);
  s.bar.dispose();

  const rtl = setup({ locale: "ar" });
  rtl.open();
  const rb = walk(rtl.toolbar).filter((e) => e.tagName === "BUTTON");
  rtl.toolbar.fire("keydown", { key: "ArrowLeft", target: rb[0] });
  assert.equal(document.activeElement, rb[1], "Left goes on in Arabic");
  rtl.toolbar.fire("keydown", { key: "ArrowRight", target: rb[1] });
  assert.equal(document.activeElement, rb[0]);
  rtl.bar.dispose();
});

test("small screens: parts are dropped, lowest first, and 'More' carries their need and lights", () => {
  screen = { width: 500, height: 768 };
  const s = setup();
  s.open();
  const labels = walk(s.toolbar).filter((e) => e.tagName === "BUTTON").map((e) => e.getAttribute("aria-label"));
  assert.deepEqual(labels, ["Open Home. Something needs you", RUNNING_LABEL, null, "Your bar"], "lights, then who, are dropped; the dot, the field and More stay");
  const more = s.item("Your bar");
  assert.equal(byClass(more, "pk-bar-need").length, 0, "the running item is kept, so no ring is needed on More");
  assert.equal(byClass(more, "pk-bar-mini").length, 2, "a small light for each light in use that was dropped");
  const panel = openPanel(s, "Your bar");
  const rows = byClass(panel, "pk-bar-dropped").map((e) => e.textContent);
  assert.deepEqual(rows, [WHO_LABEL, "What they can touch"], "the dropped parts come first");
  byClass(panel, "pk-bar-dropped")[0].fire("click");
  const who = byRole(s.theme, "dialog");
  assert.equal(who.length, 1);
  assert.equal(who[0].getAttribute("aria-label"), "Who's here");
  document.fire("keydown", { key: "Escape", target: who[0] });
  assert.equal(document.activeElement, s.item("Your bar"), "focus goes to More when the item was dropped");
  s.bar.dispose();

  screen = { width: 400, height: 768 };
  const tiny = setup();
  const dropped = walk(tiny.toolbar).filter((e) => e.tagName === "BUTTON").map((e) => e.getAttribute("aria-label"));
  assert.ok(!dropped.includes(RUNNING_LABEL));
  assert.equal(byClass(tiny.item("Your bar"), "pk-bar-need").length, 1, "a dropped need shows a ring on More");
  assert.equal(tiny.item("Your bar").getAttribute("aria-describedby") !== null, true);
  tiny.bar.dispose();

  screen = { width: 1366, height: 768 };
  const wide = setup();
  assert.equal(walk(wide.toolbar).filter((e) => e.tagName === "BUTTON").length, 7, "all kept when they fit");
  wide.bar.dispose();
});

test("a panel follows its item, clears the request window, and closes when its data is gone", async () => {
  const s = setup();
  s.open();
  const panel = openPanel(s, RUNNING_LABEL);
  assert.equal(panel.style.left, "392px", "under the item (left half): its left minus 8");
  assert.equal(panel.style.top, "284px", "below Peika's request window");
  s.controls.setRequestRoom({ ...SAMPLE.requestRoom, shown: false, count: 0, place: null });
  await flush();
  assert.equal(byRole(s.theme, "dialog")[0].style.top, "56px", "back under the bar once the request is gone");
  assert.equal(byRole(s.theme, "dialog").length, 1);
  await s.host.ask({ type: "stop-everything" });
  await flush();
  assert.equal(byRole(s.theme, "dialog").length, 0, "the last job and question are gone: the panel closes");
  assert.equal(document.activeElement, s.item("Open Home"), "and the focus is on the dot, the item being gone");
  s.bar.dispose();
});

// ============================================================ the panels

test("What's running: Stop sends one stop-job; a second press while it waits is no second ask; rows follow the snapshot", async () => {
  const wait = deferred();
  const s = setup({ ask: (request, standIn) => (request.type === "stop-job" ? wait.promise : standIn.ask(request)) });
  s.open();
  const panel = openPanel(s, RUNNING_LABEL);
  assert.equal(byClass(panel, "pk-bar-row").length, 4);
  assert.equal(textOf(byClass(panel, "pk-bar-row")[0]), "Summer pagesBuilding the pagesStop");
  const stop = () => byClass(panel, "pk-action").filter((b) => b.textContent === "Stop")[0];
  stop().fire("click");
  stop().fire("click");
  assert.deepEqual(real(s.calls), [{ type: "stop-job", id: "j-summer" }]);
  assert.equal(stop().disabled, true, "disabled from the press until the host answers");
  wait.resolve({ ok: true });
  await flush();
  assert.equal(byClass(panel, "pk-bar-row").length, 4, "the row stays: it follows the snapshot, not the press");
  assert.ok(!stop().disabled);
  s.bar.dispose();
});

test("Stop everything is one ask, one press, no confirmation; refusals disable with the reason; stopping and paused are shown", async () => {
  const s = setup();
  s.open();
  const panel = openPanel(s, RUNNING_LABEL);
  const all = byText(panel, "Stop everything");
  all.fire("click");
  all.fire("click");
  assert.deepEqual(real(s.calls), [{ type: "stop-everything" }]);
  await flush();
  assert.equal(byClass(s.theme, "pk-bar-row").length, 0);
  s.bar.dispose();

  const refused = setup({
    patch: (snap) => ({
      jobs: {
        ...snap.jobs,
        stopEverything: no("Not now."),
        jobs: [
          { ...snap.jobs.jobs[0], stop: no("Codex cannot be stopped here."), state: "paused" },
          { ...snap.jobs.jobs[1], state: "stopping" },
        ],
      },
    }),
  });
  refused.open();
  const view = openPanel(refused, "Running: 2. Needs you");
  const stop = byText(view, "Stop");
  assert.equal(stop.disabled, true);
  assert.equal(stop.title, "Codex cannot be stopped here.");
  assert.equal(byText(view, "Stop everything").disabled, true);
  assert.equal(byText(view, "Stop everything").title, "Not now.");
  assert.ok(textOf(view).includes("Paused"));
  assert.ok(textOf(view).includes("Stopping…"));
  assert.equal(byText(view, "Stop").length === undefined, true);
  assert.equal(walk(view).filter((e) => e.tagName === "BUTTON" && e.textContent === "Stop").length, 1, "a stopping job has no Stop");
  refused.bar.dispose();
});

test("Questions: a choice sends answer-question with its id only; the panel asks for Peika's window and never says answered, sent or done", async () => {
  const s = setup();
  s.open();
  const panel = openPanel(s, RUNNING_LABEL);
  assert.equal(byClass(panel, "pk-bar-q").length, 2);
  assert.ok(textOf(panel).includes("Claude Code asks"));
  assert.ok(textOf(panel).includes("Which pier is the default?"));
  const choices = byClass(panel, "pk-bar-choices")[0].children;
  assert.deepEqual(choices.map((b) => b.textContent), ["Town quay", "North pier"]);
  assert.ok(choices.every((b) => b.getAttribute("aria-pressed") === "false" && !b.disabled), "nothing is chosen by default");
  choices[1].fire("click");
  choices[1].fire("click");
  assert.deepEqual(real(s.calls), [{ type: "answer-question", id: "q-pier", choiceIds: ["c-north"] }]);
  await flush();
  const after = byClass(byRole(s.theme, "dialog")[0], "pk-bar-choices")[0].children;
  assert.equal(after[1].getAttribute("aria-pressed"), "true");
  assert.equal(after[0].getAttribute("aria-pressed"), "false");
  assert.ok(after.every((b) => b.disabled), "the question's choices are disabled");
  after[0].fire("click");
  assert.equal(real(s.calls).length, 1, "no second press");
  const text = textOf(byRole(s.theme, "dialog")[0]);
  assert.ok(text.includes("Confirm in Peika's window"));
  assert.ok(!/answered|\bsent\b|\bdone\b|sending/i.test(text), text);
  assert.ok(!/all/i.test(walk(panel).filter((e) => e.tagName === "BUTTON").map((b) => b.textContent).join(" ")), "no answer-all");
  // Closing and opening again does not forget what is already proposed.
  s.item(RUNNING_LABEL).fire("click");
  openPanel(s, RUNNING_LABEL);
  const again = byClass(byRole(s.theme, "dialog")[0], "pk-bar-choices")[0].children;
  assert.ok(again.every((b) => b.disabled));
  assert.equal(again[1].getAttribute("aria-pressed"), "true");
  again[0].fire("click");
  assert.equal(real(s.calls).length, 1);
  s.bar.dispose();
});

test("Questions: multi sends the ticked choices once; free text sends the words; a question answered in Peika's window is disabled with its reason; a refusal is shown in the shared words", async () => {
  const s = setup();
  s.controls.addQuestion({
    id: "q-multi", from: { kind: "agent", id: null, name: outside("Gemini CLI") }, sessionId: null, jobId: null, text: outside("Which pages?"),
    choices: [{ id: "a", label: outside("Home"), note: null }, { id: "b", label: outside("Fares"), note: outside("Busy.") }], multi: true, freeText: false, at: 1, answerHere: yes,
  });
  s.controls.addQuestion({ id: "q-free", from: { kind: "agent", id: null, name: outside("Codex") }, sessionId: null, jobId: null, text: outside("A name?"), choices: [], multi: false, freeText: true, at: 2, answerHere: yes });
  s.open();
  const panel = openPanel(s, RUNNING_LABEL);
  const card = (text) => byClass(byRole(s.theme, "dialog")[0], "pk-bar-q").find((q) => textOf(q).includes(text));
  const suggestMulti = () => walk(card("Which pages?")).filter((e) => e.tagName === "BUTTON" && e.textContent === "Suggest");
  const checks = byClass(card("Which pages?"), "pk-bar-check");
  assert.equal(checks.length, 2);
  assert.equal(suggestMulti()[0].disabled, true, "nothing ticked: nothing to suggest");
  checks[0].checked = true;
  checks[0].fire("change");
  const live = byClass(card("Which pages?"), "pk-bar-check");
  live[1].checked = true;
  live[1].fire("change");
  suggestMulti()[0].fire("click");
  suggestMulti()[0].fire("click");
  assert.deepEqual(real(s.calls), [{ type: "answer-question", id: "q-multi", choiceIds: ["a", "b"] }]);
  await flush();

  const field = byClass(card("A name?"), "pk-bar-field")[0];
  assert.equal(field.maxLength, 120);
  field.value = "Quay times";
  field.fire("input");
  const suggestFree = walk(card("A name?")).find((e) => e.tagName === "BUTTON" && e.textContent === "Suggest");
  assert.ok(!suggestFree.disabled);
  suggestFree.fire("click");
  assert.deepEqual(real(s.calls).at(-1), { type: "answer-question", id: "q-free", choiceIds: [], text: "Quay times" });
  await flush();

  const locked = byClass(byRole(s.theme, "dialog")[0], "pk-bar-q").find((q) => textOf(q).includes("What should the new page be called?"));
  assert.ok(textOf(locked).includes("Answer this one in Peika's own window."));
  assert.ok(byClass(locked, "pk-bar-field")[0].disabled);
  assert.ok(walk(locked).filter((e) => e.tagName === "BUTTON").every((b) => b.disabled), "no button can answer it here");
  s.bar.dispose();

  const refusing = setup({ ask: (request) => Promise.resolve(request.type === "answer-question" ? { ok: false, reason: "RAW HOST REASON" } : { ok: true }) });
  refusing.open();
  const view = openPanel(refusing, RUNNING_LABEL);
  byClass(view, "pk-bar-choices")[0].children[0].fire("click");
  await flush();
  const text = textOf(byRole(refusing.theme, "dialog")[0]);
  assert.ok(text.includes("Peika could not do that."));
  assert.ok(!text.includes("RAW HOST REASON"));
  assert.ok(!text.includes("Confirm in Peika's window"), "a refused proposal is not waiting for a click");
  assert.ok(!byClass(byRole(refusing.theme, "dialog")[0], "pk-bar-choices")[0].children[0].disabled, "and it may be tried again");
  refusing.bar.dispose();
});

test("What they can touch: Stop, Turn off and Turn on each send one ask; the state follows the snapshot; unavailable lights show words and no button", async () => {
  const s = setup();
  s.open();
  const panel = openPanel(s, "Seeing: In use");
  assert.deepEqual(byClass(panel, "pk-bar-light-section").map((e) => textOf(e).slice(0, 22)), ["SeeingIn useClaudeRead", "HearingIn usePeikaHear", "ActingNot availablePei"]);
  assert.equal(byClass(panel, "pk-bar-light-section")[0].classList.contains("is-here"), true, "opened on that row");
  const sections = () => byClass(byRole(s.theme, "dialog")[0], "pk-bar-light-section");
  const button = (section, label) => walk(section).find((e) => e.tagName === "BUTTON" && e.textContent === label);
  assert.ok(textOf(sections()[0]).includes("since"), "the time");
  assert.equal(button(sections()[1], "Stop").disabled, true, "a use that cannot be stopped says why");
  assert.equal(button(sections()[1], "Stop").title, "Peika stops listening when you stop talking.");
  assert.equal(walk(sections()[2]).filter((e) => e.tagName === "BUTTON").length, 0, "an unavailable light has its words and no button");
  assert.ok(textOf(sections()[2]).includes("Peika cannot type or click for a model yet."));

  button(sections()[0], "Stop").fire("click");
  assert.deepEqual(real(s.calls), [{ type: "stop-use", light: "see", useId: "u-see-1" }]);
  await flush();
  assert.equal(byRole(s.theme, "dialog").length, 1);
  assert.ok(textOf(sections()[0]).includes("Not in use"), "the state follows the snapshot");
  assert.equal(button(sections()[0], "Turn off").tagName, "BUTTON");
  button(sections()[0], "Turn off").fire("click");
  button(sections()[0], "Turn off")?.fire("click");
  assert.deepEqual(real(s.calls).at(-1), { type: "set-light", light: "see", on: false });
  assert.equal(real(s.calls).length, 2, "one ask for one press");
  await flush();
  assert.ok(textOf(sections()[0]).includes("Turned off by you"));
  assert.equal(button(sections()[0], "Turn off"), undefined);
  button(sections()[0], "Turn on").fire("click");
  assert.deepEqual(real(s.calls).at(-1), { type: "set-light", light: "see", on: true });
  await flush();
  assert.ok(textOf(sections()[0]).includes("Confirm in Peika's window"), "turning on waits for Peika's window");
  assert.ok(textOf(sections()[0]).includes("Turned off by you"), "and the state did not change by itself");
  assert.equal(button(sections()[0], "Turn on").disabled, true);
  s.bar.dispose();
});

test("Your bar: the parts in contract order; locked ones have no choice; one set-bar-choice per press; a refusal shows the shared words", async () => {
  const s = setup();
  s.open();
  const panel = openPanel(s, "Your bar");
  const rows = () => byClass(byRole(s.theme, "dialog")[0], "pk-bar-part");
  assert.equal(rows().length, 11);
  assert.deepEqual(rows().map((r) => r.children[0].textContent), ["Who's here", "Running", "What they can touch", "Ask, find or do", "Music", "Timers", "Plan used", "Today", "What happened", "Shelf", "Quick controls"]);
  assert.deepEqual(rows().map((r) => byRole(r, "radiogroup").length), [1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0]);
  assert.ok(textOf(rows()[3]).includes("Always") && textOf(rows()[3]).includes("Always shown"));
  assert.equal(walk(rows()[3]).filter((e) => e.tagName === "BUTTON").length, 0);
  const radios = (row) => byRole(row, "radio");
  assert.deepEqual(radios(rows()[0]).map((r) => [r.textContent, r.getAttribute("aria-checked")]), [["Always", "false"], ["When in use", "true"], ["Never", "false"]]);
  radios(rows()[0])[2].fire("click");
  radios(rows()[0])[2].fire("click");
  assert.deepEqual(real(s.calls), [{ type: "set-bar-choice", part: "who", mode: "never" }]);
  await flush();
  assert.deepEqual(radios(rows()[0]).map((r) => r.getAttribute("aria-checked")), ["false", "false", "true"], "the row follows the snapshot");
  assert.equal(byLabel(s.toolbar, WHO_LABEL), undefined, "and the bar follows too");
  s.bar.dispose();

  const refusing = setup({ ask: (request) => Promise.resolve(request.type === "set-bar-choice" ? { ok: false, reason: "RAW REASON" } : { ok: true }) });
  refusing.open();
  openPanel(refusing, "Your bar");
  radios(byClass(byRole(refusing.theme, "dialog")[0], "pk-bar-part")[1])[0].fire("click");
  await flush();
  const text = textOf(byRole(refusing.theme, "dialog")[0]);
  assert.ok(text.includes("Peika could not do that."));
  assert.ok(!text.includes("RAW REASON"));
  refusing.bar.dispose();
});

test("Who's here: read only, with place, state, job and what each may do; 'Answering now' on the current one", () => {
  const s = setup();
  s.open();
  const panel = openPanel(s, WHO_LABEL);
  const people = byClass(panel, "pk-bar-person");
  assert.equal(people.length, 3);
  assert.ok(textOf(people[0]).includes("Answering now"));
  assert.ok(textOf(people[0]).includes("On this computer"));
  assert.ok(textOf(people[0]).includes("Ready"));
  assert.ok(textOf(people[0]).includes("What it may do"));
  assert.ok(textOf(people[0]).includes("See the screen") && textOf(people[0]).includes("Ask") && textOf(people[0]).includes("Never"));
  assert.ok(textOf(people[1]).includes("Online") && textOf(people[1]).includes("Working"));
  assert.ok(!textOf(people[2]).includes("What it may do"), "no rows invented for someone who may do nothing listed");
  assert.equal(walk(byClass(panel, "pk-bar-panel-body")[0]).filter((e) => e.tagName === "BUTTON").length, 0, "nothing to press");
  const before = s.calls.length;
  s.bar.dispose();
  assert.equal(s.calls.length, before);
});

test("text from outside is text: no markup, no attribute, one bdi per label", async () => {
  const payloads = ["<img src=x onerror=x>", "javascript:alert(1)", "\"><svg onload=alert(1)>"];
  const s = setup();
  const [a, b, c] = payloads;
  s.controls.addJob({ ...SAMPLE.jobs.jobs[0], id: "j-x", title: outside(a), doing: outside(b), owner: { id: "x", name: outside(c) } });
  s.controls.setLight("see", "in-use", [{ id: "u-x", who: { kind: "agent", id: null, name: outside(a) }, what: outside(b), job: null, since: 1, stop: yes }]);
  s.controls.addQuestion({ id: "q-x", from: { kind: "agent", id: null, name: outside(c) }, sessionId: null, jobId: null, text: outside(a), choices: [{ id: "c1", label: outside(b), note: outside(c) }], multi: false, freeText: false, at: 1, answerHere: yes });
  s.open();
  for (const label of [RUNNING_LABEL.replace("4", "5"), "Seeing: In use", WHO_LABEL]) {
    const panel = openPanel(s, label);
    const nodes = [panel, ...walk(panel)];
    assert.equal(nodes.filter((e) => e.tagName === "IMG" || e.tagName === "SVG" && e.getAttribute("onload") !== null).length, 0);
    for (const node of nodes) {
      for (const name of node.attributes.keys()) assert.ok(!/^on/.test(name) && name !== "href" && name !== "src", `${name} on ${node.tagName}`);
      assert.ok(!/<|javascript:/.test(node.className) && !/<|javascript:/.test(node.id), "nothing from outside is a class or an id");
    }
    if (label.startsWith("Running")) {
      const bdis = byClass(panel, "pk-bar-strong").concat(walk(panel).filter((e) => e.tagName === "BDI"));
      for (const payload of [a, b, c]) assert.ok(walk(panel).some((e) => e.tagName === "BDI" && e.textContent === payload), `${payload} is in a bdi`);
      assert.ok(bdis.length > 0);
      assert.deepEqual(walk(panel).filter((e) => e.tagName === "BDI").filter((e) => e.children.length > 0), [], "a bdi holds text only");
    }
  }
  await flush();
  s.bar.dispose();
});

test("each of the five areas unavailable shows its words, no zero and no row", () => {
  const words = ours("Peika cannot say this yet.");
  const feed = { state: "unavailable", words };
  const s = setup({
    patch: (snap) => ({
      bar: { feed: snap.bar.feed, choices: snap.bar.choices.map((c) => (["who", "running", "lights"].includes(c.part) ? { ...c, mode: "always" } : c)) },
      people: { feed, people: [] },
      jobs: { ...snap.jobs, feed, jobs: [] },
      questions: { feed, questions: [] },
      lights: { feed, lights: snap.lights.lights.map((l) => ({ ...l, feed, state: "unknown", uses: [] })) },
    }),
  });
  s.open();
  const bar = textOf(s.toolbar);
  assert.ok(bar.includes("Who's here") && bar.includes("Running"));
  assert.equal((bar.match(/Peika cannot say this yet\./g) ?? []).length, 3, "the words stand in for the name, the count and the lights");
  assert.ok(!/\d/.test(bar.replace("Ctrl K", "")), `no number in ${bar}`);
  for (const label of ["Running", "Who's here"]) {
    const panel = openPanel(s, label);
    assert.ok(textOf(panel).includes("Peika cannot say this yet."));
    assert.equal(byClass(panel, "pk-bar-row").length, 0);
    assert.equal(byClass(panel, "pk-bar-person").length, 0);
  }
  s.bar.dispose();

  const quiet = setup({ patch: (snap) => ({ bar: { feed, choices: [] }, jobs: { ...snap.jobs, feed, jobs: [] } }) });
  quiet.open();
  const panel = openPanel(quiet, "Your bar");
  assert.ok(textOf(panel).includes("Peika cannot say this yet."));
  assert.equal(byClass(panel, "pk-bar-part").length, 0, "no rows when the choices are unavailable");
  assert.equal(quiet.item(RUNNING_LABEL), undefined, "when in use shows nothing when its feed is unavailable");
  quiet.bar.dispose();
});

// ============================================================ the words

test("in the ten languages: lang, dir, and every label is the table's text", async () => {
  for (const code of LOCALES) {
    const s = setup({ locale: code });
    assert.equal(s.theme.lang, code);
    assert.equal(s.theme.dir, code === "ar" ? "rtl" : "ltr", code);
    assert.equal(s.theme.dir, dirOf(code));
    assert.equal(s.toolbar.getAttribute("aria-label"), "Peika", "the brand stays");
    const labels = walk(s.toolbar).filter((e) => e.tagName === "BUTTON").map((e) => e.getAttribute("aria-label"));
    assert.deepEqual(labels, [
      translate("Open Home. Something needs you", code),
      translate("Who's here: {name} answers", code, { name: "Sample chat model" }),
      translate("Running: {count}. Needs you", code, { count: 4 }),
      translate("{light}: {state}", code, { light: translate("Seeing", code), state: translate("In use", code) }),
      translate("{light}: {state}", code, { light: translate("Hearing", code), state: translate("In use", code) }),
      null,
      translate("Your bar", code),
    ], code);
    assert.equal(textOf(byClass(s.toolbar, "pk-bar-ask-text")[0]), translate("Ask, find or do", code));
    assert.equal(byClass(s.theme, "pk-dog")[0].getAttribute("aria-label"), translate("Open Home. Something needs you", code));
    s.open();
    const panel = openPanel(s, labels[2]);
    assert.equal(panel.getAttribute("aria-label"), translate("What's running", code));
    const text = textOf(panel);
    assert.ok(text.includes(translate("Confirm in Peika's window", code)) === false, "before a press, nothing waits");
    byClass(panel, "pk-bar-choices")[0].children[0].fire("click");
    await flushAndCheck(s, code);
  }
});

async function flushAndCheck(s, code) {
  await flush();
  const text = textOf(byRole(s.theme, "dialog")[0]);
  assert.ok(text.includes(translate("Confirm in Peika's window", code)), code);
  for (const word of ["Done", "Send", "Failed"]) assert.ok(!text.includes(translate(word, code)), `${code} says ${word}`);
  assert.ok(!/answered|\bsent\b/i.test(text));
  s.bar.dispose();
  assert.equal(s.root.children.length, 0, `${code}: nothing is left in the root`);
}

test("every language sets the dot's need words and the group and level words by reference", () => {
  const en = shellWords("en").bar;
  assert.equal(en.who.levels.allow, "Allow");
  assert.equal(en.who.groups["see-screen"], "See the screen");
  assert.equal(shellWords("fr").bar.who.levels.allow, "Autoriser");
  assert.equal(shellWords("fr").bar.name, "Peika");
});

// ============================================================ css and sources

const read = (path) => readFileSync(path, "utf8");
const barCss = read(join(shellDir, "bar.css"));
const stripCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const barSources = readdirSync(shellDir).filter((file) => /^bar(-.*)?\.(ts|css)$/.test(file));
const previewFiles = readdirSync(devDir).filter((file) => /^bar-preview\./.test(file));

test("bar.css: every selector starts with .pk-look; no :root; the look's tokens only; weights 400, 500, 600; no px font sizes", () => {
  const css = stripCss(barCss);
  const rules = [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].filter((m) => !/^\s*(from|to)\s*$/.test(m[1]));
  assert.ok(rules.length > 60);
  for (const [, selectors] of rules) {
    for (const selector of selectors.split(",")) assert.match(selector.trim(), /^\.pk-look/, selector.trim());
  }
  assert.ok(!/:root/.test(css));
  const plain = ["--text", "--text-muted", "--surface", "--border", "--iris", "--amber", "--red", "--chip", "--field", "--divider", "--r-card", "--r-btn"];
  for (const name of plain) assert.ok(!new RegExp(`var\\(${name}[,)]`).test(css), name);
  for (const [, token] of css.matchAll(/var\((--[\w-]+)/g)) assert.match(token, /^--look-/, token);
  const weights = [...css.matchAll(/font-weight:\s*(\d+)/g)].map((m) => m[1]).concat([...css.matchAll(/font:\s*(\d+)\s/g)].map((m) => m[1]));
  assert.ok(weights.length > 8);
  for (const weight of weights) assert.ok(["400", "500", "600"].includes(weight), weight);
  for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) assert.ok(!/px/.test(m[1]), `font-size ${m[1]}`);
  for (const m of css.matchAll(/font:\s*[^;]*?([\d.]+)(px|rem)\//g)) assert.equal(m[2], "rem", "a font shorthand in rem");
});

test("bar.css: motion only under the motion attribute (or its media fallback), 460, 260 and 140 ms with the easing; forced colours present", () => {
  const css = stripCss(barCss);
  const blocks = [...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*(no-preference|reduce)\)\s*\{/g)];
  assert.deepEqual(blocks.map((m) => m[1]), ["no-preference", "reduce"]);
  assert.deepEqual(motionViolations(barCss), [], "motion only under [data-motion] or in the :not([data-motion]) fallback; no infinite; reduced is no transform");
  for (const [name, body] of fadeKeyframes(barCss)) assert.ok(body !== null && !/transform/.test(body), `${name} is a fade`);
  assert.ok(/\.pk-look\[data-motion="full"\]/.test(css) && /\.pk-look\[data-motion="reduced"\]/.test(css));
  assert.ok(!/\.pk-look\[data-motion="[a-z]+"\][^{]*\{[^}]*infinite/.test(css));
  const easing = "cubic-bezier(.16, 1, .3, 1)";
  for (const ms of ["460ms", "260ms", "140ms"]) assert.ok(css.includes(`${ms} ${easing}`), ms);
  assert.ok(/clip-path:\s*inset\(0 -80px 100% -80px\)/.test(css) && /inset\(0 -80px -80px -80px\)/.test(css));
  assert.ok(/@media \(forced-colors: active\)/.test(css));
  assert.ok(/CanvasText/.test(css.split("forced-colors")[1]) && /Highlight/.test(css.split("forced-colors")[1]));
  assert.ok(!/\b(?:margin|padding|border|inset)-(?:left|right)\b/.test(css), "logical properties");
});

test("the bar's sources and its preview: no timers, no frames, no markup writers, no storage, no network; imports stay inside", () => {
  assert.ok(barSources.length >= 11, barSources.join());
  assert.equal(previewFiles.length, 3);
  const files = [...barSources.map((f) => [f, read(join(shellDir, f))]), ...previewFiles.map((f) => [f, read(join(devDir, f))])];
  for (const [file, raw] of files) {
    const code = file.endsWith(".css") ? stripCss(raw) : raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const banned of ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "outerHTML", "insertAdjacentHTML", "cssText", 'setAttribute("style"', "style=", "<style", "localStorage", "sessionStorage", "fetch(", "@import", "url(http", "eval(", "new Function"]) {
      // Only the preview page may name setInterval and requestAnimationFrame: it counts the intervals and the frames the bar leaves alive.
      assert.ok(!code.includes(banned) || (["setInterval", "requestAnimationFrame"].includes(banned) && file === "bar-preview.ts"), `${file} has ${banned}`);
    }
    if (file.endsWith(".ts") && !file.startsWith("bar-preview")) {
      for (const m of raw.matchAll(/(?:from|import)\s+"([^"]+)"/g)) assert.ok(/^\.\//.test(m[1]) || m[1] === "../contract/index", `${file} imports ${m[1]}`);
      assert.ok(!/\bany\b\s*[;,)=>\]]|: any|as any|as unknown as/.test(code), `${file} has any`);
    }
  }
  const html = read(join(devDir, "bar-preview.html"));
  assert.ok(!/<style|style=/.test(html) && /bar-preview\.ts/.test(html));
  assert.match(read(join(devDir, "bar-preview.ts")), /import "\.\.\/src\/shell\/bar\.css"/);
  assert.match(read(join(devDir, "bar-preview.ts")), /import "\.\/bar-preview\.css"/);
});

// ============================================================ what is left

test("nothing is left after dispose: no listener, no timer, no frame, no node", async () => {
  const had = typeof globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "#F4F5FA" });
  try {
    const standIn = createStandIn();
    let answered = false;
    const host = { version: standIn.version, snapshot: () => (answered ? { ...standIn.snapshot(), requests: [] } : standIn.snapshot()), subscribe: (l) => standIn.subscribe(l), ask: (r) => standIn.ask(r), find: standIn.find, streams: standIn.streams };
    const root = dom.root();
    const bar = mountBar(root, host, { onHome() {} });
    const theme = root.children[0];
    await flush();
    const open = (label) => byLabel(theme, label).fire("click");
    bar.openBar();
    for (const label of [RUNNING_LABEL, WHO_LABEL, "Seeing: In use", "Your bar"]) open(label);
    standIn.controls.addJob({ ...SAMPLE.jobs.jobs[0], id: "j-more" });
    await standIn.ask({ type: "stop-job", id: "j-more" });
    await flush();
    open("Your bar");
    document.fire("keydown", { key: "Escape", target: theme });
    document.fire("keydown", { key: "Escape", target: theme });
    // A request holds the frame, and it never lets the bar shrink: nothing waits at all.
    assert.equal(standIn.snapshot().requests.length > 0, true);
    assert.equal(byClass(theme, "pk-rest-bar")[0].dataset.holds, "needs");
    assert.deepEqual(leaks.counts(), { timers: 1, intervals: 0, frames: 0, listeners: 0 }, "while a request waits: the next flick of the dog's ear (dog.ts)");
    // Once it is answered, what waits besides is the auto-shrink's one timeout (bar-rest.ts).
    answered = true;
    standIn.controls.addJob({ ...SAMPLE.jobs.jobs[0], id: "j-after" });
    await flush();
    assert.equal(byClass(theme, "pk-rest-bar")[0].dataset.holds, "rest");
    assert.deepEqual(leaks.counts(), { timers: 2, intervals: 0, frames: 0, listeners: 0 }, "while mounted");
    bar.dispose();
    bar.dispose();
    leaks.assertNone("after dispose");
    assert.equal(root.children.length, 0);
    assert.equal([...document.listeners.values()].flat().length, 0, "no document listener left");
    standIn.controls.addJob({ ...SAMPLE.jobs.jobs[0], id: "j-late" });
    await flush();
    assert.equal(root.children.length, 0, "a change after dispose draws nothing");
    assert.equal(standIn.controls.liveTimers(), 0);
  } finally {
    if (had === "undefined") delete globalThis.getComputedStyle;
  }
});

test("the document keeps one key listener while mounted and none after", () => {
  const s = setup();
  assert.equal((document.listeners.get("keydown") ?? []).length, 1);
  s.bar.dispose();
  assert.equal((document.listeners.get("keydown") ?? []).length, 0);
});
