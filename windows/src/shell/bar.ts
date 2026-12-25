// The bar: the new island's two sizes in the Koro glass look. At rest it is a tiny
// tab holding the dot; opened, a plate with who is here, what is running, the
// lights in use, the ask field, music, timers, plan used, today, what happened,
// the shelf and "more", and one panel at a time under its item. Everything is
// read from the snapshot and asked through `host.ask`; the bar never answers an
// agent, never presses Allow and sends no ask by itself except the geometry it
// owes Koro: its press areas and where its dot is.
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
import type { SectionId } from "./settings-model";
import { awayFromHome } from "./bar-home-model";
import type { OpenCamera } from "./home-hand";
import { clockIcon, moreIcon, noteIcon } from "./bar-icons";
import { buildFrame, type Frame } from "./bar-panels";
import { cue } from "./cues";
import { canTake } from "./bar-panel-shelf";
import { percentOf } from "./bar-panel-usage";
import { watchMotion } from "./bar-motion";
import { moments } from "./bar-moments";
import { addLayers, createMoments, type MomentNodes } from "./bar-moments-play";
import { createTicker } from "./bar-ticker";
import { createAsk, type AskView, type VoiceDev } from "./bar-voice";
import { shortQuestion } from "./bar-voice-model";
import { createOrbSet, orbStateOf } from "./orb";
import { buildRest, type Holds, type RestView } from "./bar-rest";
import { GLAD_MS, type Mood } from "./dog-moods";
import { buildCapture } from "./bar-capture";
import { restIcon } from "./rest-icons";
import { buildNeeds } from "./bar-needs";
import { createNotes } from "./notes";
import { createPages, type Pages } from "./bar-pages";
import type { ChatsOpts } from "./chats";
import { mayShow } from "./notes-model";
import { Disposer } from "./dispose";
import { agentMark, key as keyCap, light as lightBlock, plate } from "./glass-parts";
import { dirOf, fill, localeOf } from "./locale";
import type { Note } from "./notes-model";
import { shellWords } from "./words";
import { setTip } from "./tip";

export interface BarOptions {
  /** A language tag; English without one. */
  locale?: string;
  /** The app just started: the bar plays its start-up once (bar-startup.ts). */
  startup?: boolean;
  /** Home was opened. A notification only: Home opens without waiting for it, and it may be left out. */
  onHome?: () => void;
  /** The Talk card and the "+" of an empty card call this and send no ask. Without it they are not there. */
  onTalk?: () => void;
  /** Takes Esc from the other programs while an answer is on screen and the page has no keyboard, or gives it back; says whether it is held. Pressed, the page calls `closeAnswer`. */
  holdEsc?: (on: boolean) => Promise<boolean>;
  /** Home's Chats button calls this. Without it there is no button. */
  onChats?: () => void;
  /** Review in Needs you: Koro's request window opens on that request. It answers nothing. Without it there is no Review button. */
  onReview?: (id: string) => void;
  /** The camera, for Home by hand (home-hand.ts). Without it Home has no hand button. */
  camera?: OpenCamera | undefined;
  /** The clock, in ms since 1970, for countdowns and times; the real one without it. */
  now?: () => number;
  /** For a development page: the reading direction when it is not the language's. */
  dir?: "ltr" | "rtl";
  /** For a development page: what the voice's pictures cost. */
  voice?: VoiceDev;
}

export interface BarHandle {
  dispose(): void;
  /** Where the voice draws in Home: the same element while Home is open (empty when the voice is ready), else null. */
  voiceSlot(): HTMLElement | null;
  /** The bar at rest, for the preview and tests: its form, frames, and the shrink and wake on demand. */
  readonly rest: { form(): string } & RestView["dev"];
  /** Opens Chats (Home's Chats button asks the page that mounted the bar; it calls this). */
  openChats(opts?: ChatsOpts): void;
  /** The window is put away (paused): nothing of the bar moves until it is back. */
  setAway(on: boolean): void;
  /** Closes the answer on screen, as its Close does; nothing when there is none. */
  closeAnswer(): void;
  /** Opens the wide bar with its panels. Nothing on screen does: the orb opens Home. For the development pages and the tests. */
  openBar(): void;
  /** Opens Home, as a click on the dot does. */
  openHome(): void;
  /** What is on show: the bar at rest or open, Home, or the page in Home's place. */
  at(): "rest" | "bar" | "home" | "chats" | "detail" | "settings";
  /** What is typed in Chats, unsent, or was as it closed. */
  readonly draft: Pages["draft"];
  /** Opens a session's detail. */
  openDetail(id: string): void;
  /** Home's rim light, for the preview and tests: frames drawn, a frame pending, the cards on show. Zero when Home is not open. */
  readonly home: { frames(): number; pending(): boolean; cards(): number };
  /** Settings, for the preview and tests: open it (at a section), the section on show, whether a hotkey is being recorded, the search. Frames and a pending frame are in `home`. */
  readonly settings: { open(section?: SectionId): void; section(): string | null; shown(): boolean; recording(): boolean; query(): string };
  /** One ask (Listening, Thinking, Done), for the preview and tests: its face and foot, its frames, the fold. */
  readonly voice: { face(): string; foot(): string } & AskView["dev"];
  /** Needs you and the cards under the bar, for the preview and tests. */
  readonly needs: { shown(): boolean; current(): string | null; step(by: number): void };
  readonly notes: { shown(): number; more(): number; held(): boolean; push(note: Note): void; clear(): void };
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
/** A key pressed in a field types; it is not a shortcut. */
const typing = (target: Node | null): boolean => {
  const el = target as HTMLElement | null;
  return el !== null && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable === true);
};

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
  theme.dataset["look"] = "glass";
  theme.dataset["size"] = "rest";
  theme.lang = locale;
  theme.dir = dir;

  // Koro's orb is the dot: one set draws every orb of this theme and owns the one loop they share.
  /** The window is put away (paused): no orb moves, the voice box's neither. */
  let away = false;
  const orbs = createOrbSet({ own, streams: host.streams, theme, hidden: () => away || document.visibilityState === "hidden" });
  let size: Size = "rest";
  /** One ask (Listening, Thinking, Done) is on show in the bar's place: the resting bar has opened into its box. */
  let voiceHere = false;
  /** Something needs you, and is what the frame holds. */
  let needsHere = false;
  const holds = (): Holds => (voiceHere ? "ask" : needsHere ? "needs" : "rest");
  // A session's detail and Chats open in Home's place (bar-pages.ts); the bar only gives them its size and Home.
  const pages = createPages({
    own,
    host,
    snapshot: () => host.snapshot(),
    words,
    memory,
    now,
    theme,
    reduced: () => theme.dataset["motion"] === "reduced",
    hideTip: () => undefined,
    locale,
    win: shellWords(locale).window,
    hasHome: () => home !== null,
    leaveHome: () => {
      if (!home || !homeOwn) return 0;
      const view = home;
      const child = homeOwn;
      home = null;
      homeOwn = null;
      view.node.dataset["handoff"] = "true";
      const ms = view.leave();
      leaving = { view, own: child, stop: own.timeout(() => finishLeaving(), ms + 40) };
      return ms;
    },
    showHome: (delay) => {
      mountHome(delay);
      publish();
    },
    enter: () => {
      finishLeaving();
      closePanel(false);
      leaveVoice(false);
      played.stop();
      size = "home";
      theme.dataset["size"] = "home";
      rest.sizeChanged();
      syncTicks();
    },
    toRest: (focus) => {
      played.stop();
      size = "rest";
      theme.dataset["size"] = "rest";
      rest.sizeChanged();
      syncTicks();
      layout();
      if (focus) firstButton().focus();
      syncVoice();
    },
    insert: (node) => theme.insertBefore(node, restStage),
    changed: () => publish(),
    review: (id) => (options.onReview ? options.onReview(id) : void host.ask({ type: "show-request", id }).then(undefined, () => undefined)),
  });
  const dotButton = (shown: () => boolean): HTMLButtonElement => {
    const node = h("button", "pk-bar-dot");
    node.type = "button";
    node.append(orbs.orb(30, shown).node);
    return node;
  };
  /** The small form's button, with the dog's head asleep; the full bar has him on its edge instead. */
  const restDot = h("button", "pk-bar-dot");
  restDot.type = "button";
  // The bar at rest: the pill you type in, its chip, suggestions, menu and small forms (bar-rest.ts).
  /** What a file makes him do: perked while it is over the bar, glad or puzzled once it is dropped. */
  let dropMood: { readonly mood: Mood; readonly key: string } | null = null;
  let dropCount = 0;
  const rest = buildRest({
    own,
    host,
    words,
    startup: options.startup === true,
    theme,
    dot: restDot,
    locale,
    now,
    uid,
    atRest: () => (size === "rest" || size === "home") && holds() === "rest",
    inHome: () => size === "home",
    openHome: () => openHome("dot"),
    onDog: () => {
      if (!voiceHere || !voice.dogClick()) openHome("dot");
    },
    mood: () => (voiceHere ? voice.mood() : dropMood !== null ? dropMood : needs.shown() ? { mood: "attend", key: String(needs.current()?.id ?? "") } : { mood: "rest", key: "" }),
    openSettings: (section) => pages.openSettings(section === undefined ? {} : { section }),
    openDetail: (id) => pages.openDetail(id),
    changed: () => publish(),
    pointer: (p) => capture.pointer(p),
  });
  const tab = rest.tab;
  /** The bar's first button: the dog, or the small form's. */
  const firstButton = (): HTMLButtonElement => (rest.form() === "small" ? restDot : rest.dog.node);
  const tabLayers = addLayers(tab, false);
  const restStage = h("div", "pk-bar-stage pk-bar-stage-rest", rest.node);

  const barDot = dotButton(() => size === "bar" && !voiceHere);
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
  bar.append(orbs.edge(bar, 28).node);
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", words.name);
  bar.setAttribute("aria-orientation", "horizontal");
  for (const sep of bar.querySelectorAll(".pk-bar-sep")) sep.setAttribute("aria-hidden", "true");
  const barStage = h("div", "pk-bar-stage pk-bar-stage-bar", bar);
  const probe = h("span", "pk-bar-probe");
  probe.setAttribute("aria-hidden", "true");
  theme.append(barStage, restStage, probe);

  // Files dragged over the window: the bar becomes a target. A drop is one ask and no file is read; the count is only how many things came.
  const dropPill = h("div", "pk-drop");
  dropPill.dataset["state"] = "";
  theme.append(dropPill);
  const dropHere = (): boolean => canTake(snap().shelf);
  const feelDrop = (mood: Mood | null): void => {
    dropMood = mood === null ? null : { mood, key: `drop-${dropCount}` };
    rest.refresh();
  };
  const dropEnd = (): void => {
    dropPill.dataset["state"] = "";
    delete theme.dataset["drop"];
    if (dropMood !== null) feelDrop(null);
  };
  /** The pill: an icon that draws or shakes, and its words. */
  const dropSay = (state: "over" | "done" | "refused", icon: "file" | "check" | "x", ...text: (Node | string)[]): void => {
    const mark = h("span", "pk-drop-mark", restIcon(icon, 18));
    mark.setAttribute("aria-hidden", "true");
    dropPill.replaceChildren(mark, h("span", "pk-drop-text", ...text));
    dropPill.dataset["state"] = state;
  };
  const dragIn = (event: Event): void => {
    event.preventDefault();
    if (!dropHere() || size === "bar" || voiceHere) return;
    if (dropPill.dataset["state"] !== "over") {
      dropCount += 1;
      dropSay("over", "file", words.home.dropIt);
      theme.dataset["drop"] = "true";
      feelDrop("perk");
    }
  };
  own.listen(theme, "dragenter", dragIn);
  own.listen(theme, "dragover", dragIn);
  own.listen(theme, "dragleave", (event) => {
    const e = event as DragEvent;
    if (e.relatedTarget == null) dropEnd();
  });
  own.listen(theme, "drop", (event) => {
    // The shelf's own cell took it (and said so): nothing is asked twice.
    const taken = event.defaultPrevented;
    event.preventDefault();
    if (taken) return dropEnd();
    const ok = dropPill.dataset["state"] === "over" && dropHere();
    if (!ok) return dropEnd();
    const before = new Set(snap().shelf.items.map((one) => one.id));
    const at = dropCount;
    dropPill.dataset["state"] = "waiting";
    void host.ask({ type: "shelf-take-drop" }).then(
      (result) => {
        // Another drag began: this one says nothing more.
        if (own.disposed || at !== dropCount) return;
        delete theme.dataset["drop"];
        if (result.ok) {
          const added = snap().shelf.items.filter((one) => !before.has(one.id));
          const name = added.length === 1 ? added[0]?.name : undefined;
          if (name === undefined) dropSay("done", "check", words.home.dropped);
          else {
            const [head, tail] = words.home.droppedOne.split("{name}");
            dropSay("done", "check", head ?? "", labelNode(name, "pk-drop-name"), tail ?? "");
          }
          feelDrop("glad");
        } else {
          dropSay("refused", "x", result.reason);
          feelDrop("puzzled");
        }
      },
      () => {
        if (own.disposed || at !== dropCount) return;
        delete theme.dataset["drop"];
        dropSay("refused", "x", words.failed);
        feelDrop("puzzled");
      },
    );
  });
  // The screenshot just taken: a card under the bar, until one of its buttons is pressed.
  const capture = buildCapture({
    own,
    snapshot: () => host.snapshot(),
    ask: (request) => host.ask(request),
    words: shellWords(locale).capture,
    now,
    landed: () => {
      dropCount += 1;
      feelDrop("glad");
      const at = dropCount;
      own.timeout(() => {
        if (at === dropCount && dropMood?.mood === "glad") feelDrop(null);
      }, GLAD_MS + 200);
    },
    asked: () => {
      const held = snap().shelf.items.find((one) => one.heldFor === "next-words");
      rest.followUp(held === undefined ? words.rest.ask : fill(words.rest.askAbout, { name: held.name.text }));
    },
    changed: () => publish(),
    reduced: () => theme.dataset["motion"] === "reduced",
  });
  theme.append(capture.node);
  own.listen(dropPill, "animationend", (event) => {
    if (event.target === dropPill && (event as AnimationEvent).animationName === "pk-drop-out") dropEnd();
  });
  root.append(theme);
  own.add(() => theme.remove());

  // ---------------------------------------------------------------- state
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
  /** Home on its way out: the cards leave, and then it is taken down. */
  let leaving: { readonly view: { readonly node: HTMLElement; readonly dev: { frames(): number; pending(): boolean; cards(): number } }; readonly own: Disposer; readonly stop: () => void } | null = null;
  /** Where the open panel's item was last seen, so a panel stays put when its item goes (a paused track, an empty shelf). */
  let anchorSeen: PanelAnchor | null = null;
  let barTicks: (() => void)[] = [];

  // ----------------------------------------------------------- the moments
  /** True while Esc is being handled: no moment starts under it. */
  let closingNow = false;
  /** The jobs the user stopped from here: when one leaves it was stopped, it did not finish. */
  const stopped = new Set<string>();
  const connected = (list: readonly (HTMLElement | undefined)[]): HTMLElement[] => list.filter((node): node is HTMLElement => node !== undefined && theme.contains(node));
  const cellEls = (id: Cell["id"]): HTMLElement[] => connected(cells.filter((cell) => cell.id === id).map((cell) => cell.el));
  const momentNodes: MomentNodes = {
    dots: () => (size === "bar" ? [barDot] : [restDot]),
    glows: () => (size === "bar" ? [barLayers.glow] : [tabLayers.glow]),
    passes: (kind) => {
      if (kind === "home") return [];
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
  const setLabel = (button: HTMLButtonElement, label: string): void => {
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
        item = makeItem(into, "who", "who", null, [agentMark(rosetteFor(current.modelId ?? current.id)), labelNode(current.name, "pk-bar-ellipsis")], fill(words.who.label, { name: current.name.text }), "pk-bar-who");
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
    labelDot();
    setLabel(barDot, held ? words.dot.homeNeed : words.dot.home);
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
    rest.sizeChanged();
    played.stop();
    syncTicks();
    barDot.focus();
    place();
    played.play([{ kind: "open" }]);
  }

  /** Takes down a Home that was leaving, at once. */
  function finishLeaving(): void {
    if (!leaving) return;
    const done = leaving;
    leaving = null;
    done.stop();
    done.own.dispose();
    done.view.node.remove();
  }

  /** Opens Home under the resting bar, which stays on top as the ask line. Focus goes to the bar's field, or to Home's close button. */
  function openHome(focus: "field" | "dot"): void {
    if (size === "home") {
      if (!home && pages.active()) pages.toHome();
      if (focus === "field") rest.focusAsk();
      return;
    }
    finishLeaving();
    closePanel(false);
    leaveVoice(false);
    played.stop();
    size = "home";
    theme.dataset["size"] = "home";
    rest.sizeChanged();
    syncTicks();
    mountHome();
    cue("open");
    if (focus === "field") rest.focusAsk();
    else home?.close.focus();
    options.onHome?.();
  }

  /** Builds Home in the theme and surfaces its cards after `delay` ms (a page that was in its place is leaving). */
  function mountHome(delay = 0): void {
    finishLeaving();
    const child = own.child();
    homeOwn = child;
    home = buildHome({
      own: child,
      host,
      snapshot: snap,
      words,
      locale,
      rtl,
      memory,
      now,
      theme,
      orbs,
      retain: (update) => ticker.retain(update),
      onTalk: options.onTalk,
      onClose: () => closeHome(true),
      onChats: options.onChats,
      camera: options.camera,
      onSettings: (section) => pages.openSettings(section === undefined ? {} : { section }),
      openDetail: (id) => pages.openDetail(id),
      changed: () => publish(),
    });
    theme.insertBefore(home.node, restStage);
    publish();
    if (delay > 0) home.node.dataset["hand"] = "true";
    // The scrim comes at once; only the first card waits for the page that is leaving.
    home.open(delay);
  }

  /** Home leaves: the cards go in order, the bar stays, and the page is taken down when they are gone. */
  function closeHome(focus: boolean): void {
    if (pages.active()) {
      pages.toRest(focus);
      return;
    }
    if (!home || !homeOwn) return;
    played.stop();
    const view = home;
    const child = homeOwn;
    home = null;
    homeOwn = null;
    size = "rest";
    theme.dataset["size"] = "rest";
    const ms = view.leave();
    cue("close");
    leaving = { view, own: child, stop: own.timeout(() => finishLeaving(), ms + 40) };
    rest.sizeChanged();
    syncTicks();
    layout();
    if (focus) firstButton().focus();
    syncVoice();
  }

  // ------------------------------------------------------------- the voice
  /** A follow-up asked from Done: the field's placeholder once the box has gone. */
  let followAfter: string | null = null;
  // One ask in the Koro glass look: the bar's frame opens downwards and holds it (bar-voice.ts).
  const voice = createAsk({
    own,
    snapshot: snap,
    ask: (request) => host.ask(request),
    streams: host.streams,
    loudness: (level) => rest.dog.level(level),
    words,
    locale,
    now,
    ticker,
    theme,
    frame: tab,
    uid,
    onTalk: options.onTalk,
    holdEsc: options.holdEsc,
    away: () => away,
    openHome: () => openHome("dot"),
    // The field takes the follow-up once the box has folded and the bar is there again.
    followUp: (about) => {
      followAfter = fill(words.voice.followOn, { text: shortQuestion(about) });
    },
    changed: () => syncVoice(),
    dev: options.voice,
  });

  // ------------------------------------------------------ Needs you, the cards
  // Something waits: the frame holds it in place of the resting bar's words (bar-needs.ts). It answers nothing.
  const needs = buildNeeds({
    own,
    words,
    theme,
    snapshot: snap,
    onReview: options.onReview,
    atRest: () => size === "rest" && !voiceHere,
    changed: () => publish(),
    rtl,
  });
  tab.append(needs.node);
  theme.append(needs.stage);
  // The frame, the line under it and Quiet's dot have their place only when they have stopped moving: what can be pressed is told again then.
  own.listen(theme, "transitionend", (e) => {
    const el = e.target as HTMLElement;
    if (el === tab || el.classList.contains("pk-rest-chip") || el.classList.contains("pk-rest-quiet")) publish();
  });
  const quietNow = (): boolean => snap().quick.feed.state === "live" && snap().quick.quiet;
  const hiddenNow = (): boolean => snap().prefs.feed.state === "live" && (snap().prefs.hiddenUntil ?? 0) > now();
  const requestUp = (): boolean => needs.waiting() || (snap().requestRoom.feed.state === "live" && snap().requestRoom.count > 0);
  // Cards under the bar: never over a request, and in Quiet or hidden nothing drops in (notes.ts).
  const notes = createNotes({
    own,
    words,
    ask: (request) => host.ask(request),
    openHome: () => openHome("dot"),
    openDetail: (id) => pages.openDetail(id),
    now,
    theme,
    reduced: () => theme.dataset["motion"] === "reduced",
    mayShow: () => mayShow({ request: requestUp(), atRest: size === "rest" && !voiceHere, quiet: quietNow(), hidden: hiddenNow() }),
    changed: () => publish(),
  });
  theme.append(notes.node);

  /** Needs you shows at rest while a request waits; the cards step aside or come back. */
  function syncNeeds(): void {
    if (own.disposed) return;
    const up = size === "rest" && !voiceHere && needs.waiting();
    if (up !== needs.shown()) {
      const active = document.activeElement;
      if (up && active !== null && restStage.contains(active) && typeof (active as HTMLElement).blur === "function") (active as HTMLElement).blur();
      needs.show(up);
      needsHere = up;
      if (up) theme.dataset["needs"] = "on";
      else delete theme.dataset["needs"];
      rest.hold(holds());
    }
    notes.node.dataset["form"] = rest.form() === "small" ? "small" : "full";
    notes.sync();
  }

  /** The dog says what a click does. */
  function labelDot(): void {
    const s = snap();
    const held = s.requestRoom.feed.state === "live" && s.requestRoom.count > 0;
    setTip(rest.dog.node, (voiceHere ? voice.dogTip() : null) ?? (held ? words.dot.homeNeed : words.dot.home));
  }

  /** The box leaves; the resting bar is there again (with the caret in it for a follow-up). */
  function leaveVoice(focus: boolean): void {
    if (!voiceHere) return;
    voiceHere = false;
    delete theme.dataset["voice"];
    voice.stage.remove();
    rest.hold(holds());
    const follow = followAfter;
    followAfter = null;
    if (follow !== null && size === "rest") rest.followUp(follow);
    else if (focus && size === "rest") firstButton().focus();
  }

  /** The ask came, went or changed: the box takes the bar's place (closing Home or the bar), and gives it back. */
  function syncVoice(): void {
    if (own.disposed) return;
    const up = voice.up();
    if (up && !voiceHere) {
      // A box that is folding away is not brought back.
      if (voice.face() === "rest") return;
      if (size === "home") closeHome(false);
      const active = document.activeElement;
      const had = active !== null && (barStage.contains(active) || restStage.contains(active));
      closePanel(false);
      played.stop();
      size = "rest";
      theme.dataset["size"] = "rest";
      voiceHere = true;
      theme.dataset["voice"] = "on";
      tab.append(voice.stage);
      rest.hold("ask");
      syncTicks();
      if (had && typeof (active as HTMLElement).blur === "function") (active as HTMLElement).blur();
    } else if (!up && voiceHere) {
      const had = voice.hasFocus();
      leaveVoice(had);
    }
    place();
  }

  function closeBar(focus: boolean): void {
    played.stop();
    closePanel(false);
    size = "rest";
    theme.dataset["size"] = "rest";
    rest.sizeChanged();
    syncTicks();
    if (focus) firstButton().focus();
    place();
  }

  /** Puts the open panel under its item, clear of Koro's request window. */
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
  /** Tells Koro the geometry, only what changed. */
  function publish(): void {
    syncNeeds();
    labelDot();
    orbs.refresh();
    rest.syncDog();
    const origin = theme.getBoundingClientRect();
    const room = snap().requestRoom;
    const areas =
      size === "home" && (home || pages.active())
        ? pressAreas([{ x: 0, y: 0, width: origin.width, height: origin.height }], room, origin.width)
        : pressAreas(
            voiceHere
              ? [...rest.dog.areas(), voice.stage].map((el) => areaOf(el, origin))
              : size === "rest"
                ? [...(needs.shown() ? [...rest.dog.areas(), ...needs.areas()] : rest.areas()), ...notes.areas(), ...(capture.shown() ? [capture.node] : [])]
                    .map((el) => areaOf(el, origin))
                    .filter((r) => r.width > 0 && r.height > 0)
                : [areaOf(bar, origin), ...(panelRect ? [panelRect] : []), ...(capture.shown() ? [areaOf(capture.node, origin)] : [])],
            room,
            origin.width,
          );
    if (!sameAreas(sent[size] ?? [{ x: -1, y: -1, width: -1, height: -1 }], areas)) {
      sent[size] = areas;
      tellHost({ type: "set-press-areas", size, areas });
    }
    // Home keeps the resting bar, so its dot is the bar's.
    const restPlace = centre(areaOf(voiceHere ? rest.dog.node : firstButton(), origin));
    const places = dotPlaces(restPlace, centre(areaOf(barDot, origin)), restPlace);
    if (!sameDots(sent.dots, places)) {
      sent.dots = places;
      tellHost({ type: "set-dot-places", places });
    }
  }

  /** After a change of size, panel, screen or text: position and geometry. */
  function place(): void {
    positionPanel();
    publish();
  }

  function layout(): void {
    if (size === "home") {
      home?.layout();
      pages.layout();
      publish();
      return;
    }
    buildBar(true);
    place();
    orbs.refresh();
  }

  // ------------------------------------------------------------- events
  own.listen(barDot, "click", () => openHome("dot"));
  for (const one of [restDot, rest.dog.node]) own.listen(one, "focus", () => setTab("dot"));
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
    // Needs you: Enter opens the request window (never answers it), the arrows go round the queue.
    if (needs.key(e)) {
      e.preventDefault();
      return;
    }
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
        rest.focusAsk();
        return;
      }
      // The voice is in the bar's place: the field that is there is Home's.
      if (voiceHere) {
        openHome("field");
        return;
      }
      // At rest: the caret in the bar you type in (bar-rest.ts). With the bar open: its ask panel.
      if (size === "rest") {
        rest.focusAsk();
        return;
      }
      if (open?.part === "ask") frame?.view.focus?.();
      else openPanel("ask", "ask", null);
      return;
    }
    // Enter in the pause after speech sends what was heard; V tries again when nothing was heard, or talks.
    if (voiceHere && e.key === "Enter" && !e.isComposing && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (voice.enter()) e.preventDefault();
      return;
    }
    if ((e.key === "v" || e.key === "V") && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing && !typing(target)) {
      if (voiceHere ? voice.talk() : size === "rest" && options.onTalk !== undefined) {
        if (!voiceHere) options.onTalk?.();
        e.preventDefault();
      }
      return;
    }
    if (e.key !== "Escape" || e.isComposing) return;
    // The capture card goes first: Esc throws the screenshot away.
    if (!voiceHere && capture.close()) {
      e.preventDefault();
      return;
    }
    const step = escStep({ voice: voice.escStops(), form: size === "home" ? false : (frame?.view.formOpen() ?? false), panel: frame !== null, bar: size === "bar", home: size === "home" });
    if (step === "none") return;
    e.preventDefault();
    // A moment that is running stops, and none starts while the step closes something.
    played.stop();
    closingNow = true;
    if (step === "voice") voice.esc();
    else if (step === "form") frame?.view.closeForm();
    else if (step === "home") {
      // An open card goes back first; the next Esc closes Home.
      if (pages.active()) pages.esc();
      else if (!home?.back()) closeHome(true);
    } else if (step === "panel") closePanel(true);
    else closeBar(true);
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
      const shown = pages.active() ? pages.content() : (home?.content() ?? null);
      if (shown && awayFromHome(point, shown, rest.areas().map((el) => areaOf(el, origin)))) closeHome(false);
      return;
    }
    const rects = [areaOf(bar, origin), ...(panelRect ? [panelRect] : [])];
    if (!isElsewhere(point, rects)) return;
    const step = escStep({ form: false, panel: frame !== null, bar: true });
    if (step === "panel") closePanel(false);
    else closeBar(false);
  });

  const motion = watchMotion(own, [theme], snap, () => {
    voice.motionChanged();
    orbs.motionChanged();
    rest.motionChanged();
  });
  const redraw = (): void => {
    motion();
    orbs.set(orbStateOf(snap()));
    rest.refresh();
    capture.refresh();
    voice.refresh();
    needs.refresh();
    syncNeeds();
    if (size === "home") {
      home?.refresh();
      pages.refresh();
      publish();
      return;
    }
    const rebuilt = buildBar(false);
    if (frame) {
      frame.view.refresh();
      if (frame.hadData && !frame.view.hasData()) closePanel(true);
      else frame.hadData = frame.hadData || frame.view.hasData();
    }
    if (rebuilt || frame) place();
    else publish();
  };
  own.add(
    host.subscribe(() => {
      redraw();
      notes.update(snap());
      notice();
    }),
  );

  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(() => layout());
    observer.observe(theme);
    observer.observe(probe);
    own.add(() => observer.disconnect());
  }
  orbs.set(orbStateOf(snap()));
  layout();
  capture.refresh();
  rest.refresh();
  voice.refresh();
  needs.refresh();
  syncNeeds();
  notes.update(snap());
  notice();
  return {
    dispose: () => own.dispose(),
    voiceSlot: () => null,
    openChats: (opts) => pages.openChats(opts),
    setAway(on) {
      if (on === away) return;
      away = on;
      if (on) home?.pause();
      orbs.refresh();
      voice.awayChanged();
    },
    closeAnswer: () => voice.closeAnswer(),
    openBar,
    openHome: () => openHome("dot"),
    at: () => (size === "home" ? (pages.kind() ?? "home") : size),
    draft: pages.draft,
    openDetail: (id) => pages.openDetail(id),
    rest: { form: () => rest.form(), ...rest.dev },
    voice: { face: () => voice.face(), foot: () => voice.foot(), ...voice.dev },
    home: {
      frames: () => ((home ?? leaving?.view)?.dev.frames() ?? 0) + pages.dev.frames(),
      pending: () => ((home ?? leaving?.view)?.dev.pending() ?? false) || pages.dev.pending(),
      cards: () => ((home ?? leaving?.view)?.dev.cards() ?? 0) + pages.dev.cards(),
    },
    settings: {
      open: (section) => pages.openSettings(section === undefined ? {} : { section }),
      section: () => pages.settings()?.section() ?? null,
      shown: () => pages.settings()?.shown === true,
      recording: () => pages.settings()?.dev.recording() === true,
      query: () => pages.settings()?.dev.query() ?? "",
    },
    needs: { shown: () => needs.shown(), current: () => needs.current()?.id ?? null, step: (by) => needs.step(by) },
    notes: { shown: () => notes.dev.shown(), more: () => notes.dev.more(), held: () => notes.dev.held(), push: (note) => notes.push(note), clear: () => notes.dev.clear() },
  };
}
