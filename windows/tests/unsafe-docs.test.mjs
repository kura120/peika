// Every `unsafe` block and `unsafe impl` in the Rust sources has a SAFETY
// comment. Clippy's `undocumented_unsafe_blocks` (deny, in Cargo.toml) checks
// what the Windows build compiles; this test reads the sources as text, so the
// Linux-only code is checked too. Also checks that the lint is on, and that
// both crates opt in.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");

/**
 * Lines Clippy was shown to accept on Windows although the comment is not on
 * the line directly above. Key: file (from windows/) and the trimmed line.
 * No Linux file belongs here.
 */
const ALLOW = [
  {
    file: "src-tauri/src/flow/os_windows.rs",
    line: ".spawn(move || unsafe {",
    reason: "the comment sits above `let thread`; Clippy accepts it on Windows (measured)",
  },
];

const OPENER = /\bunsafe\s*(\{|impl\b)/;

/** Problems in one file's text: [{ line, text }], 1-based lines. */
function findUndocumented(text, file = "", allow = ALLOW) {
  let lines = text.split(/\r?\n/);
  const cut = lines.findIndex((l) => /^#\[cfg\(test\)\]/.test(l));
  if (cut >= 0) lines = lines.slice(0, cut);
  const found = [];
  lines.forEach((raw, i) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith("//")) return;
    const code = raw.replace(/\/\/.*$/, "");
    if (!OPENER.test(code)) return;
    if (/SAFETY/.test(raw)) return;
    let j = i - 1;
    while (j >= 0 && lines[j].trim().startsWith("#[")) j--;
    let ok = false;
    while (j >= 0 && lines[j].trim().startsWith("//")) {
      if (/SAFETY/.test(lines[j])) ok = true;
      j--;
    }
    if (ok) return;
    if (allow.some((a) => a.file === file && a.line === trimmed)) return;
    found.push({ line: i + 1, text: trimmed });
  });
  return found;
}

function rsFiles(dir) {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return rsFiles(path);
    return e.name.endsWith(".rs") ? [path] : [];
  });
}

test("the scan sees what it should (made-up samples)", () => {
  const documented = "// SAFETY: fine.\nlet a = unsafe { f() };\n";
  assert.deepEqual(findUndocumented(documented), []);
  assert.deepEqual(findUndocumented("let a = unsafe { f() }; // SAFETY: fine.\n"), []);
  assert.deepEqual(findUndocumented("// SAFETY: fine.\n#[allow(x)]\nlet a = unsafe { f() };\n"), []);
  assert.deepEqual(findUndocumented("let a = unsafe { f() };\n").map((h) => h.line), [1]);
  // A comment two lines up, with code between, does not count.
  assert.deepEqual(findUndocumented("// SAFETY: x\nlet b = 1;\nlet a = unsafe { f() };\n").map((h) => h.line), [3]);
  // A block in a `format!` argument, comment above the `let`.
  const fmt = "// SAFETY: x\nlet d = a\n    .unwrap_or_else(|| P::from(format!(\"{}\", unsafe { g() })));\n";
  assert.deepEqual(findUndocumented(fmt).map((h) => h.line), [3]);
  const fixed = "    .unwrap_or_else(|| {\n        // SAFETY: x\n        P::from(format!(\"{}\", unsafe { g() }))\n    });\n";
  assert.deepEqual(findUndocumented(fixed), []);
  // `unsafe impl`.
  assert.deepEqual(findUndocumented("unsafe impl Send for T {}\n").map((h) => h.line), [1]);
  assert.deepEqual(findUndocumented("// SAFETY: x\nunsafe impl Send for T {}\n"), []);
  // Words in comments are not blocks; `unsafe fn` is not a block.
  assert.deepEqual(findUndocumented("// an unsafe { block } here\nunsafe fn f() {}\n"), []);
  // A test module is left out.
  assert.deepEqual(findUndocumented("fn a() {}\n#[cfg(test)]\nmod t { fn x() { unsafe { f() } } }\n"), []);
  // The allow list is by file and line.
  const spawn = "x\n.spawn(move || unsafe {\n";
  assert.deepEqual(findUndocumented(spawn, "src-tauri/src/flow/os_windows.rs"), []);
  assert.equal(findUndocumented(spawn, "src-tauri/src/other.rs").length, 1);
});

test("the allow list holds no Linux file", () => {
  for (const a of ALLOW) {
    assert.ok(a.reason.length > 0);
    assert.ok(!/linux|unix/i.test(a.file), a.file);
  }
});

test("every unsafe block and unsafe impl has a SAFETY comment", () => {
  const problems = [];
  for (const file of [...rsFiles("src-tauri/src"), ...rsFiles("hook/src")]) {
    for (const hit of findUndocumented(read(file), file)) {
      problems.push(`${file}:${hit.line}: ${hit.text}`);
    }
  }
  assert.deepEqual(
    problems,
    [],
    "unsafe without a `// SAFETY:` comment: put the comment on the line directly above the block (the expression that holds it)",
  );
});

/** The lines of one `[section]` of a Cargo.toml, comments dropped. */
function section(path, name) {
  const lines = read(path).split(/\r?\n/).map((l) => l.replace(/#.*$/, "").trim());
  const start = lines.indexOf(`[${name}]`);
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && l.startsWith("["));
  return lines.slice(start + 1, end < 0 ? undefined : end).filter(Boolean);
}

test("the lint is on, and both crates opt in", () => {
  const clippy = section("Cargo.toml", "workspace.lints.clippy");
  assert.ok(clippy, "[workspace.lints.clippy] is there");
  assert.ok(clippy.includes('undocumented_unsafe_blocks = "deny"'));
  for (const crate of ["src-tauri/Cargo.toml", "hook/Cargo.toml"]) {
    const lints = section(crate, "lints");
    assert.ok(lints, `${crate} has [lints]`);
    assert.ok(lints.includes("workspace = true"), crate);
  }
});
