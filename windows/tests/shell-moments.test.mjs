// The moments of light (src/shell/bar-moments*.ts, moments.css): the pure
// diff on pairs of snapshots, the player's throttle and suppression and clean
// up on a fake DOM, the bar playing them on its own nodes, what is left after
// dispose, and the CSS and sources as text. CRLF safe.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";
import { motionRules, motionViolations, fadeKeyframes } from "./motion-css.mjs";

const dom = installFakeDom();
const leaks = watchLeaks();
const { moments } = await import("../src/shell/bar-moments.ts");
const { createMoments, addLayers, THROTTLE_MS } = await import("../src/shell/bar-moments-play.ts");
const { Disposer } = await import("../src/shell/dispose.ts");
const { mountBar } = await import("../src/shell/bar.ts");
const { createStandIn, unavailable } = await import("../src/contract/index.ts");

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const SAMPLE = createStandIn().snapshot();
const live = { state: "live" };

afterEach(() => {
  leaks.clear();
  document.activeElement = null;
  document.listeners.clear();
});

// ------------------------------------------------------------ the pure diff

const withRoom = (s, count) => ({ ...s, requestRoom: { ...s.requestRoom, feed: live, count } });
const withJobs = (s, jobs) => ({ ...s, jobs: { ...s.jobs, feed: live, jobs } });
const withTimers = (s, state) => ({ ...s, timers: { ...s.timers, feed: live, items: s.timers.items.map((one) => ({ ...one, state })) } });
const withQuiet = (s, quiet) => ({ ...s, quick: { ...s.quick, feed: live, quiet } });
const kinds = (list) => list.map((one) => one.kind);
const flags = { first: false };

test("moments: a request arriving is the count going up, never down or the same", () => {
  assert.deepEqual(moments(withRoom(SAMPLE, 1), withRoom(SAMPLE, 2), flags), [{ kind: "request" }]);
  assert.deepEqual(moments(withRoom(SAMPLE, 2), withRoom(SAMPLE, 1), flags), []);
  assert.deepEqual(moments(withRoom(SAMPLE, 2), withRoom(SAMPLE, 2), flags), []);
});

test("moments: an answer lands when a question leaves, a stop finishes, or an undo went through", () => {
  const [first, ...rest] = SAMPLE.questions.questions;
  const questions = (list) => ({ ...SAMPLE, questions: { ...SAMPLE.questions, feed: live, questions: list } });
  assert.deepEqual(moments(questions([first, ...rest]), questions(rest), flags), [{ kind: "answer", target: first.id }]);
  assert.deepEqual(moments(questions(rest), questions([first, ...rest]), flags), [], "a question arriving is not an answer");

  const [job] = SAMPLE.jobs.jobs;
  const stopping = { ...job, state: "stopping" };
  assert.deepEqual(moments(withJobs(SAMPLE, [stopping]), withJobs(SAMPLE, []), flags), [{ kind: "answer", target: job.id }], "a stop that finished");
  assert.deepEqual(moments(withJobs(SAMPLE, [job]), withJobs(SAMPLE, []), { first: false, stopped: new Set([job.id]) }), [{ kind: "answer", target: job.id }], "a stop pressed here");

  const items = (undo) => ({ ...SAMPLE, happened: { ...SAMPLE.happened, feed: live, items: [{ ...SAMPLE.happened.items[0], undo }] } });
  assert.deepEqual(moments(items({ state: "undoable" }), items({ state: "undone" }), flags), [{ kind: "answer", target: SAMPLE.happened.items[0].id }]);
  assert.deepEqual(moments(items({ state: "undone" }), items({ state: "undone" }), flags), []);
});

test("moments: an agent finishing is its job leaving without a stop; a stop, an unknown job or another kind is not one", () => {
  const [job] = SAMPLE.jobs.jobs;
  assert.equal(job.kind, "agent");
  assert.deepEqual(moments(withJobs(SAMPLE, [job]), withJobs(SAMPLE, []), flags), [{ kind: "finish", target: job.id }]);
  assert.deepEqual(moments(withJobs(SAMPLE, [{ ...job, state: "unknown" }]), withJobs(SAMPLE, []), flags), [], "a job of unknown state leaving says nothing");
  assert.deepEqual(moments(withJobs(SAMPLE, [{ ...job, kind: "watch" }]), withJobs(SAMPLE, []), flags), [], "only an agent finishes");
  assert.deepEqual(moments(withJobs(SAMPLE, [job]), withJobs(SAMPLE, [job]), flags), []);
});

test("moments: a timer ending is running to done; quiet mode on is false to true and going off is nothing", () => {
  const [timer] = SAMPLE.timers.items;
  assert.deepEqual(moments(withTimers(SAMPLE, "running"), withTimers(SAMPLE, "done"), flags), [{ kind: "timer", target: timer.id }]);
  assert.deepEqual(moments(withTimers(SAMPLE, "done"), withTimers(SAMPLE, "done"), flags), []);
  assert.deepEqual(moments(withTimers(SAMPLE, "unknown"), withTimers(SAMPLE, "done"), flags), []);
  assert.deepEqual(moments(withQuiet(SAMPLE, false), withQuiet(SAMPLE, true), flags), [{ kind: "quiet" }]);
  assert.deepEqual(moments(withQuiet(SAMPLE, true), withQuiet(SAMPLE, false), flags), []);
});

test("moments: no snapshot before is the start-up, alone; equal snapshots give nothing", () => {
  assert.deepEqual(moments(null, SAMPLE, { first: true }), [{ kind: "start" }]);
  assert.deepEqual(moments(null, withRoom(SAMPLE, 5), { first: true }), [{ kind: "start" }]);
  assert.deepEqual(moments(SAMPLE, SAMPLE, flags), []);
  assert.deepEqual(moments(SAMPLE, structuredClone(SAMPLE), flags), []);
});

test("moments: a feed that is not live makes no finish, answer or timer", () => {
  const [job] = SAMPLE.jobs.jobs;
  const away = unavailable("The feed is away.");
  const jobsAway = { ...SAMPLE, jobs: { feed: away, jobs: [], stopEverything: SAMPLE.jobs.stopEverything } };
  assert.deepEqual(moments(withJobs(SAMPLE, [job]), jobsAway, flags), [], "a feed going away is not a job finishing");
  const questionsAway = { ...SAMPLE, questions: { feed: away, questions: [] } };
  assert.deepEqual(moments(SAMPLE, questionsAway, flags), []);
  const timersAway = { ...SAMPLE, timers: { ...SAMPLE.timers, feed: away, items: [] } };
  assert.deepEqual(moments(withTimers(SAMPLE, "running"), timersAway, flags), []);
  const happenedAway = { ...SAMPLE, happened: { feed: away, items: [] } };
  assert.deepEqual(moments(SAMPLE, happenedAway, flags), []);
  assert.deepEqual(moments(withQuiet(SAMPLE, false), { ...withQuiet(SAMPLE, true), quick: { ...SAMPLE.quick, feed: away, quiet: true } }, flags), []);
  assert.deepEqual(moments(withRoom(SAMPLE, 1), { ...SAMPLE, requestRoom: { ...SAMPLE.requestRoom, feed: away, count: 4 } }, flags), []);
  // And back from away: the first live snapshot has nothing to compare with.
  assert.deepEqual(moments(jobsAway, withJobs(SAMPLE, [job]), flags), []);
});

test("moments: the inputs are not changed", () => {
  const before = withRoom(withQuiet(SAMPLE, false), 1);
  const after = withRoom(withQuiet(withJobs(SAMPLE, []), true), 3);
  const stopped = new Set(["x"]);
  const copies = [structuredClone(before), structuredClone(after)];
  moments(before, after, { first: false, stopped });
  moments(null, after, { first: true });
  assert.deepEqual(before, copies[0]);
  assert.deepEqual(after, copies[1]);
  assert.deepEqual([...stopped], ["x"]);
  const got = kinds(moments(before, after, flags));
  assert.ok(got.includes("request") && got.includes("quiet"));
});

// ------------------------------------------------------------- the player

function fakeAnimation() {
  const listeners = new Map();
  const a = {
    cancelled: 0,
    addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: (type, fn) => listeners.set(type, (listeners.get(type) ?? []).filter((x) => x !== fn)),
    cancel() {
      a.cancelled += 1;
    },
    fire(type) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, target: a });
    },
    count: () => [...listeners.values()].flat().length,
  };
  return a;
}

function rig(options = {}) {
  const own = new Disposer();
  const root = document.createElement("div");
  root.dataset["motion"] = options.motion ?? "full";
  const mk = () => document.createElement("span");
  const nodes = { dot: mk(), glow: mk(), timer: mk(), lights: mk(), group: mk(), row: mk(), shine: mk(), band: mk() };
  const animations = [];
  for (const node of [nodes.shine, nodes.band]) {
    node.animate = (frames, timing) => {
      const a = fakeAnimation();
      a.frames = frames;
      a.timing = timing;
      animations.push(a);
      return a;
    };
  }
  const state = { now: 10_000, hidden: false, closing: false };
  const played = createMoments({
    own,
    root,
    now: () => state.now,
    visible: () => !state.hidden,
    closing: () => state.closing,
    rtl: options.rtl === true,
    nodes: {
      dots: () => [nodes.dot],
      glows: () => [nodes.glow],
      passes: () => [{ shine: nodes.shine, band: nodes.band, delay: 60, duration: 900 }],
      rows: (target) => (target === "j-here" ? [nodes.row] : []),
      settle: () => [nodes.group],
      timers: () => [nodes.timer],
      lights: () => [nodes.lights],
    },
  });
  const end = (node, name) => node.fire("animationend", { animationName: name, bubbles: true });
  const marked = () => Object.values(nodes).filter((node) => /pk-moment-/.test(node.className));
  return { own, root, nodes, animations, state, played, end, marked };
}

const ALL = [{ kind: "start" }, { kind: "open" }, { kind: "home" }, { kind: "request" }, { kind: "answer", target: "j-here" }, { kind: "finish", target: "j-here" }, { kind: "timer", target: "t" }, { kind: "quiet" }];

test("player: each moment puts its class on the node it is about, and the end takes it off", () => {
  const r = rig();
  r.played.play([{ kind: "request" }]);
  assert.ok(r.nodes.dot.classList.contains("pk-moment-request") && r.nodes.glow.classList.contains("pk-moment-request"));
  assert.equal(r.played.running(), 2);
  r.end(r.nodes.dot, "pk-moment-request-bloom");
  r.end(r.nodes.glow, "pk-moment-request-edge");
  assert.equal(r.nodes.dot.className, "");
  assert.equal(r.nodes.glow.className, "");
  assert.equal(r.played.running(), 0);

  r.state.now += 5000;
  r.played.play([{ kind: "answer", target: "gone" }]);
  assert.ok(r.nodes.group.classList.contains("pk-moment-answer"), "no row: the settle goes to the fallback");
  r.state.now += 5000;
  r.played.play([{ kind: "answer", target: "j-here" }, { kind: "finish", target: "j-here" }, { kind: "timer" }, { kind: "quiet" }]);
  assert.ok(r.nodes.row.classList.contains("pk-moment-answer"));
  assert.ok(r.nodes.row.classList.contains("pk-moment-finish") && r.nodes.dot.classList.contains("pk-moment-finish"), "the row bows out and the dot pulses");
  assert.ok(r.nodes.timer.classList.contains("pk-moment-timer") && r.nodes.lights.classList.contains("pk-moment-quiet"));
});

test("player: the pass of light is two Web Animations of transform and opacity, and both are dropped when they finish", () => {
  const r = rig();
  r.played.play([{ kind: "open" }]);
  assert.equal(r.animations.length, 2);
  const keys = new Set(r.animations.flatMap((a) => a.frames.flatMap((f) => Object.keys(f))));
  assert.deepEqual([...keys].sort(), ["offset", "opacity", "transform"]);
  assert.equal(r.animations[0].timing.delay, 60, "the wait is the animation's own delay");
  assert.equal(r.animations[0].timing.duration, 900);
  assert.equal(r.animations[1].frames[0].transform, "translateX(-110%)");
  assert.equal(r.animations[1].frames[1].transform, "translateX(330%)");
  assert.equal(r.played.running(), 1);
  for (const a of r.animations) a.fire("finish");
  assert.equal(r.played.running(), 0);
  assert.ok(r.animations.every((a) => a.count() === 0), "no listener left on a finished animation");

  const rtl = rig({ rtl: true });
  rtl.played.play([{ kind: "home" }]);
  assert.equal(rtl.animations[1].frames[0].transform, "translateX(110%)", "the light comes in from the other side");
});

test("throttle: the same kind within 2 s plays once, 2 s apart twice, different kinds do not throttle each other", () => {
  const r = rig();
  r.played.play([{ kind: "request" }]);
  r.end(r.nodes.dot, "pk-moment-request-bloom");
  r.end(r.nodes.glow, "pk-moment-request-edge");
  r.state.now += THROTTLE_MS - 1;
  r.played.play([{ kind: "request" }]);
  assert.equal(r.marked().length, 0, "less than 2 s later: not played");
  r.played.play([{ kind: "timer" }]);
  assert.ok(r.nodes.timer.classList.contains("pk-moment-timer"), "another kind is not held back");
  r.state.now += 1;
  r.played.play([{ kind: "request" }]);
  assert.ok(r.nodes.dot.classList.contains("pk-moment-request"), "2 s later: played again");

  const passes = rig();
  passes.played.play([{ kind: "open" }]);
  for (const a of passes.animations) a.fire("finish");
  passes.state.now += 1000;
  passes.played.play([{ kind: "open" }]);
  assert.equal(passes.animations.length, 2, "a pass is throttled too");
});

test("suppressed: nothing plays while the page is hidden, while closing, or under reduced or no motion value; none of it uses up the throttle", () => {
  const r = rig();
  r.state.hidden = true;
  r.played.play(ALL);
  assert.equal(r.marked().length, 0);
  assert.equal(r.animations.length, 0);
  r.state.hidden = false;
  r.state.closing = true;
  r.played.play(ALL);
  assert.equal(r.marked().length, 0);
  assert.equal(r.animations.length, 0);
  r.state.closing = false;
  r.root.dataset["motion"] = "reduced";
  r.played.play(ALL);
  assert.equal(r.marked().length, 0);
  assert.equal(r.animations.length, 0, "reduced: no Element.animate either");
  delete r.root.dataset["motion"];
  r.played.play(ALL);
  assert.equal(r.marked().length, 0, "no value: nothing moves");
  assert.equal(r.animations.length, 0);
  r.root.dataset["motion"] = "full";
  r.played.play([{ kind: "request" }]);
  assert.ok(r.nodes.dot.classList.contains("pk-moment-request"), "at the same instant, now that it may play");
});

test("cleanup: only the moment's own animation ends it; a node removed mid-moment leaves no class and no handle", () => {
  const r = rig();
  r.played.play([{ kind: "timer" }]);
  r.end(r.nodes.timer, "pk-bar-open");
  r.end(r.nodes.timer, "pk-moment-quiet-dim");
  assert.ok(r.nodes.timer.classList.contains("pk-moment-timer"), "another animation's end does not count");
  const icon = document.createElement("i");
  r.nodes.timer.append(icon);
  r.end(icon, "pk-moment-timer-bell");
  assert.equal(r.nodes.timer.className, "", "the end of a part's animation counts");

  r.state.now += 5000;
  r.played.play([{ kind: "request" }]);
  r.nodes.dot.isConnected = false;
  r.nodes.glow.isConnected = false;
  r.played.play([]);
  assert.equal(r.played.running(), 0, "a moment on a node that left is over");
  assert.equal(r.nodes.dot.className, "", "the class went with the moment");
  const listening = [...r.nodes.dot.listeners.values()].flat().length + [...r.nodes.glow.listeners.values()].flat().length;
  assert.equal(listening, 0);
  r.played.play(ALL.slice(0, 1));
  r.state.now += 5000;
  r.played.play([{ kind: "quiet" }, { kind: "timer" }]);
  r.played.stop();
  assert.equal(r.marked().length, 0, "stop ends everything at once");
  assert.equal(r.played.running(), 0);
});

test("reduced: no class and no Element.animate for any moment", () => {
  const r = rig({ motion: "reduced" });
  r.played.play(ALL);
  assert.equal(r.marked().length, 0);
  assert.equal(r.animations.length, 0);
  assert.equal(r.played.running(), 0);
});

test("leak-free: dispose cancels what runs, takes the classes off, leaves no listener and stops later moments", () => {
  const r = rig();
  const base = r.own.size;
  r.played.play(ALL);
  assert.ok(r.played.running() > 0 && r.own.size > base);
  r.own.dispose();
  assert.equal(r.played.running(), 0);
  assert.equal(r.marked().length, 0);
  assert.ok(r.animations.length > 0 && r.animations.every((a) => a.cancelled > 0 && a.count() === 0), "every animation was cancelled and let go");
  const left = Object.values(r.nodes).flatMap((node) => [...node.listeners.values()].flat());
  assert.equal(left.length, 0, "no listener on any node");
  const before = r.animations.length;
  r.state.now += 10_000;
  r.played.play(ALL);
  assert.equal(r.marked().length, 0);
  assert.equal(r.animations.length, before, "a later moment does nothing");
});

test("0 frames after: a run of the eight moments to the end asks for no frame and leaves nothing scheduled", () => {
  const asked = [];
  const had = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => (asked.push(fn), asked.length);
  try {
    const r = rig();
    for (const moment of ALL) {
      r.played.play([moment]);
      r.state.now += 2500;
    }
    for (const node of Object.values(r.nodes)) for (const name of ["pk-moment-start", "pk-moment-request", "pk-moment-answer", "pk-moment-finish", "pk-moment-timer", "pk-moment-quiet"]) if (node.classList.contains(name)) r.end(node, `${name}-end`);
    for (const a of r.animations) a.fire("finish");
    assert.equal(r.played.running(), 0);
    assert.equal(r.marked().length, 0, "no moment class is on a node at rest");
    assert.equal(asked.length, 0, "no animation frame was asked for");
    assert.equal(r.own.size, 1, "only the owner's own cleanup is left");
  } finally {
    globalThis.requestAnimationFrame = had;
  }
});

// ------------------------------------------------- the bar, on a fake DOM

const hostFor = (standIn, asked) => ({
  version: standIn.version,
  snapshot: () => standIn.snapshot(),
  subscribe: (l) => standIn.subscribe(l),
  ask: (r) => (asked.push(r), standIn.ask(r)),
  find: standIn.find,
  streams: standIn.streams,
});
const walk = (node) => [...node.walk()];
const withClass = (node, name) => walk(node).filter((e) => e.classList.contains(name));
const flush = () => new Promise((resolve) => setImmediate(resolve));
const GEOMETRY = ["set-press-areas", "set-dot-places"];
const realAsks = (asked) => asked.filter((call) => !GEOMETRY.includes(call.type));

test("the bar: the start-up plays once on the first snapshot, the opening plays on the plate, a request blooms the dot, and Esc stops it", async () => {
  const standIn = createStandIn();
  const asked = [];
  const root = dom.root();
  let t = 0;
  const bar = mountBar(root, hostFor(standIn, asked), { onHome() {}, now: () => (t += 3000) });
  const theme = root.children[0];
  assert.equal(theme.dataset["motion"], "full");
  const tab = withClass(theme, "pk-bar-tab")[0];
  const restDot = withClass(tab, "pk-bar-dot")[0];
  assert.ok(restDot.classList.contains("pk-moment-start"), "the start-up played on the dot");
  assert.ok(withClass(tab, "pk-bar-glow")[0].classList.contains("pk-moment-start"), "and the pass of light spreads from the glow layer");
  assert.equal(withClass(theme, "pk-bar-shine").length, 1, "one pass of light is built once, on the bar's plate");
  assert.equal(withClass(theme, "pk-bar-shine-band").length, 1);

  // A later snapshot is not a start-up.
  standIn.controls.setRequestRoom({ ...standIn.snapshot().requestRoom, count: 2 });
  restDot.fire("animationend", { animationName: "pk-moment-start-ring" });
  assert.ok(restDot.classList.contains("pk-moment-request"), "the request count went up: the dot blooms");
  assert.ok(!restDot.classList.contains("pk-moment-start"));

  // Opening the bar plays the pass; a request in the open bar blooms the bar's dot.
  bar.openBar();
  const barDot = withClass(theme, "pk-bar-dot").find((node) => node !== restDot);
  assert.equal(restDot.className, "pk-bar-dot pk-rest-dot", "opening the bar stopped what was running at rest");
  const room = standIn.snapshot().requestRoom;
  standIn.controls.setRequestRoom({ ...room, count: room.count + 1 });
  assert.ok(barDot.classList.contains("pk-moment-request"), "throttle is by kind and the kind is free again only after 2 s of the fake clock");
  document.fire("keydown", { key: "Escape", target: theme });
  assert.ok(!/pk-moment-/.test(barDot.className), "Esc stops the moment");
  assert.equal(document.activeElement, withClass(tab, "pk-dog")[0], "and focus goes back to the dog");

  assert.deepEqual(realAsks(asked), [], "no moment, open or snapshot change sent an ask");
  bar.dispose();
  assert.equal(withClass(root, "pk-bar-theme").length, 0);
  await flush();
});

test("the bar: an agent leaving on its own pulses the dot, and the leaving is drawn from the snapshot only", async () => {
  let t = 0;
  const standIn = createStandIn();
  const asked = [];
  const root = dom.root();
  const bar = mountBar(root, hostFor(standIn, asked), { onHome() {}, now: () => (t += 3000) });
  const theme = root.children[0];
  const restDot = withClass(theme, "pk-rest-dot")[0];
  restDot.fire("animationend", { animationName: "pk-moment-start-ring" });
  assert.ok(standIn.snapshot().jobs.jobs.some((job) => job.kind === "agent"));
  // Nobody pressed a stop in the bar: the jobs are simply gone from the snapshot.
  await standIn.ask({ type: "stop-everything" });
  assert.ok(restDot.classList.contains("pk-moment-finish"), "the dot pulses; the row is not on screen, so only the pulse plays");
  assert.deepEqual(realAsks(asked), [], "the bar asked nothing");
  bar.dispose();
});

test("the bar: ten mounts and unmounts leave no listener, timer or frame", () => {
  for (let i = 0; i < 10; i++) {
    const standIn = createStandIn();
    const root = dom.root();
    const bar = mountBar(root, hostFor(standIn, []), { onHome() {} });
    withClass(root.children[0], "pk-rest-dot")[0].fire("click");
    bar.dispose();
  }
  leaks.assertNone("after ten mounts");
  assert.equal([...document.listeners.values()].flat().length, 0);
});

// ---------------------------------------------------------- text checks

const strip = (code) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const css = read("../src/shell/moments.css");

test("moments.css: every animation sits under data-motion full, nothing loops, no reduced rule moves", () => {
  assert.deepEqual(motionViolations(css), []);
  const rules = motionRules(css);
  assert.ok(rules.length >= 8, `${rules.length} moving rules`);
  for (const rule of rules) {
    assert.equal(rule.media, null);
    for (const part of rule.selector.split(",")) assert.ok(part.includes('[data-motion="full"]'), `under full: ${part.trim()}`);
  }
  assert.ok(!/infinite/.test(css));
  for (const [, , fill] of css.matchAll(/animation:[^;]*?(\bforwards\b|\bboth\b)/g)) assert.fail(`a moment must not stay at rest: ${fill}`);
  for (const [name, body] of fadeKeyframes(css)) assert.ok(body !== null && !/transform/.test(body), `${name} is a fade`);
  assert.ok(!/data-motion="reduced"/.test(css), "under reduced the shell adds no class: no rule is needed");
});

test("moments.css: the layers are invisible at rest, forced colours draw no moment, every selector is under .pk-look", () => {
  const plain = strip(css);
  assert.match(plain, /\.pk-bar-shine,\s*\.pk-look \.pk-bar-glow\s*\{[^}]*opacity:\s*0/);
  assert.match(plain, /pointer-events:\s*none/);
  const forced = plain.split("@media (forced-colors: active)")[1] ?? "";
  assert.match(forced, /\.pk-bar-shine[\s\S]*?display:\s*none/);
  assert.match(forced, /\.pk-bar-glow[\s\S]*?display:\s*none/);
  for (const [, selectors] of plain.matchAll(/([^{}@]+)\{[^{}]*\}/g)) {
    for (const selector of selectors.split(",")) {
      const one = selector.trim();
      if (/^(\d+%|from|to)(,|$)/.test(one) || /^[\d%,\s]+$/.test(one)) continue;
      assert.match(one, /^\.pk-look/, one);
    }
  }
  for (const [, token] of plain.matchAll(/var\((--[\w-]+)/g)) assert.match(token, /^--look-/, token);
  assert.ok(!/\b(?:margin|padding|border|inset)-(?:left|right)\b/.test(plain), "logical properties");
});

test("the player: only transform and opacity move in the light pass, and the new files own no timer, no frame and no DOM global", () => {
  const play = strip(read("../src/shell/bar-moments-play.ts"));
  for (const line of play.split(/\r?\n/).filter((one) => /\.animate\(/.test(one))) {
    const keys = [...line.matchAll(/\{\s*(\w+):/g)].map((m) => m[1]);
    for (const key of keys) assert.ok(["opacity", "transform", "offset", "duration", "delay", "fill"].includes(key), `animated ${key}`);
  }
  assert.match(play, /opacity/);
  assert.match(play, /transform/);
  for (const file of ["bar-moments.ts", "bar-moments-play.ts"]) {
    const code = strip(read(`../src/shell/${file}`));
    for (const banned of ["requestAnimationFrame", "setTimeout", "setInterval", "innerHTML", "Math.random", "Date.now", "performance.now", "localStorage", "fetch("]) assert.ok(!code.includes(banned), `${file} has ${banned}`);
    for (const m of code.matchAll(/(?:from|import)\s+"([^"]+)"/g)) assert.ok(/^\.\//.test(m[1]) || m[1] === "../contract/index", `${file} imports ${m[1]}`);
    assert.ok(!/\bany\b\s*[;,)=>\]]|: any|as any|as unknown as/.test(code), `${file} has any`);
  }
  const pure = strip(read("../src/shell/bar-moments.ts"));
  assert.ok(!/\b(document|window|Date)\b/.test(pure), "the diff touches no DOM and no clock");
});

test("the development page: the button, each moment once, a press while running does nothing, one scene per moment", () => {
  const page = read("../dev/bar-preview.ts");
  assert.match(page, /momentsButton\.textContent = "Play the moments"/);
  assert.match(page, /if \(playing\) return;/);
  assert.match(page, /pause\(2500\)/);
  for (const name of ["start-up", "the bar opening", "Home arriving", "a request arriving", "an answer landing", "an agent finishing", "a timer ending", "quiet mode on"]) {
    assert.equal(page.split(`name: "${name}"`).length - 1, 1, `${name} once`);
  }
  for (const id of ["start", "open", "home", "request", "answer", "finish", "timer", "quiet"]) assert.match(page, new RegExp(`id: "moment-${id}"`));
  assert.match(page, /import "\.\.\/src\/shell\/moments\.css"/);
});
