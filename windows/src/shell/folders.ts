// The folder dropdown of a Claude Code chat: the recent folders with their
// paths, newest first, "None: chat only", and "Choose a folder...", which asks
// the host for its own folder dialog (never a browser of the theme's own, and
// never a path typed here). The list opens above its button, the way the
// prototype draws it; the keys are a listbox's.

import type { ChatFolder } from "../contract/index";
import { h, type BarWords } from "./bar-dom";
import { agoOf } from "./convo";
import { convoIcon, type ConvoIcon } from "./convo-icons";
import type { Disposer } from "./dispose";
import { setTip } from "./tip";

/** The recent folders, newest first (ties keep their order). */
export const folderOrder = (folders: readonly ChatFolder[]): ChatFolder[] => folders.map((f, i) => ({ f, i })).sort((a, b) => b.f.usedAt - a.f.usedAt || a.i - b.i).map((x) => x.f);

export type FolderChoice = { readonly kind: "folder"; readonly id: string } | { readonly kind: "none" } | { readonly kind: "dialog" };

export interface FolderField {
  readonly el: HTMLElement;
  sync(): void;
  isOpen(): boolean;
  close(focusBack?: boolean): void;
}

export function folderField(
  deps: { readonly own: Disposer; readonly words: BarWords; readonly now: () => number },
  o: {
    folders(): readonly ChatFolder[];
    get(): string | null;
    pick(choice: FolderChoice): void;
    /** "None: chat only" is offered. */
    none: boolean;
    /** "Choose a folder..." is offered (the host can open its dialog). */
    dialog(): boolean;
    opened?(): void;
  },
): FolderField {
  const { own, words } = deps;
  const w = words.chats.chats;
  const val = h("span", "pk-m12 pk-c1 pk-fd-v");
  const btn = h("button", "pk-fd-btn", convoIcon("folder", 14), val, convoIcon("down", 14));
  btn.type = "button";
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");
  const list = h("div", "pk-fd-list");
  list.setAttribute("role", "listbox");
  list.tabIndex = -1;
  list.setAttribute("aria-label", w.folder);
  const el = h("div", "pk-fd", btn, list);
  let sel = 0;
  type Opt = { el: HTMLElement; run(): void };
  let opts: Opt[] = [];
  let recent = 0;
  const nameOf = (id: string | null): string | null => (id === null ? null : (o.folders().find((f) => f.id === id)?.name.text ?? null));

  function sync(): void {
    const id = o.get();
    val.textContent = nameOf(id) ?? w.chatOnlyChoice;
    const f = o.folders().find((x) => x.id === id);
    setTip(btn, f ? `${w.folder}: ${f.where.text}` : w.chatOnly);
  }
  function draw(): void {
    const id = o.get();
    const row = (ic: ConvoIcon, name: string, where: string | null, when: string | null, on: boolean, run: () => void): Opt => ({
      el: h(
        "div",
        `pk-fd-o${on ? " on" : ""}`,
        h("i", "pk-fd-ck", ...(on ? [convoIcon("check", 13)] : [])),
        convoIcon(ic, 14),
        h("span", "pk-fd-t", h("span", "pk-m13 pk-c1", name), ...(where ? [h("span", "pk-mono11 pk-c2 pk-fd-path", where)] : [])),
        ...(when ? [h("span", "pk-m11 pk-c2 pk-fd-when", when)] : []),
      ),
      run,
    });
    const folders = folderOrder(o.folders());
    recent = folders.length;
    opts = [
      ...folders.map((f) => row("folder", f.name.text, f.where.text, f.usedAt > 0 ? agoOf(f.usedAt, deps.now(), words.chats.convo) : null, id === f.id, () => o.pick({ kind: "folder", id: f.id }))),
      ...(o.none ? [row("chat", w.chatOnlyChoice, null, null, id === null, () => o.pick({ kind: "none" }))] : []),
      ...(o.dialog() ? [row("plus", w.chooseFolder, null, null, false, () => o.pick({ kind: "dialog" }))] : []),
    ];
    for (const x of opts) {
      x.el.setAttribute("role", "option");
      x.el.setAttribute("aria-selected", "false");
    }
    list.replaceChildren(h("div", "pk-fd-l pk-m11 pk-c2", w.recent), ...opts.slice(0, recent).map((x) => x.el), h("i", "pk-fd-sep"), ...opts.slice(recent).map((x) => x.el));
    opts.forEach((x, i) => {
      x.el.id = `pk-fd-${i}`;
      own.listen(x.el, "pointermove", () => {
        if (sel !== i) {
          sel = i;
          paint();
        }
      });
      own.listen(x.el, "click", () => pick(i));
    });
  }
  function paint(): void {
    opts.forEach((x, i) => {
      x.el.classList.toggle("sel", i === sel);
      x.el.setAttribute("aria-selected", String(i === sel));
    });
    list.setAttribute("aria-activedescendant", `pk-fd-${sel}`);
  }
  function pick(i: number): void {
    const x = opts[i];
    close(true);
    x?.run();
    sync();
  }
  const outside = (e: Event): void => {
    if (!el.contains(e.target as Node)) close();
  };
  let release: (() => void) | null = null;
  function open(): void {
    o.opened?.();
    draw();
    sel = Math.max(0, opts.findIndex((x) => x.el.classList.contains("on")));
    paint();
    el.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
    list.focus({ preventScroll: true });
    release?.();
    release = own.listen(document, "pointerdown", outside, true);
  }
  function close(focusBack = false): void {
    if (!el.classList.contains("open")) return;
    el.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
    release?.();
    release = null;
    if (focusBack) btn.focus({ preventScroll: true });
  }
  own.listen(btn, "click", () => (el.classList.contains("open") ? close() : open()));
  own.listen(btn, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      open();
    }
  });
  own.listen(list, "keydown", (event) => {
    const e = event as KeyboardEvent;
    const k = e.key;
    if (opts.length === 0) return;
    if (k === "ArrowDown") sel = (sel + 1) % opts.length;
    else if (k === "ArrowUp") sel = (sel - 1 + opts.length) % opts.length;
    else if (k === "Home") sel = 0;
    else if (k === "End") sel = opts.length - 1;
    else if (k === "Enter" || k === " ") return void (e.preventDefault(), e.stopPropagation(), pick(sel));
    else if (k === "Escape" || k === "Tab") close(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
    paint();
  });
  sync();
  return { el, sync, isOpen: () => el.classList.contains("open"), close };
}
