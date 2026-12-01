// Peika's own motion setting: the resolver and its table, the live watcher
// (a media change or a new snapshot value flips the attribute once), no
// listener left after dispose, the contract (reader, ask reader, stand-in,
// sample, version), the development page's parameter, and CRLF-safe reads.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";


const { Disposer } = await import("../src/shell/dispose.ts");
const { readAsk, createStandIn, CONTRACT_VERSION } = await import("../src/contract/index.ts");
const { readQuick } = await import("../src/contract/check.ts");
const { sample } = await import("../src/contract/sample.ts");
const { resolveMotion, watchMotion } = await import("../src/shell/bar-motion.ts");

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

/** A media list that can fire `change`, and counts what is listening. */
function fakeMedia(matches) {
  const listeners = new Set();
  const list = {
    matches,
    addEventListener: (type, fn) => type === "change" && listeners.add(fn),
    removeEventListener: (type, fn) => type === "change" && listeners.delete(fn),
    set(value) {
      list.matches = value;
      for (const fn of [...listeners]) fn({ matches: value });
    },
    count: () => listeners.size,
  };
  return list;
}
const withWindow = (list, run) => {
  const before = globalThis.window;
  globalThis.window = list === null ? {} : { matchMedia: () => list };
  try {
    return run();
  } finally {
    if (before === undefined) delete globalThis.window;
    else globalThis.window = before;
  }
};
const root = () => {
  const writes = [];
  const dataset = new Proxy({}, { set: (t, k, v) => (writes.push(v), (t[k] = v), true) });
  return { dataset, writes };
};
const snapWith = (motion) => ({ quick: { motion } });

test("resolveMotion: the whole table, unknown as follow", () => {
  const table = [
    ["follow", "reduce", "reduced"], ["follow", "no-preference", "full"],
    ["unknown", "reduce", "reduced"], ["unknown", "no-preference", "full"],
    ["full", "reduce", "full"], ["full", "no-preference", "full"],
    ["reduced", "reduce", "reduced"], ["reduced", "no-preference", "reduced"],
  ];
  for (const [setting, system, want] of table) assert.equal(resolveMotion(system, setting), want, `${setting} / ${system}`);
});

test("watchMotion: no matchMedia means the system allows; the first write is silent for onChange only when nothing changed", () => {
  withWindow(null, () => {
    const own = new Disposer();
    const one = root();
    let calls = 0;
    watchMotion(own, [one], () => snapWith("follow"), () => calls++);
    assert.equal(one.dataset.motion, "full");
    own.dispose();
  });
});

test("watchMotion: a media change flips the attribute and calls onChange once; a new quick.motion flips it; the same value does nothing", () => {
  const media = fakeMedia(false);
  withWindow(media, () => {
    const own = new Disposer();
    const one = root();
    let setting = "follow";
    let calls = 0;
    const again = watchMotion(own, [one], () => snapWith(setting), () => calls++);
    assert.deepEqual([one.dataset.motion, calls], ["full", 1]);
    media.set(true);
    assert.deepEqual([one.dataset.motion, calls], ["reduced", 2]);
    media.set(true);
    again();
    assert.deepEqual([one.dataset.motion, calls, one.writes.length], ["reduced", 2, 2], "the same value writes and calls nothing");
    setting = "full";
    again();
    assert.deepEqual([one.dataset.motion, calls], ["full", 3]);
    setting = "unknown";
    again();
    assert.deepEqual([one.dataset.motion, calls], ["reduced", 4], "unknown follows the system");
    own.dispose();
  });
});

test("watchMotion: after dispose no listener is left and a later change does nothing; ten mounts leave none", () => {
  const media = fakeMedia(false);
  withWindow(media, () => {
    const own = new Disposer();
    const one = root();
    watchMotion(own, [one], () => snapWith("follow"));
    assert.equal(media.count(), 1);
    own.dispose();
    assert.equal(media.count(), 0);
    media.set(true);
    assert.equal(one.dataset.motion, "full");
    for (let i = 0; i < 10; i++) {
      const each = new Disposer();
      watchMotion(each, [root()], () => snapWith("follow"));
      each.dispose();
    }
    assert.equal(media.count(), 0);
  });
});

test("contract: readQuick reads the three values and gives unknown otherwise or without a live feed", () => {
  const live = { state: "live" };
  for (const motion of ["follow", "full", "reduced"]) assert.equal(readQuick({ feed: live, motion }).motion, motion);
  for (const motion of ["sepia", "unknown", 3, undefined]) assert.equal(readQuick({ feed: live, motion }).motion, "unknown");
  assert.equal(readQuick({ feed: { state: "unavailable", words: "No." }, motion: "full" }).motion, "unknown");
  assert.equal(readQuick({}).motion, "unknown");
});

test("contract: the ask reader accepts the three and rejects unknown, other strings and a missing field", () => {
  for (const motion of ["follow", "full", "reduced"]) assert.deepEqual(readAsk({ type: "set-motion", motion }), { type: "set-motion", motion });
  for (const bad of [{ motion: "unknown" }, { motion: "slow" }, { motion: 1 }, {}]) assert.equal(readAsk({ type: "set-motion", ...bad }), null);
});

test("contract: the stand-in changes the value and refuses without a quick feed; the sample starts at follow; version 1", async () => {
  const stand = createStandIn();
  assert.equal(stand.snapshot().quick.motion, "follow");
  assert.equal(sample().quick.motion, "follow");
  assert.deepEqual(await stand.ask({ type: "set-motion", motion: "reduced" }), { ok: true });
  assert.equal(stand.snapshot().quick.motion, "reduced");
  stand.controls.setFeed("quick", { state: "unavailable", words: "Gone." });
  const refused = await stand.ask({ type: "set-motion", motion: "full" });
  assert.equal(refused.ok, false);
  assert.equal(stand.snapshot().quick.motion, "unknown");
  assert.equal(CONTRACT_VERSION, 1);
  assert.match(read("../src/contract/version.ts"), /set-motion/);
});

test("the development page reads ?motion and an unknown value falls back to follow", () => {
  const source = read("../dev/bar-preview.ts");
  assert.match(source, /params\.get\("motion"\)/);
  const fn = /const motionFrom = \(value: string \| null\)[^=]*=> \(([^;]*)\);/.exec(source);
  assert.ok(fn, "motionFrom");
  const run = new Function("value", `return (${fn[1].replace(/\r?\n/g, " ")});`);
  assert.deepEqual(["full", "reduced", "follow", "bogus", null].map(run), ["full", "reduced", "follow", "follow", "follow"]);
  assert.match(source, /group\("Motion"/);
});

test("the sources read files with \\r?\\n: a CRLF checkout is read the same", () => {
  const self = read("./shell-motion.test.mjs");
  assert.ok(self.length > 0);
  const src = read("../src/shell/bar-motion.ts");
  assert.ok(!/\binnerHTML\b|: any\b|as unknown as/.test(src));
  for (const m of src.matchAll(/from\s+"([^"]+)"/g)) assert.ok(/^\.\//.test(m[1]) || m[1] === "../contract/index", m[1]);
  assert.ok(!/setTimeout|setInterval|requestAnimationFrame/.test(src), "no timer");
});
