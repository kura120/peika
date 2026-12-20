// The dog's icons as drawn (scripts/koro-art.mjs).

import { test } from "node:test";
import assert from "node:assert/strict";
import { AMBER, appIcon, CREAM, SLATE, trayIcon, WHITE } from "../scripts/koro-art.mjs";

const at = (image, size, x, y) => [...image.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];

test("the large icon has both eyes, a nose and a clear corner", () => {
  const size = 128;
  const image = appIcon(size);
  // Places in the 1024 tile: the middle of each eye, of the nose, and the forehead between the eyes.
  const of = (x, y) => at(image, size, Math.round((x * size) / 1024), Math.round((y * size) / 1024));
  for (const [x, y] of [[440, 569], [584, 569], [512, 663]]) assert.deepEqual(of(x, y), [...SLATE, 255], `${x} ${y}`);
  assert.deepEqual(of(512, 560), [...CREAM, 255]);
  assert.deepEqual(at(image, size, 0, 0), [0, 0, 0, 0]);
});

test("the small head is even on both sides, at every size", () => {
  for (const size of [16, 20, 24, 32, 40]) {
    const image = appIcon(size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size / 2; x++) {
        const [left, right] = [at(image, size, x, y), at(image, size, size - 1 - x, y)];
        assert.ok(left.every((v, i) => Math.abs(v - right[i]) <= 12), `${size}: ${x},${y} ${left} ${right}`);
      }
    }
  }
});

test("the tray's dot is amber and only there when something waits", () => {
  const has = (image, colour) => {
    for (let i = 0; i < image.length; i += 4) if (image[i + 3] > 0 && colour.every((v, k) => v === image[i + k])) return true;
    return false;
  };
  for (const size of [16, 20, 24, 32, 48]) {
    assert.ok(has(trayIcon(size, "needs"), AMBER));
    for (const state of ["idle", "needs", "listening"]) assert.ok(has(trayIcon(size, state), WHITE));
    for (const state of ["idle", "listening"]) assert.ok(!has(trayIcon(size, state), AMBER));
  }
});

test("the head is whole: a round chin, never a flat cut", () => {
  for (const size of [16, 20, 24, 32, 48]) {
    for (const state of ["idle", "needs", "listening"]) {
      const image = trayIcon(size, state);
      const lit = (y) => Array.from({ length: size }, (_, x) => at(image, size, x, y)[3] / 255).reduce((a, b) => a + b, 0);
      const rows = Array.from({ length: size }, (_, y) => lit(y));
      const last = rows.findLastIndex((n) => n > 0);
      assert.ok(rows[last] <= size * 0.36, `${size} ${state}: the last row covers ${rows[last].toFixed(1)} px`);
      assert.ok(rows[last] < rows[last - 1], `${size} ${state}: it narrows to the chin`);
    }
  }
});
