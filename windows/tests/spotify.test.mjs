// The Spotify rules the page keeps (src/core/spotify.ts). The MPRIS side —
// metadata, position, the bus itself — is tested in src-tauri/src/spotify.rs.

import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { emit, sent } from "./tauri.mjs";
import { installFakeDom } from "./fakedom.mjs";
import {
  IDLE_SPOTIFY, SPOTIFY_ID, Spotify, currentArtwork, desktopDances, formatTime, isAd, islandDances,
  marquee, musicCardShown, musicPlaying, nowPlayingLine, spotifyPosition, volumeLevel, withPlaying,
} from "../src/core/spotify.ts";
import { EXPANDED_W, MUSIC_CARD_GAP, MUSIC_CARD_W, PANEL_W, islandSize, nowPlayingRoom } from "../src/core/layout.ts";
import { DEFAULT_SETTINGS, State } from "../src/core/state.ts";
import { loadLanguage, lookup, setLanguage } from "../src/i18n/i18n.ts";

await loadLanguage("fr");

installFakeDom();

const track = (over = {}) => ({
  id: "spotify:track:abc", title: "Get Lucky", artist: "Daft Punk", album: "Random Access Memories",
  duration: 180, artUrl: "https://i.scdn.co/image/abc", ...over,
});

const playing = (over = {}) => ({
  ...IDLE_SPOTIFY, running: true, installed: true, track: track(), playing: true,
  position: 10, positionAt: 1_000, volume: 70, ...over,
});

// ── Position ──────────────────────────────────────────────────────────────────

test("the position runs on from its timestamp while playing, and stops at the end", () => {
  const s = playing();
  assert.equal(spotifyPosition(s, 1_000), 10);
  assert.equal(spotifyPosition(s, 3_500), 12.5);
  assert.equal(spotifyPosition(s, 0), 10, "a clock behind the anchor never moves it back");
  assert.equal(spotifyPosition(s, 1_000_000), 180, "capped at the track's length");
  assert.equal(spotifyPosition({ ...s, playing: false }, 60_000), 10, "paused, it stays put");
  assert.equal(spotifyPosition({ ...s, track: null }, 3_000), 12, "no length, no cap");
});

test("a play/pause click freezes or restarts the clock where it is", () => {
  const paused = withPlaying(playing(), false, 5_000);
  assert.equal(paused.playing, false);
  assert.equal(paused.position, 14);
  assert.equal(paused.positionAt, 5_000);
  assert.equal(spotifyPosition(paused, 9_000), 14);
  const again = withPlaying(paused, true, 9_000);
  assert.equal(spotifyPosition(again, 10_000), 15);
  const same = playing();
  assert.equal(withPlaying(same, true, 99), same, "no change, same object");
});

test("times read like the Mac's player", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(65.9), "1:05");
  assert.equal(formatTime(599), "9:59");
  assert.equal(formatTime(3725), "1:02:05");
  assert.equal(formatTime(-3), "0:00");
  assert.equal(formatTime(Number.NaN), "0:00");
});

test("the volume icon has the Mac's thresholds", () => {
  assert.deepEqual([0, 1, 33, 34, 66, 67, 100].map(volumeLevel), [0, 1, 1, 2, 2, 3, 3]);
});

test("ads are told by their id", () => {
  assert.ok(isAd(track({ id: "spotify:ad:123" })));
  assert.ok(!isAd(track()));
  assert.ok(!isAd(null));
});

test("a cover shows only on the track it belongs to", () => {
  Spotify.artwork = { artUrl: "https://i.scdn.co/image/abc", dataUrl: "data:image/jpeg;base64,AA" };
  assert.equal(currentArtwork(playing()), "data:image/jpeg;base64,AA");
  assert.equal(currentArtwork(playing({ track: track({ artUrl: "https://i.scdn.co/image/zzz" }) })), null);
  assert.equal(currentArtwork(playing({ track: null })), null);
  Spotify.artwork = null;
});

// ── When Koro dances ─────────────────────────────────────────────────────────

test("music counts only when it plays on a declared Spotify pill", () => {
  assert.ok(musicPlaying(playing(), [SPOTIFY_ID]));
  assert.ok(!musicPlaying(playing(), ["integration_n8n"]));
  assert.ok(!musicPlaying(playing({ playing: false }), [SPOTIFY_ID]));
  assert.ok(!musicPlaying(playing({ track: null }), [SPOTIFY_ID]));
});

test("the island's Koro dances by the Mac's rules", () => {
  const base = { music: true, state: "idle", mode: "compact", view: "overview", focusId: "integration_claude" };
  // Compact: whenever music plays, in the calm and busy states.
  for (const state of ["idle", "working", "thinking", "searching", "finished"]) {
    assert.ok(islandDances({ ...base, state }), state);
  }
  // An alert, an error, sleep or a daze win.
  for (const state of ["approval", "question", "error", "ratelimit", "sleeping", "dizzy"]) {
    assert.ok(!islandDances({ ...base, state }), state);
  }
  assert.ok(!islandDances({ ...base, music: false }));
  assert.ok(!islandDances({ ...base, mode: "hidden" }));
  // Expanded: only on the overview, with the music pill in front.
  assert.ok(!islandDances({ ...base, mode: "expanded" }));
  assert.ok(islandDances({ ...base, mode: "expanded", focusId: SPOTIFY_ID }));
  assert.ok(!islandDances({ ...base, mode: "expanded", focusId: SPOTIFY_ID, view: "prompt" }));
});

test("Koro on the desktop dances by the compact island's rules", () => {
  assert.ok(desktopDances(true, "working"));
  assert.ok(!desktopDances(true, "approval"));
  assert.ok(!desktopDances(false, "idle"));
});

// ── The compact island's line ────────────────────────────────────────────────

test("the compact island says the title and the artist on one line", () => {
  assert.equal(nowPlayingLine(track(), "Advertisement"), "Get Lucky — Daft Punk");
  assert.equal(nowPlayingLine(track({ artist: "" }), "Advertisement"), "Get Lucky");
  assert.equal(nowPlayingLine(track({ artist: "  " }), "Advertisement"), "Get Lucky");
  assert.equal(nowPlayingLine(track({ id: "spotify:ad:1", title: "x" }), "Advertisement"), "Advertisement");
  assert.equal(nowPlayingLine(null, "Advertisement"), "");
});

test("a line that fits stays still; a longer one passes at reading speed", () => {
  assert.equal(marquee(120, 163), null);
  assert.equal(marquee(163, 163), null);
  // One pass goes the line's width and the gap after it.
  assert.deepEqual(marquee(224, 163), { distance: 260, seconds: 10 });
  assert.ok(marquee(600, 163).seconds > marquee(224, 163).seconds);
  // Not laid out yet: nothing to scroll.
  assert.equal(marquee(0, 163), null);
  assert.equal(marquee(300, 0), null);
  assert.equal(marquee(NaN, 163), null);
});

test("the compact island's line has the room between Koro and the little Peikas", () => {
  // The compact island's own width, whatever the island is drawn at meanwhile.
  assert.deepEqual(nowPlayingRoom(2), { left: 60, width: 165 });
  // A third column of little Peikas takes its width from the line.
  assert.deepEqual(nowPlayingRoom(3), { left: 60, width: 149 });
});

// ── The music card ────────────────────────────────────────────────────────────

test("the music card shows while Spotify has a track on a declared pill that is not in front", () => {
  const declared = [SPOTIFY_ID];
  assert.ok(musicCardShown(playing(), declared, "integration_claude"));
  // Paused too: a pause can be undone from the card.
  assert.ok(musicCardShown(playing({ playing: false }), declared, "integration_claude"));
  // Nothing loaded, not declared, or Spotify in front with its own card up.
  assert.ok(!musicCardShown({ ...IDLE_SPOTIFY, running: true }, declared, "integration_claude"));
  assert.ok(!musicCardShown(playing(), [], "integration_claude"));
  assert.ok(!musicCardShown(playing(), declared, SPOTIFY_ID));
});
