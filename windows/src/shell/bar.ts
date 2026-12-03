// The bar: the new island's two sizes in the Enamel look. At rest it is a tiny
// tab holding the dot; opened, a plate with who is here, what is running, the
// lights in use, the ask field, music, timers, plan used, today, what happened,
// the shelf and "more", and one panel at a time under its item. Everything is
// read from the snapshot and asked through `host.ask`; the bar never answers an
// agent, never presses Allow and sends no ask by itself except the geometry it
// owes Peika: its press areas and where its dot is.
//
// One Disposer owns every listener, observer and subscription. The only clock
// is the one ticker (bar-ticker.ts), held only while a countdown or a playing
// position is on show; motion is CSS only (bar.css).

import type { LightId, Point, Rect, Snapshot, ThemeHost } from "../contract/index";
import type { PanelAnchor } from "./bar-model";
import {
  anyRunning,
  dotPlaces,
  escStep,
  everythingRows,
  feedWords,
  fitBar,
  formatLeft,
  isElsewhere,
  moveFocus,
  needsYou,
  placePanel,
  pressAreas,
  PRIORITY,
  roomBelow,
  rosetteFor,
  sameAreas,
  sameDots,
  soonestTimer,
  visibleParts,
  type ExtraPart,
  type Fit,
  type FitItem,
  type How,
  type Visible,
} from "./bar-model";
import { dropTarget } from "./bar-controls";
import { h, labelNode, newMemory, send, type DroppedRow, type PanelContext, type PanelPart } from "./bar-dom";
import { buildHome, type HomeView } from "./bar-home";
import { homeAreas } from "./bar-home-model";
import { clockIcon, moreIcon, noteIcon } from "./bar-icons";
import { buildFrame, type Frame } from "./bar-panels";
import { canTake } from "./bar-panel-shelf";
import { percentOf } from "./bar-panel-usage";
import { watchMotion } from "./bar-motion";
import { moments } from "./bar-moments";
import { addLayers, createMoments, type MomentNodes } from "./bar-moments-play";
import { createTicker } from "./bar-ticker";
import { createVoice, type VoiceDev } from "./bar-voice";
import { CARD_WIDTH, VEIL, voiceLayout } from "./bar-voice-model";
import { Disposer } from "./dispose";
import { createEngravingCache, engravingScale, placeEngraving, setEngraving, type EngravingCache } from "./enamel-engraving";
import { key as keyCap, lamp, light as lightBlock, plate } from "./enamel-parts";
import { rosette } from "./enamel-rosette";
import { dirOf, fill, localeOf } from "./locale";
import { shellWords } from "./words";

export interface BarOptions {
  /** A language tag; English without one. */
  locale?: string;
  /** Home was opened. A notification only: Home opens without waiting for it, and it may be left out. */
  onHome?: () => void;
  /** The Talk button in Home calls this and sends no ask. Without it there is no button. */
  onTalk?: () => void;
  /** The clock, in ms since 1970, for countdowns and times; the real one without it. */
  now?: () => number;
  /** For a development page: the reading direction when it is not the language's. */
  dir?: "ltr" | "rtl";
  /** For a development page: the veil's threads and what its pictures cost. */
  voice?: VoiceDev;
  /** The engraving image holder. Without one the bar makes its own; null draws no engraving. The bar clears it at dispose. */
  engraving?: EngravingCache | null;
}

export interface BarHandle {
  dispose(): void;
  /** Where the voice draws in Home: the same element while Home is open (empty when the voice is ready), else null. */
  voiceSlot(): HTMLElement | null;
}

type Size = "rest" | "bar" | "home";

interface Item {
  readonly key: string;
  readonly el: HTMLElement;
}

interface Cell {
  readonly id: "who" | "running" | "lights" | ExtraPart;
  readonly el: HTMLElement;
  readonly needs: boolean;
  readonly lights: readonly LightId[];
  /** The items inside it, for the arrow keys. */
  readonly items: readonly Item[];
  /** Before the ask field (who, running, lights) or after it (the six that follow). */
  readonly zone: "front" | "back";
  /** Rewrites the text nodes of a countdown; the bar holds the ticker for it only while it is on show. */
  readonly tick?: ((now: number) => void) | undefined;
}

const isExtra = (part: string): part is ExtraPart => ["music", "timers", "usage", "today", "happened", "shelf"].includes(part);

const EDGE = 16;
let mounts = 0;

const asKeyEvent = (event: Event): KeyboardEvent => event as KeyboardEvent;

export function mountBar(root: HTMLElement, host: ThemeHost, options: BarOptions): BarHandle {
  const locale = localeOf(options.locale);
  const dir = options.dir ?? dirOf(locale);
  const rtl = dir === "rtl";
  const words = shellWords(locale).bar;
  const own = new Disposer();
  const memory = newMemory();
  const now = options.now ?? Date.now;
  const ticker = createTicker(own, now);
  const uid = ++mounts;
  const panelId = (part: PanelPart): string => `pk-bar-${uid}-${part}`;

  // ------------------------------------------------------------- the nodes
  const theme = h("div", "pk-look pk-bar-theme");
  theme.dataset["look"] = "enamel";
  theme.dataset["size"] = "rest";
  theme.lang = locale;
  theme.dir = dir;

  const dotButton = (): HTMLButtonElement => {
    const node = h("button", "pk-bar-dot");
    node.type = "button";
    return node;
  };
  const restDot = dotButton();
  const tab = plate(restDot);
  tab.classList.add("pk-bar-tab");
  const tabLayers = addLayers(tab, false);
  const restStage = h("div", "pk-bar-stage pk-bar-stage-rest", tab);

  const barDot = dotButton();
  const group = h("span", "pk-bar-group");
  const extras = h("span", "pk-bar-group pk-bar-extras");
  const askField = h("button", "pk-bar-ask", h("span", "pk-bar-ask-text", words.ask), keyCap("Ctrl K"));
  askField.type = "button";
  askField.setAttribute("aria-haspopup", "dialog");
  askField.setAttribute("aria-controls", panelId("ask"));
  askField.setAttribute("aria-expanded", "false");
  const moreButton = h("button", "pk-bar-item pk-bar-more");
  moreButton.type = "button";
  moreButton.setAttribute("aria-label", words.yours.title);
  moreButton.setAttribute("aria-haspopup", "dialog");
  moreButton.setAttribute("aria-controls", panelId("bar"));
  moreButton.setAttribute("aria-expanded", "false");
  const moreIndicators = h("span", "pk-bar-indicators");
  const needNote = h("span", "pk-bar-sr", words.needsYou);
  needNote.id = `pk-bar-${uid}-need`;
  moreButton.append(moreIcon("pk-bar-more-icon"), moreIndicators, needNote);
  const bar = plate(barDot, group, h("span", "pk-bar-sep"), askField, extras, h("span", "pk-bar-sep"), moreButton);
  bar.classList.add("pk-bar");
  const barLayers = addLayers(bar, true);
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", words.name);
  bar.setAttribute("aria-orientation", "horizontal");
  for (const sep of bar.querySelectorAll(".pk-bar-sep")) sep.setAttribute("aria-hidden", "true");
  const barStage = h("div", "pk-bar-stage pk-bar-stage-bar", bar);
  const probe = h("span", "pk-bar-probe");
  probe.setAttribute("aria-hidden", "true");
  theme.append(restStage, barStage, probe);
  root.append(theme);
  own.add(() => theme.remove());

  // ---------------------------------------------------------------- state
  let size: Size = "rest";
  let tabKey = "dot";
  let items: Item[] = [];
  let fit: Fit = { kept: [], dropped: [], needs: false, lights: [] };
  let cells: Cell[] = [];
  let cellOwn = own.child();
  let viewKey = "";
  let frame: Frame | null = null;
  let frameOwn: Disposer | null = null;
  let open: { part: PanelPart; key: string } | null = null;
  let panelRect: Rect | null = null;
  const sent: { rest: Rect[] | null; bar: Rect[] | null; home: Rect[] | null; dots: { rest: Point; bar: Point; home: Point } | null } = { rest: null, bar: null, home: null, dots: null };
  let home: HomeView | null = null;
  let homeOwn: Disposer | null = null;
  let homeDotSeen: Point | null = null;
  /** Where the open panel's item was last seen, so a panel stays put when its item goes (a paused track, an empty shelf). */
  let anchorSeen: PanelAnchor | null = null;
  let barTicks: (() => void)[] = [];
  /** The voice hangs under a dot tab in the bar's place; what is there again when it goes. */
  let voiceHere = false;
  let voiceBack: "rest" | "bar" = "bar";

  // ----------------------------------------------------------- the moments
  /** True while Esc is being handled: no moment starts under it. */
  let closingNow = false;
  /** The jobs the user stopped from here: when one leaves it was stopped, it did not finish. */
  const stopped = new Set<string>();
  const connected = (list: readonly (HTMLElement | undefined)[]): HTMLElement[] => list.filter((node): node is HTMLElement => node !== undefined && theme.contains(node));
  const cellEls = (id: Cell["id"]): HTMLElement[] => connected(cells.filter((cell) => cell.id === id).map((cell) => cell.el));
  const momentNodes: MomentNodes = {
    dots: () => (size === "rest" ? [restDot] : size === "bar" ? [barDot] : home ? [home.dot] : []),
    glows: () => (size === "rest" ? [tabLayers.glow] : size === "bar" ? [barLayers.glow] : home ? [home.glow] : []),
    passes: (kind) => {
      if (kind === "home") return size === "home" && home ? home.passes() : [];
      return size === "bar" && barLayers.shine && barLayers.band ? [{ shine: barLayers.shine, band: barLayers.band, delay: 60, duration: 900 }] : [];
    },
    rows: (target) => (target === undefined ? [] : Array.from(theme.querySelectorAll<HTMLElement>(".pk-bar-row")).filter((row) => row.dataset["momentId"] === target)),
    settle: () => (size === "bar" ? [group] : []),
    timers: () => (size === "bar" ? cellEls("timers") : []),
    lights: () => (size === "bar" ? cellEls("lights") : []),
  };
  const played = createMoments({ own, root: theme, now, visible: () => !(typeof document !== "undefined" && document.hidden), closing: () => closingNow, rtl, nodes: momentNodes });
  let before: Snapshot | null = null;
  let started = false;
  /** Compares the last snapshot with this one and plays what happened. Draws only; it asks nothing. */
  const notice = (): void => {
    const after = snap();
    const list = moments(before, after, { first: !started, stopped });
    started = true;
    before = after;
    for (const id of [...stopped]) if (!after.jobs.jobs.some((job) => job.id === id)) stopped.delete(id);
    played.play(list);
  };
  /** The one way the panels reach the host: a stop pressed here is remembered, so its job leaving is not a finish. */
  const askHost: ThemeHost["ask"] = (request) => {
    if (request.type === "stop-job") stopped.add(request.id);
    else if (request.type === "stop-everything") for (const job of snap().jobs.jobs) stopped.add(job.id);
    return host.ask(request);
  };

  const snap = (): Snapshot => host.snapshot();
  const areaOf = (el: Element, origin: DOMRect | { left: number; top: number }): Rect => {
    const r = el.getBoundingClientRect();
    return { x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height };
  };
  const centre = (rect: Rect): Point => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  const tellHost = (request: Parameters<ThemeHost["ask"]>[0]): void => {
    host.ask(request).then(undefined, () => {});
  };

  // ------------------------------------------------------ the dots, items
  const setLamp = (button: HTMLButtonElement, need: boolean, label: string): void => {
    const kind = need ? "need" : "lit";
    if (button.getAttribute("data-lamp") !== kind) {
      button.replaceChildren(lamp(kind));
      button.setAttribute("data-lamp", kind);
    }
    button.setAttribute("aria-label", label);
  };

  const setTab = (key: string): void => {
    tabKey = key;
    for (const item of items) item.el.setAttribute("tabindex", item.key === tabKey ? "0" : "-1");
  };

  const focusItem = (key: string): void => {
    const item = items.find((one) => one.key === key);
    (item ? item.el : barDot).focus();
  };

  const updateExpanded = (): void => {
    for (const item of items) {
      if (item.el.hasAttribute("aria-expanded")) item.el.setAttribute("aria-expanded", String(open?.key === item.key));
    }
  };

  const toggle = (part: PanelPart, key: string, arg: LightId | null): void => {
    if (open?.key === key) closePanel(true);
    else openPanel(part, key, arg);
  };

  /** Holds the ticker for each countdown that is on show: only with the bar open and the cell kept. */
  const syncTicks = (): void => {
    for (const release of barTicks) release();
    barTicks = [];
    if (size !== "bar" || voiceHere) return;
    for (const cell of cells) if (cell.tick) barTicks.push(ticker.retain(cell.tick));
  };
  own.add(() => {
    for (const release of barTicks) release();
    barTicks = [];
  });

  const makeItem = (into: Item[], key: string, part: PanelPart, arg: LightId | null, children: (Node | string)[], label: string, className = ""): HTMLButtonElement => {
    const node = h("button", `pk-bar-item ${className}`.trim(), ...children);
    node.type = "button";
    node.setAttribute("aria-label", label);
    node.setAttribute("aria-haspopup", "dialog");
    node.setAttribute("aria-controls", panelId(part));
    node.setAttribute("aria-expanded", String(open?.key === key));
    cellOwn.listen(node, "click", () => toggle(part, key, arg));
    into.push({ key, el: node });
    return node;
  };

  // -------------------------------------------------------- the bar's cells
  function buildCells(s: Snapshot, vis: Visible, need: boolean): Cell[] {
    const out: Cell[] = [];
    const lightText = (id: LightId, state: Snapshot["lights"]["lights"][number]["state"]): string =>
      fill(words.lights.label, { light: words.lights.names[id], state: words.lights.states[state] });

    if (vis.who !== "hidden") {
      const current = s.people.people.find((one) => one.current);
      const into: Item[] = [];
      let item: HTMLButtonElement;
      if (vis.who === "live" && current) {
        item = makeItem(into, "who", "who", null, [rosette(rosetteFor(current.modelId ?? current.id)), labelNode(current.name, "pk-bar-ellipsis")], fill(words.who.label, { name: current.name.text }), "pk-bar-who");
        item.title = current.name.text;
      } else if (vis.who === "live") {
        item = makeItem(into, "who", "who", null, [h("span", "pk-bar-name", words.who.nobody)], words.who.nobody, "pk-bar-who");
      } else {
        const why = feedWords(s.people.feed);
        item = makeItem(into, "who", "who", null, [h("span", "pk-bar-name", words.who.title), ...(why ? [labelNode(why, "pk-bar-muted pk-bar-ellipsis")] : [])], words.who.title, "pk-bar-who");
        if (why) item.title = why.text;
      }
      out.push({ id: "who", el: item, needs: false, lights: [], items: into, zone: "front" });
    }

    if (vis.running !== "hidden") {
      const count = s.jobs.jobs.length;
      const into: Item[] = [];
      let item: HTMLButtonElement;
      if (vis.running === "live") {
        const kids: (Node | string)[] = [h("span", "pk-bar-name", words.running.item)];
        if (count > 0) kids.push(h("span", "pk-bar-count", String(count)));
        if (need) kids.push(h("span", "pk-bar-need"));
        const label = count > 0 ? fill(need ? words.running.labelNeed : words.running.label, { count }) : need ? words.running.needOnly : words.running.item;
        item = makeItem(into, "running", "running", null, kids, label, "pk-bar-running");
      } else {
        const why = feedWords(s.jobs.feed);
        item = makeItem(into, "running", "running", null, [h("span", "pk-bar-name", words.running.item), ...(why ? [labelNode(why, "pk-bar-muted pk-bar-ellipsis")] : [])], words.running.item, "pk-bar-running");
        if (why) item.title = why.text;
      }
      out.push({ id: "running", el: item, needs: need, lights: [], items: into, zone: "front" });
    }

    if (vis.lights !== "hidden") {
      const wrap = h("span", "pk-bar-lights");
      const into: Item[] = [];
      if (vis.lights === "live") {
        for (const id of vis.lightIds) {
          const state = s.lights.lights.find((one) => one.id === id)?.state ?? "unknown";
          const text = lightText(id, state);
          wrap.append(makeItem(into, `light:${id}`, "lights", id, [lightBlock(id, state === "in-use", text)], text, "pk-bar-light-button"));
        }
      } else {
        const why = feedWords(s.lights.feed);
        if (why) {
          const note = labelNode(why, "pk-bar-muted pk-bar-ellipsis");
          note.title = why.text;
          wrap.append(note);
        }
      }
      out.push({ id: "lights", el: wrap, needs: false, lights: vis.lights === "live" ? vis.lightIds.filter((id) => s.lights.lights.find((one) => one.id === id)?.state === "in-use") : [], items: into, zone: "front" });
    }
    return out;
  }

  /** What an item or a dropped row says: the words of the label, from the snapshot. */
  function extraLabel(id: ExtraPart, s: Snapshot): string {
    switch (id) {
      case "music":
        return s.music.track ? fill(s.music.playing ? words.items.music.playing : words.items.music.paused, { title: s.music.track.title.text }) : words.yours.parts.music;
      case "timers": {
        const soon = soonestTimer(s.timers.items);
        return soon ? fill(words.items.timer, { name: soon.name.text }) : words.yours.parts.timers;
      }
      case "usage":
        return s.usage.meters.length > 0 ? fill(words.items.usage, { n: Math.max(...s.usage.meters.map(percentOf)) }) : words.yours.parts.usage;
      case "today":
        return s.today.cards.length > 0 ? fill(words.items.today, { count: s.today.cards.length }) : words.yours.parts.today;
      case "happened":
        return words.yours.parts.happened;
      case "shelf":
        return s.shelf.items.length > 0 ? fill(words.items.shelf, { count: s.shelf.items.length }) : words.yours.parts.shelf;
    }
  }
  const extraNeed = (id: ExtraPart, s: Snapshot): boolean => id === "today" && s.today.feed.state === "live" && s.today.cards.some((card) => card.attention);
  const extraFeed = (id: ExtraPart, s: Snapshot) => s[id].feed;

  /** The six items after the ask field, each by what the snapshot has; a feed that is down shows its words and no number. */
  function buildExtras(s: Snapshot, vis: Visible): Cell[] {
    const out: Cell[] = [];
    for (const id of ["music", "timers", "usage", "today", "happened", "shelf"] as const) {
      const how: How = vis[id];
      if (how === "hidden") continue;
      const into: Item[] = [];
      const name = words.yours.parts[id];
      const label = how === "live" ? extraLabel(id, s) : name;
      const nameNode = h("span", "pk-bar-name", name);
      const why = how === "feed" ? feedWords(extraFeed(id, s)) : null;
      const note = why ? labelNode(why, "pk-bar-muted pk-bar-ellipsis") : null;
      let kids: (Node | string)[] = [nameNode];
      let tick: ((at: number) => void) | undefined;
      let extra = "";
      let describedBy: HTMLElement | null = null;
      if (id === "music") {
        const music = s.music;
        kids = [noteIcon("pk-bar-item-icon")];
        if (how === "live" && music.track) kids.push(labelNode(music.track.title, "pk-bar-ellipsis"));
        else kids.push(nameNode);
        if (how === "live" && !music.playing) extra = " is-paused";
      } else if (id === "timers") {
        kids = [clockIcon("pk-bar-item-icon")];
        const soon = how === "live" ? soonestTimer(s.timers.items) : null;
        if (soon?.state === "running") {
          const text = document.createTextNode(formatLeft(soon.endsAt, now()));
          kids.push(h("span", "pk-bar-time", text));
          if (anyRunning(s.timers.items)) tick = (at) => (text.data = formatLeft(soon.endsAt, at));
        } else if (soon) {
          kids.push(h("span", "pk-bar-time", words.items.done));
        } else kids.push(nameNode);
      } else if (id === "usage") {
        kids = how === "live" && s.usage.meters.length > 0 ? [h("span", "pk-bar-name", words.items.used), h("span", "pk-bar-count", `${Math.max(...s.usage.meters.map(percentOf))}%`)] : [nameNode];
      } else if (id === "today") {
        kids = [nameNode];
        if (how === "live" && s.today.cards.length > 0) kids.push(h("span", "pk-bar-count", String(s.today.cards.length)));
        if (extraNeed(id, s)) {
          kids.push(h("span", "pk-bar-need"));
          describedBy = h("span", "pk-bar-sr", words.needsYou);
          describedBy.id = `pk-bar-${uid}-today-need`;
          kids.push(describedBy);
        }
      } else if (id === "happened") {
        kids = [h("span", "pk-bar-name", words.items.happened)];
      } else {
        kids = [nameNode];
        if (how === "live" && s.shelf.items.length > 0) kids.push(h("span", "pk-bar-count", String(s.shelf.items.length)));
      }
      if (note) kids.push(note);
      const item = makeItem(into, id, id, null, kids, label, `pk-bar-x pk-bar-x-${id}${extra}`);
      if (describedBy) item.setAttribute("aria-describedby", describedBy.id);
      if (id === "music" && s.music.track && how === "live") item.title = s.music.track.title.text;
      else if (why) item.title = why.text;
      if (id === "shelf") dropTarget(cellOwn, item, () => canTake(snap().shelf), () => send({ memory, ask: (request) => host.ask(request), own }, "shelf-drop", { type: "shelf-take-drop" }, () => {}));
      out.push({ id, el: item, needs: extraNeed(id, s), lights: [], items: into, zone: "back", tick });
    }
    return out;
  }

  /** Rebuilds the changing cells, measures them, drops what does not fit. Returns whether it rebuilt. */
  function buildBar(force: boolean): boolean {
    const s = snap();
    const vis = visibleParts(s);
    const need = needsYou(s);
    const held = s.requestRoom.feed.state === "live" && s.requestRoom.count > 0;
    const current = s.people.people.find((one) => one.current);
    const key = JSON.stringify([
      vis,
      need,
      held,
      s.jobs.jobs.length,
      current?.name.text ?? null,
      current?.modelId ?? current?.id ?? null,
      s.lights.lights.map((one) => [one.id, one.state, one.feed.state]),
      [s.people.feed, s.jobs.feed, s.lights.feed, s.music.feed, s.timers.feed, s.usage.feed, s.today.feed, s.happened.feed, s.shelf.feed].map((feed) => (feed.state === "unavailable" ? feed.words.text : "")),
      (["music", "timers", "usage", "today", "happened", "shelf"] as const).map((id) => [extraLabel(id, s), extraNeed(id, s)]),
      soonestTimer(s.timers.items) === null ? null : [soonestTimer(s.timers.items)?.state, soonestTimer(s.timers.items)?.endsAt],
    ]);
    setLamp(restDot, held, held ? words.dot.openNeed : words.dot.open);
    setLamp(barDot, held, held ? words.dot.homeNeed : words.dot.home);
    if (!force && key === viewKey) return false;
    viewKey = key;

    const active = document.activeElement;
    const activeKey = items.find((one) => one.el === active)?.key;
    cellOwn.dispose();
    cellOwn = own.child();
    cells = [...buildCells(s, vis, need), ...buildExtras(s, vis)];
    group.replaceChildren(...cells.filter((cell) => cell.zone === "front").map((cell) => cell.el));
    extras.replaceChildren(...cells.filter((cell) => cell.zone === "back").map((cell) => cell.el));
    measure();
    collect();
    syncTicks();
    if (activeKey !== undefined && size === "bar") focusItem(activeKey);
    return true;
  }

  /** Measures every cell at its natural width, then drops the lowest priorities until the bar fits the screen. */
  function measure(): void {
    const screen = theme.getBoundingClientRect().width;
    const widths = cells.map((cell) => cell.el.getBoundingClientRect().width);
    const total = bar.getBoundingClientRect().width;
    const fixed = Math.max(0, total - widths.reduce((sum, width) => sum + width, 0));
    const list: FitItem[] = [
      { id: "fixed", width: fixed, priority: 99, fixed: true },
      ...cells.map((cell, i) => ({ id: cell.id, width: widths[i] ?? 0, priority: PRIORITY[cell.id], needs: cell.needs, lights: cell.lights })),
    ];
    fit = fitBar(list, screen > 0 ? screen - EDGE : Number.POSITIVE_INFINITY);
    cells = cells.filter((cell) => {
      if (!fit.dropped.includes(cell.id)) return true;
      cell.el.remove();
      return false;
    });
    moreIndicators.replaceChildren();
    if (fit.needs) moreIndicators.append(h("span", "pk-bar-need"));
    for (const id of fit.lights) {
      const mini = lightBlock(id, true, words.lights.names[id]);
      mini.classList.add("pk-bar-mini");
      moreIndicators.append(mini);
    }
    if (fit.needs) moreButton.setAttribute("aria-describedby", needNote.id);
    else moreButton.removeAttribute("aria-describedby");
  }

  /** The items in order, for the arrow keys and the one tab stop. */
  function collect(): void {
    const front = cells.filter((cell) => cell.zone === "front").flatMap((cell) => cell.items);
    const back = cells.filter((cell) => cell.zone === "back").flatMap((cell) => cell.items);
    items = [{ key: "dot", el: barDot }, ...front, { key: "ask", el: askField }, ...back, { key: "more", el: moreButton }];
    if (!items.some((one) => one.key === tabKey)) tabKey = "dot";
    for (const item of items) cellOwn.listen(item.el, "focus", () => setTab(item.key));
    setTab(tabKey);
    updateExpanded();
  }

  // -------------------------------------------------------------- panels
  function droppedRows(): readonly DroppedRow[] {
    const s = snap();
    const need = needsYou(s);
    const rows: DroppedRow[] = [];
    for (const id of fit.dropped) {
      if (id === "who") {
        const current = s.people.people.find((one) => one.current);
        rows.push({ part: "who", text: current ? fill(words.who.label, { name: current.name.text }) : words.who.title, need: false, lights: [] });
      } else if (id === "running") {
        const count = s.jobs.jobs.length;
        const text = count > 0 ? fill(need ? words.running.labelNeed : words.running.label, { count }) : need ? words.running.needOnly : words.running.item;
        rows.push({ part: "running", text, need, lights: [] });
      } else if (id === "lights") {
        rows.push({ part: "lights", text: words.lights.title, need: false, lights: fit.lights });
      } else if (isExtra(id)) {
        rows.push({ part: id, text: extraLabel(id, s), need: extraNeed(id, s), lights: [] });
      }
    }
    return rows;
  }

  /** The one factory of a panel's context: the bar's panels and Home's sections are built with it. In Home there is no "more" to open and no frame to close. */
  function makeContext(child: Disposer, arg: LightId | null, inHome: boolean): PanelContext {
    return {
      snapshot: snap,
      ask: askHost,
      find: (query) => host.find(query),
      now,
      retain: (update) => ticker.retain(update),
      own: child,
      words,
      locale,
      memory,
      arg,
      dropped: inHome ? () => [] : droppedRows,
      everything: inHome ? () => [] : () => everythingRows(snap(), visibleParts(snap()), fit.dropped),
      openPart: inHome
        ? () => {}
        : (next) => {
            // The lights panel needs one light: the first in use, else the first.
            const lights = snap().lights.lights;
            const light = next === "lights" ? (lights.find((one) => one.feed.state === "live" && one.state === "in-use") ?? lights[0])?.id ?? null : null;
            openPanel(next, "more", light);
          },
      close: inHome ? () => {} : () => closePanel(true),
    };
  }

  function openPanel(part: PanelPart, key: string, arg: LightId | null): void {
    closePanel(false);
    const child = own.child();
    frameOwn = child;
    const ctx = makeContext(child, arg, false);
    frame = buildFrame(part, panelId(part), ctx);
    open = { part, key };
    barStage.append(frame.node);
    updateExpanded();
    place();
    frame.view.focus?.();
  }

  function closePanel(focus: boolean): void {
    if (!frame || !open) return;
    const key = open.key;
    frameOwn?.dispose();
    frameOwn = null;
    frame.node.remove();
    frame = null;
    open = null;
    panelRect = null;
    anchorSeen = null;
    updateExpanded();
    if (focus) focusItem(key);
    publish();
  }

  function openBar(): void {
    if (size === "bar") return;
    size = "bar";
    theme.dataset["size"] = "bar";
    played.stop();
    syncTicks();
    barDot.focus();
    place();
    played.play([{ kind: "open" }]);
  }

  /** Opens Home from the bar (from rest it opens the bar first). Focus goes to the ask field, or stays on the big dot. */
  function openHome(focus: "field" | "dot"): void {
    if (size === "home") {
      if (focus === "field") home?.focusField();
      return;
    }
    if (size === "rest") openBar();
    closePanel(false);
    leaveVoice();
    played.stop();
    size = "home";
    theme.dataset["size"] = "home";
    syncTicks();
    restStage.remove();
    barStage.remove();
    const child = own.child();
    homeOwn = child;
    home = buildHome({
      own: child,
      snapshot: snap,
      words,
      locale,
      rtl,
      memory,
      uid,
      screen: () => {
        const r = theme.getBoundingClientRect();
        return { width: r.width, height: r.height };
      },
      origin: () => theme.getBoundingClientRect(),
      makeCtx: (inner, arg) => makeContext(inner, arg, true),
      onTalk: options.onTalk,
      close: () => closeHome(true),
      changed: () => publish(),
    });
    theme.append(home.node);
    showVoiceInHome();
    home.layout();
    refreshEngraving();
    publish();
    played.play([{ kind: "home" }]);
    if (focus === "field") home.focusField();
    else home.dot.focus();
    options.onHome?.();
  }

  function closeHome(focus: boolean): void {
    if (!home || !homeOwn) return;
    voice.attach(null);
    played.stop();
    homeOwn.dispose();
    homeOwn = null;
    home.node.remove();
    home = null;
    size = "bar";
    theme.dataset["size"] = "bar";
    theme.append(restStage, barStage, probe);
    layout();
    if (focus) barDot.focus();
    syncVoice();
  }

  // ------------------------------------------------------------- the voice
  const voice = createVoice({
    own,
    snapshot: snap,
    ask: (request) => host.ask(request),
    streams: host.streams,
    words,
    memory,
    uid,
    theme,
    now,
    onTalk: options.onTalk,
    changed: () => syncVoice(),
    dev: options.voice,
  });

  /** In Home the voice fills the slot under the big dot. */
  function showVoiceInHome(): void {
    if (!home) return;
    const up = voice.up();
    if (up && voice.panel.parentNode !== home.voiceSlot) voice.attach(home.voiceSlot, home.dot);
    else if (!up) {
      const had = voice.hasFocus();
      if (home.voiceSlot.firstChild) voice.attach(null);
      if (had) home.dot.focus();
    }
    home.setVoice(up, voice.open());
    home.voiceSlot.classList.toggle("has-veil", voice.veiled());
    voice.room(up ? VEIL.x : null);
  }

  function leaveVoice(): void {
    if (!voiceHere) return;
    voiceHere = false;
    delete theme.dataset["voice"];
    voice.stage.remove();
  }

  /** The voice came, went or changed: it takes the bar's place, or Home's slot, and gives it back. */
  function syncVoice(): void {
    if (own.disposed) return;
    if (size === "home") {
      showVoiceInHome();
      publish();
      return;
    }
    const up = voice.up();
    if (up && !voiceHere) {
      const active = document.activeElement;
      const had = active !== null && (barStage.contains(active) || restStage.contains(active));
      closePanel(false);
      voiceBack = size === "rest" ? "rest" : "bar";
      size = "bar";
      voiceHere = true;
      theme.dataset["size"] = "bar";
      theme.dataset["voice"] = "on";
      voice.attach(null);
      theme.append(voice.stage);
      syncTicks();
      if (had) voice.tabDot.focus();
    } else if (!up && voiceHere) {
      const had = voice.hasFocus();
      leaveVoice();
      voice.room(null);
      if (voiceBack === "rest") closeBar(had);
      else {
        syncTicks();
        if (had) barDot.focus();
        place();
      }
      return;
    }
    if (voiceHere) place();
  }

  /** Where the threads hang from: the middle, at the height of the bar's dot. */
  const voiceDot = (origin: DOMRect): { x: number; y: number } => ({ x: origin.width / 2, y: centre(areaOf(barDot, origin)).y });

  /** Hangs the voice in the middle of the top edge, where the dot rests, clear of Peika's request window. */
  function positionVoice(): void {
    if (!voiceHere) return;
    const origin = theme.getBoundingClientRect();
    const screen = { width: origin.width, height: origin.height };
    const dot = voiceDot(origin);
    const px = (value: number): string => `${Math.round(value)}px`;
    voice.tab.style.left = px(dot.x - areaOf(voice.tab, origin).width / 2);
    voice.panel.style.setProperty("--look-room", `${screen.height}px`);
    const box = areaOf(voice.panel, origin);
    const { veil, card } = voiceLayout(dot, screen, snap().requestRoom, rtl, { width: box.width || CARD_WIDTH, height: box.height }, voice.veiled());
    voice.panel.style.left = px(card.x);
    voice.panel.style.top = px(card.y);
    if (screen.height > 0) voice.panel.style.setProperty("--look-room", `${roomBelow(card.y, screen.height)}px`);
    if (veil) {
      voice.veil.style.left = `${veil.x}px`;
      voice.veil.style.top = `${veil.y}px`;
    }
    voice.room(veil ? dot.x - veil.x : null);
  }

  function closeBar(focus: boolean): void {
    played.stop();
    closePanel(false);
    size = "rest";
    theme.dataset["size"] = "rest";
    syncTicks();
    if (focus) restDot.focus();
    place();
  }

  /** Puts the open panel under its item, clear of Peika's request window, and keeps its engraving going. */
  function positionPanel(): void {
    if (!frame || !open) return;
    const s = snap();
    const origin = theme.getBoundingClientRect();
    const screen = { width: origin.width, height: origin.height };
    const item = items.find((one) => one.key === open?.key)?.el;
    const barRect = areaOf(bar, origin);
    const node = frame.node;
    const roomFor = (y: number): void => {
      if (screen.height > 0) node.style.setProperty("--look-room", `${roomBelow(y, screen.height)}px`);
    };
    let anchor: PanelAnchor;
    if (item) {
      const anchorRect = areaOf(item, origin);
      anchor = { x: anchorRect.x, width: anchorRect.width, barBottom: barRect.y + barRect.height };
      anchorSeen = anchor;
    } else {
      const anchorRect = areaOf(moreButton, origin);
      anchor = anchorSeen ?? { x: anchorRect.x, width: anchorRect.width, barBottom: barRect.y + barRect.height };
    }
    roomFor(anchor.barBottom + 10);
    let box = node.getBoundingClientRect();
    const at = placePanel(anchor, { width: box.width, height: box.height }, screen, s.requestRoom, rtl, open.part === "ask" ? "centre" : "edge");
    roomFor(at.y);
    box = node.getBoundingClientRect();
    node.style.left = `${at.x}px`;
    node.style.top = `${at.y}px`;
    panelRect = { x: at.x, y: at.y, width: box.width, height: box.height };
  }

  // ------------------------------------------------------------- layout
  const placeRest = placeEngraving(restStage, restDot, own);
  const placeBar = placeEngraving(barStage, barDot, own);
  const placeVoice = placeEngraving(voice.stage, voice.tabDot, own);
  const cache = options.engraving === undefined ? createEngravingCache() : options.engraving;
  let engravingKey = "";
  own.add(() => cache?.clear());

  function refreshEngraving(): void {
    if (!cache || typeof getComputedStyle !== "function") return;
    const colour = getComputedStyle(theme).getPropertyValue("--look-engrave").trim();
    if (!/^#[0-9a-f]{6}$/i.test(colour)) return;
    const scale = engravingScale(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);
    const wanted = `${colour}|${scale}`;
    if (wanted === engravingKey) return;
    engravingKey = wanted;
    cache.url(colour, colour, scale, (css) => {
      if (!own.disposed) setEngraving(theme, css);
    }).then(undefined, () => {});
  }

  function refreshLook(): void {
    refreshEngraving();
    voice.recolour();
  }

  /** Tells Peika the geometry, only what changed. */
  function publish(): void {
    const origin = theme.getBoundingClientRect();
    const room = snap().requestRoom;
    const areas =
      size === "home" && home
        ? homeAreas(home.rects(), room, origin.width)
        : pressAreas(size === "rest" ? [areaOf(tab, origin)] : voiceHere ? [areaOf(voice.tab, origin), areaOf(voice.panel, origin)] : [areaOf(bar, origin), ...(panelRect ? [panelRect] : [])], room, origin.width);
    if (!sameAreas(sent[size] ?? [{ x: -1, y: -1, width: -1, height: -1 }], areas)) {
      sent[size] = areas;
      tellHost({ type: "set-press-areas", size, areas });
    }
    // While Home is open the bar is out of the page: its dots keep the last places that were measured.
    const places =
      size === "home" && home
        ? dotPlaces(sent.dots?.rest ?? { x: 0, y: 0 }, sent.dots?.bar ?? { x: 0, y: 0 }, (homeDotSeen = home.dotPoint()))
        : dotPlaces(centre(areaOf(restDot, origin)), voiceHere ? voiceDot(origin) : centre(areaOf(barDot, origin)), homeDotSeen ?? undefined);
    if (!sameDots(sent.dots, places)) {
      sent.dots = places;
      tellHost({ type: "set-dot-places", places });
    }
  }

  /** After a change of size, panel, screen or text: position, engraving, geometry. */
  function place(): void {
    positionPanel();
    positionVoice();
    placeRest();
    placeBar();
    if (voiceHere) placeVoice();
    refreshEngraving();
    publish();
  }

  function layout(): void {
    if (size === "home") {
      home?.layout();
      publish();
      return;
    }
    buildBar(true);
    place();
  }

  // ------------------------------------------------------------- events
  own.listen(restDot, "click", openBar);
  own.listen(barDot, "click", () => openHome("dot"));
  own.listen(restDot, "focus", () => setTab("dot"));
  own.listen(moreButton, "click", () => toggle("bar", "more", null));
  own.listen(askField, "click", () => toggle("ask", "ask", null));
  own.listen(bar, "keydown", (event) => {
    const e = asKeyEvent(event);
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const at = items.findIndex((one) => one.el === e.target);
    if (at < 0) return;
    items[moveFocus(e.key, at, items.length, rtl)]?.el.focus();
    e.preventDefault();
  });

  own.listen(document, "keydown", (event) => {
    const e = asKeyEvent(event);
    const target = e.target as Node | null;
    if (!target || !(theme.contains(target) || target === document.body)) return;
    // Ctrl+Shift+K: Home, and the field to type in. Inside Home it only focuses the field. It asks nothing.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.shiftKey && e.key.toLowerCase() === "k") {
      if (e.isComposing) return;
      e.preventDefault();
      openHome("field");
      return;
    }
    // Ctrl K, anywhere in the theme's window: the ask panel, and the field to type in; in Home the field that is there.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (size === "home") {
        home?.focusField();
        return;
      }
      // The voice is in the bar's place: the field that is there is Home's.
      if (voiceHere) {
        openHome("field");
        return;
      }
      openBar();
      if (open?.part === "ask") frame?.view.focus?.();
      else openPanel("ask", "ask", null);
      return;
    }
    if (e.key !== "Escape" || e.isComposing) return;
    const step = escStep({ voice: voice.escStops(), form: size === "home" ? (home?.formOpen() ?? false) : (frame?.view.formOpen() ?? false), panel: frame !== null, bar: size === "bar", home: size === "home" });
    if (step === "none") return;
    e.preventDefault();
    // A moment that is running stops, and none starts while the step closes something.
    played.stop();
    closingNow = true;
    if (step === "voice") voice.esc();
    else if (step === "form") {
      if (size === "home") home?.closeForm();
      else frame?.view.closeForm();
    } else if (step === "home") closeHome(true);
    else if (step === "panel") closePanel(true);
    else if (voiceHere) {
      // An open voice stays on show; what is stopped, muted or failed goes.
      if (voice.open()) voiceBack = "rest";
      else voice.dismiss();
    } else closeBar(true);
    closingNow = false;
  });

  // A press elsewhere only closes, one step: it never asks anything and never touches a question or a request.
  own.listen(theme, "pointerdown", (event) => {
    // The voice is not closed by a press elsewhere.
    if (size === "rest" || voiceHere) return;
    const e = event as PointerEvent;
    const origin = theme.getBoundingClientRect();
    const point = { x: e.clientX - origin.left, y: e.clientY - origin.top };
    if (size === "home") {
      if (home && isElsewhere(point, home.rects())) closeHome(false);
      return;
    }
    const rects = [areaOf(bar, origin), ...(panelRect ? [panelRect] : [])];
    if (!isElsewhere(point, rects)) return;
    const step = escStep({ form: false, panel: frame !== null, bar: true });
    if (step === "panel") closePanel(false);
    else closeBar(false);
  });

  const motion = watchMotion(own, [theme], snap, () => voice.motionChanged());
  const redraw = (): void => {
    motion();
    voice.refresh();
    if (size === "home") {
      home?.refresh();
      publish();
      return;
    }
    const rebuilt = buildBar(false);
    if (frame) {
      frame.view.refresh();
      if (frame.hadData && !frame.view.hasData()) closePanel(true);
      else frame.hadData = frame.hadData || frame.view.hasData();
    }
    if (rebuilt || frame || voiceHere) place();
    else publish();
  };
  own.add(
    host.subscribe(() => {
      redraw();
      notice();
    }),
  );

  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(() => layout());
    observer.observe(theme);
    observer.observe(probe);
    own.add(() => observer.disconnect());
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    own.listen(dark, "change", refreshLook);
  }
  if (typeof MutationObserver === "function" && typeof document.documentElement === "object") {
    const watch = new MutationObserver(refreshLook);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    own.add(() => watch.disconnect());
  }

  layout();
  voice.refresh();
  notice();
  return { dispose: () => own.dispose(), voiceSlot: () => home?.voiceSlot ?? null };
}
