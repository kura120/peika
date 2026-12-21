// The pages that open from Home or from a card: a session's detail and Chats.
// One at a time, in Home's place: the bar stays on top, the screen is dimmed
// under the cards, and the cards of the page that leaves go out before the
// cards of the next one come in (the prototype's handoff). This keeps what a
// page leaves behind (its own, its timers, its rim light) until it has gone
// and then takes it down; nothing runs while no page is open.
//
// bar.ts owns the size of the theme and Home; this only asks it for those
// three things (leave Home, show Home, go to rest) through `PagesDeps`.

import type { Rect, Snapshot, ThemeHost } from "../contract/index";
import type { BarWords, Memory } from "./bar-dom";
import { buildChats, type ChatDraft, type ChatsOpts, type ChatsView } from "./chats";
import { cue } from "./cues";
import { buildDetail, type DetailView } from "./detail";
import type { Disposer } from "./dispose";
import type { Page } from "./page";
import { buildSettings, type SettingsView } from "./settings";
import type { SectionId } from "./settings-model";
import type { Words } from "./words";

/** The share of the leaving page's time that passes before the next page's first card (the prototype's). */
export const HANDOFF = 0.4;

export interface PagesDeps {
  readonly own: Disposer;
  readonly host: ThemeHost;
  readonly snapshot: () => Snapshot;
  readonly words: BarWords;
  readonly memory: Memory;
  readonly now: () => number;
  readonly theme: HTMLElement;
  readonly reduced: () => boolean;
  readonly hideTip: () => void;
  readonly locale: string;
  /** The window words (the settings page's own). */
  readonly win: Words["window"];
  /** Peika's own settings window. */
  readonly openWindow: () => void;
  readonly clock?: () => number;
  /** Home is on show. */
  readonly hasHome: () => boolean;
  /** Home leaves (it stays the theme's size), and says how long it takes. */
  readonly leaveHome: () => number;
  /** Home comes back, its first card after `delay` ms. */
  readonly showHome: (delay: number) => void;
  /** The theme takes Home's size without Home (from the bar). */
  readonly enter: () => void;
  /** The theme goes to rest. */
  readonly toRest: (focus: boolean) => void;
  /** The page's node goes into the theme. */
  readonly insert: (node: HTMLElement) => void;
  /** The geometry changed. */
  readonly changed: () => void;
  /** Peika's request window opens on this id. */
  readonly review: (id: string) => void;
}

/** What every page gives the manager (Settings has its own frame, with the same scrim). */
type Leaf = Pick<Page, "node" | "open" | "close" | "layout" | "content" | "dev"> & { update(): void; back(): boolean };
type Cur =
  | { readonly kind: "detail"; readonly view: DetailView; readonly own: Disposer }
  | { readonly kind: "chats"; readonly view: ChatsView; readonly own: Disposer }
  | { readonly kind: "settings"; readonly view: Leaf; readonly settings: SettingsView; readonly own: Disposer };

export interface Pages {
  active(): boolean;
  /** "detail", "chats", "settings" or null. */
  kind(): "detail" | "chats" | "settings" | null;
  openSettings(want?: { section?: SectionId }): void;
  /** The settings page, when it is the one on show. */
  settings(): SettingsView | null;
  openDetail(id: string): void;
  openChats(opts?: ChatsOpts): void;
  /** What is typed in Chats, unsent; with Chats closed, what was there as it closed. */
  readonly draft: { read(): ChatDraft | null; clear(): void };
  /** Esc: closes what is open inside the page, else goes back one level. */
  esc(): void;
  /** Back to Home (or away from it). */
  toHome(): void;
  /** Away: the pages go and the theme is at rest. */
  toRest(focus: boolean): void;
  content(): Rect[];
  layout(): void;
  refresh(): void;
  readonly dev: { frames(): number; pending(): boolean; cards(): number };
}

export function createPages(deps: PagesDeps): Pages {
  const { own } = deps;
  let cur: Cur | null = null;
  let gone: { readonly view: Leaf; readonly own: Disposer; readonly stop: () => void } | null = null;
  /** Where Esc and the Home button go from the open page. */
  let back: "home" | "chats" | "session" | "rest" = "home";
  let lastSession = "";
  let lastDraft: ChatDraft | null = null;
  /** The section the settings page opens on. */
  let section: SectionId | undefined;

  const finishGone = (): void => {
    if (!gone) return;
    const done = gone;
    gone = null;
    done.stop();
    done.own.dispose();
    done.view.node.remove();
  };
  const retire = (page: Cur, ms: number): void => {
    if (page.kind === "chats") lastDraft = page.view.draft();
    finishGone();
    gone = { view: page.view, own: page.own, stop: own.timeout(finishGone, ms + 40) };
  };
  const pageDeps = (child: Disposer): Parameters<typeof buildDetail>[0] => ({
    own: child,
    host: deps.host,
    theme: deps.theme,
    snapshot: deps.snapshot,
    reduced: deps.reduced,
    ...(deps.clock ? { clock: deps.clock } : {}),
    words: deps.words,
    memory: deps.memory,
    now: deps.now,
    hooks: {
      home: () => api.toHome(),
      close: () => api.toRest(true),
      chats: (chatId) => api.openChats({ chat: chatId, from: "session" }),
      review: (id) => deps.review(id),
      hideTip: deps.hideTip,
    },
  });

  /** Takes what is on show out, and says how long it takes and whether a page was there. */
  function leaveCurrent(): { ms: number; handoff: boolean } {
    if (cur) {
      const ms = cur.view.close(true);
      retire(cur, ms);
      cur = null;
      return { ms, handoff: true };
    }
    if (deps.hasHome()) return { ms: deps.leaveHome(), handoff: true };
    deps.enter();
    return { ms: 0, handoff: false };
  }
  function mount(kind: "detail" | "chats" | "settings"): Cur {
    const child = own.child();
    if (kind === "settings") {
      const settings = buildSettings({
        own: child,
        host: deps.host,
        snapshot: deps.snapshot,
        words: deps.words,
        win: deps.win,
        locale: deps.locale,
        memory: deps.memory,
        theme: deps.theme,
        from: back === "rest" ? "rest" : "home",
        onHome: () => api.toHome(),
        onClose: () => api.toRest(true),
        onWindow: deps.openWindow,
        ...(deps.clock ? { clock: deps.clock } : {}),
      });
      const view: Leaf = {
        node: settings.node,
        open(delay) {
          // The scrim of the window that goes is the scrim of this one: it comes at once.
          settings.node.dataset["hand"] = delay > 0 ? "true" : "false";
          const want = section;
          section = undefined;
          settings.open(delay, want);
        },
        close(handoff) {
          // Handed to another window, the scrim goes at once: it is that window's too.
          if (handoff) settings.node.dataset["handoff"] = "true";
          else delete settings.node.dataset["handoff"];
          return settings.leave();
        },
        layout: () => settings.layout(),
        content: () => settings.content(),
        update: () => settings.refresh(),
        back: () => false,
        dev: settings.dev,
      };
      return { kind, view, settings, own: child };
    }
    if (kind === "detail") {
      const view = buildDetail(pageDeps(child));
      return { kind, view, own: child };
    }
    const view = buildChats({
      ...pageDeps(child),
      hooks: {
        home: () => api.toHome(),
        close: () => api.toRest(true),
        session: (id) => api.openDetail(id),
        hideTip: deps.hideTip,
      },
    });
    return { kind, view, own: child };
  }
  function enterPage(kind: "detail" | "chats" | "settings", show: (page: Cur) => void, newBack: typeof back): void {
    const was = cur;
    if (was && was.kind === kind) {
      if (kind !== "settings") back = newBack;
      show(was);
      deps.changed();
      return;
    }
    const { ms } = leaveCurrent();
    back = newBack;
    const next = mount(kind);
    cur = next;
    deps.insert(next.view.node);
    show(next);
    next.view.open(deps.reduced() ? 0 : Math.round(ms * HANDOFF));
    cue("open");
    deps.changed();
  }

  const api: Pages = {
    active: () => cur !== null,
    kind: () => cur?.kind ?? null,
    openDetail(id) {
      const fromSettings = cur?.kind === "settings";
      const from: "home" | "chats" | "rest" = cur?.kind === "chats" ? "chats" : fromSettings ? (back === "rest" ? "rest" : "home") : cur || deps.hasHome() ? "home" : "rest";
      lastSession = id;
      const newBack: typeof back = cur?.kind === "chats" ? "chats" : from === "home" || (cur?.kind === "detail" && back === "home") ? "home" : "rest";
      enterPage(
        "detail",
        (p) => {
          if (p.kind === "detail") p.view.show(id, newBack === "chats" ? "chats" : newBack === "home" ? "home" : "rest");
        },
        newBack,
      );
    },
    openSettings(want = {}) {
      section = want.section;
      if (cur?.kind === "settings") {
        if (section !== undefined) cur.settings.show(section);
        section = undefined;
        return;
      }
      const newBack: typeof back = cur ? (back === "rest" ? "rest" : "home") : deps.hasHome() ? "home" : "rest";
      enterPage("settings", () => undefined, newBack);
    },
    settings: () => (cur?.kind === "settings" ? cur.settings : null),
    openChats(opts = {}) {
      const newBack: typeof back = opts.from === "session" ? "session" : cur?.kind === "settings" ? (back === "rest" ? "rest" : "home") : cur?.kind === "detail" && back === "home" ? "home" : deps.hasHome() || (cur?.kind === "chats" && back === "home") ? "home" : opts.from ?? "rest";
      enterPage(
        "chats",
        (p) => {
          if (p.kind === "chats") p.view.show({ ...opts, from: newBack === "session" ? "session" : newBack === "home" ? "home" : "rest" });
        },
        newBack,
      );
    },
    draft: {
      read: () => (cur?.kind === "chats" ? cur.view.draft() : lastDraft),
      clear() {
        lastDraft = null;
        if (cur?.kind === "chats") cur.view.clearDraft();
      },
    },
    esc() {
      if (!cur) return;
      if (cur.view.back()) return;
      if (back === "chats") api.openChats({ from: "home" });
      else if (back === "session" && lastSession) api.openDetail(lastSession);
      else if (back === "home") api.toHome();
      else api.toRest(true);
    },
    toHome() {
      if (!cur) return;
      const page = cur;
      const ms = page.view.close(true);
      retire(page, ms);
      cur = null;
      back = "home";
      cue("close");
      deps.showHome(deps.reduced() ? 0 : Math.round(ms * HANDOFF));
      deps.changed();
    },
    toRest(focus) {
      if (!cur) return;
      const page = cur;
      const ms = page.view.close(false);
      retire(page, ms);
      cur = null;
      cue("close");
      deps.toRest(focus);
    },
    content: () => cur?.view.content() ?? [],
    layout: () => cur?.view.layout(),
    refresh() {
      cur?.view.update();
      cur?.view.layout();
    },
    dev: {
      frames: () => (cur ?? gone)?.view.dev.frames() ?? 0,
      pending: () => (cur ?? gone)?.view.dev.pending() ?? false,
      cards: () => (cur ?? gone)?.view.dev.cards() ?? 0,
    },
  };
  own.add(() => {
    finishGone();
    cur?.own.dispose();
    cur?.view.node.remove();
    cur = null;
  });
  return api;
}
