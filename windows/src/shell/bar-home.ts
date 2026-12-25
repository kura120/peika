// Home, in the Koro glass look: the greeting, three icon buttons at its end
// (Quiet, Chats, Settings) and three columns of glass cards under the resting
// bar, which stays on top as the ask line. The cards surface one after the
// other from the top left and leave in the same order backwards; the screen
// dims under them. Every card is built from the snapshot (home-cards.ts and
// home-cards-day.ts), a press is one ask, and nothing here answers a request
// or a question: those open Koro's own window.
//
// Motion is CSS (bar-home.css) with delays set here as custom properties; the
// only frames are the cards' rim light, which draws while a light moves; the
// only clock is the bar's one ticker, held by a card that shows a countdown or
// a playing position.

import type { Rect, Snapshot, ThemeHost } from "../contract/index";
import { fillNodes, h, send, type BarWords, type Memory } from "./bar-dom";
import { greetingOf, greetingParts, homeLayout, homeTiming, homeTop, hourOf, surfaceOrder, type HomeLayout } from "./bar-home-model";
import type { Disposer } from "./dispose";
import { buildCapabilities, buildQuestions, buildRunning, buildTalk, iconButton, type Card, type CardDeps } from "./home-cards";
import { buildConversations } from "./home-card-conversations";
import { buildLinks, buildMusic, buildPlan, buildTimers, buildToday } from "./home-cards-day";
import { fill, type Locale } from "./locale";
import { createHomeHand, type OpenCamera } from "./home-hand";
import { createOpenCards } from "./home-open";
import type { CardKind } from "./home-open-views";
import { createLoop, type Loop } from "./loop";
import type { OrbSet } from "./orb";
import { createLights, shownCards } from "./card";
import { setTip } from "./tip";

export interface HomeDeps {
  /** Home's disposer, a child of the bar's: everything Home starts is released with it. */
  readonly own: Disposer;
  readonly host: ThemeHost;
  readonly snapshot: () => Snapshot;
  readonly words: BarWords;
  readonly locale: Locale;
  readonly rtl: boolean;
  readonly memory: Memory;
  readonly now: () => number;
  /** The theme's root: `data-motion` is on it, and the window's size is its own. */
  readonly theme: HTMLElement;
  readonly orbs: OrbSet;
  /** The bar's one ticker. */
  readonly retain: (update: (now: number) => void) => () => void;
  /** A card's "+" and the Talk card listen. Without it they are not there. */
  readonly onTalk?: (() => void) | undefined;
  /** The gear: Settings opens in the theme. Without it the gear asks Koro to open its own window. */
  readonly onSettings?: ((section?: "permissions") => void) | undefined;
  /** A Running row opens its session's detail. Without it the row opens the session where it runs. */
  readonly openDetail?: ((id: string) => void) | undefined;
  /** Home closes. */
  readonly onClose: () => void;
  /** The Chats button. Without it there is no button. */
  readonly onChats?: (() => void) | undefined;
  /** The camera, for Home by hand. Without it there is no hand button. */
  readonly camera?: OpenCamera | undefined;
  /** Something that changes the geometry happened (a list opened). */
  readonly changed: () => void;
  /** Tests: a clock for the rim light's loop. */
  readonly clock?: () => number;
}

export interface HomeView {
  readonly node: HTMLElement;
  /** Its close button: where the focus goes when a press opened Home. */
  readonly close: HTMLButtonElement;
  /** The cards surface, `delay` ms from now (another window's cards are leaving). */
  open(delay?: number): void;
  /** The cards leave in the same order backwards; the milliseconds it takes. */
  leave(): number;
  /** The snapshot changed. */
  refresh(): void;
  /** The window's size changed. */
  layout(): void;
  /** The greeting's line and the columns, in the theme's coordinates: what the user can press, and what a slip is measured from. */
  content(): Rect[];
  /** Puts an open card back; false when none is open. */
  back(): boolean;
  /** The window is put away: the camera goes off. */
  pause(): void;
  /** Whether it is on show (not leaving). */
  readonly shown: boolean;
  readonly layoutNow: () => HomeLayout;
  readonly dev: { frames(): number; pending(): boolean; cards(): number; timing(): { enter: readonly number[]; leave: readonly number[]; openMs: number; closeMs: number } };
}

export function buildHome(deps: HomeDeps): HomeView {
  const { own, words } = deps;
  const snap = (): Snapshot => deps.snapshot();
  const reduced = (): boolean => deps.theme.dataset["motion"] === "reduced";

  const stage = h("div", "pk-home-stage");
  const dim = h("div", "pk-home-dim");
  dim.setAttribute("aria-hidden", "true");
  const body = h("div", "pk-home-body");
  body.setAttribute("role", "region");
  body.setAttribute("aria-label", words.home.home);
  stage.append(dim, body);
  let on = false;

  // --------------------------------------------------------- the header
  const greet = h("div", "pk-home-greet");
  const quiet = h("button", "pk-home-quiet pk-hc-reveal", h("i", "pk-switch", h("i")), h("span", "pk-home-quiet-name", words.quick.quiet));
  quiet.type = "button";
  own.listen(quiet, "click", () => {
    const q = snap().quick;
    if (q.feed.state === "unavailable" || deps.memory.pending.has("home:quiet")) return;
    send({ memory: deps.memory, ask: (r) => deps.host.ask(r), own }, "home:quiet", { type: "set-quiet", on: !q.quiet }, refresh);
  });
  const acts = h("div", "pk-home-acts", quiet);
  const cardDeps: CardDeps = {
    own,
    snapshot: snap,
    words,
    locale: deps.locale,
    memory: deps.memory,
    now: deps.now,
    ask: (request) => deps.host.ask(request),
    retain: deps.retain,
    orbs: deps.orbs,
    onTalk: deps.onTalk,
    onSettings: deps.onSettings,
    openDetail: deps.openDetail,
    shown: () => on,
    changed: deps.changed,
  };
  if (deps.onChats) {
    const chats = deps.onChats;
    const button = iconButton({ own }, "chat", words.home.chats, "pk-home-ib pk-hc-reveal", () => chats());
    acts.append(button);
  }
  const settings = iconButton({ own }, "settings", words.settings, "pk-home-ib pk-hc-reveal", () => (deps.onSettings ? deps.onSettings() : send({ memory: deps.memory, ask: (r) => deps.host.ask(r), own }, "home:settings", { type: "open-settings" }, () => undefined)));
  acts.append(settings);
  // The dog that opened Home is behind the bar now: this closes it, as Esc does.
  const close = iconButton({ own }, "x", words.dot.homeClose, "pk-home-ib pk-home-x pk-hc-reveal", () => deps.onClose());
  acts.append(close);
  const header = h("div", "pk-home-hd", greet, acts);

  // --------------------------------------------------------- the columns
  const running = buildRunning(cardDeps);
  const questions = buildQuestions(cardDeps);
  const caps = buildCapabilities(cardDeps);
  const talk = buildTalk(cardDeps);
  const today = buildToday(cardDeps);
  const plan = buildPlan(cardDeps);
  const timers = buildTimers(cardDeps);
  const music = buildMusic(cardDeps);
  const conversations = buildConversations(cardDeps);
  const happened = buildLinks(cardDeps, ["happened"]);
  const shelf = buildLinks(cardDeps, ["shelf"]);
  const cards: Card[] = [running, questions, plan, shelf, talk, caps, conversations, happened, today, timers, music];
  // One section a column: your work (agents, their questions, the plan, the files you put aside),
  // Koro itself (talking to it, what it may do, what it did), and your own day.
  const colL = h("div", "pk-home-col pk-home-col-l", running.el, questions.el, plan.el, shelf.el);
  const colC = h("div", "pk-home-col pk-home-col-c", talk.el, caps.el, conversations.el, happened.el);
  const colR = h("div", "pk-home-col pk-home-col-r", today.el, timers.el, music.el);
  const grid = h("div", "pk-home-grid", colL, colC, colR);
  body.append(header, grid);
  // The Questions card is inside the slot that folds it.
  const kinds: readonly (readonly [Card, CardKind])[] = [[running, "running"], [questions, "questions"], [plan, "plan"], [shelf, "shelf"], [talk, "talk"], [caps, "caps"], [conversations, "conversations"], [happened, "happened"], [today, "today"], [timers, "timers"], [music, "music"]];
  const openable = new Map(kinds.map(([card, kind]) => [card === questions ? (card.el.children[0] as HTMLElement) : card.el, kind]));

  // ------------------------------------------------------ the rim light
  const loop: Loop = createLoop({ own, reduced, ...(deps.clock ? { clock: deps.clock } : {}) });
  const lights = createLights(loop, () => shownCards(stage));
  const aim = (x: number, y: number): void => {
    if (on) lights.aim(x, y);
  };
  const release = (): void => lights.release();
  own.listen(stage, "pointermove", (event) => {
    const e = event as PointerEvent;
    if (e.pointerType === "mouse") aim(e.clientX, e.clientY);
  });
  own.listen(stage, "pointerleave", release);

  // ------------------------------------------- cards that open, and a hand
  const opened = createOpenCards({ own, stage, body, loop, cards: openable, card: cardDeps });
  const hand = deps.camera ? createHomeHand({ own, stage, grid, acts, loop, cards: opened, lights, words: words.home.hand, camera: deps.camera }) : null;
  if (hand) acts.insertBefore(hand.button, settings);
  // Away from the cards the window lets clicks through, so the page sees no pointer: Koro sends it.
  if (typeof deps.host.streams.cursor === "function") {
    own.add(
      deps.host.streams.cursor((p) => {
        if (p === null) return release();
        const r = deps.theme.getBoundingClientRect();
        aim(r.left + p.x, r.top + p.y);
      }),
    );
  }

  // -------------------------------------------------------- the greeting
  let greetKey = "";
  const drawGreeting = (): void => {
    const s = snap();
    const parts = greetingParts(greetingOf(s, hourOf(deps.now())));
    // The words are drawn again only when they change, so what reads them aloud is not told twice.
    const key = JSON.stringify(parts);
    if (key === greetKey) return;
    greetKey = key;
    const out: (Node | string)[] = [];
    for (const part of parts) {
      // The salutation is in the ink; what is true today follows in the muted one.
      const mark = (nodes: (Node | string)[]): void => {
        out.push(" ", h("span", "pk-home-sub", ...nodes));
      };
      const name = (text: string): HTMLElement => {
        const node = h("bdi");
        node.textContent = text;
        return node;
      };
      if (part.kind === "part") out.push(words.home[part.part]);
      else if (part.kind === "running") mark([fill(words.home.running, { count: part.count })]);
      else if (part.kind === "quiet") mark([words.home.quiet]);
      else if (part.kind === "needs") mark(fillNodes(words.home.needs, { name: name(part.name) }));
      else {
        const list = h("span");
        part.names.forEach((one, i) => list.append(...(i === 0 ? [name(one)] : [", ", name(one)])));
        mark(fillNodes(words.home.waiting, { names: list }));
      }
    }
    greet.replaceChildren(...out);
  };

  const drawQuiet = (): void => {
    const q = snap().quick;
    const away = q.feed.state === "unavailable";
    quiet.dataset["on"] = String(!away && q.quiet);
    quiet.setAttribute("aria-pressed", String(!away && q.quiet));
    quiet.setAttribute("aria-disabled", String(away || deps.memory.pending.has("home:quiet")));
    setTip(quiet, away ? q.feed.words.text : q.quiet ? words.home.quietOn : words.home.quietOff, false);
    quiet.setAttribute("aria-label", words.quick.quiet);
  };

  // ------------------------------------------------------------- layout
  let current: HomeLayout = homeLayout(1366);
  const layout = (): void => {
    const box = deps.theme.getBoundingClientRect();
    current = homeLayout(box.width);
    stage.dataset["mode"] = current.mode;
    stage.style.setProperty("--pk-home-w", `${current.width}px`);
    stage.style.setProperty("--pk-side", `${current.side}px`);
    stage.style.setProperty("--pk-centre", `${current.centre}px`);
    stage.style.setProperty("--pk-home-top", `${homeTop(snap().requestRoom, box.width)}px`);
  };

  const refresh = (): void => {
    drawGreeting();
    drawQuiet();
    for (const one of cards) one.refresh();
    opened.refresh();
  };

  // --------------------------------------------- surfacing and leaving
  /** What surfaces: the three buttons of the greeting's line and every card that is not folded away. */
  const revealed = (): HTMLElement[] => ([...stage.querySelectorAll(".pk-hc-reveal")] as HTMLElement[]).filter((el) => el.closest?.('[data-shut="true"]') == null);
  const timeFor = (): ReturnType<typeof homeTiming> & { items: HTMLElement[] } => {
    const items = revealed();
    const boxes = items.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top };
    });
    return { ...homeTiming(surfaceOrder(boxes), reduced()), items };
  };
  let timing = timeFor();
  const setDelays = (t: ReturnType<typeof timeFor>): void => {
    t.items.forEach((el, i) => {
      el.style.setProperty("--d", `${t.enter[i] ?? 0}ms`);
      el.style.setProperty("--dc", `${t.leave[i] ?? 0}ms`);
    });
    stage.style.setProperty("--greet-out", `${t.greetOut}ms`);
  };

  layout();
  refresh();

  return {
    node: stage,
    close,
    open(delay = 0) {
      layout();
      refresh();
      timing = timeFor();
      setDelays(timing);
      if (delay > 0 && !reduced()) timing.items.forEach((el, i) => el.style.setProperty("--d", `${(timing.enter[i] ?? 0) + delay}ms`));
      // The cards are in the page, unseen, before they surface: one read flushes that picture.
      void stage.getBoundingClientRect();
      on = true;
      stage.dataset["on"] = "true";
      delete stage.dataset["leaving"];
    },
    leave() {
      timing = timeFor();
      setDelays(timing);
      on = false;
      hand?.stop();
      opened.reset();
      release();
      lights.reset();
      stage.dataset["on"] = "false";
      stage.dataset["leaving"] = "true";
      return timing.closeMs;
    },
    refresh() {
      refresh();
      layout();
    },
    layout() {
      layout();
      opened.refresh();
    },
    back: () => opened.back(),
    pause: () => hand?.stop(),
    content() {
      const origin = deps.theme.getBoundingClientRect();
      return [header, grid].map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height };
      });
    },
    get shown() {
      return on;
    },
    layoutNow: () => current,
    dev: {
      frames: () => loop.frames(),
      pending: () => loop.running(),
      cards: () => stage.querySelectorAll(".pk-hc").length,
      timing: () => ({ enter: timing.enter, leave: timing.leave, openMs: timing.openMs, closeMs: timing.closeMs }),
    },
  };
}
