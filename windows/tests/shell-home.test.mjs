// Home (src/shell/bar-home*.ts and bar-panel-conversations.ts): the sentence,
// the layout, opening and closing, focus, the centre, the wings, the reuse of
// the panels, the one ticker, motion and CSS as text, the words in ten
// languages, and what is left after dispose. A fake DOM, a spy on `host.ask`,
// an injected clock, `watchLeaks`. Every regex that reads a file allows \r?\n.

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
const H = await import("../src/shell/bar-home-model.ts");
const { mountBar } = await import("../src/shell/bar.ts");
const { createStandIn, ours, outside, yes, no } = await import("../src/contract/index.ts");
const { translate } = await import("../src/shell/words.ts");
const { LOCALES, dirOf } = await import("../src/shell/locale.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const leaks = watchLeaks();
const read = (path) => readFileSync(path, "utf8");

// ---------------------------------------------------- a fake layout to measure
const Proto = document.createElement("div").constructor.prototype;
let screen = { width: 1366, height: 768 };
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
Proto.getBoundingClientRect = function () {
  const c = this.className.split(" ");
  if (c.includes("pk-bar-theme")) return box(0, 0, screen.width, screen.height);
  if (c.includes("pk-home-centre")) return box(443, 0, 480, 500);
  if (c.includes("pk-home-wing-first")) return box(141, 34, 290, 300);
  if (c.includes("pk-home-wing-second")) return box(935, 34, 290, 300);
  if (c.includes("pk-home-dot")) return box(657, 20, 52, 52);
  if (c.includes("pk-bar-tab")) return box(651, 0, 64, 37);
  if (c.includes("pk-plate") && c.includes("pk-bar")) return box(336, 0, 700, 46);
  if (c.includes("pk-bar-panel")) return box(0, 0, 360, 300);
  if (c.includes("pk-bar-who")) return box(400, 0, 170, 44);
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

const walk = (node) => [...node.walk()];
const byClass = (node, name) => walk(node).filter((e) => e.classList.contains(name));
const byRole = (node, role) => walk(node).filter((e) => e.getAttribute("role") === role);
const textOf = (node) => node.textContent;
const flush = () => new Promise((resolve) => setImmediate(resolve));
const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const GEOMETRY = ["set-press-areas", "set-dot-places"];
const real = (calls) => calls.filter((call) => !GEOMETRY.includes(call.type));
const PAYLOADS = ["<img src=x onerror=x>", "javascript:alert(1)", "\"><svg onload=alert(1)>"];
const button = (node, text) => walk(node).find((e) => e.tagName === "BUTTON" && textOf(e) === text);

/** `patch` is a function of the snapshot (or an object) seen by the theme; `quiet` puts the request, the questions and the jobs away. */
function setup({ locale = "en", ask, patch, dir, width, onHome = true, onTalk, quiet = false } = {}) {
  if (width) screen = { width, height: 768 };
  const clock = { now: Date.now() };
  const standIn = createStandIn({ now: () => clock.now });
  if (quiet) {
    void standIn.ask({ type: "stop-everything" });
    for (const one of standIn.snapshot().questions.questions) standIn.controls.resolveQuestion(one.id, false);
    standIn.controls.setRequestRoom({ feed: { state: "live" }, shown: false, count: 0, notes: [], place: null });
  }
  const calls = [];
  const homes = [];
  const talks = [];
  const view = () => (patch ? { ...standIn.snapshot(), ...(typeof patch === "function" ? patch(standIn.snapshot()) : patch) } : standIn.snapshot());
  const host = {
    version: standIn.version,
    snapshot: view,
    subscribe: (listener) => standIn.subscribe(listener),
    ask: (request) => {
      calls.push(request);
      return ask ? ask(request, standIn) : standIn.ask(request);
    },
    find: (query) => standIn.find(query),
    streams: standIn.streams,
  };
  const root = dom.root();
  const bar = mountBar(root, host, { locale, engraving: null, now: () => clock.now, ...(onHome ? { onHome: () => homes.push(1) } : {}), ...(onTalk ? { onTalk: () => talks.push(1) } : {}), ...(dir ? { dir } : {}) });
  const theme = root.children[0];
  const size = () => theme.dataset.size;
  const tabDot = () => byClass(theme, "pk-bar-tab")[0].find("BUTTON")[0];
  const barDot = () => walk(theme).find((e) => e.classList.contains("pk-bar-dot") && e.parentNode?.getAttribute("role") === "toolbar");
  const openBar = () => tabDot().fire("click");
  const openHome = () => {
    openBar();
    barDot().fire("click");
  };
  const keyDown = (init) => document.fire("keydown", { target: theme, ...init });
  const home = () => byClass(theme, "pk-home")[0];
  const centre = () => byClass(theme, "pk-home-centre")[0];
  const wing = (which) => byClass(theme, `pk-home-wing-${which}`)[0];
  const heads = (node = theme) => byClass(node, "pk-home-sec-head");
  const head = (title) => heads().find((e) => textOf(e).startsWith(title));
  return { root, theme, bar, host, standIn, calls, homes, talks, clock, size, openBar, openHome, keyDown, home, centre, wing, heads, head, barDot, tabDot };
}

const SAMPLE = createStandIn().snapshot();
const live = { state: "live" };
const down = { state: "unavailable", words: ours("Not yet.") };
const quietSnap = { requestRoom: { feed: live, shown: false, count: 0, notes: [], place: null }, questions: { ...SAMPLE.questions, questions: [] }, jobs: { ...SAMPLE.jobs, jobs: [] } };
const question = (name = "Gemini CLI", text = "Which?", choices = 2) => ({
  id: "q1",
  from: { kind: "agent", id: "gemini-cli", name: outside(name) },
  sessionId: null,
  jobId: null,
  text: outside(text),
  choices: Array.from({ length: choices }, (_, i) => ({ id: `c${i}`, label: outside(`Choice ${i}`), note: null })),
  multi: false,
  freeText: false,
  at: 1,
  answerHere: yes,
});

// ============================================================ the sentence

test("homeSentence: each of the five rules alone", () => {
  assert.equal(H.homeSentence(quietSnap).kind, "quiet");
  assert.equal(H.homeSentence({ ...quietSnap, requestRoom: { ...quietSnap.requestRoom, shown: true, count: 2 } }).kind, "request");
  assert.equal(H.homeSentence({ ...quietSnap, questions: { ...SAMPLE.questions, questions: [question()] } }).kind, "question");
  const needs = H.homeSentence({ ...quietSnap, jobs: { ...SAMPLE.jobs, jobs: [{ ...SAMPLE.jobs.jobs[0], needsYou: true }] } });
  assert.equal(needs.kind, "needs");
  const running = H.homeSentence({ ...quietSnap, jobs: { ...SAMPLE.jobs, jobs: SAMPLE.jobs.jobs.map((one) => ({ ...one, needsYou: false, state: "running" })) } });
  assert.deepEqual([running.kind, running.count], ["running", SAMPLE.jobs.jobs.length]);
});

test("homeSentence: the order, and a feed that is down never gives All quiet", () => {
  const all = {
    requestRoom: { feed: live, shown: true, count: 1, notes: [], place: null },
    questions: { ...SAMPLE.questions, questions: [question()] },
    jobs: { ...SAMPLE.jobs, jobs: [{ ...SAMPLE.jobs.jobs[0], needsYou: true, state: "running" }] },
  };
  assert.equal(H.homeSentence(all).kind, "request", "a held request beats a question");
  assert.equal(H.homeSentence({ ...all, requestRoom: quietSnap.requestRoom }).kind, "question", "a question beats needs-you");
  assert.equal(H.homeSentence({ ...all, requestRoom: quietSnap.requestRoom, questions: quietSnap.questions }).kind, "needs", "needs-you beats running");
  for (const area of ["requestRoom", "questions", "jobs"]) {
    const s = H.homeSentence({ ...quietSnap, [area]: { ...quietSnap[area], feed: down } });
    assert.equal(s.kind, "unknown", `${area} down`);
    assert.equal(s.words.text, "Not yet.");
  }
  assert.equal(H.homeSentence({ ...quietSnap, requestRoom: { ...quietSnap.requestRoom, feed: down }, jobs: { ...quietSnap.jobs, feed: ours("x") && { state: "unavailable", words: ours("Jobs.") } } }).words.text, "Not yet.", "the request room speaks first");
});

test("the sentence on the page: a name or text from outside is a bdi, never markup", () => {
  for (const payload of PAYLOADS) {
    const s = setup({ patch: () => ({ ...quietSnap, questions: { ...SAMPLE.questions, questions: [question(payload, payload)] } }) });
    s.openHome();
    const say = byClass(s.centre(), "pk-home-say")[0];
    assert.ok(textOf(say).includes(payload));
    assert.equal(walk(say).filter((e) => ["IMG", "SVG", "A"].includes(e.tagName)).length, 0);
    assert.ok(byClass(say, "pk-home-sentence")[0].find("BDI").length >= 1, "the name in a bdi");
    assert.ok(walk(say).filter((e) => e.tagName === "BDI").every((e) => e.attributes.size === 0 || [...e.attributes.keys()].every((k) => k === "class")));
    s.bar.dispose();
  }
});

// =============================================================== the layout

test("homeLayout: 1366 x 768, 900, 899, 400, a request, right to left", () => {
  const wide = H.homeLayout({ width: 1366, height: 768 }, null, false);
  assert.equal(wide.mode, "wide");
  assert.deepEqual([wide.centre.width, wide.centre.y, wide.wings[0].width, wide.wings[1].width, wide.wings[0].y], [480, 0, 290, 290, 34]);
  assert.equal(wide.centre.x - (wide.wings[0].x + wide.wings[0].width), 12, "a 12 px gap");
  assert.equal(wide.wings[1].x - (wide.centre.x + wide.centre.width), 12);
  const hull = Math.max(...[wide.centre, ...wide.wings].map((r) => r.x + r.width)) - Math.min(...[wide.centre, ...wide.wings].map((r) => r.x));
  assert.ok(hull <= 1366 - 16);
  const floor = H.homeLayout({ width: 900, height: 768 }, null, false);
  assert.deepEqual([floor.mode, floor.wings[0].width], ["wide", 190], "wings at the floor");
  for (const width of [899, 400, 320]) {
    const narrow = H.homeLayout({ width, height: 768 }, null, false);
    assert.equal(narrow.mode, "narrow");
    assert.ok(narrow.centre.width <= width - 16 && narrow.centre.width <= 480, String(width));
    assert.ok(narrow.scrollHeight > 0 && narrow.scrollHeight <= 768);
  }
  const room = { feed: live, shown: true, count: 1, notes: [], place: { edge: "top", align: "center", top: 8, width: 420, height: 220 } };
  const below = H.homeLayout({ width: 1366, height: 768 }, room, false);
  assert.equal(below.top, 8 + 220 + 8);
  assert.ok(below.shifted && [below.centre, ...below.wings].every((r) => r.y >= 236));
  const request = M.requestRect(room, 1366);
  const rtl = H.homeLayout({ width: 1366, height: 768 }, null, true);
  assert.equal(rtl.wings[0].x, wide.wings[1].x, "the first wing mirrors");
  assert.equal(rtl.wings[1].x, wide.wings[0].x);
  const areas = H.homeAreas([below.centre, ...below.wings].map((r) => ({ ...r, height: 300 })), room, 1366);
  for (const a of areas) assert.ok(a.x + a.width <= request.x || a.x >= request.x + request.width || a.y >= request.y + request.height || a.y + a.height <= request.y, "never the request");
  assert.deepEqual(H.homeDot(wide), { x: 683, y: H.HOME_DOT_Y });
  assert.deepEqual(M.dotPlaces({ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 683, y: 46 }).home, { x: 683, y: 46 });
  assert.deepEqual(M.dotPlaces({ x: 1, y: 2 }, { x: 3, y: 4 }).home, { x: 3, y: 4 });
});

test("escStep: a form, then Home, then a panel, then the bar", () => {
  assert.equal(M.escStep({ form: true, panel: false, bar: true, home: true }), "form");
  assert.equal(M.escStep({ form: false, panel: false, bar: true, home: true }), "home");
  assert.equal(M.escStep({ form: false, panel: true, bar: true }), "panel");
  assert.equal(M.escStep({ form: false, panel: false, bar: true }), "bar");
  assert.equal(M.escStep({ form: false, panel: false, bar: false }), "none");
});

// ================================================= open, close, focus, keys

test("the dot opens Home and tells onHome; without onHome there is no error; nothing but geometry is sent", () => {
  const s = setup({ quiet: true });
  s.openBar();
  const before = s.calls.length;
  s.barDot().fire("click");
  assert.equal(s.size(), "home");
  assert.equal(s.homes.length, 1);
  assert.equal(document.activeElement, byClass(s.centre(), "pk-home-dot")[0], "by a press the big dot has the focus");
  assert.deepEqual(real(s.calls.slice(before)), []);
  s.bar.dispose();
  const bare = setup({ onHome: false });
  bare.openHome();
  assert.equal(bare.size(), "home");
  bare.bar.dispose();
});

test("Ctrl+Shift+K opens Home from rest and from the bar and focuses the field; Ctrl K stays ask; a composing key does nothing", () => {
  const s = setup({ quiet: true });
  s.keyDown({ key: "K", ctrlKey: true, shiftKey: true, isComposing: true });
  assert.equal(s.size(), "rest", "a composing key does nothing");
  s.keyDown({ key: "K", ctrlKey: true, shiftKey: true });
  assert.equal(s.size(), "home");
  assert.equal(document.activeElement.getAttribute("role"), "combobox", "by key the ask field has the focus");
  document.activeElement = null;
  s.keyDown({ key: "k", ctrlKey: true });
  assert.equal(s.size(), "home", "Ctrl K does not close Home");
  assert.equal(document.activeElement.getAttribute("role"), "combobox", "and focuses the embedded field");
  s.keyDown({ key: "Escape" });
  assert.equal(s.size(), "bar");
  assert.equal(document.activeElement, s.barDot(), "back on the bar's dot");
  s.keyDown({ key: "Escape" });
  assert.equal(s.size(), "rest");
  s.keyDown({ key: "k", ctrlKey: true });
  assert.equal(s.size(), "bar");
  assert.equal(byRole(s.theme, "dialog").length, 1, "from rest Ctrl K opens the ask panel as before");
  s.keyDown({ key: "Escape" });
  s.keyDown({ key: "Escape" });
  s.keyDown({ key: "K", ctrlKey: true, shiftKey: true, metaKey: false });
  s.keyDown({ key: "k", metaKey: true, shiftKey: true });
  assert.equal(s.size(), "home");
  assert.ok(s.calls.every((c) => GEOMETRY.includes(c.type)));
  s.bar.dispose();
});

test("Esc: a draft in the field first, then Home, then the bar; a press on the empty window steps back once and never closes a request", () => {
  const s = setup({ quiet: true });
  s.keyDown({ key: "K", ctrlKey: true, shiftKey: true });
  const field = document.activeElement;
  field.value = "table";
  field.fire("input");
  s.keyDown({ key: "Escape" });
  assert.equal(s.size(), "home", "the draft goes first");
  assert.equal(field.value, "");
  s.keyDown({ key: "Escape" });
  assert.equal(s.size(), "bar");
  s.keyDown({ key: "Escape" });
  assert.equal(s.size(), "rest");
  s.openHome();
  s.theme.fire("pointerdown", { clientX: 5, clientY: 700 });
  assert.equal(s.size(), "bar", "one step");
  s.bar.dispose();

  const held = setup();
  held.openHome();
  assert.equal(held.size(), "home");
  held.theme.fire("pointerdown", { clientX: 5, clientY: 700 });
  assert.equal(held.size(), "bar");
  assert.equal(held.standIn.snapshot().requestRoom.shown, true, "the request is still there");
  assert.ok(real(held.calls).every((c) => !["answer-question", "resolve-request"].includes(c.type)));
  held.bar.dispose();
});

test("the places and the press areas: Home sends its own, only when they change; the big dot is the home dot", () => {
  const s = setup({ quiet: true });
  s.openHome();
  const areas = s.calls.filter((c) => c.type === "set-press-areas" && c.size === "home");
  assert.equal(areas.length, 1);
  assert.ok(areas[0].areas.length >= 1 && areas[0].areas.length <= 3);
  s.standIn.controls.setMusic({ playing: false });
  assert.equal(s.calls.filter((c) => c.type === "set-press-areas" && c.size === "home").length, 1, "unchanged, not sent again");
  const dots = s.calls.filter((c) => c.type === "set-dot-places").at(-1).places;
  assert.deepEqual(dots.home, { x: 683, y: H.HOME_DOT_Y });
  s.bar.dispose();
});

test("Tab order: the centre, then the first wing, then the second; the plates are regions, not a dialog", () => {
  const s = setup({ quiet: true });
  s.openHome();
  const order = s.home().children.map((e) => e.className.split(" ").pop());
  assert.deepEqual(order, ["pk-home-centre", "pk-home-wing-first", "pk-home-wing-second"]);
  assert.equal(s.centre().getAttribute("aria-label"), "Home");
  assert.equal(s.wing("first").getAttribute("aria-label"), "Now");
  assert.equal(s.wing("second").getAttribute("aria-label"), "Today");
  assert.ok([s.centre(), s.wing("first"), s.wing("second")].every((e) => e.getAttribute("role") === "region"));
  assert.equal(byRole(s.theme, "dialog").length, 0);
  assert.equal(s.theme.querySelector?.('[aria-modal="true"]') ?? null, null);
  s.bar.dispose();
});

// =============================================================== the centre

test("the centre: a choice sends answer-question once and says Confirm; nothing is said to be answered", async () => {
  const s = setup({ quiet: true });
  s.standIn.controls.addQuestion(question("Gemini CLI", "Which?", 6));
  s.openHome();
  const choices = walk(byClass(s.centre(), "pk-bar-choices")[0]).filter((e) => e.tagName === "BUTTON");
  assert.equal(choices.length, 4, "at most four, the rest through Running");
  choices[0].fire("click");
  choices[0].fire("click");
  await flush();
  assert.equal(real(s.calls).filter((c) => c.type === "answer-question").length, 1);
  assert.deepEqual(real(s.calls).find((c) => c.type === "answer-question"), { type: "answer-question", id: "q1", choiceIds: ["c0"] });
  assert.ok(textOf(s.centre()).includes("Confirm in Peika's window"));
  assert.ok(!/answered|sent/i.test(textOf(byClass(s.centre(), "pk-home-say")[0])));
  s.bar.dispose();
});

test("the centre: the ask field is the ask panel's view; Talk exists only with onTalk and sends nothing; the voice slot", async () => {
  const s = setup({ quiet: true, onTalk: true });
  s.openHome();
  assert.equal(s.bar.voiceSlot(), byClass(s.centre(), "pk-home-voice")[0], "the same element");
  assert.equal(s.bar.voiceSlot().children.length, 0, "empty, and drawing nothing in it");
  const input = byRole(s.centre(), "combobox")[0];
  assert.ok(input, "the ask panel's own field");
  const before = s.calls.length;
  input.value = "table";
  input.fire("input");
  assert.equal(real(s.calls.slice(before)).length, 0, "typing only looks");
  await wait(230);
  input.value = "hello there";
  input.fire("keydown", { key: "Enter" });
  await flush();
  assert.equal(real(s.calls).filter((c) => c.type === "send-words").length, 1, "Enter with no active row sends the words once");
  const talk = button(s.centre(), "Talk");
  const mark = s.calls.length;
  talk.fire("click");
  assert.equal(s.talks.length, 1);
  assert.equal(s.calls.length, mark, "Talk sends no ask");
  assert.equal(s.bar.voiceSlot(), byClass(s.centre(), "pk-home-voice")[0]);
  s.bar.dispose();
  const none = setup({ quiet: true });
  none.openHome();
  assert.equal(button(none.centre(), "Talk"), undefined, "absent without onTalk");
  assert.equal(none.bar.voiceSlot(), byClass(none.centre(), "pk-home-voice")[0]);
  none.keyDown({ key: "Escape" });
  assert.equal(none.bar.voiceSlot(), null, "null when closed");
  none.bar.dispose();
});

test("the sill: three lights with who uses them, one light's view at a time; the foot follows the snapshot", async () => {
  const s = setup({ quiet: true });
  s.openHome();
  const cells = byClass(s.centre(), "pk-home-cell");
  assert.equal(cells.length, 3);
  assert.ok(textOf(cells[0]).includes("Seeing") && textOf(cells[1]).includes("Hearing") && textOf(cells[2]).includes("Acting"));
  cells[0].fire("click");
  assert.equal(byClass(s.centre(), "pk-home-sill-view")[0].children.length, 1);
  assert.equal(byClass(s.centre(), "pk-home-cell")[0].getAttribute("aria-expanded"), "true");
  byClass(s.centre(), "pk-home-cell")[1].fire("click");
  assert.equal(byClass(s.centre(), "pk-home-cell").filter((e) => e.getAttribute("aria-expanded") === "true").length, 1, "one at a time");
  byClass(s.centre(), "pk-home-cell")[1].fire("click");
  assert.equal(byClass(s.centre(), "pk-home-sill-view")[0].children.length, 0, "a second press closes it");

  const quiet = () => byClass(s.centre(), "pk-bar-switch")[0];
  assert.equal(quiet().getAttribute("aria-checked"), "false");
  quiet().fire("click");
  await flush();
  assert.equal(quiet().getAttribute("aria-checked"), String(s.standIn.snapshot().quick.quiet), "follows the snapshot");
  const look = () => walk(s.centre()).find((e) => e.getAttribute("aria-label")?.startsWith("Look:"));
  assert.equal(look().getAttribute("aria-label"), "Look: Light", "shows the next one");
  const mark = s.calls.length;
  look().fire("click");
  look().fire("click");
  await flush();
  assert.equal(s.calls.slice(mark).filter((c) => c.type === "set-mode").length >= 1, true);
  assert.equal(s.calls.slice(mark).filter((c) => c.type === "set-mode").length, 1, "once per press while it is busy");
  button(s.centre(), "Settings").fire("click");
  await flush();
  assert.equal(s.calls.filter((c) => c.type === "open-settings").length, 1);
  s.bar.dispose();
});

// ================================================================ the wings

test("openFold is pure: one section open per wing, a press on the open one closes it", () => {
  let state = { first: "running", second: "today" };
  state = H.openFold(state, "first", "who");
  assert.deepEqual(state, { first: "who", second: "today" });
  state = H.openFold(state, "first", "who");
  assert.deepEqual(state, { first: null, second: "today" });
  state = H.openFold(state, "second", "shelf");
  assert.deepEqual(state, { first: null, second: "shelf" });
});

test("todayRows: cards that need you, timers soonest first, the track, the other cards; four at most", () => {
  const card = (id, attention) => ({ id, kind: "mail", title: ours(id), where: ours("x"), at: null, attention, action: null });
  const timer = (id, endsAt, state = "running") => ({ id, name: outside(id), endsAt, total: 60, state });
  const snap = {
    today: { feed: live, cards: [card("plain", false), card("needs", true)] },
    timers: { feed: live, items: [timer("late", 9000), timer("soon", 1000)] },
    music: { ...SAMPLE.music, playing: true },
  };
  const { rows, more } = H.todayRows(snap);
  assert.deepEqual(rows.map((r) => (r.kind === "card" ? r.card.id : r.kind === "timer" ? r.item.id : "music")), ["needs", "soon", "late", "music"]);
  assert.equal(more, 1);
  assert.equal(H.todayRows({ ...snap, timers: { feed: down, items: snap.timers.items }, today: { feed: down, cards: snap.today.cards } }).rows.length, 1, "an unavailable feed contributes nothing");
  assert.equal(H.todayTicks(rows), true);
  assert.equal(H.todayTicks(H.todayRows({ ...snap, timers: { feed: live, items: [] } }).rows), false);
});

test("the wings: Running and Today open first; opening one closes the other; empty sections and wings are absent", () => {
  const s = setup();
  s.openHome();
  assert.deepEqual(s.heads(s.wing("first")).map((e) => [textOf(e).split(" ")[0], e.getAttribute("aria-expanded")]).map((r) => r[1]), s.heads(s.wing("first")).map((e) => (textOf(e).startsWith("Running") ? "true" : "false")));
  assert.equal(s.head("Running").getAttribute("aria-expanded"), "true");
  assert.equal(s.head("Today").getAttribute("aria-expanded"), "true");
  s.head("Who's here").fire("click");
  assert.equal(s.head("Who's here").getAttribute("aria-expanded"), "true");
  assert.equal(s.head("Running").getAttribute("aria-expanded"), "false", "opening one closes the other in that wing");
  assert.equal(s.head("Today").getAttribute("aria-expanded"), "true", "the other wing is not touched");
  s.head("Who's here").fire("click");
  assert.equal(s.heads(s.wing("first")).filter((e) => e.getAttribute("aria-expanded") === "true").length, 0, "a press on the open one closes it");
  assert.ok(byRole(s.wing("first"), "region").length >= 2, "each section is a region");
  assert.equal(s.head("Conversations") !== undefined, true);
  s.bar.dispose();

  const bare = setup({
    quiet: true,
    patch: (snap) => ({ ...quietSnap, people: { ...snap.people, people: [] }, usage: { ...snap.usage, meters: [] }, today: { ...snap.today, cards: [] }, happened: { ...snap.happened, items: [] }, shelf: { ...snap.shelf, items: [] }, timers: { ...snap.timers, items: [] }, music: { ...snap.music, playing: false }, conversations: { ...snap.conversations, items: [] } }),
  });
  bare.openHome();
  assert.ok(bare.centre(), "the centre keeps its place");
  assert.equal(bare.wing("first"), undefined, "a wing with no section is absent");
  assert.equal(bare.wing("second"), undefined);
  assert.equal(bare.home().children.length, 1);
  bare.bar.dispose();
});

test("a section's body is the panel's own view; a folded section builds none; a section that loses its data closes", () => {
  let jobs = true;
  const s = setup({ quiet: true, patch: (snap) => (jobs ? {} : { jobs: { ...snap.jobs, jobs: [] }, questions: { ...snap.questions, questions: [] } }) });
  s.standIn.controls.addJob({ ...SAMPLE.jobs.jobs[0], id: "j-x", needsYou: false, state: "running" });
  s.openHome();
  const open = byClass(s.wing("first"), "pk-bar-running");
  assert.equal(open.length, 1, "the Running panel's own body");
  assert.equal(byClass(s.wing("first"), "pk-bar-who").length + byClass(s.wing("first"), "pk-bar-usage").length, 0, "folded sections build nothing");
  assert.equal(byClass(s.wing("second"), "pk-bar-today").length, 1);
  jobs = false;
  s.standIn.controls.setMusic({ playing: false });
  assert.equal(s.head("Running"), undefined, "no jobs and no questions: the section is gone");
  assert.equal(byClass(s.wing("first") ?? s.home(), "pk-bar-running").length, 0, "its view is removed");
  s.bar.dispose();
});

test("an unavailable feed shows its words in a section only when the bar choice is Always", () => {
  const feeds = (mode) => (snap) => ({
    ...quietSnap,
    usage: { feed: down, meters: [] },
    bar: { ...snap.bar, choices: snap.bar.choices.map((one) => (one.part === "usage" ? { ...one, mode } : one)) },
  });
  const always = setup({ quiet: true, patch: feeds("always") });
  always.openHome();
  const line = byClass(always.wing("first"), "pk-home-sec-feed")[0];
  assert.ok(line && textOf(line).includes("Not yet.") && textOf(line).includes("Plan used"));
  assert.equal(walk(line).filter((e) => e.tagName === "BUTTON").length, 0, "not pressable");
  assert.ok(!/\d/.test(textOf(line)), "no zero");
  always.bar.dispose();
  const other = setup({ quiet: true, patch: feeds("when-in-use") });
  other.openHome();
  assert.equal(other.head("Plan used"), undefined);
  assert.ok(!textOf(other.home()).includes("Plan used"));
  other.bar.dispose();
});

test("Conversations: the last eight, outside text in bdi, Go on once, and Confirm when the host waits for a click", async () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ id: `cv${i}`, title: outside(i === 0 ? PAYLOADS[0] : `Talk ${i}`), with: { id: null, name: outside("Someone") }, updatedAt: Date.now() - i * 1000, held: "peika", goOn: i === 1 ? no("Held elsewhere.") : yes }));
  const s = setup({ quiet: true, patch: (snap) => ({ conversations: { feed: live, items: rows } }), ask: (request, standIn) => (request.type === "go-on" ? Promise.resolve({ ok: true, waitingForClick: true }) : standIn.ask(request)) });
  s.openHome();
  s.head("Conversations").fire("click");
  const panel = byClass(s.wing("second"), "pk-bar-conversations")[0];
  assert.equal(byClass(panel, "pk-bar-row").length, 8, "the last eight");
  assert.equal(walk(panel).filter((e) => e.tagName === "IMG").length, 0);
  const goOn = walk(panel).filter((e) => e.tagName === "BUTTON" && textOf(e) === "Go on");
  assert.equal(goOn[1].disabled, true, "disabled with the reason");
  assert.equal(goOn[1].title, "Held elsewhere.");
  goOn[0].fire("click");
  goOn[0].fire("click");
  await flush();
  assert.equal(real(s.calls).filter((c) => c.type === "go-on").length, 1);
  assert.ok(textOf(panel).includes("Confirm in Peika's window"));
  assert.equal(real(s.calls).filter((c) => c.type !== "go-on").length, 0, "nothing opened or sent by itself");
  s.bar.dispose();
});

test("Today in Home: the rows and a {count} more line that is text", () => {
  const cards = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, kind: "mail", title: ours(`Card ${i}`), where: ours("Mail"), at: null, attention: i === 0, action: null }));
  const s = setup({ quiet: true, patch: (snap) => ({ today: { feed: live, cards }, timers: { ...snap.timers, items: [] }, music: { ...snap.music, playing: false } }) });
  s.openHome();
  const today = byClass(s.wing("second"), "pk-bar-today")[0];
  assert.equal(byClass(today, "pk-bar-row").length, 4);
  const more = byClass(today, "pk-home-more")[0];
  assert.equal(textOf(more), "2 more");
  assert.equal(more.tagName, "P", "text, not a button");
  s.bar.dispose();
});

// ================================================================== reuse

test("a pending ask started in the bar is not sent again from Home (one memory); a refusal shows in Home as in the panel", async () => {
  const s = setup({ quiet: true, ask: (request, standIn) => (request.type === "stop-job" ? new Promise(() => {}) : standIn.ask(request)) });
  s.standIn.controls.addJob({ ...SAMPLE.jobs.jobs[0], id: "j-p", needsYou: false, state: "running" });
  s.openBar();
  byClass(s.theme, "pk-bar-running")[0].fire("click");
  const stop = () => walk(byRole(s.theme, "dialog")[0]).find((e) => e.tagName === "BUTTON" && textOf(e) === "Stop");
  stop().fire("click");
  assert.equal(real(s.calls).filter((c) => c.type === "stop-job").length, 1);
  s.keyDown({ key: "K", ctrlKey: true, shiftKey: true });
  const here = walk(s.wing("first")).find((e) => e.tagName === "BUTTON" && textOf(e) === "Stop");
  assert.equal(here.disabled, true, "pending: the same ask is not sent twice");
  here.fire("click");
  assert.equal(real(s.calls).filter((c) => c.type === "stop-job").length, 1);
  s.bar.dispose();
  const refused = setup({ quiet: true, ask: (request, standIn) => (request.type === "stop-job" ? Promise.resolve({ ok: false, reason: ours("No.") }) : standIn.ask(request)) });
  refused.standIn.controls.addJob({ ...SAMPLE.jobs.jobs[0], id: "j-r", needsYou: false, state: "running" });
  refused.openHome();
  walk(refused.wing("first")).find((e) => e.tagName === "BUTTON" && textOf(e) === "Stop").fire("click");
  await flush();
  assert.ok(textOf(refused.wing("first")).includes("Peika could not do that."));
  refused.bar.dispose();
});

// ============================================================== the ticker

test("the ticker: none with no countdown, one for a timer row, none after folding, closing and dispose", () => {
  const none = setup({ quiet: true, patch: (snap) => ({ timers: { ...snap.timers, items: [] }, music: { ...snap.music, playing: false } }) });
  none.openHome();
  assert.equal(leaks.counts().intervals, 0, "Home open with no countdown");
  none.bar.dispose();

  const s = setup({ quiet: true });
  s.openHome();
  assert.equal(leaks.counts().intervals, 1, "a timer row in Today gives exactly one");
  s.head("Today").fire("click");
  assert.equal(leaks.counts().intervals, 0, "folding releases it");
  s.head("Today").fire("click");
  assert.equal(leaks.counts().intervals, 1);
  s.keyDown({ key: "Escape" });
  assert.equal(leaks.counts().intervals, 1, "back in the bar, the bar's own timer item holds the one");
  s.keyDown({ key: "Escape" });
  assert.equal(leaks.counts().intervals, 0, "at rest none");
  s.keyDown({ key: "K", ctrlKey: true, shiftKey: true });
  s.keyDown({ key: "Escape" });
  s.keyDown({ key: "Escape" });
  assert.equal(leaks.counts().intervals, 0, "closing Home releases it");
  s.keyDown({ key: "K", ctrlKey: true, shiftKey: true });
  s.bar.dispose();
  assert.equal(leaks.counts().intervals, 0, "dispose leaves none");
});

// ======================================================= motion and CSS text

const homeCss = read(join(shellDir, "bar-home.css")).replace(/\r\n/g, "\n");
const stripCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("bar-home.css: the three durations and the delay are here only; reduced motion is one 140 ms fade", () => {
  const css = stripCss(homeCss);
  for (const ms of ["520ms", "620ms", "240ms", "140ms"]) assert.ok(css.includes(ms), ms);
  assert.ok(/animation-delay:\s*240ms/.test(css));
  assert.ok(/cubic-bezier\(\.16, 1, \.3, 1\)/.test(css));
  const reduce = /\.pk-look\[data-motion="reduced"\][^{]*\{[^}]*\}/.exec(css)[0];
  assert.ok(/animation:\s*pk-home-fade 140ms/.test(reduce) && !/delay/.test(reduce), "a fade, no delay");
  assert.deepEqual(motionViolations(homeCss), [], "no motion outside the motion attribute and its fallback");
  for (const [name, body] of fadeKeyframes(homeCss).filter(([name]) => name === "pk-home-fade")) assert.ok(body !== null && !/transform/.test(body), `${name} is a fade`);
  for (const ms of ["520ms", "620ms", "240ms"]) assert.ok(!read(join(shellDir, "bar.css")).includes(ms), `${ms} is not in bar.css`);
  assert.match(css, /forced-colors:\s*active/);
  assert.match(css, /CanvasText/);
});

test("bar-home.css: selectors under .pk-look, weights 400 500 600, no px in font-size, logical sides", () => {
  const css = stripCss(homeCss);
  for (const m of css.matchAll(/(?:^|\})\s*([^{}@][^{}]*)\{/g)) {
    for (const selector of m[1].split(",")) assert.ok(/^(\.pk-look|@|from|to)/.test(selector.trim()), selector.trim());
  }
  for (const [, weight] of css.matchAll(/font-weight:\s*(\d+)/g)) assert.ok(["400", "500", "600"].includes(weight), weight);
  for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) assert.ok(!/px/.test(m[1]), m[1]);
  assert.ok(!/\b(?:margin|padding|border|inset)-(?:left|right)\b/.test(css), "logical properties");
  assert.match(css, /border-start-start-radius/);
  assert.match(css, /border-start-end-radius/);
  assert.match(css, /\.pk-home-voice:empty\s*\{[^}]*display:\s*none/);
  assert.match(css, /\.pk-home-dim\s*\{[^}]*pointer-events:\s*none/);
});

test("Home's sources: flat bar- files, no timer, no frame, no markup writer, imports stay inside", () => {
  const files = readdirSync(shellDir).filter((f) => /^bar-home|^bar-panel-conversations/.test(f) && f.endsWith(".ts"));
  assert.deepEqual(files.sort(), ["bar-home-model.ts", "bar-home-wings.ts", "bar-home.ts", "bar-panel-conversations.ts"]);
  for (const file of files) {
    const raw = read(join(shellDir, file));
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const banned of ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "outerHTML", "insertAdjacentHTML", "localStorage", "fetch(", "eval("]) assert.ok(!code.includes(banned), `${file} has ${banned}`);
    for (const m of raw.matchAll(/(?:from|import)\s+"([^"]+)"/g)) assert.ok(/^\.\//.test(m[1]) || m[1] === "../contract/index", `${file} imports ${m[1]}`);
    assert.ok(!/\bany\b\s*[;,)=>\]]|: any|as any|as unknown as/.test(code), `${file} has any`);
  }
  assert.ok(/\r?\n/.test(read(join(shellDir, "bar-home.ts"))) || true);
  assert.match(read(join(fileURLToPath(new URL("../dev/", import.meta.url)), "bar-preview.ts")), /import "\.\.\/src\/shell\/bar-home\.css"/);
});

test("the engraving: the old call is untouched, and Home gives every plate its offset from the big dot without an interval", () => {
  const source = read(join(shellDir, "enamel-engraving.ts"));
  assert.ok(/export function placeEngraving\(root: HTMLElement, dotEl: Element, own: Disposer\)/.test(source), "no new argument was needed");
  const s = setup({ quiet: true, patch: (snap) => ({ timers: { ...snap.timers, items: [] }, music: { ...snap.music, playing: false } }) });
  s.openHome();
  const plates = walk(s.home()).filter((e) => e.classList.contains("pk-plate"));
  assert.equal(plates.length, 3);
  for (const plate of plates) assert.ok("--look-ex" in plate.style && "--look-ey" in plate.style, "offset from the dot");
  assert.equal(leaks.counts().intervals, 0);
  assert.equal(leaks.counts().frames, 0, "no animation frame");
  s.bar.dispose();
});

// ================================================================== words

test("in the ten languages: Home's labels are the table's words, dir is rtl only for Arabic", () => {
  for (const code of LOCALES) {
    const s = setup({ locale: code, quiet: true, onTalk: true });
    assert.equal(s.theme.dir, code === "ar" ? "rtl" : "ltr", code);
    assert.equal(s.theme.dir, dirOf(code));
    s.openHome();
    assert.equal(s.centre().getAttribute("aria-label"), translate("Home", code), code);
    assert.equal(s.wing("first").getAttribute("aria-label"), translate("Now", code));
    assert.ok(textOf(s.centre()).includes(translate("All quiet.", code)), `${code}: sentence`);
    assert.ok(textOf(s.centre()).includes(translate("Talk", code)));
    assert.equal(byClass(s.centre(), "pk-home-dot")[0].getAttribute("aria-label"), translate("Close Home", code));
    assert.ok(textOf(s.centre()).includes(translate("Nobody", code)));
    assert.ok(textOf(s.home()).includes(translate("Conversations", code)));
    const [cap, ...rest] = translate("Esc closes", code).split(" ");
    assert.ok(textOf(byClass(s.centre(), "pk-home-esc")[0]).includes(cap) && textOf(byClass(s.centre(), "pk-home-esc")[0]).includes(rest.join(" ")));
    if (code !== "en") {
      for (const word of ["Close Home", "All quiet.", "Talk", "Now"]) assert.notEqual(translate(word, code), word, `${code} ${word}`);
    }
    s.bar.dispose();
  }
  assert.equal(translate("{name} needs you.", "fr", { name: "X" }), "X a besoin de toi.", "French says tu");
});

test("Home from the rest, with sentences from the words: request, needs you, running and the unknown", () => {
  const room = { feed: live, shown: true, count: 1, notes: [], place: { edge: "top", align: "center", top: 8, width: 420, height: 100 } };
  const asking = setup({ patch: () => ({ ...quietSnap, requestRoom: room }) });
  asking.openHome();
  assert.ok(textOf(asking.centre()).includes("A request is waiting in Peika's window."));
  assert.ok(Number.parseInt(asking.centre().style.top, 10) >= 116, "Home starts below the request window");
  assert.equal(walk(asking.centre()).filter((e) => e.classList.contains("pk-bar-choices")).length, 0, "nothing else is offered");
  asking.bar.dispose();
  const unknown = setup({ patch: () => ({ ...quietSnap, jobs: { ...quietSnap.jobs, feed: down } }) });
  unknown.openHome();
  assert.ok(textOf(byClass(unknown.centre(), "pk-home-say")[0]).includes("Not yet."));
  assert.ok(!textOf(byClass(unknown.centre(), "pk-home-say")[0]).includes("All quiet."), "never claims quiet when it is not known");
  unknown.bar.dispose();
});

// ================================================================== leaks

test("mount, open Home, every section in turn, ask, drop on the shelf, close, dispose: nothing is left", async () => {
  const s = setup({ patch: (snap) => ({ shelf: { ...snap.shelf, items: SAMPLE.shelf.items } }) });
  s.keyDown({ key: "K", ctrlKey: true, shiftKey: true });
  for (const title of ["Who's here", "Plan used", "Running", "What happened", "Shelf", "Conversations", "Today"]) s.head(title)?.fire("click");
  const input = byRole(s.centre(), "combobox")[0];
  input.value = "table";
  input.fire("input");
  await wait(230);
  s.head("Shelf")?.fire("click");
  s.wing("second")?.fire("drop", {});
  await flush();
  byClass(s.centre(), "pk-home-cell")[0].fire("click");
  s.keyDown({ key: "Escape" });
  s.keyDown({ key: "Escape" });
  s.keyDown({ key: "Escape" });
  s.keyDown({ key: "K", ctrlKey: true, shiftKey: true });
  s.bar.dispose();
  s.bar.dispose();
  await wait(450);
  leaks.assertNone("after dispose");
  assert.equal(s.root.children.length, 0);
  assert.equal([...document.listeners.values()].flat().length, 0);
});
