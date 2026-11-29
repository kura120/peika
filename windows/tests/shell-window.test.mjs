// The Peika window of the plain theme (src/shell/window.ts and its pages) on a
// fake DOM, against a host of the test's own whose snapshot can change: what
// the frame lists and removes, what the Models page draws, and that nothing is
// left behind when the window goes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();
const { createStandIn } = await import("../src/contract/index.ts");
const { mountWindow, PAGES } = await import("../src/shell/window.ts");

/** A root that can also drop its listeners, which the fake element cannot do. */
function makeRoot() {
  const root = dom.root();
  root.removeEventListener = (type, fn) => {
    root.listeners.set(type, (root.listeners.get(type) ?? []).filter((x) => x !== fn));
  };
  return root;
}

/** A host with the stand-in's sample data that the test can change and announce. */
function makeHost() {
  let state = { ...createStandIn().snapshot() };
  const listeners = new Set();
  const asks = [];
  return {
    version: 1,
    asks,
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ask(ask) {
      asks.push(ask);
      return Promise.resolve({ ok: true });
    },
    change(part) {
      state = { ...state, ...part };
      for (const listener of [...listeners]) listener(part);
    },
    subscribers: () => listeners.size,
  };
}

const withClass = (root, name) => root.find(`.${name}`);
const buttons = (root) => withClass(root, "pk-win-item");
const names = (root) => withClass(root, "pk-win-row-name").map((n) => n.textContent);
const press = (root, target, key) => {
  const event = { type: "keydown", key, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  for (const fn of root.listeners.get("keydown") ?? []) fn(event);
  return event;
};

/** Two small pages, to tell the frame from the Models page. */
function twoPages(log) {
  const make = (id, label) => ({
    id,
    label,
    group: "ai",
    mount(parent, _host, own) {
      const node = document.createElement("p");
      node.className = `probe-${id}`;
      node.textContent = label;
      parent.append(node);
      own.add(() => log.push(`released ${id}`));
      return { update: (change) => log.push(`${id} saw ${Object.keys(change).join(",")}`) };
    },
  });
  return [make("one", "One"), make("two", "Two")];
}

test("the frame lists the pages, shows the first, and aria-current follows", () => {
  const log = [];
  const host = makeHost();
  const root = makeRoot();
  const win = mountWindow(root, host, { pages: twoPages(log) });
  assert.deepEqual(buttons(root).map((b) => b.textContent), ["One", "Two"]);
  assert.equal(root.find("nav").length, 1);
  assert.equal(root.find("nav")[0].getAttribute("aria-label"), "Pages");
  assert.deepEqual(buttons(root).map((b) => b.getAttribute("aria-current")), ["page", null]);
  assert.equal(withClass(root, "pk-win-title")[0].textContent, "One");
  assert.equal(withClass(root, "probe-one").length, 1);
  win.dispose();
});

test("choosing another page removes the first page's nodes and releases it", () => {
  const log = [];
  const host = makeHost();
  const root = makeRoot();
  const win = mountWindow(root, host, { pages: twoPages(log) });
  const old = withClass(root, "probe-one")[0];
  const oldSection = old.parentNode;
  buttons(root)[1].fire("click");
  assert.equal(withClass(root, "probe-one").length, 0);
  assert.equal(oldSection.parentNode?.childNodes.includes(oldSection) ?? false, false);
  assert.equal(withClass(root, "probe-two").length, 1);
  assert.ok(log.includes("released one"));
  assert.deepEqual(buttons(root).map((b) => b.getAttribute("aria-current")), [null, "page"]);
  assert.equal(withClass(root, "pk-win-title")[0].textContent, "Two");
  win.dispose();
});

test("a change is told to the page shown only", () => {
  const log = [];
  const host = makeHost();
  const root = makeRoot();
  const win = mountWindow(root, host, { pages: twoPages(log) });
  host.change({ models: [] });
  win.show("two");
  host.change({ sessions: [] });
  assert.ok(log.includes("one saw models"));
  assert.ok(log.includes("two saw sessions"));
  assert.ok(!log.includes("one saw sessions"));
  assert.equal(host.subscribers(), 1);
  win.dispose();
});

test("Up, Down, Enter and Space work on the list", () => {
  const log = [];
  const host = makeHost();
  const root = makeRoot();
  const win = mountWindow(root, host, { pages: twoPages(log) });
  const [one, two] = buttons(root);
  const down = press(root, one, "ArrowDown");
  assert.ok(down.defaultPrevented);
  assert.equal(two.getAttribute("aria-current"), "page");
  press(root, two, "ArrowUp");
  assert.equal(one.getAttribute("aria-current"), "page");
  press(root, two, "Enter");
  assert.equal(two.getAttribute("aria-current"), "page");
  press(root, one, " ");
  assert.equal(one.getAttribute("aria-current"), "page");
  // Past the end nothing moves.
  press(root, two, "ArrowDown");
  assert.equal(two.getAttribute("aria-current"), null);
  win.dispose();
});

test("dispose leaves the root empty and nothing alive; choosing a page then disposing too", () => {
  const leaks = watchLeaks();
  try {
    const log = [];
    const host = makeHost();
    const root = makeRoot();
    const win = mountWindow(root, host, { pages: twoPages(log) });
    win.show("two");
    win.dispose();
    win.dispose();
    assert.equal(root.childNodes.length, 0);
    assert.equal(host.subscribers(), 0);
    assert.equal((root.listeners.get("keydown") ?? []).length, 0);
    assert.ok(log.includes("released two"));
    win.show("one");
    assert.equal(root.childNodes.length, 0);
    leaks.assertNone("window");

    const real = mountWindow(root, host);
    real.dispose();
    assert.equal(root.childNodes.length, 0);
    leaks.assertNone("window with the real pages");
  } finally {
    leaks.clear();
    leaks.restore();
  }
});

test("the registry starts with Models", () => {
  assert.deepEqual(PAGES.map((p) => p.id), ["models"]);
});

test("Models: a row per model with the name and the job as text", () => {
  const host = makeHost();
  host.change({ models: [...host.snapshot().models, { id: "m-3", name: "Third", color: "#112233", job: "Does a third thing" }] });
  const root = makeRoot();
  const win = mountWindow(root, host);
  assert.equal(withClass(root, "pk-win-row").length, 3);
  assert.deepEqual(names(root), ["Sample chat model", "Sample screen model", "Third"]);
  assert.deepEqual(withClass(root, "pk-win-row-sub").map((n) => n.textContent), ["Answers your words", "Looks at the screen when you ask", "Does a third thing"]);
  const dots = withClass(root, "pk-dot");
  assert.equal(dots[2].style.background, "#112233");
  assert.ok(root.textContent.includes("Each model has its own permissions. A new model starts with none."));
  assert.equal(root.find("button").filter((b) => !b.classList.contains("pk-win-item")).length, 0);
  win.dispose();
});

test("Models: a name that holds markup is text, and a bad colour falls back", () => {
  const host = makeHost();
  const evil = "<img src=x onerror=alert(1)>";
  host.change({ models: [{ id: "m-x", name: evil, color: "red;background:url(x)", job: evil }] });
  const root = makeRoot();
  const win = mountWindow(root, host);
  assert.deepEqual(names(root), [evil]);
  assert.equal(root.find("img").length, 0);
  assert.equal(withClass(root, "pk-dot")[0].style.background, "var(--text-muted)");
  win.dispose();
});

test("Models: a change to models redraws, a change to sessions does not", () => {
  const host = makeHost();
  const root = makeRoot();
  const win = mountWindow(root, host);
  const before = withClass(root, "pk-win-row")[0];
  host.change({ sessions: [] });
  assert.equal(withClass(root, "pk-win-row")[0], before);
  host.change({ models: [{ id: "m-1", name: "Only", color: "#fff", job: "One job" }] });
  assert.deepEqual(names(root), ["Only"]);
  assert.notEqual(withClass(root, "pk-win-row")[0], before);
  host.change({ models: [] });
  assert.equal(withClass(root, "pk-win-row").length, 0);
  assert.ok(root.textContent.includes("No models yet."));
  win.dispose();
});

const srcDir = fileURLToPath(new URL("../src/shell/", import.meta.url));

test("nothing a user reads in window-text.ts holds an internal word", () => {
  const text = readFileSync(join(srcDir, "window-text.ts"), "utf8");
  const words = text.slice(text.indexOf("WINDOW_TEXT"));
  for (const word of ["kernel", "shell", "capabilit", "tier", "manifest", "mcp", "hook", "pipe"]) {
    assert.ok(!words.toLowerCase().includes(word), word);
  }
});
