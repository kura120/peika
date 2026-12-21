// The Flow pill's window draws the plain card (src/pill/main.ts, pill/plain.ts).
// Read as text: the pages need a window to run, and these are the rules that
// must not drift (no cloud, no focus, the commands and events).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const main = read("src/pill/main.ts");
const plain = read("src/pill/plain.ts");

test("main.ts reads the language from the boot info and starts the plain card", () => {
  assert.match(main, /Bridge\.boot\(\)/);
  assert.match(main, /from "\.\/plain"/);
  assert.doesNotMatch(main, /classic|peika\/engine/);
  // The island's start check is the island's: the pill never tells Rust a start failed.
  assert.doesNotMatch(main + plain, /themeFailed|theme_failed/);
});

test("the plain pill draws the plain card and never the cloud", () => {
  assert.match(plain, /drawPillCard\(/);
  assert.doesNotMatch(plain, /peika\/engine|BotEngine/);
  assert.doesNotMatch(plain, /innerHTML|cssText|eval\(/);
});

test("the pill reads its events and answers with its commands", () => {
  assert.match(plain, /onEvent<FlowPillState>\("flow-pill"/);
  assert.match(plain, /onEvent<Heard>\("dictation"/);
  assert.match(plain, /onEvent<Settings>\("settings-changed"/);
  assert.match(plain, /Bridge\.flowPillState\(\)/);
  assert.match(plain, /Bridge\.flowPillCancel\(\)/);
  assert.match(plain, /Bridge\.flowPillFinish\(\)/);
  // The words of one dictation: a level of another one is ignored.
  assert.match(plain, /e\.id !== this\.state\.id/);
});

test("the pill takes no focus: no focus call, and the card's buttons stop the pointer-down", () => {
  for (const source of [main, plain]) assert.doesNotMatch(source, /focusWindow|\.focus\(|setFocus/);
  assert.match(read("src/shell/pill-card.ts"), /"pointerdown", \(event\) => event\.preventDefault\(\)/);
});

test("the plain pill has no frame loop, and its page is see-through and sits at the foot", () => {
  assert.doesNotMatch(plain, /requestAnimationFrame/);
  const css = read("src/pill/plain.css");
  assert.match(css, /background: transparent/);
  assert.match(css, /align-items: flex-end/);
  assert.match(css, /padding-bottom: 18px/);
});
