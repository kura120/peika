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
  await wait(D.RISE_MS + 150);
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
  await wait(D.RISE_MS + 150);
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
