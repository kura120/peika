// Settings, in the Peika glass look: a title with Home and close at its end,
// a sidebar of sections with a search at its top, and on the right the
// section's cards, in a column that scrolls and fades at its soft edges. It
// opens as Home does (the scrim dims, the cards surface from the top left, and
// the close is the same order backwards and faster) and is let go when closed.
// Every control draws what the snapshot says and only asks (settings-rows.ts).
//
// Motion is CSS (settings.css, bar-home.css) with delays set here as custom
// properties; the only frames are the cards' rim light, drawn while a light
// moves. Nothing here keeps anything in the page: the host keeps the values.

import type { Rect, Snapshot, ThemeHost } from "../contract/index";
import { h, type Memory } from "./bar-dom";
import { homeLayout, homeTiming, homeTop, surfaceOrder } from "./bar-home-model";
import type { Disposer } from "./dispose";
import { iconButton } from "./home-cards";
import { createLoop, type Loop } from "./loop";
import { menuStep } from "./bar-menu";
import { RIM_REACH, createRim, type Rim } from "./rim";
import { restIcon } from "./rest-icons";
import { createPop, type Kit } from "./settings-rows";
import { buildSections, type SectionRec } from "./settings-sections";
import { edgeFade, edgeMask, isSection, searchRows, SECTIONS, type SectionId } from "./settings-model";
import { setTip } from "./tip";
import type { Words } from "./words";

export interface SettingsDeps {
  readonly own: Disposer;
  readonly host: ThemeHost;
  readonly snapshot: () => Snapshot;
  readonly words: Words["bar"];
  readonly win: Words["window"];
  readonly locale: string;
  readonly memory: Memory;
  /** The theme's root: `data-motion` is on it, and the window's size is its own. */
  readonly theme: HTMLElement;
  /** Where Esc goes back to: Home, or the bar at rest. */
  readonly from: "home" | "rest";
  /** The Home button. */
  readonly onHome: () => void;
  /** The close button. */
  readonly onClose: () => void;
  /** Peika's own settings window. */
  readonly onWindow: () => void;
  /** Tests: a clock for the rim light's loop. */
  readonly clock?: () => number;
}

export interface SettingsView {
  readonly node: HTMLElement;
  /** The cards surface after `delay` ms (while another window's cards leave). */
  open(delay?: number, section?: SectionId, focus?: boolean): void;
  /** The cards leave in the same order backwards; the milliseconds it takes. */
  leave(): number;
  /** The snapshot changed. */
  refresh(): void;
  /** The window's size changed. */
  layout(): void;
  /** The title's line and the grid, in the theme's coordinates: what the user can press, and what a slip is measured from. */
  content(): Rect[];
  show(id: SectionId): void;
  focusSearch(): void;
  /** The section on show. */
  section(): SectionId;
  /** The window is on show (not leaving). */
  readonly shown: boolean;
  readonly dev: { frames(): number; pending(): boolean; cards(): number; recording(): boolean; query(): string };
}

export function buildSettings(deps: SettingsDeps): SettingsView {
  const { own, words } = deps;
  const t = words.set;
  const snap = (): Snapshot => deps.snapshot();
  const reduced = (): boolean => deps.theme.dataset["motion"] === "reduced";
  let on = false;

  const stage = h("div", "pk-home-stage pk-set-stage");
  const dim = h("div", "pk-home-dim");
  dim.setAttribute("aria-hidden", "true");
  const body = h("div", "pk-set-body");
  body.setAttribute("role", "dialog");
  body.setAttribute("aria-label", t.dialog);
  stage.append(dim, body);

  // ------------------------------------------------------- the controls
  const syncs: Array<(s: Snapshot) => void> = [];
  const again = (): void => refresh();
  const pop = createPop(own, stage, () => undefined);
  const kit: Kit = {
    own,
    words,
    locale: deps.locale,
    snap,
    ask: (request) => deps.host.ask(request),
    memory: deps.memory,
    again,
    sync: (draw) => void syncs.push(draw),
    hideTip: () => undefined,
    pop,
  };
  const built = buildSections(kit, deps.win, deps.locale, deps.onWindow, (id) => show(id, true));
  const sections = built.list;
  const byId = (id: SectionId): SectionRec => sections.find((s) => s.id === id) ?? (sections[0] as SectionRec);

  // ------------------------------------------------------------ the window
  const search = h("input", "pk-set-search");
  search.type = "text";
  search.value = "";
  search.placeholder = t.search;
  search.spellcheck = false;
  search.autocomplete = "off";
  search.setAttribute("aria-label", t.search);
  const find = h("label", "pk-set-find", restIcon("search"), search);
  const nav = h("div", "pk-set-nav-list", ...sections.map((s) => s.nav));
  nav.setAttribute("role", "tablist");
  nav.setAttribute("aria-orientation", "vertical");
  nav.setAttribute("aria-label", words.settings);
  const side = h("div", "pk-hc pk-hc-reveal pk-set-side", h("span", "pk-hc-sh"), h("span", "pk-hc-fill"), find, nav);
  const note = h("div", "pk-hc pk-hc-reveal pk-set-note", h("span", "pk-hc-sh"), h("span", "pk-hc-fill"), h("span", "pk-set-note-t", t.note));
  for (const layer of [...side.querySelectorAll(".pk-hc-sh, .pk-hc-fill"), ...note.querySelectorAll(".pk-hc-sh, .pk-hc-fill")]) layer.setAttribute("aria-hidden", "true");
  const empty = h("div", "pk-set-empty");
  const scroll = h("div", "pk-set-scroll", ...sections.map((s) => s.body), empty);
  const title = h("div", "pk-set-title pk-hc-reveal", words.settings);
  const hint = h("span", "pk-set-kbd", "Esc");
  const homeButton = h("button", "pk-set-home pk-hc-reveal", restIcon("home"), h("span", "", words.home.home), hint);
  homeButton.type = "button";
  own.listen(homeButton, "click", () => deps.onHome());
  const closeButton = iconButton({ own }, "x", deps.from === "home" ? t.closeHome : t.close, "pk-home-ib pk-hc-reveal", () => deps.onClose());
  const head = h("div", "pk-set-head", title, h("i", "pk-set-fill"), homeButton, closeButton);
  const grid = h("div", "pk-set-grid", h("div", "pk-set-col", side, note), scroll);
  body.append(head, grid, pop.node);
  hint.hidden = deps.from !== "home";
  stage.setAttribute("data-opened", deps.from);

  // ----------------------------------------------- what shows, and search
  let active: SectionId = "general";
  const labels = Object.fromEntries(sections.map((s) => [s.id, s.label])) as Record<SectionId, string>;
  function apply(): void {
    const s = snap();
    // A row this Koro cannot keep yet is not shown: nothing is behind it.
    for (const r of built.rows) {
      const off = r.avail !== undefined && !r.avail(s);
      if (off === r.gone) continue;
      r.gone = off;
      r.el.dataset["off"] = String(off);
      const ctl = r.el.querySelector(".pk-set-ctl");
      if (off) ctl?.setAttribute("inert", "");
      else ctl?.removeAttribute("inert");
    }
    const live = built.rows.filter((r) => !r.gone);
    const result = searchRows(search.value, labels, live);
    for (const r of built.rows) r.el.hidden = true;
    live.forEach((r, i) => {
      r.el.hidden = result.shown[i] !== true;
    });
    let any = false;
    for (const sec of sections) {
      for (const card of sec.cards) card.el.hidden = !card.rows.some((r) => !r.el.hidden);
      // A section with nothing it can keep leaves the list.
      sec.nav.hidden = !live.some((r) => r.section === sec.id);
      const n = result.counts[sec.id];
      sec.count.textContent = result.on && n > 0 ? String(n) : "";
      sec.nav.dataset["faint"] = String(result.on && n === 0);
      sec.notice.hidden = true;
      sec.body.hidden = result.on ? n === 0 : sec.id !== active;
      if (result.on && n > 0) any = true;
    }
    stage.dataset["searching"] = String(result.on);
    empty.hidden = !result.on || any;
    empty.textContent = t.nothing.replace("{query}", search.value.trim());
  }

  function show(id: SectionId, animate = false): void {
    const changed = id !== active;
    active = id;
    pop.close();
    built.stopRecording();
    for (const s of sections) {
      const sel = s.id === id;
      s.nav.dataset["on"] = String(sel);
      s.nav.setAttribute("aria-selected", String(sel));
      s.nav.tabIndex = sel ? 0 : -1;
    }
    apply();
    if (search.value.trim() !== "") return;
    scroll.scrollTop = 0;
    // A new section rises in, card after card: CSS, which ends by itself.
    if (animate && changed && on) {
      const sec = byId(id);
      sec.body.dataset["rise"] = "true";
      [...sec.body.children].forEach((child, i) => (child as HTMLElement).style.setProperty("--i", `${i * 30}ms`));
    }
    fades();
  }
  own.listen(stage, "animationend", (event) => {
    const target = event.target as HTMLElement | null;
    const sec = target?.parentElement;
    if (sec?.dataset?.["rise"] === "true" && target === sec.lastElementChild) delete sec.dataset["rise"];
  });

  const clear = (): void => {
    if (search.value === "") return;
    search.value = "";
    apply();
  };
  for (const s of sections) {
    own.listen(s.nav, "click", () => {
      clear();
      show(s.id, true);
    });
  }
  // The section list: up and down move and show, Home and End jump.
  own.listen(nav, "keydown", (event) => {
    const e = event as KeyboardEvent;
    const i = sections.findIndex((s) => s.nav === document.activeElement);
    if (i < 0) return;
    const j = menuStep(e.key, i, sections.length);
    if (j === null) return;
    e.preventDefault();
    e.stopPropagation();
    const s = sections[j];
    if (s === undefined) return;
    clear();
    show(s.id, true);
    s.nav.focus();
  });
  own.listen(search, "input", () => {
    apply();
    scroll.scrollTop = 0;
    fades();
  });
  own.listen(search, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key === "Escape" && search.value !== "") {
      // Esc clears the search first; empty, it lets Esc go back a level.
      e.preventDefault();
      e.stopPropagation();
      clear();
      show(active);
    } else if (e.key === "Enter") {
      e.preventDefault();
      scroll.querySelector<HTMLElement>(".pk-set-sec:not([hidden]) .pk-set-row:not([hidden]) button, .pk-set-sec:not([hidden]) .pk-set-row:not([hidden]) [tabindex='0']")?.focus();
    } else if (e.key === "ArrowDown" && search.value === "") {
      e.preventDefault();
      byId(active).nav.focus();
    }
    if (e.key !== "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) e.stopPropagation();
  });
  own.listen(scroll, "scroll", () => {
    pop.close();
    fades();
  });

  // ------------------------------------------------------- the soft edges
  // A mask on each card, not on the column: a mask on the column would make it
  // the cards' backdrop root. Recomputed on scroll and when a size changes.
  const masked = new Set<HTMLElement>();
  function fades(): void {
    const view = scroll.getBoundingClientRect();
    const fade = edgeFade(scroll.scrollTop, scroll.scrollHeight, scroll.clientHeight);
    const now = new Set<HTMLElement>();
    for (const n of scroll.querySelectorAll<HTMLElement>(".pk-set-sec:not([hidden]) > *, .pk-set-empty:not([hidden])")) {
      const r = n.getBoundingClientRect();
      if (r.height === 0) continue;
      const mask = edgeMask(fade, view.top - r.top, view.bottom - r.top, r.height);
      if (mask === null) continue;
      n.style.setProperty("--fade", mask);
      n.dataset["fade"] = "true";
      now.add(n);
    }
    for (const n of masked) {
      if (now.has(n)) continue;
      delete n.dataset["fade"];
      n.style.removeProperty("--fade");
    }
    masked.clear();
    for (const n of now) masked.add(n);
  }
  if (typeof ResizeObserver === "function") {
    const sizes = new ResizeObserver(() => fades());
    sizes.observe(scroll);
    for (const s of sections) sizes.observe(s.body);
    own.add(() => sizes.disconnect());
  }

  // ------------------------------------------------------- the rim light
  const loop: Loop = createLoop({ own, reduced, ...(deps.clock ? { clock: deps.clock } : {}) });
  const lit = (): HTMLElement[] => ([...stage.querySelectorAll(".pk-hc")] as HTMLElement[]).filter((el) => !el.hidden && el.closest?.("[hidden]") == null);
  const rims = new Map<HTMLElement, Rim>();
  const rimOf = (el: HTMLElement): Rim => {
    let rim = rims.get(el);
    if (rim === undefined) {
      rim = createRim(loop, el, () => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      }, RIM_REACH);
      rims.set(el, rim);
    }
    return rim;
  };
  const aim = (x: number, y: number): void => {
    if (!on || loop.reduced()) return;
    for (const el of lit()) rimOf(el).aim({ x, y });
  };
  const release = (): void => {
    for (const rim of rims.values()) rim.release();
  };
  own.listen(stage, "pointermove", (event) => {
    const e = event as PointerEvent;
    if (e.pointerType === "mouse") aim(e.clientX, e.clientY);
  });
  own.listen(stage, "pointerleave", release);
  if (typeof deps.host.streams.cursor === "function") {
    own.add(
      deps.host.streams.cursor((p) => {
        if (p === null) return release();
        const r = deps.theme.getBoundingClientRect();
        aim(r.left + p.x, r.top + p.y);
      }),
    );
  }

  // --------------------------------------------------------------- layout
  const layout = (): void => {
    const box = deps.theme.getBoundingClientRect();
    const narrow = box.width < 900;
    stage.dataset["mode"] = narrow ? "narrow" : "wide";
    stage.style.setProperty("--pk-set-w", `${Math.min(980, Math.max(320, box.width - 32))}px`);
    stage.style.setProperty("--pk-home-top", `${homeTop(snap().requestRoom, box.width || homeLayout(1366).width)}px`);
  };

  function refresh(): void {
    for (const draw of syncs) draw(snap());
    apply();
    fades();
  }

  // ------------------------------------------- surfacing and leaving
  const revealed = (): HTMLElement[] => ([...stage.querySelectorAll(".pk-hc-reveal")] as HTMLElement[]).filter((el) => !el.hidden && el.closest?.("[hidden]") == null);
  const setDelays = (): ReturnType<typeof homeTiming> => {
    const items = revealed();
    const boxes = items.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top };
    });
    const timing = homeTiming(surfaceOrder(boxes), reduced());
    items.forEach((el, i) => {
      el.style.setProperty("--d", `${timing.enter[i] ?? 0}ms`);
      el.style.setProperty("--dc", `${timing.leave[i] ?? 0}ms`);
    });
    stage.style.setProperty("--greet-out", `${timing.greetOut}ms`);
    return timing;
  };

  layout();
  refresh();
  show("general");

  return {
    node: stage,
    open(delay = 0, section, focus = false) {
      layout();
      refresh();
      if (section !== undefined && isSection(section)) {
        clear();
        show(section);
      }
      const timing = setDelays();
      if (delay > 0 && !reduced()) {
        // The first card comes once the other window's cards are partly gone.
        stage.style.setProperty("--pk-wait", `${delay}ms`);
        revealed().forEach((el, i) => el.style.setProperty("--d", `${(timing.enter[i] ?? 0) + delay}ms`));
      }
      void stage.getBoundingClientRect();
      on = true;
      stage.dataset["on"] = "true";
      delete stage.dataset["leaving"];
      if (focus) search.focus({ preventScroll: true });
    },
    leave() {
      const timing = setDelays();
      pop.close();
      built.stopRecording();
      if (stage.contains(document.activeElement as Node | null)) (document.activeElement as HTMLElement).blur();
      on = false;
      release();
      for (const rim of rims.values()) rim.reset();
      stage.dataset["on"] = "false";
      stage.dataset["leaving"] = "true";
      stage.setAttribute("inert", "");
      return timing.closeMs;
    },
    refresh() {
      refresh();
      layout();
    },
    layout,
    content() {
      const origin = deps.theme.getBoundingClientRect();
      return [head, grid].map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height };
      });
    },
    show: (id) => show(id, true),
    focusSearch: () => search.focus({ preventScroll: true }),
    section: () => active,
    get shown() {
      return on;
    },
    dev: {
      frames: () => loop.frames(),
      pending: () => loop.running(),
      cards: () => lit().length,
      recording: () => built.recording(),
      query: () => search.value,
    },
  };
}

void SECTIONS;
void setTip;
