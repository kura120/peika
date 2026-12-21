// The glass page over the desktop (dev/glass-desktop.ts) sizes the theme as
// the prototype sizes its stage: drawn for 1440 × 900, half the fit above it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { zoomFor } from "../dev/glass-desktop.ts";

test("a 1440 × 900 screen draws the theme at its own size", () => {
  assert.equal(zoomFor(1440, 900, 100), 1);
});

test("a larger screen grows the theme half as much as a full fit", () => {
  // 2560 × 1392: the fit is 1.547 (the height), the zoom 1.273.
  assert.equal(zoomFor(2560, 1392, 100), 1.273);
  assert.equal(zoomFor(1920, 1032, 100), 1.073);
});

test("a smaller screen takes the full fit, so the theme still fits", () => {
  assert.equal(zoomFor(1280, 720, 100), 0.8);
});

test("Settings → Size multiplies the zoom; a size that is no number is 100 %", () => {
  assert.equal(zoomFor(1440, 900, 120), 1.2);
  assert.equal(zoomFor(1440, 900, Number.NaN), 1);
  assert.equal(zoomFor(1440, 900, 0), 1);
});
