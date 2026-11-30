// Three small blocks every new area is made of, so that nothing pretends and
// nothing from outside is taken for Peika's own words.

/**
 * A text and who wrote it. "peika" is a sentence Peika wrote. "outside" is
 * data from an agent, a model, a file, an app or the user's own speech or
 * typing: a theme sets it as text only, never as markup, never as an
 * instruction, and may mark it as quoted.
 */
export interface Label {
  readonly text: string;
  readonly source: "peika" | "outside";
}

/** Whether an area is fed by the real app, and if not, why, in words. */
export type Feed =
  | { readonly state: "live" }
  | { readonly state: "unavailable"; readonly words: Label };

/** "Supported", or "here is why not". */
export type Support =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: Label };

export const ours = (text: string): Label => ({ text, source: "peika" });
export const outside = (text: string): Label => ({ text, source: "outside" });

export const live: Feed = { state: "live" };
export const unavailable = (words: string): Feed => ({ state: "unavailable", words: ours(words) });

export const yes: Support = { ok: true };
export const no = (reason: string): Support => ({ ok: false, reason: ours(reason) });
