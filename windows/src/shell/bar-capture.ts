// The capture card of the bar: the screenshot the user just took, under the
// resting bar, with its size and Paste, Copy, Ask, Draw on it and a close
// button. It draws `shelf.taken` (a preview, never a file) and asks the
// `capture-*` asks; nothing is pasted, copied or sent without a click. A fresh
// card ignores clicks for a moment: it comes up under a cursor busy elsewhere.

import type { AskResult, Snapshot, ThemeHost } from "../contract/index";
import { h } from "./bar-dom";
import type { Disposer } from "./dispose";
import { createLoop } from "./loop";
import { restIcon } from "./rest-icons";
import { createRim } from "./rim";
import { setTip } from "./tip";
import type { Words } from "./words";

/** A fresh card ignores clicks this long. */
export const CLICK_GUARD_MS = 600;
/** How long "Copied" stands in for the size. */
export const COPIED_MS = 1500;

/** Only a PNG or JPEG data URL is ever shown. */
const isPicture = (thumb: string): boolean => /^data:image\/(png|jpeg);base64,/.test(thumb);

export interface CaptureDeps {
  readonly own: Disposer;
  readonly snapshot: () => Snapshot;
  readonly ask: ThemeHost["ask"];
  readonly words: Words["capture"];
  readonly now: () => number;
  /** A new screenshot came: Koro is glad. */
  readonly landed: () => void;
  /** Ask put it on the shelf: the caret goes in the box. */
  readonly asked: () => void;
  /** It was shown or hidden: the press areas change. */
  readonly changed: () => void;
  /** Motion is reduced: the rim stays unlit. */
  readonly reduced: () => boolean;
}

export interface CaptureView {
  readonly node: HTMLElement;
  /** Draws what the snapshot says. */
  refresh(): void;
  shown(): boolean;
  /** Esc: throws the screenshot away; false when there is none. */
  close(): boolean;
  /** The mouse at `p` (page px), or gone: the rim lights nearest it, as the bar's does. */
  pointer(p: { readonly x: number; readonly y: number } | null): void;
}

export function buildCapture(deps: CaptureDeps): CaptureView {
  const words = deps.words;
  const node = h("div", "pk-cap");
  node.setAttribute("role", "group");
  node.setAttribute("aria-label", words.pictureLabel);
  node.dataset["on"] = "false";
  let shownId: string | null = null;
  let shownAt = 0;
  let part = deps.own.child();
  // The light on the card's rim follows the mouse, as on the bar.
  const loop = createLoop({ own: deps.own, reduced: deps.reduced });
  const rim = createRim(loop, node, () => {
    const r = node.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });

  const ask = (request: Parameters<ThemeHost["ask"]>[0]): Promise<AskResult> => deps.ask(request).catch((): AskResult => ({ ok: false, reason: "" }));

  const draw = (taken: NonNullable<Snapshot["shelf"]["taken"]>): void => {
    part.dispose();
    part = deps.own.child();
    const scope = part;
    const sizeText = words.size(taken.width, taken.height);
    const size = h("span", "pk-cap-size", sizeText);
    const status = h("span", "pk-cap-status");
    status.setAttribute("role", "status");
    let unCopied: (() => void) | null = null;
    const press = <T extends HTMLElement>(control: T, run: () => void): T => {
      scope.listen(control, "click", (event) => {
        event.stopPropagation();
        if (deps.now() - shownAt < CLICK_GUARD_MS) return;
        run();
      });
      return control;
    };
    const say = (result: AskResult): void => {
      status.textContent = result.ok ? "" : result.reason;
    };
    const button = (label: string, primary: boolean, run: () => void): HTMLButtonElement => {
      const one = h("button", "pk-cap-btn", label);
      one.type = "button";
      if (primary) one.dataset["kind"] = "primary";
      return press(one, run);
    };

    const pic = h("div", "pk-cap-pic");
    if (isPicture(taken.thumb)) {
      const image = h("img", "pk-cap-img");
      image.alt = "";
      image.src = taken.thumb;
      pic.append(image);
    }
    const buttons = h(
      "div",
      "pk-cap-buttons",
      button(words.paste, true, () => void ask({ type: "capture-paste" }).then(say)),
      button(words.copy, false, () =>
        void ask({ type: "capture-copy" }).then((result) => {
          say(result);
          if (!result.ok) return;
          unCopied?.();
          size.textContent = words.copied;
          unCopied = scope.timeout(() => {
            unCopied = null;
            size.textContent = sizeText;
          }, COPIED_MS);
        }),
      ),
      button(words.ask, false, () =>
        void ask({ type: "capture-ask" }).then((result) => {
          say(result);
          if (result.ok) deps.asked();
        }),
      ),
      button(words.draw, false, () => void ask({ type: "capture-draw" }).then(say)),
    );
    const close = press(h("button", "pk-cap-close", restIcon("x", 14)), () => void ask({ type: "capture-close" }).then(say));
    close.type = "button";
    setTip(close, words.close);
    node.replaceChildren(pic, h("div", "pk-cap-side", size, buttons, status), close);
  };

  const refresh = (): void => {
    const taken = deps.snapshot().shelf.taken;
    if (taken === undefined) {
      if (shownId === null) return;
      shownId = null;
      part.dispose();
      part = deps.own.child();
      node.dataset["on"] = "false";
      rim.reset();
      node.replaceChildren();
      deps.changed();
      return;
    }
    if (taken.id === shownId) return;
    shownId = taken.id;
    shownAt = deps.now();
    draw(taken);
    node.dataset["on"] = "true";
    deps.landed();
    deps.changed();
  };

  return {
    node,
    refresh,
    shown: () => shownId !== null,
    pointer(p) {
      if (p !== null && shownId !== null && !deps.reduced()) rim.aim(p);
      else rim.release();
    },
    close() {
      if (shownId === null) return false;
      void ask({ type: "capture-close" });
      return true;
    },
  };
}
