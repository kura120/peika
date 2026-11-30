// The request window's text: what is drawn of a string that came from an agent,
// and the templates of the words.

/** A stretch of plain text, or one character shown as its code. */
export type Piece = { readonly text: string } | { readonly mark: string; readonly char: string };

// Characters that cannot be seen, or that change how the text around them
// reads: the controls, the format characters, the line and paragraph
// separators, every space but the plain one, the added variation selectors, and
// half of a surrogate pair.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}\p{Cs}\u{E0100}-\u{E01EF}]/u;
const KEPT: ReadonlySet<string> = new Set([" ", "\n", "\t"]);

const codeOf = (char: string): string => `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

/** Nothing is dropped: with each mark put back as its character, this is `text`. */
export function visible(text: string): Piece[] {
  const pieces: Piece[] = [];
  let plain = "";
  for (const char of text) {
    if (KEPT.has(char) || !HIDDEN.test(char)) {
      plain += char;
      continue;
    }
    if (plain) pieces.push({ text: plain });
    plain = "";
    pieces.push({ mark: codeOf(char), char });
  }
  if (plain) pieces.push({ text: plain });
  return pieces;
}

/** The same as one string, for what is only read aloud. */
export const spoken = (text: string): string =>
  visible(text)
    .map((piece) => ("mark" in piece ? piece.mark : piece.text))
    .join("");

/** A template cut at its places: text, then a place's name, then text, and so on. */
export const places = (template: string): string[] => template.split(/\{(\w+)\}/);

/** A template with its places filled in; one that is not known stays as it is. */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return places(template)
    .map((part, at) => {
      if (at % 2 === 0) return part;
      return Object.hasOwn(values, part) ? String(values[part]) : `{${part}}`;
    })
    .join("");
}

/** How many characters: whole ones, as Rust counts them. */
export const lengthOf = (text: string): number => [...text].length;

/** The heights the window may be asked for, logical pixels. */
export const MIN_HEIGHT = 96;
export const MAX_HEIGHT = 560;

export function fitHeight(height: number): number | null {
  if (!Number.isFinite(height) || height <= 0) return null;
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(height)));
}
