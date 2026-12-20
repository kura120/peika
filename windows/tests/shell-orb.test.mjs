// Peika's orb (src/shell/orb.ts, orb-draw.ts): which state the snapshot gives,
// what each state draws on a fake 2D context, and that nothing runs while it
// rests: no timer and no frame at rest or quiet, a frame only while Listening
// or Thinking on show, none when the page is hidden, motion is reduced, or
// after dispose.

import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

installFakeDom();
let handles = 0;
const queue = new Map();
globalThis.requestAnimationFrame = (fn) => (queue.set(++handles, fn), handles);
globalThis.cancelAnimationFrame = (id) => queue.delete(id);
const leaks = watchLeaks();

const { orbStateOf, createOrbSet, ORB_STATES } = await import("../src/shell/orb.ts");
const { drawOrb, drawEdge } = await import("../src/shell/orb-draw.ts");
const { Disposer } = await import("../src/shell/dispose.ts");

const live = { state: "live" };
const down = { state: "unavailable", words: { text: "no", source: "peika" } };
const snap = ({ voice = "ready", voiceFeed = live, held = 0, heldFeed = live, quiet = false, quickFeed = live, needJob = false, asked = 0 } = {}) => ({
  voice: { feed: voiceFeed, state: voice },
  quick: { feed: quickFeed, quiet },
  requestRoom: { feed: heldFeed, count: held },
  jobs: { feed: live, jobs: needJob ? [{ needsYou: true }] : [{ needsYou: false }] },
  questions: { feed: live, questions: Array.from({ length: asked }, () => ({})) },
});

// ------------------------------------------------------------------ mapping

test("the state comes from the snapshot: voice, then a request that waits, then quiet, else resting", () => {
  assert.deepEqual(ORB_STATES, ["resting", "listening", "thinking", "needs", "quiet"]);
  assert.equal(orbStateOf(snap()), "resting");
  assert.equal(orbStateOf(snap({ voice: "listening" })), "listening");
  assert.equal(orbStateOf(snap({ voice: "speaking" })), "listening", "Peika speaking moves its rings with the loudness too");
  assert.equal(orbStateOf(snap({ voice: "thinking" })), "thinking");
  for (const voice of ["stopped", "muted", "error", "unknown", "ready"]) assert.equal(orbStateOf(snap({ voice })), "resting", voice);
  assert.equal(orbStateOf(snap({ held: 1 })), "needs");
  assert.equal(orbStateOf(snap({ needJob: true })), "needs");
  assert.equal(orbStateOf(snap({ asked: 2 })), "needs");
  assert.equal(orbStateOf(snap({ quiet: true })), "quiet");
  assert.equal(orbStateOf(snap({ held: 1, quiet: true })), "needs", "something that waits for the user is not hidden by quiet");
  assert.equal(orbStateOf(snap({ voice: "listening", held: 1, quiet: true })), "listening", "the voice is what is happening now");
});

test("a feed that is not live says nothing: never listening, needs or quiet from it", () => {
  assert.equal(orbStateOf(snap({ voice: "listening", voiceFeed: down })), "resting");
  assert.equal(orbStateOf(snap({ held: 3, heldFeed: down })), "resting");
  assert.equal(orbStateOf(snap({ quiet: true, quickFeed: down })), "resting");
});

// ------------------------------------------------------------------ drawing

/** A 2D context that writes down what it is asked. */
function fakeCtx() {
  const calls = [];
  const gradients = [];
  const state = {};
  const ctx = new Proxy(state, {
    get(target, name) {
      if (name in target) return target[name];
      if (name === "calls") return calls;
      if (name === "gradients") return gradients;
      return (...args) => {
        calls.push([name, ...args]);
        if (name.startsWith("create")) {
          const g = { kind: name, args, stops: [] };
          g.addColorStop = (at, colour) => g.stops.push([at, colour]);
          gradients.push(g);
          return g;
        }
        return undefined;
      };
    },
    set(target, name, value) {
      target[name] = value;
      calls.push(["set", name, value]);
      return true;
    },
  });
  return ctx;
}
const frame = (state, extra = {}) => ({ state, size: 30, scale: 2, spin: 1, level: 0.8, level2: 0.4, reduced: false, ...extra });
const count = (ctx, name) => ctx.calls.filter((c) => c[0] === name).length;
const conic = (ctx) => ctx.gradients.find((g) => g.kind === "createConicGradient");

test("every state draws a sphere with a conic gradient and its inner shadows, clearing first at the pixel ratio", () => {
  for (const state of ORB_STATES) {
    const ctx = fakeCtx();
    drawOrb(ctx, frame(state));
    assert.deepEqual(ctx.calls[0], ["setTransform", 2, 0, 0, 2, 0, 0], state);
    assert.deepEqual(ctx.calls[1], ["clearRect", 0, 0, 78, 78], state);
    const sphere = conic(ctx);
    assert.ok(sphere, `${state}: a conic gradient`);
    assert.equal(sphere.stops.at(0)[0], 0);
    assert.equal(sphere.stops.at(-1)[0], 1);
    assert.equal(sphere.stops.at(0)[1], sphere.stops.at(-1)[1], `${state}: closed on itself`);
    const glows = ctx.calls.filter((c) => c[0] === "set" && c[1] === "shadowColor");
    assert.equal(glows.length, state === "quiet" ? 1 : 3, `${state}: a glow except while quiet, and the inner shadows`);
    assert.equal(count(ctx, "clip"), state === "quiet" ? 1 : 2, `${state}: inner shadows clipped to the sphere`);
  }
});

test("resting is the aurora, closed on itself: violet, teal, peach, violet; the rest of the picture is still", () => {
  const ctx = fakeCtx();
  drawOrb(ctx, frame("resting"));
  assert.deepEqual(
    conic(ctx).stops.map((s) => s[1]),
    ["rgba(139,124,255,1.000)", "rgba(94,234,212,1.000)", "rgba(253,186,140,1.000)", "rgba(139,124,255,1.000)"],
  );
  assert.deepEqual(conic(ctx).stops.map((s) => s[0]), [0, 0.35, 0.7, 1], "the prototype's stops");
  assert.equal(count(ctx, "stroke"), 0, "no ring and no arc");
});

test("needs you warms the gradient to amber, pink and gold, with an amber glow", () => {
  const ctx = fakeCtx();
  drawOrb(ctx, frame("needs"));
  assert.deepEqual(
    conic(ctx).stops.map((s) => s[1]),
    ["rgba(253,186,116,1.000)", "rgba(251,113,133,1.000)", "rgba(253,230,138,1.000)", "rgba(253,186,116,1.000)"],
  );
  const glow = ctx.calls.find((c) => c[0] === "set" && c[1] === "shadowColor");
  assert.ok(glow[2].startsWith("rgba(252,153,89,"), "amber glow");
  assert.equal(count(ctx, "stroke"), 0);
});

test("quiet is grey-violet at 55 percent with no glow", () => {
  const ctx = fakeCtx();
  drawOrb(ctx, frame("quiet"));
  assert.ok(ctx.calls.some((c) => c[0] === "set" && c[1] === "globalAlpha" && c[2] === 0.55));
  assert.deepEqual(conic(ctx).stops.map((s) => s[1]), ["rgba(107,102,158,1.000)", "rgba(77,115,122,1.000)", "rgba(107,102,158,1.000)"], "grey violet and grey teal");
  assert.equal(count(ctx, "stroke"), 0);
});

test("listening draws two teal rings that grow with the level; thinking draws a violet arc of 150 degrees", () => {
  const quiet = fakeCtx();
  drawOrb(quiet, frame("listening", { level: 0, level2: 0 }));
  const loud = fakeCtx();
  drawOrb(loud, frame("listening", { level: 1, level2: 1 }));
  const rings = (ctx) => ctx.calls.filter((c) => c[0] === "arc" && c[5] === Math.PI * 2 && c[3] > 15 && c[3] < 39);
  assert.equal(count(quiet, "stroke"), 2);
  assert.equal(count(loud, "stroke"), 2);
  assert.equal(rings(quiet).length, 2);
  const [a0, b0] = rings(quiet).map((c) => c[3]);
  const [a1, b1] = rings(loud).map((c) => c[3]);
  assert.ok(a1 > a0 && b1 > b0, "the rings open with the voice");
  assert.ok(b0 > a0 && b1 > a1, "the second ring is outside the first");
  assert.ok(a0 > 15 && Math.max(a1, b1) <= 39, "outside the sphere at rest, inside the canvas at full level");
  // As the prototype draws them (proto/orb.ts): at 74 and 92 of a 96 px box round a 48 px sphere.
  assert.ok(Math.abs(a0 - ((15 * 74) / 48 - 0.75)) < 1e-9 && Math.abs(b0 - ((15 * 92) / 48 - 0.75)) < 1e-9, "the prototype's rings");
  assert.ok(loud.calls.some((c) => c[0] === "set" && c[1] === "strokeStyle" && String(c[2]).startsWith("rgba(94,234,212,")), "teal");

  const think = fakeCtx();
  drawOrb(think, frame("thinking", { spin: 2 }));
  assert.equal(count(think, "stroke"), 1);
  const arc = think.calls.filter((c) => c[0] === "arc").pop();
  assert.ok(Math.abs(arc[5] - arc[4] - (150 * Math.PI) / 180) < 1e-9, "about 150 degrees");
  assert.equal(arc[4], 2, "from the turn");
  assert.ok(think.calls.some((c) => c[0] === "set" && c[1] === "strokeStyle" && String(c[2]).startsWith("rgba(139,124,255,")), "violet");
});

test("reduced motion: no ring and no arc; listening and thinking differ by the colour of the glow", () => {
  const glowOf = (state) => {
    const ctx = fakeCtx();
    drawOrb(ctx, frame(state, { reduced: true }));
    assert.equal(count(ctx, "stroke"), 0, state);
    return ctx.calls.find((c) => c[0] === "set" && c[1] === "shadowColor")[2];
  };
  assert.ok(glowOf("listening").startsWith("rgba(94,234,212,"));
  assert.ok(glowOf("thinking").startsWith("rgba(140,125,255,"));
});

test("without conic gradients the sphere still draws, with a linear one", () => {
  const ctx = fakeCtx();
  const plain = new Proxy(ctx, { get: (t, n) => (n === "createConicGradient" ? undefined : t[n]) });
  drawOrb(plain, frame("resting"));
  assert.ok(ctx.gradients.some((g) => g.kind === "createLinearGradient"));
});

test("the warm edge: three sides, amber to pink to gold; nothing when nothing waits", () => {
  const off = fakeCtx();
  drawEdge(off, 400, 46, 2, 28, false);
  assert.equal(count(off, "stroke"), 0);
  const on = fakeCtx();
  drawEdge(on, 400, 46, 2, 28, true);
  assert.equal(count(on, "stroke"), 2, "a wide soft one and a thin bright one");
  const g = on.gradients[0];
  assert.deepEqual(g.stops.map((s) => s[1]), ["rgba(253,186,116,1.000)", "rgba(251,113,133,1.000)", "rgba(253,230,138,1.000)"]);
  assert.equal(count(on, "arcTo"), 4, "the two bottom corners, twice");
});

// ---------------------------------------------------------------- lifecycle

let tick = 0;
/** One set on a fake theme, a fake clock, a fake page and a fake loudness. */
function setup({ motion } = {}) {
  const own = new Disposer();
  const theme = { dataset: motion ? { motion } : {} };
  const listeners = new Set();
  const page = { hidden: false };
  const ctxs = [];
  document.visibilityState = "visible";
  const proto = Object.getPrototypeOf(document.createElement("canvas"));
  proto.getContext = function () {
    const ctx = fakeCtx();
    ctxs.push(ctx);
    return ctx;
  };
  const set = createOrbSet({
    own,
    theme,
    clock: () => tick,
    hidden: () => page.hidden,
    scale: () => 1.5,
    streams: { voiceLevel: (fn) => (listeners.add(fn), () => listeners.delete(fn)) },
  });
  const shown = { value: true };
  const orb = set.orb(30, () => shown.value);
  const run = (ms = 40) => {
    tick += ms;
    const [id, fn] = [...queue][0] ?? [];
    if (id === undefined) return false;
    queue.delete(id);
    fn();
    return true;
  };
  const hide = (hidden) => {
    page.hidden = hidden;
    document.visibilityState = hidden ? "hidden" : "visible";
    document.fire("visibilitychange");
  };
  return { own, theme, set, orb, shown, listeners, ctxs, run, hide };
}
const idle = (s) => assert.deepEqual([queue.size, s.listeners.size], [0, 0]);

test("it draws once at the start and once on a change of state; the same state draws nothing", () => {
  queue.clear();
  const s = setup();
  const ctx = s.ctxs[0];
  const clears = () => count(ctx, "clearRect");
  assert.equal(clears(), 1, "once when it is made");
  assert.equal(s.orb.canvas.width, 117, "the canvas is 2.6 times the box, times the pixel ratio");
  assert.equal(s.orb.canvas.height, 117);
  s.set.set("resting");
  s.set.refresh();
  assert.equal(clears(), 1);
  s.set.set("needs");
  assert.equal(clears(), 2);
  s.set.set("resting");
  assert.equal(clears(), 3);
  idle(s);
  s.own.dispose();
});

/** Runs the frames that wait, to the end of a fade. */
const settle = (s) => {
  let frames = 0;
  while (queue.size > 0 && frames < 100) {
    s.run(16);
    frames += 1;
  }
  return frames;
};
const draws = (ctx) => ctx.calls.filter((c) => c[0] === "drawImage").length;

test("into Quiet and out of it the orb dims: one picture fades into the other, then no frame waits", () => {
  queue.clear();
  const s = setup();
  const ctx = s.ctxs[0];
  for (const state of ["quiet", "resting"]) {
    ctx.calls.length = 0;
    s.set.set(state);
    assert.equal(queue.size, 1, `${state}: a fade has begun`);
    assert.equal(count(ctx, "clearRect"), 0, "what was there stays until the first frame");
    const frames = settle(s);
    assert.ok(frames > 20 && frames < 40, `about half a second: ${frames} frames`);
    const alphas = ctx.calls.filter((c) => c[0] === "set" && c[1] === "globalAlpha").map((c) => c[2]).slice(0, (frames - 1) * 2);
    for (let i = 0; i < alphas.length; i += 2) assert.ok(Math.abs(alphas[i] + alphas[i + 1] - 1) < 1e-9, "the two parts make one whole");
    const fresh = alphas.filter((_, i) => i % 2 === 1);
    assert.deepEqual([...fresh].sort((a, b) => a - b), fresh, "it only goes one way");
    const after = ctx.calls.slice(ctx.calls.findLastIndex((c) => c[0] === "clearRect"));
    assert.equal(after.some((c) => c[0] === "drawImage"), false, "it ends on the plain picture");
    idle(s);
    assert.equal(s.set.loopOn(), false);
  }
  s.own.dispose();
});

test("turned back halfway, the fade starts from what is on the canvas", () => {
  queue.clear();
  const s = setup();
  s.set.set("quiet");
  for (let i = 0; i < 10; i += 1) s.run(16);
  const made = s.ctxs.length;
  s.set.set("resting");
  assert.equal(draws(s.ctxs[made]), 1, "the canvas as it is now is what it fades from");
  settle(s);
  idle(s);
  s.own.dispose();
});

test("the dimming is at once with reduced motion, off screen or on a hidden page; a page hidden midway ends it", () => {
  for (const how of ["reduced", "off", "page"]) {
    queue.clear();
    const s = setup(how === "reduced" ? { motion: "reduced" } : {});
    if (how === "off") s.shown.value = false;
    if (how === "page") s.hide(true);
    s.set.set("quiet");
    assert.equal(draws(s.ctxs[0]), 0, how);
    assert.equal(count(s.ctxs[0], "clearRect"), 2, how);
    idle(s);
    s.own.dispose();
  }
  queue.clear();
  const s = setup();
  s.set.set("quiet");
  s.run(16);
  s.hide(true);
  idle(s);
  s.own.dispose();
});

test("resting, needs you and quiet leave no timer and no frame pending", () => {
  queue.clear();
  const s = setup();
  for (const state of ["resting", "needs", "quiet", "resting"]) {
    s.set.set(state);
    s.set.refresh();
    s.set.motionChanged();
    settle(s);
    idle(s);
    assert.equal(s.set.loopOn(), false);
  }
  s.own.dispose();
});

test("listening runs one frame loop and listens to the loudness; leaving the state stops both", () => {
  queue.clear();
  const s = setup();
  const ctx = s.ctxs[0];
  s.set.set("listening");
  assert.deepEqual([queue.size, s.listeners.size], [1, 1]);
  const before = count(ctx, "clearRect");
  [...s.listeners][0]({ level: 0.9, who: "you" });
  for (let i = 0; i < 6; i += 1) assert.ok(s.run(), "a frame is always waiting");
  assert.equal(queue.size, 1, "never more than one");
  assert.ok(count(ctx, "clearRect") > before, "it draws while listening");
  s.set.set("thinking");
  assert.deepEqual([queue.size, s.listeners.size], [1, 0], "thinking has a loop and no loudness");
  s.set.set("resting");
  const last = settle(s);
  assert.ok(last > 20 && last < 40, `it sinks back in about 0.4 s: ${last} frames`);
  idle(s);
  s.own.dispose();
});

test("the rings follow the level stream", () => {
  queue.clear();
  const s = setup();
  const ctx = s.ctxs[0];
  s.set.set("listening");
  for (let i = 0; i < 4; i += 1) s.run();
  const radius = () => ctx.calls.filter((c) => c[0] === "arc" && c[3] > 15 && c[3] < 27).slice(-2).map((c) => c[3]);
  const calm = radius();
  [...s.listeners][0]({ level: 1, who: "you" });
  for (let i = 0; i < 20; i += 1) s.run();
  const loud = radius();
  assert.ok(loud[0] > calm[0], "the first ring opened");
  s.set.set("resting");
  s.own.dispose();
});

test("thinking turns the arc: the angle moves from frame to frame", () => {
  queue.clear();
  const s = setup();
  const ctx = s.ctxs[0];
  s.set.set("thinking");
  s.run();
  const start = () => ctx.calls.filter((c) => c[0] === "arc" && c.length === 6 && c[4] !== 0).slice(-1)[0]?.[4];
  const first = start();
  s.run(100);
  assert.notEqual(start(), first);
  s.own.dispose();
});

test("a hidden page stops the loop and the loudness; it comes back with the page", () => {
  queue.clear();
  const s = setup();
  s.set.set("listening");
  s.run();
  s.hide(true);
  idle(s);
  s.set.set("thinking");
  idle(s);
  s.hide(false);
  assert.equal(queue.size, 1);
  s.hide(true);
  idle(s);
  s.own.dispose();
});

test("an orb that is not on show starts nothing; it does when it is", () => {
  queue.clear();
  const s = setup();
  s.shown.value = false;
  s.set.set("listening");
  idle(s);
  s.shown.value = true;
  s.set.refresh();
  assert.deepEqual([queue.size, s.listeners.size], [1, 1]);
  s.own.dispose();
});

test("reduced motion starts no loop and no loudness; flipping it live starts or stops them", () => {
  queue.clear();
  const s = setup({ motion: "reduced" });
  s.set.set("listening");
  idle(s);
  s.set.set("thinking");
  idle(s);
  s.theme.dataset.motion = "full";
  s.set.motionChanged();
  assert.equal(queue.size, 1);
  s.theme.dataset.motion = "reduced";
  s.set.motionChanged();
  idle(s);
  s.own.dispose();
});

test("reduced motion draws the state again by colour when the setting changes", () => {
  queue.clear();
  const s = setup({ motion: "full" });
  const ctx = s.ctxs[0];
  s.set.set("listening");
  s.theme.dataset.motion = "reduced";
  s.set.motionChanged();
  const last = ctx.calls.filter((c) => c[0] === "clearRect").length;
  assert.ok(last > 0);
  const after = ctx.calls.slice(ctx.calls.findLastIndex((c) => c[0] === "clearRect"));
  assert.ok(after.some((c) => c[0] === "set" && c[1] === "shadowColor" && String(c[2]).startsWith("rgba(94,234,212,")), "a teal glow");
  assert.equal(after.filter((c) => c[0] === "stroke").length, 0, "no ring");
  s.own.dispose();
});

test("dispose stops the frame, the loudness and the page listener, in any state", () => {
  for (const state of ["listening", "thinking"]) {
    queue.clear();
    const s = setup();
    s.set.set(state);
    s.run();
    assert.ok(queue.size === 1);
    s.set.dispose();
    idle(s);
    s.set.set("listening");
    s.set.refresh();
    idle(s);
    assert.equal(document.listeners.get("visibilitychange")?.length ?? 0, 0);
    s.own.dispose();
  }
});

test("an orb taken out of the set stops asking for frames", () => {
  queue.clear();
  const s = setup();
  s.set.set("thinking");
  assert.equal(queue.size, 1);
  s.orb.remove();
  s.run();
  idle(s);
  s.own.dispose();
});

test("the warm edge is on only while the state is needs, and is drawn when it has a size", () => {
  queue.clear();
  const s = setup();
  const plate = { offsetWidth: 400, offsetHeight: 46 };
  const edge = s.set.edge(plate, 28);
  assert.equal(edge.node.dataset.on, "false");
  const ctx = s.ctxs.at(-1);
  s.set.set("needs");
  assert.equal(edge.node.dataset.on, "true");
  assert.equal(edge.node.width, 600, "400 px at 1.5");
  assert.ok(count(ctx, "stroke") >= 2);
  s.set.set("resting");
  assert.equal(edge.node.dataset.on, "false");
  idle(s);
  s.own.dispose();
});

test("an orb with its own view of the state: the bar at rest stays resting while the set is needs", () => {
  queue.clear();
  const s = setup();
  const calm = s.set.orb(30, () => true, undefined, false, (state) => (state === "needs" ? "resting" : state));
  s.set.set("needs");
  assert.equal(calm.state(), "resting", "needs shows as resting");
  assert.equal(s.orb.state(), "needs", "the others still turn warm");
  s.set.set("listening");
  assert.equal(calm.state(), "listening", "the other states pass through");
  calm.remove();
  s.set.set("resting");
  settle(s);
  idle(s);
  s.own.dispose();
});

test("into Listening the rings grow out of the sphere, with no jump; turned back halfway they sink from where they are", () => {
  queue.clear();
  const s = setup();
  const ctx = s.ctxs[0];
  const ring = () => {
    const after = ctx.calls.slice(ctx.calls.findLastIndex((c) => c[0] === "clearRect"));
    const at = after.findLastIndex((c) => c[0] === "stroke");
    return at < 0 ? null : after.slice(0, at).filter((c) => c[0] === "arc").at(-1)[3];
  };
  s.set.set("listening");
  const seen = [];
  for (let i = 0; i < 20; i += 1) {
    s.run(16);
    seen.push(ring() ?? 15);
  }
  assert.ok(seen[0] < 16, "from the edge of the sphere");
  assert.ok(seen.at(-1) > 24, String(seen.at(-1)));
  for (let i = 1; i < seen.length; i += 1) assert.ok(Math.abs(seen[i] - seen[i - 1]) < 2.5, "smoothly");
  s.set.set("resting");
  s.run(16);
  assert.ok(Math.abs((ring() ?? 15) - seen.at(-1)) < 2.5, "no jump back");
  settle(s);
  assert.equal(ring(), null);
  idle(s);
  s.own.dispose();
});

test("the bar's own orb lives at rest: one timer at a time, its colours drift; hidden, dimmed, off or reduced it stops", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  queue.clear();
  const s = setup();
  const on = { value: true };
  const orb = s.set.orb(30, () => true, undefined, false, undefined, () => on.value);
  const ctx = s.ctxs.at(-1);
  const pictures = () => count(ctx, "clearRect");
  const after = (ms) => {
    const before = pictures();
    for (let at = 0; at < ms; at += 42) t.mock.timers.tick(42);
    return pictures() - before;
  };
  const live = after(1000);
  assert.ok(live >= 22 && live <= 25, `about 24 a second: ${live}`);
  assert.equal(queue.size, 0, "no frame, only the timer");
  assert.equal(count(s.ctxs[0], "clearRect"), 1, "the others stay still");
  on.value = false;
  assert.ok(after(500) <= 1);
  on.value = true;
  s.set.refresh();
  assert.ok(after(500) > 9, "and goes on when it is seen again");
  s.hide(true);
  assert.equal(after(500), 0);
  s.hide(false);
  assert.ok(after(500) > 9);
  s.theme.dataset.motion = "reduced";
  s.set.motionChanged();
  assert.ok(after(500) <= 1);
  delete s.theme.dataset.motion;
  orb.set("quiet");
  settle(s);
  assert.equal(after(500), 0);
  s.own.dispose();
  assert.equal(after(500), 0);
});

test("no leaks: every listener, timer and frame of a set is gone with it", () => {
  queue.clear();
  const s = setup();
  s.set.set("listening");
  s.own.dispose();
  idle(s);
  leaks.assertNone("the orb set");
});
