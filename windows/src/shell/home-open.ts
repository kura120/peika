// Home's cards open. The card the pointer is on is selected (its rim shines
// white, rim.css); the wheel brings it out of its place and puts it back, as
// far as you turn, and it settles open or shut. A hand does the same through
// `show` (home-hand.ts). Out of its place the card holds one large thing to see
// first and the rest under it (home-open-views.ts); its place stays marked, and
// the other cards fall back.
//
// `level` runs from 1 (in its place) to 2 (open). The only frames are Home's
// loop, while a card moves; the only clock is the bar's ticker, held while a
// card is open.

import { glassCard } from "./card";
import type { Disposer } from "./dispose";
import { h } from "./dom";
import type { CardDeps } from "./home-cards";
import { VIEWS, buildView, type CardKind, type View } from "./home-open-views";
import type { Loop } from "./loop";

const BIG_W = 680;
const TOP = 48;
const SETTLE_MS = 220;
/** The wheel at rest this long: the card settles. */
const IDLE_MS = 220;
/** This many wheel px bring a card from shut to open. */
const WHEEL_PX = 400;

export interface OpenDeps {
  readonly own: Disposer;
  readonly stage: HTMLElement;
  readonly body: HTMLElement;
  readonly loop: Loop;
  readonly cards: ReadonlyMap<HTMLElement, CardKind>;
  readonly card: CardDeps;
}

export interface OpenCards {
  /** The cards that show now. */
  shown(): HTMLElement[];
  readonly selected: HTMLElement | null;
  /** The card that is out of its place, as it is drawn there. */
  readonly lifted: HTMLElement | null;
  readonly level: number;
  /** What the selected card is called. */
  name(): string;
  canOpen(card: HTMLElement | null): boolean;
  select(card: HTMLElement | null): void;
  /** Draws the selected card at a level. */
  show(level: number): void;
  /** Moves smoothly to a level: 1 puts the card back, 2 opens it. */
  settle(to: number): void;
  /** Stops a settle where it is. */
  hold(): void;
  /** The light of the selected card's rim comes from here (page px). */
  shine(x: number, y: number): void;
  /** Puts an open card back; false when none is. */
  back(): boolean;
  refresh(): void;
  /** Home leaves: everything back at once. */
  reset(): void;
}

interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Lift {
  readonly card: HTMLElement;
  readonly el: HTMLElement;
  readonly slot: HTMLElement;
  readonly view: View;
  readonly own: Disposer;
  from: Place;
  /** How tall it is when it is open. */
  big: number;
}

export function createOpenCards(deps: OpenDeps): OpenCards {
  const { own, stage, body, loop, cards } = deps;
  let selected: HTMLElement | null = null;
  let lift: Lift | null = null;
  let level = 1;
  let light = { x: 0, y: 0 };
  let stopMove: (() => void) | null = null;
  let stopGrow: (() => void) | null = null;
  let stopIdle: (() => void) | null = null;

  const kindOf = (card: HTMLElement | null): CardKind | undefined => (card ? cards.get(card) : undefined);
  const canOpen = (card: HTMLElement | null): boolean => {
    const kind = kindOf(card);
    return kind !== undefined && VIEWS[kind].has(deps.card.snapshot());
  };
  const cardAt = (target: EventTarget | null): HTMLElement | null => {
    const node = target as HTMLElement | null;
    if (lift && node && lift.el.contains(node)) return lift.card;
    const card = node?.closest?.<HTMLElement>(".pk-hc") ?? null;
    return card && cards.has(card) ? card : null;
  };

  const shine = (x: number, y: number): void => {
    light = { x, y };
    const el = lift?.el ?? selected;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const k = r.width / el.offsetWidth || 1;
    el.style.setProperty("--sx", `${((x - r.left) / k).toFixed(1)}px`);
    el.style.setProperty("--sy", `${((y - r.top) / k).toFixed(1)}px`);
  };

  const select = (card: HTMLElement | null): void => {
    if (lift || card === selected) return;
    selected?.classList.remove("pk-ho-on");
    selected = card;
    card?.classList.add("pk-ho-on");
  };

  /** Where a card stands in Home, in Home's own px. */
  const placeOf = (card: HTMLElement): Place => {
    const base = body.getBoundingClientRect();
    const k = base.width / body.offsetWidth || 1;
    const r = card.getBoundingClientRect();
    return { x: (r.left - base.left) / k, y: (r.top - base.top) / k + body.scrollTop, w: r.width / k, h: r.height / k };
  };
  const put = (el: HTMLElement, at: Place): void => {
    el.style.left = `${at.x}px`;
    el.style.top = `${at.y}px`;
    el.style.width = `${at.w}px`;
    el.style.height = `${at.h}px`;
  };
  const fullWidth = (from: Place): number => Math.max(Math.min(BIG_W, body.clientWidth), from.w);

  /** The card at the level it is at. */
  const draw = (one: Lift): void => {
    const p = level - 1;
    const { from } = one;
    const full = fullWidth(from);
    const w = from.w + (full - from.w) * p;
    const height = from.h + (one.big - from.h) * p;
    const top = body.scrollTop + Math.min(TOP, from.y - body.scrollTop);
    put(one.el, {
      x: Math.max(0, Math.min(body.clientWidth - w, from.x + from.w / 2 - w / 2)),
      y: Math.max(top, Math.min(body.scrollTop + body.clientHeight - height, from.y + from.h / 2 - height / 2)),
      w,
      h: height,
    });
    one.el.style.setProperty("--p", p.toFixed(4));
    one.el.style.setProperty("--k", (w / full).toFixed(4));
    shine(light.x, light.y);
  };

  const take = (card: HTMLElement, kind: CardKind): Lift => {
    const child = own.child();
    const from = placeOf(card);
    const view = buildView(kind, { ...deps.card, own: child }, () => settle(1));
    // A picture of the card as it was: it fades out under the view, and takes no press.
    const was = h("div");
    was.className = `pk-ho-was ${card.className.replace(/\bpk-(?:card|rim|hc-reveal|ho-on)\b/g, "")}`;
    for (const [key, value] of Object.entries(card.dataset)) if (key === "state") was.dataset[key] = value;
    was.append(...[...card.children].filter((one) => !one.matches(".pk-card-sh, .pk-card-fill")).map((one) => one.cloneNode(true)));
    was.setAttribute("inert", "");
    was.setAttribute("aria-hidden", "true");
    const el = glassCard("div", "pk-hc pk-ho-lift", was, view.node);
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", VIEWS[kind].title(deps.card.words));
    const slot = h("div", "pk-ho-slot");
    slot.setAttribute("aria-hidden", "true");
    put(slot, from);
    card.classList.remove("pk-ho-on");
    card.style.visibility = "hidden";
    el.style.setProperty("--w", `${fullWidth(from)}px`);
    el.style.setProperty("--p", "0");
    body.append(slot, el);
    stage.dataset["open"] = "true";
    child.add(deps.card.retain(() => update()));
    return { card, el, slot, view, own: child, from, big: Math.max(from.h, view.node.offsetHeight) };
  };

  const drop = (): void => {
    if (!lift) return;
    const { card, el, slot, own: child } = lift;
    lift = null;
    stopGrow?.();
    stopGrow = null;
    child.dispose();
    el.remove();
    slot.remove();
    card.style.visibility = "";
    delete stage.dataset["open"];
    if (selected) {
      card.classList.add("pk-ho-on");
      shine(light.x, light.y);
    }
  };

  /** Brings the open card up to date, and makes room when it has more or less to show. */
  const update = (): void => {
    const one = lift;
    if (!one) return;
    if (!canOpen(one.card)) {
      hold();
      level = 1;
      drop();
      return;
    }
    one.view.sync();
    const from = placeOf(one.card);
    const big = Math.max(from.h, one.view.node.offsetHeight);
    const moved = Math.abs(from.h - one.from.h) + Math.abs(from.y - one.from.y) + Math.abs(from.w - one.from.w) + Math.abs(from.x - one.from.x);
    if (Math.abs(big - one.big) < 1 && moved < 1) return;
    one.from = from;
    one.el.style.setProperty("--w", `${fullWidth(from)}px`);
    put(one.slot, from);
    const was = one.big;
    stopGrow?.();
    stopGrow = loop.tween(SETTLE_MS, (t) => {
      one.big = was + (big - was) * t;
      if (lift === one) draw(one);
    });
  };

  const show = (to: number): void => {
    if (!selected) return;
    level = Math.min(2, Math.max(1, to));
    if (level <= 1.001) return drop();
    const kind = kindOf(selected);
    if (!lift && (kind === undefined || !canOpen(selected))) {
      level = 1;
      return;
    }
    lift ??= take(selected, kind as CardKind);
    draw(lift);
  };
  function hold(): void {
    stopMove?.();
    stopMove = null;
    stopIdle?.();
    stopIdle = null;
  }
  function settle(to: number): void {
    hold();
    const from = level;
    stopMove = loop.tween(SETTLE_MS, (t) => show(from + (to - from) * t));
  }

  // ------------------------------------------------------------ the mouse
  let swallow = false;
  own.listen(stage, "pointermove", (event) => {
    const e = event as PointerEvent;
    if (e.pointerType !== "mouse") return;
    const card = cardAt(e.target);
    if (card) select(card);
    shine(e.clientX, e.clientY);
  });
  own.listen(
    stage,
    "wheel",
    (event) => {
      const e = event as WheelEvent;
      const card = cardAt(e.target);
      if (card === null || e.ctrlKey || !canOpen(card)) return;
      // Where Home is taller than the window the wheel still scrolls it; a double click opens the card.
      const room = body.scrollHeight - body.clientHeight;
      if (room > 1 && (!lift || (e.deltaY > 0 ? body.scrollTop < room - 1 : body.scrollTop > 1))) return;
      select(card);
      e.preventDefault();
      hold();
      show(level - e.deltaY / WHEEL_PX);
      stopIdle = own.timeout(() => settle(Math.round(level)), IDLE_MS);
    },
    { passive: false },
  );
  own.listen(stage, "dblclick", (event) => {
    const target = event.target as HTMLElement;
    const card = cardAt(target);
    if (lift || !canOpen(card) || target.closest?.("button, input, [role=button], [role=switch]")) return;
    select(card);
    settle(2);
  });
  // A press beside an open card puts it back, and does nothing else.
  own.listen(
    stage,
    "pointerdown",
    (event) => {
      swallow = false;
      const target = event.target as HTMLElement;
      if (!lift || lift.el.contains(target) || target.closest?.("[data-hand-part]")) return;
      event.preventDefault();
      event.stopPropagation();
      swallow = true;
      settle(1);
    },
    true,
  );
  own.listen(
    stage,
    "click",
    (event) => {
      if (!swallow) return;
      swallow = false;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );

  return {
    // The Questions card folds away with its slot when nobody asks.
    shown: () => [...cards.keys()].filter((card) => card.closest('[data-shut="true"]') === null),
    get selected() {
      return selected;
    },
    get lifted() {
      return lift?.el ?? null;
    },
    get level() {
      return level;
    },
    name() {
      const kind = kindOf(selected);
      return kind === undefined ? "" : VIEWS[kind].title(deps.card.words);
    },
    canOpen,
    select,
    show,
    settle,
    hold,
    shine,
    back() {
      if (!lift) return false;
      settle(1);
      return true;
    },
    refresh: update,
    reset() {
      hold();
      level = 1;
      drop();
      select(null);
    },
  };
}
