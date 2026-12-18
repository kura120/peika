// Every area of a snapshot the host does not feed yet says so, in plain words,
// with its `feed`: never an empty list that looks like "nothing is happening".
// A part turns an area on by replacing its entry here, one part at a time.

import { no, unavailable, type Snapshot } from "../contract/index";
import { deepFreeze } from "./freeze";

const NOT_YET = "Peika cannot show this yet.";

/** The areas of a snapshot that are not fed: all of them, but sessions, requests and waiting. */
export type UnfedAreas = Omit<Snapshot, "version" | "sessions" | "requests" | "waiting">;

export const unfedAreas = (): UnfedAreas =>
  deepFreeze({
    // These five have no `feed` in the contract: an empty list is all a snapshot can say.
    answer: null,
    models: [],
    permissions: [],
    drivers: [],
    marks: [],
    history: [],
    lights: {
      feed: unavailable("Peika cannot say yet what uses the screen, the microphone or the hands."),
      lights: (["see", "hear", "act"] as const).map((id) => ({ id, feed: unavailable("Peika cannot say yet what uses the screen, the microphone or the hands."), state: "unknown" as const, uses: [], turnOff: no(NOT_YET) })),
    },
    jobs: { feed: unavailable("Peika cannot list running jobs yet."), jobs: [], stopEverything: no(NOT_YET) },
    questions: { feed: unavailable("A question from an agent is answered in Peika's own window."), questions: [] },
    requestRoom: { feed: unavailable(NOT_YET), shown: false, count: 0, notes: [], place: null },
    people: { feed: unavailable("Peika cannot say yet who is here."), people: [] },
    happened: { feed: unavailable("Peika cannot list what happened yet."), items: [] },
    shelf: { feed: unavailable("The shelf is not here yet."), items: [], room: 0 },
    music: { feed: unavailable("Peika cannot show music yet."), app: null, track: null, playing: false, position: null, duration: null, volume: null, playPause: no(NOT_YET), next: no(NOT_YET), previous: no(NOT_YET) },
    timers: { feed: unavailable("Peika cannot show timers yet."), items: [], start: no(NOT_YET) },
    usage: { feed: unavailable("Peika cannot show plan use yet."), meters: [] },
    today: { feed: unavailable("Peika cannot show today yet."), cards: [] },
    conversations: { feed: unavailable("Peika cannot list conversations yet."), items: [] },
    line: { feed: unavailable("Asking Peika from here is not built yet."), answerer: null, goesWith: [], keepHere: no(NOT_YET) },
    voice: { feed: unavailable("Peika cannot show the voice yet."), state: "unknown", open: false, words: null, reason: null, sending: null, heard: null, interrupt: no(NOT_YET), stop: no(NOT_YET), mute: no(NOT_YET) },
    turn: { feed: unavailable("Peika cannot show an ask from here yet."), id: null, said: null, steps: [], goesTo: null, answer: null, stop: no(NOT_YET) },
    quick: { feed: unavailable("Peika cannot show these controls yet."), quiet: false, voiceOn: false, voice: no(NOT_YET), mode: "unknown", motion: "unknown", look: "", looks: [] },
    bar: { feed: unavailable("Peika has no choices for the bar yet."), choices: [] },
    prefs: { feed: unavailable("Peika cannot share these preferences yet."), shrinkAfter: 0, statusChip: "unknown", hiddenUntil: null, foldAfter: 6 },
    details: { feed: unavailable("Peika cannot show what a session does yet."), items: [] },
    chats: { feed: unavailable("Peika cannot show chats here yet."), items: [], providers: [], folders: [], pulls: [], newChat: no(NOT_YET), chooseFolder: no(NOT_YET) },
  });
