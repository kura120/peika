// Home's cards, the right column: Today, Plan used, Timers, Music, and the one
// card of two rows, What happened and Shelf. Each says what the snapshot says;
// the time left and the track's position run on through the bar's one ticker,
// held only while one is on show. Nothing here answers a request: a review's
// mark opens Peika's own window on it.

import type { ShelfItem, ShelfState } from "../contract/index";
import { h, keyedRender, labelNode, send } from "./bar-dom";
import { formatClock, formatDuration, formatLeft, musicPosition } from "./bar-model";
import { cardState, coverOf, LIST_MAX, planOf, resetWhen } from "./bar-home-model";
import { cardShell, iconButton, svg, type Card, type CardDeps } from "./home-cards";
import { fill } from "./locale";
import { setTip } from "./tip";

type Request = Parameters<CardDeps["ask"]>[0];

const press = (deps: CardDeps, key: string, request: Request, render: () => void): void => send({ memory: deps.memory, ask: (r) => deps.ask(r), own: deps.own }, key, request, render);

const failedLine = (deps: CardDeps, prefix: string): HTMLElement[] => {
  if (![...deps.memory.failed].some((key) => key.startsWith(prefix))) return [];
  const line = h("p", "pk-hc-status", deps.words.failed);
  line.setAttribute("role", "status");
  return [line];
};

/** Holds the ticker while `want` says something on show moves, and lets it go when it stops. */
function holder(deps: CardDeps, update: (now: number) => void): (want: boolean) => void {
  let release: (() => void) | null = null;
  deps.own.add(() => {
    release?.();
    release = null;
  });
  return (want) => {
    if (want && release === null) release = deps.retain(update);
    else if (!want && release !== null) {
      release();
      release = null;
    }
  };
}

// ------------------------------------------------------------------ Today

/** What the day holds: the cards of Today. One that needs you carries the amber mark, and opens Peika's window when it is a review. */
export function buildToday(deps: CardDeps): Card {
  const { words } = deps;
  const shell = cardShell(deps, { cls: "pk-hc-today", title: words.yours.parts.today, plus: words.home.addReminder });
  const list = h("div", "pk-hc-rows");
  const status = h("div", "pk-hc-failed");
  shell.body.append(list, status);
  const draw = keyedRender(
    list,
    (reg) => {
      const snap = deps.snapshot();
      const out: HTMLElement[] = [];
      for (const card of snap.today.feed.state === "live" ? snap.today.cards.slice(0, LIST_MAX) : []) {
        const request = card.kind === "review" ? snap.requests[0] : undefined;
        const act: Request | null = request ? { type: "show-request", id: request.id } : card.action?.support.ok === true ? { type: "card-action", id: card.id } : null;
        const key = `home:today:${card.id}`;
        const text = h("span", "pk-hc-txt", labelNode(card.title, "pk-hc-name"), labelNode(card.where, "pk-hc-line"));
        const row = h(act === null ? "div" : "button", "pk-hc-trow", text);
        if (act !== null) {
          (row as HTMLButtonElement).type = "button";
          deps.own.listen(row, "click", () => press(deps, key, act, draw));
          reg(key, row);
        }
        if (card.attention) row.append(h("span", "pk-hc-mark pk-hc-mark-still", svg("needs")));
        out.push(row);
      }
      return out;
    },
    () => undefined,
  );
  return {
    el: shell.el,
    refresh() {
      const snap = deps.snapshot();
      const has = snap.today.cards.length > 0;
      shell.state(cardState(snap.today.feed, has), words.home.nothingToday);
      if (has) draw();
      status.replaceChildren(...failedLine(deps, "home:today"));
    },
  };
}

// ------------------------------------------------------------------- Plan

/** The plan nearest its limit: one number, the accent's fill and when it resets. */
export function buildPlan(deps: CardDeps): Card {
  const { words } = deps;
  const shell = cardShell(deps, { cls: "pk-hc-plan", title: words.yours.parts.usage });
  const percent = h("span", "pk-hc-count");
  shell.full.append(percent);
  const fillBar = h("i", "pk-hc-plan-fill");
  const track = h("div", "pk-hc-plan-track", fillBar);
  track.setAttribute("aria-hidden", "true");
  const resets = h("span", "pk-hc-line");
  shell.body.append(track, resets);
  return {
    el: shell.el,
    refresh() {
      const snap = deps.snapshot();
      const plan = planOf(snap);
      shell.state(snap.usage.feed.state === "unavailable" ? cardState(snap.usage.feed, false) : plan === null ? { kind: "empty" } : { kind: "full" }, words.home.noPlan);
      if (plan === null) return;
      percent.textContent = `${plan.percent}%`;
      fillBar.style.setProperty("--pk-used", `${plan.percent}%`);
      fillBar.style.setProperty("--pk-n", String(Math.max(1, plan.percent)));
      resets.textContent = plan.resetsAt === null ? "" : fill(words.home.resets, { when: resetWhen(plan.resetsAt, deps.now(), deps.locale) });
    },
  };
}

// ----------------------------------------------------------------- Timers

/** Each timer: its name, the time left and Stop (the same ask clears one that is done). */
export function buildTimers(deps: CardDeps): Card {
  const { words } = deps;
  const shell = cardShell(deps, { cls: "pk-hc-timers", title: words.yours.parts.timers, plus: words.home.setTimer });
  const list = h("div", "pk-hc-rows");
  const status = h("div", "pk-hc-failed");
  shell.body.append(list, status);
  let counters: { readonly node: Text; readonly endsAt: number; readonly out: HTMLElement }[] = [];
  const tick = (now: number): void => {
    for (const one of counters) {
      one.node.data = formatLeft(one.endsAt, now);
      one.out.dataset["late"] = String(one.endsAt <= now);
    }
  };
  const hold = holder(deps, tick);
  const draw = keyedRender(
    list,
    (reg) => {
      counters = [];
      const snap = deps.snapshot();
      const out: HTMLElement[] = [];
      for (const item of snap.timers.feed.state === "live" ? snap.timers.items : []) {
        const done = item.state === "done";
        const key = `home:timer:${item.id}`;
        const time = h("span", "pk-hc-time");
        if (done) time.textContent = words.items.done;
        else {
          const node = document.createTextNode(formatLeft(item.endsAt, deps.now()));
          time.append(node);
          counters.push({ node, endsAt: item.endsAt, out: time });
        }
        const stop = iconButton(deps, "stop", fill(words.voice.stopTimer, { name: item.name.text }), "", () => press(deps, key, { type: "stop-timer", id: item.id }, draw));
        out.push(h("div", "pk-hc-row pk-hc-trow-timer", labelNode(item.name, "pk-hc-tname"), time, reg(key, stop)));
      }
      return out;
    },
    () => undefined,
  );
  return {
    el: shell.el,
    refresh() {
      const snap = deps.snapshot();
      const items = snap.timers.feed.state === "live" ? snap.timers.items : [];
      shell.state(cardState(snap.timers.feed, items.length > 0), words.home.noTimers);
      if (items.length > 0) draw();
      hold(items.some((one) => one.state === "running") && shell.el.dataset["state"] === "full");
      status.replaceChildren(...failedLine(deps, "home:timer"));
    },
  };
}

// ------------------------------------------------------------------ Music

/** A small player: a drawn cover, the title and artist, the position and previous, play or pause, next. */
export function buildMusic(deps: CardDeps): Card {
  const { words } = deps;
  const shell = cardShell(deps, { cls: "pk-hc-music", title: words.yours.parts.music });
  const cover = h("i", "pk-hc-cover");
  cover.setAttribute("aria-hidden", "true");
  const title = h("span", "pk-hc-name");
  const artist = h("span", "pk-hc-line");
  const seek = h("div", "pk-hc-seek");
  seek.setAttribute("role", "progressbar");
  seek.setAttribute("aria-valuemin", "0");
  const seekFill = h("i", "pk-hc-seek-fill");
  seek.append(h("i", "pk-hc-seek-track"), seekFill, h("i", "pk-hc-seek-knob"));
  const elapsedText = document.createTextNode("0:00");
  const totalText = document.createTextNode("");
  const elapsed = h("span", "pk-hc-clock");
  elapsed.append(elapsedText);
  const total = h("span", "pk-hc-clock pk-hc-clock-end");
  total.append(totalText);
  const control = (name: "previous" | "play-pause" | "next", icon: "prev" | "next" | "pause", cls: string): HTMLButtonElement => {
    const button = iconButton(deps, icon, "", cls, () => press(deps, `home:music:${name}`, { type: "music-control", action: name }, () => deps.changed()));
    return button;
  };
  const prev = control("previous", "prev", "pk-hc-ghost");
  const play = control("play-pause", "pause", "pk-hc-big");
  const next = control("next", "next", "pk-hc-ghost");
  shell.body.append(
    h("div", "pk-hc-song", cover, h("span", "pk-hc-txt", title, artist)),
    seek,
    h("div", "pk-hc-transport", elapsed, h("span", "pk-hc-buttons", prev, play, next), total),
  );
  const failed = h("div", "pk-hc-failed");
  shell.body.append(failed);
  const position = (): void => {
    const music = deps.snapshot().music;
    const at = musicPosition(music, deps.now());
    const length = music.duration;
    const share = at !== null && length !== null && length > 0 ? Math.max(0, Math.min(1, at / length)) : 0;
    seek.style.setProperty("--pk-seek", `${(share * 100).toFixed(3)}%`);
    elapsedText.data = at === null ? "" : formatDuration(at);
    totalText.data = length === null ? "" : formatDuration(length);
    seek.setAttribute("aria-valuenow", String(Math.floor(at ?? 0)));
    if (length !== null) seek.setAttribute("aria-valuemax", String(Math.floor(length)));
    if (at !== null && length !== null) seek.setAttribute("aria-valuetext", `${formatDuration(at)} / ${formatDuration(length)}`);
  };
  const hold = holder(deps, position);
  return {
    el: shell.el,
    refresh() {
      const snap = deps.snapshot();
      const music = snap.music;
      const track = music.feed.state === "live" ? music.track : null;
      shell.state(cardState(music.feed, track !== null), words.home.nothingPlaying);
      if (track === null) {
        hold(false);
        return;
      }
      cover.dataset["cover"] = String(coverOf(track.title.text));
      title.textContent = track.title.text;
      artist.textContent = track.artist.text;
      seek.setAttribute("aria-label", fill(words.home.position, { title: track.title.text }));
      const gate = (button: HTMLButtonElement, support: { readonly ok: boolean }, tip: string): void => {
        setTip(button, tip);
        button.setAttribute("aria-disabled", String(!support.ok));
      };
      gate(prev, music.previous, words.music.previous);
      gate(play, music.playPause, music.playing ? words.music.pause : words.music.play);
      gate(next, music.next, words.music.next);
      play.replaceChildren(svg(music.playing ? "pause" : "play"));
      position();
      hold(music.playing);
      failed.replaceChildren(...failedLine(deps, "home:music"));
    },
  };
}

// ------------------------------------------------------------------ Links

type Which = "happened" | "shelf";

/** What happened or the shelf (`kinds`): a row with its count and a chevron that opens its list in place. */
export function buildLinks(deps: CardDeps, kinds: readonly Which[]): Card {
  const { words } = deps;
  const el = h("div", `pk-hc pk-hc-reveal pk-hc-links ${kinds.map((one) => `pk-hc-${one}`).join(" ")}`);
  const layers = [h("span", "pk-hc-sh"), h("span", "pk-hc-fill")];
  for (const layer of layers) layer.setAttribute("aria-hidden", "true");
  const box = h("div", "pk-hc-linkrows");
  el.append(...layers, box);
  let open: Which | null = null;
  const parts = kinds.map((which) => {
    const title = words.yours.parts[which];
    const count = h("span", "pk-hc-count");
    const button = h("button", "pk-hc-lrow", h("span", "pk-hc-name", title), count, svg("chevron", 14));
    button.type = "button";
    const note = h("span", "pk-hc-line");
    const down = h("div", "pk-hc-lrow pk-hc-lrow-down", h("span", "pk-hc-name", title), note);
    const inner = h("div", "pk-hc-fold-in");
    const fold = h("div", "pk-hc-fold", inner);
    box.append(button, down, fold);
    deps.own.listen(button, "click", () => {
      open = open === which ? null : which;
      sync();
      deps.changed();
    });
    return { which, button, count, down, note, inner, fold };
  });
  /** A file on the shelf: its name, held or not, and its two buttons. A click is one ask; nothing is sent until the next words are. */
  /** A file on the shelf: its kind, its name, and open, with my next words, remove. A click is one ask; nothing is sent until the next words are. */
  const shelfRow = (one: ShelfItem): HTMLElement => {
    const held = one.heldFor === "next-words";
    const kind = h("span", "pk-hc-kind", svg(one.kind === "picture" ? "picture" : "file", 14));
    kind.setAttribute("aria-hidden", "true");
    const open = iconButton(deps, "open", fill(words.shelf.open, { name: one.name.text }), "pk-hc-shelf-open", () => void deps.ask({ type: "shelf-open", id: one.id }));
    const clip = iconButton(deps, "clip", held ? words.shelf.held : one.send.ok ? words.shelf.withWords : one.send.reason.text, "pk-hc-shelf-clip", () => {
      if (!held) void deps.ask({ type: "shelf-send", id: one.id, to: { kind: "next-words" } });
    });
    if (held || !one.send.ok) clip.setAttribute("aria-disabled", "true");
    if (held) {
      clip.dataset["on"] = "true";
      const badge = h("span", "pk-hc-badge", svg("check", 9));
      badge.setAttribute("aria-hidden", "true");
      clip.append(badge);
    }
    const remove = iconButton(deps, "x", words.shelf.removeTitle, "pk-hc-shelf-remove", () => void deps.ask({ type: "shelf-remove", id: one.id }));
    const row = h("div", "pk-hc-note-row pk-hc-shelf-row", kind, labelNode(one.name, "pk-hc-note-text"), open, clip, remove);
    if (held) row.dataset["held"] = "true";
    return row;
  };
  /** The item just removed: its name and Undo, until Koro's copy goes. */
  const undoRow = (undo: NonNullable<ShelfState["undo"]>): HTMLElement => {
    const back = h("button", "pk-hc-more pk-hc-goon", words.shelf.undo);
    back.type = "button";
    deps.own.listen(back, "click", () => void deps.ask({ type: "shelf-undo-remove" }));
    return h("div", "pk-hc-note-row pk-hc-shelf-undo", h("span", "pk-hc-note-text", fill(words.shelf.removed, { name: undo.name.text })), back);
  };
  function sync(): void {
    const snap = deps.snapshot();
    for (const part of parts) {
      const area = snap[part.which];
      const away = area.feed.state === "unavailable";
      part.button.hidden = away;
      part.down.hidden = !away;
      if (area.feed.state === "unavailable") part.note.textContent = area.feed.words.text;
      const n = area.items.length;
      part.count.textContent = String(n);
      const shown = !away && open === part.which && n > 0;
      part.button.setAttribute("aria-expanded", String(shown));
      part.button.dataset["open"] = String(shown);
      part.fold.dataset["shut"] = String(!shown);
      if (shown) part.fold.removeAttribute("inert");
      else part.fold.setAttribute("inert", "");
      // A list that is closing keeps its lines until it is next opened, so it folds instead of vanishing.
      if (!shown) continue;
      part.inner.replaceChildren(
        ...(part.which === "happened"
          ? snap.happened.items.slice(0, LIST_MAX).map((one) => h("div", "pk-hc-note-row", labelNode(one.text, "pk-hc-note-text"), h("span", "pk-hc-line", formatClock(one.at, deps.now(), deps.locale))))
          : [
              ...(snap.shelf.undo === undefined ? [] : [undoRow(snap.shelf.undo)]),
              ...snap.shelf.items.slice(0, LIST_MAX).map(shelfRow),
              h("p", "pk-hc-line pk-hc-stays", words.shelf.stays),
            ]),
      );
    }
  }
  return { el, refresh: sync };
}
