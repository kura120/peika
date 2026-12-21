// The dog on the bar (dog.ts, dog-draw.ts): when he is up and when he is down,
// what of him takes a press, and that he costs nothing while he is still.

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();
const { Disposer } = await import("../src/shell/dispose.ts");
const { createLoop } = await import("../src/shell/loop.ts");
const D = await import("../src/shell/dog.ts");
const P = await import("../src/shell/dog-draw.ts");
const { mountBar } = await import("../src/shell/bar.ts");
const { createStandIn } = await import("../src/contract/index.ts");
const leaks = watchLeaks();
afterEach(() => leaks.clear());

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const byClass = (node, name) => [...(node.classList?.contains(name) ? [node] : []), ...node.children.flatMap((c) => byClass(c, name))];

function make({ reduced = false, hidden = false } = {}) {
  const state = { reduced, hidden };
  const own = new Disposer();
  const loop = createLoop({ own, reduced: () => state.reduced });
  return { state, own, dog: D.createDog({ own, loop, hidden: () => state.hidden }) };
}

test("he starts down: nothing to press, not in the tab order, nothing waiting", () => {
  const { dog, own } = make();
  assert.deepEqual([dog.isUp(), dog.node.tabIndex, dog.areas().length], [false, -1, 0]);
  assert.equal(leaks.counts().timers + leaks.counts().frames, 0);
  own.dispose();
});

test("up: his ears and his head can be pressed, and once he is there only one timeout waits, no frame", async () => {
  const { dog, own } = make();
  dog.set(true);
  assert.deepEqual([dog.isUp(), dog.node.tabIndex, dog.node.dataset.up], [true, 0, "true"]);
  assert.deepEqual(dog.areas().map((a) => a.className), ["pk-dog-ears", "pk-dog-head"]);
  await wait(D.RISE_MS + 500);
  const { timers, frames } = leaks.counts();
  assert.deepEqual({ timers, frames }, { timers: 1, frames: 0 });
  dog.set(false);
  await wait(D.DUCK_MS + 150);
  assert.deepEqual([leaks.counts().timers, leaks.counts().frames, dog.areas().length], [0, 0, 0], "down: nothing waits at all");
  own.dispose();
});

test("with motion reduced, or a page nobody sees, he is there at once and never moves", () => {
  for (const how of [{ reduced: true }, { hidden: true }]) {
    const { dog, own } = make(how);
    dog.set(true);
    assert.equal(dog.isUp(), true);
    assert.deepEqual([leaks.counts().timers, leaks.counts().frames], [0, 0], JSON.stringify(how));
    own.dispose();
  }
});

test("dispose stops a rise midway and the waiting flick", async () => {
  const a = make();
  a.dog.set(true);
  a.own.dispose();
  leaks.assertNone("midway");
  const b = make();
  b.dog.set(true);
  await wait(D.RISE_MS + 500);
  b.own.dispose();
  leaks.assertNone("while he waits");
});

test("the poses: a rise and a duck start from where he is and end where he should be; a flick ends still", () => {
  const mid = { head: 0.4, paws: 0.7, earL: 0.1, earR: 0 };
  const near = (a, b, why) => { for (const k of Object.keys(b)) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${why} ${k}: ${a[k]}`); };
  near(D.risePose(mid, 0), mid, "rise starts");
  near(D.risePose(mid, 1), P.UP, "rise ends");
  near(D.duckPose(mid, 0), mid, "duck starts");
  near(D.duckPose(mid, 1), P.DOWN, "duck ends");
  assert.ok(Math.max(...[0.5, 0.6, 0.7, 0.8].map((u) => D.risePose(P.DOWN, u).head)) > 1, "a little too far, then back");
  assert.ok(Math.abs(D.flickAt(0)) < 1e-9 && Math.abs(D.flickAt(1)) < 1e-9);
});

test("the paws: on the edge in front of the bar, let go, then behind it, with no jump between", () => {
  assert.equal(Math.abs(P.pawsAt(1).y), 0);
  assert.equal(P.pawsAt(1).behind, false);
  assert.equal(P.pawsAt(0).behind, true);
  const front = P.pawsAt(0.6);
  const back = P.pawsAt(0.5999);
  assert.deepEqual([front.behind, back.behind], [false, true]);
  assert.ok(Math.abs(front.y - back.y) < 0.02);
  assert.ok(front.y + P.DOG_PAWS <= 0, "clear of the bar where he goes behind it");
  assert.ok(P.headAt(0) >= P.DOG_OVER, "his head is all behind the bar when he is down");
});

test("on the bar: up at rest, down while you type, and in the small form",  () => {
  const standIn = createStandIn();
  const host = { version: standIn.version, snapshot: () => ({ ...standIn.snapshot(), requests: [] }), subscribe: (l) => standIn.subscribe(l), ask: (r) => standIn.ask(r), find: standIn.find, streams: standIn.streams };
  const root = dom.root();
  const bar = mountBar(root, host, { locale: "en", onHome() {} });
  const theme = root.children[0];
  const dog = byClass(theme, "pk-dog")[0];
  const input = byClass(theme, "pk-rest-ask")[0];
  input.value = "";
  assert.equal(dog.dataset.up, "true", "at rest");
  input.focus();
  input.fire("focus");
  assert.equal(dog.dataset.up, undefined, "typing");
  input.blur();
  input.fire("blur");
  assert.equal(dog.dataset.up, "true", "done typing");
  bar.rest.shrinkNow();
  assert.deepEqual([bar.rest.form(), dog.dataset.up], ["small", undefined]);
  bar.dispose();
  leaks.assertNone("after dispose");
});

test("Quiet: he is down from the start, and comes up after the bar when Quiet is over", async () => {
  const standIn = createStandIn();
  const tell = [];
  let quiet = true;
  const host = { version: standIn.version, snapshot: () => ({ ...standIn.snapshot(), requests: [], quick: { ...standIn.snapshot().quick, quiet } }), subscribe: (l) => { tell.push(l); return standIn.subscribe(l); }, ask: (r) => standIn.ask(r), find: standIn.find, streams: standIn.streams };
  const root = dom.root();
  const bar = mountBar(root, host, { locale: "en", onHome() {} });
  const dog = byClass(root, "pk-dog")[0];
  assert.deepEqual([bar.rest.form(), dog.dataset.up], ["quiet", undefined]);
  quiet = false;
  for (const l of tell) l();
  assert.deepEqual([bar.rest.form(), dog.dataset.up], ["full", undefined], "the bar first");
  await wait(1100);
  assert.equal(dog.dataset.up, "true");
  bar.dispose();
  leaks.assertNone("after dispose");
});

const M = await import("../src/shell/dog-moods.ts");

test("every mood that ends leaves him still; only listening, thinking, speaking and a file held over him go on", () => {
  for (const [name, play] of Object.entries(M.PLAYS)) {
    if (["listen", "think", "speak", "perk"].includes(name)) {
      assert.equal(play.ms, Infinity, name);
      continue;
    }
    assert.ok(Number.isFinite(play.ms), name);
    // Its end is a picture that stays: drawn at its end and later, the same.
    const end = play.at(play.ms, 0);
    const later = play.at(play.ms + 5000, 0);
    for (const k of Object.keys(end)) assert.ok(Math.abs(end[k] - later[k]) < 1e-9, `${name} ${k}`);
  }
  assert.ok(M.PLAYS.attend.again >= 10000, "attention comes back, but seldom");
  // The yawn ends with his eyes closed: he falls asleep in the small form.
  assert.equal(M.PLAYS.yawn.at(M.YAWN_MS, 0).eyes, 0);
  assert.equal(M.PLAYS.sleep.still.eyes, 0);
  // His mouth follows the voice: louder, wider.
  assert.ok(M.PLAYS.speak.at(500, 0.9).mouth > M.PLAYS.speak.at(500, 0.2).mouth);
  for (let t = 0; t < 3000; t += 37) assert.ok(M.wordsAt(t) >= 0 && M.wordsAt(t) <= 1);
});

test("listening goes on while it lasts, and back at rest only the timeout of a flick waits", async () => {
  const { dog, own } = make();
  dog.set(true);
  dog.feel("listen");
  await wait(D.RISE_MS + 200);
  assert.ok(leaks.counts().frames + leaks.counts().timers > 0, "he moves while he listens");
  dog.level(0.8);
  dog.feel("rest");
  await wait(400);
  assert.deepEqual([leaks.counts().timers, leaks.counts().frames], [1, 0]);
  own.dispose();
  leaks.assertNone("after dispose");
});

test("a mood that ends stops all frames; attention comes back by one timeout", async () => {
  const { dog, own } = make();
  dog.set(true);
  dog.feel("puzzled");
  await wait(M.PLAYS.puzzled.ms + 200);
  assert.equal(leaks.counts().frames, 0, "puzzled, then still");
  assert.equal(leaks.counts().timers, 0, "and no flick: he stays puzzled");
  dog.feel("attend", "r1");
  assert.ok(leaks.counts().frames + leaks.counts().timers > 0);
  own.dispose();
  leaks.assertNone("after dispose");
});

test("with motion reduced every mood is one picture: no frame, no timer", () => {
  const { dog, own } = make({ reduced: true });
  dog.set(true);
  for (const mood of Object.keys(M.PLAYS)) {
    dog.feel(mood);
    assert.equal(dog.mood(), mood);
    assert.deepEqual([leaks.counts().timers, leaks.counts().frames], [0, 0], mood);
  }
  own.dispose();
});

test("on the bar: he listens with the voice, a click on him then stops it, and a request makes him ask for attention", async () => {
  const standIn = createStandIn();
  const calls = [];
  let requests = [];
  const tell = [];
  const host = { version: standIn.version, snapshot: () => ({ ...standIn.snapshot(), requests }), subscribe: (l) => { tell.push(l); return standIn.subscribe(l); }, ask: (r) => { calls.push(r); return standIn.ask(r); }, find: standIn.find, streams: standIn.streams };
  const root = dom.root();
  let homes = 0;
  const bar = mountBar(root, host, { locale: "en", onHome() { homes += 1; } });
  const dog = byClass(root, "pk-dog")[0];
  assert.equal(dog.dataset.mood ?? "rest", "rest");
  standIn.controls.setVoice("listening", "Set a timer");
  await wait(20);
  assert.equal(dog.dataset.mood, "listen");
  dog.fire("click");
  assert.deepEqual(calls.filter((c) => c.type === "voice-stop"), [{ type: "voice-stop" }], "a click on him stops the listening");
  assert.equal(homes, 0, "and does not open Home");
  standIn.controls.setVoice("idle");
  await wait(500);
  requests = [{ id: "r1", sessionId: "s-peika", from: "Claude Code", summary: "Claude Code wants to run npm test" }];
  for (const l of tell) l();
  await wait(20);
  assert.equal(dog.dataset.mood, "attend");
  bar.dispose();
  leaks.assertNone("after dispose");
});

test("the start-up: the glass draws out round Koro's place, he rises, a greeting, then the resting bar", async () => {
  const { STARTUP_MS, RISE_AT } = await import("../src/shell/bar-startup.ts");
  const standIn = createStandIn();
  const host = { version: standIn.version, snapshot: () => ({ ...standIn.snapshot(), requests: [] }), subscribe: (l) => standIn.subscribe(l), ask: (r) => standIn.ask(r), find: standIn.find, streams: standIn.streams };
  const root = dom.root();
  const bar = mountBar(root, host, { locale: "en", onHome() {}, startup: true });
  const theme = root.children[0];
  const tab = byClass(theme, "pk-rest-bar")[0];
  const dog = byClass(theme, "pk-dog")[0];
  const input = byClass(theme, "pk-rest-ask")[0];
  input.value = "";
  assert.equal(tab.dataset.boot, "true");
  assert.equal(dog.dataset.up, undefined, "down until it lets him rise");
  const greet = byClass(tab, "pk-rest-greet")[0];
  assert.match(greet.textContent, /^Good (morning|afternoon|evening)\.$/);
  await wait(RISE_AT + 150);
  assert.equal(dog.dataset.up, "true", "risen");
  await wait(STARTUP_MS);
  assert.equal(tab.dataset.boot, undefined, "over");
  assert.equal(byClass(tab, "pk-rest-greet").length, 0);
  assert.equal(tab.style.getPropertyValue("--pk-bl"), "");
  bar.dispose();
  leaks.assertNone("after dispose");

});
