// The capture card of the plain theme: the picture the user just took, its
// size, the dot, four buttons and a close button. It draws plain data and
// calls plain callbacks; the contract has nothing about pictures yet.

import { el, sizedDot } from "./closed";
import { button, iconButton } from "./controls";
import { Disposer } from "./dispose";
import { CAPTURE_TEXT } from "./capture-text";

export interface CaptureActions {
  onPaste(): void;
  onCopy(): void;
  onAsk(): void;
  onDraw(): void;
  onClose(): void;
}

export interface CapturePicture {
  width: number;
  height: number;
  thumb: string;
}

export interface CaptureCard {
  node: HTMLElement;
  show(picture: CapturePicture | null): void;
  dispose(): void;
}

/** A fresh card ignores clicks this long: it pops up under a cursor busy elsewhere. */
const CLICK_GUARD_MS = 600;
/** How long "Copied" stands in for the size. */
const COPIED_MS = 1500;

/** Only a picture sent as a PNG or JPEG data URL is ever shown. */
const isPicture = (thumb: string): boolean =>
  thumb.startsWith("data:image/png;base64,") || thumb.startsWith("data:image/jpeg;base64,");

export function drawCaptureCard(actions: CaptureActions, clock: () => number = () => performance.now()): CaptureCard {
  const owner = new Disposer();
  const node = el("div", "pk-capture-card pk-text");
  node.setAttribute("role", "group");
  node.setAttribute("aria-label", CAPTURE_TEXT.pictureLabel);

  let part = owner.child();
  let shownKey: string | null = null;
  let shownAt = 0;
  let cancelCopied: (() => void) | undefined;

  function show(picture: CapturePicture | null): void {
    if (picture === null) {
      part.dispose();
      part = owner.child();
      cancelCopied = undefined;
      shownKey = null;
      node.classList.remove("is-on");
      node.replaceChildren();
      return;
    }
    const key = `${picture.width}x${picture.height}:${picture.thumb}`;
    if (key === shownKey) return;
    shownKey = key;
    shownAt = clock();
    part.dispose();
    part = owner.child();
    cancelCopied = undefined;
    const scope = part;

    const guarded = (run: () => void) => (): void => {
      if (clock() - shownAt < CLICK_GUARD_MS) return;
      run();
    };
    const press = <T extends HTMLElement>(control: T, run: () => void): T => {
      scope.listen(control, "click", guarded(run));
      return control;
    };

    const size = el("div", "pk-capture-size", CAPTURE_TEXT.size(picture.width, picture.height));
    const copy = (): void => {
      actions.onCopy();
      cancelCopied?.();
      size.textContent = CAPTURE_TEXT.copied;
      cancelCopied = scope.timeout(() => {
        cancelCopied = undefined;
        size.textContent = CAPTURE_TEXT.size(picture.width, picture.height);
      }, COPIED_MS);
    };

    const frame = el("div", "pk-capture-pic");
    if (isPicture(picture.thumb)) {
      const image = el("img", "pk-capture-img");
      image.alt = "";
      image.src = picture.thumb;
      frame.append(image);
    }

    const dotBox = el("span", "pk-capture-dot");
    dotBox.append(sizedDot("resting", 10));
    const head = el("div", "pk-capture-head");
    head.append(dotBox, size);

    const buttons = el("div", "pk-capture-buttons");
    buttons.append(
      press(button(CAPTURE_TEXT.paste, { kind: "primary" }), actions.onPaste),
      press(button(CAPTURE_TEXT.copy), copy),
      press(button(CAPTURE_TEXT.ask), actions.onAsk),
      press(button(CAPTURE_TEXT.draw), actions.onDraw),
    );
    const side = el("div", "pk-capture-side");
    side.append(head, buttons);

    const close = press(iconButton("x", CAPTURE_TEXT.close), actions.onClose);
    close.classList.add("pk-capture-close");

    node.replaceChildren(frame, side, close);
    node.classList.add("is-on");
  }

  return { node, show, dispose: () => owner.dispose() };
}
