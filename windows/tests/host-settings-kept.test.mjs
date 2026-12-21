// The settings of Plain's Settings that the app already keeps: read from the file under the app's names, saved back the same way.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readIsland } from "../src/contract/index.ts";
import { holds, keptSettings, settingsAreas, settingsChange } from "../src/host/settings.ts";
import { withChange } from "../src/host/real.ts";
import { DEFAULT_SETTINGS } from "../src/core/state.ts";

test("the kept settings come from the app's own fields; the rest are left out", () => {
  const file = { ...DEFAULT_SETTINGS, autostart: true, quietWhenBusy: false, screen: "cursor", language: "", voice: { ...DEFAULT_SETTINGS.voice, speak: false }, activeIntegrations: ["integration_spotify"] };
  assert.deepEqual(keptSettings(file, { locale: "fr" }), { launch: true, fullscreen: false, screen: "cursor", language: "fr", speak: false, music: true });
  assert.equal(keptSettings({ ...file, language: "" }).language, undefined, "the system's language, unknown here, is left out");
  assert.deepEqual(keptSettings(null), {});
  const areas = settingsAreas(file, null, { locale: "fr", screens: [{ id: "m1", name: "Left" }] });
  const read = readIsland({ prefs: areas.prefs }).prefs;
  assert.deepEqual(read.settings, areas.prefs.settings, "the contract reads them as they are");
  assert.deepEqual(read.lists.screens.map((s) => s.id), ["primary", "cursor", "m1"]);
});

test("each kept setting saves to the app's field, and the read-back holds it; one not kept is refused", () => {
  const base = { ...DEFAULT_SETTINGS, activeIntegrations: [] };
  const cases = [
    ["launch", true, (s) => s.autostart === true],
    ["fullscreen", false, (s) => s.quietWhenBusy === false],
    ["screen", "cursor", (s) => s.screen === "cursor"],
    ["language", "es", (s) => s.language === "es"],
    ["speak", false, (s) => s.voice.speak === false && s.voice.enabled === base.voice.enabled],
    ["music", true, (s) => s.activeIntegrations.includes("integration_spotify")],
  ];
  for (const [key, value, check] of cases) {
    const change = settingsChange({ type: "set-pref", pref: "setting", key, value });
    assert.ok(change !== null && !("reason" in change), key);
    const saved = withChange(base, change);
    assert.ok(check(saved), key);
    assert.ok(holds(saved, change), key);
  }
  const off = settingsChange({ type: "set-pref", pref: "setting", key: "mic", value: "x" });
  assert.ok("reason" in off);
});
