// The stop of the app never decides a permission: the code that runs then sends
// no decision and holds no word for one. Read as text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path) =>
  readFileSync(fileURLToPath(new URL(`../src-tauri/src/${path}`, import.meta.url)), "utf8").replace(/\r\n/g, "\n");

/** Every item of `text` whose first line has `head`: up to its closing brace, at the same indent. */
function items(text, head) {
  const lines = text.split("\n");
  return lines.flatMap((line, start) => {
    if (!line.trimStart().startsWith(head)) return [];
    const indent = line.slice(0, line.length - line.trimStart().length);
    const end = lines.findIndex((other, i) => i > start && other === `${indent}}`);
    assert.ok(end > start, `${head} ends`);
    return [lines.slice(start, end + 1).join("\n")];
  });
}

const DECIDES = /Reply::Decision\(|"(?:allow|always|deny)"/;

test("the list of the stop's steps sends no decision", () => {
  assert.doesNotMatch(read("stop.rs"), DECIDES);
});

test("the relay's part of the stop sends no decision", () => {
  const pipe = read("pipe.rs").split("#[cfg(test)]")[0];
  const heads = {
    "fn release_all(": 1,
    "pub fn release_waiting(": 1,
    "pub fn stop_taking(": 1,
    // One for each system.
    "fn stop_taking(": 2,
    "impl Stopping {": 1,
    "fn none_live(": 1,
    "async fn take_line(": 1,
  };
  for (const [head, count] of Object.entries(heads)) {
    const found = items(pipe, head);
    assert.equal(found.length, count, head);
    for (const item of found) assert.doesNotMatch(item, DECIDES, head);
  }
  assert.match(items(pipe, "fn release_all(")[0], /Reply::Decline/);
});

test("without a decision nothing is written to the relay", () => {
  const ask = items(read("pipe.rs"), "async fn ask(")[0];
  const [before, after] = ask.split("if let Some(d) = decision {");
  assert.ok(after, "the answer is written in one place, and only with a decision");
  assert.doesNotMatch(before, /write_all/);
  assert.equal(ask.match(/write_all/g).length, 1);
  assert.doesNotMatch(ask, DECIDES);
});
