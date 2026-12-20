// Needs you (the prototype's 620 by 56 bar): something waits for an answer.
// It is put into the one frame (bar-rest.ts), which widens for it. The orb turns amber, the edge is warm, it says who asks and what, a
// "Review" button opens Peika's own request window, and "N more waiting" shows
// under it. With two or more, ‹ 1 of 2 › goes round them. Nothing here answers
// a request: no button allows, denies or sends, and Enter only opens the window
// (it is never an answer). The window is not this view's: the host's page opens
// it through `onReview`; without that there is no Review button.

import type { RequestInfo, Snapshot } from "../contract/index";
import { h, type BarWords } from "./bar-dom";
import { cue } from "./cues";
import type { Disposer } from "./dispose";
import { fill } from "./locale";
import type { OrbSet } from "./orb";
import { key as keyCap } from "./glass-parts";
import { restIcon } from "./rest-icons";
import { setTip } from "./tip";

export interface NeedsDeps {
  readonly own: Disposer;
  readonly words: BarWords;
  readonly orbs: OrbSet;
  readonly theme: HTMLElement;
  readonly snapshot: () => Snapshot;
  /** The user asked to look at one request: Peika's request window opens on it. Without this there is no Review button. */
  readonly onReview?: ((id: string) => void) | undefined;
  /** Whether the bar is where Needs you may show (at rest, no voice box, no Home). */
  readonly atRest: () => boolean;
  /** The view changed: geometry and press areas are measured again. */
  readonly changed: () => void;
  readonly rtl: boolean;
}

export interface NeedsView {
  /** What the frame holds while it shows: who asks, what, and Review. */
  readonly node: HTMLElement;
  /** The line under the frame. */
  readonly stage: HTMLElement;
  /** Whether a request waits (what the snapshot says), whether or not it shows now. */
  waiting(): boolean;
  /** Reads the snapshot again. */
  refresh(): void;
  /** Shows or hides the stage as `on`; the edge and the breath follow. */
  show(on: boolean): void;
  shown(): boolean;
  /** What takes the pointer, for the press areas. */
  areas(): HTMLElement[];
  /** A key of the page: Enter opens the window, the arrows go round. True when it was taken. */
  key(event: KeyboardEvent): boolean;
  /** Goes round the queue: -1 the one before, 1 the next. */
  step(by: number): void;
  /** The request on show, or null. */
  current(): RequestInfo | null;
}

const typing = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  return el !== null && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "BUTTON" || el.tagName === "A" || el.isContentEditable === true);
};

export function buildNeeds(deps: NeedsDeps): NeedsView {
  const { own, words, orbs, theme } = deps;
  const w = words.needs;

  // Before the orb: with motion on, making one asks at once which orbs are on show.
  let shown = false;
  const orb = orbs.orb(30, () => shown, "needs", true);
  const dot = h("span", "pk-needs-dot", orb.node);
  const title = h("div", "pk-needs-title");
  const where = h("div", "pk-needs-where");
  const text = h("div", "pk-needs-text", title, where);
  const prev = h("button", "pk-needs-ib", restIcon("chevron", 14));
  prev.type = "button";
  prev.classList.add("pk-needs-prev");
  setTip(prev, w.before);
  const next = h("button", "pk-needs-ib pk-needs-next", restIcon("chevron", 14));
  next.type = "button";
  setTip(next, w.next);
  const count = h("span", "pk-needs-count");
  const queue = h("div", "pk-needs-queue", prev, count, next);
  const review = h("button", "pk-needs-review", h("span", "pk-needs-review-text", w.review), keyCap("Enter"));
  review.type = "button";
  const bar = h("div", "pk-needs", dot, text, queue, review);
  bar.setAttribute("role", "group");
  bar.dataset["on"] = "false";
  const morePill = h("button", "pk-needs-more pk-rest-glass", h("i", "pk-glass-fill"));
  morePill.type = "button";
  const moreText = h("span", "pk-needs-more-text");
  const moreDot = h("i", "pk-needs-more-dot");
  const moreNext = h("span", "pk-needs-more-next");
  morePill.append(moreText, moreDot, moreNext);
  setTip(morePill, w.next);
  const stage = h("div", "pk-needs-stage", morePill);
  stage.hidden = true;

  let at = 0;
  let list: readonly RequestInfo[] = [];
  const hasReview = deps.onReview !== undefined;
  review.hidden = !hasReview;

  const reads = (): readonly RequestInfo[] => {
    const snap = deps.snapshot();
    return snap.requests;
  };
  const current = (): RequestInfo | null => list[Math.min(at, list.length - 1)] ?? null;

  const draw = (): void => {
    list = reads();
    if (at >= list.length) at = Math.max(0, list.length - 1);
    const one = current();
    if (one === null) return;
    const snap = deps.snapshot();
    const session = snap.sessions.find((row) => row.id === one.sessionId);
    title.textContent = one.summary;
    where.textContent = session?.title ?? one.from;
    bar.setAttribute("aria-label", `${words.needsYou}: ${one.summary}`);
    const many = list.length > 1;
    queue.hidden = !many;
    count.textContent = many ? fill(w.of, { n: at + 1, total: list.length }) : "";
    // While Peika's own window is up under the bar, the pill would sit on it: the window has the queue.
    const room = snap.requestRoom;
    morePill.hidden = !many || (room.feed.state === "live" && room.shown);
    if (many) {
      const others = list.length - 1;
      moreText.textContent = others === 1 ? w.moreOne : fill(w.more, { n: others });
      moreNext.textContent = list[(at + 1) % list.length]?.summary ?? "";
    }
    bar.dataset["many"] = String(many);
    bar.dataset["review"] = String(hasReview);
    // In a right-to-left page the arrows point the way the queue goes.
    prev.dataset["dir"] = deps.rtl ? "next" : "prev";
    next.dataset["dir"] = deps.rtl ? "prev" : "next";
  };

  // Each step slides the new words in; two names in turn so the same one never has to restart.
  let swap = false;
  const step = (by: number): void => {
    if (list.length < 2) return;
    at = (at + by + list.length) % list.length;
    draw();
    swap = !swap;
    for (const el of [text, moreNext]) el.dataset["swap"] = swap ? "a" : "b";
    deps.changed();
  };
  const openIt = (): void => {
    const one = current();
    if (one !== null && deps.onReview !== undefined) {
      cue("open");
      deps.onReview(one.id);
    }
  };

  own.listen(review, "click", openIt);
  // In a right-to-left page the "before" arrow is on the right.
  own.listen(prev, "click", () => step(deps.rtl ? 1 : -1));
  own.listen(next, "click", () => step(deps.rtl ? -1 : 1));
  own.listen(morePill, "click", () => step(1));
  own.add(() => {
    orb.remove();
    bar.remove();
    stage.remove();
  });

  return {
    node: bar,
    stage,
    waiting: () => reads().length > 0,
    refresh() {
      draw();
    },
    show(on) {
      if (on === shown) return;
      shown = on;
      stage.hidden = !on;
      bar.dataset["on"] = String(on);
      if (on) {
        draw();
        cue("needs");
        // The glow breathes four times, then stays (moments.css).
        bar.dataset["breathe"] = "on";
      } else {
        delete bar.dataset["breathe"];
      }
    },
    shown: () => shown,
    areas: () => (shown ? [bar, ...(morePill.hidden ? [] : [morePill])] : []),
    key(e) {
      if (!shown || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || !deps.atRest()) return false;
      const target = e.target as Node | null;
      if (!target || !(theme.contains(target) || target === document.body)) return false;
      if (typing(e.target)) return false;
      // Enter opens the window and nothing more: the answer is a click in that window.
      if (e.key === "Enter" && hasReview) {
        openIt();
        return true;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        step((e.key === "ArrowRight") !== deps.rtl ? 1 : -1);
        return true;
      }
      return false;
    },
    step,
    current,
  };
}
