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

test("the registry lists Models, Permissions, Drivers, then History", () => {
  assert.deepEqual(PAGES.map((p) => p.id), ["models", "permissions", "drivers", "history"]);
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

// ---- Permissions ----

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const rows = (root) => withClass(root, "pk-win-perm");
const radios = (row) => row.find("button");
const checked = (row) => radios(row).filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.textContent);
const noteOf = (row) => withClass(row, "pk-win-perm-note").map((n) => n.textContent);

/** A host whose set-permission answers with `reply`. */
function permHost(reply) {
  const host = makeHost();
  host.ask = (ask) => {
    host.asks.push(ask);
    return typeof reply === "function" ? reply(ask) : Promise.resolve(reply);
  };
  return host;
}
function openPermissions(host) {
  const root = makeRoot();
  const win = mountWindow(root, host, { page: "permissions" });
  return { root, win };
}

test("Permissions: eight rows for the two sample models, three levels selected, the rest with the hint", () => {
  const { root, win } = openPermissions(makeHost());
  assert.equal(withClass(root, "pk-win-block-title").length, 2);
  assert.equal(rows(root).length, 8);
  assert.deepEqual(withClass(root, "pk-win-perm-label").slice(0, 4).map((n) => n.textContent), ["See the screen", "Type and click", "Read memory", "Your folders"]);
  assert.deepEqual(rows(root).map((r) => checked(r)), [["Ask"], [], [], ["Never"], ["Allow"], [], [], []]);
  assert.equal(rows(root).filter((r) => noteOf(r).includes("Asks the first time.")).length, 5);
  assert.deepEqual(rows(root)[0].find("div")[0].getAttribute("role"), "radiogroup");
  assert.ok(root.textContent.includes("Always your click: sending, approving an agent's request, paying, and deleting for good. These can't be set to Allow."));
  win.dispose();
});

test("Permissions: a click asks once, changes nothing by itself, and waits for the snapshot", async () => {
  const host = permHost({ ok: true, waitingForClick: true });
  const { root, win } = openPermissions(host);
  const [, , read] = rows(root);
  radios(read)[2].fire("click");
  assert.ok(radios(rows(root)[2]).every((b) => b.disabled), "disabled while pending");
  await settle();
  assert.deepEqual(host.asks, [{ type: "set-permission", modelId: "m-chat", group: "read-memory", level: "never" }]);
  assert.deepEqual(checked(rows(root)[2]), []);
  assert.deepEqual(noteOf(rows(root)[2]), ["Waiting for your click in Peika's window."]);
  assert.ok(radios(rows(root)[2]).every((b) => !b.disabled));
  host.change({ permissions: [...host.snapshot().permissions, { modelId: "m-chat", group: "read-memory", level: "never" }] });
  assert.deepEqual(checked(rows(root)[2]), ["Never"]);
  assert.deepEqual(noteOf(rows(root)[2]), []);
  win.dispose();
});

test("Permissions: the waiting note has one 60-second timer, which the window owns", async () => {
  const leaks = watchLeaks();
  const realSet = globalThis.setTimeout;
  try {
    const wanted = [];
    const host = permHost({ ok: true, waitingForClick: true });
    const { root, win } = openPermissions(host);
    const set = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...rest) => { wanted.push([fn, ms]); return set(fn, ms, ...rest); };
    radios(rows(root)[1])[0].fire("click");
    await new Promise((resolve) => realSet(resolve, 0));
    globalThis.setTimeout = set;
    assert.equal(leaks.counts().timers, 1);
    assert.ok(wanted.some(([, ms]) => ms === 60_000));
    win.dispose();
    leaks.assertNone("permissions");
  } finally {
    leaks.clear();
    leaks.restore();
  }
});

test("Permissions: disposing while a note waits leaves no timer", async () => {
  const leaks = watchLeaks();
  try {
    const host = permHost({ ok: true, waitingForClick: true });
    const { root, win } = openPermissions(host);
    radios(rows(root)[1])[0].fire("click");
    await settle();
    assert.equal(leaks.counts().timers, 1);
    win.dispose();
    leaks.assertNone("permissions waiting");
  } finally {
    leaks.clear();
    leaks.restore();
  }
});

test("Permissions: a refusal shows its reason; an answer that comes after dispose is ignored", async () => {
  const host = permHost({ ok: false, reason: "x" });
  const { root, win } = openPermissions(host);
  radios(rows(root)[0])[0].fire("click");
  await settle();
  assert.deepEqual(noteOf(rows(root)[0]), ["x"]);
  assert.deepEqual(checked(rows(root)[0]), ["Ask"]);

  let release;
  const late = permHost(() => new Promise((resolve) => (release = resolve)));
  const second = openPermissions(late);
  radios(rows(second.root)[0])[0].fire("click");
  second.win.dispose();
  release({ ok: true, waitingForClick: true });
  await settle();
  assert.equal(second.root.childNodes.length, 0);
  win.dispose();
});

test("Permissions: a snapshot with no rows, or none for a model, does not throw", () => {
  const host = makeHost();
  host.change({ permissions: [] });
  const { root, win } = openPermissions(host);
  assert.deepEqual(rows(root).map((r) => checked(r)), Array(8).fill([]));
  host.change({ models: [...host.snapshot().models, { id: "m-new", name: "New", color: "#fff", job: "j" }] });
  assert.equal(rows(root).length, 12);
  host.change({ permissions: [{ modelId: "gone", group: "see-screen", level: "allow" }] });
  assert.deepEqual(rows(root).map((r) => checked(r)), Array(12).fill([]));
  host.change({ models: [] });
  assert.ok(root.textContent.includes("No models yet."));
  win.dispose();
});

test("Permissions: no control exists for the always-your-click actions, and names are text", () => {
  const host = makeHost();
  const evil = "<img src=x onerror=alert(1)>";
  host.change({ models: [{ id: "m-x", name: evil, color: "#fff", job: "" }] });
  const { root, win } = openPermissions(host);
  assert.deepEqual(withClass(root, "pk-win-block-title").map((n) => n.textContent), [evil]);
  assert.equal(root.find("img").length, 0);
  const labels = withClass(root, "pk-win-perm-label").map((n) => n.textContent.toLowerCase());
  for (const word of ["send", "approv", "pay", "delet"]) assert.ok(!labels.some((l) => l.includes(word)), word);
  assert.equal(rows(root).length, 4);
  win.dispose();
});

test("Permissions: the radiogroup's label names the model", () => {
  const { root, win } = openPermissions(makeHost());
  const labels = withClass(root, "pk-win-seg").map((n) => n.getAttribute("aria-label"));
  assert.equal(labels[0], "Sample chat model: See the screen");
  assert.equal(labels[4], "Sample screen model: See the screen");
  win.dispose();
});

test("Permissions: a change clears the note only of rows whose level changed", async () => {
  const host = permHost({ ok: true, waitingForClick: true });
  const { root, win } = openPermissions(host);
  radios(rows(root)[1])[0].fire("click");
  radios(rows(root)[2])[0].fire("click");
  await settle();
  assert.deepEqual(noteOf(rows(root)[1]), ["Waiting for your click in Peika's window."]);
  assert.deepEqual(noteOf(rows(root)[2]), ["Waiting for your click in Peika's window."]);
  host.change({ permissions: [...host.snapshot().permissions, { modelId: "m-chat", group: "read-memory", level: "allow" }] });
  assert.deepEqual(noteOf(rows(root)[1]), ["Waiting for your click in Peika's window."]);
  assert.deepEqual(noteOf(rows(root)[2]), []);
  win.dispose();
});

test("Permissions: focus goes back to the clicked button only if the user has not moved on", async () => {
  const proto = Object.getPrototypeOf(rows(openPermissions(makeHost()).root)[0]);
  const realFocus = proto.focus;
  const focused = [];
  proto.focus = function () { focused.push(this); };
  try {
    // Focus on nothing: it comes back to the clicked button.
    const a = openPermissions(permHost({ ok: true, waitingForClick: true }));
    document.activeElement = null;
    radios(rows(a.root)[1])[0].fire("click");
    await settle();
    assert.ok(focused.length > 0);
    a.win.dispose();
    // Focus elsewhere: it stays there.
    focused.length = 0;
    const b = openPermissions(permHost({ ok: true, waitingForClick: true }));
    document.activeElement = { elsewhere: true };
    radios(rows(b.root)[1])[0].fire("click");
    await settle();
    assert.equal(focused.length, 0);
    b.win.dispose();
  } finally {
    proto.focus = realFocus;
    delete document.activeElement;
  }
});

// ---- Drivers ----

const cards = (root) => withClass(root, "pk-win-drv");
const switchOf = (card) => withClass(card, "pk-switch")[0];
const openDrivers = (host) => {
  const root = makeRoot();
  return { root, win: mountWindow(root, host, { page: "drivers" }) };
};
const drvNote = (card) => withClass(card, "pk-win-drv-note").map((n) => n.textContent);

test("Drivers: three cards with the plain words for kind, origin and state", () => {
  const { root, win } = openDrivers(makeHost());
  assert.equal(cards(root).length, 3);
  const tags = cards(root).map((c) => withClass(c, "pk-win-tag").map((t) => t.textContent));
  assert.deepEqual(tags, [["Service", "Built in"], ["Model", "Verified"], ["Agent", "Added by you"]]);
  assert.deepEqual(cards(root).map((c) => withClass(c, "pk-win-drv-state")[0].textContent), ["Running", "Stopped", "Stopped"]);
  const strong = withClass(root, "pk-win-tag-strong");
  assert.deepEqual(strong.map((t) => t.textContent), ["Added by you"]);
  assert.deepEqual(cards(root).map((c) => switchOf(c).getAttribute("aria-checked")), ["true", "true", "false"]);
  assert.ok(root.textContent.includes("What it needs") && root.textContent.includes("What it adds"));
  assert.ok(cards(root)[0].textContent.includes("Nothing."));
  assert.ok(cards(root)[1].textContent.includes("Uses the microphone."));
  assert.equal(root.find("button").filter((b) => b.classList.contains("pk-btn")).length, 0);
  win.dispose();
});

test("Drivers: a click asks once with the opposite, the switch follows the snapshot", async () => {
  const host = permHost({ ok: true, waitingForClick: true });
  const { root, win } = openDrivers(host);
  switchOf(cards(root)[2]).fire("click");
  assert.ok(switchOf(cards(root)[2]).disabled, "disabled while pending");
  await settle();
  assert.deepEqual(host.asks, [{ type: "set-driver", id: "d-helper", on: true }]);
  assert.equal(switchOf(cards(root)[2]).getAttribute("aria-checked"), "false");
  assert.deepEqual(drvNote(cards(root)[2]), ["Waiting for your click in Peika's window."]);
  host.change({ drivers: host.snapshot().drivers.map((d) => (d.id === "d-helper" ? { ...d, on: true } : d)) });
  assert.equal(switchOf(cards(root)[2]).getAttribute("aria-checked"), "true");
  assert.deepEqual(drvNote(cards(root)[2]), []);
  // Turning off asks for off.
  host.asks.length = 0;
  switchOf(cards(root)[0]).fire("click");
  assert.deepEqual(host.asks, [{ type: "set-driver", id: "d-notes", on: false }]);
  win.dispose();
});

test("Drivers: a refusal shows its reason; dispose leaves nothing alive", async () => {
  const leaks = watchLeaks();
  try {
    const host = permHost({ ok: false, reason: "no" });
    const { root, win } = openDrivers(host);
    switchOf(cards(root)[1]).fire("click");
    await settle();
    assert.deepEqual(drvNote(cards(root)[1]), ["no"]);
    const waiting = permHost({ ok: true, waitingForClick: true });
    const second = openDrivers(waiting);
    switchOf(cards(second.root)[1]).fire("click");
    await settle();
    assert.equal(leaks.counts().timers, 1);
    second.win.dispose();
    win.dispose();
    leaks.assertNone("drivers");
  } finally {
    leaks.clear();
    leaks.restore();
  }
});

test("Drivers: markup in a name or a sentence is text, and no id or kind string is shown", () => {
  const host = makeHost();
  const evil = "<img src=x onerror=alert(1)>";
  host.change({ drivers: [{ id: "d-secret-id", name: evil, kind: "service", origin: "verified", on: true, state: "failed", needs: [evil], adds: [evil] }] });
  const { root, win } = openDrivers(host);
  assert.equal(root.find("img").length, 0);
  assert.deepEqual(withClass(root, "pk-win-drv-name").map((n) => n.textContent), [evil]);
  assert.equal(withClass(root, "pk-win-drv-line").length, 2);
  assert.ok(!root.textContent.includes("d-secret-id"));
  win.dispose();
  const plain = makeHost();
  const again = openDrivers(plain);
  for (const id of ["d-notes", "d-voice", "d-helper", "built-in", "added-by-you", "service"]) assert.ok(!again.root.textContent.includes(id), id);
  again.win.dispose();
});

test("Drivers: at most 20 sentences each, and a message when there are none", () => {
  const host = makeHost();
  const many = Array.from({ length: 30 }, (_, i) => `Line ${i}`);
  host.change({ drivers: [{ id: "d", name: "Big", kind: "agent", origin: "built-in", on: false, state: "stopped", needs: many, adds: many }] });
  const { root, win } = openDrivers(host);
  assert.equal(withClass(root, "pk-win-drv-line").length, 40);
  host.change({ drivers: [] });
  assert.ok(root.textContent.includes("No drivers yet."));
  assert.equal(cards(root).length, 0);
  win.dispose();
});

// ---- History ----

const hrows = (root) => withClass(root, "pk-win-hrow");
const hbuttons = (row) => row.find("button").map((b) => b.textContent);
const hnote = (row) => withClass(row, "pk-win-hrow-note").map((n) => n.textContent);
const openHistory = (host) => {
  const root = makeRoot();
  return { root, win: mountWindow(root, host, { page: "history" }) };
};
const entry = (id, at, extra = {}) => ({ id, at, who: { kind: "model", id: "m-chat" }, what: "secret-ability", result: `Result ${id}`, undoable: false, ...extra });

test("History: newest first, Undo only where undoable, Forget on each, the ability name never shown", () => {
  const { root, win } = openHistory(makeHost());
  const list = hrows(root);
  assert.equal(list.length, 2);
  assert.deepEqual(withClass(root, "pk-win-hrow-result").map((n) => n.textContent), ["Shown", "Opened a session"]);
  assert.deepEqual(hbuttons(list[0]), ["Undo", "Forget"]);
  assert.deepEqual(hbuttons(list[1]), ["Forget"]);
  assert.deepEqual(withClass(root, "pk-win-hrow-who").map((n) => n.textContent), ["A driver · Notes", "A model · Sample chat model"]);
  assert.ok(!root.textContent.includes("open-session") && !root.textContent.includes("show"));
  assert.ok(withClass(root, "pk-win-hrow-time")[0].textContent.length > 4);
  win.dispose();
});

test("History: Undo and Forget ask with the entry id, once, and the row stays until the snapshot says so", async () => {
  const host = permHost({ ok: true });
  const { root, win } = openHistory(host);
  const [first] = hrows(root);
  first.find("button")[0].fire("click");
  assert.ok(hrows(root)[0].find("button").every((b) => b.disabled), "disabled while pending");
  await settle();
  hrows(root)[0].find("button")[1].fire("click");
  await settle();
  assert.deepEqual(host.asks, [{ type: "undo", entryId: "h-2" }, { type: "forget", entryId: "h-2" }]);
  assert.equal(hrows(root).length, 2);
  host.change({ history: host.snapshot().history.filter((h) => h.id !== "h-2") });
  assert.equal(hrows(root).length, 1);
  win.dispose();
});

test("History: a refusal shows its reason; waiting ends when the row goes; dispose leaves nothing", async () => {
  const leaks = watchLeaks();
  try {
    const refused = openHistory(permHost({ ok: false, reason: "not now" }));
    hrows(refused.root)[0].find("button")[1].fire("click");
    await settle();
    assert.deepEqual(hnote(hrows(refused.root)[0]), ["not now"]);
    const waiting = permHost({ ok: true, waitingForClick: true });
    const second = openHistory(waiting);
    hrows(second.root)[0].find("button")[1].fire("click");
    await settle();
    assert.deepEqual(hnote(hrows(second.root)[0]), ["Waiting for your click in Peika's window."]);
    waiting.change({ history: waiting.snapshot().history.filter((h) => h.id !== "h-2") });
    assert.equal(hrows(second.root).length, 1);
    assert.deepEqual(hnote(hrows(second.root)[0]), []);
    refused.win.dispose();
    second.win.dispose();
    leaks.assertNone("history");
  } finally {
    leaks.clear();
    leaks.restore();
  }
});

test("History: a row that goes while its ask is out does not throw", async () => {
  const host = permHost({ ok: true });
  const { root, win } = openHistory(host);
  hrows(root)[0].find("button")[1].fire("click");
  host.change({ history: [] });
  await settle();
  assert.ok(root.textContent.includes("Nothing has been done yet."));
  win.dispose();
});

test("History: 250 entries show 200, the newest; empty gives the message", () => {
  const host = makeHost();
  host.change({ history: Array.from({ length: 250 }, (_, i) => entry(`e${i}`, 1000 + i)) });
  const { root, win } = openHistory(host);
  assert.equal(hrows(root).length, 200);
  assert.equal(withClass(root, "pk-win-hrow-result")[0].textContent, "Result e249");
  host.change({ history: [] });
  assert.equal(hrows(root).length, 0);
  assert.ok(root.textContent.includes("Nothing has been done yet."));
  win.dispose();
});

test("History: markup in a result is text; a who with no name shows only the word", () => {
  const host = makeHost();
  const evil = "<img src=x onerror=alert(1)>";
  host.change({ history: [entry("a", 5, { result: evil, who: { kind: "model", id: "gone" } }), entry("b", 4, { who: { kind: "theme", id: "t" } })] });
  const { root, win } = openHistory(host);
  assert.equal(root.find("img").length, 0);
  assert.deepEqual(withClass(root, "pk-win-hrow-result")[0].textContent, evil);
  assert.deepEqual(withClass(root, "pk-win-hrow-who").map((n) => n.textContent), ["A model", "A theme"]);
  win.dispose();
});

test("History: when the row that had focus goes, focus lands on the next row's button, else the one before, else the list", async () => {
  const proto = Object.getPrototypeOf(makeRoot());
  const realFocus = proto.focus;
  let focused = [];
  proto.focus = function () { focused.push(this); };
  try {
    const host = permHost({ ok: true });
    host.change({ history: [entry("a", 3), entry("b", 2), entry("c", 1)] });
    const { root, win } = openHistory(host);
    hrows(root)[1].find("button")[0].fire("click"); // Forget on b
    await settle();
    document.activeElement = hrows(root)[1].find("button")[0];
    host.change({ history: host.snapshot().history.filter((h) => h.id !== "b") });
    await settle();
    const lastRow = (n) => hrows(root)[n].find("button")[0];
    assert.equal(focused.at(-1), lastRow(1), "the next row (c)");
    // Now c, the last one, goes: the row before.
    document.activeElement = lastRow(1);
    host.change({ history: host.snapshot().history.filter((h) => h.id !== "c") });
    assert.equal(focused.at(-1), lastRow(0), "the one before (a)");
    // The only row goes: the list.
    document.activeElement = lastRow(0);
    host.change({ history: [] });
    assert.equal(focused.at(-1), root.find("div").find((d) => d.classList.contains("pk-win-history")));
    win.dispose();
  } finally {
    proto.focus = realFocus;
    delete document.activeElement;
  }
});

const srcDir = fileURLToPath(new URL("../src/shell/", import.meta.url));

test("nothing a user reads in window-text.ts holds an internal word", () => {
  const text = readFileSync(join(srcDir, "window-text.ts"), "utf8");
  const words = text.slice(text.indexOf("WINDOW_TEXT"));
  for (const word of ["kernel", "shell", "capabilit", "tier", "manifest", "mcp", "hook", "pipe"]) {
    assert.ok(!words.toLowerCase().includes(word), word);
  }
});
