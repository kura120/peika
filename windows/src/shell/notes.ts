// Notification cards: glass cards under the bar for an agent that finished or
// failed, a timer that ended, a new mail card. The newest is on top; at most
// three show and the rest fold into "+N more"; notes of one source group into
// one card ("3 from Claude Code"). A card leaves after a few seconds (paused
// while the pointer is over the stack or the keyboard is in it), with its
// close button, or by a flick sideways; a click opens its place.
//
// A request is never a card: the cards step aside while one is up, and in Quiet
// or while hidden nothing drops in. The countdown is a CSS transition on a
// line and one timeout per card; the drop, the leave and the flick are CSS
// transitions that end. Nothing runs at rest, and dispose leaves nothing.

import type { Snapshot, ThemeHost } from "../contract/index";
import { h, type BarWords } from "./bar-dom";
import { cue } from "./cues";
import type { Disposer } from "./dispose";
import { rosetteFor } from "./bar-model";
import { agentMark } from "./glass-parts";
import { fill } from "./locale";
import { addNote, CLICK_PX, dropGroup, isFlick, LIFE_MS, notesBetween, shownGroups, type Group, type Note, type NoteKind } from "./notes-model";
import { createLoop, type Loop } from "./loop";
import { restIcon, type RestIcon } from "./rest-icons";
import { createRim, type Rim } from "./rim";
import { setTip } from "./tip";

/** The icon in a card that is not about an agent, and under an agent's mark. */
const ICON: Readonly<Record<NoteKind, RestIcon>> = { finished: "sparkle", failed: "stop", timer: "timer", mail: "chat", shelf: "home", peika: "sparkle" };

export interface NotesDeps {
  readonly own: Disposer;
  readonly words: BarWords;
  readonly ask: ThemeHost["ask"];
  readonly openHome: () => void;
  /** A session's card opens its detail here when this is given; without it, the session opens where it runs. */
  readonly openDetail?: ((id: string) => void) | undefined;
  readonly now: () => number;
  /** The theme's root: it says whether cards are on show (the chip under the bar steps aside). */
  readonly theme: HTMLElement;
  /** Whether motion is reduced now. */
  readonly reduced: () => boolean;
  /** Whether a card may show now: not over a request, at rest, not in Quiet, not hidden. */
  readonly mayShow: () => boolean;
  /** The cards came, went or moved: geometry is measured again. */
  readonly changed: () => void;
}

export interface NotesView {
  readonly node: HTMLElement;
  /** Compares the snapshot with the last one and takes the notes that came between. */
  update(snap: Snapshot): void;
  /** Takes one note (a development page, a test). Shown only when a card may show. */
  push(note: Note): void;
  /** Whether a card may show changed: the stack steps aside or comes back. */
  sync(): void;
  /** The cards and "+N more" that take the pointer. */
  areas(): HTMLElement[];
  /** For tests and the preview: cards on show, notes folded, notes dropped in Quiet or over a request. */
  readonly dev: { shown(): number; more(): number; held(): boolean; groups(): readonly Group[]; clear(): void };
}

/** The drop and the leave last this long (CSS); the card is taken out after it. */
export const LEAVE_MS = 220;

interface Slot {
  readonly source: string;
  readonly el: HTMLElement;
  readonly life: HTMLElement;
  readonly draw: (group: Group) => void;
  /** The rim light that follows the pointer, as the bar's. */
  readonly rim: Rim;
  /** Time left and total, in ms; `since` is when the countdown last started, or null while it waits. */
  left: number;
  total: number;
  since: number | null;
  end: (() => void) | null;
  leaving: boolean;
}

export function createNotes(deps: NotesDeps): NotesView {
  const { own, words, now } = deps;
  const w = words.notes;
  const stack = h("div", "pk-notes-stack");
  const moreText = h("span", "pk-notes-more-text");
  const more = h("button", "pk-notes-more pk-rest-glass", h("i", "pk-glass-fill"), moreText);
  more.type = "button";
  more.hidden = true;
  more.setAttribute("aria-label", words.items.happened);
  const node = h("div", "pk-notes", stack, more);
  node.setAttribute("role", "region");
  node.setAttribute("aria-label", w.name);

  let groups: Group[] = [];
  const slots = new Map<string, Slot>();
  // The rim light of each card (rim.ts): frames only while a light eases, none at rest.
  const loop: Loop = createLoop({ own, reduced: deps.reduced });
  own.listen(deps.theme, "pointermove", (event) => {
    const e = event as PointerEvent;
    if (e.pointerType !== "mouse") return;
    for (const slot of slots.values()) {
      if (slot.leaving || deps.reduced()) slot.rim.release();
      else slot.rim.aim({ x: e.clientX, y: e.clientY });
    }
  });
  own.listen(deps.theme, "pointerleave", () => {
    for (const slot of slots.values()) slot.rim.release();
  });
  let before: Snapshot | null = null;
  let held = false;
  let hovered = false;
  let focused = false;

  const paused = (): boolean => held || hovered || focused;
  const changed = (): void => deps.changed();

  // ----------------------------------------------------------------- time
  const begin = (slot: Slot): void => {
    if (slot.leaving || paused() || slot.left <= 0 || slot.since !== null) return;
    slot.since = now();
    slot.el.style.setProperty("--pk-left", String(slot.left / slot.total));
    slot.el.style.setProperty("--pk-ms", `${Math.round(slot.left)}ms`);
    // Style is read once so the line starts from where it stood, then it runs down.
    void slot.el.getBoundingClientRect();
    slot.el.dataset["run"] = "on";
    slot.end?.();
    slot.end = own.timeout(() => dismiss(slot.source, 0), slot.left);
  };
  const pause = (slot: Slot): void => {
    if (slot.since === null) return;
    slot.end?.();
    slot.end = null;
    slot.left = Math.max(0, slot.left - (now() - slot.since));
    slot.since = null;
    slot.el.style.setProperty("--pk-left", String(slot.left / slot.total));
    slot.el.dataset["run"] = "paused";
  };
  const restart = (slot: Slot, ms: number): void => {
    slot.end?.();
    slot.end = null;
    slot.since = null;
    slot.left = slot.total = ms;
    slot.el.style.setProperty("--pk-left", "1");
    slot.el.dataset["run"] = "idle";
    begin(slot);
  };
  const setPause = (): void => {
    for (const slot of slots.values()) {
      if (paused()) pause(slot);
      else begin(slot);
    }
  };

  // ----------------------------------------------------------- the leaving
  function remove(source: string): void {
    const slot = slots.get(source);
    if (!slot) return;
    slot.end?.();
    slot.rim.reset();
    slot.el.remove();
    slots.delete(source);
    groups = dropGroup(groups, source);
    layout();
    changed();
  }

  /** A card leaves: by itself (dir 0: it rises and fades) or flicked (-1 left, 1 right). */
  function dismiss(source: string, dir: number): void {
    const slot = slots.get(source);
    if (!slot || slot.leaving) return;
    slot.end?.();
    slot.end = null;
    slot.since = null;
    slot.leaving = true;
    groups = dropGroup(groups, source);
    if (deps.reduced()) {
      // Nothing moves: it fades (CSS) and is gone.
      slot.el.dataset["leave"] = "fade";
      slot.end = own.timeout(() => remove(source), 160);
    } else {
      slot.el.dataset["leave"] = dir < 0 ? "left" : dir > 0 ? "right" : "up";
      slot.end = own.timeout(() => remove(source), LEAVE_MS);
    }
    layout();
    changed();
  }

  // ---------------------------------------------------------------- a card
  function openNote(note: Note): void {
    if (note.open.kind === "session" && deps.openDetail) deps.openDetail(note.open.id);
    else if (note.open.kind === "session") deps.ask({ type: "open-session", id: note.open.id }).then(undefined, () => {});
    else if (note.open.kind === "card") deps.ask({ type: "card-action", id: note.open.id }).then(undefined, () => {});
    else deps.openHome();
  }

  function makeSlot(group: Group): Slot {
    const mark = h("span", "pk-note-mark");
    const from = h("span", "pk-note-who");
    const count = h("span", "pk-note-count");
    const time = h("span", "pk-note-time", w.now);
    const title = h("div", "pk-note-title");
    const body = h("div", "pk-note-body");
    const close = h("button", "pk-note-x", restIcon("hide", 14));
    close.type = "button";
    close.setAttribute("aria-label", w.dismiss);
    setTip(close, w.dismiss);
    const life = h("i", "pk-note-life");
    const el = h(
      "div",
      "pk-note pk-rest-glass",
      h("i", "pk-rest-sh"),
      h("i", "pk-glass-fill"),
      mark,
      h("div", "pk-note-txt", h("div", "pk-note-hd", from, count, h("i", "pk-note-gap"), time), title, body),
      close,
      h("span", "pk-note-track", life),
    );
    el.setAttribute("role", "status");
    el.tabIndex = 0;
    el.dataset["in"] = "true";
    const slot: Slot = {
      source: group.source,
      el,
      life,
      left: 0,
      total: 1,
      since: null,
      end: null,
      leaving: false,
      rim: createRim(loop, el, () => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      }),
      draw(next) {
        const note = next.notes[next.notes.length - 1];
        if (!note) return;
        el.dataset["kind"] = note.kind;
        mark.replaceChildren(note.agentId !== undefined ? agentMark(rosetteFor(note.agentId)) : h("i", "pk-note-well", restIcon(ICON[note.kind], 16)));
        from.textContent = note.from;
        const n = next.notes.length;
        count.textContent = n > 1 ? String(n) : "";
        if (n > 1) setTip(count, fill(w.group, { n, source: next.source }), false);
        title.textContent = note.title;
        body.textContent = note.body ?? "";
        body.hidden = note.body === undefined || note.body === "";
        el.setAttribute("aria-label", `${note.from}: ${note.title}`);
      },
    };
    slot.draw(group);

    // A click opens its place; a drag sideways flicks it away.
    let x0 = 0;
    let t0 = 0;
    let dx = 0;
    let drag = false;
    own.listen(el, "pointerdown", (event) => {
      const e = event as PointerEvent;
      if ((e.target as Element | null)?.closest?.("button") || e.button !== 0) return;
      x0 = e.clientX;
      t0 = now();
      dx = 0;
      drag = true;
      el.setPointerCapture?.(e.pointerId);
      el.dataset["drag"] = "true";
    });
    own.listen(el, "pointermove", (event) => {
      if (!drag) return;
      dx = (event as PointerEvent).clientX - x0;
      el.style.setProperty("--pk-drag", `${dx}px`);
      el.style.setProperty("--pk-drag-fade", String(Math.max(0.2, 1 - Math.abs(dx) / 320)));
    });
    const release = (): void => {
      if (!drag) return;
      drag = false;
      delete el.dataset["drag"];
      el.style.removeProperty("--pk-drag");
      el.style.removeProperty("--pk-drag-fade");
      const last = groups.find((one) => one.source === slot.source)?.notes.at(-1);
      if (isFlick(dx, now() - t0)) dismiss(slot.source, Math.sign(dx));
      else if (Math.abs(dx) < CLICK_PX && last) {
        openNote(last);
        dismiss(slot.source, 0);
      }
    };
    own.listen(el, "pointerup", release);
    own.listen(el, "pointercancel", () => {
      drag = false;
      delete el.dataset["drag"];
      el.style.removeProperty("--pk-drag");
      el.style.removeProperty("--pk-drag-fade");
    });
    own.listen(close, "click", () => dismiss(slot.source, 0));
    own.listen(el, "keydown", (event) => {
      const e = event as KeyboardEvent;
      if (e.target !== el) return;
      const last = groups.find((one) => one.source === slot.source)?.notes.at(-1);
      if (e.key === "Enter" && last) {
        e.stopPropagation();
        openNote(last);
        dismiss(slot.source, 0);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.stopPropagation();
        dismiss(slot.source, 0);
      }
    });
    return slot;
  }

  /** The cards that show are the newest groups, in order; the rest are the "+N more". */
  function layout(): void {
    const { shown, more: folded } = shownGroups(groups);
    const keep = new Set(shown.map((one) => one.source));
    for (const [source, slot] of slots) {
      if (!keep.has(source) && !slot.leaving) {
        // Folded away behind the newest: out of the stack without a leave.
        slot.end?.();
        slot.rim.reset();
        slot.el.remove();
        slots.delete(source);
      }
    }
    const order: HTMLElement[] = [];
    for (const group of shown) {
      let slot = slots.get(group.source);
      if (!slot) {
        slot = makeSlot(group);
        slots.set(group.source, slot);
        restart(slot, LIFE_MS[group.notes.at(-1)?.kind ?? "finished"]);
      } else {
        slot.draw(group);
      }
      order.push(slot.el);
    }
    // A card that is leaving keeps its place until it is gone, under the new ones.
    for (const slot of slots.values()) if (slot.leaving) order.push(slot.el);
    stack.replaceChildren(...order);
    moreText.textContent = fill(w.more, { n: folded });
    more.hidden = folded === 0;
    node.dataset["empty"] = String(order.length === 0);
    deps.theme.dataset["cards"] = order.length === 0 || held ? "off" : "on";
  }

  const take = (note: Note): void => {
    if (!deps.mayShow()) return;
    const source = note.source;
    const old = slots.get(source);
    // A card that is still leaving is gone now: the new note starts a card of its own.
    if (old?.leaving) {
      old.end?.();
      old.rim.reset();
      old.el.remove();
      slots.delete(source);
    }
    const had = slots.get(source);
    groups = addNote(groups, note);
    layout();
    const slot = slots.get(source);
    if (slot && had && !had.leaving) {
      // The same source: its card shows the newest, its time starts again, and it nods.
      restart(slot, LIFE_MS[note.kind]);
      slot.el.dataset["nod"] = slot.el.dataset["nod"] === "a" ? "b" : "a";
    } else if (slot && slot.el.dataset["in"] === "true" && !held) {
      // One sound for a burst: the first card of a quick run plays it.
      if (soundAt === null || now() - soundAt > 600) cue("toast");
      soundAt = now();
    }
    changed();
  };
  let soundAt: number | null = null;

  own.listen(node, "pointerenter", () => {
    hovered = true;
    setPause();
  });
  own.listen(node, "pointerleave", () => {
    hovered = false;
    setPause();
  });
  own.listen(node, "focusin", () => {
    focused = true;
    setPause();
  });
  own.listen(node, "focusout", () => {
    focused = false;
    setPause();
  });
  own.listen(more, "click", () => deps.openHome());
  own.add(() => {
    for (const slot of slots.values()) slot.end?.();
    slots.clear();
    delete deps.theme.dataset["cards"];
    node.remove();
  });

  const approve = (): void => {
    const next = !deps.mayShow();
    if (next === held) return;
    held = next;
    node.dataset["held"] = String(held);
    deps.theme.dataset["cards"] = stack.children.length === 0 || held ? "off" : "on";
    setPause();
    changed();
  };

  return {
    node,
    update(snap) {
      const found = notesBetween(before, snap, {
        timerDone: (name) => fill(w.timerDone, { name }),
        timers: w.timers,
        agents: w.agents,
      });
      before = snap;
      for (const note of found) take(note);
    },
    push: take,
    sync: approve,
    areas: () => (held ? [] : [...slots.values()].filter((slot) => !slot.leaving).map((slot) => slot.el).concat(more.hidden ? [] : [more])),
    dev: {
      shown: () => stack.children.length,
      more: () => (more.hidden ? 0 : Number(/\d+/.exec(moreText.textContent ?? "")?.[0] ?? 0)),
      held: () => held,
      groups: () => groups,
      clear() {
        for (const slot of [...slots.values()]) {
          slot.end?.();
          slot.el.remove();
        }
        slots.clear();
        groups = [];
        layout();
        changed();
      },
    },
  };
}

