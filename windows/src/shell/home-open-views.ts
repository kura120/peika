// What each of Home's cards opens into (home-open.ts): one thing large, to see
// first, and the rest quieter under it. Amber is only for what waits for you.
// Everything here is the snapshot's: a card with no more to say does not open.
// A press is one ask, as on the card itself; a request or a question opens
// Koro's own window and is never answered here.
//
// A section is drawn again only when what it says changes, so a button stays
// where it is under the pointer or the hand; clocks change their text alone.
// `data-hand` says what a pinch may do to a button (home-hand.ts): "hold" wants
// it held, because it stops something, "click" is for the mouse alone.

import type { Label, MusicState, Snapshot, TimerItem, TodayCard } from "../contract/index";
import { MAX_NAME } from "../contract/index";
import { h, keyedRender, labelNode, send, type BarWords } from "./bar-dom";
import { planOf, resetWhen, runningRows, stopAllSupport } from "./bar-home-model";
import { cutName, formatBytes, formatClock, formatDuration, formatLeft, clockTime, musicPosition, parseMinutes } from "./bar-model";
import { CAPS, capLine, capState } from "./caps";
import { iconButton, svg, type CardDeps } from "./home-cards";
import { fill } from "./locale";

export type CardKind = "running" | "questions" | "plan" | "shelf" | "talk" | "caps" | "conversations" | "happened" | "today" | "timers" | "music";

export interface View {
  readonly node: HTMLElement;
  /** Draws what changed since the last call. */
  sync(): void;
}
interface ViewDef {
  readonly title: (words: BarWords) => string;
  /** Whether it has more to show than the card. */
  readonly has: (snap: Snapshot) => boolean;
  /** Adds its sections and returns what brings them up to date. */
  readonly build: (c: Ctx) => () => void;
}

type Request = Parameters<CardDeps["ask"]>[0];
type Child = Node | string;
type Reg = <T extends HTMLElement>(key: string, node: T) => T;

const LIST = 8;
const TICKS = 60;
const SEEK_TICKS = 64;
const MINUTES_MAX = 1440;

/** What the sections are built with. */
class Ctx {
  #sections = 0;
  readonly deps: CardDeps;
  readonly node: HTMLElement;
  #sync: () => void = () => undefined;
  constructor(deps: CardDeps, node: HTMLElement) {
    this.deps = deps;
    this.node = node;
  }
  get words(): BarWords {
    return this.deps.words;
  }
  get snap(): Snapshot {
    return this.deps.snapshot();
  }
  set onAsked(sync: () => void) {
    this.#sync = sync;
  }
  /** The next section: each comes in a little after the one above it. */
  section(cls = "", ...children: Child[]): HTMLElement {
    const node = h("section", cls, ...children);
    node.style.setProperty("--i", String(this.#sections));
    this.#sections += 1;
    this.node.append(node);
    return node;
  }
  ask(key: string, request: Request, done?: () => void): void {
    send({ memory: this.deps.memory, ask: (r) => this.deps.ask(r), own: this.deps.own }, key, request, () => this.#sync(), done);
  }
  busy(key: string): boolean {
    return this.deps.memory.pending.has(key);
  }
  failed(prefix: string): boolean {
    return [...this.deps.memory.failed].some((key) => key.startsWith(prefix));
  }
  clock(ms: number): string {
    return formatClock(ms, this.deps.now(), this.deps.locale);
  }
  button(text: string, run: () => void, cls = "", hand?: "hold" | "click"): HTMLButtonElement {
    const node = h("button", `pk-ho-btn ${cls}`.trim(), text);
    node.type = "button";
    if (hand) node.dataset["hand"] = hand;
    this.deps.own.listen(node, "click", () => {
      if (node.getAttribute("aria-disabled") !== "true") run();
    });
    return node;
  }
  /** Draws `into` from what `read` gives, and again only when that changes. */
  live<T>(into: HTMLElement, read: () => T, draw: (now: T, reg: Reg) => Child[]): () => void {
    let last = "";
    let now: T;
    const render = keyedRender(into, (reg) => draw(now, reg), () => undefined);
    return () => {
      now = read();
      const key = JSON.stringify(now);
      if (key === last) return;
      last = key;
      render();
    };
  }
}

const cap = (left: Child, right: Child = ""): HTMLElement => h("div", "pk-ho-cap", h("span", "", left), h("span", "", right));
const dot = (kind: string, color: string | null = null): HTMLElement => {
  const node = h("i", `pk-hc-dot pk-hc-dot-${kind}`);
  if (color !== null) node.style.setProperty("--pk-agent", color);
  node.setAttribute("aria-hidden", "true");
  return node;
};
const bdi = (text: string, cls = ""): HTMLElement => labelNode({ text, source: "outside" }, cls);
const strong = (cls: string, text = ""): HTMLElement => h("strong", cls, text);
/** `n` small marks in a line; `at` of them lit, the last one tall. */
const strip = (n: number): HTMLElement => {
  const node = h("div", "pk-ho-strip", ...Array.from({ length: n }, () => h("i")));
  node.setAttribute("aria-hidden", "true");
  return node;
};
const light = (line: HTMLElement, at: number): void => {
  [...line.children].forEach((one, i) => {
    (one as HTMLElement).className = i < at - 1 ? "on" : i === at - 1 ? "on at" : "";
  });
};
/** A line of the ledger: the newest is bright, the ones under it fall back. */
const line = (i: number, left: string, text: HTMLElement, ...right: Child[]): HTMLElement => {
  const node = h("li", "", h("time", "", left), text, h("span", "pk-ho-end", ...right));
  node.style.setProperty("--f", String(Math.min(i, 4)));
  return node;
};
const failedLine = (c: Ctx, prefix: string): HTMLElement[] => {
  if (!c.failed(prefix)) return [];
  const node = h("p", "pk-ho-failed", c.words.failed);
  node.setAttribute("role", "status");
  return [node];
};
const liveOnly = <T>(feed: { readonly state: string }, list: readonly T[]): readonly T[] => (feed.state === "live" ? list : []);

// ---------------------------------------------------------------- Running

const running: ViewDef = {
  title: (w) => w.running.item,
  has: (s) => runningRows(s).length > 0,
  build(c) {
    const { words } = c;
    const show = (id: string): void => c.ask(`home:show:${id}`, { type: "show-request", id });
    const need = c.section("pk-ho-need");
    const lanes = c.section("pk-ho-lanes");
    const end = c.section("pk-ho-foot pk-ho-last");
    const rows = () =>
      runningRows(c.snap).map((row) => ({
        ...row,
        summary: c.snap.requests.find((r) => r.id === row.requestId)?.summary ?? "",
        asked: c.snap.requestRoom.notes.find((n) => n.id === row.requestId)?.at ?? null,
        progress: liveOnly(c.snap.jobs.feed, c.snap.jobs.jobs).find((j) => j.sessionId === row.id)?.progress ?? null,
        busy: row.jobId !== null && c.busy(`home:stop:${row.jobId}`),
      }));
    // The first that waits for you is the one to see; the others are lines, those that wait first.
    const drawNeed = c.live(
      need,
      () => rows().find((row) => row.requestId !== null) ?? null,
      (row, reg) => {
        need.hidden = row === null;
        if (row === null || row.requestId === null) return [];
        const id = row.requestId;
        return [
          cap(fill(words.home.needs, { name: row.title }), row.asked === null ? "" : c.clock(row.asked)),
          bdi(row.summary, "pk-ho-hero"),
          h("div", "pk-ho-foot", h("span", "pk-ho-who", dot(row.kind, row.color), row.agentName), reg("answer", c.button(words.home.open.answer, () => show(id), "main"))),
        ];
      },
    );
    const drawLanes = c.live(
      lanes,
      () => {
        const all = rows();
        const first = all.find((row) => row.requestId !== null);
        return all.filter((row) => row !== first).sort((a, b) => Number(b.needs) - Number(a.needs));
      },
      (all, reg) => {
        lanes.hidden = all.length === 0;
        return all.map((row) => {
          const steps = h("span", "pk-ho-steps");
          if (row.progress) {
            const { done, of } = row.progress;
            if (of <= 12) steps.append(...Array.from({ length: of }, (_, i) => h("i", i < done ? "on" : "")));
            steps.append(h("em", "", fill(words.needs.of, { n: done, total: of })));
          }
          const side = h("span", "pk-ho-side");
          const { requestId, jobId } = row;
          if (requestId !== null) side.append(reg(`show:${row.id}`, c.button(words.home.open.answer, () => show(requestId))));
          else if (jobId !== null) {
            const stop = c.button(words.stop, () => c.ask(`home:stop:${jobId}`, { type: "stop-job", id: jobId }), "", "hold");
            stop.setAttribute("aria-label", fill(words.rest.rows.stop, { name: row.title }));
            if (row.busy) stop.setAttribute("aria-disabled", "true");
            side.append(reg(`stop:${row.id}`, stop));
          }
          const open = c.deps.openDetail;
          const name = open ? reg(`open:${row.id}`, c.button(row.title, () => open(row.id), "pk-ho-name")) : bdi(row.title, "pk-ho-name");
          if (open) name.setAttribute("aria-label", fill(words.home.openDetail, { name: row.title }));
          return h("div", "", dot(row.kind, row.color), name, bdi(row.needs ? row.summary : row.detail, "pk-ho-cut"), steps, side);
        });
      },
    );
    const drawEnd = c.live(
      end,
      () => ({ can: stopAllSupport(c.snap).ok, busy: c.busy("home:stop-all"), failed: c.failed("home:stop") || c.failed("home:show") }),
      ({ can, busy, failed }, reg) => {
        end.hidden = !can && !failed;
        const stop = c.button(words.running.stopAll, () => c.ask("home:stop-all", { type: "stop-everything" }), "stop", "hold");
        if (busy) stop.setAttribute("aria-disabled", "true");
        return [h("span", "", ...(failed ? failedLine(c, "home:s") : [])), ...(can ? [reg("all", stop)] : [])];
      },
    );
    return () => {
      drawNeed();
      drawLanes();
      drawEnd();
    };
  },
};

// -------------------------------------------------------------- Questions

const questions: ViewDef = {
  title: (w) => w.running.questions,
  has: (s) => liveOnly(s.questions.feed, s.questions.questions).length > 0,
  build(c) {
    const { words } = c;
    const need = c.section("pk-ho-need");
    const choices = c.section("pk-ho-two");
    const others = c.section();
    const all = () => liveOnly(c.snap.questions.feed, c.snap.questions.questions);
    const show = (id: string): void => c.ask(`home:show:${id}`, { type: "show-request", id });
    const drawNeed = c.live(
      need,
      () => {
        const first = all()[0];
        return first ? { id: first.id, name: first.from.name.text, text: first.text, at: first.at, count: all().length } : null;
      },
      (one, reg) =>
        one === null
          ? []
          : [
              cap(fill(words.running.asks, { name: one.name }), one.count > 1 ? fill(words.needs.of, { n: 1, total: one.count }) : c.clock(one.at)),
              labelNode(one.text, "pk-ho-hero"),
              h("div", "pk-ho-foot", h("span", "", words.home.answerHere), reg("answer", c.button(words.home.open.answer, () => show(one.id), "main"))),
            ],
    );
    // The choices are shown, not pressed: the answer is given in Koro's own window.
    const drawChoices = c.live(
      choices,
      () => (all()[0]?.choices ?? []).map((one) => ({ label: one.label, note: one.note })),
      (list) => {
        choices.hidden = list.length === 0;
        return list.map((one, i) => h("div", "pk-ho-tile", h("kbd", "", String(i + 1)), labelNode(one.label, "pk-ho-mid"), ...(one.note ? [labelNode(one.note)] : [])));
      },
    );
    const drawOthers = c.live(
      others,
      () => all().slice(1, LIST).map((one) => ({ at: one.at, text: one.text, name: one.from.name })),
      (list) => {
        others.hidden = list.length === 0;
        return [h("ol", "pk-ho-ledger", ...list.map((one, i) => line(i + 1, c.clock(one.at), labelNode(one.text, "pk-ho-row"), labelNode(one.name))))];
      },
    );
    return () => {
      drawNeed();
      drawChoices();
      drawOthers();
    };
  },
};

// ------------------------------------------------------------------- Plan

const NS = "http://www.w3.org/2000/svg";
/** A hundred dots, `used` of them full: what is left is seen, not read. */
function hundred(used: number): SVGSVGElement {
  const node = document.createElementNS(NS, "svg");
  for (const [key, value] of Object.entries({ viewBox: "0 0 200 100", class: "pk-ho-hundred", "aria-hidden": "true", focusable: "false" })) node.setAttribute(key, value);
  for (let i = 0; i < 100; i += 1) {
    const one = document.createElementNS(NS, "circle");
    const full = i < used;
    for (const [key, value] of Object.entries({ cx: Math.floor(i / 5) * 10 + 5, cy: (i % 5) * 20 + 10, r: full ? 4.1 : 2, class: full ? "on" : "" })) one.setAttribute(key, String(value));
    node.append(one);
  }
  return node;
}

const plan: ViewDef = {
  title: (w) => w.yours.parts.usage,
  has: (s) => planOf(s) !== null,
  build(c) {
    const { words } = c;
    const top = c.section("pk-ho-plan");
    const rest = c.section("pk-ho-meters");
    const resets = (at: number | null): string => (at === null ? "" : fill(words.home.resets, { when: resetWhen(at, c.deps.now(), c.deps.locale) }));
    const meters = () =>
      liveOnly(c.snap.usage.feed, c.snap.usage.meters)
        .map((one) => ({ label: one.label, percent: Math.max(0, Math.min(100, Math.round(one.usedPercent))), resets: resets(one.resetsAt) }))
        .sort((a, b) => b.percent - a.percent);
    const drawTop = c.live(
      top,
      () => meters()[0] ?? null,
      (one) => (one === null ? [] : [h("div", "", h("strong", "pk-ho-num", String(one.percent), h("small", "", "%")), labelNode(one.label, "pk-ho-mid"), h("span", "", one.resets)), hundred(one.percent)]),
    );
    const drawRest = c.live(
      rest,
      () => meters().slice(1, LIST),
      (list) => {
        rest.hidden = list.length === 0;
        return list.map((one) => {
          const bar = h("i", "pk-ho-meter");
          bar.style.setProperty("--n", `${one.percent}%`);
          return h("div", "", labelNode(one.label, "pk-ho-cut"), bar, h("em", "", `${one.percent}%`), h("span", "", one.resets));
        });
      },
    );
    return () => {
      drawTop();
      drawRest();
    };
  },
};

// ------------------------------------------------------------------ Shelf

/** What a file is, from its name: "CSV"; nothing when the name does not say. */
const endingOf = (name: string): string => /\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1]?.toUpperCase() ?? "";

const shelf: ViewDef = {
  title: (w) => w.yours.parts.shelf,
  has: (s) => liveOnly(s.shelf.feed, s.shelf.items).length > 0,
  build(c) {
    const { words } = c;
    const tiles = c.section("pk-ho-two");
    const note = c.section("", h("p", "", words.shelf.stays));
    note.classList.add("pk-ho-quiet");
    return c.live(
      tiles,
      () => liveOnly(c.snap.shelf.feed, c.snap.shelf.items).slice(0, LIST).map(({ id, name, kind, from, at, bytes, heldFor, send: way }) => ({ id, name, kind, from, at, bytes, heldFor, send: way })),
      (list, reg) =>
        list.map((one) => {
          const held = one.heldFor === "next-words";
          const kind = h("kbd", "", endingOf(one.name.text) || svg(one.kind === "picture" ? "picture" : "file", 14));
          const from = one.from === "captured" ? words.shelf.captured : one.from === "dropped" ? words.shelf.dropped : "";
          const facts = [formatBytes(one.bytes), from, c.clock(one.at)].filter((text) => text !== null && text !== "").join(" · ");
          const open = iconButton(c.deps, "open", fill(words.shelf.open, { name: one.name.text }), "", () => void c.deps.ask({ type: "shelf-open", id: one.id }));
          const clip = iconButton(c.deps, "clip", held ? words.shelf.held : one.send.ok ? words.shelf.withWords : one.send.reason.text, "", () => void c.deps.ask({ type: "shelf-send", id: one.id, to: { kind: "next-words" } }));
          if (held || !one.send.ok) clip.setAttribute("aria-disabled", "true");
          const remove = iconButton(c.deps, "x", words.shelf.removeTitle, "", () => void c.deps.ask({ type: "shelf-remove", id: one.id }));
          const tile = h("div", "pk-ho-tile", kind, labelNode(one.name, "pk-ho-mid pk-ho-cut"), h("span", "", held ? words.shelf.held : facts), h("div", "pk-ho-tools", reg(`open:${one.id}`, open), reg(`clip:${one.id}`, clip), reg(`x:${one.id}`, remove)));
          if (held) tile.dataset["on"] = "true";
          return tile;
        }),
    );
  },
};

// ------------------------------------------------------------------- Talk

const talk: ViewDef = {
  title: (w) => w.home.talk,
  has: () => true,
  build(c) {
    const { words } = c;
    c.section("", h("h3", "pk-ho-hero big", words.home.hey), h("p", "", words.home.heyNote));
    const start = c.deps.onTalk;
    if (start) c.section("pk-ho-foot", h("span"), c.button(words.voice.talk, () => start(), "main"));
    return () => undefined;
  },
};

// ----------------------------------------------------------- Capabilities

const caps: ViewDef = {
  title: (w) => w.rest.menu.caps,
  has: (s) => s.lights.feed.state === "live",
  build(c) {
    const { words } = c;
    const tiles = c.section("pk-ho-three");
    const now = c.section();
    const settings = c.deps.onSettings;
    if (settings) c.section("pk-ho-foot", h("span"), c.button(words.home.allPermissions, () => settings("permissions")));
    const drawTiles = c.live(
      tiles,
      () => CAPS.map((one) => ({ id: one.id, icon: one.icon, state: capState(c.snap, one.id).kind, text: capLine(c.snap, one.id, words.rest.caps) })),
      (list, reg) =>
        list.map((one) => {
          const w = words.rest.caps[one.id];
          const on = one.state === "on";
          const node = h("button", "pk-ho-tile", svg(one.icon, 22), h("span", "pk-ho-mid", w.name), h("span", "", one.text));
          node.type = "button";
          node.dataset["on"] = String(on);
          node.setAttribute("role", "switch");
          node.setAttribute("aria-checked", String(on));
          node.setAttribute("aria-label", `${w.name}: ${one.text}`);
          if (one.state === "unavailable") node.setAttribute("aria-disabled", "true");
          c.deps.own.listen(node, "click", () => {
            if (one.state !== "unavailable") c.ask(`home:light:${one.id}`, { type: "set-light", light: one.id, on: !on });
          });
          return reg(one.id, node);
        }),
    );
    // Who uses one of them now, and since when.
    const drawNow = c.live(
      now,
      () => c.snap.lights.lights.flatMap((one) => one.uses.map((use) => ({ who: use.who.name, what: use.what, since: use.since }))).slice(0, LIST),
      (list) => {
        now.hidden = list.length === 0;
        return [h("ol", "pk-ho-ledger", ...list.map((one, i) => line(i, c.clock(one.since), labelNode(one.what, "pk-ho-row"), labelNode(one.who))))];
      },
    );
    return () => {
      drawTiles();
      drawNow();
    };
  },
};

// ---------------------------------------------------------- Conversations

const conversations: ViewDef = {
  title: (w) => w.home.conversations,
  has: (s) => liveOnly(s.conversations.feed, s.conversations.items).length > 0,
  build(c) {
    const { words } = c;
    const first = c.section("pk-ho-lead");
    const rest = c.section();
    const items = () =>
      liveOnly(c.snap.conversations.feed, c.snap.conversations.items)
        .slice(0, LIST)
        .map(({ id, title, with: other, updatedAt, goOn }) => ({ id, title, name: other.name, updatedAt, goOn, busy: c.busy(`home:go-on:${id}`), waits: c.deps.memory.proposed.has(`home:go-on:${id}`) }));
    type Item = ReturnType<typeof items>[number];
    const go = (one: Item, cls = ""): HTMLButtonElement => {
      const key = `home:go-on:${one.id}`;
      const button = c.button(
        words.home.goOn,
        () => {
          const { memory } = c.deps;
          memory.proposed.delete(key);
          send({ memory, ask: (r) => c.deps.ask(r), own: c.deps.own }, key, { type: "go-on", id: one.id }, sync, (result) => {
            if (result.waitingForClick === true) memory.proposed.set(key, []);
          });
        },
        cls,
      );
      if (!one.goOn.ok || one.busy) button.setAttribute("aria-disabled", "true");
      button.setAttribute("aria-label", `${words.home.goOn}: ${one.title.text}`);
      return button;
    };
    const said = (one: Item): Child => (one.waits ? words.running.confirm : one.goOn.ok ? "" : one.goOn.reason.text);
    const drawFirst = c.live(
      first,
      () => items()[0] ?? null,
      (one, reg) => (one === null ? [] : [cap(labelNode(one.name), c.clock(one.updatedAt)), labelNode(one.title, "pk-ho-hero"), h("div", "pk-ho-foot", h("span", "", said(one)), reg("first", go(one, "main")))]),
    );
    const drawRest = c.live(
      rest,
      () => items().slice(1),
      (list, reg) => {
        rest.hidden = list.length === 0;
        return [h("ol", "pk-ho-ledger", ...list.map((one, i) => line(i + 1, c.clock(one.updatedAt), labelNode(one.title, "pk-ho-row"), said(one) || labelNode(one.name), reg(one.id, go(one)))))];
      },
    );
    function sync(): void {
      drawFirst();
      drawRest();
    }
    return sync;
  },
};

// ---------------------------------------------------------- What happened

const happened: ViewDef = {
  title: (w) => w.yours.parts.happened,
  has: (s) => liveOnly(s.happened.feed, s.happened.items).length > 0,
  build(c) {
    const box = c.section();
    return c.live(
      box,
      () => liveOnly(c.snap.happened.feed, c.snap.happened.items).slice(0, LIST).map((one) => ({ at: one.at, text: one.text, who: one.who.name })),
      (list) => [
        h(
          "ol",
          "pk-ho-ledger",
          ...list.map((one, i) => {
            const node = line(i, c.clock(one.at), labelNode(one.text, "pk-ho-row"), labelNode(one.who));
            if (i === 0) node.className = "first";
            return node;
          }),
        ),
      ],
    );
  },
};

// ------------------------------------------------------------------ Today

const HOUR = 3_600_000;
/** The day as a line, 8 to 19 or as far as its cards go: where each one is, and now. */
function dayLine(at: readonly number[], next: number | null, now: number): HTMLElement {
  const hour = (ms: number): number => new Date(ms).getHours() + new Date(ms).getMinutes() / 60;
  const from = Math.min(8, ...at.map((ms) => Math.floor(hour(ms))));
  const to = Math.max(19, ...at.map((ms) => Math.ceil(hour(ms))));
  const place = (node: HTMLElement, value: number): HTMLElement => {
    node.style.setProperty("--at", `${((value - from) / (to - from)) * 100}%`);
    return node;
  };
  const node = h("div", "pk-ho-line");
  node.setAttribute("aria-hidden", "true");
  for (let i = from; i <= to; i += 1) node.append(place(h("i", "", h("em", "", (i - from) % 2 === 0 ? String(i) : "")), i));
  for (const ms of at) node.append(place(h("b", ms === next ? "next" : ""), hour(ms)));
  if (hour(now) >= from && hour(now) <= to) node.append(place(h("u"), hour(now)));
  return node;
}

const today: ViewDef = {
  title: (w) => w.yours.parts.today,
  has: (s) => liveOnly(s.today.feed, s.today.cards).length > 0,
  build(c) {
    const next = c.section("pk-ho-next");
    const day = c.section();
    const rest = c.section("pk-ho-days");
    const cards = (): readonly TodayCard[] => liveOnly(c.snap.today.feed, c.snap.today.cards);
    const sameDay = (ms: number): boolean => new Date(ms).toDateString() === new Date(c.deps.now()).toDateString();
    // What comes next on the clock; with no time on any of them, the first card.
    const head = (): TodayCard | undefined => {
      const timed = cards().filter((one) => one.at !== null && one.at > c.deps.now() - HOUR / 4);
      return timed.sort((a, b) => (a.at ?? 0) - (b.at ?? 0))[0] ?? cards()[0];
    };
    const act = (one: TodayCard, reg: Reg, cls: string): HTMLElement[] => {
      const request = one.kind === "review" && one.action === null ? c.snap.requests[0] : undefined;
      const key = `home:today:${one.id}`;
      if (request) return [reg(one.id, c.button(c.words.home.open.answer, () => c.ask(key, { type: "show-request", id: request.id }), cls))];
      // What another service does with a press is not known here: that one is for the mouse.
      if (one.action?.support.ok === true) return [reg(one.id, c.button(one.action.label.text, () => c.ask(key, { type: "card-action", id: one.id }), cls, "click"))];
      return [];
    };
    const drawNext = c.live(
      next,
      () => ({ one: head() ?? null, asks: c.snap.requests.length, failed: c.failed("home:today") }),
      ({ one }, reg) =>
        one === null
          ? []
          : [
              ...(one.at === null ? [] : [strong("pk-ho-num", clockTime(one.at, c.deps.locale))]),
              h("div", "", labelNode(one.title, "pk-ho-hero"), labelNode(one.where), ...failedLine(c, "home:today")),
              ...act(one, reg, "main"),
            ],
    );
    const drawDay = c.live(
      day,
      () => ({ at: cards().flatMap((one) => (one.at !== null && sameDay(one.at) ? [one.at] : [])), next: head()?.at ?? null, now: Math.floor(c.deps.now() / 60_000) * 60_000 }),
      ({ at, next: soon, now }) => {
        day.hidden = at.length === 0;
        return at.length === 0 ? [] : [dayLine(at, soon, now)];
      },
    );
    const drawRest = c.live(
      rest,
      () => {
        const first = head()?.id;
        return cards()
          .filter((one) => one.id !== first)
          .sort((a, b) => Number(b.attention) - Number(a.attention) || (a.at ?? Infinity) - (b.at ?? Infinity))
          .slice(0, LIST);
      },
      (list, reg) => {
        rest.hidden = list.length === 0;
        return list.map((one) => {
          const node = h("div", "", h("span", "pk-ho-both", labelNode(one.title, "pk-ho-row pk-ho-cut"), labelNode(one.where, "pk-ho-cut")), h("em", "", one.at === null ? "" : clockTime(one.at, c.deps.locale)), ...act(one, reg, ""));
          node.dataset["need"] = String(one.attention);
          return node;
        });
      },
    );
    return () => {
      drawNext();
      drawDay();
      drawRest();
    };
  },
};

// ----------------------------------------------------------------- Timers

const timers: ViewDef = {
  title: (w) => w.yours.parts.timers,
  has: (s) => s.timers.feed.state === "live" && (s.timers.items.length > 0 || s.timers.start.ok),
  build(c) {
    const { words, deps } = c;
    const startKey = "home:timer:start";
    let clocks: { readonly out: HTMLElement; readonly item: TimerItem }[] = [];
    let line60: HTMLElement | null = null;
    const over = (item: TimerItem): boolean => item.state === "done" || item.endsAt <= deps.now();
    const stopper = (item: TimerItem, done: boolean, cls = ""): HTMLButtonElement => {
      const key = `home:timer:${item.id}`;
      const button = c.button(done ? words.remove : words.stop, () => c.ask(key, { type: "stop-timer", id: item.id }), cls, done ? undefined : "hold");
      if (!done) button.setAttribute("aria-label", fill(words.voice.stopTimer, { name: item.name.text }));
      if (c.busy(key)) button.setAttribute("aria-disabled", "true");
      return button;
    };
    const clock = (item: TimerItem, cls: string): HTMLElement => {
      const out = strong(cls);
      clocks.push({ out, item });
      return out;
    };
    const box = c.section("pk-ho-timers");
    const draw = c.live(
      box,
      () =>
        [...liveOnly(c.snap.timers.feed, c.snap.timers.items)]
          .map((item) => ({ item, done: over(item), busy: c.busy(`home:timer:${item.id}`) }))
          .sort((a, b) => Number(a.done) - Number(b.done) || a.item.endsAt - b.item.endsAt),
      (all, reg) => {
        clocks = [];
        line60 = null;
        const first = all[0];
        if (!first) return [h("h3", "pk-ho-hero", words.home.noTimers)];
        const ends = first.done ? words.items.done : clockTime(first.item.endsAt, deps.locale);
        line60 = first.done ? null : strip(TICKS);
        return [
          h("div", "pk-ho-timer", h("div", "", cap(labelNode(first.item.name)), clock(first.item, "pk-ho-num huge")), h("span", "pk-ho-side", h("span", "", ends), reg(first.item.id, stopper(first.item, first.done, "main")))),
          ...(line60 ? [line60] : []),
          h("div", "pk-ho-others", ...all.slice(1).map(({ item, done }) => h("div", "", labelNode(item.name, "pk-ho-cut"), clock(item, "pk-ho-small"), reg(item.id, stopper(item, done))))),
        ];
      },
    );
    const tick = (): void => {
      const now = deps.now();
      for (const { out, item } of clocks) {
        const text = over(item) ? words.items.done : formatLeft(item.endsAt, now);
        if (out.textContent !== text) out.textContent = text;
      }
      // A mark for each second left of this minute.
      const first = clocks[0];
      if (line60 && first) light(line60, Math.ceil((first.item.endsAt - now) / 1000) % TICKS || TICKS);
    };

    // A new one: how long, in minutes, and a name if you like.
    const minutes = h("input", "pk-ho-min");
    minutes.type = "text";
    minutes.value = "5";
    minutes.maxLength = 4;
    minutes.setAttribute("inputmode", "numeric");
    minutes.setAttribute("aria-label", words.timers.minutes);
    const name = h("input", "pk-ho-field");
    name.type = "text";
    name.maxLength = MAX_NAME;
    name.placeholder = words.timers.name;
    name.setAttribute("aria-label", words.timers.name);
    const status = h("p", "pk-ho-failed");
    status.setAttribute("role", "status");
    let wrong = false;
    const paint = (): void => {
      const full = !c.snap.timers.start.ok;
      form.hidden = full;
      minutes.setAttribute("aria-invalid", String(wrong));
      status.textContent = wrong ? words.timers.range : full ? words.timers.full : c.failed("home:timer") ? words.failed : "";
    };
    const step = (by: number): HTMLButtonElement => {
      const button = c.button(by < 0 ? `−${-by}` : `+${by}`, () => {
        minutes.value = String(Math.min(MINUTES_MAX, Math.max(1, (parseMinutes(minutes.value) ?? 0) + by)));
        wrong = false;
        paint();
      }, "round");
      button.setAttribute("aria-label", fill(by < 0 ? words.home.open.less : words.home.open.more, { n: Math.abs(by) }));
      return button;
    };
    const begin = (): void => {
      if (c.busy(startKey)) return;
      const count = parseMinutes(minutes.value);
      wrong = count === null;
      if (count !== null) {
        const label = cutName(name.value);
        c.ask(startKey, { type: "start-timer", minutes: count, ...(label === undefined ? {} : { name: label }) });
        name.value = "";
      }
      paint();
    };
    for (const field of [minutes, name]) {
      deps.own.listen(field, "keydown", (event) => {
        const e = event as KeyboardEvent;
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        begin();
      });
    }
    const form = h("div", "pk-ho-form", h("span", "pk-ho-stepper", step(-5), step(-1), minutes, h("span", "", words.timers.minutes), step(1), step(5)), name, c.button(words.timers.start, begin, "main"));
    c.section("pk-ho-new", cap(words.home.open.newTimer), form, status);
    return () => {
      draw();
      tick();
      paint();
    };
  },
};

// ------------------------------------------------------------------ Music

const music: ViewDef = {
  title: (w) => w.yours.parts.music,
  has: (s) => s.music.feed.state === "live" && s.music.track !== null,
  build(c) {
    const { words, deps } = c;
    const song = c.section("pk-ho-song");
    const names = (list: readonly (Label | null | undefined)[]): string => list.flatMap((one) => (one && one.text !== "" ? [one.text] : [])).join(" · ");
    const drawSong = c.live(
      song,
      () => ({ track: c.snap.music.track, app: c.snap.music.app, volume: c.snap.music.volume, cover: c.snap.music.cover ?? null }),
      ({ track, app, volume, cover }) => {
        if (track === null) return [];
        const art = h("i", "pk-ho-cover", svg("play", 28));
        art.setAttribute("aria-hidden", "true");
        if (cover !== null && /^data:image\/(png|jpeg);base64,/.test(cover)) {
          const image = h("img");
          image.alt = "";
          image.src = cover;
          art.replaceChildren(image);
        }
        return [art, h("div", "", cap(app ? labelNode(app) : "", volume === null ? "" : fill(words.home.open.volume, { n: Math.round(volume) })), labelNode(track.title, "pk-ho-hero big"), bdi(names([track.artist, track.album]), "pk-ho-mid"))];
      },
    );
    const line64 = strip(SEEK_TICKS);
    const elapsed = h("time");
    const total = h("time");
    const buttons = h("span", "pk-ho-transport");
    c.section("", line64, h("div", "pk-ho-foot", elapsed, buttons, total));
    const press = (action: "previous" | "play-pause" | "next"): void => c.ask(`home:music:${action}`, { type: "music-control", action });
    const drawButtons = c.live(
      buttons,
      () => ({ playing: c.snap.music.playing, prev: c.snap.music.previous.ok, play: c.snap.music.playPause.ok, next: c.snap.music.next.ok }),
      (now, reg) => {
        const gate = (button: HTMLButtonElement, ok: boolean): HTMLButtonElement => {
          button.setAttribute("aria-disabled", String(!ok));
          return button;
        };
        return [
          reg("prev", gate(iconButton(deps, "prev", words.music.previous, "", () => press("previous")), now.prev)),
          reg("play", gate(iconButton(deps, now.playing ? "pause" : "play", now.playing ? words.music.pause : words.music.play, "pk-hc-big", () => press("play-pause")), now.play)),
          reg("next", gate(iconButton(deps, "next", words.music.next, "", () => press("next")), now.next)),
        ];
      },
    );
    const run = (state: MusicState): void => {
      const at = musicPosition(state, deps.now());
      const length = state.duration;
      elapsed.textContent = at === null ? "" : formatDuration(at);
      total.textContent = length === null ? "" : formatDuration(length);
      line64.hidden = at === null || length === null || length <= 0;
      if (at !== null && length !== null && length > 0) light(line64, Math.round((at / length) * SEEK_TICKS));
    };
    return () => {
      drawSong();
      drawButtons();
      run(c.snap.music);
    };
  },
};

export const VIEWS: Readonly<Record<CardKind, ViewDef>> = { running, questions, plan, shelf, talk, caps, conversations, happened, today, timers, music };

/** The open card's inside: its name, "Put back", and its sections. */
export function buildView(kind: CardKind, deps: CardDeps, onBack: () => void): View {
  const def = VIEWS[kind];
  const node = h("div", "pk-ho-view");
  const c = new Ctx(deps, node);
  node.append(h("header", "", h("h2", "", def.title(deps.words)), c.button(deps.words.home.open.putBack, onBack)));
  const sync = def.build(c);
  c.onAsked = sync;
  sync();
  return { node, sync };
}
