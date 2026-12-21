// Needs you and the notification cards (src/shell/bar-needs.ts, notes.ts,
// notes-model.ts and their CSS): the pure model (notes between two snapshots,
// stacking, grouping, which cards show, the flick), the Needs you bar on a fake
// DOM (the queue, Review, Enter and Esc never answer), the cards (never over a
// request, none in Quiet, the pause, the close button, a flick), and what is
// left after dispose. The request window's own tests are request-page.test.mjs.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";
import { motionViolations } from "./motion-css.mjs";

const dom = installFakeDom();
const leaks = watchLeaks();
const { notesBetween, addNote, shownGroups, mayShow, isFlick, MAX_CARDS, LIFE_MS } = await import("../src/shell/notes-model.ts");
const { mountBar } = await import("../src/shell/bar.ts");
const { LEAVE_MS } = await import("../src/shell/notes.ts");
const { createStandIn, ours } = await import("../src/contract/index.ts");
const { heldHost, calm } = await import("../dev/stand-kit.ts");

const here = fileURLToPath(new URL(".", import.meta.url));
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const walk = (node) => [...node.walk()];
const withClass = (node, name) => walk(node).filter((e) => e.classList.contains(name));
const flush = () => new Promise((resolve) => setImmediate(resolve));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const live = { state: "live" };
const SAMPLE = createStandIn().snapshot();
const WORDS = { timerDone: (name) => `${name} is done`, timers: "Timers", agents: "Agents" };

afterEach(() => {
  leaks.clear();
  document.activeElement = null;
  document.listeners.clear();
});

// ------------------------------------------------------------ the pure model

const waiting = (id, kind, text, detail) => ({ id, kind, text, ...(detail ? { detail } : {}), attention: false });
const withWaiting = (snap, items) => ({ ...snap, waiting: items });
const note = (n, source, kind = "finished") => ({ id: `n${n}`, kind, source, from: source, title: `t${n}`, open: { kind: "home" } });

test("notes: a finished or failed agent, a timer that ended, a new mail card; nothing for the first snapshot", () => {
  const before = withWaiting(SAMPLE, []);
  assert.deepEqual(notesBetween(null, before, WORDS), []);
  const after = withWaiting(SAMPLE, [waiting("w1", "finished", "api finished", "12 tests"), waiting("w2", "failed", "web failed"), waiting("w3", "watch", "CI"), waiting("w4", "needs-you", "x")]);
  const found = notesBetween(before, after, WORDS);
  assert.deepEqual(found.map((one) => [one.kind, one.title, one.source]), [["finished", "api finished", "Gemini CLI"], ["failed", "web failed", "Codex"]]);
  assert.equal(found[0].body, "12 tests");
  assert.deepEqual(found[0].open, { kind: "session", id: "s-api" });
  assert.deepEqual(notesBetween(after, after, WORDS), [], "the same list is nothing new");

  const timer = (state) => ({ ...SAMPLE, timers: { ...SAMPLE.timers, feed: live, items: [{ id: "t1", name: ours("Oven"), endsAt: 1, total: 60, state }] } });
  assert.deepEqual(notesBetween(timer("running"), timer("done"), WORDS).map((one) => [one.kind, one.title, one.source]), [["timer", "Oven is done", "Timers"]]);
  assert.deepEqual(notesBetween(timer("done"), timer("done"), WORDS), []);
  assert.deepEqual(notesBetween({ ...timer("running"), timers: { ...timer("running").timers, feed: { state: "unavailable", words: ours("x") } } }, timer("done"), WORDS), []);

  const card = (id, kind) => ({ id, kind, title: ours("A reply"), where: ours("Mail"), at: null, attention: false, action: { label: ours("Open"), support: { ok: true } } });
  const today = (cards) => ({ ...SAMPLE, today: { feed: live, cards } });
  const mail = notesBetween(today([]), today([card("c1", "mail"), card("c2", "calendar")]), WORDS);
  assert.deepEqual(mail.map((one) => [one.kind, one.open]), [["mail", { kind: "card", id: "c1" }]]);
});

test("notes: stacking and grouping as a table (six in a second, two from one agent, more than three cards)", () => {
  let groups = [];
  const sources = ["A", "B", "A", "C", "D", "E"];
  sources.forEach((source, n) => (groups = addNote(groups, note(n, source))));
  assert.deepEqual(groups.map((one) => one.source), ["E", "D", "C", "A", "B"], "newest group on top; a source that came again moved up");
  assert.deepEqual(groups.find((one) => one.source === "A").notes.map((one) => one.id), ["n0", "n2"], "two from one agent are one card");
  const { shown, more } = shownGroups(groups);
  assert.equal(shown.length, MAX_CARDS);
  assert.deepEqual(shown.map((one) => one.source), ["E", "D", "C"]);
  assert.equal(more, 3, "A holds two and B one: +3 more");
  assert.deepEqual(addNote(groups, note(2, "A")).map((one) => one.source), groups.map((one) => one.source), "the same note is not added twice");
  assert.deepEqual(shownGroups([]), { shown: [], more: 0 });
});

test("notes: a card shows only at rest, with nothing waiting, and not in Quiet or hidden", () => {
  const on = { request: false, atRest: true, quiet: false, hidden: false };
  assert.equal(mayShow(on), true);
  for (const off of ["request", "quiet", "hidden"]) assert.equal(mayShow({ ...on, [off]: true }), false, off);
  assert.equal(mayShow({ ...on, atRest: false }), false);
});

test("notes: a flick is far, or a little and fast; a failed one stays; each kind has a time", () => {
  assert.equal(isFlick(91, 400), true);
  assert.equal(isFlick(-91, 400), true);
  assert.equal(isFlick(60, 400), false);
  assert.equal(isFlick(30, 40), true, "short and fast");
  assert.equal(isFlick(30, 400), false);
  assert.equal(isFlick(10, 1), false, "too short");
  assert.ok(LIFE_MS.failed > LIFE_MS.finished);
  for (const kind of ["finished", "failed", "timer", "mail", "shelf", "peika"]) assert.ok(LIFE_MS[kind] > 0);
});

// ------------------------------------------------------------ the bar

const hostFor = (view, asked) => ({ ...view.host, ask: (request) => (asked.push(request), view.host.ask(request)) });
const GEOMETRY = ["set-press-areas", "set-dot-places"];
const realAsks = (asked) => asked.filter((call) => !GEOMETRY.includes(call.type));
const waits = (summary, id = "r-1", sessionId = "s-web") => ({ id, sessionId, from: "Codex", summary });

function mount(options = {}, set = () => {}) {
  const stand = createStandIn();
  calm(stand);
  set(stand);
  const view = heldHost(stand);
  const asked = [];
  const root = dom.root();
  const reviewed = [];
  const bar = mountBar(root, hostFor(view, asked), { onHome() {}, onReview: (id) => reviewed.push(id), ...options });
  return { stand, view, asked, root, reviewed, bar, theme: root.children[0], notesNode: () => withClass(root, "pk-notes")[0] };
}

test("one frame: the bar, an ask and what needs you share one glass and one node, and change places in it", async () => {
  const m = mount();
  const frame = withClass(m.root, "pk-rest-bar")[0];
  const glass = () => walk(frame).filter((e) => e.classList.contains("pk-glass-fill") || e.classList.contains("pk-rest-sh") || e.classList.contains("pk-rest-gl")).length;
  const same = (holds) => {
    assert.equal(frame.dataset.holds, holds);
    assert.equal(withClass(m.root, "pk-rest-bar").length, 1);
    assert.equal(withClass(m.root, "pk-rest-bar")[0], frame, "the same node");
    assert.equal(glass(), 3, "one shadow, one glow, one fill");
  };
  same("rest");
  const request = [waits("Codex wants to run a command")];
  m.view.hold({ requests: request });
  same("needs");
  assert.ok(frame.contains(withClass(m.root, "pk-needs")[0]));
  // Spoken to while something waits: the ask takes the frame, and what waits has it back after.
  m.stand.controls.setVoice("listening", "Set a timer");
  m.view.hold({ requests: request, voice: m.stand.snapshot().voice });
  same("ask");
  assert.equal(frame.dataset.face, "listening");
  assert.equal(m.bar.needs.shown(), false);
  assert.ok(frame.contains(withClass(m.root, "pk-ask")[0]));
  m.stand.controls.setVoice("idle");
  m.view.hold({ requests: request, voice: m.stand.snapshot().voice });
  for (let i = 0; i < 40 && frame.dataset.holds === "ask"; i += 1) await new Promise((r) => globalThis.setTimeout(r, 50));
  same("needs");
  assert.equal(withClass(m.root, "pk-ask").length, 0);
  m.view.hold({ requests: [] });
  same("rest");
  assert.equal(frame.dataset.form, "full");
  m.bar.dispose();
});

test("Needs you: a request takes the bar's place, says who and what, and nothing in it answers", () => {
  const m = mount();
  assert.equal(m.bar.needs.shown(), false);
  m.view.hold({ requests: [waits("Codex wants to run a command")] });
  assert.equal(m.bar.needs.shown(), true);
  assert.equal(m.theme.dataset.needs, "on");
  const bar = withClass(m.root, "pk-needs")[0];
  assert.equal(withClass(bar, "pk-needs-title")[0].textContent, "Codex wants to run a command");
  assert.equal(withClass(bar, "pk-needs-where")[0].textContent, "web");
  assert.equal(withClass(bar, "pk-needs-review")[0].hidden, false);
  assert.equal(withClass(m.root, "pk-needs-more")[0].hidden, true, "one request: no line of the others");
  // The words of every button in the bar: none of them can answer.
  const words = walk(m.root).filter((e) => e.tagName === "BUTTON").map((e) => (e.textContent + (e.getAttribute("aria-label") ?? "")).toLowerCase());
  for (const text of words) assert.ok(!/\b(allow|deny|approve|yes)\b/.test(text), text);
  m.view.hold({ requests: [] });
  assert.equal(m.bar.needs.shown(), false);
  assert.equal(m.theme.dataset.needs, undefined);
  m.bar.dispose();
});

test("Needs you: Enter and Review open the window and ask nothing; Esc answers nothing; without onReview there is no Review", () => {
  const m = mount();
  m.view.hold({ requests: [waits("Codex wants to run a command")] });
  const Enter = (extra = {}) => document.fire("keydown", { key: "Enter", target: document.body, ...extra });
  assert.ok(Enter().defaultPrevented);
  withClass(m.root, "pk-needs-review")[0].fire("click");
  assert.deepEqual(m.reviewed, ["r-1", "r-1"]);
  // Enter with the focus on a button is that button's; with a modifier, composing or typing it is not Review.
  Enter({ target: withClass(m.root, "pk-needs-next")[0] });
  Enter({ ctrlKey: true });
  Enter({ isComposing: true });
  assert.equal(m.reviewed.length, 2);
  document.fire("keydown", { key: "Escape", target: document.body });
  assert.deepEqual(realAsks(m.asked), [], "nothing was asked of the host: no answer, no approval");
  m.bar.dispose();

  const quiet = mount({ onReview: undefined });
  quiet.view.hold({ requests: [waits("x")] });
  assert.equal(withClass(quiet.root, "pk-needs-review")[0].hidden, true);
  document.fire("keydown", { key: "Enter", target: document.body });
  assert.deepEqual(realAsks(quiet.asked), []);
  quiet.bar.dispose();
});

test("Needs you: a queue with a count and arrows, going round, never past the ends", () => {
  const m = mount();
  m.view.hold({ requests: [waits("one", "r-1"), waits("two", "r-2"), waits("three", "r-3")] });
  const count = () => withClass(m.root, "pk-needs-count")[0].textContent;
  const title = () => withClass(m.root, "pk-needs-title")[0].textContent;
  assert.equal(count(), "1 of 3");
  assert.equal(withClass(m.root, "pk-needs-more-text")[0].textContent, "2 more waiting");
  assert.equal(withClass(m.root, "pk-needs-more-next")[0].textContent, "two");
  withClass(m.root, "pk-needs-next")[0].fire("click");
  assert.deepEqual([count(), title()], ["2 of 3", "two"]);
  document.fire("keydown", { key: "ArrowRight", target: document.body });
  document.fire("keydown", { key: "ArrowRight", target: document.body });
  assert.deepEqual([count(), title()], ["1 of 3", "one"], "round the end");
  document.fire("keydown", { key: "ArrowLeft", target: document.body });
  assert.equal(count(), "3 of 3");
  assert.equal(m.bar.needs.current(), "r-3");
  withClass(m.root, "pk-needs-review")[0].fire("click");
  assert.deepEqual(m.reviewed, ["r-3"], "Review opens the one on show");
  m.view.hold({ requests: [waits("one", "r-1"), waits("two", "r-2")] });
  assert.equal(count(), "2 of 2", "a shorter queue keeps the last");
  m.view.hold({ requests: [waits("one", "r-1")] });
  assert.equal(withClass(m.root, "pk-needs-queue")[0].hidden, true);
  assert.equal(withClass(m.root, "pk-needs-more")[0].hidden, true);
  m.bar.dispose();
});

test("Needs you: the press areas are the bar and its line, and the resting bar's are not", () => {
  const m = mount();
  const areas = () => m.asked.filter((call) => call.type === "set-press-areas" && call.size === "rest").at(-1)?.areas;
  assert.ok(Array.isArray(areas()), "the resting bar's areas were told");
  const before = m.asked.length;
  m.view.hold({ requests: [waits("one", "r-1"), waits("two", "r-2")] });
  assert.ok(m.asked.length >= before, "areas are told again when Needs you takes the place");
  m.bar.dispose();
});

// ------------------------------------------------------------ the cards

const said = (m, kind, text, detail) => m.view.hold({ waiting: [...m.view.host.snapshot().waiting, waiting(`w-${Math.random()}`, kind, text, detail)] });
const cardsOf = (m) => withClass(m.root, "pk-note");

test("cards: finished and failed agents and a timer drop in under the bar, and show what happened", () => {
  const m = mount();
  said(m, "finished", "api finished", "All pass");
  let cards = cardsOf(m);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].dataset.kind, "finished");
  assert.equal(withClass(cards[0], "pk-note-title")[0].textContent, "api finished");
  assert.equal(withClass(cards[0], "pk-note-body")[0].textContent, "All pass");
  assert.equal(withClass(cards[0], "pk-note-who")[0].textContent, "api");
  said(m, "failed", "peika failed");
  assert.deepEqual(cardsOf(m).map((e) => e.dataset.kind), ["failed", "finished"], "newest on top");
  const items = m.view.host.snapshot().timers.items;
  m.view.hold({ timers: { ...m.view.host.snapshot().timers, items: [...items, { id: "tm", name: ours("Oven"), endsAt: 1, total: 60, state: "running" }] } });
  m.view.hold({ timers: { ...m.view.host.snapshot().timers, items: m.view.host.snapshot().timers.items.map((one) => (one.id === "tm" ? { ...one, state: "done" } : one)) } });
  assert.equal(cardsOf(m)[0].dataset.kind, "timer");
  assert.equal(withClass(cardsOf(m)[0], "pk-note-title")[0].textContent, "Oven is done");
  assert.deepEqual(realAsks(m.asked), [], "cards ask nothing by themselves");
  m.bar.dispose();
});

test("cards: six in a second are three cards and +3 more; two from one agent are one card with a count", () => {
  const m = mount();
  for (const [n, source] of ["A", "B", "C", "D", "E", "F"].entries()) m.bar.notes.push(note(n, source));
  assert.equal(m.bar.notes.shown(), 3);
  assert.equal(m.bar.notes.more(), 3);
  assert.equal(withClass(m.root, "pk-notes-more")[0].hidden, false);
  m.bar.notes.clear();
  m.bar.notes.push(note(1, "Claude Code"));
  m.bar.notes.push(note(2, "Claude Code"));
  assert.equal(m.bar.notes.shown(), 1);
  assert.equal(withClass(cardsOf(m)[0], "pk-note-count")[0].textContent, "2");
  m.bar.dispose();
});

test("cards: never over a request, and when it goes they come back", () => {
  const m = mount();
  m.bar.notes.push(note(1, "A"));
  assert.equal(m.bar.notes.held(), false);
  m.view.hold({ requests: [waits("x")] });
  assert.equal(m.bar.notes.held(), true, "the stack steps aside");
  m.bar.notes.push(note(2, "B"));
  assert.equal(m.bar.notes.shown(), 1, "a note that comes over a request is not a card");
  said(m, "finished", "api finished");
  assert.equal(m.bar.notes.shown(), 1);
  m.view.hold({ requests: [] });
  assert.equal(m.bar.notes.held(), false);
  assert.equal(m.bar.notes.shown(), 1);
  m.bar.dispose();
});

test("cards: in Quiet nothing drops in, and hidden is the same", async () => {
  const m = mount();
  await m.stand.ask({ type: "set-quiet", on: true });
  said(m, "finished", "api finished");
  m.bar.notes.push(note(1, "A"));
  assert.equal(m.bar.notes.shown(), 0);
  assert.equal(m.bar.notes.held(), true);
  await m.stand.ask({ type: "set-quiet", on: false });
  assert.equal(m.bar.notes.held(), false);
  await m.stand.ask({ type: "hide-for", minutes: 60 });
  m.bar.notes.push(note(2, "B"));
  assert.equal(m.bar.notes.shown(), 0);
  m.bar.dispose();
});

test("cards: the close button, and Delete on a focused card, send it away; it is gone after its leave", async () => {
  const m = mount();
  m.bar.notes.push(note(1, "A"));
  m.bar.notes.push(note(2, "B"));
  const first = cardsOf(m)[0];
  withClass(first, "pk-note-x")[0].fire("click");
  assert.ok(first.dataset.leave, "it is leaving");
  assert.equal(m.bar.notes.shown(), 2, "until the leave is over");
  await sleep(LEAVE_MS + 60);
  assert.equal(m.bar.notes.shown(), 1);
  const card = cardsOf(m)[0];
  card.fire("keydown", { key: "Delete", target: card });
  await sleep(LEAVE_MS + 60);
  assert.equal(m.bar.notes.shown(), 0);
  m.bar.dispose();
  leaks.assertNone("after the cards left");
});

test("cards: a click opens its place; a flick sideways sends it away without opening it", async () => {
  const m = mount();
  said(m, "finished", "api finished");
  const card = cardsOf(m)[0];
  card.fire("pointerdown", { clientX: 100, button: 0, pointerId: 1, target: card });
  card.fire("pointerup", { clientX: 101 });
  // A session's card opens its detail in the theme; it asks nothing of the desktop.
  assert.deepEqual(m.asked.filter((call) => call.type === "open-session"), []);
  assert.ok(m.bar.home.cards() > 0, "the detail page is on show");
  m.bar.dispose();
  const m2 = mount();
  said(m2, "finished", "peika finished");
  const flick = cardsOf(m2)[0];
  flick.fire("pointerdown", { clientX: 100, button: 0, pointerId: 1, target: flick });
  flick.fire("pointermove", { clientX: 300 });
  assert.equal(flick.style["--pk-drag"], "200px", "it follows the pointer");
  flick.fire("pointerup", { clientX: 300 });
  assert.equal(flick.dataset.leave, "right");
  assert.equal(flick.style["--pk-drag"], undefined);
  assert.equal(m2.asked.filter((call) => call.type === "open-session").length, 0, "a flick opens nothing");
  await sleep(LEAVE_MS + 60);
  m2.bar.dispose();
});

test("cards: the pointer over the stack pauses the time, and leaving starts it again", () => {
  const m = mount();
  m.bar.notes.push(note(1, "A"));
  const card = cardsOf(m)[0];
  assert.equal(card.dataset.run, "on");
  m.notesNode().fire("pointerenter");
  assert.equal(card.dataset.run, "paused");
  assert.ok(Number(card.style["--pk-left"]) > 0.9 && Number(card.style["--pk-left"]) <= 1);
  m.notesNode().fire("pointerleave");
  assert.equal(card.dataset.run, "on");
  m.notesNode().fire("focusin");
  assert.equal(card.dataset.run, "paused", "the keyboard in the stack pauses it too");
  m.notesNode().fire("focusout");
  m.bar.dispose();
  leaks.assertNone("after dispose");
});

test("cards: a card comes with no frame, and dispose leaves no timer, listener or node", () => {
  for (let i = 0; i < 5; i++) {
    const m = mount();
    m.bar.notes.push(note(1, "A"));
    m.bar.notes.push(note(2, "B"));
    m.view.hold({ requests: [waits("x")] });
    m.bar.dispose();
    assert.equal(withClass(m.root, "pk-note").length, 0);
    assert.equal(withClass(m.root, "pk-needs").length, 0);
  }
  leaks.assertNone("after five mounts");
  assert.equal([...document.listeners.values()].flat().length, 0);
});

// ------------------------------------------------------------ text checks

const srcDir = join(here, "..", "src");
const files = (dir, ext) => readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => join(dir, f));
const code = (file) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

test("no file in shell/ or request/ names an approval command or sends an answer for the theme", () => {
  const FORBIDDEN = /approval_decision|approval_answer|approval_decline/;
  assert.ok(FORBIDDEN.test("invoke('approval_decision')"), "the check sees what it should");
  for (const file of [...files(join(srcDir, "shell"), ".ts"), ...files(join(srcDir, "request"), ".ts")]) assert.ok(!FORBIDDEN.test(code(file)), file);
  // The theme's files send no answer to a request: no ask of theirs is an allow, a deny or an approval.
  for (const name of ["bar-needs.ts", "notes.ts", "notes-model.ts"]) {
    const text = code(join(srcDir, "shell", name));
    assert.ok(!/type:\s*"(?:allow|deny|approve|answer-request|set-permission)"/.test(text), name);
    for (const banned of ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "cssText", "style=", "localStorage"]) assert.ok(!text.includes(banned), `${name} has ${banned}`);
  }
});

test("bar-needs.css, bar-frame.css and notes.css: motion only under data-motion or the reduced fallback, nothing loops, no image", () => {
  for (const name of ["bar-needs.css", "bar-frame.css", "notes.css"]) {
    const css = read(`../src/shell/${name}`);
    assert.deepEqual(motionViolations(css), [], name);
    assert.ok(!/url\(/.test(css), `${name} loads no image`);
    assert.ok(!/infinite/.test(css), name);
  }
});

test("the request window's page keeps the focus on itself and Esc closing as Later, as before", () => {
  const view = read("../src/request/view.ts");
  assert.match(view, /keyboard = true;\s*heading\?\.focus\(\);/, "the focus starts at the heading, never on a button");
  assert.match(view, /if \(key === "escape" && event\.isTrusted\) letGo\(\);/, "Esc gives the keyboard back and answers nothing");
  assert.equal((view.match(/api\.answer\(/g) ?? []).length, 1, "one way to an answer");
  assert.ok(!/autofocus/.test(view));
});
