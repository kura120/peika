// The Flow pill's window picks its card by the theme (src/pill/main.ts): the
// plain card (pill/plain.ts) for Plain, the old one (pill/classic.ts) otherwise.
// Read as text: the pages need a window to run, and these are the rules that
// must not drift (one theme loaded, no focus, the same commands and events).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const main = read("src/pill/main.ts");
const plain = read("src/pill/plain.ts");
const classic = read("src/pill/classic.ts");

test("a made-up sample first: the checks below can see what they look for", () => {
  assert.match('import { x } from "./classic";', /from "\.\/classic"/);
  assert.doesNotMatch('await import("./classic")', /^import .*classic/m);
});

test("main.ts reads the theme from the boot info and loads one pill only", () => {
  assert.match(main, /Bridge\.boot\(\)/);
  assert.match(main, /boot\?\.theme/);
  assert.match(main, /await import\("\.\/plain"\)/);
  assert.match(main, /await import\("\.\/classic"\)/);
  // No static import of either pill, of the cloud, or of a stylesheet: the theme not chosen is not loaded.
  assert.doesNotMatch(main, /^import .*(\.\/plain|\.\/classic|peika\/engine|\.css)/m);
});

test("with no answer from the app, or a plain pill that throws, the old pill is drawn", () => {
  assert.match(main, /boot\?\.theme \?\? "classic"/);
  assert.match(main, /catch \(err\)/);
  // The island's start check is the island's: the pill never tells Rust a start failed.
  assert.doesNotMatch(main + plain, /themeFailed|theme_failed/);
});

test("the plain pill draws the plain card and never the cloud", () => {
  assert.match(plain, /drawPillCard\(/);
  assert.doesNotMatch(plain, /peika\/engine|BotEngine/);
  assert.doesNotMatch(plain, /innerHTML|cssText|eval\(/);
  assert.match(classic, /BotEngine/);
  assert.doesNotMatch(classic, /drawPillCard/);
});

test("both pills read the same events and answer with the same commands", () => {
  for (const source of [plain, classic]) {
    assert.match(source, /onEvent<FlowPillState>\("flow-pill"/);
    assert.match(source, /onEvent<Heard>\("dictation"/);
    assert.match(source, /onEvent<Settings>\("settings-changed"/);
    assert.match(source, /Bridge\.flowPillState\(\)/);
    assert.match(source, /Bridge\.flowPillCancel\(\)/);
    assert.match(source, /Bridge\.flowPillFinish\(\)/);
    // The words of one dictation: a level of another one is ignored.
    assert.match(source, /e\.id !== this\.state\.id/);
  }
});

test("the pill takes no focus in either theme: no focus call, and the card's buttons stop the pointer-down", () => {
  for (const source of [main, plain, classic]) assert.doesNotMatch(source, /focusWindow|\.focus\(|setFocus/);
  assert.match(read("src/shell/pill-card.ts"), /"pointerdown", \(event\) => event\.preventDefault\(\)/);
  assert.match(classic, /"pointerdown", \(e\) => e\.preventDefault\(\)/);
});

test("the plain pill has no frame loop, and a changed theme reloads the page only when the pill is hidden", () => {
  assert.doesNotMatch(plain, /requestAnimationFrame/);
  assert.match(main, /s\.theme !== atStart/);
  assert.match(main, /changed && hidden/);
  assert.match(main, /hidden = s\.state === "hidden"/);
  // Both pills are watched: main.ts calls it after either one starts.
  assert.equal((main.match(/await watchTheme\(boot\)/g) ?? []).length, 2);
});

test("the plain pill's page is see-through and sits at the foot, as the old one", () => {
  const css = read("src/pill/plain.css");
  assert.match(css, /background: transparent/);
  assert.match(css, /align-items: flex-end/);
  assert.match(css, /padding-bottom: 18px/);
});
