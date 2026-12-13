// The settings Peika can keep for the theme's Settings (src/contract/): the
// size, the cards' sources, quiet hours, the sounds and the hotkeys. Plain Node.

import { test } from "node:test";
import assert from "node:assert/strict";
import { HOTKEY_DEFAULTS, HOTKEY_FIXED, HOTKEY_IDS, createStandIn, hotkeyRefusal, readAsk } from "../src/contract/index.ts";
import { readPrefs } from "../src/contract/check.ts";
import { sample } from "../src/contract/sample.ts";

const LIVE = { state: "live" };

test("the settings Peika keeps are read by known keys, and anything else falls back", () => {
  const full = readPrefs(sample().prefs);
  assert.equal(full.size, 100);
  assert.equal(full.notify?.mail, true);
  assert.equal(full.quietHours, "off");
  assert.deepEqual(full.sounds, { ui: true, volume: 60, needs: "chime" });
  assert.deepEqual(full.hotkeys, HOTKEY_DEFAULTS);
  const bad = readPrefs({ feed: LIVE, size: 300, quietHours: "noon", sounds: { ui: "yes", volume: 400, needs: "siren" }, hotkeys: { talk: "x".repeat(99) } });
  assert.equal(bad.size, undefined);
  assert.equal(bad.quietHours, undefined);
  assert.equal(bad.sounds?.volume, undefined);
  assert.equal(bad.sounds?.needs, undefined);
  assert.equal(bad.hotkeys?.talk, undefined);
});

test("set-pref reads the new prefs in their good shapes, and set-hotkey a known id with a short combo", () => {
  assert.deepEqual(readAsk({ type: "set-pref", pref: "size", value: 110, token: "x" }), { type: "set-pref", pref: "size", value: 110 });
  assert.equal(readAsk({ type: "set-pref", pref: "size", value: 7 }), null);
  assert.deepEqual(readAsk({ type: "set-pref", pref: "notify", source: "mail", value: false }), { type: "set-pref", pref: "notify", source: "mail", value: false });
  assert.equal(readAsk({ type: "set-pref", pref: "notify", source: "spam", value: false }), null);
  assert.deepEqual(readAsk({ type: "set-hotkey", id: "talk", combo: "Ctrl+Alt+T" }), { type: "set-hotkey", id: "talk", combo: "Ctrl+Alt+T" });
  assert.equal(readAsk({ type: "set-hotkey", id: "nope", combo: "Ctrl+Alt+T" }), null);
  assert.equal(readAsk({ type: "set-hotkey", id: "talk", combo: "x".repeat(99) }), null);
});

test("hotkeys: Ctrl K, the Win key, system keys and a bare key are refused", () => {
  assert.equal(HOTKEY_FIXED, "Ctrl+K");
  assert.equal(HOTKEY_IDS.length, 7);
  assert.equal(hotkeyRefusal("Ctrl+K"), "fixed");
  assert.equal(hotkeyRefusal("Win+T"), "win");
  assert.equal(hotkeyRefusal("Alt+F4"), "system");
  assert.equal(hotkeyRefusal("Enter"), "bare");
  assert.equal(hotkeyRefusal("Ctrl+Alt+T"), null);
});

test("the stand-in keeps a hotkey and the other settings, and refuses a taken or a kept combo", async () => {
  const host = createStandIn();
  assert.deepEqual(await host.ask({ type: "set-hotkey", id: "chats", combo: "Ctrl+Alt+C" }), { ok: true });
  assert.equal(host.snapshot().prefs.hotkeys?.chats, "Ctrl+Alt+C");
  assert.equal((await host.ask({ type: "set-hotkey", id: "shelf", combo: "Ctrl+Alt+C" })).ok, false);
  assert.equal((await host.ask({ type: "set-hotkey", id: "shelf", combo: "Ctrl+K" })).ok, false);
  assert.deepEqual(await host.ask({ type: "set-pref", pref: "volume", value: 20 }), { ok: true });
  assert.equal(host.snapshot().prefs.sounds?.volume, 20);
});
