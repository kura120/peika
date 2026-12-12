// Where the theme says a sound would play. Peika's sounds are not part of the
// theme yet: `cue` is called at the moments the prototype plays one, and does
// nothing, so a later part can make them heard in one place.

export type CueName = "startup" | "open" | "close" | "listenStart" | "listenStop" | "send" | "done" | "needs" | "toast" | "drop" | "error" | "answer" | "note";

export const CUE_NAMES: readonly CueName[] = ["startup", "open", "close", "listenStart", "listenStop", "send", "done", "needs", "toast", "drop", "error", "answer", "note"];

/** A sound at this moment. Silent for now. */
export function cue(name: CueName): void {
  void name;
}
