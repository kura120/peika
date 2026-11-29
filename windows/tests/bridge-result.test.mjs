// callResult, and call / callOrThrow built on it, with a stand-in for Tauri's invoke.

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { internals } from "./tauri.mjs";
import { Bridge, callResult, describeCallError } from "../src/core/bridge.ts";

const original = internals.invoke;
const originalError = console.error;
afterEach(() => {
  internals.invoke = original;
  console.error = originalError;
});

test("callResult: a value, null from Rust, and the thrown thing kept as cause", async () => {
  internals.invoke = async () => 42;
  assert.deepEqual(await callResult("x"), { ok: true, value: 42 });
  internals.invoke = async () => null;
  assert.deepEqual(await callResult("x"), { ok: true, value: null });
  internals.invoke = async () => { throw "boom"; };
  assert.deepEqual(await callResult("x"), {
    ok: false, error: { kind: "failed", command: "x", message: "boom", cause: "boom" },
  });
  const err = new Error("bad");
  internals.invoke = async () => { throw err; };
  const r = await callResult("x");
  assert.equal(r.ok, false);
  assert.equal(r.error.cause, err);
});

test("callResult: a long message is cut to 300 characters", async () => {
  internals.invoke = async () => { throw "a".repeat(500); };
  const r = await callResult("x");
  assert.equal(r.error.message.length, 300);
  assert.equal(r.error.cause.length, 500);
});

test("call: the value on success, null and one console.error on failure", async () => {
  internals.invoke = async () => 7;
  assert.equal(await Bridge.idleSeconds(), 7);
  const logged = [];
  console.error = (...a) => logged.push(a);
  const thrown = new Error("nope");
  internals.invoke = async () => { throw thrown; };
  assert.equal(await Bridge.idleSeconds(), null);
  assert.equal(logged.length, 1);
  assert.equal(logged[0][1], thrown);
});

test("callOrThrow: rejects with the very value that was thrown", async () => {
  const thrown = "string failure";
  internals.invoke = async () => { throw thrown; };
  await assert.rejects(Bridge.hooksPreview(true), (e) => e === thrown);
});

test("describeCallError: two lines, never the command", () => {
  assert.equal(describeCallError({ kind: "no-app" }), "Peika is not running");
  const line = describeCallError({ kind: "failed", command: "secret_cmd", message: "went wrong", cause: 1 });
  assert.equal(line, "went wrong");
  assert.ok(!line.includes("secret_cmd"));
});
