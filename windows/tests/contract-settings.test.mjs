// The settings Peika can keep for the theme's Settings (src/contract/): the
// size, the cards' sources, quiet hours, the sounds and the hotkeys. Plain Node.

import { test } from "node:test";
import assert from "node:assert/strict";
import { SETTINGS, SETTING_KEYS, HOTKEY_DEFAULTS, HOTKEY_FIXED, HOTKEY_IDS, createStandIn, hotkeyRefusal, readAsk } from "../src/contract/index.ts";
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

const WRONG = { bool: ["yes", 1, null], choice: ["nope", 5, ""], text: ["has space", "", 7, "x".repeat(41)], range: ["3", 1.5, -1000, 10_000, Number.NaN] };
const outside = (spec) => (spec.kind === "range" ? [spec.min - spec.step, spec.max + spec.step, spec.min + spec.step / 2] : []);

test("every setting is accepted in its good shape and refused out of kind, list or range", () => {
  assert.ok(SETTING_KEYS.length >= 30);
  for (const key of SETTING_KEYS) {
    const spec = SETTINGS[key];
    const good = readAsk({ type: "set-pref", pref: "setting", key, value: spec.def });
    assert.deepEqual(good, { type: "set-pref", pref: "setting", key, value: spec.def }, key);
    for (const value of [...WRONG[spec.kind], ...outside(spec)]) assert.equal(readAsk({ type: "set-pref", pref: "setting", key, value }), null, `${key} ${String(value)}`);
  }
  assert.equal(readAsk({ type: "set-pref", pref: "setting", key: "nope", value: true }), null);
  assert.equal(readAsk({ type: "set-pref", pref: "setting", value: true }), null);
});

test("the settings and the lists are read by known keys: a bad value or a long list is cut", () => {
  const full = readPrefs(sample().prefs);
  for (const key of SETTING_KEYS) assert.equal(full.settings[key], SETTINGS[key].def, key);
  assert.equal(full.lists.agents.length, 4);
  const odd = readPrefs({ feed: LIVE, settings: { launch: "yes", clock: "24", sensitivity: 99, speed: 12 }, lists: { agents: [{ key: "rogue", name: "x", file: "f", hook: true }], mics: Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, name: "M" })) } });
  assert.deepEqual(odd.settings, { clock: "24", speed: 12 });
  assert.equal(odd.lists.agents.length, 0);
  assert.equal(odd.lists.mics.length, 8);
  assert.equal(readPrefs({ feed: LIVE }).settings, undefined);
});

test("the stand-in keeps a setting, and the real port's refusal is plain", async () => {
  const host = createStandIn();
  assert.deepEqual(await host.ask({ type: "set-pref", pref: "setting", key: "clock", value: "24" }), { ok: true });
  assert.equal(host.snapshot().prefs.settings?.clock, "24");
  assert.equal((await host.ask({ type: "set-pref", pref: "setting", key: "clock", value: "30" })).ok, false);
  assert.equal(host.snapshot().prefs.settings?.clock, "24");
});
