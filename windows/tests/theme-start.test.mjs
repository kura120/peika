// The island's page chooses its theme at start (src/boot-choice.ts, main.ts),
// falls back to Classic when Plain does not start, and drives its window from
// the Plain theme's asks (src/plain-window.ts, src/host/drive.ts). Nothing of
// the app runs; the bridge goes to the test stand-in for Tauri.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chooseStart } from "../src/boot-choice.ts";
import { windowAreas, plainWindow } from "../src/plain-window.ts";
import { createHost } from "../src/host/host.ts";
import { emit, sent } from "./tauri.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(ROOT + path, "utf8");
const without = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** The parts of a start, counting what was loaded and what was told. */
function parts(boot, plainStart = async () => {}) {
  const seen = { classic: 0, plain: 0, cleared: 0, failed: 0, plainBoot: null };
  return {
    seen,
    boot: async () => boot,
    classic: async () => {
      seen.classic += 1;
      return { start: async () => {} };
    },
    plain: async () => {
      seen.plain += 1;
      return {
        start: async (given) => {
          seen.plainBoot = given;
          await plainStart(given);
        },
      };
    },
    clear: () => {
      seen.cleared += 1;
    },
    failed: async () => {
      seen.failed += 1;
    },
  };
}

test("the page loads the start of this run's theme, and only that one", async () => {
  for (const [boot, want] of [
    [{ theme: "classic" }, "classic"],
    [{ theme: "plain" }, "plain"],
    [{ theme: "glass" }, "classic"],
    [{}, "classic"],
    [null, "classic"],
  ]) {
    const p = parts(boot);
    assert.equal(await chooseStart(p), want, JSON.stringify(boot));
    assert.equal(p.seen.classic, want === "classic" ? 1 : 0);
    assert.equal(p.seen.plain, want === "plain" ? 1 : 0);
    assert.equal(p.seen.failed, 0);
  }
  const p = parts({ theme: "plain", breakTheme: false });
  await chooseStart(p);
  assert.deepEqual(p.seen.plainBoot, { theme: "plain", breakTheme: false }, "Plain is given the boot info");
});

test("a boot that fails reads as Classic", async () => {
  const p = parts(null);
  p.boot = async () => {
    throw new Error("no app");
  };
  assert.equal(await chooseStart(p), "classic");
});

test("a Plain start that throws clears the page, tells Rust once, and loads Classic", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const p = parts({ theme: "plain", breakTheme: true }, async (boot) => {
      if (boot.breakTheme) throw new Error("broken on purpose");
    });
    assert.equal(await chooseStart(p), "classic");
    assert.deepEqual([p.seen.plain, p.seen.cleared, p.seen.failed, p.seen.classic], [1, 1, 1, 1]);
    const missing = parts({ theme: "plain" });
    missing.plain = async () => {
      throw new Error("the chunk did not load");
    };
    assert.equal(await chooseStart(missing), "classic");
    assert.deepEqual([missing.seen.cleared, missing.seen.failed, missing.seen.classic], [1, 1, 1]);
  } finally {
    console.error = quiet;
  }
});

test("main.ts loads each start by a dynamic import, and the Classic start is today's island", () => {
  const main = without(read("src/main.ts"));
  assert.match(main, /import\("\.\/boot-classic"\)/);
  assert.match(main, /import\("\.\/boot-plain"\)/);
  assert.ok(!/from "\.\/boot-(?:classic|plain)"/.test(main), "neither start is imported statically");
  assert.ok(!/island\/|shell\/|host\//.test(main), "main.ts holds neither theme");
  const classic = read("src/boot-classic.ts");
  assert.match(classic, /export async function start\(\)/);
  assert.match(classic, /new Island\(root\)/);
});

test("the Plain start never says the island is ready for requests, nor that a card is shown, nor answers one", () => {
  const BANNED = /island_ready|islandReady|approval_shown|approvalShown|approval_(?:decision|answer|decline)|approvalDecision|approvalAnswer|approvalDecline/;
  assert.ok(BANNED.test("Bridge.islandReady()") && BANNED.test('"approval_shown"'), "the check sees a made-up sample");
  for (const file of ["src/boot-plain.ts", "src/plain-window.ts", "src/boot-choice.ts", "src/main.ts", "src/host/drive.ts"]) {
    assert.ok(!BANNED.test(without(read(file))), file);
  }
});

test("the Plain start tells Rust it is ready only after the first snapshot is in and drawn, and fails on purpose only when told", () => {
  const plain = without(read("src/boot-plain.ts"));
  const ready = plain.indexOf("await host.ready()");
  const painted = plain.indexOf("await painted()");
  const told = plain.indexOf("Bridge.themeReady()");
  assert.ok(ready > 0 && painted > ready && told > painted, "ready, then painted, then theme_ready");
  assert.match(plain, /if \(boot\.breakTheme\) throw/);
});

test("the press areas of the size on show reach Rust in the window's px; another size's wait for it", async () => {
  const theme = { dataset: { size: "rest" }, getBoundingClientRect: () => ({ left: 100, top: 0 }) };
  const caretWatch = new Map();
  const hovered = [];
  const root = { querySelector: () => theme, querySelectorAll: () => hovered, contains: (n) => n === box, addEventListener: (t, fn) => caretWatch.set(t, fn), removeEventListener: (t) => caretWatch.delete(t) };
  const realInput = globalThis.HTMLInputElement;
  const realElement = globalThis.HTMLElement;
  globalThis.HTMLInputElement ??= class {};
  globalThis.HTMLTextAreaElement ??= class {};
  const box = new globalThis.HTMLInputElement();
  const realDocument = globalThis.document;
  globalThis.document = { activeElement: null };
  let wake = null;
  const real = globalThis.MutationObserver;
  globalThis.MutationObserver = class {
    constructor(callback) {
      wake = callback;
    }
    observe() {}
    disconnect() {
      wake = null;
    }
  };
  try {
    const before = { areas: sent("set_island_areas").length, focus: sent("focus_window").length };
    const drive = plainWindow(root, { on: false });
    drive.pressAreas("rest", [{ x: 10, y: 0, width: 20, height: 20 }]);
    drive.pressAreas("bar", [{ x: 0, y: 0, width: 600, height: 48 }]);
    let areas = sent("set_island_areas").slice(before.areas);
    assert.deepEqual(areas, [{ areas: [[110, 0, 20, 20]] }], "only the size on show is sent");
    theme.dataset.size = "bar";
    wake();
    areas = sent("set_island_areas").slice(before.areas);
    assert.deepEqual(areas.at(-1), { areas: [[100, 0, 600, 48]] });
    assert.deepEqual(sent("focus_window").slice(before.focus), [{ focused: true }], "the open bar takes the keyboard");
    wake();
    assert.equal(sent("set_island_areas").slice(before.areas).length, 2, "the same areas are not sent twice");
    theme.dataset.size = "rest";
    wake();
    assert.deepEqual(sent("focus_window").slice(before.focus).at(-1), { focused: false }, "at rest it gives the keyboard back");
    // At rest the box takes the keyboard while it has the caret, and gives it back when the caret goes.
    const n = sent("focus_window").length;
    document.activeElement = box;
    caretWatch.get("focusin")();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(sent("focus_window").slice(n), [{ focused: true }], "the box at rest takes the keyboard");
    document.activeElement = null;
    caretWatch.get("focusout")();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(sent("focus_window").slice(n), [{ focused: true }, { focused: false }], "and gives it back");
    // A press outside the island, as the app's cursor watch sees it, takes the caret away.
    let blurred = 0;
    box.blur = () => {
      blurred += 1;
    };
    globalThis.HTMLElement = globalThis.HTMLInputElement;
    document.activeElement = box;
    caretWatch.get("focusin")();
    await Promise.resolve();
    await Promise.resolve();
    emit("press-outside", null);
    assert.equal(blurred, 1, "a press outside lets go of the caret");
    // The mouse let through: what was under it hears it leave, innermost first.
    const heard = [];
    const realPointer = globalThis.PointerEvent;
    globalThis.PointerEvent = class {
      constructor(type) {
        this.type = type;
      }
    };
    hovered.push({ dispatchEvent: (e) => heard.push(["bar", e.type]) }, { dispatchEvent: (e) => heard.push(["menu", e.type]) });
    emit("pointer-away", null);
    globalThis.PointerEvent = realPointer;
    assert.deepEqual(heard, [["menu", "pointerleave"], ["bar", "pointerleave"]]);
    drive.dispose();
    assert.equal(wake, null);
    assert.equal(caretWatch.size, 0);
  } finally {
    globalThis.MutationObserver = real;
    globalThis.document = realDocument;
    globalThis.HTMLElement = realElement;
    if (realInput === undefined) {
      delete globalThis.HTMLInputElement;
      delete globalThis.HTMLTextAreaElement;
    }
  }
});

test("areas with a bad number or no size are left out", () => {
  assert.deepEqual(
    windowAreas(
      [
        { x: 0, y: 0, width: 10, height: 10 },
        { x: Number.NaN, y: 0, width: 10, height: 10 },
        { x: 0, y: 0, width: 0, height: 10 },
        { x: 0, y: 0, width: 10, height: Number.POSITIVE_INFINITY },
      ],
      { left: 5, top: 1 },
    ),
    [[5, 1, 10, 10]],
  );
});

test("with a window drive the host does show, hide, Peika's window and the geometry; every other ask is unchanged", async () => {
  const done = [];
  const drive = {
    show: async () => (done.push("show"), true),
    hide: async () => (done.push("hide"), false),
    openSettings: async () => (done.push("settings"), true),
    pressAreas: (size, areas) => done.push(`areas ${size} ${areas.length}`),
    dotPlaces: () => done.push("dots"),
  };
  const port = { sessions: async () => null, requests: async () => null, follow: async () => () => {} };
  const host = createHost(port, { window: drive });
  await host.ready();
  assert.deepEqual(await host.ask({ type: "show" }), { ok: true });
  assert.equal((await host.ask({ type: "hide" })).ok, false, "a drive that could not hide says so");
  assert.deepEqual(await host.ask({ type: "open-settings" }), { ok: true });
  assert.deepEqual(await host.ask({ type: "set-press-areas", size: "bar", areas: [{ x: 0, y: 0, width: 5, height: 5 }] }), { ok: true });
  assert.deepEqual(await host.ask({ type: "set-dot-places", places: { rest: { x: 1, y: 1 }, bar: { x: 1, y: 1 }, home: { x: 1, y: 1 } } }), { ok: true });
  assert.deepEqual(done, ["show", "hide", "settings", "areas bar 1", "dots"]);
  assert.equal((await host.ask({ type: "send-words", text: "hi", to: { kind: "peika" } })).ok, false);
  assert.equal((await host.ask({ type: "set-press-areas" })).ok, false, "a malformed ask never reaches the drive");
  assert.equal(done.length, 5);
  const throwing = createHost(port, { window: { ...drive, show: async () => { throw new Error("gone"); } } });
  assert.equal((await throwing.ask({ type: "show" })).ok, false, "a drive that throws gives a reason");
  host.dispose();
  throwing.dispose();
  assert.equal((await host.ask({ type: "show" })).ok, false, "a disposed host drives nothing");
  assert.equal(done.length, 5);
});
