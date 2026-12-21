// Music: what Spotify plays, from the app's Spotify listener (src-tauri/src/spotify.rs,
// Windows' media controls or MPRIS), and its three buttons. The listener runs only
// while the Spotify integration is on; off, the area says so. Nothing about the
// music leaves the computer: the cover comes from Windows or the player, as a picture.

import { MAX_NAME, MAX_THUMB, live, no, ours, outside, unavailable, yes, type Ask, type AskResult, type MusicState } from "../contract/index";
import { deepFreeze } from "./freeze";
import type { MusicPort } from "./port";

/** The integration's id in the settings (core/spotify.ts SPOTIFY_ID). */
export const SPOTIFY_ID = "integration_spotify";

const PICTURE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

export interface HostMusic {
  state(): MusicState;
  /** The settings changed: the integration may have come on or gone off. */
  settingsChanged(settings: unknown): void;
  ask(ask: Ask): Promise<AskResult | null>;
  dispose(): void;
}

interface Player {
  readonly running: boolean;
  readonly track: { readonly title: string; readonly artist: string; readonly album: string; readonly duration: number; readonly artUrl: string | null } | null;
  readonly playing: boolean;
  readonly position: number;
  readonly positionAt: number;
}

const text = (value: unknown): string => (typeof value === "string" ? value.slice(0, MAX_NAME) : "");
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** The player as the app reports it, read from anything; null when it is not one. */
export function readPlayer(value: unknown): Player | null {
  if (value === null || typeof value !== "object") return null;
  const box = value as Record<string, unknown>;
  const t = box["track"];
  let track: Player["track"] = null;
  if (t !== null && typeof t === "object") {
    const one = t as Record<string, unknown>;
    const title = text(one["title"]);
    if (title !== "") track = { title, artist: text(one["artist"]), album: text(one["album"]), duration: Math.max(0, num(one["duration"])), artUrl: typeof one["artUrl"] === "string" ? one["artUrl"] : null };
  }
  return { running: box["running"] === true, track, playing: box["playing"] === true, position: Math.max(0, num(box["position"])), positionAt: num(box["positionAt"]) };
}

/** Whether the Spotify integration is on in these settings. */
export function spotifyOn(settings: unknown): boolean {
  if (settings === null || typeof settings !== "object") return false;
  const list = (settings as Record<string, unknown>)["activeIntegrations"];
  return Array.isArray(list) && list.includes(SPOTIFY_ID);
}

const OFF = "Turn on Spotify in Settings, Integrations, to see your music here.";
const ASLEEP = "Spotify is not open.";

export function hostMusic(port: MusicPort, tell: (music: MusicState) => void): HostMusic {
  let on = false;
  let player: Player | null = null;
  let cover: { readonly artUrl: string; readonly data: string } | null = null;
  let stops: (() => void)[] = [];
  let disposed = false;
  /** Counts each time it was turned on, so a late answer from before is dropped. */
  let round = 0;

  const state = (): MusicState => {
    if (!on) return deepFreeze({ feed: unavailable(OFF), app: null, track: null, playing: false, position: null, duration: null, volume: null, playPause: no(OFF), next: no(OFF), previous: no(OFF) });
    const p = player;
    if (p === null || !p.running) {
      const why = p === null ? "Koro is asking Spotify." : ASLEEP;
      return deepFreeze({ feed: live, app: ours("Spotify"), track: null, playing: false, position: null, duration: null, volume: null, playPause: no(why), next: no(why), previous: no(why) });
    }
    const t = p.track;
    const pictured = t !== null && cover !== null && cover.artUrl === t.artUrl && cover.data.length <= MAX_THUMB && PICTURE.test(cover.data);
    return deepFreeze({
      ...(pictured && cover !== null ? { cover: cover.data } : {}),
      feed: live,
      app: ours("Spotify"),
      track: t === null ? null : { title: outside(t.title), artist: outside(t.artist), album: t.album === "" ? null : outside(t.album) },
      playing: p.playing,
      position: t === null ? null : { seconds: p.position, at: p.positionAt },
      duration: t === null || t.duration <= 0 ? null : t.duration,
      volume: null,
      playPause: t === null ? no("Nothing is playing.") : yes,
      next: t === null ? no("Nothing is playing.") : yes,
      previous: t === null ? no("Nothing is playing.") : yes,
    });
  };

  const take = (value: unknown): void => {
    const next = readPlayer(value);
    if (next === null || disposed || !on) return;
    player = next;
    tell(state());
  };

  const stop = (): void => {
    for (const one of stops) one();
    stops = [];
  };

  const start = (): void => {
    const mine = ++round;
    const keep = (off: () => void): void => {
      if (mine === round && on && !disposed) stops.push(off);
      else off();
    };
    void port.follow(take).then(keep, () => undefined);
    void port.artwork((value) => {
      if (value === null || typeof value !== "object" || disposed || !on) return;
      const box = value as Record<string, unknown>;
      const artUrl = box["artUrl"];
      const data = box["dataUrl"];
      if (typeof artUrl !== "string" || typeof data !== "string") return;
      cover = { artUrl, data };
      tell(state());
    }).then(keep, () => undefined);
    void port.refresh().then((value) => {
      if (mine === round) take(value ?? { running: false });
    }, () => undefined);
  };

  return {
    state,
    settingsChanged(settings) {
      if (disposed) return;
      const now = spotifyOn(settings);
      if (now === on) return;
      on = now;
      player = null;
      cover = null;
      stop();
      if (on) start();
      else round++;
      tell(state());
    },
    async ask(ask) {
      if (ask.type !== "music-control" || disposed) return null;
      if (!on) return { ok: false, reason: OFF };
      if (player?.track == null) return { ok: false, reason: player?.running ? "Nothing is playing." : ASLEEP };
      const action = ask.action === "play-pause" ? "playPause" : ask.action;
      const ok = await port.control(action).catch(() => false);
      return ok ? { ok: true } : { ok: false, reason: "Spotify did not take it." };
    },
    dispose() {
      disposed = true;
      round++;
      stop();
    },
  };
}
