// What voice needs of the theme that is on screen, and nothing more: to show,
// to ask and to tell. The runtime (voice/runtime.ts) and the app behind the
// abilities (voice/app.ts) reach the page through these three and know no view,
// no island and no bar. Classic's are in island/voice-ports.ts.
//
// Settings are not here: both themes keep them in core/state.ts. Nothing here
// can allow a permission: the two that answer a request decline it or answer
// its question, and the kernel asks for the user's click on each.

import type { AppHost, ChatNow, WebResult } from "../capabilities/host";
import type { ScreenContext } from "../core/capabilities/types";
import type { OutfitSelection } from "../peika/wardrobe";
import type { Ask, VoiceResult } from "./result";

/** What is on screen while a sentence is heard and worked out. */
export interface VoiceNow {
  /** The words so far. */
  text: string;
  /** The question Peika asks, when one is up. */
  question: string;
  thinking?: boolean;
  /** What is being done, in a line. */
  working?: string;
  ask?: Ask | null;
  /** What the question's field holds. */
  draft?: string;
}

/** A page's own name for one of its views; the runtime only hands it back. */
export type Place = string;

/** Bringing things on screen, and what is there. */
export interface ShowPorts {
  /** Voice has the screen: from the wake phrase to the end of the command. */
  listening(): boolean;
  /** Which of voice's two faces is drawn; null for neither. */
  face(): "listening" | "result" | null;
  /** Comes up listening, from wherever the page was. */
  wake(): void;
  /** Back to the listening face, over a result. */
  listen(): void;
  /** What the command came to. */
  result(result: VoiceResult): void;
  /** The command is over: back to what was there. */
  close(): void;
  /** Shows the page at its smallest if nothing of it is on screen. */
  peek(): void;

  /** What is on screen, and whether the page is open on it. */
  place(): { view: Place; open: boolean };
  /** What the user would be back to when the page opens again. */
  resume(): Place;
  /** The page's view for a name `show_view` takes ("chat"); its usual one for a name it does not have. */
  placeOf(name: string): Place;
  /** And back: a view as `show_view` takes it, else by the page's own name. */
  nameOf(place: Place): string;
  /** A view may be brought up now: not paused, nothing waits in its place. */
  free(): boolean;
  view(place: Place): void;
  /** Puts the request that waits in front, and says where it is shown. Null when none waits or it is not shown here. */
  waiting(): Place | null;
  /** The answer read from a web search, with its sources. */
  webAnswer(query: string, results: readonly WebResult[], text: string): void;
  /** What a view shows, for "this" and "that one". */
  screen(place: Place): ScreenContext | null;
}

/** What the abilities ask of the page: what it holds, and what a click there would do. */
export interface AskPorts
  extends Pick<
    AppHost,
    | "sessions" | "openSession" | "sessionOutput" | "services" | "serviceInfo"
    | "permission" | "agentQuestion" | "declinePermission" | "answerAgentQuestion" | "paused"
  > {
  /** The chat on screen; which provider and model it talks to is in the settings. */
  chat(): Omit<ChatNow, "provider" | "model">;
  /** Writes this in the chat's field, unsent. False when there is no field to write in. */
  prefillChat(message: string): boolean;
  /** Sends what the field holds, as its button does. */
  sendChat(): boolean;
  stopChat(): boolean;
  newChat(): boolean;
  openChat(id: string): Promise<boolean>;
  /** Peika on the desktop. */
  desktop(): {
    supported: boolean;
    controller: { readonly phase: string; flyOutOrHome(): Promise<unknown>; flyHome(): Promise<unknown> };
  };
}

/** What the page is told, to draw it or to follow. */
export interface TellPorts {
  /** What is heard and worked out now. Drawn at the next `draw`. */
  now(voice: VoiceNow): void;
  draw(): void;
  /** Another command may follow without the wake phrase, or no longer. */
  following(on: boolean): void;
  /** Peika listens, or has stopped: his look. */
  ears(on: boolean): void;
  /** Words have come, or none yet. */
  words(some: boolean): void;
  /** How loud the microphone hears, 0…1. */
  level(level: number): void;
  /** A question went up, or came down. Draws. */
  asked(up: boolean): void;
  /** An ability changed the settings: the page follows, as for a change in Settings. */
  settingsChanged(): void;
  /** An ability paused Peika, or lifted the pause. */
  paused(on: boolean): void;
  /** An outfit was picked: kept, as a click in the wardrobe does. */
  outfit(selection: OutfitSelection): void;
}

export interface VoicePorts {
  show: ShowPorts;
  ask: AskPorts;
  tell: TellPorts;
}

/** What the abilities need of the turn that runs them (voice/runtime.ts). */
export interface TurnPorts {
  /** The view under voice's own, or the one a turn has just asked for. */
  place(): { view: Place; open: boolean };
  /**
   * Opens the page on a view: when the turn that asked ends, so voice's view is
   * not pulled from under it, or at once when none runs. `after`: what to do
   * once it is up.
   */
  goTo(place: Place, after?: () => void): void;
  /** A web search came back: the turn's card may show it. */
  webSearched(query: string, results: readonly WebResult[]): void;
}
