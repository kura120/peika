// The plain theme's island (src/shell/island.ts and its states) on a fake DOM,
// against the contract's stand-in: what each state draws, what a send asks,
// and that the function mountIsland returns leaves nothing behind.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";

const dom = installFakeDom();
const { createStandIn } = await import("../src/contract/index.ts");
const { mountIsland } = await import("../src/shell/island.ts");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A root that can also drop its listeners, which the fake element cannot do. */
function makeRoot() {
  const root = dom.root();
  root.removeEventListener = (type, fn) => {
    root.listeners.set(type, (root.listeners.get(type) ?? []).filter((x) => x !== fn));
  };
  return root;
}

/** The stand-in, watched: every ask it gets, and how many subscribers it has. */
function watched(reply) {
  const standIn = createStandIn();
  const asks = [];
  let subscribers = 0;
  const host = {
    version: standIn.version,
    snapshot: () => standIn.snapshot(),
    subscribe(listener) {
      subscribers += 1;
      const stop = standIn.subscribe(listener);
      let stopped = false;
      return () => {
        if (!stopped) subscribers -= 1;
        stopped = true;
        stop();
      };
    },
    ask(ask) {
      asks.push(ask);
      return reply ? Promise.resolve(reply) : standIn.ask(ask);
    },
    controls: standIn.controls,
  };
  return { host, asks, subscribers: () => subscribers, controls: standIn.controls };
}

/** Counts the timers started while installed that have neither fired nor been cleared. */
function trackTimers() {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const live = new Set();
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const id = realSet(() => {
      live.delete(id);
      fn(...rest);
    }, ms);
    live.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    live.delete(id);
    realClear(id);
  };
  return {
    pending: () => live.size,
    restore() {
      globalThis.setTimeout = realSet;
      globalThis.clearTimeout = realClear;
    },
  };
}

const withClass = (root, name) => root.find(`.${name}`);
const submit = (root) => root.find("FORM")[0].fire("submit");
const type = (root, text) => {
  root.find("INPUT")[0].value = text;
};
const press = (root, label) => root.find("BUTTON").find((b) => b.textContent === label).fire("click");
const rowTitles = (root) => withClass(root, "pk-open-row-title").map((n) => n.textContent);

test("closed, with something that needs the user, draws the Needs you dot", () => {
  const { host, controls } = watched();
  controls.resolveRequest("r-1");
  const root = makeRoot();
  const stop = mountIsland(root, host);
  const closed = withClass(root, "pk-island-hit");
  assert.equal(closed.length, 1);
  assert.ok(closed[0].find("svg").some((svg) => svg.getAttribute("class").includes("pk-dot-amber")));
  stop();
});

test("closed, with nothing for the user, is one resting dot", () => {
  const { host, controls } = watched();
  controls.resolveRequest("r-1");
  controls.setSessionState("s-web", "done");
  controls.setSessionState("s-peika", "idle");
  const root = makeRoot();
  const stop = mountIsland(root, { ...host, snapshot: () => ({ ...host.snapshot(), waiting: [] }) });
  const svgs = root.find("svg");
  assert.equal(svgs.length, 1);
  assert.ok(!svgs[0].getAttribute("class").includes("pk-dot-amber"));
  assert.equal(withClass(root, "pk-closed-quiet").length, 1);
  stop();
});

test("closed, with agents at work, adds one small dot per working session in its colour", () => {
  const { host, controls } = watched();
  controls.resolveRequest("r-1");
  const root = makeRoot();
  const stop = mountIsland(root, host);
  // The stand-in's finished item shows first; once seen, the working form is drawn.
  assert.equal(withClass(root, "pk-closed-finished").length, 1);
  stop();
  controls.setSessionState("s-web", "done");
  const again = makeRoot();
  const second = mountIsland(again, { ...host, snapshot: () => ({ ...host.snapshot(), waiting: [] }) });
  const dots = withClass(again, "pk-closed-agents")[0].find("span").filter((s) => s.classList.contains("pk-dot"));
  assert.equal(dots.length, 1);
  assert.equal(dots[0].style.background, "#D97757");
  second();
});

test("closed, with something finished, shows its text for a moment", () => {
  const { host, controls } = watched();
  controls.resolveRequest("r-1");
  const root = makeRoot();
  const stop = mountIsland(root, host);
  assert.match(withClass(root, "pk-island-hit")[0].textContent, /api finished/);
  stop();
});

test("a request shows one quiet row; its only button opens the island and the request stays", () => {
  const { host, asks } = watched();
  const root = makeRoot();
  const stop = mountIsland(root, host);
  assert.equal(withClass(root, "pk-request").length, 1);
  assert.equal(withClass(root, "pk-request-text")[0].textContent, "web · Codex wants to run a command");
  const status = root.find("SPAN").filter((s) => s.getAttribute("role") === "status");
  assert.equal(status.length, 1);
  assert.equal(status[0].textContent, "web · Codex wants to run a command");
  const buttons = root.find("button");
  assert.equal(buttons.length, 1);
  assert.match(buttons[0].textContent, /^Open Peika/);
  buttons[0].fire("click");
  assert.equal(withClass(root, "pk-open").length, 1);
  assert.ok(asks.every((a) => a.type === "show" || a.type === "resize"));
  assert.equal(host.snapshot().requests.length, 1);
  for (const fn of root.listeners.get("keydown")) fn({ key: "Escape" });
  assert.equal(withClass(root, "pk-request").length, 1);
  assert.equal(withClass(root, "pk-open").length, 0);
  stop();
});

test("the request row is gone once Peika's own window resolves the request", () => {
  const { host, controls } = watched();
  const root = makeRoot();
  const stop = mountIsland(root, host);
  controls.resolveRequest("r-1");
  assert.equal(withClass(root, "pk-request").length, 0);
  assert.equal(withClass(root, "pk-island-hit").length, 1);
  stop();
});

test("clicking the closed island opens it, and Escape closes it again", () => {
  const { host, controls } = watched();
  controls.resolveRequest("r-1");
  const root = makeRoot();
  const stop = mountIsland(root, host);
  withClass(root, "pk-island-hit")[0].fire("click");
  assert.equal(withClass(root, "pk-open").length, 1);
  assert.equal(withClass(root, "pk-island-hit").length, 0);
  for (const fn of root.listeners.get("keydown")) fn({ key: "Escape" });
  assert.equal(withClass(root, "pk-open").length, 0);
  assert.equal(withClass(root, "pk-island-hit").length, 1);
  stop();
});

test("open lists three sessions, the one that needs the user first, then what is watched under a divider", () => {
  const { host } = watched();
  const root = makeRoot();
  const stop = mountIsland(root, host, { open: true });
  assert.equal(withClass(root, "pk-open-row").length, 3);
  assert.deepEqual(rowTitles(root), ["web", "peika", "api"]);
  const list = withClass(root, "pk-open-list")[0];
  const kinds = list.children.map((c) => (c.classList.contains("pk-open-rule") ? "rule" : c.classList.contains("pk-open-watch") ? "watch" : "row"));
  assert.deepEqual(kinds, ["row", "row", "row", "rule", "watch", "watch"]);
  assert.match(list.children[4].textContent, /CI on #101/);
  assert.match(list.children[4].textContent, /Until it's green or red/);
  // The top bar recaps finished and needs-you items; the strip holds only watched items that want a look.
  assert.match(withClass(root, "pk-open-recap")[0].textContent, /^While you were out: api finished/);
  assert.match(withClass(root, "pk-open-strip")[0].textContent, /1 review/);
  stop();
});

test("typing a word and sending asks Peika once; an empty line asks nothing", async () => {
  const { host, asks } = watched();
  const root = makeRoot();
  const stop = mountIsland(root, host, { open: true });
  type(root, "   ");
  submit(root);
  assert.equal(asks.length, 0);

  type(root, "hello");
  submit(root);
  assert.equal(asks.length, 1);
  assert.equal(asks[0].type, "send-words");
  assert.equal(asks[0].text, "hello");
  assert.equal(asks[0].to.kind, "peika");

  await delay(0);
  assert.equal(root.find("INPUT")[0].value, "");
  assert.equal(withClass(root, "pk-open-answer").length, 0);
  await delay(450);
  const answer = withClass(root, "pk-open-answer")[0];
  assert.ok(answer);
  assert.match(answer.textContent, /Sample reply/);
  assert.match(answer.textContent, /^hello/);
  // The three buttons have no ask yet.
  assert.deepEqual(answer.find("button").map((b) => b.disabled), [true, true, true]);
  stop();
});

test("while a send is pending the send button is disabled", async () => {
  const { host } = watched();
  const root = makeRoot();
  const stop = mountIsland(root, host, { open: true });
  const send = root.find("BUTTON").find((b) => b.getAttribute("aria-label") === "Send");
  type(root, "hello");
  submit(root);
  assert.equal(send.disabled, true);
  await delay(0);
  assert.equal(send.disabled, false);
  stop();
});

test("Tell it points the line at the selected session", async () => {
  const { host, asks } = watched();
  const root = makeRoot();
  const stop = mountIsland(root, host, { open: true });
  withClass(root, "pk-open-row").find((r) => r.textContent.startsWith("peika")).fire("click");
  press(root, "Tell it…");
  assert.match(withClass(root, "pk-chip-to")[0].textContent, /^To peika · Claude Code/);
  type(root, "carry on");
  submit(root);
  assert.deepEqual(asks[0], { type: "send-words", text: "carry on", to: { kind: "session", id: "s-peika" } });
  await delay(0);
  assert.equal(withClass(root, "pk-chip-to").length, 0);
  stop();
});

test("the chip's remove button goes back to Peika", () => {
  const { host, asks } = watched();
  const root = makeRoot();
  const stop = mountIsland(root, host, { open: true });
  press(root, "Tell it…");
  withClass(root, "pk-chip-to")[0].find("button")[0].fire("click");
  assert.equal(withClass(root, "pk-chip-to").length, 0);
  type(root, "hi");
  submit(root);
  assert.equal(asks[0].to.kind, "peika");
  stop();
});

test("Open asks to open the selected session; the settings button asks for settings", () => {
  const { host, asks } = watched();
  const root = makeRoot();
  const stop = mountIsland(root, host, { open: true });
  press(root, "Open");
  root.find("BUTTON").find((b) => b.getAttribute("aria-label") === "Settings").fire("click");
  assert.deepEqual(asks, [{ type: "open-session", id: "s-web" }, { type: "open-settings" }]);
  assert.ok(root.find("BUTTON").find((b) => b.textContent === "Terminal").disabled);
  stop();
});

test("a refused ask shows its reason under the line", async () => {
  const { host } = watched({ ok: false, reason: "x" });
  const root = makeRoot();
  const stop = mountIsland(root, host, { open: true });
  type(root, "hello");
  submit(root);
  await delay(0);
  assert.equal(withClass(root, "pk-open-error")[0].textContent, "x");
  assert.equal(root.find("INPUT")[0].value, "hello");
  stop();
});

test("the shared-window chip is drawn only when the page passes one", () => {
  const { host } = watched();
  const plain = makeRoot();
  const stopPlain = mountIsland(plain, host, { open: true });
  assert.equal(withClass(plain, "pk-chip").length, 0);
  stopPlain();
  const shared = makeRoot();
  const stopShared = mountIsland(shared, host, { open: true, sharing: "Sees VS Code · views.ts" });
  assert.equal(withClass(shared, "pk-chip")[0].textContent, "Sees VS Code · views.ts");
  stopShared();
});

test("the returned function leaves the root empty, no subscriber, no listener and no timer", () => {
  const timers = trackTimers();
  try {
    const { host, controls, subscribers } = watched();
    controls.resolveRequest("r-1");
    const root = makeRoot();
    const stop = mountIsland(root, host);
    assert.equal(subscribers(), 1);
    assert.equal(timers.pending(), 1, "the finished form runs one timer");
    stop();
    assert.equal(root.childNodes.length, 0);
    assert.equal(subscribers(), 0);
    assert.equal(timers.pending(), 0);
    assert.equal(root.listeners.get("keydown").length, 0);
    stop();
    assert.equal(subscribers(), 0);
  } finally {
    timers.restore();
  }
});

test("the same holds after the island was opened, used and closed", async () => {
  const { host, subscribers } = watched();
  const root = makeRoot();
  const stop = mountIsland(root, host, { open: true });
  type(root, "hello");
  submit(root);
  stop();
  assert.equal(root.childNodes.length, 0);
  assert.equal(subscribers(), 0);
  await delay(450);
  assert.equal(root.childNodes.length, 0);
});

test("a session title that holds markup is shown as text", () => {
  const { host, controls } = watched();
  const evil = "<img src=x onerror=alert(1)>";
  controls.addSession({ id: "s-evil", title: evil, agent: { id: "x", name: evil, color: "red;background:url(x)" }, state: "needs-you", detail: evil });
  const root = makeRoot();
  const stop = mountIsland(root, host, { open: true });
  assert.ok(rowTitles(root).includes(evil));
  assert.equal(root.find("img").length, 0);
  // Only a plain hex colour reaches a style.
  const row = withClass(root, "pk-open-row").find((r) => r.textContent.startsWith(evil));
  assert.equal(row.find("span").find((s) => s.classList.contains("pk-dot")).style.background, "var(--text-muted)");
  stop();
});

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));

test("no file in src/shell imports from outside src/shell or the contract's index, or writes markup", () => {
  for (const file of readdirSync(shellDir)) {
    const text = readFileSync(join(shellDir, file), "utf8");
    assert.ok(!text.includes("innerHTML"), `${file} contains innerHTML`);
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      // virtual:peika-locale/words/<code> is the shell's own words.json, one language of it.
      assert.ok(m[1].startsWith("./") || m[1] === "../contract/index" || m[1].startsWith("virtual:peika-locale/words/"), `${file} imports ${m[1]}`);
    }
  }
});

test("nothing a user reads holds an internal word", () => {
  const text = readFileSync(join(shellDir, "text.ts"), "utf8");
  const island = text.slice(text.indexOf("ISLAND_TEXT"));
  for (const word of ["kernel", "shell", "capabilit", "hook"]) assert.ok(!island.toLowerCase().includes(word), word);
});
