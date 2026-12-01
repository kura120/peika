// The drawing of the voice (src/shell/bar-voice-model.ts, -draw.ts, -loop.ts):
// the threads, the weights and tweens, the ring, the one loop and when it
// stops, the degrade ladder, the colours. Fake frames, a fake clock and a
// recording canvas; no page.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { watchLeaks } from "./leaks.mjs";

// ------------------------------------------------- frames, clock and canvas
let clock = 1000;
/** What drawing one picture costs on the fake clock. */
let cost = 0;
const queue = new Map();
let handles = 0;
globalThis.requestAnimationFrame = (fn) => (queue.set(++handles, fn), handles);
globalThis.cancelAnimationFrame = (id) => queue.delete(id);
performance.now = () => clock;
const leaks = watchLeaks();

const V = await import("../src/shell/bar-voice-model.ts");
const { drawVeil } = await import("../src/shell/bar-voice-draw.ts");
const { createVoiceLoop } = await import("../src/shell/bar-voice-loop.ts");
const { Disposer } = await import("../src/shell/dispose.ts");

/** Runs the frames of `ms`, one every `step`. Returns how many ran. */
function frames(ms, step = 1000 / 60) {
  let ran = 0;
  for (let at = 0; at < ms; at += step) {
    clock += step;
    const due = [...queue.values()];
    queue.clear();
    for (const fn of due) {
      ran += 1;
      fn();
    }
  }
  return ran;
}

/** What was drawn: the calls by name. */
let calls2d = [];
const fakeCtx = () =>
  new Proxy({}, {
    get: (target, name) => {
      if (name in target) return target[name];
      return (...args) => {
        calls2d.push([name, ...args]);
        if (name === "clearRect") clock += cost;
        return name === "createLinearGradient" ? { addColorStop: (at, colour) => calls2d.push(["stop", at, colour]) } : undefined;
      };
    },
    set: (target, name, value) => ((target[name] = value), calls2d.push(["set", name, value]), true),
  });

afterEach(() => {
  leaks.clear();
  queue.clear();
  cost = 0;
  calls2d = [];
});

const LIVE = ["listening", "thinking", "speaking"];
const STILL = ["stopped", "muted", "error"];

/** A veil that is open and settled in `state`. */
function opened(state, fill = () => 0) {
  const v = V.newVeil();
  V.setVeilState(v, state);
  for (let i = 0; i < 240; i++) V.stepVeil(v, 1 / 60);
  for (let i = 0; i < V.RING; i++) v.ring[i] = fill(i);
  return v;
}

// ============================================================== geometry

test("the threads: 92 of 10 points, finite and inside the canvas, for every state, opening and loudness", () => {
  let seed = 1;
  const noise = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const state of V.VEIL_STATES) {
    for (const fill of [() => 0, () => 1, noise]) {
      for (const open of [0.02, 0.3, 1]) {
        const v = opened(state, fill);
        v.open = open;
        for (const time of [0, 1.3, 40]) {
          v.time = time;
          v.spin = time * 0.7;
          const shape = V.shapeVeil(v, 92, V.newShape());
          assert.equal(shape.count, 92);
          assert.equal(shape.order.length, 92);
          assert.equal(shape.points.length, 92 * 10 * 3);
          for (let k = 0; k < shape.points.length; k += 3) {
            const [x, y, z] = shape.points.subarray(k, k + 3);
            assert.ok([x, y, z].every(Number.isFinite), `${state} ${open} point ${k}`);
            assert.ok(x >= -200 && x <= 200 && y >= -6 && y <= 230, `${state} ${open}: ${x}, ${y} is outside the canvas`);
          }
          for (const i of shape.order) assert.ok(shape.near[i] >= 0 && shape.near[i] <= 1 && shape.strength[i] >= 0 && shape.strength[i] <= 1 && shape.thin[i] > 0 && shape.thin[i] <= 1);
          assert.ok(shape.order.every((id, i) => i === 0 || shape.near[shape.order[i - 1]] <= shape.near[id]), "far threads first");
        }
      }
    }
  }
  const closed = opened("speaking");
  closed.open = 0;
  assert.equal(V.shapeVeil(closed, 92, V.newShape()).count, 0);
  assert.equal(V.shapeVeil(opened("speaking"), 36, V.newShape()).order.length, 36);
});

test("the newest slice hangs in front: a spike starts in thread 0 and moves on one thread every 74/91 slots", () => {
  const v = opened("listening");
  v.head = 0;
  v.ring.fill(0);
  v.ring[0] = 1;
  const loudest = () => {
    const shape = V.shapeVeil(v, 92, V.newShape());
    const base = V.TABLE.base[0];
    const list = [...shape.strength].map((one, i) => one - base - (i / 91 < 0.04 ? 0.25 : 0));
    return list.indexOf(Math.max(...list));
  };
  assert.equal(V.ringAt(v, 0), 1);
  assert.equal(loudest(), 0);
  let before = 0;
  for (let slot = 1; slot <= 74; slot++) {
    v.head = slot;
    const now = loudest();
    assert.ok(Math.abs(now - (slot * 91) / 74) <= 1.01, `slot ${slot}: thread ${now}`);
    assert.ok(now >= before);
    before = now;
  }
  assert.equal(before, 91, "the last thread reads about age 74");
});

test("error frays: breaks only where i % 3 is not 1, and no other state breaks", () => {
  const error = V.shapeVeil(opened("error"), 92, V.newShape());
  for (let i = 0; i < 92; i++) assert.equal(error.cut[i] < 99, i % 3 !== 1, String(i));
  for (const state of V.VEIL_STATES.filter((one) => one !== "error")) assert.ok([...V.shapeVeil(opened(state), 92, V.newShape()).cut].every((c) => c === 99), state);
});

test("drawing: one gradient and stroke a thread, pearls, light adds up only in the dark, the knot only when muted, the line breaks at a cut", () => {
  const draw = (state, dark) => {
    calls2d = [];
    const v = opened(state);
    const colours = V.veilColours(() => "", "claude", dark);
    drawVeil(fakeCtx(), v, V.shapeVeil(v, 92, V.newShape()), colours, { scale: 2, origin: 200, lean: 0, strong: false });
    return calls2d;
  };
  const dark = draw("thinking", true);
  assert.equal(dark.filter((c) => c[0] === "createLinearGradient").length, 92);
  assert.ok(dark.filter((c) => c[0] === "arc").length > 20);
  assert.ok(dark.some((c) => c[1] === "globalCompositeOperation" && c[2] === "lighter"));
  assert.ok(dark.every((c) => c[0] !== "stop" || /^rgba\(\d+,\d+,\d+,[\d.]+\)$/.test(c[2])));
  assert.ok(!draw("thinking", false).some((c) => c[2] === "lighter"));
  assert.equal(dark.filter((c) => c[0] === "moveTo").length, 92);
  assert.equal(draw("muted", true).filter((c) => c[0] === "moveTo").length, 92 + 4);
  assert.ok(draw("error", true).filter((c) => c[0] === "moveTo").length > 92 + 40);
});

// ============================================================== the tweens

test("every weight reaches its target and is exactly 0 or 1, at 30, 60 and 144 Hz; opening 0.85 s, closing 0.6 s", () => {
  for (const hz of [30, 60, 144]) {
    const dt = 1 / hz;
    const v = V.newVeil();
    assert.equal(V.setVeilState(v, "listening"), true, "an opening");
    assert.deepEqual(v.w, [1, 0, 0, 0, 0, 0], "set at once");
    let steps = 0;
    while (v.open < 1) V.stepVeil(v, dt), steps++;
    assert.ok(Math.abs(steps * dt - 0.85) <= dt + 1e-9, `${hz} Hz opens in ${steps * dt}`);
    for (const state of ["thinking", "speaking", "error", "muted", "stopped"]) {
      assert.equal(V.setVeilState(v, state), false);
      for (let i = 0; i < 1.2 * hz; i++) V.stepVeil(v, dt);
      assert.deepEqual(v.w, V.VEIL_STATES.map((one) => (one === state ? 1 : 0)), `${state} at ${hz}`);
    }
    for (let i = 0; i < 3 * hz; i++) V.stepVeil(v, dt);
    assert.equal(V.isMoving(v), false);
    const kept = [...v.w];
    V.setVeilState(v, "ready");
    steps = 0;
    while (v.open > 0) V.stepVeil(v, dt), steps++;
    assert.ok(Math.abs(steps * dt - 0.6) <= dt + 1e-9, `${hz} Hz closes in ${steps * dt}`);
    assert.deepEqual(v.w, kept, "the weights stay where they were");
  }
  const reduced = V.newVeil();
  reduced.reduced = true;
  V.setVeilState(reduced, "speaking");
  V.stepVeil(reduced, 0);
  assert.deepEqual([reduced.open, reduced.w[2]], [1, 1]);
  assert.equal(V.isMoving(reduced), false);
});

test("the ring: 128 slots, clamped samples, NaN is silence, as many slots whatever the frame rate, empty again at an opening", () => {
  for (const hz of [30, 60, 144]) {
    const v = V.newVeil();
    V.setVeilState(v, "listening");
    V.setLevel(v, 1);
    for (let i = 0; i < hz; i++) V.stepVeil(v, 1 / hz);
    assert.ok(Math.abs(v.head - 60) <= 1, `${hz} Hz pushes ${v.head}`);
  }
  const v = V.newVeil();
  V.setVeilState(v, "speaking");
  for (const [given, kept] of [[7, 1], [-3, 0], [Number.NaN, 0], [0.4, 0.4], [Number.POSITIVE_INFINITY, 1]]) {
    V.setLevel(v, given);
    assert.equal(v.target, kept);
  }
  for (let i = 0; i < 1000; i++) V.stepVeil(v, 1 / 60);
  assert.equal(v.ring.length, 128);
  assert.ok(v.head >= 0 && v.head < 128 && v.ring.every((one) => one >= 0 && one <= 1));
  for (const age of [-4, 0, 0.5, 74, 126, 999, Number.NaN]) assert.ok(Number.isFinite(V.ringAt(v, age)));
  V.setVeilState(v, "thinking");
  assert.equal(v.target, 0, "no loudness for a state that does not hear");
  V.setLevel(v, 1);
  assert.equal(v.target, 0);
  V.setVeilState(v, "ready");
  v.open = 0;
  V.setVeilState(v, "listening");
  assert.ok(v.ring.every((one) => one === 0));
});

// ================================================================ the loop

function loopOf({ threads, hidden = () => false } = {}) {
  const own = new Disposer();
  const s = { own, veil: V.newVeil(), draws: [], clears: 0, closed: 0, at: [] };
  s.loop = createVoiceLoop(own, {
    veil: s.veil,
    draw: (n) => {
      s.draws.push(n);
      s.at.push(clock);
      clock += cost;
    },
    clear: () => (s.clears += 1),
    closed: () => (s.closed += 1),
    clock: () => clock,
    hidden,
    threads,
  });
  s.to = (state) => {
    if (V.setVeilState(s.veil, state)) s.loop.reset();
    s.loop.start();
  };
  return s;
}

test("the loop: a live veil asks for every frame, a still one for none after it settles, and a closing ends with a clear", () => {
  for (const state of LIVE) {
    const s = loopOf();
    s.to(state);
    V.setLevel(s.veil, 0.6);
    frames(3000);
    assert.ok(s.draws.length > 150, state);
    assert.equal(queue.size, 1, "one frame pending, never two");
    s.loop.start();
    s.loop.start();
    assert.equal(queue.size, 1);
    s.own.dispose();
    assert.equal(queue.size, 0, "none after dispose");
    s.loop.start();
    assert.equal(queue.size, 0);
  }
  for (const state of STILL) {
    const s = loopOf();
    s.to("speaking");
    frames(1500);
    s.to(state);
    frames(3000);
    const drawn = s.draws.length;
    assert.equal(queue.size, 0, `${state}: no frame pending`);
    assert.equal(V.isMoving(s.veil), false, "the last picture is the still one");
    assert.equal(frames(2000), 0);
    assert.equal(s.draws.length, drawn);
    s.to("ready");
    frames(2000);
    assert.deepEqual([s.clears, s.closed, queue.size], [1, 1, 0]);
    s.own.dispose();
  }
  const early = loopOf();
  early.to("listening");
  frames(300);
  early.to("ready");
  frames(1000);
  assert.deepEqual([early.clears, early.closed, queue.size], [1, 1, 0], "closed before it was open");
  early.own.dispose();
});

test("the loop: at most 60 pictures a second on a fast screen, 30 while it listens to silence, none while the page is hidden", () => {
  const s = loopOf();
  s.to("speaking");
  V.setLevel(s.veil, 1);
  frames(2000, 1000 / 240);
  assert.ok(s.at.slice(1).every((t, i) => t - s.at[i] >= 15), "never closer than 15 ms");
  s.to("listening");
  V.setLevel(s.veil, 0);
  frames(6000);
  const before = s.draws.length;
  frames(2000);
  const rate = (s.draws.length - before) / 2;
  assert.ok(rate >= 28 && rate <= 31, `silent: ${rate} a second`);
  V.setLevel(s.veil, 0.5);
  frames(500);
  const loud = s.draws.length;
  frames(1000);
  assert.ok(s.draws.length - loud >= 58, "sound gives all of them back");
  s.own.dispose();
  let hidden = false;
  const h = loopOf({ hidden: () => hidden });
  h.to("speaking");
  frames(500);
  hidden = true;
  frames(100);
  assert.equal(queue.size, 0);
  h.loop.start();
  assert.equal(queue.size, 0, "a hidden page asks for none");
  h.own.dispose();
});

test("the ladder: costly pictures go from 92 to 60 to 36 threads and stay; a new opening has all of them again", () => {
  const s = loopOf();
  s.to("speaking");
  cost = 10;
  frames(900);
  assert.deepEqual([...new Set(s.draws)], [92]);
  frames(1500);
  frames(1500);
  frames(3000);
  assert.deepEqual([...new Set(s.draws)], [92, 60, 36]);
  cost = 0;
  frames(4000);
  assert.equal(s.loop.threads(), 36, "never back up while it is open");
  s.to("ready");
  frames(1500);
  s.to("speaking");
  assert.equal(s.loop.threads(), 92);
  s.own.dispose();
});

// ============================================================== the colours

test("colours: the four who answer have their tint, anyone else is drawn in yours; what does not parse falls back", () => {
  const tokens = { "--look-text": "#F2F5FD", "--look-muted": "#B9C4E2", "--look-claude": "#FF9F7A", "--look-codex": "not a colour" };
  const of = (id) => V.veilColours((name) => tokens[name] ?? "", id, false);
  assert.deepEqual(of("claude").tint[0], [255, 159, 122]);
  assert.equal(of("claude").dark, true, "from the text, not from the guess");
  for (const id of ["codex", "other", null, "claude-code", "__proto__"]) assert.deepEqual(of(id).tint, of(id).you, String(id));
  assert.deepEqual(of("claude").ash[1], [185, 196, 226]);
  const none = V.veilColours(() => "", null, false);
  assert.deepEqual([none.you, none.ash], [V.FALLBACK.light.you, V.FALLBACK.light.ash]);
  assert.deepEqual(V.veilPair(opened("listening"), of("claude")), of("claude").you, "your words are in your colours");
  assert.deepEqual(V.veilPair(opened("error"), of("claude")), of("claude").ash);
  for (const bad of ["", "red", "#12", "rgb(1,2,3)", "#12345G"]) assert.equal(V.parseColour(bad), null);
});
