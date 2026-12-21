// Settings as data: the sections, the search that finds rows across them, the
// soft edges of the scrolling column and a slider's value. Pure: no DOM, no
// clock. The view (settings.ts) draws it.

export const SECTIONS = ["general", "appearance", "agents", "chat", "voice", "dictation", "permissions", "notifications", "integrations", "hotkeys", "about"] as const;
export type SectionId = (typeof SECTIONS)[number];

export const isSection = (value: unknown): value is SectionId => typeof value === "string" && (SECTIONS as readonly string[]).includes(value);

export interface SearchRow {
  readonly section: SectionId;
  /** Everything the row can be found by, in lower case. */
  readonly text: string;
}

export interface SearchResult {
  /** A query was typed. */
  readonly on: boolean;
  /** Per row, in the order given: whether it shows. */
  readonly shown: readonly boolean[];
  /** Per section: how many rows show (with a query), else 0. */
  readonly counts: Readonly<Record<SectionId, number>>;
  /** Whether anything matches. */
  readonly any: boolean;
}

/** The words of a query: lower case, split on white space. */
export const wordsOf = (query: string): string[] => query.toLowerCase().split(/\s+/).filter((word) => word !== "");

/**
 * Every word of the query must be in a row's words, or in the section's name
 * (and then every row of that section shows). Without a query every row shows.
 */
export function searchRows(query: string, labels: Readonly<Record<SectionId, string>>, rows: readonly SearchRow[]): SearchResult {
  const words = wordsOf(query);
  const on = words.length > 0;
  const counts = Object.fromEntries(SECTIONS.map((id) => [id, 0])) as Record<SectionId, number>;
  const whole = (id: SectionId): boolean => on && words.every((word) => labels[id].toLowerCase().includes(word));
  const shown = rows.map((row) => {
    const hit = !on || whole(row.section) || words.every((word) => row.text.includes(word));
    if (on && hit) counts[row.section] += 1;
    return hit;
  });
  return { on, shown, counts, any: shown.some(Boolean) };
}

/** The sections' soft edge: this many px at the top and the bottom of the column. */
export const FADE = 28;
/** A card's mask reaches this far past it, so its shadow is not cut. */
export const MASK_OUT = 48;

/** How much of each edge is faded, 0 to 1: none at the top when scrolled to the top, none at the end, and in between it grows with what is left to scroll. */
export function edgeFade(scrollTop: number, scrollHeight: number, clientHeight: number): { readonly top: number; readonly bottom: number } {
  const top = Math.min(1, Math.max(0, scrollTop) / FADE);
  const bottom = Math.min(1, Math.max(0, scrollHeight - clientHeight - scrollTop) / FADE);
  return { top, bottom };
}

/**
 * The mask of one card at an edge, as a gradient, or null when the card is
 * not near one. `yT` and `yB` are the column's top and bottom edges in the
 * card's own px (0 is its top), `height` the card's.
 */
export function edgeMask(fade: { readonly top: number; readonly bottom: number }, yT: number, yB: number, height: number): string | null {
  const atTop = fade.top > 0 && yT + FADE > -MASK_OUT && yT < height + MASK_OUT;
  const atBottom = fade.bottom > 0 && yB - FADE < height + MASK_OUT && yB > -MASK_OUT;
  if (!atTop && !atBottom) return null;
  const o = MASK_OUT;
  const aT = `rgba(0,0,0,${(1 - fade.top).toFixed(3)})`;
  const aB = `rgba(0,0,0,${(1 - fade.bottom).toFixed(3)})`;
  const stops = atTop ? [`${aT} 0px`, `${aT} ${(yT + o).toFixed(1)}px`, `#000 ${(yT + o + FADE).toFixed(1)}px`] : ["#000 0px"];
  if (atBottom) stops.push(`#000 ${(yB + o - FADE).toFixed(1)}px`, `${aB} ${(yB + o).toFixed(1)}px`, `${aB} 100%`);
  else stops.push("#000 100%");
  return `linear-gradient(180deg, ${stops.join(", ")})`;
}

/** A slider's value for a position (0 to 1) along it, kept to the step and the range. */
export function sliderValue(min: number, max: number, step: number, ratio: number): number {
  const at = min + Math.max(0, Math.min(1, ratio)) * (max - min);
  const n = Math.round((Math.max(min, Math.min(max, at)) - min) / step) * step + min;
  return Number(n.toFixed(4));
}

/** A slider's key: the new value for a key at `value`, or null for a key that does not move it. */
export function sliderKey(key: string, value: number, min: number, max: number, step: number): number | null {
  const by: Readonly<Record<string, number>> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: 5 * step, PageDown: -5 * step };
  if (key === "Home") return min;
  if (key === "End") return max;
  const move = by[key];
  return move === undefined ? null : sliderValue(min, max, step, (value + move - min) / (max - min));
}
