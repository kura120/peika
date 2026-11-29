// No text of the app uses a word that belongs to the inside of Peika.
//
// A person who has never opened a terminal does not know what a "hook" is, so
// no text shown to a user says it: not in English, not in the nine other
// languages, not as a loan word in Latin letters. The English text is the key of
// src/i18n/strings.json and extra.json; this reads every key and every value of
// every language (a plural entry: every form) and fails on a match.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WINDOWS = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => JSON.parse(readFileSync(join(WINDOWS, "src/i18n", name), "utf8"));

/** Words of the inside, in Latin letters: in a text of any language, even one that kept the English word. */
const INSIDE = /\b(kernel|capabilit(y|ies)|manifests?|tiers?|mcp|pipes?|shells?|hooks?|hooked)\b/gi;

/**
 * The technical word for a hook, a kernel or a shell, per language, in its own
 * script. Arabic is matched with its vowel marks and shadda taken out first.
 * Latin `kernel` is already in INSIDE.
 */
const PER_LANGUAGE = {
  "zh-Hans": /钩子|内核|外壳/g,
  hi: /हुक|कर्नेल|शेल/g,
  es: /\bgancho/gi,
  ar: /خطاف|نواة النظام/g,
  fr: /\bcrochet|\bnoyau/gi,
  bn: /হুক|কার্নেল|শেল/g,
  "pt-BR": /\bgancho/gi,
  ru: /(?<![\p{L}])(хук|ядро|оболочк)/giu,
  id: /\bkait\b/gi,
};

/**
 * What a text may contain although it holds an inside word: a name, a file or a
 * command the user is told to find or type. Nothing else.
 */
const ALLOWED_TOKENS = [
  { token: "peika-hook", reason: "the relay's file name, in the message that says it is missing" },
  { token: "nb-hook", reason: "the relay's file name in an older install, in a path the user may read" },
  { token: "hooks.json", reason: "the file of an agent's own, named in the message of its install" },
  { token: "/hooks", reason: "Codex's own command, typed by the user" },
];

/**
 * A hit that is an ordinary word in its sentence: { key, word, reason }. The
 * list starts empty and every entry must still match, so it cannot rot.
 */
const EXCEPTIONS = [];

const ARABIC_MARKS = /[ً-ٰٟ]/g;

/** What `text` holds from the inside, in `lang`, once the allowed tokens are out. */
export function insideWords(text, lang) {
  let rest = text;
  for (const { token } of ALLOWED_TOKENS) rest = rest.split(token).join(" ");
  if (lang === "ar") rest = rest.replace(ARABIC_MARKS, "");
  const found = [];
  for (const re of [INSIDE, PER_LANGUAGE[lang]]) {
    if (!re) continue;
    for (const m of rest.matchAll(re)) found.push(m[0]);
  }
  return found;
}

/** Every [key, lang, text] of one table: English is the key, a plural is every form. */
function* texts(table) {
  for (const [key, entry] of Object.entries(table.strings)) {
    yield [key, "en", key];
    for (const [lang, value] of Object.entries(entry)) {
      for (const form of typeof value === "string" ? [value] : Object.values(value)) yield [key, lang, form];
    }
  }
}

/** Every hit of both files: { file, key, lang, word }. */
function allHits() {
  const hits = [];
  for (const file of ["strings.json", "extra.json"]) {
    for (const [key, lang, text] of texts(read(file))) {
      for (const word of insideWords(text, lang)) hits.push({ file, key, lang, word });
    }
  }
  return hits;
}

const excepted = (hit) => EXCEPTIONS.some((e) => e.key === hit.key && e.word.toLowerCase() === hit.word.toLowerCase());

test("no text of the app uses a word of the inside of Peika, in any of the ten languages", () => {
  const bad = allHits().filter((hit) => !excepted(hit));
  assert.deepEqual(
    bad.map((h) => `${h.file} [${h.lang}] "${h.word}" in: ${h.key.slice(0, 80)}`),
    [],
  );
});

test("every exception still matches, and has a reason", () => {
  const hits = allHits();
  for (const e of EXCEPTIONS) {
    assert.ok(e.reason && e.reason.length > 10, `exception "${e.key}": no reason`);
    assert.ok(
      hits.some((h) => h.key === e.key && h.word.toLowerCase() === e.word.toLowerCase()),
      `exception "${e.key}" / "${e.word}" no longer matches: remove it`,
    );
  }
});

test("every allowed token has a reason", () => {
  for (const a of ALLOWED_TOKENS) assert.ok(a.reason.length > 10, a.token);
});

// ── The scan itself, on made-up texts ────────────────────────────────────────

test("the scan finds the word, in every case and plural", () => {
  assert.deepEqual(insideWords("Your hooks", "en"), ["hooks"]);
  assert.deepEqual(insideWords("Hooks installed", "en"), ["Hooks"]);
  assert.deepEqual(insideWords("Peika is hooked into it", "en"), ["hooked"]);
  assert.deepEqual(insideWords("The kernel and its capabilities and manifest", "en"), ["kernel", "capabilities", "manifest"]);
  assert.deepEqual(insideWords("Установите хуки", "ru"), ["хук"]);
  assert.deepEqual(insideWords("Instala los hooks", "es"), ["hooks"]);
  assert.deepEqual(insideWords("Instalar o gancho", "pt-BR"), ["gancho"]);
  assert.deepEqual(insideWords("Installer les crochets", "fr"), ["crochet"]);
  assert.deepEqual(insideWords("Pasang kait", "id"), ["kait"]);
  assert.deepEqual(insideWords("安装钩子", "zh-Hans"), ["钩子"]);
  assert.deepEqual(insideWords("हुक इंस्टॉल करें", "hi"), ["हुक"]);
  assert.deepEqual(insideWords("হুক ইনস্টল করুন", "bn"), ["হুক"]);
});

test("the scan finds the Arabic word with its vowel marks", () => {
  assert.equal(insideWords("رفض Windows خطّاف لوحة المفاتيح", "ar").length, 1);
  assert.equal(insideWords("ثبّت الخطافات", "ar").length, 1);
  assert.equal(insideWords("نواة النظام", "ar").length, 1);
});

test("the allowed tokens do not hit, and what is around them still does", () => {
  assert.deepEqual(insideWords("~/.gemini/config/hooks.json", "en"), []);
  assert.deepEqual(insideWords("run /hooks in Codex", "en"), []);
  assert.deepEqual(insideWords("peika-hook.exe is not in place yet. `cargo build -p peika-hook`", "en"), []);
  assert.deepEqual(insideWords("run /hooks to approve the hooks", "en"), ["hooks"]);
});

test("a shell is a word, not a substring", () => {
  assert.deepEqual(insideWords("PowerShell", "en"), []);
  assert.deepEqual(insideWords("Shellfish", "en"), []);
  assert.deepEqual(insideWords("Open the shell", "en"), ["shell"]);
  assert.deepEqual(insideWords("Spanish tiers", "en"), ["tiers"]);
});

test("a plural entry is scanned in every form", () => {
  const table = { strings: { "{count} items": { "zh-Hans": { one: "{count} 个钩子", other: "{count} 个项目" } } } };
  assert.deepEqual([...texts(table)].filter(([, l, x]) => insideWords(x, l).length).map(([, , x]) => x), ["{count} 个钩子"]);
});
