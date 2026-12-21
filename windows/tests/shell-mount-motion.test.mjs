// The bar mounts with motion allowed and canvases that draw, as in the app on
// a system with animations on. Making an orb then asks at once which orbs are
// on show, so what those answers read must already exist: with reduced motion
// nothing asks, and a mistake here stays hidden (the Plain theme then fails to
// start on exactly the computers that have animations on).

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

installFakeDom();
const { mountBar } = await import("../src/shell/bar.ts");
const { createStandIn } = await import("../src/contract/index.ts");
const leaks = watchLeaks();
afterEach(() => leaks.clear());
globalThis.Path2D ??= class {};

/** A drawing context that takes every call and setting, and gives itself for what a call returns. */
const context = new Proxy(function () {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : context), set: () => true, apply: () => context });

for (const reduce of [false, true]) {
  test(`the bar mounts and goes, with canvases and motion ${reduce ? "reduced" : "allowed"}`, () => {
    const Proto = Object.getPrototypeOf(document.createElement("canvas"));
    const before = { getContext: Proto.getContext, matchMedia: globalThis.matchMedia, visible: document.visibilityState };
    Proto.getContext = () => context;
    document.visibilityState = "visible";
    globalThis.matchMedia = () => ({ matches: reduce, addEventListener() {}, removeEventListener() {} });
    try {
      const root = document.createElement("div");
      const bar = mountBar(root, createStandIn({ turns: true }), { locale: "en" });
      bar.dispose();
    } finally {
      if (before.getContext) Proto.getContext = before.getContext;
      else delete Proto.getContext;
      globalThis.matchMedia = before.matchMedia;
      document.visibilityState = before.visible;
    }
  });
}
