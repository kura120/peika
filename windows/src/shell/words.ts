// The words of the theme in the ten languages. The English objects
// (ISLAND_TEXT, WINDOW_TEXT, PILL_TEXT, CAPTURE_TEXT) are the source and the
// keys; words.json holds the other nine languages, keyed by the English text
// like the app's own tables. Nothing here keeps a language: every call is told
// the locale, so two mounts in two languages never meet.
//
// Each language is its own module, cut from words.json when imported
// (scripts/locale-tables.mjs), and read only when asked for: `loadWords(locale)`
// before mounting in a language. A language not read yet shows in English.

/// <reference path="./locale-modules.d.ts" />

import { BAR_TEXT } from "./bar-text";
import { CAPTURE_TEXT } from "./capture-text";
import { fill, localeOf, type Locale } from "./locale";
import { PILL_MESSAGES, PILL_TEXT } from "./pill-text";
import { ISLAND_TEXT } from "./text";
import { WINDOW_TEXT } from "./window-text";

/** One language: what each English text is in it. */
type Table = Readonly<Record<string, string>>;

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

/** The one place a language's module is read as a table: anything that is not a string is dropped. */
function narrow(data: unknown): Table {
  const out: Record<string, string> = {};
  if (typeof data !== "object" || data === null) return out;
  for (const [text, value] of Object.entries(data)) if (typeof value === "string") out[text] = value;
  return out;
}

/** Literal imports, so the bundler makes one chunk per language. */
const LOADERS: Record<Exclude<Locale, "en">, () => Promise<{ default: unknown }>> = {
  "zh-Hans": () => import("virtual:peika-locale/words/zh-Hans"),
  hi: () => import("virtual:peika-locale/words/hi"),
  es: () => import("virtual:peika-locale/words/es"),
  ar: () => import("virtual:peika-locale/words/ar"),
  fr: () => import("virtual:peika-locale/words/fr"),
  bn: () => import("virtual:peika-locale/words/bn"),
  "pt-BR": () => import("virtual:peika-locale/words/pt-BR"),
  ru: () => import("virtual:peika-locale/words/ru"),
  id: () => import("virtual:peika-locale/words/id"),
};

const tables = new Map<Locale, Table>();
const reading = new Map<Locale, Promise<void>>();

/** True once the words of `locale` are read (always for English). */
export function wordsLoaded(locale?: string): boolean {
  const code = localeOf(locale);
  return code === "en" || tables.has(code);
}

/**
 * Reads the words of `locale`, once. Resolves when they are there, or when
 * they could not be read (that language then shows in English, and the next
 * call tries again).
 */
export function loadWords(locale?: string): Promise<void> {
  const code = localeOf(locale);
  if (code === "en" || tables.has(code)) return Promise.resolve();
  let pending = reading.get(code);
  if (!pending) {
    pending = LOADERS[code]()
      .then((mod) => {
        tables.set(code, narrow(mod.default));
      })
      .catch(() => {
        /* a language that can't be read shows in English */
      })
      .finally(() => reading.delete(code));
    reading.set(code, pending);
  }
  return pending;
}

/** Every language's words, for the tests and the pages that show them side by side. */
export async function loadAllWords(): Promise<void> {
  await Promise.all(Object.keys(LOADERS).map((code) => loadWords(code)));
}

/** `text` in `locale`, with `{name}` placeholders filled. English, an unknown locale, a language not read yet or a missing entry give the English text. */
export function translate(text: string, locale?: string, vars?: Readonly<Record<string, string | number>>): string {
  const code = localeOf(locale);
  const found = code === "en" ? undefined : tables.get(code)?.[text];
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
