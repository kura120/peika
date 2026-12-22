// The History page: what was done, newest first. Undo (only where the entry
// can be undone) and Forget ask Koro and change nothing here: the row goes
// when the snapshot says so. The ability's name (`what`) is never shown.

import type { HistoryEntry, Snapshot, ThemeHost } from "../contract/index";
import { createAskTracker, focusAfterRebuild } from "./ask-state";
import { button } from "./controls";
import { bdi, data } from "./closed";
import { h } from "./dom";
import type { Disposer } from "./dispose";
import type { PageView, WindowPage } from "./window";
import type { Words } from "./words";
import { WINDOW_TEXT } from "./window-text";

/** The English words: the page names itself with them, the window translates the name. */
const ENGLISH = WINDOW_TEXT.history;

/** The longest list shown. */
export const MAX_ENTRIES = 200;

let formatter: Intl.DateTimeFormat | null = null;
/** A short local date and time. */
export function when(at: number): string {
  formatter ??= new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" });
  return formatter.format(new Date(at));
}

/** Newest first; entries at the same moment keep the host's order. */
export function newestFirst(entries: readonly HistoryEntry[]): HistoryEntry[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.at - a.entry.at || a.index - b.index)
    .slice(0, MAX_ENTRIES)
    .map((x) => x.entry);
}


/** "A model · name": the name comes from data and is set apart. */
function whoLine(kind: string, name: string): HTMLElement {
  const line = h("span", "pk-win-hrow-who", kind);
  if (name) line.append(" · ", bdi(name));
  return line;
}

function mount(parent: HTMLElement, host: ThemeHost, own: Disposer, words: Words["window"]): PageView {
  const T = words.history;
  const WHO: Record<HistoryEntry["who"]["kind"], string> = T.who;
  const keyed = new Map<string, HTMLElement>();
  /** The ids drawn last time, in order, to find where focus goes when a row goes. */
  let shown: string[] = [];
  const holder = h("div", "pk-win-history");
  holder.tabIndex = -1;
  parent.append(holder);

  const has = (id: string): boolean => host.snapshot().history.some((entry) => entry.id === id);
  const tracker = createAskTracker<boolean>((request) => host.ask(request), own, T.failed, (focusKey) => draw(focusKey));

  const nameOf = (entry: HistoryEntry): string => {
    const snap = host.snapshot();
    if (entry.who.kind === "model") return snap.models.find((m) => m.id === entry.who.id)?.name ?? "";
    if (entry.who.kind === "driver") return snap.drivers.find((d) => d.id === entry.who.id)?.name ?? "";
    return "";
  };

  function row(entry: HistoryEntry): HTMLElement {
    const state = tracker.get(entry.id);
    const busy = state?.kind === "pending";
    const item = h("li", "pk-win-hrow");
    const who = nameOf(entry);

    const head = h("div", "pk-win-hrow-head");
    head.append(h("span", "pk-win-hrow-time", when(entry.at)), whoLine(WHO[entry.who.kind], who));
    const actions = h("div", "pk-win-hrow-actions");
    if (entry.undoable) {
      const undo = button(T.undo, { disabled: busy, onClick: () => tracker.start(entry.id, true, { type: "undo", entryId: entry.id }, `${entry.id}:undo`) });
      undo.setAttribute("aria-label", `${T.undo}: ${entry.result}`);
      keyed.set(`${entry.id}:undo`, undo);
      actions.append(undo);
    }
    const forget = button(T.forget, { kind: "quiet", disabled: busy, onClick: () => tracker.start(entry.id, true, { type: "forget", entryId: entry.id }, `${entry.id}:forget`) });
    forget.setAttribute("aria-label", `${T.forget}: ${entry.result}`);
    keyed.set(`${entry.id}:forget`, forget);
    actions.append(forget);

    item.append(head, data("div", "pk-win-hrow-result", entry.result), actions);
    if (state?.kind === "waiting") item.append(h("p", "pk-win-hrow-note", T.waiting));
    else if (state?.kind === "failed") item.append(data("p", "pk-win-hrow-note pk-win-perm-error", state.reason));
    return item;
  }

  /** Rebuilds the page. If the row that had focus is gone, focus goes to the next row's button, else the one before, else the list. */
  function draw(focusKey?: string): void {
    let key = focusAfterRebuild(keyed, focusKey);
    const entries = newestFirst(host.snapshot().history);
    const ids = entries.map((entry) => entry.id);
    let toList = false;
    if (key) {
      const id = key.slice(0, key.lastIndexOf(":"));
      const at = shown.indexOf(id);
      if (at < 0 && !ids.includes(id)) {
        // It went before this redraw: nothing to give focus back to.
        key = null;
      } else if (!ids.includes(id)) {
        const after = shown.slice(at + 1).find((x) => ids.includes(x));
        const before = shown.slice(0, Math.max(at, 0)).reverse().find((x) => ids.includes(x));
        const next = after ?? before;
        if (next) key = `${next}:forget`;
        else {
          key = null;
          toList = true;
        }
      }
    }
    shown = ids;
    keyed.clear();
    if (entries.length === 0) {
      holder.replaceChildren(h("p", "pk-win-empty", T.none));
    } else {
      const list = h("ul", "pk-win-hlist");
      list.setAttribute("aria-label", T.list);
      list.append(...entries.map(row));
      holder.replaceChildren(list);
    }
    if (key) keyed.get(key)?.focus();
    else if (toList) holder.focus();
  }
  draw();

  return {
    update(change: Partial<Snapshot>): void {
      if (change.history === undefined && change.models === undefined && change.drivers === undefined) return;
      if (change.history !== undefined) tracker.settle((id) => has(id));
      draw();
    },
  };
}

export const historyPage: WindowPage = { id: "history", label: ENGLISH.label, group: "activity", mount };
