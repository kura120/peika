// The app behind the declarations (src/voice/app.ts): the real host on the
// app's own state, with Rust stood in for (tests/tauri.mjs). No island is
// built: Classic's ports (src/island/voice-ports.ts) are given its moves as plain
// functions, and the turn is stood in for.

import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { calls, emit, sent } from "./tauri.mjs";
import { createAppHost as hostOver, createAppRegistry, guardHost, readSetting, registryWords, withSetting } from "../src/voice/app.ts";
import { DEFAULT_SETTINGS, State } from "../src/core/state.ts";
import { SETTINGS } from "../src/capabilities/settings.ts";
import { searchUrl } from "../src/core/search.ts";

let went;

/** Ports that do nothing: these tests are of the app's side, not of a theme's (Plain's are in plain-voice.test.mjs). */
function ports() {
  went = [];
  const quiet = (over = {}) => new Proxy(over, { get: (o, key) => (key in o ? o[key] : () => undefined) });
  return {
    show: quiet({ place: () => ({ view: "overview", open: false }), screen: () => null }),
    ask: quiet({ paused: () => State.paused }),
    tell: quiet(),
  };
}

/** The turn that asks, when none runs: a view comes up at once. */
const turn = {
  place: () => ({ view: State.view, open: State.mode === "expanded" }),
  goTo: (view, after) => {
    went.push(view);
    after?.();
  },
  webSearched: () => {},
};

const createAppHost = (over) => hostOver(over, turn);

beforeEach(() => {
  calls.length = 0;
  State.settings = structuredClone(DEFAULT_SETTINGS);
  State.pendingApproval = null;
  State.paused = false;
  State.view = "overview";
  State.mode = "compact";
});

test("a setting is read and written by its path, and nothing else is touched", () => {
  const before = structuredClone(DEFAULT_SETTINGS);
  const after = withSetting(before, "voice.followUp", 15);
  assert.equal(readSetting(after, "voice.followUp"), 15);
  assert.equal(readSetting(before, "voice.followUp"), DEFAULT_SETTINGS.voice.followUp);
  assert.equal(after.voice.speak, before.voice.speak);
  assert.equal(readSetting(withSetting(before, "soundEnabled", false), "soundEnabled"), false);
  assert.equal(readSetting(before, "nothing.here"), undefined);
});

test("every setting of the schema exists in the app's settings", () => {
  for (const spec of SETTINGS) assert.notEqual(readSetting(DEFAULT_SETTINGS, spec.key), undefined, spec.key);
});

test("a setting changed is saved, and reads back", async () => {
  const host = createAppHost(ports());
  assert.equal(await host.setSetting("voice.speak", true), true);
  assert.equal(host.setting("voice.speak"), true);
  assert.equal(sent("save_settings").length, 1);
});

test("voice that stopped working is not listening, whatever its switch says", async () => {
  const host = createAppHost(ports());
  await Promise.resolve();
  State.settings.voice.enabled = true;
  assert.equal(host.listening(), true);
  emit("voice-status", "failed");
  assert.equal(host.listening(), false);
  emit("voice-status", "listening");
  assert.equal(host.listening(), true);
  State.settings.voice.enabled = false;
  assert.equal(host.listening(), false);
});

test("the displays include the main one and the one under the cursor", async () => {
  const host = createAppHost(ports());
  assert.deepEqual((await host.monitors()).map((m) => m.value), ["primary", "cursor"]);
});

test("the timer counts down in minutes and is cancelled", () => {
  const host = createAppHost(ports());
  assert.equal(host.timer(), null);
  host.setTimer(5, "tea");
  assert.deepEqual(host.timer(), { label: "tea", minutesLeft: 5 });
  assert.equal(host.cancelTimer(), true);
  assert.equal(host.cancelTimer(), false);
});

test("a web search that cannot be made says why, and opening one uses the engine chosen", async () => {
  const host = createAppHost(ports());
  // The stand-in for Rust answers null: no results came.
  const found = await host.webSearch("mount everest");
  assert.ok("results" in found || "error" in found);
  State.settings.searchEngine = "duckduckgo";
  host.openWebSearch("mount everest");
  assert.equal(sent("open_url").at(-1).url, "https://duckduckgo.com/?q=mount%20everest");
  assert.equal(searchUrl("a b", "nobody's"), "https://www.google.com/search?q=a%20b");
});

test("the registry of the app: every capability declared, and the screen is the island's", async () => {
  const registry = createAppRegistry(ports(), turn, () => ({ view: "prompt", subjects: [{ kind: "chat_model", id: "ollama/x", label: "x" }] }));
  assert.ok(registry.all().length >= 59);
  for (const name of ["pause_music", "show_view", "set_setting", "decline_permission", "undo", "more_tools", "escalate", "nothing"]) assert.ok(registry.get(name), name);
  // Approving a permission is nowhere: the one name for it only brings the card up, free, and asks nothing of Rust.
  assert.deepEqual(registry.all().filter((c) => /approve|allow/.test(c.name)).map((c) => [c.name, c.tier]), [["approve_permission_request", "free"]]);
  const snapshot = await registry.snapshot();
  assert.equal(snapshot.screen.view, "prompt");
});

test("the guard is a click on a toast Rust shows: with nobody to click, it is no", async () => {
  assert.equal(await guardHost.confirm({ title: "Quit Koro?", change: "Koro closes.", action: "Quit" }), false);
  assert.equal(sent("confirm_ask").length, 1);
  assert.equal(sent("toast_ask").length, 0, "the page shows no toast of its own for it");
});

test("the executor's lines are worded", () => {
  assert.equal(registryWords.which(["A", "B"]), "A or B?");
  assert.equal(registryWords.which(["A", "B", "C"]), "A, B or C?");
  assert.equal(registryWords.one("Spotify"), "Did you mean Spotify?");
  assert.ok(registryWords.notFound("x".repeat(100)).length < 60);
});
