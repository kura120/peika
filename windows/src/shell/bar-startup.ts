// The start-up: what Koro does when the app launches, as the prototype has it
// (dev/proto/startup.ts), with Koro in the orb's part. About 2.3 s, never in
// the way: a press or a key jumps to the end (and still does what it does).
//
//   0 ms      the bar is empty; Koro is down behind where it will be
//   150 ms    he rises over the edge (dog.ts, RISE_MS)
//   450 ms    the glass forms round his place, a bubble, and from 500 ms draws
//             itself out to the bar's full width (to 1250 ms); a light runs
//             along the rim ahead of the growing right end, then fades
//   1100 ms   a greeting for the time of day rises into the box
//   1900 ms   it goes, and the box's own words come back
//   2300 ms   the resting bar
//
// Reduced motion: nothing moves. The glass fades in at its full width and the
// greeting fades in and out.
//
// The bar's box stays the resting bar's throughout (its press area does not
// change): what grows is a clip on the glass inside it (bar-rest.css,
// [data-boot]). One `want` of the bar's frame loop draws it, and stops at the end.

import { h } from "./bar-dom";
import { easeInOut, easeOut, easeOut4, seg, type Loop } from "./loop";

export interface StartupParts {
  readonly loop: Loop;
  /** The resting bar (.pk-rest-bar). */
  readonly tab: HTMLElement;
  /** The greeting: the words for this time of day. */
  readonly words: string;
  /** Koro may rise now. */
  readonly rise: () => void;
  /** The start-up is over (played out or skipped). */
  readonly end: () => void;
  readonly listen: (target: EventTarget, type: string, handler: (event: Event) => void, options?: AddEventListenerOptions) => () => void;
  /** Tests: the bar's width and height when the page has no layout. */
  readonly size?: () => readonly [number, number];
}

export interface Startup {
  /** Jumps to the end. */
  finish(): void;
  /** Whether it is still playing. */
  playing(): boolean;
}

/** When Koro rises, and the whole length with one greeting. */
export const RISE_AT = 150;
export const STARTUP_MS = 2300;

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

export function playStartup(p: StartupParts): Startup {
  const { tab, loop } = p;
  const R = loop.reduced();
  const greet = h("span", "pk-rest-greet");
  greet.setAttribute("aria-hidden", "true");
  greet.textContent = p.words;
  tab.append(greet);
  tab.dataset["boot"] = "true";

  const G0 = R ? 350 : 1100;
  const OUT = G0 + 800;
  const END = OUT + (R ? 300 : 400);
  let risen = false;
  let over = false;

  const set = (name: string, value: string): void => tab.style.setProperty(name, value);

  const frame = (t: number): void => {
    const size = p.size?.() ?? [tab.offsetWidth, tab.offsetHeight];
    const W = size[0] > 0 ? size[0] : 500;
    const H = size[1] > 0 ? size[1] : 52;
    // Never in the first frame, drawn while the bar is still being built.
    if (!risen && t > 0 && (R || t >= RISE_AT)) {
      risen = true;
      p.rise();
    }
    let w = W;
    let glass: number;
    if (R) glass = easeInOut(seg(t, 0, 450));
    else {
      w = lerp(H, W, easeOut4(seg(t, 500, 1250)));
      glass = easeOut(seg(t, 450, 800));
      // The light runs at the right end as it grows, then fades there.
      const la = easeOut(seg(t, 550, 750)) * (1 - easeInOut(seg(t, 1150, 1600)));
      if (la > 0.001) tab.dataset["lit"] = "true";
      else delete tab.dataset["lit"];
      set("--mx", `${((W + w) / 2 - 6).toFixed(1)}px`);
      set("--my", `${(H / 2).toFixed(1)}px`);
      set("--la", (0.95 * la).toFixed(3));
    }
    set("--pk-bl", `${((W - w) / 2).toFixed(2)}px`);
    set("--pk-ba", glass.toFixed(3));

    // The greeting: in from below, blurred, then up and out.
    const a = seg(t, G0, G0 + 300);
    const b = seg(t, OUT, OUT + (R ? 250 : 220));
    greet.style.setProperty("--pk-go", (t < G0 ? 0 : easeOut(a) * (1 - b)).toFixed(3));
    if (!R) {
      greet.style.setProperty("--pk-gy", `${(5 * (1 - easeOut(a)) - 3 * b).toFixed(2)}px`);
      greet.style.setProperty("--pk-gb", `${(4 * (1 - easeOut(a)) + 2 * b).toFixed(2)}px`);
    }
    // The box's own words come as the greeting goes.
    set("--pk-bp", easeOut(seg(t, OUT + 100, OUT + (R ? 350 : 380))).toFixed(3));
  };

  const offs: (() => void)[] = [];
  let stop: () => void = () => undefined;
  const finish = (): void => {
    if (over) return;
    over = true;
    stop();
    for (const off of offs) off();
    for (const name of ["--pk-bl", "--pk-ba", "--pk-bp", "--mx", "--my", "--la"]) tab.style.removeProperty(name);
    delete tab.dataset["boot"];
    delete tab.dataset["lit"];
    greet.remove();
    if (!risen) {
      risen = true;
      p.rise();
    }
    p.end();
  };

  frame(0);
  let t0 = -1;
  stop = loop.want((now) => {
    if (over) return false;
    if (t0 < 0) t0 = now;
    const t = now - t0;
    frame(t);
    if (t >= END) {
      finish();
      return false;
    }
    return true;
  });
  const skip = (): void => finish();
  offs.push(p.listen(window, "pointerdown", skip, { capture: true }), p.listen(window, "keydown", skip, { capture: true }));
  return { finish, playing: () => !over };
}
