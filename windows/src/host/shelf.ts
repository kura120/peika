// The shelf: files the user dropped on the theme, as Koro's own copies in its
// inbox. A drop on the page is told to the host by the app (the paths the
// system handed over, once each); `shelf-take-drop` copies them. An item keeps
// its inbox path here and only here: the snapshot has its name, never a path.
// Removing an item takes it off at once; Koro's copy, never the original, is
// deleted UNDO_MS later unless `shelf-undo-remove` put it back. Opening one asks
// the app, which opens the copy or shows a program in its folder. One item at a
// time can be held for the user's next words, and goes with them to the chat.
// A screenshot the user takes waits on the capture card (`taken`, its preview
// only) until it is pasted, copied, drawn on, asked about (it then joins the
// shelf, held for the next words) or thrown away. In Quiet it is not kept.

import { MAX_NAME, MAX_SHELF, live, no, outside, unavailable, yes, type Ask, type AskResult, type ShelfItem, type ShelfState } from "../contract/index";
import { deepFreeze } from "./freeze";
import type { DroppedCopy, ShelfPort, Shot } from "./port";

/** How long the paths of a drop wait for the ask that takes them, ms: the page asks at once, the paths come a moment after. */
export const DROP_KEEP_MS = 4000;
/** How long a removed item can be put back before Koro's copy is deleted, ms. */
export const UNDO_MS = 5000;

const PICTURES = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "heic", "svg", "ico", "tif", "tiff", "avif"]);

/** A file's name from its path, on either kind of separator. */
export const nameOf = (path: string): string => path.split(/[\\/]/).filter((part) => part !== "").at(-1) ?? "";

const kindOf = (name: string): ShelfItem["kind"] => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && PICTURES.has(name.slice(dot + 1).toLowerCase()) ? "picture" : "file";
};

const cutName = (name: string): string => (name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}…` : name);

const refuse = (reason: string): AskResult => ({ ok: false, reason });

/** Not held any more. */
const unheld = (one: { readonly item: ShelfItem; readonly path: string }): { readonly item: ShelfItem; readonly path: string } =>
  one.item.heldFor === null ? one : { item: { ...one.item, heldFor: null }, path: one.path };

/** What goes with the next words: Koro's copy. */
export interface HeldFile {
  readonly name: string;
  readonly path: string;
}

export interface HostShelf {
  state(): ShelfState;
  /** An ask about the shelf, done; null when it is not one. */
  ask(ask: Ask): Promise<AskResult | null>;
  /** The item held for the next words, if any. */
  held(): HeldFile | null;
  /** The next words went: the hold ends. */
  sent(): void;
  dispose(): void;
}

interface Kept {
  readonly item: ShelfItem;
  readonly path: string;
}

export function hostShelf(port: ShelfPort, now: () => number, tell: (shelf: ShelfState) => void, quiet: () => boolean = () => false): HostShelf {
  let kept: Kept[] = [];
  let following = false;
  let disposed = false;
  let stopDrops: (() => void) | null = null;
  let count = 0;
  /** The paths of the last drop, not taken yet. */
  let dropped: { readonly paths: readonly string[]; readonly at: number } | null = null;
  /** A take that waits for its paths. */
  let waiting: ((paths: readonly string[] | null) => void) | null = null;
  let waitTimer: ReturnType<typeof setTimeout> | null = null;
  /** The item just removed, its place, and when its copy goes. */
  let removed: { readonly one: Kept; readonly at: number; readonly until: number } | null = null;
  let undoTimer: ReturnType<typeof setTimeout> | null = null;
  /** The screenshot on the card, and its id for the theme. */
  let shot: { readonly shot: Shot; readonly id: string } | null = null;
  let shots = 0;
  let stopShots: (() => void) | null = null;

  const state = (): ShelfState => {
    const taken = shot === null ? {} : { taken: { id: shot.id, width: shot.shot.width, height: shot.shot.height, thumb: shot.shot.thumb } };
    return deepFreeze(
      following
        ? {
            feed: live,
            items: kept.map((one) => one.item),
            room: Math.max(0, MAX_SHELF - kept.length),
            ...(removed === null ? {} : { undo: { name: removed.one.item.name, until: removed.until } }),
            ...taken,
          }
        : { feed: unavailable("Dropping a file works in the app."), items: [], room: 0, ...taken },
    );
  };
  const changed = (): void => {
    if (!disposed) tell(state());
  };

  const endWait = (paths: readonly string[] | null): void => {
    if (waitTimer !== null) clearTimeout(waitTimer);
    waitTimer = null;
    const then = waiting;
    waiting = null;
    then?.(paths);
  };

  void port
    .drops((paths) => {
      if (disposed) return;
      if (waiting !== null) endWait(paths);
      else dropped = { paths, at: now() };
    })
    .then(
      (stop) => {
        if (disposed) stop();
        else {
          stopDrops = stop;
          following = true;
          changed();
        }
      },
      () => {
        // No drops to follow: the shelf stays unavailable, and says so.
      },
    );

  /** A copy in the inbox, as a shelf item. */
  const adopt = (copy: DroppedCopy, from: ShelfItem["from"]): ShelfItem => {
    const name = cutName(copy.name !== "" ? copy.name : nameOf(copy.path));
    return {
      id: `shelf-${++count}`,
      name: outside(name),
      kind: kindOf(name),
      from,
      at: now(),
      bytes: Number.isFinite(copy.size) && copy.size >= 0 ? copy.size : null,
      heldFor: null,
      send: yes,
      dragOut: no("Dragging a file out of the shelf is not built yet."),
    };
  };

  const captures = port.captures;
  /** Lets go of the screenshot on the card; its temp file goes unless `keepFile`. */
  const dropShot = (keepFile = false): Shot | null => {
    const was = shot?.shot ?? null;
    shot = null;
    if (was !== null && !keepFile) void captures?.discard(was.path).catch(() => {});
    return was;
  };
  if (captures !== undefined) {
    void captures
      .taken((next) => {
        if (disposed) return;
        // In Quiet nothing is shown, and the picture is not kept either.
        if (quiet()) {
          void captures.discard(next.path).catch(() => {});
          return;
        }
        // A new one replaces the one on the card.
        if (shot !== null && shot.shot.path !== next.path) dropShot();
        shot = { shot: next, id: `shot-${++shots}` };
        changed();
      })
      .then(
        (stop) => {
          if (disposed) stop();
          else stopShots = stop;
        },
        () => {
          // No screenshots to follow: there is no card.
        },
      );
  }

  /** A reason from the app, or ours. */
  const why = (err: unknown, ours: string): string => (typeof err === "string" && err !== "" ? err.slice(0, 200) : ours);

  const onCard = async (ask: "capture-paste" | "capture-copy" | "capture-ask" | "capture-draw" | "capture-close"): Promise<AskResult> => {
    if (captures === undefined) return refuse("Screenshots work in the app.");
    const now = shot?.shot;
    if (now === undefined) return refuse("There is no screenshot on the card.");
    switch (ask) {
      case "capture-close":
        dropShot();
        changed();
        return { ok: true };
      case "capture-copy":
        try {
          await captures.copy(now.path);
          return { ok: true };
        } catch (err) {
          return refuse(why(err, "Koro could not copy the screenshot."));
        }
      case "capture-draw":
        try {
          await captures.draw(now.path);
          return { ok: true };
        } catch (err) {
          return refuse(why(err, "Koro could not open the screenshot."));
        }
      case "capture-paste": {
        // The card goes at once; the paste is asked for, then the file is done with.
        dropShot(true);
        changed();
        try {
          await captures.paste(now.path);
          return { ok: true };
        } catch (err) {
          return refuse(why(err, "Koro could not paste the screenshot."));
        } finally {
          void captures.discard(now.path).catch(() => {});
        }
      }
      case "capture-ask": {
        if (kept.length >= MAX_SHELF) return refuse("The shelf is full. Remove something first.");
        let copy: DroppedCopy;
        try {
          copy = await captures.keep(now.path);
        } catch (err) {
          return refuse(why(err, "Koro could not keep the screenshot."));
        }
        if (disposed) return refuse("Koro closed.");
        // keep() moved it into the inbox: the temp file is already gone.
        if (shot?.shot.path === now.path) dropShot(true);
        const item = adopt(copy, "captured");
        kept = [{ item: { ...item, heldFor: "next-words" }, path: copy.path }, ...kept.map(unheld)];
        changed();
        return { ok: true };
      }
    }
  };

  /** The paths of a drop: the last one if it is recent, else the next one, for a short time. */
  const pathsOfDrop = (): Promise<readonly string[] | null> => {
    const last = dropped;
    dropped = null;
    if (last !== null && now() - last.at <= DROP_KEEP_MS) return Promise.resolve(last.paths);
    endWait(null);
    return new Promise((resolve) => {
      waiting = resolve;
      // The one timer of the shelf, and only while a drop is on its way.
      waitTimer = setTimeout(() => endWait(null), DROP_KEEP_MS);
    });
  };

  const take = async (): Promise<AskResult> => {
    if (!following) return refuse("Dropping a file works in the app.");
    if (kept.length >= MAX_SHELF) return refuse("The shelf is full. Remove something first.");
    const paths = await pathsOfDrop();
    if (disposed) return refuse("Koro closed.");
    if (paths === null || paths.length === 0) return refuse("Nothing came with the drop. Try dropping the file again.");
    let added = 0;
    let why = "";
    for (const path of paths) {
      if (kept.length >= MAX_SHELF) {
        why = "The shelf is full. Remove something first.";
        break;
      }
      try {
        const copy = await port.take(path);
        if (disposed) return refuse("Koro closed.");
        // Newest first.
        kept = [{ item: adopt(copy, "dropped"), path: copy.path }, ...kept];
        added += 1;
      } catch (err) {
        why = typeof err === "string" && err !== "" ? err.slice(0, 200) : "Koro could not copy this file.";
      }
    }
    if (added > 0) changed();
    return added > 0 ? { ok: true } : refuse(why || "Koro could not copy this file.");
  };

  const find = (id: string): Kept | undefined => kept.find((one) => one.item.id === id);

  /** Deletes the copy of the item removed last; it can no longer be put back. */
  const forget = (): void => {
    if (undoTimer !== null) clearTimeout(undoTimer);
    undoTimer = null;
    const gone = removed;
    removed = null;
    if (gone === null) return;
    // Off the shelf all the same if this fails; the inbox is swept after a week.
    void port.remove(gone.one.path).catch(() => {});
  };

  const remove = (id: string): AskResult => {
    const one = find(id);
    if (one === undefined) return refuse("That is not on the shelf any more.");
    // One can be put back: the one removed before goes for good now.
    forget();
    const at = kept.indexOf(one);
    kept = kept.filter((other) => other !== one);
    const held = one.item.heldFor === null ? one : { item: { ...one.item, heldFor: null }, path: one.path };
    removed = { one: held, at, until: now() + UNDO_MS };
    // The one timer for it, and only while it can be put back.
    undoTimer = setTimeout(() => {
      undoTimer = null;
      forget();
      changed();
    }, UNDO_MS);
    changed();
    return { ok: true };
  };

  const undo = (): AskResult => {
    const back = removed;
    if (back === null) return refuse("There is nothing to put back.");
    if (kept.length >= MAX_SHELF) return refuse("The shelf is full. Remove something first.");
    if (undoTimer !== null) clearTimeout(undoTimer);
    undoTimer = null;
    removed = null;
    kept = [...kept.slice(0, back.at), back.one, ...kept.slice(back.at)];
    changed();
    return { ok: true };
  };

  const open = async (id: string): Promise<AskResult> => {
    const one = find(id);
    if (one === undefined) return refuse("That is not on the shelf any more.");
    try {
      await port.open(one.path);
      return { ok: true };
    } catch (err) {
      return refuse(typeof err === "string" && err !== "" ? err.slice(0, 200) : "Koro could not open this file.");
    }
  };

  const hold = (id: string, to: Extract<Ask, { type: "shelf-send" }>["to"]): AskResult => {
    const one = find(id);
    if (one === undefined) return refuse("That is not on the shelf any more.");
    if (to.kind !== "next-words") return refuse("Sending a file to a model or a session is not built yet.");
    // One at a time: the chat takes one file with its words.
    kept = kept.map((other) => {
      const heldFor = other === one ? ("next-words" as const) : null;
      return other.item.heldFor === heldFor ? other : { item: { ...other.item, heldFor }, path: other.path };
    });
    changed();
    return { ok: true };
  };

  return {
    state,
    async ask(ask) {
      if (disposed) return null;
      switch (ask.type) {
        case "shelf-take-drop":
          return take();
        case "shelf-remove":
          return remove(ask.id);
        case "shelf-undo-remove":
          return undo();
        case "shelf-open":
          return open(ask.id);
        case "shelf-send":
          return hold(ask.id, ask.to);
        case "capture-paste":
        case "capture-copy":
        case "capture-ask":
        case "capture-draw":
        case "capture-close":
          return onCard(ask.type);
        case "shelf-drag-out":
          return find(ask.id) === undefined ? refuse("That is not on the shelf any more.") : refuse("Dragging a file out of the shelf is not built yet.");
        default:
          return null;
      }
    },
    held() {
      const one = kept.find((other) => other.item.heldFor === "next-words");
      return one === undefined ? null : { name: one.item.name.text, path: one.path };
    },
    sent() {
      if (!kept.some((one) => one.item.heldFor !== null)) return;
      kept = kept.map((one) => (one.item.heldFor === null ? one : { item: { ...one.item, heldFor: null }, path: one.path }));
      changed();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      endWait(null);
      // Koro is closing: nothing can be put back any more, and the screenshot goes.
      forget();
      dropShot();
      const stopTaking = stopShots;
      stopShots = null;
      try {
        stopTaking?.();
      } catch {
        // Already gone.
      }
      dropped = null;
      const stop = stopDrops;
      stopDrops = null;
      try {
        stop?.();
      } catch {
        // Already gone.
      }
    },
  };
}
