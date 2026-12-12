// Dev harness: the five states of Peika's orb side by side, at the bar's size
// (30 px) and Home's (48 px), and the warm edge of a plate that has a request
// waiting. Opened from the bar preview with ?orb (and ?motion=reduced|full).
// Listening is fed a made-up voice level; there is no microphone. Nothing here
// is part of the app bundle.
//
// The readout is taken by a press, not by a timer, so the page is as still as
// the orb is: "All resting" puts every orb to rest and the frame count must
// stop growing.

import type { LevelSample } from "../src/contract/index";
import { createOrbSet, ORB_STATES, type Orb, type OrbSet, type OrbState } from "../src/shell/orb";
import { Disposer } from "../src/shell/dispose";

export interface PageStats {
  /** Animation frames asked for since the page began. */
  readonly frames: () => number;
  /** Frames asked for and not yet run. */
  readonly pending: () => number;
  /** Intervals alive on the page. */
  readonly intervals: () => number;
}

const NAMES: Record<OrbState, [string, string]> = {
  resting: ["Resting", "Still."],
  listening: ["Listening", "Two teal rings that follow the voice."],
  thinking: ["Thinking", "A violet arc, about 150 degrees, turning."],
  needs: ["Needs you", "Amber, pink and gold, with an amber glow."],
  quiet: ["Quiet", "Grey-violet, 55 percent, no glow."],
};

/** The loudness of a made-up sentence: syllables that rise and fall, in words with gaps. */
function madeUpLevel(seconds: number): number {
  const word = seconds % 1.9;
  if (word > 1.5) return 0;
  const at = seconds / 0.21;
  const n = Math.floor(at);
  const k = (at - n) ** 2 * (3 - 2 * (at - n));
  const strength = (i: number): number => 0.4 + 0.55 * Math.abs(Math.sin(i * 12.9898));
  const ends = Math.min(1, word / 0.12, (1.5 - word) / 0.2);
  return Math.round((strength(n) * (1 - k) + strength(n + 1) * k) * ends * 100) / 100;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

export function showOrbs(app: HTMLElement, params: URLSearchParams, stats: PageStats): void {
  const own = new Disposer();
  const page = el("div", "pk-look ov-page");
  page.dataset["look"] = "glass";
  const setMotion = (value: string): void => {
    if (value === "reduced" || value === "full") page.dataset["motion"] = value;
    else delete page.dataset["motion"];
    set.motionChanged();
    report();
  };
  const motionAtStart = params.get("motion");

  // A made-up loudness, only while someone listens: no listener, no timer.
  const set: OrbSet = createOrbSet({
    own,
    theme: page,
    streams: {
      voiceLevel(listener: (sample: LevelSample) => void) {
        const began = performance.now();
        const timer = window.setInterval(() => listener({ level: madeUpLevel((performance.now() - began) / 1000), who: "you" }), 1000 / 60);
        return () => window.clearInterval(timer);
      },
      // No pointer here: the orbs do not follow it.
      cursor: () => () => {},
    },
  });

  const orbs: Orb[] = [];
  const row = el("div", "ov-row");
  for (const state of ORB_STATES) {
    const small = set.orb(30, () => true, state);
    const big = set.orb(48, () => true, state);
    orbs.push(small, big);
    const [name, note] = NAMES[state];
    row.append(el("section", "ov-card", el("h2", "", name), el("div", "ov-orbs", small.node, big.node), el("p", "", note)));
  }

  // The warm edge, on a plate the size of the bar's.
  const plate = el("div", "pk-plate ov-plate", el("span", "", "A plate with a request waiting"));
  const edge = set.edge(plate, 28);
  plate.append(edge.node);
  let edgeOn = false;
  const edgeButton = el("button", "", "Edge: off");
  edgeButton.type = "button";
  edgeButton.addEventListener("click", () => {
    edgeOn = !edgeOn;
    edge.set(edgeOn);
    edgeButton.textContent = `Edge: ${edgeOn ? "on" : "off"}`;
  });

  const readout = el("div", "ov-readout");
  const report = (): void => {
    const motion = page.dataset["motion"] ?? "follow the system";
    readout.textContent = `motion: ${motion}; frames asked ${stats.frames()}; frame pending ${stats.pending() > 0}; loop on ${set.loopOn()}; intervals ${stats.intervals()}`;
  };
  const button = (text: string, run: () => void): HTMLButtonElement => {
    const node = el("button", "", text);
    node.type = "button";
    node.addEventListener("click", run);
    return node;
  };
  const group = (label: string, ...buttons: HTMLButtonElement[]): HTMLElement => el("div", "ov-group", el("span", "", label), ...buttons);

  const tools = el(
    "div",
    "ov-tools",
    group("Motion", button("Follow the system", () => setMotion("follow")), button("Full", () => setMotion("full")), button("Reduced", () => setMotion("reduced"))),
    group(
      "Rest",
      button("All resting", () => {
        for (const orb of orbs) orb.set("resting");
        report();
      }),
      button("Back to the five", () => {
        orbs.forEach((orb, i) => orb.set(ORB_STATES[Math.floor(i / 2)] ?? "resting"));
        report();
      }),
    ),
    group("Edge", edgeButton),
    group("Cost", button("Read the frames", report)),
  );

  page.append(el("h1", "", "Peika orb: the five states"), tools, row, el("div", "ov-edge", plate), readout);
  app.append(page);
  setMotion(motionAtStart ?? "follow");
}
