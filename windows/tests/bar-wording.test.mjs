// Koro has a bar: no text the app shows still says island or notch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const read = (rel) => readFileSync(root(rel), "utf8");
const sources = (dir, ext) => readdirSync(root(dir), { recursive: true }).map(String).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f.replaceAll("\\", "/")}`);
/** The old names, in English and in each language the app speaks. */
const OLD = /island|notch|岛|刘海|आइलैंड|नॉच|द्वीप|\bislas?\b|الجزيرة|النوتش|\bîle|encoche|আইল্যান্ড|নচ|\bilha|остров|нотч|pulau/i;

test("no translated text of the app says island or notch, in any language", () => {
  const tables = ["src/i18n/strings.json", "src/i18n/extra.json"].map((f) => JSON.parse(read(f)).strings);
  const code = [...sources("src", ".ts"), ...sources("src-tauri/src", ".rs")].map(read).join("\n");
  const used = [...code.matchAll(/(?:\bt|\bN_|\bn_|i18n::t)\(\s*("(?:[^"\\\n]|\\.)*")/g)].map((m) => JSON.parse(m[1]));
  assert.ok(used.length > 50, `${used.length} texts found`);
  for (const key of used) {
    assert.ok(!OLD.test(key), key);
    for (const table of tables) for (const [lang, text] of Object.entries(table[key] ?? {})) assert.ok(!OLD.test(text), `${lang}: ${text}`);
  }
});

test("the settings Koro can name in a receipt, and the line Codex shows, say bar", () => {
  for (const [, label] of read("src/capabilities/settings.ts").matchAll(/label: "([^"]*)"/g)) assert.ok(!OLD.test(label), label);
  const waiting = /const CODEX_WAITING: &str = "([^"]*)";/.exec(read("src-tauri/src/agents.rs"))?.[1] ?? "";
  assert.match(waiting, /\bbar\b/);
  assert.ok(!OLD.test(waiting), waiting);
});

test("plan use is named where it shows, on Home, not in the bar", () => {
  const settings = read("src/plain-settings.ts").split("\n").filter((line) => /id: "plan\.(claude|codex)"/.test(line));
  assert.equal(settings.length, 2);
  for (const line of settings) assert.match(line, /label: t\("Show (Codex plan )?on Home"\)/);
  const names = [...read("src/capabilities/settings.ts").matchAll(/label: "([^"]*plan usage[^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(names, ["Claude plan usage on Home", "Codex plan usage on Home"]);
});
