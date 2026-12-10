// The voice on the page (src/shell/bar-voice.ts and bar.ts; the drawing is in
// shell-voice.test.mjs): the card's asks, Esc, where it goes around Peika's request window, Home, the
// words, reduced motion and forced colours, CSS as text, and what is left
// after dispose. Fake frames, a fake clock, a recording canvas, a spy on
// `host.ask`. Every regex that reads a file allows \r?\n.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { motionViolations, fadeKeyframes } from "./motion-css.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();

// ------------------------------------------------- frames, clock and canvas
let clock = 1000;
/** What drawing one picture costs on the fake clock. */
let cost = 0;
const queue = new Map();
let handles = 0;
globalThis.requestAnimationFrame = (fn) => (queue.set(++handles, fn), handles);
globalThis.cancelAnimationFrame = (id) => queue.delete(id);
performance.now = () => clock;
const leaks = watchLeaks();

const V = await import("../src/shell/bar-voice-model.ts");
const M = await import("../src/shell/bar-model.ts");
const { mountBar } = await import("../src/shell/bar.ts");
const { createStandIn, ours, outside, yes, no } = await import("../src/contract/index.ts");
const { translate } = await import("../src/shell/words.ts");
const { LOCALES, dirOf } = await import("../src/shell/locale.ts");
const { BAR_TEXT } = await import("../src/shell/bar-text.ts");
const { VOICE_PATHS } = await import("../src/shell/bar-icons.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const read = (path) => readFileSync(path, "utf8");

/** Runs the frames of `ms`, one every `step`. Returns how many ran. */
function frames(ms, step = 1000 / 60) {
  let ran = 0;
  for (let at = 0; at < ms; at += step) {
    clock += step;
    const due = [...queue.values()];
    queue.clear();
    for (const fn of due) {
      ran += 1;
      fn();
    }
  }
  return ran;
}

/** What was drawn: the calls by name. */
let calls2d = [];
const fakeCtx = () =>
  new Proxy({}, {
    get: (target, name) => {
      if (name in target) return target[name];
      return (...args) => {
        calls2d.push([name, ...args]);
        if (name === "clearRect") clock += cost;
        return name === "createLinearGradient" ? { addColorStop: (at, colour) => calls2d.push(["stop", at, colour]) } : undefined;
      };
    },
    set: (target, name, value) => ((target[name] = value), calls2d.push(["set", name, value]), true),
  });
const strokes = () => calls2d.filter((c) => c[0] === "stroke").length;

const Proto = document.createElement("div").constructor.prototype;
Proto.getContext = function () {
  return this.tagName === "CANVAS" && this.className.includes("pk-voice-canvas") ? fakeCtx() : null;
};
let screen = { width: 1366, height: 768 };
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const at = (el, width, height) => box(Number.parseFloat(el.style.left) || 0, Number.parseFloat(el.style.top) || 0, width, height);
Proto.getBoundingClientRect = function () {
  const c = this.className.split(" ");
  if (c.includes("pk-bar-theme")) return box(0, 0, screen.width, screen.height);
  if (c.includes("pk-home-centre")) return box(443, 0, 480, 500);
  if (c.includes("pk-home-dot")) return box(657, 20, 52, 52);
  if (c.includes("pk-voice-tab")) return at(this, 50, 46);
  if (c.includes("pk-voice-panel")) return at(this, 384, 130);
  if (c.includes("pk-bar-tab")) return box(651, 0, 64, 37);
  if (c.includes("pk-plate") && c.includes("pk-bar")) return box(336, 0, 700, 46);
  if (c.includes("pk-bar-dot")) return this.parentNode?.className.includes("pk-bar-tab") ? box(656, 3, 54, 30) : box(346, 2, 40, 44);
  return box(0, 0, 0, 0);
};

/** The media that match, as a fake window. */
function fakeWindow(...matching) {
  const list = (query) => ({ matches: matching.some((one) => query.includes(one)), addEventListener() {}, removeEventListener() {} });
  globalThis.window = { matchMedia: list, devicePixelRatio: 3 };
}

afterEach(() => {
  leaks.clear();
  queue.clear();
  cost = 0;
  calls2d = [];
  screen = { width: 1366, height: 768 };
  document.activeElement = null;
  document.visibilityState = "visible";
  document.listeners.clear();
  delete globalThis.window;
});

const walk = (node) => [...node.walk()];
const byClass = (node, name) => walk(node).filter((e) => e.classList.contains(name));
const flush = () => new Promise((resolve) => setImmediate(resolve));
const GEOMETRY = ["set-press-areas", "set-dot-places"];
const live = { state: "live" };
const room = (place) => ({ feed: live, shown: true, count: 1, notes: [], place: { edge: "top", align: "center", ...place } });

function setup({ locale = "en", patch, dir, onTalk = true, ask, now } = {}) {
  const standIn = createStandIn();
  standIn.controls.setRequestRoom({ feed: live, shown: false, count: 0, notes: [], place: null });
  for (const one of standIn.snapshot().questions.questions) standIn.controls.resolveQuestion(one.id, false);
  const s = { calls: [], talks: 0, listeners: new Set(), patch: patch ?? {}, drawn: 0, frames: [] };
  const host = {
    version: standIn.version,
    snapshot: () => ({ ...standIn.snapshot(), ...(typeof s.patch === "function" ? s.patch(standIn.snapshot()) : s.patch) }),
    subscribe: (l) => standIn.subscribe(l),
    ask: (request) => {
      s.calls.push(request);
      return ask ? ask(request, standIn) : standIn.ask(request);
    },
    find: (query) => standIn.find(query),
    streams: { voiceLevel: (l) => (s.listeners.add(l), () => s.listeners.delete(l)) },
  };
  const root = dom.root();
  const bar = mountBar(root, host, { locale, ...(now ? { now } : {}), ...(dir ? { dir } : {}), ...(onTalk ? { onTalk: () => (s.talks += 1) } : {}), voice: { onFrame: (ms, threads) => s.frames.push([ms, threads]) } });
  const theme = root.children[0];
  const one = (name) => byClass(theme, name)[0];
  return Object.assign(s, {
    bar,
    theme,
    standIn,
    one,
    voice: (state, words) => standIn.controls.setVoice(state, words),
    level: (level) => s.listeners.forEach((l) => l({ level, who: "you" })),
    real: () => s.calls.filter((call) => !GEOMETRY.includes(call.type)),
    buttons: () => (one("pk-voice-buttons") ? walk(one("pk-voice-buttons")).filter((e) => e.tagName === "BUTTON") : []),
    button: (text) => s.buttons().find((e) => e.textContent === text),
    canvas: () => byClass(theme, "pk-voice-canvas")[0],
    esc: () => document.fire("keydown", { target: theme, key: "Escape" }),
    openBar: () => one("pk-bar-tab").children[0].fire("click"),
    openHome: () => {
      s.openBar();
      walk(theme).find((e) => e.classList.contains("pk-bar-dot") && e.parentNode?.getAttribute("role") === "toolbar").fire("click");
    },
    dotOfBar: () => walk(theme).find((e) => e.classList.contains("pk-bar-dot") && e.parentNode?.getAttribute("role") === "toolbar"),
    sent: (type) => s.calls.filter((call) => call.type === type).at(-1),
  });
}

const LIVE = ["listening", "thinking", "speaking"];
const STILL = ["stopped", "muted", "error"];

/** A veil that is open and settled in `state`. */
function opened(state, fill = () => 0) {
  const v = V.newVeil();
  V.setVeilState(v, state);
  for (let i = 0; i < 240; i++) V.stepVeil(v, 1 / 60);
  for (let i = 0; i < V.RING; i++) v.ring[i] = fill(i);
  return v;
}

// ================================================================= the asks

test("each button sends its one ask, and nothing else does: not the mount, not a state, not time, not closing", async () => {
  const cases = [
    ["listening", "Mute", [{ type: "voice-mute", muted: true }]],
    ["listening", "Close", [{ type: "voice-stop" }]],
    ["thinking", "Stop", [{ type: "voice-stop" }]],
    ["speaking", "Interrupt", [{ type: "voice-interrupt" }]],
    ["speaking", "Stop", [{ type: "voice-stop" }]],
    ["stopped", "Close", []],
    ["stopped", "Talk again", []],
    ["muted", "Unmute", [{ type: "voice-mute", muted: false }]],
    ["muted", "Close", []],
    ["error", "Close", []],
    ["error", "Talk again", []],
  ];
  const all = { listening: ["Mute", "Close"], thinking: ["Stop"], speaking: ["Interrupt", "Stop"], stopped: ["Talk again", "Close"], muted: ["Unmute", "Close"], error: ["Talk again", "Close"] };
  for (const [state, text, expected] of cases) {
    const s = setup({ ask: () => new Promise(() => {}) });
    assert.deepEqual(s.real(), [], "none on mount");
    s.voice(state);
    frames(2000);
    assert.deepEqual(s.buttons().map((b) => b.textContent), all[state], state);
    assert.deepEqual(s.real(), [], "none when a state comes or time passes");
    const button = s.button(text);
    button.fire("click");
    button.fire("click");
    s.button(text)?.fire("click");
    assert.deepEqual(s.real(), expected, `${state} ${text}`);
    assert.equal(s.talks, text === "Talk again" ? 3 : 0, "Talk is the caller's, with no ask");
    s.bar.dispose();
    assert.deepEqual(s.real(), expected, "none at dispose");
  }
  const bare = setup({ onTalk: false });
  bare.voice("stopped");
  assert.deepEqual(bare.buttons().map((b) => b.textContent), ["Close"], "no Talk again without onTalk");
  bare.bar.dispose();
});

test("unmuting waits for the click in Peika's window and says so; a refusal says so; a button that cannot act says why", async () => {
  const s = setup();
  s.voice("muted");
  s.button("Unmute").fire("click");
  await flush();
  assert.equal(s.one("pk-bar-status").textContent, "Confirm in Peika's window");
  assert.equal(s.standIn.snapshot().voice.state, "muted", "nothing changed");
  s.voice("listening");
  assert.equal(byClass(s.one("pk-voice-buttons"), "pk-bar-status").length, 0, "another state, no note");
  s.bar.dispose();
  const refused = setup({ ask: () => Promise.resolve({ ok: false, reason: ours("No.") }) });
  refused.voice("thinking");
  refused.button("Stop").fire("click");
  await flush();
  assert.equal(refused.one("pk-bar-status").textContent, "Peika could not do that.");
  refused.bar.dispose();
  const off = setup({ patch: (snap) => ({ voice: { ...snap.voice, stop: no("Only its app can stop it."), interrupt: { ok: false, reason: outside("<b>no</b>") } } }) });
  off.voice("speaking");
  assert.ok(off.buttons().every((b) => b.disabled));
  const words = off.one("pk-voice-buttons").textContent;
  assert.ok(words.includes("Only its app can stop it.") && words.includes("<b>no</b>"), "the reason is text");
  for (const b of off.buttons()) assert.ok(walk(off.theme).some((e) => e.id === b.getAttribute("aria-describedby")));
  off.bar.dispose();
});

test("Esc stops an open voice once, then steps as before; without stop it steps at once", async () => {
  assert.equal(M.escStep({ voice: true, form: true, panel: true, bar: true, home: true }), "voice");
  assert.equal(M.escStep({ voice: false, form: true, panel: true, bar: true }), "form");
  for (const state of LIVE) {
    const s = setup({ ask: () => new Promise(() => {}) });
    s.openHome();
    s.voice(state);
    s.esc();
    assert.deepEqual(s.real(), [{ type: "voice-stop" }], state);
    assert.equal(s.theme.dataset.size, "home", "and nothing else");
    s.esc();
    assert.deepEqual(s.real(), [{ type: "voice-stop" }], "sent once");
    assert.equal(s.theme.dataset.size, "bar", "then Home closes");
    s.esc();
    s.esc();
    assert.deepEqual(s.real(), [{ type: "voice-stop" }]);
    assert.ok(s.one("pk-voice-panel"), "an open voice is never hidden by Esc");
    s.bar.dispose();
  }
  // The host that answers: stopped, then Esc puts the card away, then the bar; a new opening can be stopped again.
  const s = setup({ ask: (request, standIn) => standIn.ask(request) });
  s.openBar();
  s.voice("speaking");
  s.esc();
  await flush();
  assert.equal(s.standIn.snapshot().voice.state, "stopped");
  s.esc();
  frames(1500);
  assert.equal(s.theme.dataset.voice, undefined);
  assert.equal(s.theme.dataset.size, "bar");
  s.esc();
  assert.equal(s.theme.dataset.size, "rest");
  s.voice("listening");
  s.esc();
  assert.equal(s.real().filter((c) => c.type === "voice-stop").length, 2);
  s.bar.dispose();
  const cannot = setup({ patch: (snap) => ({ voice: { ...snap.voice, stop: no("No.") } }) });
  cannot.openHome();
  cannot.voice("speaking");
  cannot.esc();
  assert.deepEqual(cannot.real(), []);
  assert.equal(cannot.theme.dataset.size, "bar");
  cannot.bar.dispose();
});

// ============================================================ where it goes

const meet = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("voiceLayout: the veil and the card never meet Peika's request window; a veil that cannot fit is dropped and the card stays", () => {
  let seed = 7;
  const rnd = (a, b) => a + ((seed = (seed * 16807) % 2147483647) / 2147483647) * (b - a);
  let dropped = 0;
  let kept = 0;
  for (let i = 0; i < 4000; i++) {
    const size = [[1366, 768], [1920, 1080], [800, 600], [400, 700]][i % 4];
    const screen = { width: size[0], height: size[1] };
    const held = room({ top: rnd(0, 300), width: rnd(100, Math.min(700, screen.width)), height: rnd(60, 400) });
    const dot = { x: rnd(25, screen.width - 25), y: rnd(17, 46) };
    const card = { width: Math.min(384, screen.width - 16), height: rnd(100, 300) };
    const { veil, card: at } = V.voiceLayout(dot, screen, held, i % 2 === 1, card);
    const request = M.requestRect(held, screen.width);
    assert.ok(!meet(at, request), "the card");
    assert.ok(!meet(veil, request), "the veil");
    assert.ok(!meet(veil, at), "not each other");
    assert.deepEqual([at.width, at.height], [card.width, card.height]);
    assert.ok(at.x >= 8 - 1e-6 && at.x + at.width <= screen.width - 8 + 1e-6);
    veil ? kept++ : dropped++;
    if (veil) {
      const origin = dot.x - veil.x;
      assert.deepEqual([veil.width, veil.height, veil.y], [400, 236, dot.y - 6]);
      const body = origin + V.leanFor(origin) * 130;
      assert.ok(veil.x >= 0 && body >= 140 - 1e-6 && body <= 260 + 1e-6, "near an edge the threads lean in");
    }
  }
  assert.ok(dropped > 100 && kept > 100, `${dropped} dropped, ${kept} kept`);
  const plain = V.voiceLayout({ x: 683, y: 23 }, { width: 1366, height: 768 }, null, false);
  assert.deepEqual(plain.veil, { x: 483, y: 17, width: 400, height: 236 });
  assert.equal(V.leanFor(200), 0);
  assert.ok(plain.card.y >= plain.veil.y + plain.veil.height);
  assert.equal(V.voiceLayout({ x: 683, y: 23 }, { width: 1366, height: 300 }, null, false).veil, null, "no room below");
});

test("the bar gives its place to the dot tab, in the middle where the dot rests; the press areas are the tab and the card; it comes back after the closing", () => {
  for (const from of ["rest", "bar"]) {
    const s = setup();
    if (from === "bar") s.openBar();
    const dots = JSON.stringify(s.sent("set-dot-places"));
    s.voice("speaking", "Take the 13:25.");
    assert.equal(s.theme.dataset.voice, "on");
    assert.equal(s.theme.dataset.size, "bar");
    assert.equal(s.sent("set-dot-places").places.bar.x, 683, "the dot is where the threads hang from");
    const tab = s.one("pk-voice-tab").getBoundingClientRect();
    assert.equal(tab.left + tab.width / 2, 683, "the middle");
    const areas = s.sent("set-press-areas");
    assert.equal(areas.size, "bar");
    assert.equal(areas.areas.length, 2, "the tab and the card, never the veil");
    assert.deepEqual([areas.areas[0].x, areas.areas[1].width], [658, 384]);
    const sent = s.calls.filter((c) => c.type === "set-press-areas").length;
    s.voice("speaking", "Take the 13:25. The");
    frames(1000);
    assert.equal(s.calls.filter((c) => c.type === "set-press-areas").length, sent, "only when they change");
    assert.ok(s.canvas());
    s.theme.fire("pointerdown", { clientX: 900, clientY: 600 });
    assert.equal(s.theme.dataset.voice, "on", "a press elsewhere does not close it");
    s.voice("ready");
    assert.ok(s.one("pk-voice-tab"), "the veil closes first");
    frames(400);
    assert.ok(s.canvas());
    frames(400);
    assert.equal(s.one("pk-voice-tab"), undefined);
    assert.equal(s.canvas(), undefined);
    assert.equal(queue.size, 0);
    assert.equal(s.theme.dataset.size, from);
    assert.equal(JSON.stringify(s.sent("set-dot-places")), dots, "and the dots are back where they were");
    assert.equal(s.theme.dataset.voice, undefined);
    s.bar.dispose();
  }
});

test("a request held over the veil: no canvas and no frame, the card stays clear of it, and the press areas leave it out", () => {
  for (const dir of ["ltr", "rtl"]) {
    const s = setup({ dir });
    s.openBar();
    s.voice("speaking", "Hello");
    frames(500);
    assert.ok(s.canvas());
    s.standIn.controls.setRequestRoom(room({ top: 8, width: 420, height: 220 }));
    assert.equal(s.canvas(), undefined, "dropped");
    assert.equal(frames(500), 0);
    assert.equal(queue.size, 0);
    assert.equal(s.listeners.size, 0, "and no loudness is asked for");
    assert.ok(s.one("pk-voice-line").textContent.includes("is speaking"));
    const request = { x: 473, y: 8, width: 420, height: 220 };
    for (const area of s.sent("set-press-areas").areas) assert.ok(!meet(area, request), JSON.stringify(area));
    s.standIn.controls.setRequestRoom({ feed: live, shown: false, count: 0, notes: [], place: null });
    assert.ok(s.canvas(), "and back");
    assert.equal(queue.size, 1);
    // A closing whose veil is dropped still ends.
    s.voice("ready");
    s.standIn.controls.setRequestRoom(room({ top: 8, width: 420, height: 220 }));
    assert.equal(s.one("pk-voice-tab"), undefined);
    s.bar.dispose();
  }
});

test("Home: the slot is empty when ready and filled otherwise; the sentence and the wings follow; it moves with Home", () => {
  const s = setup();
  s.openHome();
  const slot = s.bar.voiceSlot();
  assert.equal(slot.childNodes.length, 0);
  const home = s.one("pk-home");
  s.voice("listening", "Which boat");
  assert.ok(slot.classList.contains("has-veil"));
  assert.equal(slot.childNodes.length, 2);
  assert.ok(home.classList.contains("has-voice") && home.classList.contains("is-voice-open"));
  assert.ok(byClass(slot, "pk-voice-canvas").length === 1 && byClass(slot, "pk-plate").length === 0);
  assert.equal(s.theme.dataset.voice, undefined, "no dot tab in Home");
  s.voice("stopped");
  assert.ok(home.classList.contains("has-voice") && !home.classList.contains("is-voice-open"), "the wings are back");
  document.activeElement = s.button("Close");
  s.button("Close").fire("click");
  frames(1000);
  assert.equal(slot.childNodes.length, 0);
  assert.ok(!home.classList.contains("has-voice"));
  assert.equal(document.activeElement, s.one("pk-home-dot"), "the focus is on the dot");
  s.voice("speaking");
  assert.equal(slot.childNodes.length, 2, "a new state shows it again");
  s.esc();
  s.esc();
  assert.equal(s.theme.dataset.size, "bar");
  assert.equal(s.theme.dataset.voice, "on", "in the bar it hangs under the tab");
  assert.ok(byClass(s.one("pk-voice-stage"), "pk-voice-panel")[0].classList.contains("pk-plate"));
  document.fire("keydown", { target: s.theme, key: "k", ctrlKey: true });
  assert.equal(s.theme.dataset.size, "home", "Ctrl K: the field is Home's");
  assert.equal(s.bar.voiceSlot().childNodes.length, 2);
  s.bar.dispose();
});

test("opening never takes the focus; a focus in the bar goes to the tab, and back to the dot when the card goes", () => {
  const s = setup();
  s.voice("listening");
  assert.equal(document.activeElement, null);
  s.voice("ready");
  frames(1500);
  s.openBar();
  assert.equal(document.activeElement, s.dotOfBar());
  s.voice("stopped");
  assert.equal(document.activeElement, s.one("pk-voice-tab").children[0]);
  s.button("Close").focus();
  s.button("Close").fire("click");
  frames(1500);
  assert.equal(document.activeElement, s.dotOfBar());
  s.voice("speaking");
  assert.ok(s.one("pk-voice-tab").fire("pointerdown").defaultPrevented, "a press on the tab keeps the focus");
  s.bar.dispose();
});

test("a feed that goes: no veil, the feed's words only if the card was there, and no button that asks", () => {
  const s = setup();
  s.standIn.controls.setFeed("voice", { state: "unavailable", words: ours("Not now.") });
  assert.equal(s.one("pk-voice-panel"), undefined, "nothing that was not there");
  s.standIn.controls.setFeed("voice", live);
  s.bar.dispose();
  const t = setup();
  t.voice("speaking", "Hello");
  t.standIn.controls.setFeed("voice", { state: "unavailable", words: ours("Not now.") });
  assert.equal(t.one("pk-voice-line").textContent, "Not now.");
  assert.equal(t.canvas(), undefined);
  assert.equal(frames(500), 0);
  assert.deepEqual(t.buttons().map((b) => b.textContent), ["Close"]);
  t.button("Close").fire("click");
  assert.equal(t.one("pk-voice-panel"), undefined);
  assert.deepEqual(t.real(), []);
  t.bar.dispose();
});

// =============================================================== the stream

test("the loudness is listened to only while it hears or speaks, is drawn, and the page is there", () => {
  const s = setup();
  assert.equal(s.listeners.size, 0);
  for (const [state, n] of [["listening", 1], ["thinking", 0], ["speaking", 1], ["stopped", 0], ["muted", 0], ["listening", 1], ["error", 0], ["speaking", 1], ["ready", 0]]) {
    s.voice(state);
    assert.equal(s.listeners.size, n, state);
  }
  s.voice("listening");
  s.level(0.9);
  frames(500);
  document.visibilityState = "hidden";
  document.fire("visibilitychange");
  assert.equal(s.listeners.size, 0);
  assert.equal(queue.size, 0, "no frame while hidden");
  s.voice("thinking");
  assert.equal(queue.size, 0);
  document.visibilityState = "visible";
  document.fire("visibilitychange");
  assert.equal(queue.size, 1);
  s.voice("speaking");
  assert.equal(s.listeners.size, 1);
  s.bar.dispose();
  assert.equal(s.listeners.size, 0);
});

test("on the page: ready draws nothing, a live state draws, a still one stops, and another area's news draws nothing", () => {
  const s = setup();
  assert.equal(queue.size, 0);
  assert.equal(s.canvas(), undefined);
  s.voice("speaking");
  s.level(0.7);
  frames(1000);
  assert.ok(s.frames.length > 50 && s.frames.every(([, threads]) => threads === 92));
  assert.ok(strokes() > 92 * 50);
  for (const state of STILL) {
    s.voice(state);
    frames(4000);
    assert.equal(queue.size, 0, state);
    const drawn = s.frames.length;
    s.standIn.controls.setMusic({ playing: false });
    s.standIn.controls.setMusic({ playing: true });
    assert.equal(frames(1000), 0, `${state}: news of the music asks for no frame`);
    assert.equal(s.frames.length, drawn);
  }
  s.bar.dispose();
});

// ================================================================ the words

test("the state line changes once a state; the words are read at most every 1.5 s, never word by word", async () => {
  let now = 10_000;
  const s = setup({ now: () => now });
  s.voice("speaking", "Take");
  const line = s.one("pk-voice-line");
  assert.equal(line.getAttribute("role"), "status");
  let changes = 0;
  const replace = line.replaceChildren.bind(line);
  line.replaceChildren = (...nodes) => ((changes += 1), replace(...nodes));
  const said = byClass(s.one("pk-voice-panel"), "pk-bar-sr")[0];
  assert.equal(said.getAttribute("aria-live"), "polite");
  assert.equal(said.textContent, "Take");
  const heard = [];
  const say = said.replaceChildren.bind(said);
  said.replaceChildren = (...nodes) => (heard.push(nodes.map((n) => n.textContent).join("")), say(...nodes));
  for (const text of ["Take the", "Take the 13:25.", "Take the 13:25. The", "Take the 13:25. The 17:50"]) {
    now += 100;
    s.voice("speaking", text);
    assert.equal(s.one("pk-voice-words").textContent, text, "the page shows them at once");
  }
  assert.deepEqual(heard, []);
  await new Promise((resolve) => globalThis.setTimeout(resolve, 1450));
  assert.deepEqual(heard, ["the 13:25. The 17:50"], "what is new, once");
  assert.equal(changes, 0);
  s.voice("stopped");
  assert.equal(changes, 1);
  s.bar.dispose();
  const w = (text, final = false) => ({ text, final });
  assert.equal(V.worthSaying(w("hel"), w("hello")), false, "not a part of a word");
  assert.equal(V.worthSaying(w("hello"), w("hello you")), true);
  assert.equal(V.worthSaying(w("hello"), w("hello", true)), true, "final");
  assert.equal(V.newPart("a b", "a b c"), "c");
});

test("outside names and words are a bdi and never an element; the hints are Peika's own", () => {
  const bad = "<img src=x onerror=x>";
  const s = setup({ patch: (snap) => ({ line: { ...snap.line, answerer: { id: "x", name: outside(bad), place: "online" } } }) });
  s.voice("speaking", bad);
  const panel = s.one("pk-voice-panel");
  assert.equal(walk(panel).filter((e) => e.tagName === "IMG").length, 0);
  assert.equal(s.one("pk-voice-line").textContent, `${bad} is speaking`);
  assert.ok(s.one("pk-voice-line").find("BDI").length === 1 && s.one("pk-voice-words").find("BDI").length === 1);
  for (const e of walk(panel)) for (const value of e.attributes.values()) assert.ok(!value.includes("<img"));
  for (const [state, hint] of [["listening", BAR_TEXT.voice.hints.listening], ["muted", BAR_TEXT.voice.hints.muted]]) {
    s.voice(state);
    assert.equal(s.one("pk-voice-words").textContent, hint);
    assert.equal(s.one("pk-voice-words").find("BDI").length, 0);
  }
  assert.deepEqual(V.voiceWords({ words: null, reason: null }, "error"), { kind: "hint", state: "error" });
  assert.deepEqual(V.voiceWords({ words: null, reason: ours("No line.") }, "error").label.text, "No line.");
  s.bar.dispose();
  const alone = setup({ patch: (snap) => ({ line: { ...snap.line, answerer: null } }) });
  alone.voice("thinking");
  assert.equal(alone.one("pk-voice-line").textContent, "Thinking");
  alone.bar.dispose();
  assert.equal(new Set([...Object.values(VOICE_PATHS), "dots"]).size, 6, "a shape for each state");
});

test("ten languages draw the voice's words; right to left only in Arabic", () => {
  for (const locale of LOCALES) {
    const s = setup({ locale });
    s.voice("listening");
    assert.equal(s.theme.dir, dirOf(locale));
    assert.equal(s.theme.dir === "rtl", locale === "ar");
    assert.equal(s.one("pk-voice-line").textContent, translate("Listening", locale));
    assert.deepEqual(s.buttons().map((b) => b.textContent), [translate("Mute", locale), translate("Close", locale)]);
    assert.equal(s.one("pk-voice-panel").getAttribute("aria-label"), translate("Voice", locale));
    s.voice("speaking");
    assert.equal(s.one("pk-voice-line").textContent, translate("{name} is speaking", locale, { name: "Claude" }));
    s.bar.dispose();
  }
});

// =============================================== reduced motion, forced colours

test("reduced motion: no frame; one look every 125 ms while it hears or speaks, a picture only when the step changes", async () => {
  fakeWindow("prefers-reduced-motion");
  const asked = handles;
  const s = setup();
  const base = leaks.counts().intervals;
  s.voice("thinking");
  assert.deepEqual([queue.size, leaks.counts().intervals - base, s.frames.length], [0, 0, 1], "one still picture");
  s.voice("speaking");
  assert.equal(leaks.counts().intervals - base, 1);
  const before = s.frames.length;
  for (let i = 0; i < 40; i++) {
    s.level(i % 2 ? 1 : 0.05);
    await new Promise((resolve) => globalThis.setTimeout(resolve, 13));
  }
  assert.ok(s.frames.length - before <= 5, `at most 8 a second: ${s.frames.length - before} in about 0.5 s`);
  s.level(0.5);
  await new Promise((resolve) => globalThis.setTimeout(resolve, 280));
  const same = s.frames.length;
  s.level(0.52);
  await new Promise((resolve) => globalThis.setTimeout(resolve, 280));
  assert.equal(s.frames.length, same, "the same step draws nothing");
  s.voice("stopped");
  assert.equal(leaks.counts().intervals - base, 0);
  s.voice("ready");
  assert.equal(s.one("pk-voice-veil").dataset.closing, "true");
  await new Promise((resolve) => globalThis.setTimeout(resolve, 170));
  assert.equal(s.one("pk-voice-tab"), undefined);
  assert.equal(queue.size, 0);
  assert.equal(handles, asked, "no frame was ever asked for");
  s.bar.dispose();
});

test("forced colours: no canvas, no loop, no loudness; the card says it all; more contrast is brighter and thicker", () => {
  fakeWindow("forced-colors");
  const s = setup();
  s.voice("speaking", "Hello");
  assert.deepEqual([s.canvas(), queue.size, s.listeners.size], [undefined, 0, 0]);
  assert.equal(s.one("pk-voice-line").textContent, "Claude is speaking");
  assert.equal(s.buttons().length, 2);
  s.voice("ready");
  assert.equal(s.one("pk-voice-tab"), undefined);
  s.bar.dispose();
  const v = opened("listening");
  assert.ok(V.shapeVeil(v, 92, V.newShape(), 0.25).strength[50] > V.shapeVeil(v, 92, V.newShape()).strength[50]);
  fakeWindow();
  const dense = setup();
  dense.voice("listening");
  assert.deepEqual([dense.canvas().width, dense.canvas().height], [800, 472], "the pixel ratio is capped at 2");
  dense.bar.dispose();
});

/// ============================================ the theme's motion attribute

/** A window whose reduced-motion query can change and fire. */
function motionWindow(reduces) {
  const listeners = new Set();
  const list = { matches: reduces, addEventListener: (type, fn) => type === "change" && listeners.add(fn), removeEventListener: (type, fn) => type === "change" && listeners.delete(fn) };
  globalThis.window = { matchMedia: (query) => (query.includes("prefers-reduced-motion") ? list : { matches: false, addEventListener() {}, removeEventListener() {} }), devicePixelRatio: 3 };
  return { count: () => listeners.size, set: (value) => ((list.matches = value), listeners.forEach((fn) => fn({ matches: value }))) };
}

test("motion: the system allows and the setting is reduced gives the still shape and the slow look", () => {
  motionWindow(false);
  const s = setup();
  s.standIn.ask({ type: "set-motion", motion: "reduced" });
  assert.equal(s.theme.dataset.motion, "reduced");
  const base = leaks.counts().intervals;
  s.voice("thinking");
  assert.deepEqual([queue.size, s.frames.length], [0, 1], "no loop, one still picture");
  s.voice("speaking");
  assert.equal(leaks.counts().intervals - base, 1, "the slow look");
  s.bar.dispose();
});

test("motion: the system reduces and the setting is full gives the full ring; flipping the attribute while it listens switches live", () => {
  const media = motionWindow(true);
  const s = setup();
  assert.equal(s.theme.dataset.motion, "reduced");
  s.standIn.ask({ type: "set-motion", motion: "full" });
  assert.equal(s.theme.dataset.motion, "full");
  const base = leaks.counts().intervals;
  s.voice("listening");
  assert.equal(queue.size, 1, "the loop runs");
  assert.equal(leaks.counts().intervals - base, 0, "no slow look");
  s.standIn.ask({ type: "set-motion", motion: "reduced" });
  assert.deepEqual([s.theme.dataset.motion, queue.size, leaks.counts().intervals - base], ["reduced", 0, 1], "live: the loop stops, the slow look starts");
  s.standIn.ask({ type: "set-motion", motion: "follow" });
  assert.deepEqual([s.theme.dataset.motion, queue.size], ["reduced", 0], "follow with a reducing system");
  media.set(false);
  assert.deepEqual([s.theme.dataset.motion, queue.size, leaks.counts().intervals - base], ["full", 1, 0], "the system flips, the loop is back");
  s.voice("ready");
  document.visibilityState = "hidden";
  document.fire("visibilitychange");
  assert.equal(queue.size, 0, "hidden and idle stop the loop");
  s.bar.dispose();
  assert.equal(media.count(), 0, "no listener is left");
});

test("motion: the voice's own query is gone: it reads the attribute", () => {
  const source = read(join(shellDir, "bar-voice.ts"));
  assert.ok(!/media\("\(prefers-reduced-motion/.test(source));
  assert.match(source, /dataset\["motion"\]/);
});

// ============================================================ css and sources

const stripCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("bar-voice.css: under .pk-look, tokens, weights, rem, logical sides, motion only in its reduced block, forced colours", () => {
  const css = stripCss(read(join(shellDir, "bar-voice.css")));
  const rules = [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].filter((m) => !/^\s*(from|to)\s*$/.test(m[1]));
  for (const [, selectors] of rules) for (const selector of selectors.split(",")) assert.match(selector.trim(), /^\.pk-look/, selector.trim());
  for (const [, token] of css.matchAll(/var\((--[\w-]+)/g)) assert.match(token, /^--look-/, token);
  for (const [, weight] of css.matchAll(/font(?:-weight)?:\s*(\d{3})\b/g)) assert.ok(["400", "500", "600"].includes(weight), weight);
  for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) assert.ok(!/px/.test(m[1]), m[1]);
  assert.ok(!/:root/.test(css) && !/\b(?:margin|padding|border|inset)-(?:left|right)\b/.test(css));
  assert.deepEqual(motionViolations(css), [], "no motion outside the motion attribute and its fallback");
  for (const [name, body] of fadeKeyframes(css)) assert.ok(body !== null && !/transform/.test(body), `${name} is a fade`);
  assert.deepEqual([...new Set(css.match(/\d+ms/g))], ["140ms"]);
  const forced = css.split("forced-colors")[1];
  assert.ok(/pk-voice-canvas\s*\{\s*display:\s*none/.test(forced) && /CanvasText/.test(forced));
  assert.match(read(fileURLToPath(new URL("../dev/bar-preview.ts", import.meta.url))), /import "\.\.\/src\/shell\/bar-voice\.css"/);
});

test("the sources: five files, imports stay inside, no timer or frame by name, the loop is the only one that asks for frames, no microphone", () => {
  const files = readdirSync(shellDir).filter((f) => /^bar-voice.*\.ts$/.test(f)).sort();
  assert.deepEqual(files, ["bar-voice-draw.ts", "bar-voice-loop.ts", "bar-voice-model.ts", "bar-voice.ts"]);
  for (const file of files) {
    const raw = read(join(shellDir, file));
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const banned of ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "getUserMedia", "AudioContext", "webgl", "fetch(", "drawImage", "Date.now"]) assert.ok(!code.includes(banned), `${file} has ${banned}`);
    for (const m of raw.matchAll(/(?:from|import)\s+"([^"]+)"/g)) assert.ok(/^\.\//.test(m[1]) || m[1] === "../contract/index", `${file} imports ${m[1]}`);
    assert.ok(!/: any\b|as any|as unknown as/.test(code), `${file} has any`);
    if (file !== "bar-voice.ts" && file !== "bar-voice-loop.ts") assert.ok(!/\.(listen|timeout|interval|frame|child)\(/.test(code), `${file} starts something`);
  }
  const askers = readdirSync(shellDir).filter((f) => /^bar.*\.ts$/.test(f) && /\.frame\(/.test(read(join(shellDir, f))));
  assert.deepEqual(askers, ["bar-voice-loop.ts"]);
  assert.ok(/\r?\n/.test(read(join(shellDir, "bar-voice.ts"))));
});

// ============================================================= what is left

test("nothing is left: every state, Home and back, closing, dispose; and dispose in the middle of it", async () => {
  for (const until of [...V.VEIL_STATES, "ready"]) {
    const before = leaks.counts();
    const s = setup();
    for (const state of V.VEIL_STATES) {
      s.voice(state, "Some words");
      s.level(0.5);
      frames(200);
    }
    s.openHome();
    s.voice("listening", "More words");
    frames(100);
    s.esc();
    await flush();
    s.voice(until);
    frames(until === "ready" ? 2000 : 100);
    s.bar.dispose();
    await flush();
    assert.deepEqual(leaks.counts(), before, until);
    assert.equal(s.listeners.size, 0);
    assert.equal(queue.size, 0);
    assert.equal(s.theme.parentNode === null || !s.theme.parentNode?.childNodes.includes(s.theme), true);
  }
});
