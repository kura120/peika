// The app unwinds on a panic and the relay aborts: two build profiles, and the
// relay's output path is named in several files. Read as text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

/** The lines of one `[section]` of Cargo.toml, comments dropped; null without it. */
function section(name) {
  const lines = read("Cargo.toml").split(/\r?\n/).map((line) => line.replace(/#.*$/, "").trim());
  const start = lines.indexOf(`[${name}]`);
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && line.startsWith("["));
  return lines.slice(start + 1, end < 0 ? undefined : end).filter(Boolean);
}

test("the release profile, which builds the app, unwinds", () => {
  const release = section("profile.release");
  assert.ok(release, "[profile.release] is there");
  assert.deepEqual(release.filter((line) => line.startsWith("panic")), []);
  for (const kept of ['opt-level = "s"', "lto = true", "codegen-units = 1", "strip = true"]) {
    assert.ok(release.includes(kept), kept);
  }
});

test("the relay has a profile of its own, which aborts", () => {
  assert.deepEqual(section("profile.relay"), ['inherits = "release"', 'panic = "abort"']);
});

test("the relay is built with its profile before the front end", () => {
  const { scripts } = JSON.parse(read("package.json"));
  for (const name of ["predev", "prebuild"]) {
    assert.match(scripts[name], /--profile relay\b/, name);
    assert.doesNotMatch(scripts[name], /--release\b/, name);
  }
});

test("the packages take the relay from its profile's folder", () => {
  const resources = (file) => JSON.parse(read(`src-tauri/${file}`)).bundle.resources;
  assert.deepEqual(resources("tauri.conf.json"), { "../target/relay/peika-hook.exe": "peika-hook.exe" });
  // The Linux file is merged over the other: its null takes the Windows entry
  // out, so the two keys must be the same text.
  assert.deepEqual(resources("tauri.linux.conf.json"), {
    "../target/relay/peika-hook.exe": null,
    "../target/relay/peika-hook": "peika-hook",
  });
});
