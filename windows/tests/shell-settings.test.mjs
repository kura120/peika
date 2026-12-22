// Settings (src/shell/settings*.ts): the sections and the search, the hotkey
// recording and its refusals, the soft edges from the scroll position, the
// slider's keys, the view mounted in a fake DOM (opened from the bar, no
// frame or timer at rest, nothing left after dispose) and its CSS as text.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { motionViolations, fadeKeyframes } from "./motion-css.mjs";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();
const M = await import("../src/shell/settings-model.ts");
const K = await import("../src/shell/settings-hotkeys.ts");
const { mountBar } = await import("../src/shell/bar.ts");
const { createStandIn, HOTKEY_DEFAULTS } = await import("../src/contract/index.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const stripCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const leaks = watchLeaks();
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const Proto = document.createElement("div").constructor.prototype;
Proto.getBoundingClientRect = function () {
  return this.className.split(" ").includes("pk-bar-theme") ? box(0, 0, 1366, 768) : box(0, 0, 0, 0);
};
afterEach(() => {
  leaks.clear();
  document.activeElement = null;
  document.listeners.clear();
});

const LABELS = Object.fromEntries(M.SECTIONS.map((id) => [id, id]));
const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));

test("eleven sections: the prototype's nine, with Chat and Dictation for the app's own settings", () => {
  assert.deepEqual([...M.SECTIONS], ["general", "appearance", "agents", "chat", "voice", "dictation", "permissions", "notifications", "integrations", "hotkeys", "about"]);
  assert.ok(M.isSection("about") && !M.isSection("chats"));
});

test("search: every word must be in a row or in the section's name; no query shows everything", () => {
  const rows = [
    { section: "notifications", text: "interface sounds soft" },
    { section: "notifications", text: "quiet hours night" },
    { section: "hotkeys", text: "talk to peika shortcut" },
  ];
  assert.deepEqual(M.searchRows("", LABELS, rows).shown, [true, true, true]);
  const sound = M.searchRows("sound", LABELS, rows);
  assert.deepEqual(sound.shown, [true, false, false]);
  assert.equal(sound.counts.notifications, 1);
  assert.deepEqual(M.searchRows("hotkeys", LABELS, rows).shown, [false, false, true]);
  assert.equal(M.searchRows("zzz", LABELS, rows).any, false);
  assert.equal(M.searchRows("  ", LABELS, rows).on, false);
});

test("a combination is built the same when it is recorded and when it is pressed", () => {
  const e = { key: "t", code: "KeyT", ctrlKey: true, altKey: true, shiftKey: false, metaKey: false };
  assert.equal(K.comboOf(e), "Ctrl+Alt+T");
  assert.deepEqual(K.recordKey(e), { kind: "take", combo: "Ctrl+Alt+T" });
  assert.equal(K.comboOf({ key: " ", code: "Space", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false }), "Ctrl+Shift+Space");
  assert.equal(K.comboOf({ key: "Control", code: "ControlLeft", ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }), null);
  assert.equal(K.say("Ctrl+Alt+T"), "Ctrl Alt T");
});

test("recording: Esc stops, Backspace removes, and Ctrl K, the Win key, system keys and a bare key are refused with a reason", () => {
  const key = (k, mods = {}) => K.recordKey({ key: k, code: `Key${k.toUpperCase()}`, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
  assert.deepEqual(key("Escape"), { kind: "stop" });
  assert.deepEqual(key("Backspace"), { kind: "remove" });
  assert.equal(key("k", { ctrlKey: true }).why, "fixed");
  assert.equal(key("t", { metaKey: true }).why, "win");
  assert.equal(key("F4", { altKey: true }).why, "system");
  assert.equal(key("Enter").why, "bare");
});

test("a combination another hotkey holds is found, but not for the hotkey itself", () => {
  const have = K.hotkeysNow(undefined, HOTKEY_DEFAULTS);
  assert.equal(K.ownerOf("Ctrl+Shift+Space", have), "home");
  assert.equal(K.ownerOf("Ctrl+Shift+Space", have, "home"), null);
  assert.equal(K.ownerOf("Ctrl+Alt+9", have), null);
});

test("the soft edges come from the scroll position, and the slider keys stay inside its bounds", () => {
  assert.deepEqual(M.edgeFade(0, 1000, 400), { top: 0, bottom: 1 });
  assert.deepEqual(M.edgeFade(600, 1000, 400), { top: 1, bottom: 0 });
  assert.deepEqual(M.edgeFade(0, 300, 400), { top: 0, bottom: 0 });
  assert.equal(M.sliderValue(3, 15, 1, 0), 3);
  assert.equal(M.sliderValue(3, 15, 1, 1), 15);
  assert.equal(M.sliderKey("ArrowRight", 15, 3, 15, 1), 15);
  assert.equal(M.sliderKey("ArrowLeft", 3, 3, 15, 1), 3);
  assert.equal(M.sliderKey("Home", 9, 3, 15, 1), 3);
  assert.equal(M.sliderKey("x", 9, 3, 15, 1), null);
});

function setup() {
  const standIn = createStandIn();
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
  const bar = mountBar(root, host, { locale: "en", now: Date.now });
  return { bar, root, calls, theme: root.children[0] };
}
const classes = (node, name) => [...node.walk()].filter((e) => e.classList.contains(name));

test("Settings opens at a section, shows its rows, takes no frame or timer at rest, and leaves nothing after dispose", async () => {
  const s = setup();
  s.bar.settings.open("notifications");
  await wait(60);
  assert.equal(s.bar.settings.shown(), true);
  assert.equal(s.bar.settings.section(), "notifications");
  assert.equal(classes(s.theme, "pk-set-stage").length, 1);
  assert.ok(classes(s.theme, "pk-set-sw").length >= 6, "the switches of the cards' sources");
  assert.equal(s.bar.settings.recording(), false);
  await wait(300);
  assert.equal(s.bar.home.pending(), false);
  assert.equal(s.theme.dataset.size, "home");
  s.bar.dispose();
  await wait(120);
  leaks.assertNone("after dispose");
});

test("Agents, Voice and Integrations show the prototype's rows, and a setting this host lacks is a row that is off and says so", async () => {
  const s = setup();
  const sectionOf = (id) => {
    s.bar.settings.open(id);
    return classes(s.theme, "pk-set-sec").find((e) => !e.hidden);
  };
  const agents = sectionOf("agents");
  assert.ok(classes(agents, "pk-set-card").length >= 5, "four agents and Every agent");
  assert.ok(classes(agents, "pk-set-sw").length >= 9);
  assert.ok(classes(sectionOf("voice"), "pk-set-row").length >= 8);
  assert.ok(classes(sectionOf("integrations"), "pk-set-row").length >= 8);
  assert.equal(classes(s.theme, "pk-set-none").length, 0, "no section is replaced by one line");
  s.bar.dispose();
  // A host that keeps none of them: those rows are not shown, nothing being behind them.
  const standIn = createStandIn();
  const lacking = { ...standIn, snapshot: () => ({ ...standIn.snapshot(), prefs: { ...standIn.snapshot().prefs, settings: undefined, lists: undefined } }) };
  const root = dom.root();
  const bar = mountBar(root, lacking, { locale: "en", now: Date.now });
  bar.settings.open("general");
  const theme = root.children[0];
  const off = classes(theme, "pk-set-row").filter((e) => e.dataset.off === "true");
  assert.ok(off.length >= 5, String(off.length));
  for (const row of off) assert.equal(row.hidden, true);
  bar.dispose();
});

test("a switch asks for the pref it shows, and a fixed row has no switch", async () => {
  const s = setup();
  s.bar.settings.open("notifications");
  await wait(40);
  classes(s.theme, "pk-set-sw")[1].fire("click");
  await wait(20);
  assert.ok(s.calls.some((c) => c.type === "set-pref"), JSON.stringify(s.calls.map((c) => c.type)));
  for (const fixed of classes(s.theme, "pk-set-fixed")) assert.equal(classes(fixed, "pk-set-sw").length, 0);
  s.bar.dispose();
});

test("settings.css: every selector under .pk-look, weights 400 500 600, rem font sizes, thin scrollbars, motion only where allowed", () => {
  const raw = read(join(shellDir, "settings.css"));
  const css = stripCss(raw);
  for (const m of css.matchAll(/(?:^|\})\s*([^{}@][^{}]*)\{/g)) {
    for (const selector of m[1].split(",")) assert.ok(/^(\.pk-look|@|from|to|\d+%|\s)/.test(selector.trim()) || selector.trim() === "", selector.trim());
  }
  for (const [, weight] of css.matchAll(/font(?:-weight)?:\s*(\d{3})\b/g)) assert.ok(["400", "500", "600"].includes(weight), weight);
  for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) assert.ok(!/px/.test(m[1]), m[1]);
  assert.deepEqual(motionViolations(raw), []);
  for (const [name, body] of fadeKeyframes(raw)) assert.ok(body === null || !/transform/.test(body), `${name} is a fade`);
  assert.ok(!/infinite/.test(css));
  assert.match(css, /scrollbar-width:\s*thin/);
  assert.match(css, /forced-colors:\s*active/);
});

test("no source of Settings uses what the shell bans", () => {
  for (const file of ["settings.ts", "settings-rows.ts", "settings-sections.ts", "settings-model.ts", "settings-hotkeys.ts"]) {
    const text = read(join(shellDir, file));
    for (const banned of ["style=", "cssText", "localStorage", "requestAnimationFrame", "setInterval", "setTimeout", "innerHTML"]) assert.ok(!text.includes(banned), `${file} has ${banned}`);
  }
});

test("settings.css: the host's cards are spaced as a section's own cards are", () => {
  const css = stripCss(read(join(shellDir, "settings.css")));
  const rule = (selector) => new RegExp(`\\.pk-look ${selector.replace(".", "\\.")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  for (const line of ["display: flex", "flex-direction: column", /gap: [^;]+/.exec(rule(".pk-set-sec"))?.[0]]) {
    assert.ok(line !== undefined && rule(".pk-set-host").includes(line), `.pk-set-host lacks ${line}`);
  }
});

test("a dropdown opens under its button, on the stage whose box it is placed in, and stays inside the window", async () => {
  const s = setup();
  s.bar.settings.open("general");
  await wait(40);
  const stage = classes(s.theme, "pk-set-stage")[0];
  const pop = classes(s.theme, "pk-set-pop")[0];
  // --x and --y are the stage's coordinates, so the stage must be what holds the list.
  assert.ok(stage.children.includes(pop), "the list is a child of the stage");
  const box = (left, top, width, height) => () => ({ left, top, width, height, right: left + width, bottom: top + height });
  stage.getBoundingClientRect = box(0, 0, 1280, 800);
  const button = classes(s.theme, "pk-set-dd")[0];
  const open = (left, top, width = 240) => {
    button.getBoundingClientRect = box(left, top, width, 32);
    button.fire("click");
    const at = (name) => pop.style.getPropertyValue(name);
    const found = { x: at("--x"), y: at("--y"), up: pop.dataset.up };
    button.fire("click");
    return found;
  };
  pop.offsetWidth = 260;
  pop.offsetHeight = 200;
  assert.deepEqual(open(700, 300), { x: "700px", y: "338px", up: "false" });
  assert.deepEqual(open(1100, 700), { x: "1008px", y: "494px", up: "true" }, "kept in the window, and above when there is no room below");
  s.bar.dispose();
});

test("settings.css: a dropdown's list is as wide as its longest option, and a longer one wraps", () => {
  const css = stripCss(read(join(shellDir, "settings.css")));
  const rule = (selector) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(",").some((x) => x.trim() === `.pk-look ${selector}`)).map((m) => m[2]).join(" ");
  assert.match(rule(".pk-set-pop"), /width:\s*max-content/);
  assert.match(rule(".pk-set-pop"), /min-width:\s*var\(--w/);
  assert.match(rule(".pk-set-pop"), /max-width:/);
  assert.doesNotMatch(rule(".pk-set-pop-o"), /nowrap/);
  assert.match(rule(".pk-set-pop-list"), /overflow-y:\s*auto/);
});
