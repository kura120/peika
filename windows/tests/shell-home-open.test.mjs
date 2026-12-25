// Home's cards opened in place (src/shell/home-open*.ts) and the hand button
// (home-hand.ts), on a fake DOM: what opens and goes back, Esc, a press beside,
// that an open card asks nothing by itself, and that the camera runs only from
// a click until Home, or the app, is out of sight.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";
import { motionViolations } from "./motion-css.mjs";

const dom = installFakeDom();
const { mountBar } = await import("../src/shell/bar.ts");
await (await import("../src/shell/words.ts")).loadAllWords();
const { createStandIn } = await import("../src/contract/index.ts");
const leaks = watchLeaks();
const Proto = document.createElement("div").constructor.prototype;
Proto.getBoundingClientRect = function () {
  const [w, h] = this.className.split(" ").includes("pk-bar-theme") ? [1366, 768] : [0, 0];
  return { left: 0, top: 0, width: w, height: h, right: w, bottom: h };
};
// What the open cards and the hand's layer use of the DOM beyond the shared fake: class selectors, a copy, a canvas.
Proto.matches = function (selector) {
  return selector.split(",").some((one) => one.trim().split(".").filter(Boolean).every((c) => this.classList.contains(c)));
};
Proto.closest = function (selector) {
  if (/[^\w.-]/.test(selector)) return null;
  for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node;
  return null;
};
Proto.cloneNode = function () {
  return document.createElement(this.tagName);
};
Proto.getContext = () => null;
globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
afterEach(() => {
  leaks.clear();
  document.activeElement = null;
  document.listeners.clear();
});

const byClass = (node, name) => [...node.walk()].filter((e) => e.classList.contains(name));
const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));
/** Waits until `ready` says so, 2 s at most; the test's next line says what was wrong. */
async function until(ready) {
  for (const end = Date.now() + 2000; !ready() && Date.now() < end; ) await wait(10);
}

/** The bar with Home open. */
function home(options = {}) {
  const standIn = createStandIn({ now: () => Date.now() });
  const calls = [];
  const host = {
    version: standIn.version,
    snapshot: () => standIn.snapshot(),
    subscribe: (listener) => standIn.subscribe(listener),
    ask: (request) => (calls.push(request), standIn.ask(request)),
    find: (query) => standIn.find(query),
    streams: standIn.streams,
  };
  const root = dom.root();
  const bar = mountBar(root, host, { locale: "en", ...options });
  const theme = root.children[0];
  const key = (init) => document.fire("keydown", { target: theme, ...init });
  key({ key: "K", ctrlKey: true, shiftKey: true });
  return { bar, calls, theme, key, stage: byClass(theme, "pk-home-stage")[0], lift: () => byClass(theme, "pk-ho-lift")[0] };
}
const asked = (s) => s.calls.filter((c) => !["set-press-areas", "set-dot-places"].includes(c.type)).map((c) => c.type);

test("a double click opens a card in place, Esc puts it back and only then closes Home", async () => {
  const s = home();
  const card = byClass(s.stage, "pk-hc-timers")[0];
  s.stage.fire("dblclick", { target: card });
  await until(s.lift);
  assert.ok(s.lift(), "it is open");
  assert.equal(s.stage.dataset.open, "true");
  assert.deepEqual(asked(s), [], "opening asks nothing");
  s.key({ key: "Escape" });
  await until(() => !s.lift());
  assert.equal(s.lift(), undefined, "back in its place");
  assert.equal(s.theme.dataset.size, "home", "Home stays");
  s.key({ key: "Escape" });
  assert.equal(s.theme.dataset.size, "rest");
  s.bar.dispose();
});

test("every card opens on what Koro knows, and a press beside it puts it back", async () => {
  const s = home();
  for (const name of ["running", "questions", "plan", "shelf", "talk", "caps", "conversations", "happened", "today", "timers", "music"]) {
    const card = byClass(s.stage, `pk-hc-${name}`).find((e) => e.classList.contains("pk-hc"));
    s.stage.fire("dblclick", { target: card });
    await until(s.lift);
    assert.ok(s.lift(), name);
    assert.ok(s.lift().textContent.length > 8, `${name} says something`);
    s.stage.fire("pointerdown", { target: s.stage });
    await until(() => !s.lift());
    assert.equal(s.lift(), undefined, `${name} is back`);
  }
  assert.deepEqual(asked(s), []);
  s.bar.dispose();
});

test("the camera: no button without one, off until its button is pressed, off again with Home and while Koro is hidden", async () => {
  const none = home();
  assert.equal(none.stage.textContent.includes("camera"), false);
  assert.equal(byClass(none.stage, "pk-hand-layer").length, 0);
  none.bar.dispose();

  const log = [];
  let running = false;
  const camera = (deps) => ({
    start() {
      running = true;
      log.push("start");
    },
    stop(why = "off") {
      if (!running) return;
      running = false;
      log.push("stop");
      deps.ended(why);
    },
  });
  const s = home({ camera });
  const button = [...s.stage.walk()].find((e) => e.tagName === "BUTTON" && /your hand/i.test(e.getAttribute("aria-label") ?? ""));
  assert.ok(button);
  assert.deepEqual(log, [], "opening Home does not start it");
  button.fire("click");
  assert.deepEqual(log, ["start"]);
  assert.match(button.getAttribute("aria-label"), /off/i, "the button says how to turn it off");
  s.bar.setAway(true);
  assert.deepEqual(log, ["start", "stop"]);
  s.bar.setAway(false);
  button.fire("click");
  s.key({ key: "Escape" });
  await until(() => log.length > 3);
  assert.deepEqual(log, ["start", "stop", "start", "stop"], "Home closed");
  s.bar.dispose();
});

test("the open cards' CSS keeps the theme's motion rules", () => {
  const css = readFileSync(new URL("../src/shell/home-open.css", import.meta.url), "utf8");
  assert.deepEqual(motionViolations(css), []);
});
