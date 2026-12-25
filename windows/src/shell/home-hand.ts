// Home by hand: the camera follows your hands, and the one you mean it with
// points at the cards. Hold it up, index out and the other fingers in, and it
// takes control; open it, lower it or cross your hands and it lets go. Pinch a
// card and it opens; pinch and pull back and it comes out as far as you pull,
// push and it goes in, and it stays where you let go. In an open card a pinch
// presses the button you point at; a pinch beside the card puts it back.
//
// The camera is off until the user asks for it (the button, or holding H), and
// off again with Home, with the window, and after ten seconds with no hand.
// A pinch presses only what is in Home: its own four buttons and an open card.
// Koro takes a yes to an agent from a real click alone, in a window of its own
// that this cannot reach, and a button marked `data-hand="click"` wants the
// mouse too. One that stops something (`data-hand="hold"`) wants the pinch held.

import type { BarWords } from "./bar-dom";
import type { Lights } from "./card";
import type { Disposer } from "./dispose";
import { h } from "./dom";
import { watchHands, type Found, type Track } from "./hand-aim";
import { createHandLayer, type Spot } from "./hand-draw";
import { iconButton } from "./home-cards";
import type { OpenCards } from "./home-open";
import type { Loop } from "./loop";
import { setTip } from "./tip";

const PULLED = 0.11; // how far the hand must go before it counts as a pull
const FULL = 0.42; // from in to fully out: the hand looks about a third smaller
const PUSH = 0.28; // from out to in is a shorter way: your arm has less room forward
const POP = 0.16; // the card answers the pinch at once by this much
const HOLD_MS = 1200; // a button that stops something wants a longer pinch
const IDLE_MS = 10_000; // no hand for this long: the camera goes off
const LOAD_MS = 20_000; // the first start also loads the model
const WIDE = 0.58; // picture heights of hand travel from the first column to the last: a bit under half the picture
const SAID_MS = 1800;

/** Why the camera is off: by the user or by itself, or what went wrong. */
export type CameraEnd = "off" | "blocked" | "none" | "failed";
/** The camera and what finds the hands in its pictures: the page's, not the theme's (src/hand/camera.ts). */
export type OpenCamera = (deps: {
  readonly own: Disposer;
  /** The small picture of the camera. */
  readonly preview: HTMLCanvasElement;
  /** One call for each camera picture. Answers with the index of the hand in control, or -1. */
  readonly hands: (found: Found[], ratio: number, t: number) => number;
  readonly ended: (why: CameraEnd) => void;
}) => { start(): void; stop(why?: CameraEnd): void };

export interface HandDeps {
  readonly own: Disposer;
  readonly stage: HTMLElement;
  readonly grid: HTMLElement;
  /** Home's own buttons, that a pinch may press. */
  readonly acts: HTMLElement;
  readonly loop: Loop;
  readonly cards: OpenCards;
  readonly lights: Lights;
  readonly words: BarWords["home"]["hand"];
  readonly camera: OpenCamera;
}

export interface HomeHand {
  /** The button that turns the camera on and off. */
  readonly button: HTMLButtonElement;
  stop(): void;
}

interface Grip {
  level: number;
  readonly near: number;
  pulling: boolean;
  /** Began next to the open card. */
  readonly beside: boolean;
  button: HTMLElement | null;
  readonly since: number;
  /** Began on a button, whatever came of it. */
  readonly pressed: boolean;
}
interface Place {
  /** Where the hand is. */
  aim: Spot;
  /** Where it is drawn on this screen frame. */
  at: Spot;
  /** The hand's position in the picture that means the middle of Home. */
  rest: Spot;
}

const apart = (el: Element, x: number, y: number): number => {
  const q = el.getBoundingClientRect();
  return q.width ? Math.hypot(Math.max(q.left - x, 0, x - q.right), Math.max(q.top - y, 0, y - q.bottom)) : Infinity;
};
const typing = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  return el !== null && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable === true);
};
const stops = (button: HTMLElement): boolean => button.dataset["hand"] === "hold";

export function createHomeHand(deps: HandDeps): HomeHand {
  const { own, stage, grid, acts, loop, cards, lights, words } = deps;

  const preview = h("canvas", "pk-hand-preview");
  preview.setAttribute("aria-hidden", "true");
  const note = h("p", "pk-hand-note");
  note.setAttribute("role", "status");
  const panel = h("aside", "pk-hand-panel", preview, note, h("p", "pk-hand-private", words.private));
  panel.dataset["handPart"] = "";
  panel.hidden = true;
  const said = h("div", "pk-hand-said");
  said.setAttribute("role", "status");
  // A press on the picture is not a press beside Home, which would close it.
  own.listen(panel, "pointerdown", (event) => event.stopPropagation());

  const watch = watchHands();
  const places = new Map<number, Place>();
  let on = false;
  let tracks: readonly Track[] = [];
  let lead: number | null = null; // the hand in control
  let ratio = 4 / 3; // the picture's width over its height
  let grip: Grip | null = null;
  let goal: number | null = null; // the level the hand wants the card at; the mouse clears it
  let speed = 0;
  let over: HTMLElement | null = null; // the card under the hand
  let aimed: HTMLElement | null = null; // the button under the hand
  let trail: { readonly t: number; readonly card: HTMLElement | null; readonly button: HTMLElement | null }[] = [];
  let pictures: number[] = [];
  let lastSeen = 0;
  let held = false; // on for as long as H is down
  let stopIdle: (() => void) | null = null;
  let stopSaid: (() => void) | null = null;

  const say = (text: string): void => {
    said.textContent = text;
    said.dataset["on"] = "true";
    stopSaid?.();
    stopSaid = own.timeout(() => delete said.dataset["on"], SAID_MS);
  };
  const tell = (...lines: string[]): void => {
    const text = lines.filter((one) => one !== "").join("\n");
    if (note.textContent !== text) note.textContent = text;
  };
  const cursor = (): Spot | null => (lead === null ? null : (places.get(lead)?.at ?? null));

  // ---------------------------------------------------- where it points
  /** The hand's place on the page: straight through, no snapping and no speeding up. */
  function place(id: number, x: number, y: number, leads: boolean): void {
    const all = grid.getBoundingClientRect();
    const room = stage.getBoundingClientRect();
    const gain = all.width / WIDE;
    const mid = { x: all.left + all.width / 2, y: Math.min(room.top + room.height / 2, all.top + all.height / 2) };
    const spot = places.get(id);
    const rest = spot?.rest ?? { x: ratio * 0.48, y: 0.42 };
    const to = { x: mid.x + (x - rest.x) * gain, y: mid.y + (y - rest.y) * gain };
    const inside = (p: Spot, side: number, top: number, bottom: number): Spot => ({
      x: Math.min(room.right - side, Math.max(room.left + side, p.x)),
      y: Math.min(room.bottom - bottom, Math.max(room.top + top, p.y)),
    });
    // A hand that is only there to be seen stays in sight.
    let aim = inside(to, 70, 70, 90);
    if (leads) {
      // A card in your hand moves in depth only: the hand stays where it took hold, and
      // goes on from there when it lets go. Past the edge the middle comes along, so
      // nothing is ever out of reach.
      aim = spot && grip && !grip.button ? spot.aim : inside(to, 8, 8, 8);
      rest.x += (to.x - aim.x) / gain;
      rest.y += (to.y - aim.y) / gain;
    }
    if (spot) spot.aim = aim;
    else places.set(id, { aim, at: { ...aim }, rest });
  }
  /** The card under the hand. A few pixels of grace keep it from flickering at an edge. */
  function under(at: Spot): HTMLElement | null {
    if (over?.isConnected && apart(over, at.x, at.y) < 6) return over;
    return cards.shown().find((card) => apart(card, at.x, at.y) === 0) ?? null;
  }
  /** The button the hand means: the nearest, with some room around it, as a hand is not a mouse. */
  function buttonAt(at: Spot): HTMLElement | null {
    let best: HTMLElement | null = null;
    let least = 14;
    for (const one of (cards.lifted ?? acts).querySelectorAll<HTMLElement>("button:not(:disabled, [aria-disabled=true], [inert] *)")) {
      if (one === button) continue;
      const d = apart(one, at.x, at.y) - (one === aimed ? 8 : 0); // it holds on a little
      if (d >= least) continue;
      const q = one.getBoundingClientRect();
      const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
      if (!top || !one.contains(top)) continue;
      best = one;
      least = d;
    }
    return best;
  }
  function light(one: HTMLElement | null): void {
    if (one === aimed) return;
    if (aimed) {
      delete aimed.dataset["aimed"];
      delete aimed.dataset["down"];
    }
    aimed = one;
    if (one) one.dataset["aimed"] = "true";
  }

  // ------------------------------------------------------- what it does
  function press(one: HTMLElement): void {
    delete one.dataset["down"];
    if (one.dataset["hand"] === "click") return say(words.mouse);
    if (!loop.reduced()) one.animate([{ scale: 0.92 }, { scale: 1.05 }, { scale: 1 }], { duration: 260, easing: "ease-out" });
    one.click();
  }
  const holding = (): number => (grip?.button && !grip.pulling && stops(grip.button) ? Math.min(1, (performance.now() - grip.since) / HOLD_MS) : 0);

  function letGo(): void {
    if (!grip) return;
    const { pulling, level: from, beside, button: one, pressed } = grip;
    const enough = holding();
    grip = null;
    if (one && !pulling) {
      goal = from > 1.01 ? from : null;
      if (!stops(one)) press(one);
      else if (enough < 1) {
        delete one.dataset["down"];
        say(words.keep);
      }
      return;
    }
    const to = goal ?? cards.level;
    if (pulling) goal = to < (to < from ? 1.45 : 1.15) ? 1 : to > 1.88 ? 2 : to;
    else if (from <= 1.01) goal = 2;
    else goal = beside && !pressed ? 1 : from;
  }

  /** The card is on a spring to where the hand wants it. */
  function spring(dt: number): void {
    if (goal === null || !cards.selected) {
      speed = 0;
      return;
    }
    let at = cards.level;
    if (loop.reduced()) at = goal;
    for (let left = dt; left > 0 && at !== goal; left -= 0.004) {
      const step = Math.min(left, 0.004);
      speed += ((goal - at) * 620 - speed * 46) * step;
      at += speed * step;
    }
    if (Math.abs(goal - at) < 0.008 && Math.abs(speed) < 0.15) {
      cards.show(goal);
      speed = 0;
      if (!grip) goal = null;
      return;
    }
    cards.show(at);
  }

  function follow(dt: number): void {
    const k = 1 - Math.exp(-30 * dt);
    for (const { aim, at } of places.values()) {
      at.x += (aim.x - at.x) * k;
      at.y += (aim.y - at.y) * k;
    }
    const at = cursor();
    if (!at) light(null);
    else if (!grip) {
      light(buttonAt(at));
      if (!cards.lifted) {
        over = under(at);
        cards.select(over);
      }
      const t = performance.now();
      trail.push({ t, card: over, button: aimed });
      trail = trail.filter((q) => q.t > t - 400);
    } else if (grip.button) {
      // Moving well off the button is a change of mind.
      if (grip.pulling || !grip.button.isConnected || apart(grip.button, at.x, at.y) > 70) {
        light(null);
        grip.button = null;
        if (!cards.lifted) grip = null;
      } else if (holding() >= 1) {
        const one = grip.button;
        grip.button = null;
        light(null);
        press(one);
      }
    }
    // The press may have closed Home, and this with it.
    if (!on) return;
    spring(dt);
    if (at) {
      lights.aim(at.x, at.y);
      cards.shine(at.x, at.y);
    }
  }

  const layer = createHandLayer(
    loop,
    () => {
      const whole = cards.lifted ?? cards.selected;
      const target = aimed ?? whole;
      return {
        hands: tracks.flatMap((one) => {
          const at = places.get(one.id)?.at;
          return at ? [{ id: one.id, at, points: one.points, spot: one.move.spot, pulled: one.move.pulled, gap: one.move.gap, lead: one.id === lead, ready: one.ready }] : [];
        }),
        ratio,
        pinch: grip !== null,
        target,
        snap: target !== null && target === cards.lifted,
        hold: holding(),
        tag: aimed || !whole ? "" : [cards.name(), ...(cards.level > 1.001 ? [`${Math.round((cards.level - 1) * 100)}%`] : [])].join("  "),
        cards: cards.shown(),
        open: cards.lifted !== null,
      };
    },
    follow,
  );
  stage.append(layer.canvas, panel, said);

  /** One camera picture. Answers with the index of the hand in control, or -1. */
  function picture(found: Found[], shape: number, t: number): number {
    ratio = shape;
    const now = watch.update(found, ratio, t);
    tracks = now.tracks;
    if (found.length > 0) lastSeen = t;
    for (const id of places.keys()) if (!tracks.some((one) => one.id === id)) places.delete(id);
    if ((now.lead?.id ?? null) !== lead) {
      // Control went: a card being pulled stays as it is, a mere pinch undoes itself.
      if (grip?.pulling) letGo();
      else if (grip) {
        goal = grip.level;
        grip = null;
      }
      lead = now.lead?.id ?? null;
      if (lead === null) lights.release();
      trail = [];
      over = null;
      if (!cards.lifted) cards.select(null);
    }
    for (const one of tracks) place(one.id, one.move.x, one.move.y, one.id === lead);

    pictures = [...pictures.filter((q) => q > t - 2000), t];
    const slow = pictures.length > 15 && pictures.length / ((t - (pictures[0] ?? 0)) / 1000) < 20 ? words.light : "";
    const hand = now.lead;
    if (!hand) {
      tell(found.length > 0 ? words.take : words.raise, slow);
      return -1;
    }
    const { move } = hand;
    if (move.pinch && !grip) {
      // What you were on just before your fingers closed, as closing them moves the hand.
      const before = trail.find((q) => q.t > t - 160);
      const one = [before?.button, aimed].find((b) => b?.isConnected) ?? null;
      const card = cards.lifted ? cards.selected : one ? null : (before?.card ?? over);
      if (one || cards.lifted || cards.canOpen(card)) {
        cards.hold();
        if (card) cards.select(card);
        light(one);
        if (one) one.dataset["down"] = "true";
        const at = cursor();
        const beside = cards.lifted !== null && at !== null && apart(cards.lifted, at.x, at.y) > 12;
        // A card still on its way counts as where it was going.
        grip = { level: goal ?? cards.level, near: move.near, pulling: false, beside, button: one, since: t, pressed: one !== null };
      }
    }
    if (grip && move.pinch) {
      const pull = grip.near - move.near;
      if (cards.lifted || !grip.pressed) grip.pulling ||= Math.abs(pull) > PULLED;
      if (!grip.pressed || grip.pulling) {
        const from = grip.level > 1.01 ? Math.max(1, grip.level - (grip.pulling || !grip.beside ? 0 : POP)) : 1 + POP;
        goal = Math.min(2, Math.max(1, from + (grip.pulling || grip.level <= 1.01 ? pull / (pull > 0 ? FULL : PUSH) : 0)));
      }
    } else if (grip) letGo();
    if (!on) return -1;
    tell(grip?.button ? (stops(grip.button) ? words.keep : words.letGo) : grip ? words.pull : aimed ? words.press : cards.lifted ? words.beside : words.pinch, slow);
    return found.findIndex((one) => one.points === hand.points);
  }

  const ENDS: Readonly<Record<CameraEnd, string>> = { off: "", blocked: words.blocked, none: words.none, failed: words.failed };
  const draw = (): void => {
    button.dataset["on"] = String(on);
    button.setAttribute("aria-pressed", String(on));
    setTip(button, on ? words.off : words.use);
  };
  function ended(why: CameraEnd): void {
    if (!on) return;
    on = held = false;
    layer.stop();
    stopIdle?.();
    stopIdle = null;
    grip = lead = over = null;
    tracks = [];
    trail = [];
    pictures = [];
    places.clear();
    watch.forget();
    light(null);
    lights.release();
    panel.hidden = true;
    delete stage.dataset["hand"];
    // A card on its way goes where it was going.
    if (goal !== null) cards.settle(Math.round(goal));
    goal = null;
    draw();
    if (ENDS[why] !== "") say(ENDS[why]);
  }
  const camera = deps.camera({ own, preview, hands: picture, ended });
  const start = (): void => {
    if (on) return;
    on = true;
    lastSeen = performance.now() + LOAD_MS;
    stage.dataset["hand"] = "true";
    panel.hidden = false;
    tell(words.starting);
    draw();
    layer.start();
    camera.start();
    stopIdle = own.interval(() => {
      if (performance.now() - lastSeen > IDLE_MS) camera.stop();
    }, 2000);
  };
  const stop = (): void => {
    if (on) camera.stop();
  };

  const button = iconButton({ own }, "hand", words.use, "pk-home-ib pk-hc-reveal", () => (on ? stop() : start()));
  button.dataset["handPart"] = "";
  draw();
  own.listen(document, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key.toLowerCase() !== "h" || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || on || typing(e.target)) return;
    start();
    held = true;
  });
  own.listen(document, "keyup", (event) => {
    if (held && (event as KeyboardEvent).key.toLowerCase() === "h") stop();
  });
  // Another window took the keyboard while H was down: this one never hears it come up.
  own.listen(window, "blur", () => {
    if (held) stop();
  });
  own.listen(document, "visibilitychange", () => {
    if (document.visibilityState === "hidden") stop();
  });
  return { button, stop };
}
