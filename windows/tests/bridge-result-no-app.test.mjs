// No app behind the page: __TAURI_INTERNALS__ is removed before the bridge is first loaded.

import { test } from "node:test";
import assert from "node:assert/strict";

delete globalThis.__TAURI_INTERNALS__;
const { Bridge, callResult } = await import("../src/core/bridge.ts");

test("callResult gives no-app", async () => {
  assert.deepEqual(await callResult("x"), { ok: false, error: { kind: "no-app" } });
});

test("call gives null and logs nothing", async () => {
  const original = console.error;
  const logged = [];
  console.error = (...a) => logged.push(a);
  try {
    assert.equal(await Bridge.idleSeconds(), null);
  } finally {
    console.error = original;
  }
  assert.equal(logged.length, 0);
});

test("callOrThrow rejects with an Error", async () => {
  await assert.rejects(Bridge.hooksPreview(true), (e) => e instanceof Error && e.message === "not running inside Peika");
});
