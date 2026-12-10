// The two wings of Home: a column of sections each, one open at a time. A
// section is the bar's own panel drawn inside Home (built with the panel's
// `PanelDef.build` and a context made by the same factory as the bar's), except
// Today, which combines the cards, the timers and the track with the rows the
// panels export, and Conversations, which only Home has. A section that is
// folded builds nothing but its one line; a section that is not shown is
// removed, not hidden; whatever a view starts is released with it.

import type { LightId, Snapshot } from "../contract/index";
import { h, keyedRender, labelNode, type BarWords, type PanelContext, type PanelView } from "./bar-dom";
import { formatLeft, rosetteFor } from "./bar-model";
import { agentMark } from "./glass-parts";
import { defaultFolds, homeWings, keepFolds, openFold, todayRows, todayTicks, type FoldState, type Section, type SectionId, type Summary, type Wing } from "./bar-home-model";
import { CONVERSATIONS } from "./bar-panel-conversations";
import { musicRow } from "./bar-panel-music";
import { REGISTRY } from "./bar-panels";
import { cardRow } from "./bar-panel-today";
import { timerRow } from "./bar-panel-timers";
import { addLayers, type Pass } from "./bar-moments-play";
import type { Disposer } from "./dispose";
import { fill } from "./locale";

export interface WingDeps {
  /** Home's disposer: every section view is a child of it. */
  readonly own: Disposer;
  readonly snapshot: () => Snapshot;
  readonly words: BarWords;
  readonly uid: number;
  readonly makeCtx: (own: Disposer, arg: LightId | null) => PanelContext;
  /** A section opened or closed: the geometry may have changed. */
  readonly changed: () => void;
}

export interface Wings {
  /** The plate of each wing, or null when the wing has no section. */
  readonly nodes: Readonly<Record<Wing, HTMLElement | null>>;
  refresh(): void;
  folds(): FoldState;
  formOpen(): boolean;
  closeForm(): void;
  /** The views built now, by section: a folded section is not here. */
  open(): readonly SectionId[];
  /** The light that passes over each wing that is there, the first and then the second a little after it. */
  passes(): Pass[];
}

const TITLES = (words: BarWords): Readonly<Record<SectionId, string>> => ({
  running: words.running.item,
  who: words.who.title,
  usage: words.yours.parts.usage,
  today: words.yours.parts.today,
  happened: words.yours.parts.happened,
  shelf: words.yours.parts.shelf,
  conversations: words.home.conversations,
});

/** Today in Home: cards that need you, timers, the track, the other cards; four at most and a line for the rest. */
export function buildHomeToday(ctx: PanelContext): PanelView {
  const body = h("div", "pk-bar-today pk-home-today");
  body.setAttribute("tabindex", "-1");
  let counters: { readonly node: Text; readonly endsAt: number }[] = [];
  let release: (() => void) | null = null;
  const update = (now: number): void => {
    for (const one of counters) one.node.data = formatLeft(one.endsAt, now);
  };
  ctx.own.add(() => {
    release?.();
    release = null;
  });
  const render = keyedRender(
    body,
    (reg) => {
      counters = [];
      const { rows, more } = todayRows(ctx.snapshot());
      const out: (Node | string)[] = [];
      for (const row of rows) {
        if (row.kind === "card") out.push(cardRow(ctx, row.card, reg, draw));
        else if (row.kind === "timer") out.push(timerRow(ctx, row.item, reg, draw, counters));
        else {
          const music = musicRow(ctx, reg, draw);
          if (music) out.push(music);
        }
      }
      if (more > 0) out.push(h("p", "pk-bar-muted pk-home-more", fill(ctx.words.home.more, { count: more })));
      const want = todayTicks(rows);
      if (want && release === null) release = ctx.retain(update);
      else if (!want && release !== null) {
        release();
        release = null;
      }
      return out;
    },
    () => body.focus(),
  );
  function draw(): void {
    render();
  }
  render();
  return { node: body, refresh: render, hasData: () => todayRows(ctx.snapshot()).rows.length > 0, formOpen: () => false, closeForm() {} };
}

function summaryNode(summary: Summary): HTMLElement | null {
  switch (summary.kind) {
    case "none":
      return null;
    case "count":
      return h("span", "pk-bar-muted pk-home-sum", String(summary.count));
    case "percent": {
      const fillBar = h("span", "pk-home-minibar-fill");
      fillBar.style.width = `${summary.percent}%`;
      const bar = h("span", "pk-home-minibar", fillBar);
      bar.setAttribute("aria-hidden", "true");
      return h("span", "pk-bar-muted pk-home-sum", bar, `${summary.percent}%`);
    }
    case "rosettes": {
      const marks = h("span", "pk-home-marks");
      for (const id of summary.ids.slice(0, 5)) marks.append(agentMark(rosetteFor(id)));
      return h("span", "pk-home-sum", marks);
    }
    case "label":
      return labelNode(summary.label, "pk-bar-muted pk-bar-ellipsis pk-home-sum");
  }
}

interface Held {
  readonly view: PanelView;
  readonly own: Disposer;
}

export function createWings(deps: WingDeps): Wings {
  const titles = TITLES(deps.words);
  let folds: FoldState = { first: null, second: null };
  let started = false;
  const held = new Map<SectionId, Held>();
  const keys: Record<Wing, string> = { first: "", second: "" };
  const plates: Record<Wing, HTMLElement> = {
    first: h("section", "pk-plate pk-home-wing pk-home-wing-first"),
    second: h("section", "pk-plate pk-home-wing pk-home-wing-second"),
  };
  plates.first.setAttribute("role", "region");
  plates.first.setAttribute("aria-label", deps.words.home.now);
  plates.second.setAttribute("role", "region");
  plates.second.setAttribute("aria-label", deps.words.yours.parts.today);
  const lists: Record<Wing, HTMLElement> = { first: h("div", "pk-home-secs"), second: h("div", "pk-home-secs") };
  plates.first.append(lists.first);
  plates.second.append(lists.second);
  const layers = { first: addLayers(plates.first, true), second: addLayers(plates.second, true) };
  let present: Record<Wing, boolean> = { first: false, second: false };
  const headsOf: Record<Wing, Map<SectionId, HTMLElement>> = { first: new Map(), second: new Map() };

  const bodyId = (id: SectionId): string => `pk-home-${deps.uid}-${id}`;

  const build = (id: SectionId): Held => {
    const own = deps.own.child();
    const ctx = deps.makeCtx(own, null);
    const view = id === "today" ? buildHomeToday(ctx) : id === "conversations" ? CONVERSATIONS.build(ctx) : REGISTRY[id].build(ctx);
    return { view, own };
  };

  const drop = (id: SectionId): void => {
    const one = held.get(id);
    if (!one) return;
    one.own.dispose();
    held.delete(id);
  };

  const drawWing = (which: Wing, sections: readonly Section[]): void => {
    present = { ...present, [which]: sections.length > 0 };
    const open = folds[which];
    if (open !== null && !held.has(open)) {
      const made = build(open);
      held.set(open, made);
      made.view.attach?.(plates[which]);
    }
    const previous = headsOf[which];
    const key = JSON.stringify([sections, open]);
    if (key === keys[which]) {
      if (open !== null) held.get(open)?.view.refresh();
      return;
    }
    keys[which] = key;
    const active = document.activeElement;
    let activeId: SectionId | undefined;
    const heads = new Map<SectionId, HTMLElement>();
    headsOf[which] = heads;
    const out: HTMLElement[] = [];
    for (const section of sections) {
      const wrap = h("div", "pk-home-sec");
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", titles[section.id]);
      if (section.how === "feed") {
        wrap.classList.add("pk-home-sec-feed");
        wrap.append(h("span", "pk-bar-strong", titles[section.id]));
        if (section.words) wrap.append(labelNode(section.words, "pk-bar-muted"));
        out.push(wrap);
        continue;
      }
      const isOpen = open === section.id;
      const head = h("button", "pk-home-sec-head");
      head.type = "button";
      head.setAttribute("aria-expanded", String(isOpen));
      head.append(h("span", "pk-bar-strong pk-home-sec-title", titles[section.id]));
      if (!isOpen) {
        const sum = summaryNode(section.summary);
        if (sum) head.append(sum);
      }
      if (isOpen) head.setAttribute("aria-controls", bodyId(section.id));
      deps.own.listen(head, "click", () => {
        folds = openFold(folds, which, section.id);
        refreshAll();
        deps.changed();
        (headsOf[which].get(section.id) ?? plates[which]).focus();
      });
      heads.set(section.id, head);
      wrap.append(head);
      if (isOpen) {
        const view = held.get(section.id)?.view;
        if (view) {
          const body = h("div", "pk-home-sec-body", view.node);
          body.id = bodyId(section.id);
          wrap.append(body);
        }
      }
      out.push(wrap);
    }
    for (const [id, node] of previous) if (node === active) activeId = id;
    lists[which].replaceChildren(...out);
    if (activeId !== undefined) heads.get(activeId)?.focus();
  };

  const wingOfHeld = (id: SectionId): Wing => (id === "running" || id === "who" || id === "usage" ? "first" : "second");

  function refreshAll(): void {
    const wings = homeWings(deps.snapshot());
    if (!started) {
      folds = defaultFolds(wings);
      started = true;
    } else folds = keepFolds(folds, wings);
    // A view whose section is no longer open (closed by a press, or lost its data) is released.
    for (const id of [...held.keys()]) if (folds[wingOfHeld(id)] !== id) drop(id);
    drawWing("first", wings.first);
    drawWing("second", wings.second);
    for (const which of ["first", "second"] as const) {
      const open = folds[which];
      const view = open ? held.get(open)?.view : undefined;
      if (view && !view.hasData()) {
        folds = { ...folds, [which]: null };
        drop(open as SectionId);
        keys[which] = "";
        drawWing(which, which === "first" ? wings.first : wings.second);
      }
    }
  }

  deps.own.add(() => {
    for (const id of [...held.keys()]) drop(id);
  });
  refreshAll();

  return {
    get nodes() {
      return { first: present.first ? plates.first : null, second: present.second ? plates.second : null };
    },
    refresh: refreshAll,
    folds: () => folds,
    formOpen: () => [...held.values()].some((one) => one.view.formOpen()),
    closeForm() {
      for (const one of held.values()) if (one.view.formOpen()) {
        one.view.closeForm();
        return;
      }
    },
    open: () => [...held.keys()],
    passes() {
      const out: Pass[] = [];
      for (const [at, which] of (["first", "second"] as const).entries()) {
        const { shine, band } = layers[which];
        if (present[which] && shine && band) out.push({ shine, band, delay: 260 + at * 100, duration: 900 });
      }
      return out;
    },
  };
}
