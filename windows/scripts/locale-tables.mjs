// One language's strings as its own module, so a window loads only the
// language it shows. The tables stay as they are on disk (src/i18n/strings.json
// and extra.json, which the Rust side embeds too, and src/shell/words.json);
// this cuts them per language when they are imported:
//
//   virtual:peika-locale/i18n/fr   → { "Allow": "Autoriser", … }
//   virtual:peika-locale/words/fr  → { "Open Peika": "Ouvrir Peika", … }
//
// Vite serves and bundles them through the plugin in vite.config.ts (one
// chunk per language), and the tests through the hook in tests/setup.mjs.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const LOCALE_PREFIX = "virtual:peika-locale/";

export const LOCALE_CODES = ["en", "zh-Hans", "hi", "es", "ar", "fr", "bn", "pt-BR", "ru", "id"];

/** The files each kind of table is cut from, in the order they merge. */
export const LOCALE_SOURCES = {
  i18n: ["../src/i18n/strings.json", "../src/i18n/extra.json"].map((p) => fileURLToPath(new URL(p, import.meta.url))),
  words: ["../src/shell/words.json"].map((p) => fileURLToPath(new URL(p, import.meta.url))),
};

/** `"i18n/fr"` → `{ kind: "i18n", code: "fr" }`; null for anything else. */
export function parseLocaleId(id) {
  if (!id.startsWith(LOCALE_PREFIX)) return null;
  const [kind, code, ...rest] = id.slice(LOCALE_PREFIX.length).split("/");
  if (rest.length || !(kind in LOCALE_SOURCES) || !LOCALE_CODES.includes(code)) return null;
  return { kind, code };
}

/**
 * Every string of `kind` in `code`, keyed by its English text. A later file
 * wins over an earlier one entry by entry, as `{ ...MAC, ...EXTRA }` always
 * did: a key in extra.json takes its languages from there only.
 */
export function localeTable(kind, code) {
  const merged = {};
  for (const file of LOCALE_SOURCES[kind]) {
    const strings = JSON.parse(readFileSync(file, "utf8")).strings ?? {};
    Object.assign(merged, strings);
  }
  const out = {};
  for (const [key, entry] of Object.entries(merged)) {
    const value = entry?.[code];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** The module's source: the table as its default export. */
export function localeSource(kind, code) {
  return `export default ${JSON.stringify(localeTable(kind, code))};\n`;
}
