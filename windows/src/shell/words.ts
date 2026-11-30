// The words of the theme in the ten languages. The English objects
// (ISLAND_TEXT, WINDOW_TEXT, PILL_TEXT, CAPTURE_TEXT) are the source and the
// keys; words.json holds the other nine languages, keyed by the English text
// like the app's own tables. Nothing here keeps a language: every call is told
// the locale, so two mounts in two languages never meet.

import { BAR_TEXT } from "./bar-text";
import { CAPTURE_TEXT } from "./capture-text";
import { fill, localeOf, type Locale } from "./locale";
import { PILL_MESSAGES, PILL_TEXT } from "./pill-text";
import { ISLAND_TEXT } from "./text";
import WORDS from "./words.json";
import { WINDOW_TEXT } from "./window-text";

/** One English text and what it is in each other language. */
type Entry = Partial<Record<Exclude<Locale, "en">, string>>;
type Table = Readonly<Record<string, Entry>>;

/** The same shape with every string widened, so another language fits it. Functions are kept as they are. */
export type Widen<T> = T extends string
  ? string
  : T extends (...args: never[]) => unknown
    ? T
    : T extends readonly (infer U)[]
      ? readonly Widen<U>[]
      : T extends object
        ? { readonly [K in keyof T]: Widen<T[K]> }
        : T;

export interface Words {
  readonly island: Widen<typeof ISLAND_TEXT>;
  readonly window: Widen<typeof WINDOW_TEXT>;
  readonly pill: Widen<typeof PILL_TEXT & { readonly messages: typeof PILL_MESSAGES }>;
  readonly capture: Widen<typeof CAPTURE_TEXT>;
  readonly bar: Widen<typeof BAR_TEXT>;
}

/** The one place the JSON is read as a table: anything that is not `{ strings: { text: { code: string } } }` is dropped. */
function narrow(data: unknown): Table {
  const out: Record<string, Entry> = {};
  const strings = (data as { strings?: unknown } | null)?.strings;
  if (typeof strings !== "object" || strings === null) return out;
  for (const [text, raw] of Object.entries(strings)) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry: Record<string, string> = {};
    for (const [code, value] of Object.entries(raw)) if (typeof value === "string") entry[code] = value;
    out[text] = entry;
  }
  return out;
}

const TABLE: Table = narrow(WORDS);

/** `text` in `locale`, with `{name}` placeholders filled. English, an unknown locale or a missing entry give the English text. */
export function translate(text: string, locale?: string, vars?: Readonly<Record<string, string | number>>): string {
  const code = localeOf(locale);
  const found = code === "en" ? undefined : TABLE[text]?.[code];
  return fill(found ?? text, vars);
}

/** Copies a value, looking up every string; arrays and objects are walked, anything else is kept. */
export function mapStrings(value: unknown, look: (text: string) => string): unknown {
  if (typeof value === "string") return look(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, look));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, look)]));
  }
  return value;
}

/** The five text objects of the theme in one language (English without a locale). */
export function shellWords(locale?: string): Words {
  const look = (text: string): string => translate(text, locale);
  return {
    island: mapStrings(ISLAND_TEXT, look),
    window: mapStrings(WINDOW_TEXT, look),
    pill: mapStrings({ ...PILL_TEXT, messages: PILL_MESSAGES }, look),
    capture: mapStrings(CAPTURE_TEXT, look),
    bar: mapStrings(BAR_TEXT, look),
  } as Words;
}
