// The bar at rest in the Peika glass look (src/shell/bar-rest.ts and its
// helpers, UI-23 part c): the pill you type in, its suggestions, its menu and
// Capabilities flyout, the small form, Quiet's dot, the rim light and the one
// frame loop. Pure tables first, then the bar mounted on a fake DOM with a spy
// on `host.ask`, then the sources as text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();
const { fuzzy, pick, MAX } = await import("../src/shell/ask-list.ts");
const { menuStep } = await import("../src/shell/bar-menu.ts");
const S = await import("../src/shell/bar-small.ts");
const { rimPoint, easeLight, createRim, RIM_REACH } = await import("../src/shell/rim.ts");
const { createLoop } = await import("../src/shell/loop.ts");
const { cue, CUE_NAMES } = await import("../src/shell/cues.ts");
const { Disposer } = await import("../src/shell/dispose.ts");
const { mountBar } = await import("../src/shell/bar.ts");
// Every language is drawn below: read them all first (the app reads only the one it shows).
await (await import("../src/shell/words.ts")).loadAllWords();
const { createStandIn } = await import("../src/contract/index.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const read = (name) => readFileSync(join(shellDir, name), "utf8");
const leaks = watchLeaks();
const walk = (node) => [...node.walk()];
const byClass = (node, name) => walk(node).filter((e) => e.classList.contains(name));
const byRole = (node, role) => walk(node).filter((e) => e.getAttribute("role") === role);
const GEOMETRY = ["set-press-areas", "set-dot-places"];
const real = (calls) => calls.filter((c) => !GEOMETRY.includes(c.type));

// ================================================================== tables

test("fuzzy: word starts first, then letters in order, never across the hint; no match is null", () => {
  assert.deepEqual(fuzzy("ho", "Open Home").hits, [5, 6], "the start of a word");
  assert.ok(fuzzy("ho", "Open Home").score > fuzzy("oe", "Open Home").score, "a word start beats scattered letters");
  assert.equal(fuzzy("xyz", "Open Home"), null);
  assert.equal(fuzzy("", "Open Home"), null, "nothing typed, nothing matched");
  assert.deepEqual(fuzzy("op ho", "Open Home").hits, [0, 1, 5, 6], "each word in turn");
  assert.equal(fuzzy("HO", "open home")?.hits.length, 2, "case is ignored");
});

test("pick: at most six rows; with no match only Ask Peika stays", () => {
  const row = (label, extra = {}) => ({ group: "actions", label, complete: label, run() {}, ...extra });
  const rows = [...Array.from({ length: 9 }, (_, i) => row(`Home ${i}`)), row("Ask Peika: zz", { group: "ask", always: "peika" }), row("Ask Codex: zz", { group: "ask", always: "agent" })];
  assert.ok(pick("ho", rows).length <= MAX);
  assert.equal(MAX, 6);
  assert.deepEqual(pick("zzqq", rows).map((h) => h.row.always), ["peika"]);
});

test("menu keys: down and up wrap, Home and End jump, other keys are not the menu's", () => {
  assert.equal(menuStep("ArrowDown", 4, 5), 0);
  assert.equal(menuStep("ArrowUp", 0, 5), 4);
  assert.equal(menuStep("Home", 3, 5), 0);
  assert.equal(menuStep("End", 0, 5), 4);
  assert.equal(menuStep("a", 0, 5), null);
  assert.equal(menuStep("ArrowDown", 0, 0), null);
});

test("the forms: Quiet's dot, the small form (shrunk or hidden), a peek opens either", () => {
  const f = (patch) => S.restForm({ quiet: false, hidden: false, shrunk: false, peek: false, ...patch });
  assert.equal(f({}), "full");
  assert.equal(f({ shrunk: true }), "small");
  assert.equal(f({ hidden: true }), "small");
  assert.equal(f({ hidden: true, peek: true }), "full");
  assert.equal(f({ quiet: true }), "quiet");
  assert.equal(f({ quiet: true, peek: true }), "full");
  assert.equal(f({ quiet: true, shrunk: true }), "quiet", "Quiet wins over the shrink");
});

test("the shrink: only a full bar at rest that nobody uses, with a time set and nothing waiting", () => {
  const base = { shrinkAfter: 60, atRest: true, form: "full", hidden: false, quiet: false, menuOpen: false, suggestOpen: false, hovered: false, focusInside: false, typed: false, needsYou: false };
  assert.equal(S.mayShrink(base), true);
  for (const [key, value] of Object.entries({ shrinkAfter: 0, atRest: false, form: "small", hidden: true, quiet: true, menuOpen: true, suggestOpen: true, hovered: true, focusInside: true, typed: true, needsYou: true })) {
    assert.equal(S.mayShrink({ ...base, [key]: value }), false, key);
  }
});

test("the idle time counts from the last use: the pointer near the bar (where the rim lights) is use", () => {
  assert.equal(S.idleLeft(0, 60, 60_000), 0, "a minute with nothing: now");
  assert.equal(S.idleLeft(50_000, 60, 60_000), 50_000, "used 10 s ago: 50 s left");
  assert.ok(S.idleLeft(0, 60, 61_000) < 0);
  // The near test is the rim's: lit within its reach, dark beyond it.
  const box = { left: 0, top: 0, width: 500, height: 52 };
  assert.ok(rimPoint(box, { x: 250, y: 52 + RIM_REACH - 20 }, RIM_REACH).a > 0, "just below the bar: near");
  assert.equal(rimPoint(box, { x: 250, y: 52 + RIM_REACH + 1 }, RIM_REACH).a, 0, "past the reach: away");
  const src = read("bar-rest.ts");
  assert.match(src, /nearBar\(\{ x: e\.clientX, y: e\.clientY \}\)/, "the page's pointer counts");
  assert.match(src, /nearBar\(\{ x: r\.left \+ p\.x, y: r\.top \+ p\.y \}\)/, "Peika's cursor feed counts (the window lets clicks through)");
  assert.match(src, /if \(pointerNear\) lastUsed = deps\.now\(\)/, "a pointer resting near the bar keeps it");
});

test("the morph hands over to the form with transitions held, so the change does not play twice", () => {
  const src = read("bar-rest.ts");
  const clear = src.slice(src.indexOf("const clearMorph"), src.indexOf("function morph("));
  const order = ['tab.dataset["snap"] = "true"', 'delete tab.dataset["morph"]', "then?.()", "void tab.offsetWidth", 'delete tab.dataset["snap"]'].map((one) => clear.indexOf(one));
  assert.ok(order.every((at) => at >= 0), "each step is there");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "held, swapped, read, let go: in that order");
  assert.match(src, /clearMorph\(done\)/, "the new form comes in while transitions are held");
  assert.match(read("bar-rest.css"), /:is\(\[data-morph\], \[data-snap\]\) \*/);
});

test("wake and shrink: the frames start and end where the forms are; the variables cover the small box and the full one", () => {
  const w0 = S.wakeFrame(0);
  const w1 = S.wakeFrame(S.WAKE_MS);
  assert.equal(w0.grow, 0);
  assert.equal(w1.grow, 1);
  assert.equal(w1.words, 1);
  assert.equal(w1.twirl, 0, "the colours have stopped turning");
  assert.ok(Math.abs(w1.light) < 1e-9, "the light is out at the end");
  const s0 = S.shrinkFrame(0);
  const s1 = S.shrinkFrame(S.SHRINK_MS);
  assert.equal(s0.grow, 1);
  assert.equal(s1.grow, 0);
  const full = S.morphVars(w1, S.SMALL, S.ORB_SMALL);
  const small = S.morphVars(s1, S.SMALL, S.ORB_SMALL);
  assert.deepEqual(Object.keys(full).sort(), [...S.MORPH_VARS].sort());
  assert.equal(full["--bl"], "0.00px");
  assert.equal(small["--bl"], `${((S.FULL.w - S.SMALL.w) / 2).toFixed(2)}px`);
  assert.equal(S.smallShape(0), S.DOT, "nothing running: the dot");
  assert.equal(S.smallShape(2), S.SMALL);
});

test("the rim: the nearest point of the rim and a light that eases up fast and down slower", () => {
  const box = { left: 0, top: 0, width: 500, height: 52 };
  assert.deepEqual(rimPoint(box, { x: 250, y: -10 }, RIM_REACH).y, 0);
  assert.equal(rimPoint(box, { x: 250, y: 0 }, RIM_REACH).a, 1, "on the rim: full");
  assert.equal(rimPoint(box, { x: 250, y: -RIM_REACH }, RIM_REACH).a, 0, "at reach: out");
  const up = easeLight(0, 1, 16);
  const down = 1 - easeLight(1, 0, 16);
  assert.ok(up > down, "it comes faster than it goes");
  assert.equal(easeLight(0.999, 1, 16), 1, "it settles exactly");
});

test("the loop: the rim draws frames only while it moves, then none; dispose leaves nothing", async () => {
  const own = new Disposer();
  let now = 0;
  const loop = createLoop({ own, reduced: () => false, clock: () => (now += 16) });
  const el = dom.root();
  const rim = createRim(loop, el, () => ({ left: 0, top: 0, width: 500, height: 52 }));
  rim.aim({ x: 250, y: -10 });
  assert.equal(el.dataset.lit, "true");
  for (let i = 0; i < 200 && loop.running(); i++) await new Promise((r) => globalThis.setTimeout(r, 17));
  assert.equal(loop.running(), false, "the light is where it should be: no frame");
  assert.ok(rim.level() > 0.5);
  rim.release();
  for (let i = 0; i < 400 && loop.running(); i++) await new Promise((r) => globalThis.setTimeout(r, 17));
  assert.equal(loop.running(), false);
  assert.equal(el.dataset.lit, undefined, "out: the resting rim");
  rim.aim({ x: 250, y: -400 });
  assert.equal(loop.running(), false, "far away and dark: not even a frame");
  own.dispose();
  leaks.assertNone("the loop");
});

test("reduced motion: the light jumps and a tween ends at once", () => {
  const own = new Disposer();
  const loop = createLoop({ own, reduced: () => true });
  let last = -1;
  let done = 0;
  loop.tween(500, (v) => (last = v), undefined, () => done++);
  assert.deepEqual([last, done, loop.running()], [1, 1, false]);
  own.dispose();
});

test("cues are named and make no sound yet", () => {
  assert.ok(CUE_NAMES.includes("open") && CUE_NAMES.includes("send"));
  for (const name of CUE_NAMES) assert.equal(cue(name), undefined);
});

// ================================================================= mounted

function setup({ locale = "en", patch } = {}) {
  const standIn = createStandIn();
  const calls = [];
  const listeners = [];
  const host = {
    version: standIn.version,
    snapshot: () => ({ ...standIn.snapshot(), ...(patch ?? {}) }),
    subscribe: (l) => {
      listeners.push(l);
      return standIn.subscribe(l);
    },
    ask: (r) => {
      calls.push(r);
      return standIn.ask(r);
    },
    find: (q) => standIn.find(q),
    streams: standIn.streams,
  };
  const root = dom.root();
  const bar = mountBar(root, host, { locale, onHome() {} });
  const theme = root.children[0];
  const input = byClass(theme, "pk-rest-ask")[0];
  input.value = "";
  const type = (text) => {
    input.focus();
    input.fire("focus");
    input.value = text;
    input.fire("input");
  };
  const key = (k, init = {}) => input.fire("keydown", { key: k, ...init });
  /** The snapshot changed (`patch` was written to). */
  const tell = () => listeners.forEach((l) => l());
  return { standIn, calls, bar, theme, input, type, key, tell };
}

test("at rest: the pill you type in, Ask Peika anything, Ctrl K; mounting asks nothing", () => {
  const s = setup();
  assert.equal(s.input.placeholder, "Ask Peika anything");
  assert.equal(s.input.getAttribute("role"), "combobox");
  assert.equal(byClass(s.theme, "pk-rest-ck")[0].textContent, "Ctrl K");
  assert.equal(byClass(s.theme, "pk-rest-bar")[0].dataset.form, "full");
  assert.deepEqual(real(s.calls), []);
  s.bar.dispose();
});

test("suggestions: typing opens the listbox, the keys move the row, Enter on nothing sends nothing, Enter with words runs one row", () => {
  const s = setup();
  s.type("ho");
  const list = byRole(s.theme, "listbox")[0];
  assert.equal(s.input.getAttribute("aria-expanded"), "true");
  const options = byRole(list, "option");
  assert.ok(options.length >= 2);
  assert.equal(s.input.getAttribute("aria-activedescendant"), options[0].id);
  s.key("ArrowDown");
  assert.equal(s.input.getAttribute("aria-activedescendant"), options[1].id);
  s.key("ArrowUp");
  assert.equal(s.input.getAttribute("aria-activedescendant"), options[0].id);
  assert.deepEqual(real(s.calls), [], "typing and moving ask nothing");
  s.input.value = "  ";
  s.input.fire("input");
  s.key("Enter");
  assert.deepEqual(real(s.calls), [], "Enter on nothing sends nothing");
  s.type("why is the build slow");
  const rows = byRole(byRole(s.theme, "listbox")[0], "option");
  assert.equal(rows.length, 1, "no match: only Ask Peika");
  s.key("Enter");
  assert.deepEqual(real(s.calls), [{ type: "send-words", text: "why is the build slow", to: { kind: "peika" } }]);
  assert.equal(s.input.value, "", "the field is empty again");
  s.bar.dispose();
});

test("Esc clears the words first, then lets go of the field", () => {
  const s = setup();
  s.type("tea");
  s.key("Escape");
  assert.equal(s.input.value, "");
  assert.equal(document.activeElement, s.input);
  s.key("Escape");
  assert.notEqual(document.activeElement, s.input);
  assert.deepEqual(real(s.calls), []);
  s.bar.dispose();
});

test("the menu: ··· opens it; Quiet asks set-quiet once, Hide asks hide-for 60 once; the flyout lists the three capabilities", () => {
  const s = setup();
  const more = byClass(s.theme, "pk-rest-more")[0];
  more.fire("click", { detail: 0 });
  const menu = byRole(s.theme, "menu")[0];
  assert.equal(more.getAttribute("aria-expanded"), "true");
  const items = walk(menu).filter((e) => (e.getAttribute("role") ?? "").startsWith("menuitem"));
  assert.equal(items.length, 5, "Quiet, Capabilities, Open Home, Settings, Hide");
  byClass(menu, "pk-menu-caps")[0].fire("click");
  const fly = byClass(s.theme, "pk-fly")[0];
  assert.equal(fly.dataset.on, "true");
  assert.equal(byRole(fly, "switch").length, 3);
  assert.deepEqual(real(s.calls), [], "opening asks nothing");
  items[0].fire("click");
  assert.deepEqual(real(s.calls), [{ type: "set-quiet", on: true }]);
  more.fire("click", { detail: 0 });
  const again = walk(byRole(s.theme, "menu")[0]).filter((e) => (e.getAttribute("role") ?? "").startsWith("menuitem"));
  again[4].fire("click");
  assert.deepEqual(real(s.calls).at(-1), { type: "hide-for", minutes: 60 });
  assert.equal(real(s.calls).length, 2);
  s.bar.dispose();
});

test("the small form: shrinking keeps the orb as a button that wakes it; Quiet's dot when Quiet is on", () => {
  // Nothing waits for a click (a request never lets it shrink).
  const s = setup({ patch: { requests: [] } });
  s.bar.rest.shrinkNow();
  const tab = byClass(s.theme, "pk-rest-bar")[0];
  // A fake page has no frames in step: the shrink ends on its timer.
  return new Promise((resolve) => globalThis.setTimeout(resolve, 900)).then(() => {
    assert.equal(s.bar.rest.form(), "small");
    assert.equal(tab.dataset.form, "small");
    const dot = byClass(tab, "pk-rest-dot")[0];
    assert.equal(dot.getAttribute("aria-label"), "Show the bar");
    dot.fire("click");
    assert.equal(s.bar.rest.form(), "full");
    assert.deepEqual(real(s.calls), [], "waking asks nothing");
    s.bar.dispose();
    const q = setup({ patch: { requests: [], quick: { ...createStandIn().snapshot().quick, quiet: true } } });
    assert.equal(q.bar.rest.form(), "quiet");
    assert.equal(byClass(q.theme, "pk-rest-quiet")[0].dataset.on, "true");
    q.bar.dispose();
  });
});

const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const quietSnap = (quiet) => ({ ...createStandIn().snapshot().quick, quiet });

test("Quiet from the menu: the bar and the menu stay while the pointer is on the menu, and fold once it leaves", async () => {
  const patch = { requests: [], quick: quietSnap(false) };
  const s = setup({ patch });
  const tab = byClass(s.theme, "pk-rest-bar")[0];
  const menu = byClass(s.theme, "pk-menu")[0];
  const dot = byClass(s.theme, "pk-rest-quiet")[0];
  tab.fire("pointerenter");
  byClass(s.theme, "pk-rest-more")[0].fire("click", { detail: 1 });
  tab.fire("pointerleave");
  menu.fire("pointerenter");
  patch.quick = quietSnap(true);
  s.tell();
  await wait(700);
  assert.equal(s.bar.rest.form(), "full", "held by the pointer on the menu");
  assert.equal(menu.dataset.on, "true");
  // Over the gap to the flyout and on it: still in use.
  const fly = byClass(s.theme, "pk-fly")[0];
  menu.fire("pointerleave");
  fly.fire("pointerenter");
  await wait(700);
  assert.equal(s.bar.rest.form(), "full", "held by the pointer on the flyout");
  fly.fire("pointerleave");
  await wait(600);
  assert.equal(s.bar.rest.form(), "quiet");
  assert.equal(menu.dataset.on, undefined, "the menu goes with the bar");
  await wait(700);
  assert.equal(tab.dataset.form, "gone");
  assert.equal(tab.dataset.morph, undefined);
  assert.equal(dot.dataset.on, "true");
  assert.equal(s.bar.rest.pending(), false, "nothing runs once it is folded");
  s.bar.dispose();
});

test("Quiet folds the bar into its dot and back by the morph; the dot shows only where the morph ends", async () => {
  const patch = { requests: [], quick: quietSnap(false) };
  const s = setup({ patch });
  const tab = byClass(s.theme, "pk-rest-bar")[0];
  const dot = byClass(s.theme, "pk-rest-quiet")[0];
  patch.quick = quietSnap(true);
  s.tell();
  assert.equal(s.bar.rest.form(), "quiet");
  assert.deepEqual([tab.dataset.morph, dot.dataset.on], ["shrink", undefined], "the bar draws in; no second dot over it");
  await wait(200);
  // Turned back midway.
  patch.quick = quietSnap(false);
  s.tell();
  assert.deepEqual([s.bar.rest.form(), tab.dataset.form, tab.dataset.morph], ["full", "full", "wake"]);
  await wait(1100); // The bar, then the dog over its edge.
  assert.deepEqual([tab.dataset.morph, dot.dataset.on, s.bar.rest.pending()], [undefined, undefined, false]);
  s.bar.dispose();
});

test("a morph turned back starts from the moment on show and ends where it should", () => {
  const from = S.shrinkFrame(200);
  const end = S.wakeFrame(S.WAKE_MS);
  assert.deepEqual(S.turnBack(from, end, 0), from);
  assert.deepEqual(S.turnBack(from, end, 1), end);
  assert.ok(S.turnBack(from, end, 0.5).grow > from.grow);
});

test("an agent's question at rest: the chip says who waits; the bar has no warm edge and the dog does not ask for attention", () => {
  // No request: only the sample's two questions (Claude Code's and Codex's) wait.
  const s = setup({ patch: { requests: [] } });
  assert.ok(createStandIn().snapshot().questions.questions.length >= 2);
  const tab = byClass(s.theme, "pk-rest-bar")[0];
  assert.equal(byClass(tab, "pk-orb-edge").length, 0, "no warm edge on the bar at rest");
  const chip = byClass(s.theme, "pk-rest-chip")[0];
  assert.equal(chip.dataset.warn, "true", "the chip says something waits");
  assert.match(chip.textContent, /Claude Code needs you/);
  assert.notEqual(byClass(tab, "pk-dog")[0].dataset.mood, "attend", "only a request makes him ask for attention");
  s.bar.dispose();
});

test("in French the bar is French", () => {
  const s = setup({ locale: "fr" });
  assert.notEqual(s.input.placeholder, "Ask Peika anything");
  s.bar.dispose();
});

test("mount, type, open the menu and the flyout, dispose: nothing is left", () => {
  const s = setup();
  s.type("ho");
  s.key("ArrowDown");
  byClass(s.theme, "pk-rest-more")[0].fire("click", { detail: 0 });
  byClass(s.theme, "pk-menu-caps")[0].fire("click");
  s.bar.dispose();
  s.bar.dispose();
  leaks.assertNone("after dispose");
  assert.equal([...document.listeners.values()].flat().length, 0);
});

// ================================================================ sources

test("the new files: no timer, frame, markup or storage by name; style only through custom properties; no backdrop blur", () => {
  const files = ["bar-rest.ts", "bar-menu.ts", "bar-small.ts", "ask-list.ts", "caps.ts", "rim.ts", "loop.ts", "tip.ts", "cues.ts", "rest-icons.ts"];
  for (const file of files) {
    const src = read(file).replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const banned of ["requestAnimationFrame", "setTimeout", "setInterval", "innerHTML", "outerHTML", "cssText", "localStorage", "sessionStorage", "fetch(", "style=", "eval("]) {
      assert.ok(!src.includes(banned), `${file} uses ${banned}`);
    }
    for (const m of src.matchAll(/style\.setProperty\(\s*"([^"]+)"/g)) assert.ok(m[1].startsWith("--"), `${file} sets ${m[1]}`);
    assert.ok(!/style\.(?!setProperty|removeProperty)[a-zA-Z]+\s*=/.test(src), `${file} writes a style property`);
  }
  const css = read("bar-rest.css");
  assert.ok(!/backdrop-filter/.test(css));
  assert.ok(/@media \(forced-colors: active\)/.test(css));
  assert.ok(!/font-size\s*:\s*[\d.]+px/.test(css), "text sizes in rem");
  for (const m of css.matchAll(/transition\s*:/g)) {
    const before = css.slice(0, m.index);
    const rule = before.slice(before.lastIndexOf("}") + 1);
    assert.ok(/data-motion|prefers-reduced-motion|data-morph/.test(rule) || /@media \(prefers-reduced-motion/.test(before.slice(before.lastIndexOf("@media"))), `a transition outside the motion rules: ${rule.trim().slice(0, 60)}`);
  }
});

test("the rows: an agent is offered words only when Peika can write to it; New chat only after an answer, and each is one ask", async () => {
  const { rowsFor } = await import("../src/shell/ask-list.ts");
  const { BAR_TEXT } = await import("../src/shell/bar-text.ts");
  const snap = createStandIn().snapshot();
  const asked = [];
  const act = { ask: async (request) => (asked.push(request), { ok: true }), openHome() {}, openSettings() {}, done() {} };
  const rows = (patch) => rowsFor({ ...snap, ...patch }, "hello", BAR_TEXT.rest, act);
  const working = { id: "w", title: "web", agent: { id: "claude-code", name: "Claude Code", color: "#D97757" }, state: "working" };
  const agent = (patch) => rows({ sessions: [working], ...patch }).some((row) => row.always === "agent");
  assert.equal(agent({ details: { feed: { state: "live" }, items: [] } }), true);
  assert.equal(agent({ details: { feed: { state: "live" }, items: [{ sessionId: "w", send: { ok: false } }] } }), false);
  assert.equal(agent({ details: { feed: { state: "unavailable" }, items: [] } }), false);
  assert.equal(rows({ answer: null }).some((row) => row.label === "New chat"), false);
  rows({ answer: { id: "a", question: "q", text: "t" } }).find((row) => row.label === "New chat").run();
  assert.deepEqual(asked, [{ type: "new-chat" }]);
});

test("a click outside Peika lets go of the box: the bar no longer looks typed in", () => {
  const blurs = [];
  const before = globalThis.addEventListener;
  globalThis.addEventListener = (type, fn) => {
    if (type === "blur") blurs.push(fn);
  };
  try {
    const s = setup();
    const bar = byClass(s.theme, "pk-rest-bar")[0];
    s.type("");
    assert.equal(bar.dataset.asking, "true");
    // As in the app: the box hears its blur as the window loses the keyboard, but stays the active element.
    document.hasFocus = () => false;
    s.input.fire("blur");
    for (const fn of blurs) fn({ type: "blur" });
    delete document.hasFocus;
    assert.notEqual(document.activeElement, s.input);
    assert.equal(bar.dataset.asking, "false");
    s.bar.dispose();
  } finally {
    globalThis.addEventListener = before;
  }
});
