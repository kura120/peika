// The words of the plain theme in ten languages (src/shell/words.json,
// words.ts, locale.ts): that every English text has every language, the same
// placeholders and a length that fits, that no word of the inside of Koro is
// shown, and that every mount draws the language it is given and nothing else.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

const dom = installFakeDom();
// The fake element has no removeEventListener, and the Disposer needs one.
const proto = Object.getPrototypeOf(dom.root());
proto.removeEventListener = function (type, fn) {
  this.listeners.set(type, (this.listeners.get(type) ?? []).filter((x) => x !== fn));
};

const { createStandIn } = await import("../src/contract/index.ts");
const { LOCALES, LOCALE_NAMES, localeOf, dirOf, fill } = await import("../src/shell/locale.ts");
const { shellWords, translate, mapStrings, loadWords, loadAllWords, wordsLoaded } = await import("../src/shell/words.ts");
const { ISLAND_TEXT } = await import("../src/shell/text.ts");
const { WINDOW_TEXT } = await import("../src/shell/window-text.ts");
const { PILL_TEXT, PILL_MESSAGES, pillMessage } = await import("../src/shell/pill-text.ts");
const { CAPTURE_TEXT } = await import("../src/shell/capture-text.ts");
const { BAR_TEXT } = await import("../src/shell/bar-text.ts");
const { mountIsland } = await import("../src/shell/island.ts");
const { orderSessions } = await import("../src/shell/open.ts");
const { drawClosed } = await import("../src/shell/closed.ts");
const { mountWindow } = await import("../src/shell/window.ts");
const { drawPillCard } = await import("../src/shell/pill-card.ts");
const { drawCaptureCard } = await import("../src/shell/capture-card.ts");
const { LANGUAGE_CODES, LANGUAGES, isRtl } = await import("../src/i18n/i18n.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const i18nDir = fileURLToPath(new URL("../src/i18n/", import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const WORDS = readJson(join(shellDir, "words.json")).strings;
const APP = { ...readJson(join(i18nDir, "strings.json")).strings, ...readJson(join(i18nDir, "extra.json")).strings };
const OTHERS = LOCALES.filter((code) => code !== "en");

/** Every string of a value, in order; functions and numbers are skipped. */
function stringsOf(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => stringsOf(item, out));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => stringsOf(item, out));
  return out;
}

const ENGLISH = [...new Set(stringsOf([ISLAND_TEXT, WINDOW_TEXT, PILL_TEXT, PILL_MESSAGES, CAPTURE_TEXT, BAR_TEXT]))].filter((text) => text !== "Koro");
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const length = (text) => Array.from(text).length;

// ---------------------------------------------------------------- coverage

test("every English text of the five objects has an entry, and every entry is still used", () => {
  assert.ok(ENGLISH.length > 80);
  for (const text of ENGLISH) assert.ok(Object.hasOwn(WORDS, text), `no entry for ${JSON.stringify(text)}`);
  for (const key of Object.keys(WORDS)) assert.ok(ENGLISH.includes(key), `the entry ${JSON.stringify(key)} is no longer used: remove it`);
  assert.ok(!Object.hasOwn(WORDS, "Koro"), "the brand name is not an entry");
});

test("every entry has the nine other languages, no more, none empty", () => {
  for (const [key, entry] of Object.entries(WORDS)) {
    assert.deepEqual(Object.keys(entry).sort(), [...OTHERS].sort(), `languages of ${JSON.stringify(key)}`);
    for (const code of OTHERS) {
      assert.equal(typeof entry[code], "string", `${code} of ${JSON.stringify(key)}`);
      assert.ok(entry[code].trim() !== "", `${code} of ${JSON.stringify(key)} is empty`);
      assert.equal(entry[code], entry[code].trim(), `${code} of ${JSON.stringify(key)} starts or ends with a space`);
    }
  }
});

/** Where a value may be the English text, and why. Anything else must differ. */
const SAME_AS_ENGLISH = {
  "Hey Koro": { "zh-Hans": "the wake phrase", "hi": "the wake phrase", "es": "the wake phrase", "ar": "the wake phrase", "fr": "the wake phrase", "bn": "the wake phrase", "pt-BR": "the wake phrase", "ru": "the wake phrase", "id": "the wake phrase" },
  General: { es: "the same word, as in the app" },
  Secrets: { fr: "the same word" },
  Volume: { fr: "the same word", "pt-BR": "the same word", id: "the same word" },
  Terminal: { es: "the same word", fr: "the same word", "pt-BR": "the same word", id: "the same word" },
  Service: { fr: "the same word" },
  Pages: { fr: "the same word" },
  Sessions: { fr: "the same word" },
  Permissions: { fr: "the same word, as in the app" },
  Agent: { fr: "the same word, as in the app" },
  Drivers: { "pt-BR": "driver is the word users know" },
  Model: { id: "the same word, as in the app" },
  File: { id: "the same word, as in the app" },
  Pause: { fr: "the same word, as in the app" },
  Conversation: { fr: "the same word" },
  Conversations: { fr: "the same word" },
  Minutes: { fr: "the same word" },
  Questions: { fr: "the same word, as in the app" },
  Notifications: { fr: "the same word" },
  Agents: { fr: "the same word, as in the app" },
  Actions: { fr: "the same word" },
  Suggestions: { fr: "the same word" },
  Control: { es: "the same word" },
  Session: { fr: "the same word" },
  Folder: { id: "the same word, as in the app" },
  Branch: { "pt-BR": "the same word" },
  "1 file · +{add} −{del}": { id: "the same pattern" },
  "{name}: {state}": { hi: "the same pattern", es: "the same pattern", ar: "the same pattern", bn: "the same pattern", "pt-BR": "the same pattern", ru: "the same pattern", id: "the same pattern" },
  "{n} min": { es: "the same pattern", fr: "the same pattern", "pt-BR": "the same pattern" },
  "{h} h {m} min": { es: "the same pattern", fr: "the same pattern", "pt-BR": "the same pattern" },
  Chats: { es: "the same word", fr: "the same word", "pt-BR": "the same word" },
  Chat: { es: "the same word", fr: "the same word", "pt-BR": "the same word" },
  "Backup → {path}": { "pt-BR": "the same word, as in the app" },
  "Pull requests": { es: "the same words, as in the app", fr: "the same words, as in the app", "pt-BR": "the same words, as in the app" },
  Effort: { fr: "the same word, as in the app" },
  Max: { fr: "the same word, as in the app" },
  Plan: { es: "the same word, as in the app", fr: "the same word, as in the app" },
  Auto: { es: "the same word, as in the app", fr: "the same word, as in the app", "pt-BR": "the same word, as in the app" },
  "Effort {effort}": { fr: "the same word" },
  "{light}: {state}": { hi: "the same pattern", es: "the same pattern", ar: "the same pattern", bn: "the same pattern", "pt-BR": "the same pattern", ru: "the same pattern", id: "the same pattern" },
  ",": { hi: "the same mark", es: "the same mark", fr: "the same mark", bn: "the same mark", "pt-BR": "the same mark", ru: "the same mark", id: "the same mark" },
};

test("no value is the English text unless the word is the same in that language", () => {
  const used = new Set();
  for (const [key, entry] of Object.entries(WORDS)) {
    for (const code of OTHERS) {
      if (entry[code] !== key) continue;
      const reason = SAME_AS_ENGLISH[key]?.[code];
      assert.ok(reason, `${code} of ${JSON.stringify(key)} is the English text`);
      used.add(`${key}|${code}`);
    }
  }
  for (const [key, codes] of Object.entries(SAME_AS_ENGLISH)) {
    for (const code of Object.keys(codes)) assert.ok(used.has(`${key}|${code}`), `the exception ${key} (${code}) is not needed: remove it`);
  }
});

test("every value has the placeholders of its key", () => {
  for (const [key, entry] of Object.entries(WORDS)) {
    for (const code of OTHERS) assert.deepEqual(placeholders(entry[code]), placeholders(key), `${code} of ${JSON.stringify(key)}`);
  }
  assert.deepEqual(placeholders(ISLAND_TEXT.toTarget), ["agent", "title"]);
  assert.deepEqual(placeholders(PILL_MESSAGES.stoppedWith), ["detail"]);
});

// ------------------------------------------------------ the app's own words

/** Where the theme says another word than the app, and why. */
const OVERRIDES = {
  "Draw on it": { id: "the app's \"Gambar di atasnya\" is 17 characters; the capture card's four buttons take 16" },
  Done: { fr: "the app's \"Valider\" is a button; a session that is done is \"Terminé\"", "pt-BR": "the app's \"Concluir\" is a command; a state is \"Concluído\"", bn: "the app's \"হয়েছে\" is a verb form; a state is \"সম্পন্ন\"" },
  Failed: { ru: "the app's \"Ошибка\" is a noun; a state is \"Не удалось\"" },
  "That window runs as administrator, so Koro cannot type into it. The words are copied: press Ctrl+V.": { fr: "the app's text says \"vous\"; the theme says \"tu\" everywhere in French" },
  "Koro could not go back to the window you were in. The words are copied: press Ctrl+V.": { fr: "the app's text says \"vous\"; the theme says \"tu\" everywhere in French" },
  "Windows refused the keystroke. The words are copied: press Ctrl+V.": { fr: "the app's text says \"vous\"; the theme says \"tu\" everywhere in French" },
  Ask: { "zh-Hans": "the permission level is 询问 (ask me first); the app's 提问 is the chat's Ask button" },
  Next: { "zh-Hans": "the app's 下一步 is a wizard's next step; a track is 下一首, as its 上一首 says" },
};

test("a text the app already has is translated as the app translates it", () => {
  let shared = 0;
  for (const key of ENGLISH) {
    const app = APP[key];
    if (!app) continue;
    shared += 1;
    for (const code of OTHERS) {
      if (OVERRIDES[key]?.[code]) {
        assert.notEqual(WORDS[key][code], app[code], `the override ${key} (${code}) says what the app says: remove it`);
      } else {
        assert.equal(WORDS[key][code], app[code], `${code} of ${JSON.stringify(key)} differs from the app`);
      }
    }
  }
  assert.ok(shared >= 30, `only ${shared} shared texts`);
});

// ---------------------------------------------------------- the locale copies

test("the shell's list of languages is the app's", () => {
  assert.deepEqual([...LOCALES], [...LANGUAGE_CODES]);
  assert.deepEqual(LOCALE_NAMES, LANGUAGES);
  for (const code of LOCALES) assert.equal(dirOf(code) === "rtl", isRtl(code), code);
  assert.deepEqual(LOCALES.filter((code) => dirOf(code) === "rtl"), ["ar"]);
});

test("localeOf reads a tag as the app reads a language", () => {
  for (const code of LOCALES) assert.equal(localeOf(code), code);
  for (const tag of ["pt", "pt-PT", "pt_pt", "PT-br"]) assert.equal(localeOf(tag), "pt-BR", tag);
  for (const tag of ["zh", "zh-CN", "zh-SG", "zh-Hans-CN"]) assert.equal(localeOf(tag), "zh-Hans", tag);
  for (const tag of ["zh-Hant", "zh-TW", "zh-HK", "zh-MO", "zh-Hant-TW"]) assert.equal(localeOf(tag), "en", tag);
  for (const tag of ["fr-CA", "ar-EG", "es-419", "ru-RU"]) assert.equal(localeOf(tag), tag.slice(0, 2), tag);
  for (const tag of [undefined, "", "xx", "de", "klingon", "Koro"]) assert.equal(localeOf(tag), "en", String(tag));
});

test("fill replaces {name} and leaves what it does not know", () => {
  assert.equal(fill("To {title} · {agent}", { title: "web", agent: "Codex" }), "To web · Codex");
  assert.equal(fill("a {x} b {y}", { x: 1 }), "a 1 b {y}");
  assert.equal(fill("none"), "none");
  assert.equal(fill("{x}", { x: "{y}", y: "no" }), "{y}", "a value is not read again");
  assert.equal(fill("{toString}", {}), "{toString}", "a name from the object's prototype is unknown");
});

test("a language's words are read only when asked for; until then it shows in English", async () => {
  assert.equal(wordsLoaded("en"), true);
  for (const code of OTHERS) assert.equal(wordsLoaded(code), false, code);
  assert.equal(translate("Allow", "fr"), "Allow", "French not read yet");
  await loadWords("fr-CA");
  assert.equal(wordsLoaded("fr"), true, "a tag reads its language");
  assert.equal(translate("Allow", "fr"), "Autoriser");
  assert.equal(wordsLoaded("es"), false, "the others stay unread");
  await loadAllWords();
  for (const code of LOCALES) assert.equal(wordsLoaded(code), true, code);
});

test("translate and shellWords fall back to English, and walk what they are given", () => {
  assert.equal(translate("Allow"), "Allow");
  assert.equal(translate("Allow", "xx"), "Allow");
  assert.equal(translate("Allow", "fr"), "Autoriser");
  assert.equal(translate("Not an entry", "fr"), "Not an entry");
  assert.equal(translate("To {title} · {agent}", "es", { title: "a", agent: "b" }), "Para a · b");
  assert.deepEqual(shellWords().island, ISLAND_TEXT);
  assert.deepEqual(shellWords("en").window, WINDOW_TEXT);
  assert.deepEqual(shellWords("zh-Hant").capture.copy, CAPTURE_TEXT.copy);
  assert.equal(shellWords("peika").pill.cancel, "Cancel");
  const fr = shellWords("fr");
  assert.equal(fr.island.name, "Koro", "the brand name stays");
  assert.equal(fr.window.permissions.levels.allow, "Autoriser");
  assert.equal(fr.capture.size(640, 480), "640 × 480", "a function is copied as it is");
  // Arrays and nested objects.
  const mapped = mapStrings({ list: ["Allow", { deep: "Never" }], n: 3, f: () => 1 }, (text) => text.toUpperCase());
  assert.deepEqual(mapped.list, ["ALLOW", { deep: "NEVER" }]);
  assert.equal(mapped.n, 3);
  assert.equal(mapped.f(), 1);
});

// ---------------------------------------------------------- length limits

const longest = (texts, limit, name, t) => {
  let worst = { code: "en", text: "", n: 0 };
  for (const code of LOCALES) {
    for (const text of texts) {
      const value = translate(text, code);
      const n = length(value);
      assert.ok(n <= limit, `${name}: ${code} ${JSON.stringify(value)} is ${n} characters, the limit is ${limit}`);
      if (n > worst.n) worst = { code, text: value, n };
    }
  }
  t.diagnostic(`${name}: the longest is ${worst.code} ${JSON.stringify(worst.text)} (${worst.n} of ${limit})`);
};

test("buttons, levels, statuses and page names fit their boxes", (t) => {
  longest(
    [ISLAND_TEXT.open, ISLAND_TEXT.terminal, ISLAND_TEXT.tellIt, ISLAND_TEXT.showMe, ISLAND_TEXT.pin, ISLAND_TEXT.haveItFixed, ISLAND_TEXT.send, PILL_TEXT.cancel, PILL_TEXT.paste, CAPTURE_TEXT.copy, CAPTURE_TEXT.ask, CAPTURE_TEXT.draw, CAPTURE_TEXT.close, WINDOW_TEXT.history.undo, WINDOW_TEXT.history.forget],
    18,
    "buttons",
    t,
  );
  longest([CAPTURE_TEXT.paste, CAPTURE_TEXT.copy, CAPTURE_TEXT.ask, CAPTURE_TEXT.draw], 16, "capture buttons", t);
  longest(Object.values(WINDOW_TEXT.permissions.levels), 12, "levels", t);
  longest([ISLAND_TEXT.needsYou, ISLAND_TEXT.done, ISLAND_TEXT.failed, ISLAND_TEXT.working, WINDOW_TEXT.drivers.states.running, WINDOW_TEXT.drivers.states.stopped, WINDOW_TEXT.drivers.states.failed], 16, "status words", t);
  longest([...Object.values(WINDOW_TEXT.groups), WINDOW_TEXT.models.label, WINDOW_TEXT.permissions.label, WINDOW_TEXT.drivers.label, WINDOW_TEXT.history.label], 22, "page and group names", t);
});

test("the bar's button words, part names and item names fit their boxes", (t) => {
  const b = BAR_TEXT;
  longest([b.stop, b.close, b.more, b.running.suggest, b.running.stopAll, b.lights.turnOn, b.lights.turnOff, ...Object.values(b.yours.modes)], 18, "bar buttons", t);
  longest([b.remove, b.send, b.settings, b.timers.start, b.happened.undo, b.music.previous, b.music.play, b.music.pause, b.music.next, b.quick.light, b.quick.dark, b.quick.follow], 18, "the buttons of the panels", t);
  longest([b.voice.sendNow, b.voice.cancel, b.voice.tryAgain, b.voice.copy, b.voice.copied, b.voice.undo, b.voice.allTimers, b.voice.followUp], 26, "the buttons of the voice", t);
  longest([b.quick.notReady, b.quick.notInThisLook], 32, "the note on a look that is not ready", t);
  longest([b.asking.keepHere], 36, "the button that keeps a question here", t);
  longest([b.items.used, b.items.happened, b.timers.minutes, b.quick.quiet, b.quick.voice, b.quick.look], 22, "item and row names", t);
  longest(Object.values(b.yours.parts), 22, "bar part names", t);
  longest([b.who.title, b.running.item, b.running.title, b.lights.title, b.yours.title], 26, "bar item and panel names", t);
  longest([b.ask], 30, "the ask field", t);
  longest([...Object.values(b.lights.names), ...Object.values(b.lights.states), b.who.nobody, b.who.now], 24, "bar state words", t);
});

// -------------------------------------------------- the scan for inner words

/** Words of the inside of Koro, in Latin script, as whole words. */
const LATIN = /\b(?:kernel|capabilit(?:y|ies)|manifests?|tiers?|mcp|pipes?|shells?|hooks?)\b/i;
/** The technical loan words for hook, kernel and shell, by language. */
const LOAN = {
  "zh-Hans": ["钩子", "内核", "外壳"],
  hi: ["हुक", "कर्नेल", "शेल"],
  es: ["gancho", "kernel"],
  ar: ["خطاف", "نواة النظام"],
  fr: ["crochet", "noyau"],
  bn: ["হুক", "কার্নেল", "শেল"],
  "pt-BR": ["gancho", "kernel"],
  ru: ["хук", "ядро", "оболочка"],
  id: ["kait", "kernel"],
};
const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A loan word on its own: not inside a longer word (Chinese and Arabic have no spaces, so they match anywhere). */
const loanPattern = (word, code) =>
  code === "zh-Hans" || code === "ar" ? new RegExp(escape(word), "iu") : new RegExp(`(?<![\\p{L}\\p{M}])${escape(word)}(?![\\p{L}\\p{M}])`, "iu");

/** What `text` holds that belongs to the inside of Koro, in `code`'s language. */
function innerWords(text, code) {
  const hits = [];
  const latin = LATIN.exec(text);
  if (latin) hits.push(latin[0]);
  for (const word of LOAN[code] ?? []) if (loanPattern(word, code).test(text)) hits.push(word);
  return hits;
}

/** An ordinary word in a sentence, or a name the design gives: { text, word, reason }. */
const EXCEPTIONS = [
  { text: "Capabilities", word: "Capabilities", reason: "the design's own name for what Koro may see, hear and do (Home's Capabilities card, the menu's row and flyout)" },
  { text: "More: Quiet, capabilities, Home and Settings", word: "capabilities", reason: "the menu's Capabilities row, named as the design names it" },
];

test("the scan hits what it must and spares what it must", () => {
  for (const text of ["Open the kernel", "the Kernel's door", "MCP server", "a hook", "Hooks", "the shell", "capability", "Capabilities", "manifest", "tier 2", "pipe"]) {
    assert.ok(innerWords(text, "en").length > 0, text);
  }
  for (const text of ["shellfish and pipelines", "a skeleton hooked", "tiered", "Koro"]) assert.deepEqual(innerWords(text, "en"), [], text);
  const loan = { "zh-Hans": "打开内核", hi: "यह हुक है", es: "el gancho", ar: "أضف الخطافات", fr: "le noyau", bn: "এই শেল", "pt-BR": "um gancho", ru: "это хук", id: "ini kait" };
  for (const [code, text] of Object.entries(loan)) assert.ok(innerWords(text, code).length > 0, `${code} ${text}`);
  for (const [code, text] of Object.entries({ hi: "शेल्फ पर", es: "un ganchoso", id: "terkait dengan itu", ru: "хукер", fr: "un noyaux" })) {
    assert.deepEqual(innerWords(text, code), [], `${code} ${text}`);
  }
  assert.deepEqual(innerWords("el gancho", "fr"), [], "a loan word is read in its own language only");
});

test("no shown text, in any of the ten languages, holds a word of the inside of Koro", () => {
  const used = new Set();
  for (const key of ENGLISH) {
    for (const code of LOCALES) {
      const text = code === "en" ? key : WORDS[key][code];
      for (const word of innerWords(text, code)) {
        const at = EXCEPTIONS.findIndex((x) => x.text === text && x.word.toLowerCase() === word.toLowerCase());
        assert.ok(at >= 0, `${code} ${JSON.stringify(text)} holds ${JSON.stringify(word)}`);
        used.add(at);
      }
    }
  }
  EXCEPTIONS.forEach((x, i) => {
    assert.ok(x.reason, "an exception says why");
    assert.ok(used.has(i), `the exception for ${JSON.stringify(x.word)} is not needed: remove it`);
  });
  assert.ok(EXCEPTIONS.length <= 3, "the list of exceptions is short");
});

// ------------------------------------------------------------- no glue

test("no English text starts or ends with a space, and no drawing file glues sentences", () => {
  for (const text of ENGLISH) assert.equal(text, text.trim(), JSON.stringify(text));
  const drawing = readdirSync(shellDir).filter((file) => file.endsWith(".ts") && !/^(text|window-text|pill-text|capture-text|bar-text|words|locale|icons)\.ts$/.test(file));
  assert.ok(drawing.length >= 12);
  for (const file of drawing) {
    const text = readFileSync(join(shellDir, file), "utf8");
    const code = text.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!/\b(?:ISLAND|CAPTURE|PILL)_TEXT\b/.test(code), `${file} reads an English object: it must read the words it was given`);
    if (!/^page-/.test(file)) assert.ok(!/\bWINDOW_TEXT\b/.test(code.replace(/import[^;]*;/g, "").replace(/typeof WINDOW_TEXT/g, "")), `${file} reads WINDOW_TEXT`);
    assert.ok(!/(?:words|\bT|text)\.[\w.\[\]]+\s*\+(?!\+)/.test(code), `${file} adds to a word`);
    assert.ok(!/\+\s*(?:words|\bT|text)\.[\w.]+/.test(code), `${file} adds a word to something`);
    for (const m of code.matchAll(/`[^`]*`/g)) {
      const ours = (m[0].match(/\$\{\s*(?:words|T|text)\.[^}]*\}/g) ?? []).length;
      assert.ok(ours <= 1, `${file} puts two words into one template: ${m[0]}`);
    }
  }
});

// ------------------------------------------------------------ behaviour

const leaks = watchLeaks();
afterEach(() => leaks.clear());

function makeRoot() {
  const root = dom.root();
  root.removeEventListener = (type, fn) => {
    root.listeners.set(type, (root.listeners.get(type) ?? []).filter((x) => x !== fn));
  };
  return root;
}

function makeHost() {
  const standIn = createStandIn();
  return {
    version: standIn.version,
    snapshot: () => standIn.snapshot(),
    subscribe: (listener) => standIn.subscribe(listener),
    ask: () => Promise.resolve({ ok: true }),
    controls: standIn.controls,
  };
}

const withClass = (root, name) => root.find(`.${name}`);
/** What WORDS says for an English text, or the text itself for English. */
const say = (text, code) => (code === "en" ? text : WORDS[text][code]);
const everyLocale = LOCALES;

test("without a locale, an unknown one or a Traditional Chinese one, the island draws today's English", () => {
  for (const options of [{}, { locale: undefined }, { locale: "xx" }, { locale: "zh-TW" }, { locale: "" }]) {
    const root = makeRoot();
    const stop = mountIsland(root, makeHost(), { ...options, open: true });
    const island = withClass(root, "pk-island")[0];
    assert.equal(island.getAttribute("lang"), "en");
    assert.equal(island.getAttribute("dir"), "ltr");
    assert.match(withClass(root, "pk-open-recap")[0].textContent, /^While you were out: api finished/);
    assert.equal(withClass(root, "pk-open-input")[0].placeholder, ISLAND_TEXT.placeholder);
    stop();
  }
});

test("the open island draws its words in every language, and its element carries lang and dir", () => {
  for (const code of everyLocale) {
    const host = makeHost();
    const root = makeRoot();
    const stop = mountIsland(root, host, { open: true, locale: code });
    const island = withClass(root, "pk-island")[0];
    assert.equal(island.getAttribute("lang"), code);
    assert.equal(island.getAttribute("dir"), code === "ar" ? "rtl" : "ltr", code);
    assert.equal(root.getAttribute("lang"), null, "the root is the page's");
    assert.equal(root.getAttribute("dir"), null, "the root is the page's");
    assert.equal(withClass(root, "pk-open-input")[0].placeholder, say("Ask, or tell Koro what to do", code), code);
    assert.equal(withClass(root, "pk-open")[0].getAttribute("aria-label"), "Koro");
    const recap = withClass(root, "pk-open-recap")[0].textContent;
    assert.ok(recap.startsWith(`${say("While you were out:", code)} `), `${code}: ${recap}`);
    const statuses = withClass(root, "pk-open-status").map((s) => s.textContent);
    assert.deepEqual(statuses, [say("Needs you", code), say("Working", code), say("Done", code)], code);
    const labels = root.find("button").map((b) => b.getAttribute("aria-label")).filter(Boolean);
    assert.ok(labels.includes(say("Settings", code)), `${code}: the gear`);
    assert.ok(labels.includes(say("Send", code)), `${code}: send`);
    assert.ok(labels.includes(say("Talk", code)), `${code}: mic`);
    const actions = withClass(root, "pk-open-actions")[0].find("button").map((b) => b.textContent);
    assert.deepEqual(actions, [say("Open", code), say("Terminal", code), say("Tell it…", code)], code);
    // The chip is one text, filled.
    withClass(root, "pk-open-actions")[0].find("button")[2].fire("click");
    const row = orderSessions(host.snapshot().sessions)[0];
    const chip = withClass(root, "pk-chip-to")[0].textContent;
    assert.equal(chip, translate("To {title} · {agent}", code, { title: row.title, agent: row.agent.name }), code);
    assert.ok(chip.includes(row.title) && chip.includes(row.agent.name), chip);
    stop();
    assert.equal(root.children.length, 0, `${code}: nothing is left in the root`);
  }
});

test("the closed and request islands draw their hidden words in the language", () => {
  for (const code of everyLocale) {
    const root = makeRoot();
    const host = makeHost();
    const stop = mountIsland(root, host, { locale: code });
    // The stand-in starts with a request.
    const hidden = withClass(root, "pk-hidden").map((n) => n.textContent);
    assert.ok(hidden.includes(say("Open Koro", code)), `${code}: ${hidden}`);
    assert.equal(withClass(root, "pk-island")[0].getAttribute("dir"), code === "ar" ? "rtl" : "ltr");
    stop();
  }
});

test("the window draws its frame and every page in the language, right to left only in Arabic", () => {
  for (const code of everyLocale) {
    const root = makeRoot();
    const stop = mountWindow(root, makeHost(), { locale: code }).dispose;
    const win = withClass(root, "pk-win")[0];
    assert.equal(win.getAttribute("lang"), code);
    assert.equal(win.getAttribute("dir"), code === "ar" ? "rtl" : "ltr");
    assert.equal(root.getAttribute("lang"), null);
    assert.equal(root.getAttribute("dir"), null);
    assert.equal(win.getAttribute("aria-label"), "Koro");
    assert.equal(win.find("nav")[0].getAttribute("aria-label"), say("Pages", code));
    assert.deepEqual(
      withClass(root, "pk-win-group").map((n) => n.textContent),
      [say("AI models", code), say("Add-ons", code), say("Activity", code)],
      code,
    );
    const items = withClass(root, "pk-win-item");
    assert.deepEqual(items.map((n) => n.textContent), [say("Models", code), say("Permissions", code), say("Drivers", code), say("History", code)], code);
    for (const [index, key] of [["1", "Permissions"], ["2", "Drivers"], ["3", "History"]]) {
      items[Number(index)].fire("click");
      assert.equal(withClass(root, "pk-win-title")[0].textContent, say(key, code), code);
    }
    // Drivers: kinds, origins, states and what they need come from the table.
    items[2].fire("click");
    const page = withClass(root, "pk-win-page")[0];
    const tags = withClass(page, "pk-win-tag").map((n) => n.textContent);
    for (const text of tags) assert.ok([say("Model", code), say("Agent", code), say("Service", code), say("Built in", code), say("Verified", code), say("Added by you", code)].includes(text), `${code}: ${text}`);
    const subs = withClass(page, "pk-win-drv-sub").map((n) => n.textContent);
    assert.ok(subs.includes(say("What it needs", code)) && subs.includes(say("What it adds", code)), `${code}: ${subs}`);
    // Permissions: three levels in the language.
    items[1].fire("click");
    const levels = withClass(withClass(root, "pk-win-page")[0], "pk-win-seg-btn").map((n) => n.textContent);
    assert.deepEqual([...new Set(levels)], [say("Allow", code), say("Ask", code), say("Never", code)], code);
    assert.equal(withClass(root, "pk-win-note")[0].textContent, say(WINDOW_TEXT.permissions.always, code));
    // History: Undo and Forget.
    items[3].fire("click");
    const acts = withClass(withClass(root, "pk-win-page")[0], "pk-win-hrow-actions").flatMap((a) => a.find("button").map((b) => b.textContent));
    assert.ok(acts.includes(say("Forget", code)), `${code}: ${acts}`);
    stop();
    assert.equal(root.children.length, 0, `${code}: nothing is left in the root`);
  }
});

test("the pill draws its captions and messages in the language", () => {
  const none = { message: "", detail: "" };
  for (const code of everyLocale) {
    const card = drawPillCard({ onCancel() {}, onPaste() {} }, { locale: code });
    assert.equal(card.node.getAttribute("lang"), code);
    assert.equal(card.node.getAttribute("dir"), code === "ar" ? "rtl" : "ltr");
    const caption = () => withClass(card.node, "pk-pill-caption")[0].textContent;
    const cases = [
      [{ state: "listening", ...none }, "Listening…"],
      [{ state: "locked", ...none }, "Hands-free"],
      [{ state: "working", ...none }, "Writing it down…"],
      [{ state: "cleaning", message: "translate", detail: "" }, "Translating…"],
      [{ state: "cleaning", ...none }, "Cleaning up…"],
      [{ state: "message", message: "empty", detail: "" }, "Nothing was heard."],
      [{ state: "message", message: "noengine", detail: "" }, PILL_MESSAGES.noengine],
      [{ state: "message", message: "asheard", detail: "unavailable" }, PILL_MESSAGES.asheard.unavailable],
      [{ state: "message", message: "other", detail: "no microphone" }, null],
    ];
    for (const [view, english] of cases) {
      card.show(view);
      const expected = english === null ? translate("Dictation stopped: {detail}", code, { detail: "no microphone" }) : say(english, code);
      assert.equal(caption(), expected, `${code} ${view.state} ${view.message}`);
    }
    card.show({ state: "locked", ...none });
    const titles = card.node.find("button").map((b) => b.title);
    assert.deepEqual(titles, [say("Cancel", code), say("Paste", code)], code);
    card.dispose();
  }
});

test("pillMessage is the same English as before without words, and follows the words given", () => {
  const before = {
    empty: "Nothing was heard.",
    noengine: "Dictation needs the speech engine: download it in Settings → Voice.",
    busy: "Still writing down the last words.",
    elevated: "That window runs as administrator, so Koro cannot type into it. The words are copied: press Ctrl+V.",
    away: "Koro could not go back to the window you were in. The words are copied: press Ctrl+V.",
    copied: "Windows refused the keystroke. The words are copied: press Ctrl+V.",
  };
  for (const [code, text] of Object.entries(before)) assert.equal(pillMessage(code, ""), text, code);
  assert.equal(pillMessage("asheard", "slow"), "The clean-up took too long, so the words are pasted as heard.");
  assert.equal(pillMessage("asheard", "unavailable"), "The clean-up has no provider ready (Settings → Dictation), so the words are pasted as heard.");
  assert.equal(pillMessage("asheard", "x"), "The clean-up did not work, so the words are pasted as heard.");
  assert.equal(pillMessage("asheard", ""), "The clean-up did not work, so the words are pasted as heard.");
  assert.equal(pillMessage("other", "the microphone was unplugged"), "Dictation stopped: the microphone was unplugged");
  assert.equal(pillMessage("other", ""), "Dictation stopped.");
  assert.equal(pillMessage("other", "{detail}"), "Dictation stopped: {detail}");
  for (const code of OTHERS) {
    const words = shellWords(code).pill;
    assert.equal(pillMessage("busy", "", words), WORDS["Still writing down the last words."][code]);
    assert.equal(pillMessage("x", "", words), WORDS["Dictation stopped."][code]);
    assert.equal(pillMessage("x", "why", words), WORDS["Dictation stopped: {detail}"][code].replace("{detail}", "why"));
  }
});

test("the capture card draws its buttons in the language, with Latin digits", () => {
  const thumb = "data:image/png;base64,AAAA";
  for (const code of everyLocale) {
    let now = 0;
    const card = drawCaptureCard({ onPaste() {}, onCopy() {}, onAsk() {}, onDraw() {}, onClose() {} }, () => now, { locale: code });
    assert.equal(card.node.getAttribute("lang"), code);
    assert.equal(card.node.getAttribute("dir"), code === "ar" ? "rtl" : "ltr");
    assert.equal(card.node.getAttribute("aria-label"), say("Screen picture", code));
    card.show({ width: 1280, height: 720, thumb });
    assert.deepEqual(
      withClass(card.node, "pk-capture-buttons")[0].find("button").map((b) => b.textContent),
      [say("Paste", code), say("Copy", code), say("Ask", code), say("Draw on it", code)],
      code,
    );
    assert.equal(withClass(card.node, "pk-capture-size")[0].textContent, "1280 × 720", "digits stay Latin");
    assert.equal(card.node.find("button").at(-1).getAttribute("aria-label"), say("Close", code));
    card.dispose();
  }
});

test("two mounts in two languages on one page do not change each other", () => {
  const rootEn = makeRoot();
  const rootAr = makeRoot();
  const stopEn = mountIsland(rootEn, makeHost(), { open: true });
  const stopAr = mountIsland(rootAr, makeHost(), { open: true, locale: "ar" });
  const winRu = makeRoot();
  const stopRu = mountWindow(winRu, makeHost(), { locale: "ru" }).dispose;
  const pillFr = drawPillCard({ onCancel() {}, onPaste() {} }, { locale: "fr" });
  const pillEn = drawPillCard({ onCancel() {}, onPaste() {} });
  pillFr.show({ state: "listening", message: "", detail: "" });
  pillEn.show({ state: "listening", message: "", detail: "" });
  const placeholder = (root) => withClass(root, "pk-open-input")[0].placeholder;
  assert.equal(placeholder(rootEn), "Ask, or tell Koro what to do");
  assert.equal(placeholder(rootAr), WORDS["Ask, or tell Koro what to do"].ar);
  assert.equal(withClass(winRu, "pk-win-item")[0].textContent, "Модели");
  assert.equal(withClass(pillFr.node, "pk-pill-caption")[0].textContent, "Je t’écoute…");
  assert.equal(withClass(pillEn.node, "pk-pill-caption")[0].textContent, "Listening…");
  assert.equal(withClass(rootEn, "pk-island")[0].getAttribute("dir"), "ltr");
  assert.equal(withClass(rootAr, "pk-island")[0].getAttribute("dir"), "rtl");
  stopAr();
  assert.equal(placeholder(rootEn), "Ask, or tell Koro what to do");
  assert.equal(withClass(winRu, "pk-win-item")[0].textContent, "Модели");
  stopEn();
  stopRu();
  pillFr.dispose();
  pillEn.dispose();
});

test("after the returned function runs, nothing is left, in every language", () => {
  for (const code of everyLocale) {
    leaks.clear();
    try {
      const root = makeRoot();
      const stopIsland = mountIsland(root, makeHost(), { open: true, locale: code });
      const win = makeRoot();
      const handle = mountWindow(win, makeHost(), { locale: code });
      const pill = drawPillCard({ onCancel() {}, onPaste() {} }, { locale: code });
      pill.show({ state: "listening", message: "", detail: "" });
      pill.level(0.5);
      const capture = drawCaptureCard({ onPaste() {}, onCopy() {}, onAsk() {}, onDraw() {}, onClose() {} }, () => 0, { locale: code });
      capture.show({ width: 10, height: 10, thumb: "data:image/png;base64,AAAA" });
      stopIsland();
      stopIsland();
      handle.dispose();
      handle.dispose();
      pill.dispose();
      capture.dispose();
      assert.equal(root.children.length, 0, `${code}: the island's element is gone`);
      assert.equal(win.children.length, 0, `${code}: the window's element is gone`);
      leaks.assertNone(`mounts in ${code}`);
    } finally {
      leaks.clear();
    }
  }
});

// ---------------------------------------------------------------- bidi, tone

test("French speaks to the user as tu, with the straight apostrophe, in every text of the theme", () => {
  for (const key of ENGLISH) {
    const fr = WORDS[key].fr;
    assert.ok(!/\b(?:vous|votre|vos)\b|[a-zé]ez\b|ez-/i.test(fr.replace(/\b(?:Réglages|Sessions|Modèles|Permissions|Pages|Extensions|Pilotes|Prêt|Vérifié|Arrêté|Échoué|Intégré|Ajouté|Annuler|Répondez)\b/g, "")), `${JSON.stringify(fr)} is formal`);
    if (!APP[key]) assert.ok(!fr.includes("\u2019"), `${JSON.stringify(fr)} has a curly apostrophe`);
  }
  assert.equal(WORDS["Koro could not do that. Try again."].fr, "Koro n'a pas pu le faire. Réessaie.");
});

test("a count of working agents is one text, filled", () => {
  for (const code of LOCALES) {
    const snap = { ...makeHost().snapshot(), waiting: [] };
    const node = drawClosed(snap, null, () => {}, shellWords(code).island);
    const hidden = node.find("span").filter((n) => n.classList.contains("pk-hidden")).map((n) => n.textContent);
    const expected = translate("Working: {count}", code, { count: snap.sessions.filter((r) => r.state === "working").length });
    assert.ok(hidden.includes(expected), `${code}: ${hidden}`);
  }
  assert.equal(translate("Working: {count}", "en", { count: 2 }), "Working: 2");
});

/** The texts of the bdi elements under `root`, and the text nodes of `root` outside any bdi, joined. */
function isolated(root) {
  const inside = root.find("bdi").map((n) => n.textContent);
  const outside = [];
  const walk = (node, inBdi) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        if (!inBdi) outside.push(c.data);
      } else walk(c, inBdi || c.tagName === "BDI");
    }
  };
  walk(root, false);
  return { inside, outside: outside.join("|") };
}

test("text that comes from data is set apart in a bdi, in every language", () => {
  const data = { title: "1 review", agent: "Codex 2", detail: "Waits for 3 files", summary: "runs npm 4" };
  for (const code of LOCALES) {
    const host = makeHost();
    host.controls.addSession({ id: "s-bidi", title: data.title, agent: { id: "x", name: data.agent, color: "#123456" }, state: "needs-you", detail: data.detail });
    const root = makeRoot();
    const stop = mountIsland(root, host, { open: true, locale: code });
    // The first row is the new one (it needs the user and was added last, so look at all of them).
    const rows = withClass(root, "pk-open-row");
    const mine = rows.find((r) => r.textContent.includes(data.title));
    const found = isolated(mine).inside;
    assert.ok(found.includes(data.title) && found.includes(data.agent), `${code}: row ${found}`);
    mine.fire("click");
    assert.ok(isolated(withClass(root, "pk-open-detail")[0]).inside.includes(data.detail), `${code}: detail`);
    // The recap items and the watched lines are data too.
    const bar = isolated(withClass(root, "pk-open-bar")[0]);
    for (const item of host.snapshot().waiting.filter((i) => i.kind !== "watch")) assert.ok(bar.inside.includes(item.text), `${code}: recap ${item.text}`);
    for (const item of host.snapshot().waiting.filter((i) => i.kind === "watch")) {
      assert.ok(isolated(withClass(root, "pk-open-list")[0]).inside.includes(item.text), `${code}: watch ${item.text}`);
    }
    // The chip is one filled text; title and agent are set apart on their own.
    withClass(root, "pk-open-actions")[0].find("button")[2].fire("click");
    const chip = isolated(withClass(root, "pk-chip-to")[0]);
    assert.deepEqual(chip.inside, [data.title, data.agent], `${code}: chip`);
    stop();
  }
  // The request line: the session's name and the summary, each on its own.
  for (const code of ["ar", "en"]) {
    const host = makeHost();
    const root = makeRoot();
    const stop = mountIsland(root, host, { locale: code });
    const request = host.snapshot().requests[0];
    const line = isolated(withClass(root, "pk-request-text")[0]);
    assert.ok(line.inside.includes(request.summary), `${code}: ${line.inside}`);
    assert.equal(line.inside.length, 2);
    assert.equal(line.outside, " · ");
    stop();
  }
});

test("the window sets data apart too: names, jobs, needs, adds and what was done", () => {
  for (const code of ["ar", "en", "ru"]) {
    const host = makeHost();
    const snap = host.snapshot();
    const root = makeRoot();
    const stop = mountWindow(root, host, { locale: code }).dispose;
    const items = withClass(root, "pk-win-item");
    const page = () => withClass(root, "pk-win-page")[0];
    const inside = () => isolated(page()).inside;
    for (const model of snap.models) assert.ok(inside().includes(model.name) && inside().includes(model.job), `${code}: model ${model.name}`);
    items[1].fire("click");
    for (const model of snap.models) assert.ok(inside().includes(model.name), `${code}: permissions ${model.name}`);
    items[2].fire("click");
    for (const driver of snap.drivers) {
      assert.ok(inside().includes(driver.name), `${code}: driver ${driver.name}`);
      for (const line of [...driver.needs, ...driver.adds]) assert.ok(inside().includes(line), `${code}: ${line}`);
    }
    items[3].fire("click");
    for (const entry of snap.history) assert.ok(inside().includes(entry.result), `${code}: history ${entry.result}`);
    stop();
  }
});
