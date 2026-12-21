// Music and timers in the Plain theme's host: Spotify's state while its integration is on, and timers kept by the host.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readIsland } from "../src/contract/index.ts";
import { createHost } from "../src/host/host.ts";
import { DONE_KEEP_MS, hostTimers } from "../src/host/timers.ts";
import { hostMusic, spotifyOn } from "../src/host/music.ts";

const settle = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r));
};

test("a timer runs, ends once with a sound, stays done a while, then goes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let clock = 0;
  const told = [];
  const ended = [];
  const timers = hostTimers(() => clock, (s) => told.push(s), (one) => ended.push(one.name.text));
  assert.deepEqual(timers.ask({ type: "start-timer", minutes: 5, name: "Tea" }), { ok: true });
  const [one] = timers.state().items;
  assert.equal(one.state, "running");
  assert.equal(one.endsAt, 300_000);
  assert.equal(one.total, 300);
  clock = 300_000;
  t.mock.timers.tick(300_000);
  assert.equal(timers.state().items[0].state, "done");
  assert.deepEqual(ended, ["Tea"]);
  clock += DONE_KEEP_MS;
  t.mock.timers.tick(DONE_KEEP_MS);
  assert.equal(timers.state().items.length, 0);
  assert.deepEqual(ended, ["Tea"]);
  // Read by the contract, each state is whole.
  for (const s of told) assert.deepEqual(readIsland({ timers: s }).timers, s);
  timers.dispose();
});

test("Stop ends a timer early, eight at most, and a timer that is gone says so", () => {
  const timers = hostTimers(() => 0, () => undefined);
  for (let i = 0; i < 8; i += 1) assert.equal(timers.ask({ type: "start-timer", minutes: 1 }).ok, true);
  assert.equal(timers.state().start.ok, false);
  assert.equal(timers.ask({ type: "start-timer", minutes: 1 }).ok, false);
  const id = timers.state().items[0].id;
  assert.deepEqual(timers.ask({ type: "stop-timer", id }), { ok: true });
  assert.equal(timers.state().items.length, 7);
  assert.equal(timers.ask({ type: "stop-timer", id }).ok, false);
  assert.equal(timers.ask({ type: "music-control", action: "next" }), null);
  timers.dispose();
});

const fakeMusic = () => {
  const handlers = { follow: null, artwork: null };
  const stops = { n: 0 };
  const sent = [];
  const port = {
    follow: async (h) => ((handlers.follow = h), () => ((stops.n += 1), (handlers.follow = null))),
    artwork: async (h) => ((handlers.artwork = h), () => ((stops.n += 1), (handlers.artwork = null))),
    refresh: async () => ({ running: true, track: { title: "Song", artist: "Band", album: "LP", duration: 200, artUrl: "a" }, playing: true, position: 10, positionAt: 1000 }),
    control: async (action) => (sent.push(action), true),
  };
  return { port, handlers, stops, sent };
};

test("music follows Spotify only while its integration is on, and its buttons reach it", async () => {
  const f = fakeMusic();
  const told = [];
  const music = hostMusic(f.port, (s) => told.push(s));
  assert.equal(music.state().feed.state, "unavailable");
  assert.equal((await music.ask({ type: "music-control", action: "next" })).ok, false);
  music.settingsChanged({ activeIntegrations: ["integration_spotify"] });
  await settle();
  let s = music.state();
  assert.equal(s.feed.state, "live");
  assert.equal(s.track.title.text, "Song");
  assert.deepEqual(s.position, { seconds: 10, at: 1000 });
  assert.equal(s.duration, 200);
  assert.equal(s.playPause.ok, true);
  assert.equal(s.cover, undefined);
  f.handlers.artwork({ artUrl: "a", dataUrl: "data:image/jpeg;base64,AAAA" });
  assert.equal(music.state().cover, "data:image/jpeg;base64,AAAA");
  f.handlers.follow({ running: true, track: { title: "Other", artist: "", album: "", duration: 0, artUrl: "b" }, playing: false, position: 0, positionAt: 0 });
  s = music.state();
  assert.equal(s.track.title.text, "Other");
  assert.equal(s.cover, undefined);
  assert.equal(s.playing, false);
  assert.deepEqual(await music.ask({ type: "music-control", action: "play-pause" }), { ok: true });
  assert.deepEqual(f.sent, ["playPause"]);
  for (const one of told) assert.deepEqual(readIsland({ music: one }).music, one);
  music.settingsChanged({ activeIntegrations: [] });
  assert.equal(f.stops.n, 2);
  assert.equal(music.state().feed.state, "unavailable");
  music.dispose();
});

test("spotifyOn reads the settings' integrations", () => {
  assert.equal(spotifyOn(null), false);
  assert.equal(spotifyOn({ activeIntegrations: ["integration_spotify"] }), true);
  assert.equal(spotifyOn({ activeIntegrations: "integration_spotify" }), false);
});

test("the host starts and stops timers from the theme's asks", async () => {
  const port = { sessions: async () => null, requests: async () => null, follow: async () => () => {} };
  const host = createHost(port, { now: () => 0 });
  await host.ready();
  assert.equal(host.snapshot().timers.feed.state, "live");
  assert.deepEqual(await host.ask({ type: "start-timer", minutes: 2, name: "Pasta" }), { ok: true });
  const [one] = host.snapshot().timers.items;
  assert.equal(one.name.text, "Pasta");
  assert.deepEqual(await host.ask({ type: "stop-timer", id: one.id }), { ok: true });
  assert.equal(host.snapshot().timers.items.length, 0);
  host.dispose();
});
