// The Voice light in the Plain theme's host: who has the microphone, and the
// switch that turns the voice off, or asks for the click that turns it on.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readIsland } from "../src/contract/index.ts";
import { DEFAULT_SETTINGS } from "../src/core/state.ts";
import { createHost } from "../src/host/host.ts";
import { lightsOf } from "../src/host/lights.ts";
import { withChange } from "../src/host/real.ts";
import { plainEars } from "../src/plain-ears.ts";
import { capState } from "../src/shell/caps.ts";

const settle = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r));
};

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const words = plainEars().port.words();
const hearOf = (voiceOn, mic, dictating = false) => lightsOf({ voiceOn, mic, dictating }, () => NOW, words).lights[1];

test("in use only while the microphone is open; idle when the voice is on; off when you turned it off", () => {
  assert.equal(hearOf(true, "open").state, "in-use");
  assert.equal(hearOf(true, "closed").state, "idle");
  assert.equal(hearOf(false, "closed").state, "off-by-you");
  assert.deepEqual(hearOf(true, "open").uses.map((u) => [u.id, u.who.name.text, u.what.text, u.since]), [["voice", "Koro", "Listening to the microphone", NOW]]);
  assert.deepEqual(hearOf(true, "closed").uses, []);
});

test("unknown until the settings and the microphone's state are read", () => {
  for (const [on, mic] of [[null, "open"], [true, null]]) {
    const lights = lightsOf({ voiceOn: on, mic, dictating: false }, () => NOW, words);
    assert.equal(lights.feed.state, "unavailable");
    assert.equal(lights.lights[1].state, "unknown");
  }
});

test("dictation is a use of its own, and the voice switch does not claim to stop it", () => {
  const on = hearOf(true, "closed", true);
  assert.equal(on.state, "in-use");
  assert.deepEqual(on.uses.map((u) => u.id), ["dictation"]);
  assert.deepEqual(on.turnOff, { ok: true });
  const off = hearOf(false, "closed", true);
  assert.equal(off.state, "in-use");
  assert.equal(off.turnOff.ok, false);
  assert.match(off.turnOff.reason.text, /dictation/i);
  assert.equal(off.uses[0].stop.ok, false);
});

test("See and Control stay unavailable, and the contract reads the lights", () => {
  const lights = lightsOf({ voiceOn: true, mic: "open", dictating: false }, () => NOW, words);
  assert.equal(lights.feed.state, "live");
  for (const at of [0, 2]) {
    assert.equal(lights.lights[at].feed.state, "unavailable");
    assert.equal(lights.lights[at].feed.words.text, "Koro cannot say yet what uses the screen, the microphone or the hands.");
    assert.equal(lights.lights[at].turnOff.ok, false);
  }
  assert.deepEqual(readIsland({ lights }).lights, lights);
});

test("the switch's row: on while idle, off while only dictation has the microphone", () => {
  const snap = (voiceOn, dictating) => ({ lights: lightsOf({ voiceOn, mic: "closed", dictating }, () => NOW, words) });
  assert.equal(capState(snap(true, false), "hear").kind, "on");
  assert.equal(capState(snap(false, false), "hear").kind, "off");
  assert.equal(capState(snap(false, true), "hear").kind, "off");
  assert.equal(capState(snap(true, true), "see").kind, "unavailable");
});

const fakeEars = () => {
  const on = {};
  const f = { on, status: "listening", emit: (name, value) => on[name]?.(value) };
  f.ears = plainEars({ on: async (name, h) => ((on[name] = h), () => delete on[name]), status: async () => f.status });
  return f;
};

test("the page's ears follow the voice's status and dictation's events", async () => {
  const f = fakeEars();
  let told = 0;
  const stop = f.ears.port.follow(() => (told += 1));
  await settle();
  assert.deepEqual(f.ears.port.now(), { mic: "open", dictating: false });
  f.emit("voice-status", "shortcut");
  assert.deepEqual(f.ears.port.now(), { mic: "closed", dictating: false });
  const before = told;
  for (const level of [0, 0.4, 0.2]) f.emit("dictation", { id: 7, phase: "level", text: "", level });
  assert.equal(f.ears.port.now().dictating, true);
  assert.equal(told, before + 1, "told once, not at every level");
  for (const phase of ["final", "cancelled", "failed"]) {
    f.emit("dictation", { id: 7, phase: "partial", text: "x", level: 0 });
    f.emit("dictation", { id: 7, phase, text: "", level: 0 });
    assert.equal(f.ears.port.now().dictating, false, phase);
  }
  stop();
  await settle();
  assert.deepEqual(Object.keys(f.on), []);
});

const open = async ({ voice = true, confirm } = {}) => {
  const f = fakeEars();
  const kept = { now: { ...DEFAULT_SETTINGS, voice: { ...DEFAULT_SETTINGS.voice, enabled: voice } }, saves: 0 };
  let stops = 0;
  const host = createHost(
    {
      sessions: async () => null,
      requests: async () => null,
      follow: async () => () => undefined,
      settings: { read: async () => kept.now, save: async (change) => ((kept.saves += 1), (kept.now = withChange(kept.now, change))) },
      ...(confirm ? { confirm } : {}),
      voice: {
        now: () => ({ state: "ready", reason: null, words: null, heard: null, question: null, turn: null }),
        follow: () => () => undefined,
        level: () => () => undefined,
        stop: () => (stops += 1),
        hush: () => undefined,
        answer: () => undefined,
      },
      ears: f.ears.port,
    },
    { now: () => NOW },
  );
  await host.ready();
  await settle();
  return { f, kept, host, stops: () => stops, hear: () => host.snapshot().lights.lights[1] };
};

test("turning Voice off stops what is being heard and keeps the voice off", async () => {
  const { f, kept, host, stops, hear } = await open();
  assert.equal(hear().state, "in-use");
  assert.deepEqual(await host.ask({ type: "set-light", light: "hear", on: false }), { ok: true });
  assert.equal(kept.now.voice.enabled, false);
  assert.equal(stops(), 1);
  f.emit("voice-status", "off");
  assert.equal(hear().state, "off-by-you");
  host.dispose();
  await settle();
  assert.deepEqual(Object.keys(f.on), []);
});

test("turning Voice on waits for the click on Koro's own toast", async () => {
  let answer = false;
  const asked = [];
  const { kept, host, hear } = await open({ voice: false, confirm: async (title) => (asked.push(title), answer) });
  const on = { type: "set-light", light: "hear", on: true };
  assert.deepEqual(await host.ask(on), { ok: true, waitingForClick: true });
  await settle();
  assert.equal(kept.saves, 0, "a no turns nothing on");
  answer = true;
  await host.ask(on);
  await settle();
  assert.equal(kept.now.voice.enabled, true);
  assert.deepEqual(asked, ["Turn on the microphone?", "Turn on the microphone?"]);
  assert.equal(hear().state, "in-use");
  host.dispose();
});

test("with no toast to ask with, the switch does not turn the microphone on", async () => {
  const { kept, host } = await open({ voice: false });
  assert.equal((await host.ask({ type: "set-light", light: "hear", on: true })).ok, false);
  assert.equal(kept.saves, 0);
  host.dispose();
});

test("See and Control cannot be switched", async () => {
  const { kept, host } = await open();
  for (const light of ["see", "act"]) {
    for (const on of [true, false]) assert.equal((await host.ask({ type: "set-light", light, on })).ok, false);
  }
  assert.equal(kept.saves, 0);
  host.dispose();
});

test("the light's words are in every language", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  const { strings } = JSON.parse(read("src/i18n/extra.json"));
  const keys = [...read("src/plain-ears.ts").matchAll(/\bt\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(keys.length, Object.keys(words).length);
  for (const key of keys) assert.deepEqual(Object.keys(strings[key] ?? {}).sort(), ["ar", "bn", "es", "fr", "hi", "id", "pt-BR", "ru", "zh-Hans"], key);
});
