// The quick controls, the bar's choices and the preferences of the Plain theme
// over Koro's settings (src/host/settings.ts), and its sounds
// (src/plain-sounds.ts). A fake port keeps the settings.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readIsland } from "../src/contract/index.ts";
import { DEFAULT_SETTINGS } from "../src/core/state.ts";
import { createHost } from "../src/host/host.ts";
import { withChange } from "../src/host/real.ts";
import { settingsAreas } from "../src/host/settings.ts";
import { newSounds, plainSounds } from "../src/plain-sounds.ts";

const tick = () => new Promise((resolve) => setImmediate(resolve));

async function open({ settings = DEFAULT_SETTINGS, broken = false, window, confirm } = {}) {
  const handlers = new Map();
  const kept = { now: structuredClone(settings), saves: 0 };
  const clock = { at: 1_000_000 };
  const port = {
    sessions: async () => null,
    requests: async () => null,
    follow: async (event, handler) => (handlers.set(event, handler), () => handlers.delete(event)),
    settings: {
      read: async () => structuredClone(kept.now),
      save: async (change) => {
        kept.saves += 1;
        await tick();
        if (!broken) kept.now = withChange(kept.now, change);
      },
    },
    ...(confirm ? { confirm } : {}),
  };
  const host = createHost(port, { now: () => (clock.at += 1000), ...(window ? { window } : {}) });
  await host.ready();
  return { host, kept, clock, send: (event, payload) => handlers.get(event)?.(payload), handlers };
}

test("the three areas are fed from the settings and pass the contract's reader", async () => {
  const { host } = await open();
  const snap = host.snapshot();
  const read = readIsland(snap);
  for (const name of ["quick", "bar", "prefs"]) {
    assert.equal(snap[name].feed.state, "live", name);
    assert.deepEqual(read[name], snap[name], name);
  }
  assert.equal(snap.music.feed.state, "unavailable", "the rest is as before");
  assert.deepEqual([snap.quick.quiet, snap.quick.voiceOn, snap.quick.mode, snap.quick.motion, snap.quick.look], [false, false, "follow", "follow", "glass"]);
  host.dispose();
});

test("a value missing, odd or from another Koro reads as the default", () => {
  const plain = settingsAreas({}, null);
  assert.deepEqual(settingsAreas({ plain: { quiet: "yes", mode: "light", motion: 3, look: "x", bar: { music: "often", ask: "never", __proto__: 1 }, shrinkAfter: 31, statusChip: "", foldAfter: 99 }, voice: null }, null), plain);
  for (const odd of [null, 5, "x", []]) assert.deepEqual(settingsAreas(odd, null), plain);
});

test("each quick control, bar choice and preference is saved, read back and told; nothing else of the settings moves", async () => {
  const { host, kept } = await open({ settings: { ...DEFAULT_SETTINGS, screen: "cursor", voice: { ...DEFAULT_SETTINGS.voice, enabled: true } } });
  const heard = new Set();
  host.subscribe((change) => Object.keys(change).forEach((key) => heard.add(key)));
  for (const ask of [
    { type: "set-quiet", on: true },
    { type: "set-motion", motion: "full" },
    { type: "set-mode", mode: "dark" },
    { type: "set-look", id: "glass" },
    { type: "set-bar-choice", part: "music", mode: "never" },
    { type: "set-bar-choice", part: "usage", mode: "always" },
    { type: "set-pref", pref: "shrinkAfter", value: 30 },
    { type: "set-pref", pref: "statusChip", value: "busy" },
    { type: "set-pref", pref: "foldAfter", value: 9 },
  ]) assert.deepEqual(await host.ask(ask), { ok: true }, JSON.stringify(ask));
  const { quick, bar, prefs } = host.snapshot();
  assert.deepEqual([quick.quiet, quick.motion, quick.mode], [true, "full", "dark"]);
  const mode = (part) => bar.choices.find((one) => one.part === part).mode;
  assert.deepEqual([mode("music"), mode("usage"), mode("who")], ["never", "always", "when-in-use"]);
  assert.deepEqual([prefs.shrinkAfter, prefs.statusChip, prefs.foldAfter], [30, "busy", 9]);
  assert.deepEqual([...heard].sort(), ["bar", "prefs", "quick"]);
  assert.equal(kept.now.screen, "cursor");
  assert.equal(kept.now.voice.enabled, true);
  host.dispose();
});

test("two changes at once are both kept", async () => {
  const { host, kept } = await open();
  await Promise.all([host.ask({ type: "set-quiet", on: true }), host.ask({ type: "set-motion", motion: "reduced" })]);
  assert.deepEqual([kept.now.plain.quiet, kept.now.plain.motion], [true, "reduced"]);
  host.dispose();
});

test("a change that was not saved says so, and the theme keeps what was there", async () => {
  const { host } = await open({ broken: true });
  const result = await host.ask({ type: "set-quiet", on: true });
  assert.equal(result.ok, false);
  assert.equal(host.snapshot().quick.quiet, false);
  host.dispose();
});

test("what cannot be is refused with a reason, and nothing is saved", async () => {
  const { host, kept } = await open();
  for (const ask of [
    { type: "set-mode", mode: "light" },
    { type: "set-look", id: "other" },
    { type: "set-bar-choice", part: "ask", mode: "never" },
    { type: "set-pref", pref: "size", value: 110 },
    { type: "set-hotkey", id: "talk", combo: "Ctrl+Alt+T" },
  ]) {
    const result = await host.ask(ask);
    assert.equal(result.ok, false, JSON.stringify(ask));
    assert.ok(result.reason.length > 4);
  }
  assert.equal(kept.saves, 0);
  host.dispose();
});

test("the voice goes off from here; on, only after the click on Koro's own toast, and a no keeps it off", async () => {
  const asked = [];
  let answer = false;
  const confirm = async (title, change, action) => (asked.push([title, action]), answer);
  const { host, kept } = await open({ confirm, settings: { ...DEFAULT_SETTINGS, voice: { ...DEFAULT_SETTINGS.voice, enabled: true } } });
  assert.deepEqual(await host.ask({ type: "set-voice", on: false }), { ok: true });
  assert.equal(kept.now.voice.enabled, false);
  const saves = kept.saves;
  assert.deepEqual(await host.ask({ type: "set-voice", on: true }), { ok: true, waitingForClick: true });
  await tick();
  await tick();
  assert.equal(kept.now.voice.enabled, false, "a no turns nothing on");
  assert.equal(kept.saves, saves);
  answer = true;
  assert.deepEqual(await host.ask({ type: "set-voice", on: true }), { ok: true, waitingForClick: true });
  for (let i = 0; i < 6; i += 1) await tick();
  assert.equal(kept.now.voice.enabled, true, "the click turns it on");
  assert.deepEqual(asked, [["Turn on the microphone?", "Turn on"], ["Turn on the microphone?", "Turn on"]]);
  host.dispose();
});

test("with no toast to ask with, the voice is not turned on", async () => {
  const { host, kept } = await open();
  const result = await host.ask({ type: "set-voice", on: true });
  assert.equal(result.ok, false);
  assert.equal(kept.now.voice.enabled, DEFAULT_SETTINGS.voice.enabled);
  host.dispose();
});

test("a change made in Koro's window reaches the theme", async () => {
  const { host, send } = await open();
  send("settings-changed", { ...DEFAULT_SETTINGS, plain: { ...DEFAULT_SETTINGS.plain, motion: "full" } });
  assert.equal(host.snapshot().quick.motion, "full");
  host.dispose();
});

test("hidden for a while: the time is told, showing again ends it, and no timer is left", async (t) => {
  const { host } = await open();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.deepEqual(await host.ask({ type: "hide-for", minutes: 60 }), { ok: true });
  assert.ok(host.snapshot().prefs.hiddenUntil > 0);
  t.mock.timers.tick(60 * 60_000);
  assert.equal(host.snapshot().prefs.hiddenUntil, null, "it comes back by itself");
  await host.ask({ type: "hide-for", minutes: 60 });
  await host.ask({ type: "hide-for", minutes: 0 });
  assert.equal(host.snapshot().prefs.hiddenUntil, null);
  host.dispose();
});

// ---------------------------------------------------------------- sounds

const req = (id, risk) => ({ id, sessionId: "s", from: "Codex", summary: "x", ...(risk ? { risk } : {}) });
const item = (id, kind) => ({ id, kind, text: id, attention: false });

test("what sounds: a new request by its kind, a new end, and nothing for what was there", () => {
  const was = { requests: [req("a")], waiting: [item("done:1", "finished")] };
  assert.deepEqual(newSounds(was, was), { request: null, ended: null });
  assert.equal(newSounds(was, { ...was, requests: [req("a"), req("b")] }).request, "approval");
  assert.equal(newSounds(was, { ...was, requests: [req("b", "ask")] }).request, "question");
  assert.equal(newSounds(was, { ...was, waiting: [item("done:1", "finished"), item("done:2", "finished")] }).ended, "finished");
  assert.equal(newSounds(was, { ...was, waiting: [item("failed:1", "failed"), item("done:2", "finished")] }).ended, "error");
  assert.equal(newSounds(was, { ...was, waiting: [item("w", "watch")] }).ended, null);
});

test("paused is silent; Quiet and a fullscreen app silence an end but never a request", async () => {
  let snap = { requests: [], waiting: [], quick: { quiet: false }, prefs: { hiddenUntil: null } };
  let tell = () => {};
  const played = [];
  const now = { paused: false, quietWhenBusy: true };
  let busy = false;
  let n = 0;
  const stop = plainSounds({ snapshot: () => snap, subscribe: (fn) => ((tell = fn), () => (tell = () => {})) }, { now: () => now, busy: async () => busy, play: (name) => played.push(name) });
  const next = async (patch) => ((snap = { ...snap, ...patch }), tell({}), await tick(), played.splice(0));
  const end = () => ({ waiting: [item(`done:${(n += 1)}`, "finished")] });
  const ask = () => ({ requests: [req(`r${(n += 1)}`)] });
  assert.deepEqual(await next(end()), ["finish"]);
  assert.deepEqual(await next({}), [], "once");
  busy = true;
  assert.deepEqual(await next(end()), []);
  assert.deepEqual(await next(ask()), ["approval"]);
  now.quietWhenBusy = false;
  assert.deepEqual(await next(end()), ["finish"]);
  assert.deepEqual(await next({ ...end(), quick: { quiet: true } }), []);
  assert.deepEqual(await next(ask()), ["approval"]);
  now.paused = true;
  assert.deepEqual(await next(ask()), []);
  now.paused = false;
  assert.deepEqual(await next({}), [], "what came while paused does not sound later");
  stop();
});
