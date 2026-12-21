import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, beforeEach, afterEach } from "node:test";
import { Disposer } from "../src/shell/dispose.ts";
import { watchLeaks } from "./leaks.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let leaks;
beforeEach(() => { leaks = watchLeaks(); });
afterEach(() => { leaks.clear(); leaks.restore(); });

test("nothing registered after dispose starts", async () => {
  const own = new Disposer();
  own.dispose();
  const target = new EventTarget();
  let hits = 0;
  const cancels = [
    own.listen(target, "x", () => hits++),
    own.timeout(() => hits++, 5),
    own.interval(() => hits++, 5),
    own.frame(() => hits++),
  ];
  target.dispatchEvent(new Event("x"));
  await wait(50);
  cancels.forEach((c) => c());
  assert.equal(hits, 0);
  assert.equal(own.size, 0);
  leaks.assertNone();
});

test("listen fires, and after dispose it does not and nothing is counted", () => {
  const target = new EventTarget();
  const own = new Disposer();
  let hits = 0;
  own.listen(target, "ping", () => hits++);
  assert.equal(leaks.counts().listeners, 1);
  target.dispatchEvent(new Event("ping"));
  assert.equal(hits, 1);
  own.dispose();
  target.dispatchEvent(new Event("ping"));
  assert.equal(hits, 1);
  assert.equal(leaks.counts().listeners, 0);
});

test("listen honours the capture flag, as a boolean or an option", () => {
  const target = new EventTarget();
  const own = new Disposer();
  let hits = 0;
  own.listen(target, "ping", () => hits++, { capture: true });
  own.listen(target, "pong", () => hits++, true);
  assert.equal(leaks.counts().listeners, 2);
  own.dispose();
  assert.equal(leaks.counts().listeners, 0);
  target.dispatchEvent(new Event("ping"));
  target.dispatchEvent(new Event("pong"));
  assert.equal(hits, 0);
});

test("listen on a target with no removeEventListener throws and adds nothing", () => {
  const added = [];
  const own = new Disposer();
  assert.throws(() => own.listen({ addEventListener: (t) => added.push(t) }, "x", () => {}), TypeError);
  assert.deepEqual(added, []);
  assert.equal(own.size, 0);
});

test("timeout fires once and forgets itself; cancel works, twice too", async () => {
  const own = new Disposer();
  let hits = 0;
  own.timeout(() => hits++, 10);
  assert.equal(own.size, 1);
  await wait(40);
  assert.equal(hits, 1);
  assert.equal(own.size, 0);
  const cancel = own.timeout(() => hits++, 10);
  cancel();
  cancel();
  assert.equal(own.size, 0);
  await wait(40);
  assert.equal(hits, 1);
  leaks.assertNone();
});

test("a pending timeout never fires after dispose", async () => {
  const own = new Disposer();
  let hits = 0;
  own.timeout(() => hits++, 20);
  own.dispose();
  await wait(60);
  assert.equal(hits, 0);
  leaks.assertNone();
});

test("interval fires more than once, stops after dispose and after its own cancel", async () => {
  const own = new Disposer();
  let a = 0;
  let b = 0;
  own.interval(() => a++, 5);
  const cancel = own.interval(() => b++, 5);
  assert.equal(leaks.counts().intervals, 2);
  // Up to two seconds: a busy computer runs timers late.
  for (let tries = 0; tries < 50 && !(a > 1 && b > 1); tries += 1) await wait(40);
  assert.ok(a > 1 && b > 1);
  cancel();
  assert.equal(leaks.counts().intervals, 1);
  const bAt = b;
  own.dispose();
  const aAt = a;
  await wait(30);
  assert.equal(a, aAt);
  assert.equal(b, bAt);
  assert.equal(leaks.counts().intervals, 0);
});

test("frame works with a callback at once and with one later", async () => {
  const own = new Disposer();
  let hits = 0;
  const kept = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => { fn(); };
  own.frame(() => hits++);
  assert.equal(hits, 1);
  assert.equal(own.size, 0);
  globalThis.requestAnimationFrame = kept;
  own.frame(() => hits++);
  assert.equal(own.size, 1);
  await wait(50);
  assert.equal(hits, 2);
  assert.equal(own.size, 0);
  leaks.assertNone();
});

test("a pending frame is cancelled by dispose; without requestAnimationFrame frame throws", async () => {
  const own = new Disposer();
  let hits = 0;
  own.frame(() => hits++);
  assert.equal(leaks.counts().frames, 1);
  own.dispose();
  assert.equal(leaks.counts().frames, 0);
  await wait(50);
  assert.equal(hits, 0);
  const kept = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = undefined;
  try {
    assert.throws(() => new Disposer().frame(() => {}), TypeError);
  } finally {
    globalThis.requestAnimationFrame = kept;
  }
});

test("dispose runs releases in reverse order of registration", () => {
  const own = new Disposer();
  const order = [];
  own.add(() => order.push(1));
  own.add(() => order.push(2));
  own.add(() => order.push(3));
  own.dispose();
  assert.deepEqual(order, [3, 2, 1]);
});

test("a release that throws does not stop the others; onError gets the first error", () => {
  const errors = [];
  const own = new Disposer((e) => errors.push(e));
  const ran = [];
  const first = new Error("first");
  own.add(() => ran.push("a"));
  own.add(() => { throw new Error("second"); });
  own.add(() => { throw first; });
  own.add(() => ran.push("d"));
  assert.doesNotThrow(() => own.dispose());
  assert.deepEqual(ran, ["d", "a"]);
  assert.equal(errors.length, 1);
  assert.equal(errors[0], first);
});

test("without onError, console.error is called once", () => {
  const calls = [];
  const kept = console.error;
  console.error = (...args) => calls.push(args);
  try {
    const own = new Disposer();
    own.add(() => { throw new Error("x"); });
    own.add(() => { throw new Error("y"); });
    assert.doesNotThrow(() => own.dispose());
  } finally {
    console.error = kept;
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "[peika] a release failed");
});

test("dispose twice runs each once; add after dispose runs at once; size and disposed follow", () => {
  const own = new Disposer();
  let n = 0;
  assert.equal(own.disposed, false);
  const undo = own.add(() => n++);
  own.add(() => n++);
  assert.equal(own.size, 2);
  undo();
  undo();
  assert.equal(n, 1);
  assert.equal(own.size, 1);
  own.dispose();
  own.dispose();
  assert.equal(n, 2);
  assert.equal(own.size, 0);
  assert.equal(own.disposed, true);
  const late = own.add(() => n++);
  assert.equal(n, 3);
  assert.equal(own.size, 0);
  late();
  assert.equal(n, 3);
});

test("child: parent disposes it, it leaves the parent when disposed first, and a second dispose is quiet", () => {
  const parent = new Disposer();
  const child = parent.child();
  let n = 0;
  child.add(() => n++);
  assert.equal(parent.size, 1);
  parent.dispose();
  assert.equal(n, 1);
  assert.equal(child.disposed, true);

  const p2 = new Disposer();
  const c2 = p2.child();
  c2.add(() => n++);
  c2.dispose();
  assert.equal(n, 2);
  assert.equal(p2.size, 0);
  p2.dispose();
  assert.equal(n, 2);

  const c3 = p2.child();
  assert.equal(c3.disposed, true);
});

test("watchLeaks counts a leaked timer, interval, frame and listener and says which", () => {
  const target = new EventTarget();
  const handler = () => {};
  const t = setTimeout(() => {}, 1000);
  const i = setInterval(() => {}, 1000);
  const f = requestAnimationFrame(() => {});
  target.addEventListener("x", handler);
  target.addEventListener("x", handler); // identical add is ignored
  assert.deepEqual(leaks.counts(), { timers: 1, intervals: 1, frames: 1, listeners: 1 });
  assert.throws(() => leaks.assertNone("view"), /view.*1 timers.*1 intervals.*1 frames.*1 listeners/);
  clearTimeout(t);
  assert.throws(() => leaks.assertNone(), /1 intervals/);
  clearInterval(i);
  cancelAnimationFrame(f);
  target.removeEventListener("x", handler);
  leaks.assertNone();
});

test("watchLeaks lets a once listener go at its firing and restore puts the originals back", () => {
  const target = new EventTarget();
  target.addEventListener("x", () => {}, { once: true });
  assert.equal(leaks.counts().listeners, 1);
  target.dispatchEvent(new Event("x"));
  assert.equal(leaks.counts().listeners, 0);
  const wrapped = [setTimeout, EventTarget.prototype.addEventListener];
  leaks.restore();
  assert.notEqual(setTimeout, wrapped[0]);
  assert.notEqual(EventTarget.prototype.addEventListener, wrapped[1]);
  leaks = watchLeaks();
});

// The pattern the next issues follow.
function mountThing(root) {
  const own = new Disposer();
  own.listen(root, "keydown", () => {});
  own.timeout(() => {}, 1000);
  own.interval(() => {}, 1000);
  own.frame(() => {});
  return () => own.dispose();
}

test("a view built on a Disposer leaves nothing behind", () => {
  const stop = mountThing(new EventTarget());
  const c = leaks.counts();
  assert.ok(c.listeners > 0 && c.timers > 0 && c.intervals > 0 && c.frames > 0);
  stop();
  leaks.assertNone("mountThing");
  stop();
});

test("dispose.ts has no import and no innerHTML", () => {
  const text = readFileSync(new URL("../src/shell/dispose.ts", import.meta.url), "utf8");
  assert.ok(!/\bimport\b/.test(text));
  assert.ok(!text.includes("innerHTML"));
});
