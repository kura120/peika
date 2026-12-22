// The plain theme's island: closed, request and open, drawn from a ThemeHost.
// Everything shown comes from host.snapshot(); the only things kept here are
// what the user is doing (is it open) and the one timer that ends the
// "finished" form. host.ask is the only way anything is changed.

import type { ThemeHost, WaitingItem } from "../contract/index";
import { drawClosed } from "./closed";
import { h } from "./dom";
import { createOpen, type OpenView } from "./open";
import { dirOf, localeOf } from "./locale";
import { drawRequest } from "./request";
import { shellWords } from "./words";

export interface IslandOptions {
  /** Development only: draw the shared-window chip in the line. No data says so yet. */
  sharing?: string;
  /** The language to draw in, such as "ar" or "pt-BR". Without it, or if it is not one of the ten, English. */
  locale?: string;
  /** Development only: start open. */
  open?: boolean;
}

/** How long the "finished" form stays up. */
export const FINISHED_MS = 4000;

/** Draws the island into `root`. The returned function removes everything it added. */
export function mountIsland(root: HTMLElement, host: ThemeHost, options: IslandOptions = {}): () => void {
  let isOpen = options.open ?? false;
  let view: OpenView | null = null;
  const seen = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timerFor = "";

  const locale = localeOf(options.locale);
  const words = shellWords(locale).island;
  const island = h("div", "pk-island pk-text");
  island.setAttribute("lang", locale);
  island.setAttribute("dir", dirOf(locale));
  root.append(island);

  const stopTimer = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    timerFor = "";
  };

  const open = (): void => {
    if (isOpen) return;
    isOpen = true;
    stopTimer();
    for (const item of host.snapshot().waiting) if (item.kind === "finished") seen.add(item.id);
    render();
    view?.focusLine();
  };

  const close = (): void => {
    if (!isOpen) return;
    isOpen = false;
    render();
    island.querySelector<HTMLElement>(".pk-island-hit")?.focus();
  };

  /** A finished item is shown once, for a few seconds, with one timer that is always cleared. */
  const showFinished = (item: WaitingItem | undefined): void => {
    if (!item) return stopTimer();
    if (timerFor === item.id) return;
    stopTimer();
    timerFor = item.id;
    timer = setTimeout(() => {
      timer = null;
      timerFor = "";
      seen.add(item.id);
      if (!isOpen) render();
    }, FINISHED_MS);
  };

  function render(): void {
    const snap = host.snapshot();
    if (isOpen) {
      if (view) return;
      view = createOpen(host, { sharing: options.sharing, onClose: close, words });
      island.className = "pk-island pk-island-open pk-text";
      island.replaceChildren(view.node);
      return;
    }
    view?.dispose();
    view = null;
    const request = snap.requests[0];
    if (request) {
      stopTimer();
      island.className = "pk-island pk-island-request pk-text";
      island.replaceChildren(drawRequest(request, snap.sessions, open, words));
      return;
    }
    const finished = snap.waiting.find((item) => item.kind === "finished" && !seen.has(item.id));
    showFinished(finished);
    island.className = "pk-island pk-island-closed pk-text";
    island.replaceChildren(drawClosed(snap, finished ?? null, open, words));
  }

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") close();
  };
  root.addEventListener("keydown", onKey);

  const unsubscribe = host.subscribe((change) => {
    if (isOpen) view?.update(change);
    else render();
  });
  render();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    unsubscribe();
    stopTimer();
    root.removeEventListener("keydown", onKey);
    view?.dispose();
    view = null;
    island.remove();
  };
}
