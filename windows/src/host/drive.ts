// The asks that drive the theme's own window: show, hide, open Peika's
// window, and the geometry (where the window takes the mouse, where the dot
// is). The page that mounts the theme gives the host a `WindowDrive` that does
// them; without one they are refused as before (asks.ts). Nothing here answers
// a request: those are answered in Peika's own window.

import { readAsk, type AskResult, type IslandSize, type Point, type Rect } from "../contract/index";

export interface WindowDrive {
  /** The theme comes back on screen. False when the app did not do it. */
  show(): Promise<boolean>;
  /** The theme goes from the screen until it is shown again. */
  hide(): Promise<boolean>;
  /** Peika's own window, on one of its pages. */
  openSettings(page: "general" | "voice"): Promise<boolean>;
  /** Where the theme takes the mouse at this size, in its own logical px. Never throws. */
  pressAreas(size: IslandSize, areas: readonly Rect[]): void;
  /** Where the dot is at each size. Never throws. */
  dotPlaces(places: { readonly rest: Point; readonly bar: Point; readonly home: Point }): void;
}

const OK: AskResult = { ok: true };
const NOT_DONE: AskResult = { ok: false, reason: "Peika could not do this just now." };

/** The ask done by the drive, or null when it is not one of the drive's (asks.ts answers it). */
export const driveAsk = async (drive: WindowDrive, value: unknown): Promise<AskResult | null> => {
  let ask;
  try {
    ask = readAsk(value);
  } catch {
    return null;
  }
  if (ask === null) return null;
  const done = (yes: boolean): AskResult => (yes ? OK : NOT_DONE);
  try {
    switch (ask.type) {
      case "show":
        return done(await drive.show());
      case "hide":
        return done(await drive.hide());
      case "open-settings":
        return done(await drive.openSettings("general"));
      case "set-press-areas":
        drive.pressAreas(ask.size, ask.areas);
        return OK;
      case "set-dot-places":
        drive.dotPlaces(ask.places);
        return OK;
      default:
        return null;
    }
  } catch {
    return NOT_DONE;
  }
};
