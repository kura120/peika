// The caller's identity (src-tauri/src/kernel/caller.rs) is made by Peika and
// by nothing else: no text from outside can become a `Caller`, only its own
// constructors make one, and the page sends none. Read as text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(ROOT + path, "utf8").replaceAll("\r\n", "\n");

const RUST = "src-tauri/src";
const KERNEL = `${RUST}/kernel/`;
const CALLER = `${KERNEL}caller.rs`;
const BRIDGE = "src/core/bridge.ts";

/** Every Rust source of the app: its path from windows/, and its text. */
const sources = readdirSync(ROOT + RUST, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".rs"))
  .map((entry) => `${entry.parentPath ?? entry.path}/${entry.name}`.replaceAll("\\", "/"))
  .map((path) => path.slice(path.lastIndexOf(`${RUST}/`)))
  .map((file) => ({ file, text: read(file) }));

/** Comment lines, and whole `/* *\/` comments, left out. A comment after code stays, so as not to cut a string. */
const withoutComments = (text) => text.replace(/^\s*\/\*[\s\S]*?\*\//gm, "").replace(/^\s*\/\/.*$/gm, "");

/** The forms a file of the kernel must not hold: a way in for a `Caller`. */
const WAYS_IN = [
  ["Deserialize", /Deserialize/],
  ["Default", /\bDefault\s+for\s+Caller\b|#\[derive\([^\]]*\bDefault\b[^\]]*\)\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?struct\s+Caller\b/],
  ["From", /\bimpl\b[^;{]*\b(?:Try)?From<[^;{]*\bfor\s+Caller\b/],
];
const waysIn = (text) => WAYS_IN.filter(([, form]) => form.test(text)).map(([name]) => name);

/** A `Caller { … }` written out; `struct`, `impl` and a function's `-> Caller {` are not one. */
const builds = (text) => (withoutComments(text).match(/(?<!\bstruct\s+)(?<!\bimpl\s+)(?<!\bfor\s+)(?<!->\s*)\bCaller\s*\{/g) ?? []).length;

/** The functions whose result is, or holds, a `Caller` (`Self` too, in its own file). */
function makers(text, own = false) {
  const result = own ? /\b(?:Caller|Self)\b/ : /\bCaller\b/;
  const found = [];
  for (const [, name, gives] of withoutComments(text).matchAll(/\bfn\s+(\w+)[^{}]*?\)\s*->\s*([^{;]+)[{;]/g)) {
    if (result.test(gives)) found.push(name);
  }
  return found;
}

/** The lines of a TypeScript text that name a caller (not a `CallError`), less the field of `CapabilityCallEvent`. */
function namesCaller(text) {
  const rest = withoutComments(text).replace(
    /(export interface CapabilityCallEvent \{[^}]*?)\n {2}caller\?: \{ readonly kind: "model" \| "driver" \| "shell"; readonly id: string \};/,
    "$1",
  );
  return rest.split("\n").map((line) => line.trim()).filter((line) => /caller(?!ror)/i.test(line));
}

test("the checks see what they should (made-up samples)", () => {
  assert.deepEqual(waysIn("#[derive(Debug, Serialize)]\npub struct Caller {"), []);
  assert.deepEqual(waysIn("#[derive(Debug, Deserialize)]\npub struct Kind;"), ["Deserialize"]);
  assert.deepEqual(waysIn("impl<'de> serde::Deserialize<'de> for Caller {"), ["Deserialize"]);
  assert.deepEqual(waysIn("impl Default for Caller {"), ["Default"]);
  assert.deepEqual(waysIn("#[derive(Debug, Default)]\npub struct Caller {"), ["Default"]);
  assert.deepEqual(waysIn("#[derive(Debug, Default)]\n#[serde(x)]\nstruct Caller {"), ["Default"]);
  assert.deepEqual(waysIn("#[derive(Default)]\npub struct Table {}\npub struct Caller {"), []);
  assert.deepEqual(waysIn("impl From<String> for Caller {"), ["From"]);
  assert.deepEqual(waysIn("impl<'a> From<&'a str> for Caller {"), ["From"]);
  assert.deepEqual(waysIn("impl TryFrom<Value> for Caller {"), ["From"]);
  assert.deepEqual(waysIn("impl From<Caller> for String {"), []);

  assert.equal(builds("let c = Caller { kind, id };"), 1);
  assert.equal(builds("Ok(crate::kernel::caller::Caller{ kind, id })"), 1);
  assert.equal(builds("pub struct Caller {\n}\nimpl Caller {\n}\nimpl X for Caller {\n}\n// Caller { kind }\n"), 0);
  assert.equal(builds("fn who() -> Caller { todo!() }"), 0);

  assert.deepEqual(makers("pub fn fake(id: &str) -> Caller { x }"), ["fake"]);
  assert.deepEqual(makers("fn fake<F: Fn(u8)>(f: F) -> Result<Option<Caller>, Error> {"), ["fake"]);
  assert.deepEqual(makers("fn fake(\n    id: &str,\n) -> Result<caller::Caller, ()>\n{"), ["fake"]);
  assert.deepEqual(makers("fn fake(bytes: [u8; 4]) -> Caller {"), ["fake"]);
  assert.deepEqual(makers("trait T { fn fake(&self) -> Caller; }"), ["fake"]);
  assert.deepEqual(makers("fn new() -> Self {"), []);
  assert.deepEqual(makers("fn new() -> Self {", true), ["new"]);
  assert.deepEqual(makers("fn takes(caller: &Caller) -> bool {"), []);

  const field = '  caller?: { readonly kind: "model" | "driver" | "shell"; readonly id: string };\n';
  assert.deepEqual(namesCaller(`export interface CapabilityCallEvent {\n  id: string;\n${field}}\n// the caller\n`), []);
  assert.equal(namesCaller(`export interface Other {\n${field}}\n`).length, 1);
  assert.equal(namesCaller('call<void>("capability_publish", { tools, caller })').length, 1);
  assert.equal(namesCaller('invoke("x", { "caller": me });').length, 1);
  assert.deepEqual(namesCaller("error: CallError"), []);
});

test("nothing in the kernel lets text become a caller", () => {
  const kernel = sources.filter(({ file }) => file.startsWith(KERNEL));
  for (const file of [CALLER, `${KERNEL}mod.rs`]) assert.ok(kernel.some((source) => source.file === file), file);
  for (const { file, text } of kernel) assert.deepEqual(waysIn(text), [], file);
});

test("a caller is built in kernel/caller.rs only, by its constructors and its command argument", () => {
  assert.ok(sources.length > 40, "the sources were found");
  assert.equal(builds(read(CALLER)), 4);
  assert.deepEqual(makers(read(CALLER), true), ["model", "driver", "voice", "shell", "from_command"]);
  // Voice's identity is given by a live turn (voice_turns.rs): `who` passes a
  // caller on, or makes voice's with `Caller::voice`, and builds none itself.
  const PASSES_ON = {
    [`${KERNEL}voice_turns.rs`]: ["who", "voice"],
    [`${KERNEL}voice_host.rs`]: ["who"],
  };
  for (const { file, text } of sources) {
    if (file === CALLER) continue;
    assert.equal(builds(text), 0, file);
    assert.deepEqual(makers(text), PASSES_ON[file] ?? [], file);
  }
});

test("the page sends no caller", () => {
  assert.deepEqual(namesCaller(read(BRIDGE)), []);
  assert.match(read(BRIDGE), /\n {2}caller\?: /);
});

test("the kernel forbids unsafe code, a wildcard arm, unwrap and expect", () => {
  const lines = read(`${KERNEL}mod.rs`).split("\n");
  for (const attribute of [
    "#![forbid(unsafe_code)]",
    "#![deny(clippy::wildcard_enum_match_arm)]",
    "#![deny(clippy::unwrap_used, clippy::expect_used)]",
  ]) {
    assert.ok(lines.includes(attribute), attribute);
  }
});
