// The shelf in the real host (src/host/shelf.ts): a drop the app reports, the
// ask that takes it, a file held for the next words, and removing Koro's copy.
// A fake port stands in for the app; no file is read or written.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { MAX_SHELF, readIsland } from "../src/contract/index.ts";
import { DEFAULT_SETTINGS } from "../src/core/state.ts";
import { createHost } from "../src/host/host.ts";
import { DROP_KEEP_MS, UNDO_MS, nameOf } from "../src/host/shelf.ts";
import { withChange } from "../src/host/real.ts";
import { watchLeaks } from "./leaks.mjs";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => {
  for (let at = 0; at < 6; at += 1) await tick();
};

let leaks;
beforeEach(() => {
  leaks = watchLeaks();
});
afterEach(() => {
  leaks.clear();
  leaks.restore();
});

const INBOX = "C:\\Users\\me\\AppData\\Local\\Peika\\inbox";

async function open({ shelf = true, refuse = new Set(), clock = { at: 1_000_000 } } = {}) {
  const did = [];
  let dropped = null;
  const kept = { now: { ...structuredClone(DEFAULT_SETTINGS), chatProvider: "ollama" } };
  const port = {
    sessions: async () => null,
    requests: async () => null,
    follow: async () => () => {},
    settings: { read: async () => structuredClone(kept.now), save: async (change) => void (kept.now = withChange(kept.now, change)) },
    chat: {
      send: (text, file) => (did.push(["send", text, file ?? null]), Promise.resolve({ text: "It is a list of pages." })),
      stop: async () => {},
      reset: async () => {},
      conversations: async () => [],
      read: async () => {
        throw new Error("none");
      },
      open: async () => {
        throw new Error("none");
      },
      live: async () => () => {},
      remove: async () => {},
      models: async () => [],
      pulls: async () => ({ remote: [], local: [] }),
      pickFolder: async () => null,
      openSession: async () => false,
      openUrl: async () => {},
      confirm: async () => false,
    },
    ...(shelf
      ? {
          shelf: {
            drops: async (handler) => {
              dropped = handler;
              return () => void (dropped = null);
            },
            take: async (path) => {
              did.push(["take", path]);
              if (refuse.has(path)) throw "Folders can't be dropped yet.";
              const name = nameOf(path);
              return { name, path: `${INBOX}\\${name}`, size: 2048 };
            },
            remove: async (path) => void did.push(["remove", path]),
            open: async (path) => {
              did.push(["open", path]);
              if (path.endsWith("locked.txt")) throw "Windows could not open it.";
            },
          },
        }
      : {}),
  };
  const host = createHost(port, { now: () => clock.at });
  await host.ready();
  await settle();
  return { host, did, clock, drop: (paths) => dropped?.(paths), following: () => dropped !== null };
}

const take = (host) => host.ask({ type: "shelf-take-drop" });

test("a drop the app reported, then the ask: the file is on the shelf by its name, and no path is in the snapshot", async () => {
  const { host, did, drop } = await open();
  assert.equal(host.snapshot().shelf.feed.state, "live");
  assert.equal(host.snapshot().shelf.room, MAX_SHELF);
  drop(["C:\\Users\\me\\Documents\\report.pdf", "C:\\Users\\me\\Pictures\\cat.png"]);
  assert.deepEqual(await take(host), { ok: true });
  const shelf = host.snapshot().shelf;
  assert.deepEqual(shelf.items.map((one) => [one.name.text, one.kind, one.from, one.bytes]), [
    ["cat.png", "picture", "dropped", 2048],
    ["report.pdf", "file", "dropped", 2048],
  ]);
  assert.equal(shelf.room, MAX_SHELF - 2);
  assert.ok(!JSON.stringify(host.snapshot()).includes("Users"), "no path anywhere in the snapshot");
  assert.ok(readIsland({ ...host.snapshot() }).shelf.items.length === 2, "the contract's reader keeps them");
  assert.deepEqual(did.filter(([what]) => what === "take").length, 2);
  // The same drop is not taken twice.
  const again = await take(host);
  assert.equal(again.ok, false);
  host.dispose();
  leaks.assertNone("after dispose");
});

test("the ask comes first and waits for the paths, a short time and with one timer", async () => {
  const { host, drop } = await open();
  const asked = take(host);
  await tick();
  assert.equal(leaks.counts().timers, 1, "one timer while the drop is on its way");
  drop(["C:\\a\\notes.txt"]);
  assert.deepEqual(await asked, { ok: true });
  assert.equal(leaks.counts().timers, 0);
  assert.equal(host.snapshot().shelf.items[0].name.text, "notes.txt");
  host.dispose();
});

test("a drop too old, none at all, or a copy refused: a reason, never a throw", async () => {
  const { host, drop, clock } = await open({ refuse: new Set(["C:\\a\\folder"]) });
  drop(["C:\\a\\old.txt"]);
  clock.at += DROP_KEEP_MS + 1;
  const late = take(host);
  await tick();
  host.dispose();
  const result = await late;
  assert.equal(result.ok, false);
  const second = await open({ refuse: new Set(["C:\\a\\folder"]) });
  second.drop(["C:\\a\\folder"]);
  const refused = await take(second.host);
  assert.deepEqual(refused, { ok: false, reason: "Folders can't be dropped yet." });
  second.drop([]);
  assert.equal((await take(second.host)).ok, false);
  assert.equal(second.host.snapshot().shelf.items.length, 0);
  second.host.dispose();
});

test("held for the next words: one at a time, it goes with the next question once, then the hold ends", async () => {
  const { host, did, drop } = await open();
  drop(["C:\\a\\one.txt", "C:\\a\\two.txt"]);
  await take(host);
  const [two, one] = host.snapshot().shelf.items;
  assert.deepEqual(await host.ask({ type: "shelf-send", id: one.id, to: { kind: "next-words" } }), { ok: true });
  assert.deepEqual(await host.ask({ type: "shelf-send", id: two.id, to: { kind: "next-words" } }), { ok: true });
  assert.deepEqual(host.snapshot().shelf.items.map((item) => item.heldFor), ["next-words", null], "a second replaces the first");
  // Holding sends nothing.
  assert.equal(did.filter(([what]) => what === "send").length, 0);
  await host.ask({ type: "send-words", text: "What is in it?", to: { kind: "peika" } });
  await settle();
  await host.ask({ type: "send-words", text: "And then?", to: { kind: "peika" } });
  await settle();
  assert.deepEqual(did.filter(([what]) => what === "send"), [
    ["send", "What is in it?", { name: "two.txt", path: `${INBOX}\\two.txt` }],
    ["send", "And then?", null],
  ]);
  assert.ok(host.snapshot().shelf.items.every((item) => item.heldFor === null));
  host.dispose();
});

test("remove takes it off at once and deletes Koro's copy only when Undo has passed; a model, a session and dragging out are not yet", async (t) => {
  const { host, did, drop, clock } = await open();
  drop(["C:\\a\\one.txt", "C:\\a\\two.txt"]);
  await take(host);
  const [two, one] = host.snapshot().shelf.items;
  assert.equal((await host.ask({ type: "shelf-send", id: one.id, to: { kind: "model", id: "m" } })).ok, false);
  assert.equal((await host.ask({ type: "shelf-send", id: one.id, to: { kind: "session", id: "s" } })).ok, false);
  assert.equal((await host.ask({ type: "shelf-drag-out", id: one.id })).ok, false);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.deepEqual(await host.ask({ type: "shelf-remove", id: one.id }), { ok: true });
  assert.deepEqual(host.snapshot().shelf.items.map((item) => item.id), [two.id]);
  assert.deepEqual(host.snapshot().shelf.undo, { name: one.name, until: clock.at + UNDO_MS });
  assert.deepEqual(did.filter(([what]) => what === "remove"), [], "nothing deleted while Undo can put it back");
  t.mock.timers.tick(UNDO_MS);
  await tick();
  assert.deepEqual(did.filter(([what]) => what === "remove"), [["remove", `${INBOX}\\one.txt`]], "only the inbox copy");
  assert.equal(host.snapshot().shelf.undo, undefined);
  assert.equal((await host.ask({ type: "shelf-remove", id: one.id })).ok, false);
  assert.equal((await host.ask({ type: "shelf-undo-remove" })).ok, false, "too late");
  host.dispose();
});

test("Undo puts it back in its place and nothing is deleted; a second removal deletes the first one's copy at once", async (t) => {
  const { host, did, drop } = await open();
  drop(["C:\\a\\one.txt", "C:\\a\\two.txt", "C:\\a\\three.txt"]);
  await take(host);
  const ids = host.snapshot().shelf.items.map((item) => item.id);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await host.ask({ type: "shelf-send", id: ids[1], to: { kind: "next-words" } });
  await host.ask({ type: "shelf-remove", id: ids[1] });
  assert.deepEqual(await host.ask({ type: "shelf-undo-remove" }), { ok: true });
  assert.deepEqual(host.snapshot().shelf.items.map((item) => item.id), ids, "back where it was");
  assert.equal(host.snapshot().shelf.items[1].heldFor, null, "no longer held");
  assert.equal(host.snapshot().shelf.undo, undefined);
  t.mock.timers.tick(UNDO_MS * 2);
  await tick();
  assert.deepEqual(did.filter(([what]) => what === "remove"), []);
  await host.ask({ type: "shelf-remove", id: ids[0] });
  await host.ask({ type: "shelf-remove", id: ids[2] });
  await tick();
  assert.deepEqual(did.filter(([what]) => what === "remove").map(([, path]) => path), [`${INBOX}\\three.txt`]);
  host.dispose();
  await tick();
  assert.deepEqual(did.filter(([what]) => what === "remove").map(([, path]) => path), [`${INBOX}\\three.txt`, `${INBOX}\\one.txt`], "closing deletes the one that waited");
});

test("open asks the app for Koro's copy, and says why when it cannot", async () => {
  const { host, did, drop } = await open();
  drop(["C:\\a\\cat.png", "C:\\a\\locked.txt"]);
  await take(host);
  const [locked, cat] = host.snapshot().shelf.items;
  assert.deepEqual(await host.ask({ type: "shelf-open", id: cat.id }), { ok: true });
  assert.deepEqual(await host.ask({ type: "shelf-open", id: locked.id }), { ok: false, reason: "Windows could not open it." });
  assert.deepEqual(did.filter(([what]) => what === "open").map(([, path]) => path), [`${INBOX}\\cat.png`, `${INBOX}\\locked.txt`]);
  assert.equal((await host.ask({ type: "shelf-open", id: "shelf-99" })).ok, false);
  host.dispose();
});

test("without the app's drops the shelf says why, and every shelf ask is refused", async () => {
  const { host } = await open({ shelf: false });
  const shelf = host.snapshot().shelf;
  assert.equal(shelf.feed.state, "unavailable");
  assert.equal(shelf.room, 0);
  assert.equal((await take(host)).ok, false);
  host.dispose();
});

test("dispose stops following drops and leaves nothing waiting", async () => {
  const { host, following } = await open();
  assert.ok(following());
  const asked = take(host);
  await tick();
  host.dispose();
  assert.equal(following(), false);
  assert.equal((await asked).ok, false);
  leaks.assertNone("after dispose");
});
