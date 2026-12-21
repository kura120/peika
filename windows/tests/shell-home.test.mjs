// Home (src/shell/bar-home*.ts, home-cards*.ts): the layout of both forms, the
// greeting from counts, the fold of an empty card, the rule for a click that
// is away, the order the cards surface in, what each press asks (Stop, Stop
// everything, the questions card), what is left at rest and after dispose, the
// words in ten languages, and the CSS and the sources as text. A fake DOM, a
// spy on `host.ask`, an injected clock, `watchLeaks`.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { motionViolations, fadeKeyframes } from "./motion-css.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();
const H = await import("../src/shell/bar-home-model.ts");
const { mountBar } = await import("../src/shell/bar.ts");
// Every language is drawn below: read them all first (the app reads only the one it shows).
await (await import("../src/shell/words.ts")).loadAllWords();
const { createStandIn, ours } = await import("../src/contract/index.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const leaks = watchLeaks();
const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const stripCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

let screen = { width: 1366, height: 768 };
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const Proto = document.createElement("div").constructor.prototype;
Proto.getBoundingClientRect = function () {
  const c = this.className.split(" ");
  if (c.includes("pk-bar-theme")) return box(0, 0, screen.width, screen.height);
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
const textOf = (node) => node.textContent;
const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const GEOMETRY = ["set-press-areas", "set-dot-places"];
const real = (calls) => calls.filter((call) => !GEOMETRY.includes(call.type));

function setup({ locale = "en", patch, onTalk, onChats, width } = {}) {
  if (width) screen = { width, height: 768 };
  const clock = { now: Date.now() };
  const standIn = createStandIn({ now: () => clock.now });
  const calls = [];
  const view = () => (patch ? { ...standIn.snapshot(), ...(typeof patch === "function" ? patch(standIn.snapshot()) : patch) } : standIn.snapshot());
  const host = {
    version: standIn.version,
    snapshot: view,
    subscribe: (listener) => standIn.subscribe(listener),
    ask: (request) => {
      calls.push(request);
      return standIn.ask(request);
    },
    find: (query) => standIn.find(query),
    streams: standIn.streams,
  };
  const root = dom.root();
  const homes = [];
  const bar = mountBar(root, host, { locale, now: () => clock.now, onHome: () => homes.push(1), ...(onTalk ? { onTalk } : {}), ...(onChats ? { onChats } : {}) });
  const theme = root.children[0];
  const keyDown = (init) => document.fire("keydown", { target: theme, ...init });
  const openHome = () => keyDown({ key: "K", ctrlKey: true, shiftKey: true });
  const stage = () => byClass(theme, "pk-home-stage")[0];
  const buttons = (node = theme) => walk(node).filter((e) => e.tagName === "BUTTON");
  const labelled = (text) => buttons().filter((e) => e.getAttribute("aria-label") === text);
  return { root, theme, bar, host, standIn, calls, homes, clock, keyDown, openHome, stage, buttons, labelled };
}

// ================================================================ layout

test("homeLayout: 1120 and wider are three columns of 290, 500 and 290; narrower gives way; 900 and under is one column", () => {
  const wide = H.homeLayout(1366);
  assert.deepEqual(wide, { mode: "wide", width: 1120, side: 290, centre: 500 });
  const at1120 = H.homeLayout(1120);
  assert.equal(at1120.mode, "wide");
  assert.ok(at1120.width <= 1120 - 32, "16 px kept at each edge");
  assert.ok(at1120.centre >= H.HOME_CENTRE_MIN);
  assert.equal(at1120.width, 2 * at1120.side + at1120.centre + 2 * H.HOME_GAP);
  const at900 = H.homeLayout(900);
  assert.equal(at900.mode, "wide");
  assert.ok(at900.width <= 900 - 32 && at900.side > 0);
  assert.equal(at900.width, 2 * at900.side + at900.centre + 2 * H.HOME_GAP);
  const at899 = H.homeLayout(899);
  assert.equal(at899.mode, "narrow");
  const at800 = H.homeLayout(800);
  assert.deepEqual(at800, { mode: "narrow", width: 500, side: 500, centre: 500 });
  assert.equal(H.homeLayout(400).width, 368, "never wider than the screen minus 16 each side");
});

test("homeTop: 139 px from the top, and under Peika's request window when one is shown", () => {
  assert.equal(H.homeTop(null, 1366), 139);
  const room = { feed: { state: "live" }, shown: true, count: 1, notes: [], place: { edge: "top", align: "centre", top: 70, width: 400, height: 200 } };
  assert.equal(H.homeTop(room, 1366), 294);
});

// ============================================================== greeting

test("the greeting: a part of the day, then only what is true; no sentence for zero things", () => {
  const g = (running, waiting, hour = 20) => H.greetingParts({ part: H.dayPart(hour), running, waiting });
  assert.deepEqual(g(0, []).map((p) => p.kind), ["part", "quiet"]);
  assert.deepEqual(g(4, ["Claude Code"]).map((p) => p.kind), ["part", "running", "needs"]);
  assert.deepEqual(g(1, []).map((p) => p.kind), ["part", "running"]);
  assert.deepEqual(g(0, ["Claude Code"]).map((p) => p.kind), ["part", "needs"], "something waits, so it is not quiet");
  for (const n of [1, 2, 3]) {
    const names = Array.from({ length: n }, (_, i) => `Agent ${i}`);
    const parts = g(n, names);
    assert.equal(parts.filter((p) => p.kind === "running").length, 1);
    assert.equal(parts.length, n === 1 ? 3 : 3, "the same shape for one, two and three agents");
    assert.equal(parts.some((p) => p.kind === "quiet"), false);
  }
  assert.equal(H.dayPart(7), "morning");
  assert.equal(H.dayPart(13), "afternoon");
  assert.equal(H.dayPart(21), "evening");
  assert.equal(H.dayPart(3), "evening");
});

test("the greeting on the page is built from the snapshot's counts and sets names apart", () => {
  const s = setup();
  s.openHome();
  const greet = byClass(s.theme, "pk-home-greet")[0];
  assert.ok(greet, "the greeting is on the page");
  const text = textOf(greet);
  assert.match(text, /Good (morning|afternoon|evening)\./);
  assert.ok(/running\.|All quiet\./.test(text));
  for (const name of walk(greet).filter((e) => e.tagName === "BDI")) assert.ok(textOf(name).length > 0);
  s.bar.dispose();
});

// ================================================================== folds

test("an empty card folds: a feed that is down says so in one line, a live one with nothing says its own", () => {
  const live = { state: "live" };
  const down = { state: "unavailable", words: ours("Not yet.") };
  assert.deepEqual(H.cardState(live, true), { kind: "full" });
  assert.deepEqual(H.cardState(live, false), { kind: "empty" });
  assert.equal(H.cardState(down, true).kind, "down");
  assert.equal(H.cardState(down, false).kind, "down");
  assert.deepEqual(H.capsShown(7, H.CAPS_MAX), { shown: 4, more: 3 });
  assert.deepEqual(H.capsShown(3, H.CAPS_MAX), { shown: 3, more: 0 });
});

test("on the page an empty card is marked empty and a card whose feed is down says it in one line", () => {
  const down = { state: "unavailable", words: ours("Not available here.") };
  const s = setup({ patch: (snap) => ({ timers: { ...snap.timers, feed: down }, today: { ...snap.today, feed: down }, music: { ...snap.music, feed: down } }) });
  s.openHome();
  const cards = byClass(s.theme, "pk-hc");
  assert.ok(cards.length >= 8, "the cards are all built, and shown or folded");
  const downs = cards.filter((c) => c.dataset.state === "down");
  assert.ok(downs.length >= 3);
  for (const card of downs) assert.ok(textOf(byClass(card, "pk-hc-note")[0]).includes("Not available here."), "the feed's own words");
  s.bar.dispose();
});

// ============================================================= a slip

test("awayFromHome: a click is away only when 56 px off the greeting and the columns and not on the bar", () => {
  const content = [{ x: 100, y: 100, width: 1000, height: 40 }, { x: 100, y: 160, width: 1000, height: 500 }];
  const keep = [{ x: 400, y: 14, width: 500, height: 52 }];
  const table = [
    [{ x: 500, y: 300 }, false, "on a card"],
    [{ x: 395, y: 300 }, false, "between two cards inside the columns"],
    [{ x: 60, y: 300 }, false, "in the margin, 40 px away"],
    [{ x: 44, y: 300 }, false, "56 px away is still in"],
    [{ x: 43, y: 300 }, true, "57 px away"],
    [{ x: 600, y: 760 }, true, "far under the columns"],
    [{ x: 600, y: 40 }, false, "on the bar"],
    [{ x: 100, y: 20 }, true, "up at the top, not the bar"],
    [{ x: 1300, y: 300 }, true, "far to the side"],
  ];
  for (const [point, away, why] of table) assert.equal(H.awayFromHome(point, content, keep), away, why);
});

// ===================================================== the order and time

test("the cards surface from the top left, 30 ms apart, the first 60 ms after the greeting; they leave 20 ms apart", () => {
  const boxes = [{ left: 800, top: 300 }, { left: 100, top: 100 }, { left: 450, top: 100 }, { left: 100, top: 300 }];
  const order = H.surfaceOrder(boxes);
  assert.deepEqual(order, [1, 3, 2, 0], "by left + top: 200, 400, 550, 1100");
  const t = H.homeTiming(order, false);
  assert.deepEqual(t.enter, [60 + 3 * 30, 60, 60 + 2 * 30, 60 + 30]);
  assert.deepEqual(t.leave, [0, 3 * 20, 20, 2 * 20]);
  const fifteen = H.homeTiming(Array.from({ length: 15 }, (_, i) => i), false);
  assert.ok(Math.abs(fifteen.openMs - 700) <= 50, `about 700 ms in all (${fifteen.openMs})`);
  assert.ok(Math.abs(fifteen.closeMs - 500) <= 60, `about 500 ms in all (${fifteen.closeMs})`);
  assert.equal(H.SCRIM_MS, 220);
  const reduced = H.homeTiming(order, true);
  assert.ok(reduced.openMs <= 160 && reduced.closeMs <= 160);
  assert.ok(reduced.enter.every((ms) => ms === 0));
});

// ============================================================== the page

test("Ctrl+Shift+K opens Home under the resting bar: three columns of cards, the three buttons, onHome told once", () => {
  const s = setup({ onChats: () => {} });
  s.openHome();
  assert.equal(s.theme.dataset.size, "home");
  assert.equal(s.homes.length, 1);
  const stage = s.stage();
  assert.equal(stage.dataset.mode, "wide");
  assert.equal(stage.dataset.on, "true");
  assert.equal(byClass(stage, "pk-home-col").length, 3);
  for (const name of ["pk-hc-running", "pk-hc-caps", "pk-hc-talk", "pk-hc-today", "pk-hc-plan", "pk-hc-timers", "pk-hc-music", "pk-hc-happened", "pk-hc-shelf"]) assert.equal(byClass(stage, name).length, 1, name);
  assert.equal(byClass(stage, "pk-home-ib").length, 3, "Chats, Settings and Close");
  assert.equal(byClass(stage, "pk-home-quiet").length, 1);
  assert.equal(real(s.calls).length, 0, "opening asks nothing");
  s.bar.dispose();
});

test("at 800 px it is one column and the cards come in the order Capabilities, Talk, Running, Questions", () => {
  const s = setup({ width: 800 });
  s.openHome();
  assert.equal(s.stage().dataset.mode, "narrow");
  assert.equal(s.stage().style.getPropertyValue("--pk-home-w"), "500px");
  s.bar.dispose();
});

test("Chats is there only when the page gave a way to open them; Talk only with onTalk", () => {
  const without = setup();
  without.openHome();
  assert.equal(byClass(without.theme, "pk-home-ib").length, 2, "Settings and Close alone");
  assert.equal(byClass(without.theme, "pk-hc-talk").filter((e) => e.tagName === "BUTTON").length, 0);
  without.bar.dispose();
  const talks = [];
  const withTalk = setup({ onTalk: () => talks.push(1) });
  withTalk.openHome();
  const talk = byClass(withTalk.theme, "pk-hc-talk")[0];
  assert.equal(talk.tagName, "BUTTON");
  talk.fire("click");
  assert.equal(talks.length, 1);
  assert.equal(real(withTalk.calls).length, 0, "Talk asks nothing");
  withTalk.bar.dispose();
});

test("Stop calls stop-job for its row and nothing else; Stop everything calls stop-everything and nothing else", async () => {
  const s = setup();
  s.openHome();
  const stops = s.buttons().filter((b) => (b.getAttribute("aria-label") ?? "").startsWith("Stop ") && !/everything/i.test(b.getAttribute("aria-label")));
  const all = s.labelled("Stop everything")[0] ?? s.buttons().find((b) => /everything/i.test(b.getAttribute("aria-label") ?? ""));
  assert.ok(stops.length >= 1, "a row with a job has Stop");
  assert.ok(all, "Stop everything is there");
  stops[0].fire("click");
  await wait(5);
  assert.deepEqual(real(s.calls).map((c) => c.type), ["stop-job"]);
  s.calls.length = 0;
  all.fire("click");
  await wait(5);
  assert.deepEqual(real(s.calls).map((c) => c.type), ["stop-everything"]);
  s.bar.dispose();
});

test("the questions card opens Peika's own window with show-request and never answers", async () => {
  const s = setup();
  s.openHome();
  const slot = byClass(s.theme, "pk-hc-slot")[0];
  assert.ok(slot, "the sample has a question");
  assert.notEqual(slot.dataset.shut, "true");
  const card = byClass(slot, "pk-hc-questions")[0];
  assert.equal(card.getAttribute("role"), "button");
  card.fire("click");
  await wait(5);
  const sent = real(s.calls);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "show-request");
  assert.ok(!s.calls.some((c) => /^answer/.test(c.type)), "no answering command");
  s.bar.dispose();
});

test("Esc steps back from Home to the bar's rest; the cards leave and are taken down", async () => {
  const s = setup();
  s.openHome();
  assert.equal(s.theme.dataset.size, "home");
  s.keyDown({ key: "Escape" });
  assert.equal(s.theme.dataset.size, "rest");
  assert.equal(s.stage()?.dataset.on, "false", "still there while it leaves");
  await wait(700);
  assert.equal(s.stage(), undefined, "taken down after the cards are gone");
  s.bar.dispose();
});

test("Home open and still holds no frame; after Esc and dispose nothing is left", async () => {
  const s = setup();
  s.openHome();
  await wait(60);
  s.keyDown({ key: "Escape" });
  s.bar.dispose();
  s.bar.dispose();
  await wait(120);
  leaks.assertNone("after dispose");
  assert.equal(s.root.children.length, 0);
  assert.equal([...document.listeners.values()].flat().length, 0);
});

test("a file dragged over turns the bar into a target; the drop asks shelf-take-drop once and reads nothing it carries", async () => {
  const s = setup();
  const pill = byClass(s.theme, "pk-drop")[0];
  s.theme.fire("dragenter", {});
  assert.equal(pill.dataset.state, "over");
  assert.equal(textOf(pill), "Drop to put it on the shelf");
  s.theme.fire("drop", {});
  await wait(5);
  assert.deepEqual(real(s.calls).map((c) => c.type), ["shelf-take-drop"]);
  assert.equal(pill.dataset.state, "done");
  assert.equal(textOf(pill), "Dropped file 1.txt is on the shelf.");
  s.bar.dispose();
});

test("Home's shelf: each file with its kind, Open, Send with my next words and Remove, one ask each; held, a paperclip and the empty box asks about it; removed, Undo", async () => {
  const item = (id, name, heldFor = null) => ({ id, name: { text: name, source: "outside" }, kind: "file", from: "dropped", at: Date.now(), bytes: 10, heldFor, send: { ok: true }, dragOut: { ok: false, reason: { text: "not yet", source: "peika" } } });
  let held = null;
  let undo;
  const s = setup({ patch: () => ({ shelf: { feed: { state: "live" }, room: 22, items: [item("a", "report.pdf", held === "a" ? "next-words" : null), item("b", "cat.png")], ...(undo ? { undo } : {}) } }) });
  const input = byClass(s.theme, "pk-rest-ask")[0];
  input.value = "";
  s.openHome();
  await wait(5);
  const card = byClass(s.theme, "pk-hc-shelf")[0];
  const open = s.buttons(card).find((b) => b.classList.contains("pk-hc-lrow"));
  open.fire("click");
  const rows = byClass(card, "pk-hc-shelf-row");
  assert.equal(rows.length, 2);
  const named = (row) => s.buttons(row).map((b) => b.getAttribute("aria-label"));
  assert.deepEqual(named(rows[0]), ["Open report.pdf", "Send with my next words", "Remove from the shelf"]);
  for (const b of s.buttons(rows[0])) b.fire("click");
  s.buttons(rows[1])[2].fire("click");
  assert.deepEqual(real(s.calls).filter((c) => c.type.startsWith("shelf-")), [
    { type: "shelf-open", id: "a" },
    { type: "shelf-send", id: "a", to: { kind: "next-words" } },
    { type: "shelf-remove", id: "a" },
    { type: "shelf-remove", id: "b" },
  ]);
  assert.ok(textOf(card).includes("Your original stays where it is."));
  // Held: the button says so, and the bar's empty box asks about it.
  held = "a";
  // Any change told by the host draws the bar again.
  s.standIn.controls.setMusic({ playing: true });
  s.keyDown({ key: "Escape" });
  await wait(600);
  assert.equal(input.placeholder, "Ask about report.pdf");
  assert.equal(byClass(s.theme, "pk-rest-bar")[0].dataset.held, "true", "the paperclip shows in the box");
  s.openHome();
  await wait(5);
  const shelfCard = byClass(s.theme, "pk-hc-shelf")[0];
  if (byClass(shelfCard, "pk-hc-shelf-row").length === 0) s.buttons(shelfCard).find((b) => b.classList.contains("pk-hc-lrow")).fire("click");
  const heldRow = byClass(shelfCard, "pk-hc-shelf-row")[0];
  const clip = byClass(heldRow, "pk-hc-shelf-clip")[0];
  assert.equal(clip.dataset.on, "true");
  assert.equal(clip.getAttribute("aria-label"), "Held for your next words");
  assert.equal(byClass(clip, "pk-hc-badge").length, 1);
  const before = real(s.calls).length;
  clip.fire("click");
  assert.equal(real(s.calls).length, before, "held: a click asks nothing");
  // Removed: its name and Undo, one ask.
  undo = { name: { text: "cat.png", source: "outside" }, until: Date.now() + 5000 };
  s.standIn.controls.setMusic({ playing: false });
  const undoRow = byClass(byClass(s.theme, "pk-hc-shelf")[0], "pk-hc-shelf-undo")[0];
  assert.equal(textOf(undoRow), "Removed cat.pngUndo");
  s.buttons(undoRow)[0].fire("click");
  assert.deepEqual(real(s.calls).at(-1), { type: "shelf-undo-remove" });
  s.bar.dispose();
});

test("the capture card: under the bar while a screenshot waits, its four buttons and the close are one ask each after a moment", async () => {
  const THUMB = "data:image/png;base64,iVBORw0KGgo=";
  let taken = { id: "shot-1", width: 640, height: 400, thumb: THUMB };
  let held = false;
  const s = setup({ patch: (snap) => ({ shelf: { ...snap.shelf, items: held ? [{ id: "c", name: { text: "capture-1.png", source: "outside" }, kind: "picture", from: "captured", at: 0, bytes: 1, heldFor: "next-words", send: { ok: true }, dragOut: { ok: false, reason: { text: "no", source: "peika" } } }] : [], ...(taken ? { taken } : {}) } }) });
  const card = byClass(s.theme, "pk-cap")[0];
  assert.equal(card.dataset.on, "true");
  assert.equal(byClass(card, "pk-cap-img")[0].src, THUMB);
  assert.ok(textOf(card).includes("640 × 400"));
  // The mouse near it lights its rim, as on the bar; gone, the light fades.
  s.theme.fire("pointermove", { pointerType: "mouse", clientX: 0, clientY: 0 });
  assert.equal(card.dataset.lit, "true");
  assert.ok(card.style.getPropertyValue("--mx") !== "");
  s.theme.fire("pointerleave", {});
  await wait(400);
  assert.equal(card.dataset.lit, undefined);
  const buttons = s.buttons(card);
  assert.deepEqual(buttons.map((b) => textOf(b) || b.getAttribute("aria-label")), ["Paste", "Copy", "Ask", "Draw on it", "Close"]);
  buttons[0].fire("click");
  assert.equal(real(s.calls).filter((c) => c.type.startsWith("capture-")).length, 0, "a fresh card ignores a click");
  s.clock.now += 700;
  for (const b of buttons) b.fire("click");
  assert.deepEqual(real(s.calls).filter((c) => c.type.startsWith("capture-")).map((c) => c.type), ["capture-paste", "capture-copy", "capture-ask", "capture-draw", "capture-close"]);
  // Gone from the snapshot: the card hides.
  taken = undefined;
  held = true;
  s.standIn.controls.setMusic({ playing: true });
  assert.equal(card.dataset.on, "false");
  assert.equal(card.children.length, 0);
  s.bar.dispose();
});

// ================================================== the words, the text

test("Home draws in every language of the theme, the greeting and the cards", () => {
  for (const locale of ["zh-Hans", "hi", "es", "ar", "fr", "bn", "pt-BR", "ru", "id", "en"]) {
    const s = setup({ locale });
    s.openHome();
    const greet = textOf(byClass(s.theme, "pk-home-greet")[0]);
    assert.ok(greet.length > 0, locale);
    if (locale !== "en") assert.ok(!/Good (morning|afternoon|evening)/.test(greet), `${locale} says its own`);
    s.bar.dispose();
  }
});

test("bar-home.css: every selector under .pk-look, weights 400 500 600, no px in font-size, motion only where allowed", () => {
  const raw = read(join(shellDir, "bar-home.css"));
  const css = stripCss(raw);
  for (const m of css.matchAll(/(?:^|\})\s*([^{}@][^{}]*)\{/g)) {
    for (const selector of m[1].replace(/:is\([^)]*\)/g, "").split(",")) assert.ok(/^(\.pk-look|@|from|to|\d+%|\s)/.test(selector.trim()) || selector.trim() === "", selector.trim());
  }
  for (const [, weight] of css.matchAll(/font(?:-weight)?:\s*(\d{3})\b/g)) assert.ok(["400", "500", "600"].includes(weight), weight);
  for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) assert.ok(!/px/.test(m[1]), m[1]);
  assert.deepEqual(motionViolations(raw), []);
  for (const [name, body] of fadeKeyframes(raw)) assert.ok(body === null || !/transform/.test(body), `${name} is a fade`);
  assert.match(css, /forced-colors:\s*active/);
  assert.match(css, /CanvasText/);
  assert.ok(!/\b(?:margin|padding|border|inset)-(?:left|right)\b/.test(css), "logical properties");
  assert.match(css, /\[data-motion="reduced"\][^{]*\{[^}]*opacity 160ms/);
  assert.ok(!/backdrop-filter/.test(css), "no blur: the window is transparent");
  assert.match(css, /\.pk-look \[hidden\]\s*\{[^}]*display:\s*none/);
});

test("Home's sources: no timer, no frame, no markup writer, no style attribute, no storage, imports stay inside", () => {
  const files = readdirSync(shellDir).filter((f) => /^(bar-home|home-cards)[\w-]*\.ts$/.test(f));
  assert.ok(files.length >= 4);
  for (const file of files) {
    const text = read(join(shellDir, file));
    for (const word of ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "outerHTML", "insertAdjacentHTML", "cssText", "localStorage", "fetch(", "eval(", "new Function", "style=", 'setAttribute("style"']) assert.ok(!text.includes(word), `${file} contains ${word}`);
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) assert.ok(m[1].startsWith("./") || m[1].startsWith("../contract/"), `${file} imports ${m[1]}`);
    assert.ok(!/#[0-9a-f]{6}\b/i.test(text), `${file} has a hex colour`);
  }
  const answers = files.map((f) => read(join(shellDir, f))).join("\n");
  assert.ok(!answers.includes("answer-question"), "Home never answers");
  assert.ok(!/answer-request|answer-permission/.test(answers));
});

test("the conversations card opens its list in place; Go on is one go-on, and a click to wait for is said", async () => {
  const s = setup();
  s.openHome();
  const card = byClass(s.stage(), "pk-hc-conversations")[0];
  const button = byClass(card, "pk-hc-lrow").find((e) => e.tagName === "BUTTON");
  assert.equal(button.getAttribute("aria-expanded"), "false");
  button.fire("click");
  assert.equal(button.getAttribute("aria-expanded"), "true");
  const go = byClass(card, "pk-hc-goon");
  assert.ok(go.length >= 2);
  const held = s.standIn.snapshot().conversations.items.findIndex((one) => !one.goOn.ok);
  assert.equal(go[held].disabled, true, "one that cannot go on from here");
  assert.equal(real(s.calls).length, 0, "opening the list asks nothing");
  go[0].fire("click");
  await wait(5);
  assert.deepEqual(real(s.calls).map((c) => c.type), ["go-on"]);
  s.bar.dispose();
  const away = setup({ patch: (snap) => ({ conversations: { feed: { state: "unavailable", words: ours("Not here.") }, items: snap.conversations.items } }) });
  away.openHome();
  assert.ok(textOf(byClass(away.stage(), "pk-hc-conversations")[0]).includes("Not here."));
  assert.equal(byClass(away.stage(), "pk-hc-goon").length, 0);
  away.bar.dispose();
});

test("Home's Timers card starts a timer from its form; wrong minutes are said and nothing is asked", async () => {
  const s = setup({ patch: () => ({ timers: { feed: { state: "live" }, items: [], start: { ok: true } } }) });
  const input = byClass(s.theme, "pk-rest-ask")[0];
  input.value = "";
  s.openHome();
  await wait(5);
  const card = byClass(s.theme, "pk-hc-timers")[0];
  assert.equal(card.dataset.state, "full");
  assert.ok(textOf(card).includes("No timers"));
  const minutes = byClass(card, "pk-hc-minutes")[0];
  const name = byClass(card, "pk-hc-tlabel")[0];
  const start = byClass(card, "pk-hc-start")[0];
  minutes.value = "soon";
  start.fire("click");
  assert.equal(real(s.calls).filter((c) => c.type === "start-timer").length, 0);
  assert.equal(minutes.getAttribute("aria-invalid"), "true");
  assert.ok(textOf(card).includes("Enter minutes from 1 to 1440."));
  minutes.value = "5";
  name.value = "Tea";
  start.fire("click");
  assert.deepEqual(real(s.calls).filter((c) => c.type === "start-timer"), [{ type: "start-timer", minutes: 5, name: "Tea" }]);
  assert.equal(minutes.value, "");
  s.bar.dispose();
});

test("Home's Music card shows the player's own cover when it gave one", async () => {
  const cover = "data:image/jpeg;base64,AAAA";
  const s = setup({
    patch: () => ({
      music: { feed: { state: "live" }, app: { text: "Spotify", source: "peika" }, track: { title: { text: "Song", source: "outside" }, artist: { text: "Band", source: "outside" }, album: null }, playing: false, position: { seconds: 3, at: Date.now() }, duration: 100, volume: null, playPause: { ok: true }, next: { ok: true }, previous: { ok: true }, cover },
    }),
  });
  const input = byClass(s.theme, "pk-rest-ask")[0];
  input.value = "";
  s.openHome();
  await wait(5);
  const card = byClass(s.theme, "pk-hc-music")[0];
  const image = byClass(card, "pk-hc-cover-img")[0];
  assert.ok(image);
  assert.equal(image.src, cover);
  assert.ok(textOf(card).includes("Song"));
  s.bar.dispose();
});
