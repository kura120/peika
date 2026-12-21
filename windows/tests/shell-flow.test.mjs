// The plain theme's dictation pill and capture card (src/shell/pill-card.ts,
// capture-card.ts) on a fake DOM: what each state draws, the voice bars and
// their settle, the click guard, and that dispose() leaves nothing behind.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();

// The fake element has no removeEventListener, and the Disposer needs one. This
// one removes the listener and keeps a count, so a test can see what is left.
const proto = Object.getPrototypeOf(dom.root());
let live = 0;
const addOriginal = proto.addEventListener;
proto.addEventListener = function (type, fn) {
  live += 1;
  return addOriginal.call(this, type, fn);
};
proto.removeEventListener = function (type, fn) {
  const list = this.listeners.get(type) ?? [];
  if (list.includes(fn)) live -= 1;
  this.listeners.set(type, list.filter((x) => x !== fn));
};

const { drawPillCard, FADE_MS } = await import("../src/shell/pill-card.ts");
const { drawCaptureCard } = await import("../src/shell/capture-card.ts");
const { pillMessage, PILL_TEXT } = await import("../src/shell/pill-text.ts");
const { BARS, REST, pushLevel, targets } = await import("../src/shell/pill-levels.ts");

const leaks = watchLeaks();
afterEach(() => {
  leaks.clear();
  live = 0;
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const none = { message: "", detail: "" };
const actions = () => {
  const calls = [];
  return { calls, onCancel: () => calls.push("cancel"), onPaste: () => calls.push("paste") };
};
const withClass = (root, name) => [...root.walk()].filter((e) => e.classList.contains(name));
const caption = (card) => withClass(card.node, "pk-pill-caption")[0];
const bars = (card) => withClass(card.node, "pk-pill-bar");
const buttons = (card) => card.node.find("button");
/** The dot's states differ by their parts: count the circles and the paths. */
const dotParts = (card) => {
  const svg = card.node.find("svg").find((s) => (s.getAttribute("class") ?? "").includes("pk-dot-svg"));
  return { circles: svg.find("circle").length, paths: svg.find("path").length };
};
const scale = (bar) => Number(/scaleY\(([^)]+)\)/.exec(bar.style.transform)[1]);

test("each pill state draws its dot, its words, its buttons and its bars", () => {
  const card = drawPillCard(actions());
  const cases = [
    ["listening", PILL_TEXT.listening, { circles: 3, paths: 0 }, false, true],
    ["locked", PILL_TEXT.handsFree, { circles: 3, paths: 0 }, true, true],
    ["working", PILL_TEXT.working, { circles: 1, paths: 1 }, false, false],
    ["cleaning", PILL_TEXT.cleaning, { circles: 1, paths: 1 }, false, false],
    ["message", pillMessage("empty", ""), { circles: 1, paths: 0 }, false, false],
  ];
  for (const [state, words, dot, hasButtons, hasBars] of cases) {
    card.show({ state, ...none, message: state === "message" ? "empty" : "" });
    assert.equal(card.node.dataset.state, state);
    assert.equal(caption(card).textContent, words, state);
    assert.deepEqual(dotParts(card), dot, state);
    assert.equal(buttons(card).length, hasButtons ? 2 : 0, state);
    assert.equal(bars(card).length, hasBars ? BARS : 0, `${state}: bars`);
    assert.ok(card.node.classList.contains("is-on"));
  }
  card.show({ state: "cleaning", message: "translate", detail: "" });
  assert.equal(caption(card).textContent, PILL_TEXT.translating);
  card.dispose();
});

test("the caption is a polite status and the buttons are named", () => {
  const card = drawPillCard(actions());
  card.show({ state: "locked", ...none });
  assert.equal(caption(card).getAttribute("role"), "status");
  assert.equal(caption(card).getAttribute("aria-live"), "polite");
  assert.deepEqual(buttons(card).map((b) => b.getAttribute("aria-label")), ["Cancel", "Paste"]);
  assert.ok(buttons(card)[1].classList.contains("pk-pill-primary"));
  card.dispose();
});

test("each message code gives its text, and a detail is shown as text", () => {
  const codes = ["empty", "noengine", "busy", "elevated", "away", "copied", "asheard"];
  const seen = new Set();
  for (const code of codes) {
    const text = pillMessage(code, "");
    assert.ok(text.length > 0, code);
    seen.add(text);
  }
  seen.add(pillMessage("asheard", "slow"));
  seen.add(pillMessage("asheard", "unavailable"));
  seen.add(pillMessage("anything", ""));
  assert.equal(seen.size, 10);
  assert.match(pillMessage("elevated", ""), /Ctrl\+V/);
  assert.match(pillMessage("noengine", ""), /^Dictation needs/);

  const evil = "<img src=x onerror=alert(1)>";
  const card = drawPillCard(actions());
  card.show({ state: "message", message: "other", detail: evil });
  assert.equal(caption(card).textContent, `Dictation stopped: ${evil}`);
  assert.equal(card.node.find("img").length, 0);
  card.dispose();
});

test("hidden fades the card out, then empties it, and the node stays", async () => {
  const card = drawPillCard(actions());
  card.show({ state: "locked", ...none });
  card.show({ state: "hidden", ...none });
  assert.ok(!card.node.classList.contains("is-on"));
  assert.equal(card.node.dataset.state, "hidden");
  assert.ok(card.node.children.length > 0, "still there while it fades");
  await delay(FADE_MS + 40);
  assert.equal(card.node.children.length, 0);
  card.dispose();
  leaks.assertNone("hidden");
});

test("a card shown again during the fade is not emptied", async () => {
  const card = drawPillCard(actions());
  card.show({ state: "locked", ...none });
  card.show({ state: "hidden", ...none });
  card.show({ state: "working", ...none });
  await delay(FADE_MS + 40);
  assert.ok(card.node.children.length > 0);
  assert.ok(card.node.classList.contains("is-on"));
  card.dispose();
  leaks.assertNone("shown again");
});

test("with the dog on, he replaces the dot, plays a mood per state, and ducks when hidden", async () => {
  const card = drawPillCard(actions(), { dog: true, reducedMotion: () => true });
  card.show({ state: "listening", ...none });
  const dog = withClass(card.node, "pk-dog");
  assert.equal(dog.length, 1);
  assert.equal(withClass(card.node, "pk-pill-dot").length, 0);
  for (const state of ["working", "cleaning"]) card.show({ state, ...none });
  card.show({ state: "message", message: "empty", detail: "" });
  assert.equal(withClass(card.node, "pk-dog").length, 1);
  card.show({ state: "hidden", ...none });
  await delay(FADE_MS + 40);
  assert.equal(card.node.children.length, 0);
  card.dispose();
  leaks.assertNone("dog");
});

test("the newest level is the middle bar and older ones go outward", () => {
  const card = drawPillCard(actions());
  card.show({ state: "listening", ...none });
  for (const v of [0.2, 0.4, 0.6, 0.8, 1]) card.level(v);
  const heights = bars(card).map(scale);
  const expect = targets([1, 0.8, 0.6, 0.4, 0.2]);
  heights.forEach((h, i) => assert.ok(Math.abs(h - expect[i]) < 1e-9, `bar ${i}`));
  assert.ok(Math.abs(heights[4] - 1) < 1e-9);
  assert.ok(heights[4] > heights[3] && heights[3] > heights[2] && heights[2] > heights[1] && heights[1] > heights[0]);
  assert.equal(heights[3], heights[5]);
  card.dispose();
});

test("a level of 0 is the rest height; values outside 0 to 1 and NaN are clamped", () => {
  const card = drawPillCard(actions());
  card.show({ state: "listening", ...none });
  card.level(0);
  assert.ok(Math.abs(scale(bars(card)[4]) - REST) < 1e-9);
  card.level(7);
  assert.ok(Math.abs(scale(bars(card)[4]) - 1) < 1e-9);
  card.level(-3);
  assert.ok(Math.abs(scale(bars(card)[4]) - REST) < 1e-9);
  card.level(Number.NaN);
  assert.ok(Math.abs(scale(bars(card)[4]) - REST) < 1e-9);
  assert.deepEqual(pushLevel([], 2), [1]);
  assert.deepEqual(pushLevel([0.5], Number.NaN), [0, 0.5]);
  assert.equal(pushLevel([1, 1, 1, 1, 1], 0.5).length, 5);
  card.dispose();
});

test("a level outside the voice states changes nothing", () => {
  const card = drawPillCard(actions());
  card.show({ state: "working", ...none });
  card.level(1);
  leaks.assertNone("no level while working");
  card.dispose();
});

test("after 250 ms of quiet the bars settle, and when at rest no timer is left", async () => {
  const card = drawPillCard(actions());
  card.show({ state: "listening", ...none });
  card.level(1);
  assert.equal(leaks.counts().timers, 1);
  await delay(150);
  assert.ok(Math.abs(scale(bars(card)[4]) - 1) < 1e-9, "still up before 250 ms");
  await delay(200);
  assert.ok(scale(bars(card)[4]) < 1, "falling after 250 ms");
  // The history holds 5 levels: five zeros bring every bar to rest.
  await delay(90 * 6);
  bars(card).forEach((bar) => assert.ok(Math.abs(scale(bar) - REST) < 1e-9));
  assert.equal(leaks.counts().timers, 0);
  assert.equal(leaks.counts().frames, 0);
  card.dispose();
});

test("a new level clears the waiting timer; there is never more than one", () => {
  const card = drawPillCard(actions());
  card.show({ state: "listening", ...none });
  for (let i = 0; i < 20; i++) {
    card.level(Math.random());
    assert.equal(leaks.counts().timers, 1);
    assert.equal(leaks.counts().frames, 0);
  }
  card.show({ state: "message", message: "empty", detail: "" });
  assert.equal(leaks.counts().timers, 0);
  card.dispose();
});

test("Cancel and Paste call their asks, and a press never takes the keyboard", () => {
  const a = actions();
  const card = drawPillCard(a);
  card.show({ state: "locked", ...none });
  const [cancel, paste] = buttons(card);
  assert.equal(cancel.fire("pointerdown").defaultPrevented, true);
  assert.equal(paste.fire("pointerdown").defaultPrevented, true);
  cancel.fire("click");
  paste.fire("click");
  assert.deepEqual(a.calls, ["cancel", "paste"]);
  card.dispose();
});

test("a pill leaves no listener, timer, interval or frame when disposed", () => {
  const card = drawPillCard(actions());
  card.show({ state: "locked", ...none });
  card.level(0.5);
  card.show({ state: "listening", ...none });
  card.show({ state: "locked", ...none });
  card.level(0.9);
  assert.ok(live > 0);
  card.dispose();
  assert.equal(live, 0);
  leaks.assertNone("pill");
});

// ── The capture card ────────────────────────────────────────────────────────

const PNG = "data:image/png;base64,AAAA";
const picture = (extra = {}) => ({ width: 1280, height: 720, thumb: PNG, ...extra });
function captureActions() {
  const calls = [];
  const note = (name) => () => calls.push(name);
  return {
    calls,
    onPaste: note("paste"),
    onCopy: note("copy"),
    onAsk: note("ask"),
    onDraw: note("draw"),
    onClose: note("close"),
  };
}
const clockAt = () => {
  const clock = () => clock.now;
  clock.now = 1000;
  return clock;
};
const sizeLine = (card) => withClass(card.node, "pk-capture-size")[0].textContent;
const names = (card) => card.node.find("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);

test("the capture card shows the size, the four buttons and a close button", () => {
  const card = drawCaptureCard(captureActions(), clockAt());
  assert.equal(card.node.getAttribute("aria-label"), "Screen picture");
  card.show(picture());
  assert.equal(sizeLine(card), "1280 × 720");
  assert.deepEqual(names(card), ["Paste", "Copy", "Ask", "Draw on it", "Close"]);
  assert.ok(card.node.find("button")[0].classList.contains("pk-btn-primary"));
  const img = card.node.find("img")[0];
  assert.equal(img.src, PNG);
  assert.equal(img.alt, "");
  card.dispose();
});

test("clicks within 600 ms call nothing; after it each calls its action once", () => {
  const a = captureActions();
  const clock = clockAt();
  const card = drawCaptureCard(a, clock);
  card.show(picture());
  const click = () => card.node.find("button").forEach((b) => b.fire("click"));
  clock.now += 599;
  click();
  assert.deepEqual(a.calls, []);
  clock.now += 1;
  click();
  assert.deepEqual(a.calls, ["paste", "copy", "ask", "draw", "close"]);
  card.dispose();
});

test("a different picture restarts the guard; the same one does not", () => {
  const a = captureActions();
  const clock = clockAt();
  const card = drawCaptureCard(a, clock);
  card.show(picture());
  clock.now += 700;
  card.show(picture());
  card.node.find("button")[2].fire("click");
  assert.deepEqual(a.calls, ["ask"]);
  card.show(picture({ thumb: "data:image/png;base64,BBBB" }));
  card.node.find("button")[2].fire("click");
  assert.deepEqual(a.calls, ["ask"]);
  clock.now += 600;
  card.node.find("button")[2].fire("click");
  assert.deepEqual(a.calls, ["ask", "ask"]);
  card.dispose();
});

test("Copy calls onCopy, shows Copied for 1500 ms, then the size again", async () => {
  const a = captureActions();
  const clock = clockAt();
  const card = drawCaptureCard(a, clock);
  card.show(picture());
  clock.now += 600;
  card.node.find("button")[1].fire("click");
  assert.deepEqual(a.calls, ["copy"]);
  assert.equal(sizeLine(card), "Copied");
  assert.equal(leaks.counts().timers, 1);
  await delay(1450);
  assert.equal(sizeLine(card), "Copied");
  await delay(120);
  assert.equal(sizeLine(card), "1280 × 720");
  assert.equal(leaks.counts().timers, 0);
  card.dispose();
});

test("a new picture ends Copied at once and leaves no timer", () => {
  const clock = clockAt();
  const card = drawCaptureCard(captureActions(), clock);
  card.show(picture());
  clock.now += 600;
  card.node.find("button")[1].fire("click");
  card.show(picture({ width: 800, height: 600, thumb: "data:image/jpeg;base64,CCCC" }));
  assert.equal(sizeLine(card), "800 × 600");
  assert.equal(leaks.counts().timers, 0);
  card.dispose();
});

test("show(null) empties the card", () => {
  const card = drawCaptureCard(captureActions(), clockAt());
  card.show(picture());
  card.show(null);
  assert.equal(card.node.children.length, 0);
  card.dispose();
  leaks.assertNone("empty");
});

test("a thumb that is not a PNG or JPEG data URL is never set as a source", () => {
  const card = drawCaptureCard(captureActions(), clockAt());
  for (const thumb of ["https://example.com/a.png", "javascript:alert(1)", "data:image/svg+xml;base64,AAAA", "data:text/html;base64,AAAA", ""]) {
    card.show(picture({ thumb }));
    assert.equal(card.node.find("img").length, 0, thumb);
    assert.ok(!sizeLine(card).includes(thumb) || thumb === "");
  }
  card.show(picture({ thumb: "data:image/jpeg;base64,ZZZZ" }));
  assert.equal(card.node.find("img")[0].src, "data:image/jpeg;base64,ZZZZ");
  card.dispose();
});

test("a capture card leaves no listener or timer when disposed", () => {
  const clock = clockAt();
  const card = drawCaptureCard(captureActions(), clock);
  card.show(picture());
  clock.now += 600;
  card.node.find("button")[1].fire("click");
  card.show(picture({ thumb: "data:image/png;base64,DDDD" }));
  card.node.find("button")[1].fire("click");
  assert.ok(live > 0);
  card.dispose();
  assert.equal(live, 0);
  leaks.assertNone("capture card");
});

test("the new text files hold no internal word", () => {
  const dir = fileURLToPath(new URL("../src/shell/", import.meta.url));
  for (const file of ["pill-text.ts", "capture-text.ts"]) {
    const text = readFileSync(join(dir, file), "utf8").toLowerCase();
    for (const word of ["kernel", "shell", "capabilit", "hook", "pipe", "mcp"]) assert.ok(!text.includes(word), `${file}: ${word}`);
  }
});

test("the new files keep to the shell's rules", () => {
  const dir = fileURLToPath(new URL("../src/shell/", import.meta.url));
  for (const file of ["pill-card.ts", "pill-levels.ts", "pill-text.ts", "pill-card.css", "capture-card.ts", "capture-text.ts", "capture-card.css"]) {
    const text = readFileSync(join(dir, file), "utf8");
    assert.ok(!text.includes("innerHTML"), file);
    assert.ok(!text.includes("requestAnimationFrame"), file);
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      assert.ok(m[1].startsWith("./") || m[1] === "../contract/index", `${file} imports ${m[1]}`);
    }
  }
});
