// The hand-tracking library sends usage numbers to Google from 1.0 on, and Koro
// has no telemetry: the version is held, and the code that ships is read for
// anything that could send. The model is the file Google published.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const text = (path) => read(path).toString("utf8");
const PACKAGE = "node_modules/@mediapipe/tasks-vision";

test("the hand library is the pinned one, and holds nothing that sends", () => {
  assert.equal(JSON.parse(text("package.json")).dependencies["@mediapipe/tasks-vision"], "0.10.35", "an exact version");
  assert.equal(JSON.parse(text(`${PACKAGE}/package.json`)).version, "0.10.35");
  for (const file of ["vision_bundle.mjs", "wasm/vision_wasm_internal.js"]) {
    const code = text(`${PACKAGE}/${file}`);
    assert.ok(!/odml\.pa\.googleapis\.com|\/v1\/log\b|sendBeacon|x-goog-api-key/.test(code), `${file} sends`);
  }
  assert.ok(!/setInterval/.test(text(`${PACKAGE}/vision_bundle.mjs`)), "nothing is sent now and then");
});

test("the hand model is the one Google published", () => {
  assert.equal(createHash("sha256").update(read("assets/hand/hand_landmarker.task")).digest("hex"), "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1");
  assert.match(text("assets/hand/LICENSE"), /Apache License\s+Version 2\.0/);
});

test("the page may run the model, and may still reach nothing but the app", () => {
  const { csp, devCsp } = JSON.parse(text("src-tauri/tauri.conf.json")).app.security;
  for (const one of [csp, devCsp]) {
    assert.match(one, /script-src 'self' 'wasm-unsafe-eval';/);
    assert.ok(!/'unsafe-eval'/.test(one));
  }
  assert.match(csp, /connect-src 'self' ipc: http:\/\/ipc\.localhost$/);
});
