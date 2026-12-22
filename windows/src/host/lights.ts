// The three lights. Only the Voice one (`hear`) is fed: it is in use while the
// microphone is open, for the voice or for dictation; else idle when the voice
// is on and off-by-you when it is off. See and Control keep saying they are
// not fed (areas.ts). Nothing here opens the microphone, and nothing is timed.

import { live, no, ours, yes, type LightsState, type LightUse } from "../contract/index";
import { unfedAreas } from "./areas";
import { deepFreeze } from "./freeze";
import type { EarsFacts, EarsPort, EarsWords } from "./port";

export interface LightFacts extends EarsFacts {
  /** Whether the voice is on in the settings; null until they are read. */
  readonly voiceOn: boolean | null;
}

/** The lights for these facts; `since` is when a use (by its id) began. */
export function lightsOf({ voiceOn, mic, dictating }: LightFacts, since: (id: string) => number, words: EarsWords): LightsState {
  const unfed = unfedAreas().lights;
  if (voiceOn === null || (mic === null && !dictating)) return unfed;
  const use = (id: string, what: string, stop: string): LightUse => ({
    id,
    who: { kind: "peika", id: null, name: ours("Koro") },
    what: ours(what),
    job: null,
    since: since(id),
    stop: no(stop),
  });
  const uses = [
    ...(dictating ? [use("dictation", words.dictating, words.dictationStop)] : []),
    ...(mic === "open" ? [use("voice", words.listening, words.voiceStop)] : []),
  ];
  return deepFreeze({
    feed: live,
    lights: unfed.lights.map((one) =>
      one.id !== "hear"
        ? one
        : {
            id: one.id,
            feed: live,
            state: uses.length > 0 ? ("in-use" as const) : voiceOn ? ("idle" as const) : ("off-by-you" as const),
            uses,
            // The switch turns the voice off; dictation has its own key and pill.
            turnOff: voiceOn ? yes : no(dictating ? words.dictationStop : words.alreadyOff),
          },
    ),
  });
}

export interface HostLights {
  state(): LightsState;
  /** The voice setting as last read. */
  voiceIs(on: boolean): void;
  dispose(): void;
}

export function hostLights(port: EarsPort, now: () => number, tell: (lights: LightsState) => void): HostLights {
  let voiceOn: boolean | null = null;
  const began = new Map<string, number>();
  const since = (id: string): number => {
    const at = began.get(id) ?? now();
    began.set(id, at);
    return at;
  };
  const read = (): LightsState => {
    const state = lightsOf({ ...port.now(), voiceOn }, since, port.words());
    const used = new Set(state.lights.flatMap((one) => one.uses.map((u) => u.id)));
    for (const id of [...began.keys()]) if (!used.has(id)) began.delete(id);
    return state;
  };
  let lights = read();
  let key = JSON.stringify(lights);
  const redo = (): void => {
    const next = read();
    const nextKey = JSON.stringify(next);
    if (nextKey === key) return;
    lights = next;
    key = nextKey;
    tell(lights);
  };
  const unfollow = port.follow(redo);
  return {
    state: () => lights,
    voiceIs(on) {
      voiceOn = on;
      redo();
    },
    dispose: unfollow,
  };
}
