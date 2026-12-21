// Listening, Thinking and Done in the theme shell (src/shell/bar-voice*.ts,
// bar-thinking.ts, bar-done.ts, bar-voice.css): the pure model, then the box
// mounted in the bar over the stand-in with a spy on `host.ask`, then the
// sources and the CSS as text. A fake DOM, `watchLeaks`, real (short) time.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { motionViolations } from "./motion-css.mjs";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();
const M = await import("../src/shell/bar-voice-model.ts");
const { mountBar } = await import("../src/shell/bar.ts");
const { createStandIn, ours, outside, yes, MAX_ANSWER } = await import("../src/contract/index.ts");
const { shellWords } = await import("../src/shell/words.ts");
// Every language is drawn below: read them all first (the app reads only the one it shows).
await (await import("../src/shell/words.ts")).loadAllWords();
const { BAR_TEXT } = await import("../src/shell/bar-text.ts");
const { LOCALES } = await import("../src/shell/locale.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const read = (file) => readFileSync(join(shellDir, file), "utf8");
const leaks = watchLeaks();

afterEach(() => {
  leaks.clear();
  document.activeElement = null;
  document.listeners.clear();
});

const walk = (node) => [...node.walk()];
const byClass = (node, name) => walk(node).filter((e) => e.classList.contains(name));
const byText = (node, text, tag = "BUTTON") => walk(node).find((e) => e.tagName === tag && e.textContent === text);
const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const flush = () => new Promise((resolve) => setImmediate(resolve));
const GEOMETRY = ["set-press-areas", "set-dot-places"];
const real = (calls) => calls.filter((call) => !GEOMETRY.includes(call.type));
const LIVE = { state: "live" };
const SAMPLE = createStandIn().snapshot();

// ============================================================ the model

const voice = (patch = {}) => ({ ...SAMPLE.voice, feed: LIVE, state: "idle", sending: null, heard: null, ...patch });
const turn = (patch = {}) => ({ ...SAMPLE.turn, feed: LIVE, id: null, ...patch });
const local = { missed: false, folded: null };

test("askFace: listening first, then nothing heard, then the turn, then a voice that thinks; a folded Done stays folded", () => {
  const answer = { line: ours("Done."), text: ours("ok"), undo: null, timerId: null };
  assert.deepEqual(M.askFace({ voice: voice(), turn: turn() }, local), { face: "rest", foot: "listen" });
  assert.deepEqual(M.askFace({ voice: voice({ state: "listening" }), turn: turn({ id: "t", answer }) }, local), { face: "listening", foot: "listen" }, "a new ask over an old answer");
  assert.deepEqual(M.askFace({ voice: voice({ state: "listening", sending: { since: 1, until: 2 } }), turn: turn() }, local).foot, "send");
  assert.deepEqual(M.askFace({ voice: voice(), turn: turn() }, { ...local, missed: true }), { face: "listening", foot: "miss" });
  assert.equal(M.askFace({ voice: voice(), turn: turn({ id: "t" }) }, local).face, "thinking");
  assert.equal(M.askFace({ voice: voice(), turn: turn({ id: "t", answer }) }, local).face, "done");
  assert.equal(M.askFace({ voice: voice(), turn: turn({ id: "t", answer }) }, { ...local, folded: "t" }).face, "rest");
  assert.equal(M.askFace({ voice: voice({ state: "thinking" }), turn: turn() }, local).face, "thinking");
  assert.equal(M.askFace({ voice: voice(), turn: { ...turn({ id: "t" }), feed: { state: "unavailable", words: ours("x") } } }, local).face, "rest");
});

test("the words: the last ones stay pale until the end confirms them; a word that joins keeps the start", () => {
  const runs = M.wordRuns("set a timer for twenty minutes please", false);
  assert.deepEqual(runs.map((r) => r.firm), [true, true, true, false, false, false, false]);
  assert.equal(runs.map((r) => r.text).join(" "), "set a timer for twenty minutes please");
  assert.ok(M.wordRuns("set a timer for twenty minutes please", true).every((r) => r.firm), "final: all firm");
  assert.deepEqual(M.wordRuns("two words", false).map((r) => r.firm), [false, false]);
  assert.equal(M.sameStart(["a", "b", "c"], ["a", "b", "x", "y"]), 2);
  assert.deepEqual(M.splitWords("  one   two\tthree "), ["one", "two", "three"]);
});

test("the steps: the last four, in the contract's order, never resorted; each state has its look", () => {
  const steps = ["a", "b", "c", "d", "e", "f"].map((id, at) => ({ id, label: ours(id), state: at < 4 ? "done" : at === 4 ? "working" : "waiting" }));
  assert.deepEqual(M.shownSteps(steps).map((s) => s.id), ["c", "d", "e", "f"]);
  assert.deepEqual(M.shownSteps(steps.slice(0, 2)).map((s) => s.id), ["a", "b"]);
  assert.deepEqual(["waiting", "working", "done", "failed", "unknown"].map((state) => M.stepLook({ id: "x", label: ours("x"), state })), ["wait", "work", "done", "failed", "wait"]);
});

test("the pause: its ring follows the voice's since and until, never past its ends", () => {
  const s = { since: 1000, until: 2500 };
  assert.equal(M.sendLeft(s, 1000), 1);
  assert.equal(M.sendLeft(s, 1750), 0.5);
  assert.equal(M.sendLeft(s, 4000), 0);
  assert.equal(M.sendLeft(s, 0), 1);
  assert.equal(M.sendLeft({ since: 5, until: 5 }, 5), 0);
});

test("the wave: bars even on both sides, the voice now in the middle, flowing outwards without a jump; dots when it is quiet", () => {
  const reach = (d) => [...d.matchAll(/v([\d.]+)/g)].map((m) => Number(m[1]));
  const n = 2 * M.WAVE.half + 1;
  const past = Array.from({ length: M.WAVE.half + 1 }, (_, at) => (at % 5) / 5);
  const bars = reach(M.wavePath(past, 0.9, 0.4));
  assert.equal(bars.length, n);
  assert.deepEqual(bars, [...bars].reverse(), "the same on both sides of the middle");
  assert.ok(reach(M.wavePath([], 0, 0)).every((one) => one < 0.1), "no voice: dots");
  assert.ok(reach(M.wavePath(past.map(() => 9), 9, 0)).every((one) => one <= 2 * M.WAVE.amp), "never past its height");
  // The end of one step is the start of the next.
  assert.deepEqual(reach(M.wavePath(past, 0.9, 1)), reach(M.wavePath([0.9, ...past.slice(0, -1)], 0.9, 0)));
  assert.ok(M.follow(0, 1, 16, 50, 200) > 0 && M.follow(1, 0, 16, 50, 200) < 1, "eases");
  assert.ok(M.follow(0, 1, 1000, 50, 200) === 1, "never overshoots");
});

test("the bar is there the moment the box has folded onto it: only leaving waits for a fade", () => {
  const css = readFileSync(new URL("../src/shell/bar-rest.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const rule = css.match(/\[data-motion="full"\] \.pk-rest-bar \{([^}]*)\}/)[1];
  assert.match(rule, /visibility 0s;/);
});

test("the box grows a line at a time with what is heard, up to a limit", () => {
  assert.deepEqual([0, 1, 2, 3].map(M.heardHeight), [124, 124, 140, 166]);
  assert.equal(M.heardHeight(M.HEARD_LINES + 5), M.heardHeight(M.HEARD_LINES));
  assert.equal(M.BOX.listening[1], M.heardHeight(1));
});

test("the fold: held stands still, resumed runs on from where it stood; the line never says 0", () => {
  let f = M.foldStart(6000, 0, false);
  assert.equal(M.foldLeft(f, 2000), 4000);
  f = M.foldHold(f, 2000);
  assert.equal(M.foldLeft(f, 9000), 4000, "held");
  f = M.foldResume(f, 9000);
  assert.equal(M.foldLeft(f, 10000), 3000);
  assert.equal(M.foldSeconds(f, 12999), 1);
  assert.equal(M.foldSeconds(f, 20000), 1);
  assert.equal(M.foldScale(M.foldStart(6000, 0, false), 0), M.FOLD_FROM / M.FOLD_TRACK);
  assert.equal(M.foldScale(M.foldStart(6000, 0, false), 6000), 1);
  assert.equal(M.foldLeft(M.foldStart(6000, 0, true), 99999), 6000, "a fold that starts under the pointer waits");
  assert.equal(M.shortQuestion("What changed in the summer site today?"), "What changed in the summer site t…");
  assert.equal(M.shortQuestion("  short  "), "short");
});

// ============================================================ mounted

function setup({ locale = "en", now } = {}) {
  const standIn = createStandIn({ turns: true, ...(now ? { now } : {}) });
  const calls = [];
  const host = {
    version: standIn.version,
    snapshot: () => standIn.snapshot(),
    subscribe: (listener) => standIn.subscribe(listener),
    ask: (request) => {
      calls.push(request);
      return standIn.ask(request);
    },
    find: (query) => standIn.find(query),
    streams: standIn.streams,
  };
  const root = dom.root();
  const talks = [];
  const bar = mountBar(root, host, { locale, onHome: () => {}, onTalk: () => talks.push(1) });
  const theme = root.children[0];
  const box = () => byClass(theme, "pk-ask")[0];
  const face = () => box()?.dataset["face"] ?? "gone";
  const key = (k, init = {}) => document.fire("keydown", { key: k, ...init });
  return { root, theme, bar, standIn, controls: standIn.controls, calls, box, face, key, talks };
}

const ANSWER = (patch = {}) => ({
  id: "t-1",
  said: { text: outside("What changed in the summer site today?"), by: "typed" },
  steps: [{ id: "a", label: ours("Read it"), state: "done" }],
  goesTo: { kind: "here" },
  answer: { line: ours("Here's what I found."), text: outside("Three pages changed."), undo: null, timerId: null },
  stop: yes,
  ...patch,
});

test("listening: the words as they come, nothing is sent while it listens, by time, or on its own", async () => {
  const s = setup();
  assert.equal(s.box(), undefined, "no box at rest");
  s.controls.setVoice("listening", "Set a timer for twenty minutes and remind me");
  await flush();
  assert.equal(s.face(), "listening");
  assert.equal(s.theme.dataset["voice"], "on");
  assert.ok(s.box().textContent.includes("Set a timer for twenty minutes"));
  assert.ok(s.box().textContent.includes("Listening"));
  await wait(60);
  assert.deepEqual(real(s.calls), [], "nothing sent by listening or by time");
  s.bar.dispose();
});

test("the pause: Send now and Enter send one voice-send; Cancel and Esc stop the voice; nothing else does", async () => {
  const s = setup();
  s.controls.setVoice("listening", "Set a timer", { final: true, sending: { since: Date.now(), until: Date.now() + 60_000 } });
  await flush();
  assert.equal(s.box().dataset["foot"], "send");
  assert.ok(s.box().textContent.includes("Sending in a moment"));
  assert.deepEqual(real(s.calls), []);
  s.key("Enter");
  assert.deepEqual(real(s.calls), [{ type: "voice-send" }]);
  s.calls.length = 0;
  s.controls.setVoice("listening", "Set a timer", { final: true, sending: { since: Date.now(), until: Date.now() + 60_000 } });
  await flush();
  byText(s.box(), "Send now").fire("click");
  assert.deepEqual(real(s.calls), [{ type: "voice-send" }]);
  s.calls.length = 0;
  s.controls.setVoice("listening", "Set a timer", { final: true, sending: { since: Date.now(), until: Date.now() + 60_000 } });
  await flush();
  s.key("Escape");
  assert.deepEqual(real(s.calls), [{ type: "voice-stop" }]);
  s.bar.dispose();
});

test("heard nothing: says so, Try again listens again (V too), nothing is asked", async () => {
  const s = setup();
  s.controls.setVoice("listening");
  await flush();
  s.controls.setVoice("idle", undefined, { heard: "" });
  s.controls.setVoice("idle", undefined, { heard: "nothing" });
  await flush();
  assert.equal(s.box().dataset["foot"], "miss");
  assert.ok(s.box().textContent.includes("I didn’t catch that"));
  walk(s.box()).find((e) => e.tagName === "BUTTON" && e.textContent.startsWith("Try again")).fire("click");
  assert.equal(s.talks.length, 1);
  assert.deepEqual(real(s.calls).filter((c) => c.type !== "voice-stop"), []);
  s.bar.dispose();
});

test("thinking: the steps in the contract's order with their looks; Stop is one stop-turn; where it goes is said", async () => {
  const s = setup();
  s.controls.setTurn({ ...ANSWER(), answer: null, steps: [
    { id: "a", label: ours("Heard you"), state: "done" },
    { id: "b", label: ours("Starting the timer"), state: "working" },
    { id: "c", label: ours("A reminder"), state: "waiting" },
  ], goesTo: { kind: "agent", id: "claude-code", name: outside("Claude Code") } });
  await flush();
  assert.equal(s.face(), "thinking");
  const rows = byClass(s.box(), "pk-step");
  assert.deepEqual(rows.map((r) => r.dataset["look"]), ["done", "work", "wait"]);
  assert.deepEqual(rows.map((r) => r.textContent), ["Heard you", "Starting the timer", "A reminder"]);
  assert.ok(s.box().textContent.includes("Sending to Claude Code"));
  assert.ok(s.box().textContent.includes("You typed"));
  // A step that finishes keeps its row; the order never jumps.
  const first = rows[0];
  s.controls.setTurn({ ...ANSWER(), answer: null, steps: [
    { id: "a", label: ours("Heard you"), state: "done" },
    { id: "b", label: ours("Starting the timer"), state: "done" },
    { id: "c", label: ours("A reminder"), state: "working" },
  ] });
  await flush();
  const again = byClass(s.box(), "pk-step");
  assert.equal(again[0], first, "the same row");
  assert.deepEqual(again.map((r) => r.dataset["look"]), ["done", "done", "work"]);
  assert.deepEqual(real(s.calls), []);
  s.key("Escape");
  assert.deepEqual(real(s.calls), [{ type: "stop-turn" }]);
  s.bar.dispose();
});

test("done: Undo is one undo with its id; Copy writes the answer on the click only; a long answer is bounded", async () => {
  const written = [];
  const had = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText: (text) => (written.push(text), Promise.resolve()) } }, configurable: true });
  try {
    const s = setup();
    s.controls.setTurn(ANSWER({ answer: { line: ours("Done."), text: outside("x".repeat(MAX_ANSWER + 300)), undo: "h-1", timerId: null } }));
    await flush();
    assert.equal(s.face(), "done");
    assert.deepEqual(written, [], "nothing copied by showing it");
    byText(s.box(), "Undo").fire("click");
    assert.deepEqual(real(s.calls), [{ type: "undo", entryId: "h-1" }]);
    byText(s.box(), "Copy").fire("click");
    await flush();
    assert.equal(written.length, 1);
    const now = s.standIn.snapshot().turn.answer;
    assert.equal(written[0], now.text.text, "the answer as the snapshot has it (the contract bounds it), without Peika's own line");
    assert.ok(byText(s.box(), "Copied"), "says Copied");
    s.controls.setTurn(ANSWER());
    await flush();
    assert.equal(byText(s.box(), "Undo").hidden, true, "no Undo without an id");
    s.bar.dispose();
    leaks.assertNone("after dispose");
  } finally {
    if (had) Object.defineProperty(globalThis, "navigator", had);
    else delete globalThis.navigator;
  }
});

test("done: the question is the quiet line and the answer the card's; Close and Esc each close it, and ask nothing", async () => {
  const s = setup();
  for (const [at, close] of [() => byClass(s.box(), "pk-done-close")[0].fire("click"), () => s.key("Escape")].entries()) {
    s.controls.setTurn(ANSWER({ id: `t-close-${at}` }));
    await flush();
    assert.equal(s.face(), "done");
    const one = (name) => byClass(s.box(), name)[0];
    assert.equal(one("pk-done-asked").textContent, "You typedWhat changed in the summer site today?");
    assert.equal(one("pk-done-who").textContent, "Here's what I found.");
    assert.equal(one("pk-done-sub").textContent, "Three pages changed.");
    assert.equal(one("pk-done-head").hidden, true);
    assert.equal(one("pk-done-close").textContent, "CloseEsc", "the key is on the button");
    close();
    // The box folds in 340 ms; a busy machine draws it late. Left alone the answer stays 6 s.
    for (const end = Date.now() + 2500; s.box() !== undefined && Date.now() < end; ) await wait(50);
    assert.equal(s.box(), undefined, "gone at once, not after its own six seconds");
  }
  assert.deepEqual(real(s.calls), []);
  // Only Peika's line: it is the answer. Nothing asked: it is the first line.
  s.controls.setTurn(ANSWER({ id: "t-line", answer: { line: ours("Done."), text: outside(""), undo: null, timerId: null } }));
  await flush();
  assert.deepEqual([byClass(s.box(), "pk-done-who")[0].hidden, byClass(s.box(), "pk-done-sub")[0].textContent], [true, "Done."]);
  s.controls.setTurn(ANSWER({ id: "t-failed", steps: [{ id: "a", label: ours("Read it"), state: "failed" }] }));
  await flush();
  assert.equal(byClass(s.box(), "pk-done")[0].dataset["failed"], "true");
  s.bar.dispose();
});

test("done: a long answer grows the box by whole lines, draws its Markdown as text, scrolls by keyboard and stays long enough to read", async () => {
  assert.equal(M.moreFor("Yes."), 0);
  assert.equal(M.moreFor("a\nb"), 2 * M.LINE_PX);
  assert.equal(M.moreFor("word ".repeat(2000)), M.MORE_LINES * M.LINE_PX);
  assert.equal(M.foldFor(6, "Yes."), 6);
  assert.equal(M.foldFor(6, "word ".repeat(80)), 23);
  assert.equal(M.foldFor(6, "word ".repeat(2000)), 60);
  const s = setup();
  s.controls.setTurn(ANSWER({ answer: { line: ours("Claude Code answered"), text: outside(`**Two** things:\n- <img src=x>\n- ${"word ".repeat(60)}`), undo: null, timerId: null } }));
  await flush();
  const sub = byClass(s.box(), "pk-done-sub")[0];
  assert.equal(byClass(s.box(), "pk-done")[0].dataset["long"], "true");
  assert.notEqual(s.box().parentNode.style.getPropertyValue("--pk-more"), "0px");
  assert.equal(sub.tabIndex, 0);
  assert.ok(sub.textContent.includes("<img src=x>") && !sub.textContent.includes("**"), "text only");
  s.controls.setTurn(ANSWER({ id: "t-short" }));
  await flush();
  assert.equal(s.box().parentNode.style.getPropertyValue("--pk-more"), "0px");
  s.bar.dispose();
});

test("done folds after fold-after with one timeout; a hover holds it and letting go resumes; then no frame and no timer", async () => {
  const s = setup();
  await flush();
  // What the bar keeps at rest before any ask (its own start-up), to compare with after the fold.
  const base = leaks.counts();
  await s.standIn.ask({ type: "set-pref", pref: "foldAfter", value: 3 });
  s.controls.setTurn(ANSWER());
  await flush();
  assert.equal(s.face(), "done");
  assert.ok(s.box().textContent.includes("Folds away in 3 s"));
  assert.equal(leaks.counts().intervals, base.intervals + 1, "the one ticker, for the line");
  s.box().fire("pointerenter");
  assert.equal(byClass(s.box(), "pk-done")[0].dataset["held"], "true");
  await wait(3200);
  assert.equal(s.face(), "done", "held while the pointer is over it");
  s.box().fire("pointerleave");
  await wait(3600);
  assert.notEqual(s.face(), "done");
  await wait(400);
  assert.equal(s.box(), undefined, "gone");
  assert.equal(s.theme.dataset["voice"], undefined);
  assert.deepEqual(leaks.counts(), base, "nothing more waits at rest than before the ask");
  assert.deepEqual(real(s.calls).filter((c) => c.type !== "set-pref"), [], "the fold asks nothing");
  s.bar.dispose();
});

test("dispose in the middle of every face leaves nothing", async () => {
  for (const go of [
    (c) => c.setVoice("listening", "Set a timer"),
    (c) => c.setVoice("listening", "Set a timer", { final: true, sending: { since: Date.now(), until: Date.now() + 9000 } }),
    (c) => c.setTurn({ ...ANSWER(), answer: null, steps: [{ id: "a", label: ours("Working"), state: "working" }] }),
    (c) => c.setTurn(ANSWER()),
    (c) => c.playTurn("oven"),
  ]) {
    const s = setup();
    go(s.controls);
    await flush();
    await wait(40);
    s.bar.dispose();
    s.standIn.dispose?.();
    leaks.clear();
  }
  // The stand-in's own script timers are the stand-in's; the theme's are checked here.
  const s = setup();
  s.controls.setTurn(ANSWER());
  await flush();
  s.bar.dispose();
  leaks.assertNone("the theme");
});

test("ten languages: the ask's words are translated, French says tu", () => {
  assert.equal(LOCALES.length, 10);
  for (const locale of LOCALES) {
    const v = shellWords(locale).bar.voice;
    for (const [name, english] of Object.entries(BAR_TEXT.voice)) {
      assert.equal(typeof v[name], "string", `${locale} ${name}`);
      assert.ok(v[name].length > 0);
      // Placeholders survive the translation.
      for (const hole of english.match(/\{\w+\}/g) ?? []) assert.ok(v[name].includes(hole), `${locale} ${name} keeps ${hole}`);
      if (locale !== "en" && english.length > 3) assert.notEqual(v[name], english, `${locale} ${name} is translated`);
    }
  }
  const fr = shellWords("fr").bar.voice;
  assert.ok(!/\bvous\b|\bDites\b/.test(Object.values(fr).join(" ")), "tu, not vous");
});

// ============================================================ sources and CSS

const FILES = ["bar-voice.ts", "bar-voice-model.ts", "bar-voice-draw.ts", "bar-thinking.ts", "bar-done.ts"];

test("the sources: no timer or frame by name, no markup, no storage, no style attribute; the model is pure", () => {
  for (const file of FILES) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const banned of ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "outerHTML", "insertAdjacentHTML", "cssText", "localStorage", "sessionStorage", "fetch(", "style=", ".interval("]) {
      assert.ok(!code.includes(banned), `${file} has ${banned}`);
    }
    for (const m of code.matchAll(/\.style\.(\w+)/g)) assert.ok(["setProperty", "removeProperty"].includes(m[1]), `${file} sets style.${m[1]}`);
    for (const m of code.matchAll(/setProperty\(\s*"([^"]+)"/g)) assert.ok(m[1].startsWith("--pk-"), `${file} sets ${m[1]}`);
    assert.ok(!/copy-answer/.test(code), `${file} asks copy-answer`);
  }
  const model = read("bar-voice-model.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.ok(!/\b(document|window|navigator|performance)\b|Date\.now/.test(model), "the model has no DOM and no clock");
  assert.ok(read("bar-done.ts").includes("navigator.clipboard"), "Copy is the page's clipboard");
  assert.ok(!readdirSync(shellDir).includes("bar-voice-loop.ts"), "the old veil's loop is gone");
});

test("the theme never sends a turn on its own clock: voice-send only from Enter, a click or the button", () => {
  const code = read("bar-voice.ts");
  const sends = [...code.matchAll(/voice-send/g)].length;
  assert.ok(sends >= 1);
  for (const file of ["bar-done.ts", "bar-thinking.ts", "bar-voice-model.ts", "bar-voice-draw.ts"]) assert.ok(!read(file).includes("voice-send"), file);
});

test("bar-voice.css: under .pk-look, motion only under data-motion or the reduced fallback, nothing loops, no hex", () => {
  const css = read("bar-voice.css");
  assert.deepEqual(motionViolations(css), []);
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const block of plain.split("}")) {
    const prelude = block.split("{")[0].trim();
    if (prelude === "" || prelude.startsWith("@") || /^(from|to|\d+%)/.test(prelude)) continue;
    for (const part of prelude.replace(/:is\([^)]*\)/g, ":is()").split(",")) assert.ok(part.trim().startsWith(".pk-look") || part.trim() === "" || /^\s*(from|to|\d)/.test(part), `selector ${part.trim()}`);
  }
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(plain.replace(/mask-image:[^;]*;/g, "")), "colours come from the tokens (a mask's black is no colour)");
  assert.ok(/forced-colors/.test(plain), "forced colours");
});
