// The origin "ui" is where a call came from, not a click: nothing in the executor may let it skip
// the guard, and a new place that writes it into a context has to be seen by a reviewer.
// Source-reading checks, each with made-up samples so none can pass by reading nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const read = (path) => readFileSync(join(SRC, path), "utf8").replace(/\r\n/g, "\n");

const UI_ORIGIN = /origin\s*[:=!]==?\s*"ui"|origin\s*:\s*"ui"|"ui"\s*\}/;
const MENTIONS_UI = /origin\s*(?:[!=]==?|:)\s*"ui"|\|\s*"ui"/;

/** The part of the confirm block between its `tier === "confirm"` line and the call of `run`. */
function confirmBlock(source) {
  const start = source.indexOf('tier === "confirm"');
  const end = source.indexOf("capability.run(", start);
  return start < 0 || end < 0 ? null : source.slice(start, end);
}

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx|js|mjs)$/.test(name) ? [path] : [];
  });
}

test("the check itself: it sees a skip, and a block with none", () => {
  const skip = 'if (tier === "confirm") { if (context.origin !== "ui" && !(await guard.confirm(x))) return; } await capability.run(a);';
  const none = 'if (tier === "confirm") { if ((await guard.confirm(x)) !== true) return; } await capability.run(a);';
  assert.match(confirmBlock(skip), MENTIONS_UI);
  assert.doesNotMatch(confirmBlock(none), MENTIONS_UI);
  assert.equal(confirmBlock("nothing here"), null);
  assert.match('const c = { origin: "ui", ask }', MENTIONS_UI);
  assert.match('type Origin = "local" | "ui"', MENTIONS_UI);
  assert.doesNotMatch("// a ui card", MENTIONS_UI);
});

test("the executor has no origin check between the confirm tier and the run", () => {
  const block = confirmBlock(read("core/capabilities/registry.ts"));
  assert.ok(block, "the confirm block was not found");
  assert.ok(block.includes("guard.confirm("), "the guard is asked in it");
  assert.doesNotMatch(block, /"ui"/);
});

test("only the known places write or read the origin ui", () => {
  const found = files(SRC)
    .filter((path) => MENTIONS_UI.test(readFileSync(path, "utf8")))
    .map((path) => relative(SRC, path).split(sep).join("/"))
    .sort();
  assert.deepEqual(found, ["capabilities/system.ts", "core/capabilities/registry.ts", "core/capabilities/types.ts", "island/island.ts"]);
  // The registry's one use is the context of its snapshot, which runs reads only.
  const registry = read("core/capabilities/registry.ts").split("\n").filter((line) => MENTIONS_UI.test(line));
  assert.equal(registry.length, 1);
  assert.match(registry[0], /const nobody: RunContext = \{ origin: "ui"/);
});

test("the island builds a ui context in one place, and one view calls it, naming no confirm ability", () => {
  const island = read("island/island.ts");
  assert.equal(island.split(UI_ORIGIN).length - 1, 1);
  const callers = files(SRC).filter((path) => /actions\.capability\b/.test(readFileSync(path, "utf8")));
  assert.deepEqual(callers.map((path) => relative(SRC, path).split(sep).join("/")), ["views/voice-cards.ts"]);
  const view = read("views/voice-cards.ts");
  for (const name of ["quit_peika", "send_chat_message", "decline_permission", "answer_agent_question", "set_setting"]) {
    assert.ok(!view.includes(name), `${name} is named in the view that calls the island's capability`);
  }
});

test("the guard stays the executor's: GuardHost exists and RunContext does not carry it", () => {
  const types = read("core/capabilities/types.ts");
  assert.match(types, /export interface GuardHost\b/);
  const context = types.match(/export interface RunContext\b[\s\S]*?\n\}/);
  assert.ok(context, "RunContext was not found");
  assert.doesNotMatch(context[0], /GuardHost|guard/i);
});
