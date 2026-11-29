// The panic on purpose of the hand test (src-tauri/src/supervisor.rs) exists in a
// debug build only: the variable's name is in one file, under a debug
// `#[cfg]` that a release build leaves out. Read as text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const NAME = "PEIKA_PANIC_PART";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FOLDERS = ["src", "src-tauri/src", "hook/src"];

const sources = FOLDERS.flatMap((folder) =>
  readdirSync(ROOT + folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(rs|ts|json)$/.test(entry.name))
    .map((entry) => `${entry.parentPath ?? entry.path}/${entry.name}`.replaceAll("\\", "/")),
);

test("the variable is named in the supervisor and nowhere else", () => {
  assert.ok(sources.length > 100, "the sources were found");
  const naming = sources.filter((file) => readFileSync(file, "utf8").includes(NAME));
  assert.deepEqual(naming.map((file) => file.slice(file.indexOf("src-tauri/"))), ["src-tauri/src/supervisor.rs"]);
});

test("it is named only inside a module of debug builds", () => {
  const lines = readFileSync(`${ROOT}src-tauri/src/supervisor.rs`, "utf8").split(/\r?\n/);
  const start = lines.findIndex((line, i) => line === "mod debug {" && lines[i - 1] === "#[cfg(debug_assertions)]");
  assert.ok(start > 0, "#[cfg(debug_assertions)] mod debug");
  const end = lines.indexOf("}", start);
  const named = lines.flatMap((line, i) => (line.includes(NAME) ? [i] : []));
  assert.ok(named.length > 0);
  for (const i of named) assert.ok(i > start && i < end, `line ${i + 1}: ${lines[i].trim()}`);
});

test("a release build has the empty function", () => {
  const text = readFileSync(`${ROOT}src-tauri/src/supervisor.rs`, "utf8").replace(/\r\n/g, "\n");
  assert.match(text, /#\[cfg\(not\(debug_assertions\)\)\]\n#\[inline\(always\)\]\npub fn trip\(_part: &str, _point: Point\) \{\}\n/);
  assert.match(text, /#\[cfg\(debug_assertions\)\]\npub use debug::trip;\n/);
});

test("every part is tripped at its start and at work", () => {
  const rust = sources.filter((file) => file.endsWith(".rs")).map((file) => readFileSync(file, "utf8"));
  for (const part of ["RELAY", "VOICE", "FLOW", "ISLAND", "DESKTOP", "SPOTIFY", "SPEAKER"]) {
    for (const point of ["Start", "Work"]) {
      const call = `supervisor::trip(supervisor::${part}, Point::${point})`;
      assert.ok(rust.some((text) => text.includes(call)), call);
    }
  }
});
