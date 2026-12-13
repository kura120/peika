// The request window's page (src/request/): what it draws of a string that came
// from an agent, what counts as a click, and that it asks for what it draws and
// draws nothing else. On a fake DOM and a clock of the test's own.

import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";
import { calls, emit, internals } from "./tauri.mjs";

installFakeDom();

const { visible, spoken, fill, lengthOf, fitHeight } = await import("../src/request/text.ts");
const { Guard, SETTLE_MS } = await import("../src/request/guard.ts");
const { mountRequest, PULL_EVERY_MS } = await import("../src/request/view.ts");
const { api: realApi } = await import("../src/request/api.ts");

// ── The fake DOM, with events and focus ───────────────────────────────────────

/** Counts with the real ones, so that watchLeaks sees a fake node's listeners. */
const companions = new WeakMap();
const companion = (node) => {
  if (!companions.has(node)) companions.set(node, new EventTarget());
  return companions.get(node);
};
const proto = Object.getPrototypeOf(document.createElement("div"));
proto.addEventListener = function (type, fn, options) {
  this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  companion(this).addEventListener(type, fn, options);
};
proto.removeEventListener = function (type, fn, options) {
  this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
  companion(this).removeEventListener(type, fn, options);
};
proto.focus = function () {
  document.activeElement = this;
};

/** An event on `node`, which goes up to the page. */
function fire(env, node, type, props = {}) {
  const event = {
    type, target: node, isTrusted: true, isPrimary: true, button: 0, repeat: false, key: "",
    ctrlKey: false, altKey: false, metaKey: false, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() {},
    ...props,
  };
  for (let at = node; at; at = at.parentNode) for (const fn of at.listeners.get(type) ?? []) fn(event);
  if (node !== env.page && node !== env.window) for (const fn of env.page.listeners.get(type) ?? []) fn(event);
  return event;
}

function press(env, node, props) {
  fire(env, node, "pointerdown", props);
  fire(env, node, "pointerup", props);
}
function click(env, node, props) {
  press(env, node, props);
  fire(env, node, "click", props);
}
const key = (env, node, name, props) => fire(env, node, "keydown", { key: name, ...props });

/** A clock that only goes on when told. */
function makeClock() {
  let now = 1000;
  let timers = [];
  return {
    now: () => now,
    after(ms, run) {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => (timers = timers.filter((t) => t !== timer));
    },
    pending: () => timers.length,
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((t) => t !== next);
        now = Math.max(now, next.at);
        next.run();
      }
      now = end;
    },
  };
}

const WORDS = {
  allow: "Allow", deny: "Deny", always: "Always", alwaysAllow: "Always allow {rule}", position: "{n} of {total}",
  cut: "Only the first {n} characters are shown", hidden: "HIDDEN", more: "MORE", announce: "A request is waiting: {summary}",
  send: "Send", chooseOne: "Choose one", chooseMany: "Choose all that apply",
};
const HEAD = {
  id: "r-1", kind: "permission", title: "Claude Code wants to run a command", folder: "app", path: "/work/app", tool: "Bash",
  what: { text: "npm test", cut: false }, changes: null, always: null, questions: [],
};
const ask = (text, multi, ...labels) => ({ text, multi, options: labels.map((label) => ({ label, description: "" })) });
const QUESTION = { ...HEAD, kind: "question", tool: "AskUserQuestion", what: { text: "", cut: false }, questions: [ask("Which?", false, "A", "B")] };
const pullOf = (head, more = {}) => ({
  version: 1, revision: 1, placement: 1, language: "en", dir: "ltr", words: WORDS, total: head ? 1 : 0, head, ...more,
});

const turn = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

/** A page on a fake api, whose pull gives `env.pull`. */
function mount(first) {
  const env = {
    root: document.createElement("div"), page: document.createElement("page"), window: document.createElement("window"),
    clock: makeClock(), pull: first, sent: [], asked: [], backs: 0, refuse: false, fail: false,
  };
  const api = {
    ready: async () => void env.asked.push("ready"),
    pull: async () => {
      env.asked.push("pull");
      if (env.fail) throw new Error("no");
      return structuredClone(env.pull);
    },
    fit: async (height) => void env.asked.push(`fit ${height}`),
    answer: async (id, answer) => {
      env.asked.push("answer");
      env.sent.push([id, answer]);
      if (env.refuse) throw new Error("not offered");
    },
    giveBack: async () => {
      env.asked.push("giveBack");
      env.backs += 1;
    },
    onNudge: async () => void env.asked.push("listen"),
  };
  document.activeElement = null;
  env.view = mountRequest(env.root, api, { clock: env.clock, page: env.page, window: env.window });
  env.show = async (next) => {
    env.pull = next;
    await env.view.refresh();
    await turn();
  };
  env.pulls = () => env.asked.filter((name) => name === "pull").length;
  env.all = (cls) => env.root.find(`.${cls}`);
  env.one = (cls) => env.all(cls)[0];
  env.buttons = () => env.root.find("button");
  env.named = (text) => env.buttons().find((b) => b.textContent === text);
  env.on = (text) => env.named(text).getAttribute("aria-disabled") !== "true";
  return env;
}

async function shown(head, more) {
  const env = mount(pullOf(head, more));
  await env.view.refresh();
  return env;
}
/** The same, with its buttons settled. */
async function settled(head, more) {
  const env = await shown(head, more);
  env.clock.advance(SETTLE_MS);
  return env;
}

// ── Text ──────────────────────────────────────────────────────────────────────

test("plain text is left as it is, with its line feeds and tabs", () => {
  for (const text of ["npm run build", "a\n\tb c", "é 語 🦊 مرحبا", "<b>&amp;</b>", "emoji ❤️"]) {
    assert.deepEqual(visible(text), [{ text }]);
  }
  assert.deepEqual(visible(""), []);
});

test("what cannot be seen is shown as its code", () => {
  for (const [char, mark] of [
    ["\r", "U+000D"], ["\u001B", "U+001B"], ["\0", "U+0000"], ["\u007F", "U+007F"], ["\u0085", "U+0085"],
    ["‮", "U+202E"], ["‪", "U+202A"], ["⁦", "U+2066"], ["⁩", "U+2069"], ["؜", "U+061C"], ["‎", "U+200E"],
    ["​", "U+200B"], ["﻿", "U+FEFF"], ["­", "U+00AD"], [" ", "U+2028"], [" ", "U+2029"],
    [" ", "U+00A0"], ["　", "U+3000"], ["\u{E0041}", "U+E0041"], ["\u{E0100}", "U+E0100"], ["\u{E01EF}", "U+E01EF"],
    ["\uD83E", "U+D83E"], ["\uDD8A", "U+DD8A"],
  ]) {
    assert.deepEqual(visible(`a${char}b`), [{ text: "a" }, { mark, char }, { text: "b" }], mark);
    assert.equal(spoken(`a${char}b`), `a${mark}b`);
  }
  const family = "\u{1F469}‍\u{1F467}";
  assert.deepEqual(visible(family), [{ text: "\u{1F469}" }, { mark: "U+200D", char: "‍" }, { text: "\u{1F467}" }]);
});

test("nothing is lost: the marks put back give the text", () => {
  let all = "";
  for (let cp = 0; cp < 0x3100; cp++) all += String.fromCodePoint(cp);
  for (const text of [all, "x‮y​\r\n\uD83Ez", "\u{E0041}\u{E0100}"]) {
    const back = visible(text).map((piece) => ("mark" in piece ? piece.char : piece.text)).join("");
    assert.equal(back, text);
  }
});

test("a template's places are filled, and those that are not known stay", () => {
  assert.equal(fill("{n} of {total}", { n: 1, total: 3 }), "1 of 3");
  assert.equal(fill("{n} of {total}", { n: 1 }), "1 of {total}");
  assert.equal(fill("{a}", { a: "{b}", b: "no" }), "{b}");
  assert.equal(fill("{toString}", {}), "{toString}");
  assert.equal(lengthOf("🦊é"), 2);
  assert.deepEqual([NaN, Infinity, 0, -1, 10, 200.2, 9999].map(fitHeight), [null, null, null, null, 96, 201, 560]);
});

// ── The guard alone ───────────────────────────────────────────────────────────

test("the guard takes a whole press of one button, once it is settled", () => {
  let now = 0;
  const guard = new Guard(() => now);
  const [deny, allow] = [{}, {}];
  const whole = (button) => {
    guard.down(button, "r-1", 1);
    guard.up(button);
    guard.up(null);
    return guard.take(button, "r-1", 1);
  };
  guard.settle();
  now = SETTLE_MS - 1;
  assert.equal(whole(allow), false);
  now = SETTLE_MS;
  assert.equal(whole(allow), true);
  // A press is good for one click.
  assert.equal(guard.take(allow, "r-1", 1), false);

  const ends = (between, button = allow, id = "r-1", draw = 1) => {
    guard.down(deny, "r-1", 1);
    between();
    return guard.take(button, id, draw);
  };
  assert.equal(ends(() => guard.up(allow)), false, "released on another");
  assert.equal(ends(() => guard.up(null), deny), false, "released elsewhere");
  assert.equal(ends(() => { guard.leave(deny); guard.up(deny); }, deny), false, "dragged out");
  assert.equal(ends(() => { guard.clear(); guard.up(deny); }, deny), false, "cancelled");
  assert.equal(ends(() => guard.up(deny), deny, "r-2"), false, "another request");
  assert.equal(ends(() => guard.up(deny), deny, "r-1", 2), false, "drawn again");
  assert.equal(ends(() => { guard.up(deny); guard.leave(deny); }, deny), true, "a finger leaves once it is up");
  // Pressed while it settles, and released after.
  guard.settle();
  guard.down(allow, "r-1", 1);
  now += SETTLE_MS;
  guard.up(allow);
  assert.equal(guard.take(allow, "r-1", 1), false);
});

// ── Drawing ───────────────────────────────────────────────────────────────────

test("a permission has its buttons in one order, and none has the focus", async () => {
  const env = await shown({ ...HEAD, always: "Bash(npm test:*)" });
  assert.deepEqual(env.buttons().map((b) => b.textContent), ["Deny", "Always", "Allow"]);
  const without = await shown(HEAD);
  assert.deepEqual(without.buttons().map((b) => b.textContent), ["Deny", "Allow"]);
  assert.equal(document.activeElement, null);
  for (const node of [...env.root.walk(), ...without.root.walk()]) {
    assert.equal(node.getAttribute("autofocus"), null);
    assert.ok(Number(node.getAttribute("tabindex") ?? 0) <= 0);
  }
  const rule = env.one("rule");
  assert.equal(rule.textContent, "Always allow Bash(npm test:*)");
  assert.equal(env.named("Always").getAttribute("aria-describedby"), rule.getAttribute("id"));
  assert.equal(env.one("what").getAttribute("tabindex"), "0");
});

test("the card says what it is, and its names resolve", async () => {
  for (const head of [HEAD, QUESTION]) {
    const env = await shown(head);
    const card = env.one("card");
    assert.equal(card.getAttribute("role"), "alertdialog");
    assert.equal(card.getAttribute("aria-modal"), null);
    const ids = [...env.root.walk()].map((node) => node.getAttribute("id")).filter(Boolean);
    for (const name of ["aria-labelledby", "aria-describedby"]) assert.ok(ids.includes(card.getAttribute(name)), name);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(env.one("live").getAttribute("aria-live"), "assertive");
    assert.equal(env.one("live").textContent, `A request is waiting: ${head.title}`);
  }
});

test("a string of a request is never markup", async () => {
  const bad = "<img src=x onerror=alert(1)>";
  const permission = await shown({ ...HEAD, title: bad, folder: bad, path: bad, tool: bad, always: bad, what: { text: bad, cut: false } });
  const plain = await shown({ ...HEAD, title: "t", folder: "f", path: "p", tool: "o", always: "a", what: { text: "w", cut: false } });
  const tags = (env) => [...env.root.walk()].map((node) => node.tagName).sort();
  assert.deepEqual(tags(permission), tags(plain));
  assert.equal(permission.one("what").textContent, bad);

  const asked = { ...QUESTION, questions: [{ text: bad, multi: false, options: [{ label: bad, description: bad }] }] };
  const env = await shown(asked);
  const known = new Set(["DIV", "HEADER", "SPAN", "H1", "BDI", "P", "BUTTON"]);
  for (const tag of [...tags(env), ...tags(permission)]) assert.ok(known.has(tag), tag);
  assert.equal(env.one("question").textContent, bad);
  assert.equal(env.one("label").textContent, bad);
  assert.equal(env.one("description").textContent, bad);
});

test("what cannot be seen is marked wherever it is drawn, and said once", async () => {
  const odd = "a‮b";
  const changes = { path: `${odd}x`, added: 1, removed: 0, isNew: false, cut: false, lines: [{ kind: "added", text: odd }] };
  const env = await shown({ ...HEAD, title: odd, folder: odd, path: odd, tool: odd, always: odd, what: { text: odd, cut: false }, changes });
  const marks = env.all("mark");
  assert.equal(marks.length, 8);
  for (const mark of marks) {
    assert.equal(mark.textContent, "U+202E");
    assert.deepEqual(mark.parentNode.childNodes.map((n) => n.nodeType), [3, 1, 3]);
    assert.equal(mark.parentNode.childNodes[0].textContent, "a");
  }
  assert.equal(env.all("marks").length, 1);
  assert.equal(env.one("marks").textContent, "HIDDEN");
  assert.equal(env.one("marks").hidden, false);
  assert.ok(!env.root.textContent.includes("‮"));

  const option = await shown({ ...QUESTION, questions: [{ text: odd, multi: false, options: [{ label: odd, description: odd }] }] });
  assert.equal(option.all("mark").length, 3);
  const plain = await shown(HEAD);
  assert.equal(plain.one("marks").hidden, true);
  assert.equal(plain.all("mark").length, 0);
});

test("the notes: cut, how many wait, and that it scrolls", async () => {
  const env = await shown({ ...HEAD, what: { text: "🦊".repeat(2000), cut: true } }, { total: 3 });
  assert.equal(env.one("cut").textContent, "Only the first 2000 characters are shown");
  assert.equal(env.one("position").textContent, "1 of 3");
  assert.equal(env.one("more").hidden, true);
  const box = env.one("what");
  box.scrollHeight = 500;
  box.clientHeight = 184;
  await env.show({ ...env.pull });
  assert.equal(env.one("what"), box, "the same request is not drawn again");
  assert.equal(env.one("more").hidden, false);
  assert.equal(env.one("more").textContent, "MORE");

  const one = await shown(HEAD);
  assert.equal(one.all("cut").length, 0);
  assert.equal(one.one("position").textContent, "");
  assert.equal(one.one("position").hidden, true);
  // Another comes to wait: the card stays, the count does not.
  const what = one.one("what");
  await one.show(pullOf(HEAD, { total: 2 }));
  assert.equal(one.one("position").textContent, "1 of 2");
  assert.equal(one.one("what"), what);
});

test("an edit shows its lines, old before new", async () => {
  const changes = {
    path: "a.ts", added: 3, removed: 1, isNew: false, cut: true,
    lines: [{ kind: "removed", text: "old" }, { kind: "added", text: "new" }],
  };
  const env = await shown({ ...HEAD, tool: "Edit", what: { text: "a.ts", cut: false }, changes });
  assert.equal(env.one("counts").textContent, "+3 −1");
  assert.deepEqual(env.all("row").map((row) => row.textContent), ["−old", "+new", "⋯ 2"]);
});

test("the language and the direction are the pull's, and so is every word", async () => {
  const words = Object.fromEntries(Object.entries(WORDS).map(([name, text]) => [name, `«${text}»`]));
  const env = await shown({ ...HEAD, always: "R" }, { language: "ar", dir: "rtl", words, total: 2 });
  assert.equal(env.root.getAttribute("lang"), "ar");
  assert.equal(env.root.getAttribute("dir"), "rtl");
  assert.deepEqual(env.buttons().map((b) => b.textContent), ["«Deny»", "«Always»", "«Allow»"]);
  assert.equal(env.one("position").textContent, "«1 of 2»");
  // It changes while the request waits.
  await env.show(pullOf({ ...HEAD, always: "R" }));
  assert.equal(env.root.getAttribute("dir"), "ltr");
  assert.deepEqual(env.buttons().map((b) => b.textContent), ["Deny", "Always", "Allow"]);
});

test("the window is fitted to the card, and only when that changes", async () => {
  const env = mount(pullOf(HEAD));
  env.root.getBoundingClientRect = () => ({ height: 201.4 });
  await env.view.refresh();
  await env.show({ ...env.pull, revision: 2 });
  assert.deepEqual(env.asked.filter((name) => name.startsWith("fit")), ["fit 202"]);
});

// ── A click ───────────────────────────────────────────────────────────────────

test("a click counts from the 600th millisecond", async () => {
  const env = await shown(HEAD);
  assert.equal(env.on("Allow"), false);
  env.clock.advance(SETTLE_MS - 1);
  click(env, env.named("Allow"));
  assert.deepEqual(env.sent, []);
  env.clock.advance(1);
  assert.equal(env.on("Allow"), true);
  click(env, env.named("Allow"));
  assert.deepEqual(env.sent, [["r-1", { kind: "allow" }]]);
});

test("each button answers as it is named", async () => {
  for (const [name, kind] of [["Deny", "deny"], ["Always", "always"], ["Allow", "allow"]]) {
    const env = await settled({ ...HEAD, always: "R" });
    click(env, env.named(name));
    assert.deepEqual(env.sent, [["r-1", { kind }]]);
    assert.equal(env.backs, 0, "a click did not take the keyboard");
  }
});

test("the buttons settle again when the request, the place or the window's showing changes", async () => {
  const env = await settled(HEAD);
  await env.show(pullOf({ ...HEAD, id: "r-2" }));
  assert.equal(env.on("Allow"), false);
  click(env, env.named("Allow"));
  env.clock.advance(SETTLE_MS);
  assert.equal(env.on("Allow"), true);

  // Moved, or shown again after it was parked: both are another placement.
  await env.show(pullOf({ ...HEAD, id: "r-2" }, { placement: 2 }));
  assert.equal(env.on("Allow"), false);
  click(env, env.named("Allow"));
  env.clock.advance(SETTLE_MS);

  // Parked, then shown with the same request.
  await env.show(pullOf(null, { placement: 2 }));
  await env.show(pullOf({ ...HEAD, id: "r-2" }, { placement: 3 }));
  assert.equal(env.on("Allow"), false);
  click(env, env.named("Allow"));
  assert.deepEqual(env.sent, []);

  // Nothing of it changed: they stay on.
  env.clock.advance(SETTLE_MS);
  await env.show(pullOf({ ...HEAD, id: "r-2" }, { placement: 3, revision: 9, total: 4 }));
  assert.equal(env.on("Allow"), true);
});

test("a click is pressed and released on one button of one request", async () => {
  const env = await settled(HEAD);
  const [deny, allow] = [env.named("Deny"), env.named("Allow")];
  // Pressed on Deny, released on Allow. (A browser then clicks neither; it must not matter.)
  fire(env, deny, "pointerdown");
  fire(env, allow, "pointerup");
  fire(env, allow, "click");
  fire(env, deny, "click");
  // Released on nothing, cancelled, dragged out.
  fire(env, allow, "pointerdown");
  fire(env, env.page, "pointerup");
  fire(env, allow, "click");
  fire(env, allow, "pointerdown");
  fire(env, env.page, "pointercancel");
  fire(env, allow, "pointerup");
  fire(env, allow, "click");
  fire(env, allow, "pointerdown");
  fire(env, allow, "pointerleave");
  fire(env, allow, "pointerup");
  fire(env, allow, "click");
  // With no press at all, or not the first button.
  fire(env, allow, "click");
  press(env, allow, { button: 2 });
  fire(env, allow, "click");
  assert.deepEqual(env.sent, []);

  // Pressed on Allow, and another request is drawn before it is released.
  fire(env, allow, "pointerdown");
  await env.show(pullOf({ ...HEAD, id: "r-2" }));
  env.clock.advance(SETTLE_MS);
  for (const node of [allow, env.named("Allow")]) {
    fire(env, node, "pointerup");
    fire(env, node, "click");
  }
  assert.deepEqual(env.sent, []);
  click(env, env.named("Allow"));
  assert.deepEqual(env.sent, [["r-2", { kind: "allow" }]]);
});

test("only what the user did counts", async () => {
  const env = await settled(HEAD);
  click(env, env.named("Allow"), { isTrusted: false });
  press(env, env.named("Allow"));
  fire(env, env.named("Allow"), "click", { isTrusted: false });
  key(env, env.named("Allow"), "Enter", { isTrusted: false });
  assert.deepEqual(env.sent, []);
});

test("two quick clicks are one answer, and the buttons rest until another's turn", async () => {
  const env = await settled(HEAD);
  click(env, env.named("Allow"));
  click(env, env.named("Allow"));
  click(env, env.named("Deny"));
  assert.equal(env.sent.length, 1);
  assert.equal(env.on("Deny"), false);
  // The same one still there.
  await env.show(pullOf(HEAD, { revision: 2 }));
  env.clock.advance(SETTLE_MS);
  click(env, env.named("Allow"));
  assert.equal(env.sent.length, 1);
  await env.show(pullOf({ ...HEAD, id: "r-2" }));
  env.clock.advance(SETTLE_MS);
  click(env, env.named("Deny"));
  assert.deepEqual(env.sent[1], ["r-2", { kind: "deny" }]);
});

test("an answer that is not taken asks again, and can be given again", async () => {
  const env = await settled(HEAD);
  env.refuse = true;
  click(env, env.named("Allow"));
  assert.equal(env.pulls(), 1);
  await turn();
  env.clock.advance(PULL_EVERY_MS);
  await turn();
  assert.equal(env.pulls(), 2);
  assert.equal(env.on("Allow"), false, "they settle first");
  env.refuse = false;
  env.clock.advance(SETTLE_MS);
  click(env, env.named("Allow"));
  assert.equal(env.sent.length, 2);
});

// ── The keyboard ──────────────────────────────────────────────────────────────

test("a key presses the button that has the focus, and only that one", async () => {
  for (const name of ["Enter", " "]) {
    const env = await shown(HEAD);
    key(env, env.named("Deny"), name);
    assert.deepEqual(env.sent, [], "it settles first");
    env.clock.advance(SETTLE_MS);
    key(env, env.named("Deny"), name, { repeat: true });
    assert.deepEqual(env.sent, []);
    const event = key(env, env.named("Deny"), name);
    assert.ok(event.defaultPrevented, "the browser's own click does not follow");
    assert.deepEqual(env.sent, [["r-1", { kind: "deny" }]]);
    assert.equal(env.backs, 1, "the keyboard goes back");
  }
});

test("no other key answers", async () => {
  const env = await settled({ ...HEAD, always: "R" });
  for (const name of ["Enter", " ", "y", "n", "Y", "N", "a", "d", "Tab", "F5"]) {
    for (const node of [env.one("title"), env.one("what"), env.one("card"), env.page]) {
      key(env, node, name);
      key(env, node, name, { shiftKey: true });
    }
  }
  for (const name of ["y", "a", "Tab"]) key(env, env.named("Allow"), name);
  key(env, env.named("Allow"), "Enter", { ctrlKey: true });
  assert.deepEqual(env.sent, []);
  assert.equal(env.backs, 0);
  key(env, env.one("title"), "Escape");
  assert.deepEqual([env.sent, env.backs], [[], 1]);
});

test("the keyboard starts at the heading, and goes back when the window loses it", async () => {
  const env = await settled(HEAD);
  fire(env, env.window, "focus");
  assert.equal(document.activeElement, env.one("title"));
  fire(env, env.window, "blur");
  assert.equal(env.backs, 1);
  fire(env, env.window, "blur");
  assert.equal(env.backs, 1);
});

test("the browser's keys, a drop and a right click do nothing", async () => {
  const env = await settled(HEAD);
  for (const name of ["F5", "F12"]) assert.ok(key(env, env.page, name).defaultPrevented, name);
  for (const name of ["r", "R", "p", "s", "f"]) assert.ok(key(env, env.page, name, { ctrlKey: true }).defaultPrevented, name);
  for (const type of ["dragover", "drop", "contextmenu"]) assert.ok(fire(env, env.page, type).defaultPrevented, type);
  assert.ok(fire(env, env.page, "wheel", { ctrlKey: true }).defaultPrevented);
  assert.ok(!fire(env, env.page, "wheel").defaultPrevented);
});

// ── A question ────────────────────────────────────────────────────────────────

test("a question is answered by one of its options", async () => {
  const env = await settled({ ...QUESTION, questions: [{ text: "Which?", multi: false, options: [{ label: "A", description: "the first" }, { label: "B", description: "" }] }] });
  assert.deepEqual(env.buttons().map((b) => b.textContent), ["Athe first", "B"]);
  assert.equal(env.one("hint").textContent, "Choose one");
  click(env, env.named("B"));
  assert.deepEqual(env.sent, [["r-1", { kind: "answers", answers: [{ question: "Which?", picked: ["B"] }] }]]);
});

test("a pick-several question has checkboxes, and Send waits for one", async () => {
  const env = await settled({ ...QUESTION, questions: [ask("Which ones?", true, "A", "B", "C")] });
  const boxes = env.buttons().filter((b) => b.getAttribute("role") === "checkbox");
  assert.deepEqual(boxes.map((b) => [b.textContent, b.getAttribute("aria-checked")]), [["A", "false"], ["B", "false"], ["C", "false"]]);
  assert.equal(env.on("Send"), false);
  click(env, env.named("Send"));
  click(env, env.named("C"));
  click(env, env.named("A"));
  click(env, env.named("B"));
  click(env, env.named("B"));
  assert.deepEqual(boxes.map((b) => b.getAttribute("aria-checked")), ["true", "false", "true"]);
  assert.equal(env.on("Send"), true);
  assert.deepEqual(env.sent, []);
  click(env, env.named("Send"));
  assert.deepEqual(env.sent, [["r-1", { kind: "answers", answers: [{ question: "Which ones?", picked: ["A", "C"] }] }]]);
});

test("the questions come one by one, and their answers go together", async () => {
  const env = await settled({ ...QUESTION, questions: [ask("One?", false, "A", "B"), ask("Several?", true, "A", "B")] });
  assert.equal(env.one("hint").textContent, "Choose one · 1 of 2");
  click(env, env.named("A"));
  assert.deepEqual(env.sent, []);
  assert.equal(env.one("question").textContent, "Several?");
  assert.equal(env.one("hint").textContent, "Choose all that apply · 2 of 2");
  // It settles: the same click twice does not answer the next one.
  click(env, env.named("A"));
  assert.equal(env.on("Send"), false);
  env.clock.advance(SETTLE_MS);
  // A pull of the same request keeps one's place.
  await env.show(pullOf(env.pull.head, { revision: 5 }));
  click(env, env.named("A"));
  click(env, env.named("Send"));
  assert.deepEqual(env.sent, [["r-1", { kind: "answers", answers: [{ question: "One?", picked: ["A"] }, { question: "Several?", picked: ["A"] }] }]]);
});

// ── Asking ────────────────────────────────────────────────────────────────────

test("however many nudges, few pulls, and what is drawn comes from them alone", async () => {
  const env = await shown(HEAD);
  env.clock.advance(1000);
  const before = env.pulls();
  for (let i = 0; i < 50; i++) env.view.nudge(i === 20 ? { head: { ...HEAD, id: "r-9", title: "FORGED" } } : i);
  await turn();
  assert.equal(env.pulls(), before + 1);
  env.clock.advance(PULL_EVERY_MS - 1);
  await turn();
  assert.equal(env.pulls(), before + 1);
  env.clock.advance(1);
  await turn();
  env.clock.advance(5000);
  await turn();
  assert.equal(env.pulls(), before + 2);
  assert.ok(!env.root.textContent.includes("FORGED"));
});

test("a pull that fails keeps what is drawn, until the next nudge", async () => {
  const env = await settled(HEAD);
  env.fail = true;
  env.view.nudge();
  await turn();
  assert.equal(env.one("what").textContent, "npm test");
  env.clock.advance(5000);
  await turn();
  assert.equal(env.pulls(), 2, "it does not ask again by itself");
  env.fail = false;
  env.pull = pullOf({ ...HEAD, id: "r-2", what: { text: "ls", cut: false } });
  env.view.nudge();
  await turn();
  assert.equal(env.one("what").textContent, "ls");
});

test("a request is announced once", async () => {
  const env = await shown(HEAD);
  env.one("live").textContent = "";
  await env.show(pullOf(HEAD, { revision: 2, placement: 2, total: 2 }));
  assert.equal(env.one("live").textContent, "");
  await env.show(pullOf({ ...HEAD, id: "r-2", title: "b‮" }));
  assert.equal(env.one("live").textContent, "A request is waiting: bU+202E");
});

test("nothing is left once nothing waits", async () => {
  const leaks = watchLeaks();
  try {
    const env = mount(pullOf(null));
    await env.view.refresh();
    assert.deepEqual(env.root.childNodes, []);
    leaks.assertNone("at rest");
    await env.show(pullOf({ ...HEAD, always: "R" }));
    assert.ok(leaks.counts().listeners > 0 && env.clock.pending() > 0);
    await env.show(pullOf(QUESTION));
    env.clock.advance(SETTLE_MS);
    await env.show(pullOf(HEAD));
    await env.show(pullOf(null));
    assert.deepEqual(env.root.childNodes, []);
    assert.equal(env.clock.pending(), 0);
    leaks.assertNone("after a request");
  } finally {
    leaks.restore();
  }
});

// ── Its way to Rust ───────────────────────────────────────────────────────────

test("the page calls its five commands and listens to one event", async () => {
  const listened = [];
  const invoke = internals.invoke;
  internals.invoke = async (cmd, args) => {
    if (cmd.startsWith("plugin:")) listened.push([cmd, args.event, args.target]);
    return invoke(cmd, args);
  };
  try {
    let nudged = [];
    calls.length = 0;
    await realApi.onNudge((...args) => nudged.push(args));
    emit("request-window-nudge", { head: HEAD });
    assert.deepEqual(nudged, [[]], "what the event carries goes no further");
    await realApi.ready();
    await realApi.pull();
    await realApi.fit(120);
    await realApi.answer("r-1", { kind: "deny" });
    await realApi.giveBack();
    assert.deepEqual(calls, [
      ["request_window_ready", {}],
      ["request_window_pull", {}],
      ["request_window_fit", { height: 120 }],
      ["request_window_answer", { id: "r-1", answer: { kind: "deny" } }],
      ["request_window_give_back", {}],
    ]);
    assert.deepEqual(listened, [["plugin:event|listen", "request-window-nudge", { kind: "AnyLabel", label: "request" }]]);
  } finally {
    internals.invoke = invoke;
  }
});

test("a whole visit calls nothing but the api's own", async () => {
  const env = await settled({ ...HEAD, always: "R" });
  click(env, env.named("Allow"));
  key(env, env.page, "Escape");
  await env.show(pullOf(null));
  assert.deepEqual([...new Set(env.asked)].sort(), ["answer", "giveBack", "pull"]);
});

// ── What a request may carry beyond today's (risk, scope, a note) ─────────────

const RISK_WORDS = Object.fromEntries(["read", "edit", "run", "net", "ask"].map((name) => [name, { label: `risk ${name}`, tip: `tip ${name}` }]));
const GLASS = { ...WORDS, risk: RISK_WORDS, scope: "Always covers {scope}", note: { open: "Deny with a note", close: "Deny without a note", label: "A note to the agent", placeholder: "For example", send: "Deny and send" } };

test("the risk chip is drawn for each risk the request carries, with its words, and never without both", async () => {
  for (const risk of ["read", "edit", "run", "net", "ask"]) {
    const env = await shown({ ...HEAD, risk }, { words: GLASS });
    const chip = env.one("risk");
    assert.equal(chip.textContent, `risk ${risk}`);
    assert.equal(chip.getAttribute("title"), `tip ${risk}`);
    assert.ok(chip.classList.contains(`r-${risk}`));
  }
  assert.equal((await shown(HEAD, { words: GLASS })).all("risk").length, 0, "the request says nothing of risk");
  assert.equal((await shown({ ...HEAD, risk: "run" }, { words: WORDS })).all("risk").length, 0, "the words are not there");
  assert.equal((await shown({ ...HEAD, risk: "other" }, { words: GLASS })).all("risk").length, 0, "a level it does not know");
});

test("the scope line is drawn only with a scope, a rule it belongs to, and its words", async () => {
  const env = await shown({ ...HEAD, always: "Bash(npm test:*)", scope: "npm test in app" }, { words: GLASS });
  assert.equal(env.one("scope").textContent, "Always covers npm test in app");
  assert.equal((await shown({ ...HEAD, always: "Bash(npm test:*)" }, { words: GLASS })).all("scope").length, 0);
  assert.equal((await shown({ ...HEAD, always: "Bash(npm test:*)", scope: "x" }, { words: WORDS })).all("scope").length, 0);
});

test("a note box is there only when the request can take one, and a plain Deny stays plain", async () => {
  const plain = await settled({ ...HEAD }, { words: GLASS });
  assert.equal(plain.all("notebox").length, 0);
  assert.ok(!plain.buttons().some((b) => b.classList.contains("note")));
  const env = await settled({ ...HEAD, canNote: true }, { words: GLASS });
  assert.ok(env.one("notebox").hidden, "closed until the user opens it");
  click(env, env.named("Deny"));
  assert.deepEqual(env.sent, [["r-1", { kind: "deny" }]]);
});

test("a note goes with the no from its own button only; Enter in the field sends nothing", async () => {
  const env = await settled({ ...HEAD, canNote: true }, { words: GLASS });
  const toggle = env.buttons().find((b) => b.classList.contains("note"));
  click(env, toggle);
  assert.equal(env.one("notebox").hidden, false);
  assert.deepEqual(env.sent, [], "opening the box answers nothing");
  const field = env.one("field");
  field.value = "  only the timetable tests ";
  key(env, field, "Enter");
  assert.deepEqual(env.sent, []);
  click(env, env.named("Deny and send"));
  assert.deepEqual(env.sent, [["r-1", { kind: "deny", note: "only the timetable tests" }]]);
});

test("an empty note is a plain no, and nothing allows", async () => {
  const env = await settled({ ...HEAD, canNote: true }, { words: GLASS });
  click(env, env.buttons().find((b) => b.classList.contains("note")));
  click(env, env.named("Deny and send"));
  assert.deepEqual(env.sent, [["r-1", { kind: "deny" }]]);
  assert.ok(env.sent.every(([, answer]) => answer.kind !== "allow" && answer.kind !== "always"));
});
