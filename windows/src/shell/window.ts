// The Peika window of the plain theme: a list of pages on the left, the page
// shown on the right. Only the page shown exists; choosing another removes the
// old one and releases what it started. The window keeps the id of the page
// shown and nothing else: data is read from the snapshot, and changes reach
// the page through one subscription.

import type { Snapshot, ThemeHost } from "../contract/index";
import { el } from "./closed";
import { Disposer } from "./dispose";
import { modelsPage } from "./page-models";
import { driversPage } from "./page-drivers";
import { historyPage } from "./page-history";
import { permissionsPage } from "./page-permissions";
import { dirOf, localeOf } from "./locale";
import { shellWords, translate, type Words } from "./words";
import type { WINDOW_TEXT } from "./window-text";

/** What a page may hand back so the window can tell it what changed. */
export interface PageView {
  update(change: Partial<Snapshot>): void;
}

export interface WindowPage {
  readonly id: string;
  readonly label: string;
  /** Which list of the left side it sits under. */
  readonly group: keyof typeof WINDOW_TEXT.groups;
  /** Draws into `parent`. Everything it starts is registered on `own`, which is released when the page goes. */
  mount(parent: HTMLElement, host: ThemeHost, own: Disposer, words: Words["window"]): void | PageView;
}

/** The pages, in order. A page adds one line here and its own file. */
export const PAGES: readonly WindowPage[] = [modelsPage, permissionsPage, driversPage, historyPage];

export interface WindowOptions {
  /** The language to draw in, such as "ar" or "pt-BR". Without it, or if it is not one of the ten, English. */
  locale?: string;
  /** The page to show first. */
  page?: string;
  /** Development and tests: another list of pages. */
  pages?: readonly WindowPage[];
}

export interface WindowHandle {
  show(id: string): void;
  dispose(): void;
}

/** The id of the page button a node is, or sits in, if any. */
function pageIdOf(node: unknown): string | null {
  let at = node as { getAttribute?: (name: string) => string | null; parentNode?: unknown } | null | undefined;
  while (at && typeof at.getAttribute === "function") {
    const id = at.getAttribute("data-page");
    if (id) return id;
    at = at.parentNode as typeof at;
  }
  return null;
}

export function mountWindow(root: HTMLElement, host: ThemeHost, options: WindowOptions = {}): WindowHandle {
  const pages = options.pages ?? PAGES;
  const own = new Disposer();
  let shown: string | null = null;
  let pageOwn: Disposer | null = null;
  let pageNode: HTMLElement | null = null;
  let view: PageView | null = null;

  const locale = localeOf(options.locale);
  const words = shellWords(locale).window;
  /** A page names itself in English; the window shows it in its language. */
  const labelOf = (page: WindowPage): string => translate(page.label, locale);
  const win = el("div", "pk-win pk-text");
  win.setAttribute("lang", locale);
  win.setAttribute("dir", dirOf(locale));
  win.setAttribute("role", "group");
  win.setAttribute("aria-label", words.name);

  const nav = el("nav", "pk-win-nav");
  nav.setAttribute("aria-label", words.pages);
  const buttons = new Map<string, HTMLButtonElement>();
  let lastGroup: string | null = null;
  for (const page of pages) {
    if (page.group !== lastGroup) {
      lastGroup = page.group;
      nav.append(el("div", "pk-win-group", words.groups[page.group]));
    }
    const item = el("button", "pk-win-item", labelOf(page));
    item.type = "button";
    item.setAttribute("data-page", page.id);
    item.addEventListener("click", () => show(page.id));
    buttons.set(page.id, item);
    nav.append(item);
  }

  const pane = el("main", "pk-win-pane");
  const title = el("h1", "pk-win-title");
  const body = el("div", "pk-win-body");
  pane.append(title, body);
  win.append(nav, pane);
  root.append(win);

  function show(id: string): void {
    if (own.disposed || id === shown) return;
    const page = pages.find((p) => p.id === id);
    if (!page) return;

    pageOwn?.dispose();
    pageNode?.remove();
    view = null;

    shown = id;
    for (const [key, button] of buttons) {
      if (key === id) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    title.textContent = labelOf(page);
    pageOwn = own.child();
    pageNode = el("section", "pk-win-page");
    pageNode.setAttribute("aria-label", labelOf(page));
    body.append(pageNode);
    view = page.mount(pageNode, host, pageOwn, words) ?? null;
    pane.scrollTop = 0;
  }

  own.listen(root, "keydown", (event) => {
    const key = (event as KeyboardEvent).key;
    const id = pageIdOf(event.target);
    if (!id) return;
    if (key === "Enter" || key === " " || key === "Spacebar") {
      event.preventDefault();
      show(id);
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      const at = pages.findIndex((p) => p.id === id);
      const next = pages[at + (key === "ArrowDown" ? 1 : -1)];
      if (!next) return;
      buttons.get(next.id)?.focus();
      show(next.id);
    }
  });

  own.add(host.subscribe((change) => view?.update(change)));
  own.add(() => win.remove());

  show(pages.find((p) => p.id === options.page)?.id ?? pages[0]?.id ?? "");

  return {
    show,
    dispose: () => own.dispose(),
  };
}
