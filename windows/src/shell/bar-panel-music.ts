// Music: the app, the track, where it is, and previous, play or pause, next.
// The position runs on while a track plays, through the bar's one ticker and
// only while this panel is open; a button is disabled with the reason when the
// host says it cannot. There is no volume: there is no ask for it.

import type { Support } from "../contract/index";
import { actionWith, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { formatDuration, musicPosition } from "./bar-model";

type Action = "previous" | "play-pause" | "next";

/** One transport button: disabled with the reason when the host says it cannot. */
export function musicButton(
  ctx: PanelContext,
  reg: <T extends HTMLElement>(key: string, node: T) => T,
  render: () => void,
  action: Action,
  label: string,
  support: Support,
): HTMLButtonElement {
  const key = `music:${action}`;
  return reg(
    key,
    actionWith([label], {
      disabled: !support.ok || ctx.memory.pending.has(key),
      ...(support.ok ? {} : { title: support.reason.text }),
      onClick: () => send(ctx, key, { type: "music-control", action }, render),
    }),
  );
}

/** The playing track as one row: its title and artist, and play or pause. Null when no track is playing. */
export function musicRow(ctx: PanelContext, reg: <T extends HTMLElement>(key: string, node: T) => T, render: () => void): HTMLElement | null {
  const music = ctx.snapshot().music;
  if (music.feed.state !== "live" || music.track === null || !music.playing) return null;
  const copy = h("span", "pk-bar-copy", labelNode(music.track.title, "pk-bar-strong"), labelNode(music.track.artist, "pk-bar-muted"));
  const row = h("div", "pk-bar-row", copy, musicButton(ctx, reg, render, "play-pause", ctx.words.music.pause, music.playPause));
  if (ctx.memory.failed.has("music:play-pause")) row.append(h("p", "pk-bar-status", ctx.words.failed));
  return row;
}

export function buildMusic(ctx: PanelContext): PanelView {
  const words = ctx.words.music;
  const memory = ctx.memory;
  const body = h("div", "pk-bar-music");
  body.setAttribute("tabindex", "-1");
  /** The text and the line the tick rewrites; made again with each drawing. */
  let clock: Text | null = null;
  let fill: HTMLElement | null = null;
  let release: (() => void) | null = null;

  const readout = (now: number): string | null => {
    const music = ctx.snapshot().music;
    const at = musicPosition(music, now);
    if (at === null) return null;
    return music.duration === null ? formatDuration(at) : `${formatDuration(at)} / ${formatDuration(music.duration)}`;
  };

  const update = (now: number): void => {
    const music = ctx.snapshot().music;
    const text = readout(now);
    if (clock && text !== null) clock.data = text;
    const at = musicPosition(music, now);
    if (fill && at !== null && music.duration !== null && music.duration > 0) fill.style.width = `${Math.min(100, (at / music.duration) * 100)}%`;
  };

  /** The ticker is held only while a track plays and its position is known. */
  const sync = (): void => {
    const music = ctx.snapshot().music;
    const want = music.feed.state === "live" && music.track !== null && music.playing && music.position !== null;
    if (want && release === null) release = ctx.retain(update);
    else if (!want && release !== null) {
      release();
      release = null;
    }
  };
  ctx.own.add(() => {
    release?.();
    release = null;
  });

  const button = (reg: <T extends HTMLElement>(key: string, node: T) => T, action: Action, label: string, support: Support): HTMLButtonElement =>
    musicButton(ctx, reg, () => render(), action, label, support);

  const render = keyedRender(
    body,
    (reg) => {
      const music = ctx.snapshot().music;
      clock = null;
      fill = null;
      if (music.feed.state === "unavailable") return [labelNode(music.feed.words, "pk-bar-muted")];
      if (music.track === null) return [h("p", "pk-bar-muted", words.none)];
      const out: (Node | string)[] = [];
      if (music.app) out.push(labelNode(music.app, "pk-bar-muted"));
      const copy = h("div", "pk-bar-copy", labelNode(music.track.title, "pk-bar-strong pk-bar-big"), labelNode(music.track.artist, "pk-bar-muted"));
      if (music.track.album) copy.append(labelNode(music.track.album, "pk-bar-muted"));
      out.push(copy);
      const text = readout(ctx.now());
      if (text !== null) {
        clock = document.createTextNode(text);
        out.push(h("p", "pk-bar-time", clock));
        const bar = h("div", "pk-bar-progress");
        bar.setAttribute("aria-hidden", "true");
        fill = h("div", "pk-bar-progress-fill");
        bar.append(fill);
        out.push(bar);
        update(ctx.now());
      }
      const controls = h("div", "pk-bar-controls", button(reg, "previous", words.previous, music.previous), button(reg, "play-pause", music.playing ? words.pause : words.play, music.playPause), button(reg, "next", words.next, music.next));
      out.push(controls);
      if (["music:previous", "music:play-pause", "music:next"].some((key) => memory.failed.has(key))) out.push(h("p", "pk-bar-status", ctx.words.failed));
      return out;
    },
    () => body.focus(),
  );
  const draw = (): void => {
    render();
    sync();
  };
  draw();
  return { node: body, refresh: draw, hasData: () => true, formOpen: () => false, closeForm() {} };
}

export const MUSIC: PanelDef = { title: (words) => words.yours.parts.music, build: buildMusic };
