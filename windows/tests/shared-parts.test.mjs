// One of each: the element helper, the glass card, its rim and rim light, the
// font and the look's colours have one home in src/shell, and no window grows a
// copy. The request window is the one exception: it answers permissions, so it
// imports nothing from the rest of the app (request-window.test.mjs) and keeps
// its own copy of the rim light and the colours; here the copies are held equal.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const bare = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const files = (ending) => readdirSync(new URL("../src", import.meta.url), { recursive: true })
  .map((f) => `src/${String(f).replaceAll("\\", "/")}`)
  .filter((f) => f.endsWith(ending) && !f.endsWith(".d.ts"));
const holding = (ending, pattern) => files(ending).filter((f) => pattern.test(bare(read(f)))).sort();

test("one element helper: no other file makes a node and gives it a class", () => {
  const helper = /(?:function \w+|const \w+ = )<K extends keyof HTMLElementTagNameMap>\(tag: K[^{]*\{\s*(?:const|let) \w+ = document\.createElement\(tag\)/;
  assert.deepEqual(holding(".ts", helper), ["src/shell/dom.ts"]);
  // Any helper makes the node from a name it is given.
  assert.deepEqual(holding(".ts", /\.createElement\(\s*[^"'`\s]/), ["src/request/view.ts", "src/shell/dom.ts"]);
});

test("one glass card and one rim light", () => {
  assert.deepEqual(holding(".ts", /"pk-card-fill"/), ["src/shell/card.ts"]);
  // A layer called "…-fill" is a card's or the bar's own glass, whatever its prefix.
  for (const file of files(".ts")) {
    for (const [, name] of bare(read(file)).matchAll(/h\("span", "(pk-[\w-]+-fill)"\)/g)) {
      assert.ok(name === "pk-glass-fill" || file === "src/shell/card.ts", `${file} draws its own ${name}`);
    }
  }
  assert.deepEqual(holding(".ts", /function rimPoint\(/), ["src/request/view.ts", "src/shell/rim.ts"]);
  // The groups of lights are card.ts's; a single one may be a part's own.
  assert.deepEqual(holding(".ts", /Map<HTMLElement, Rim>/), ["src/shell/card.ts"]);
  // The gradient that follows the pointer.
  assert.deepEqual(holding(".css", /radial-gradient\(\d+px circle at var\(--mx/), ["src/request/request.css", "src/shell/rim.css"]);
  // The masked stroke: the shared one, the request's copy, and the bar's own rims (a request, the focus ring, a glass block).
  assert.deepEqual(holding(".css", /mask-composite/), ["bar-needs", "bar-rest", "glass-blocks", "rim"].reduce((all, name) => [...all, `src/shell/${name}.css`], ["src/request/request.css"]));
});

test("the font is loaded in one place", () => {
  assert.deepEqual(holding(".css", /@font-face/), ["src/shell/font.css"]);
});

const token = (name) => bare(read("src/shell/glass-tokens.css")).match(new RegExp(`--look-${name}\\s*:\\s*([^;]+);`))?.[1].trim();
const triplet = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");

test("the look's colours are written in glass-tokens.css only", () => {
  for (const name of ["muted", "need", "failed", "accent", "dot"]) assert.equal(token(`${name}-rgb`), triplet(token(name)), name);
  assert.equal(token("fill-rgb"), triplet(token("fill-hex")));
  const raw = ["fill-rgb", "dot-rgb", "muted-rgb", "need-rgb", "failed-rgb", "accent-rgb"].map(token)
    .concat(["accent-soft", "failed-soft"].map((name) => triplet(token(name))), ["accent-soft", "failed-soft"].map(token));
  for (const file of files(".css")) {
    // tokens.css is the older look's own table; the request window is held equal below.
    if (["src/shell/glass-tokens.css", "src/shell/tokens.css"].includes(file) || file.startsWith("src/request/")) continue;
    const text = bare(read(file)).toLowerCase();
    for (const value of raw) assert.ok(!text.includes(value.toLowerCase()), `${file} writes ${value} itself`);
  }
});

test("the main colours are not written again, in any spelling", () => {
  // Painted on a canvas, which cannot read a stylesheet's colours.
  const canvas = ["src/shell/agent-mark.ts", "src/shell/orb-draw.ts"];
  const spelt = ["accent", "need", "failed", "text", "muted", "accent-soft", "failed-soft"].flatMap((name) => {
    const rgb = triplet(token(name));
    return [token(name).toLowerCase(), rgb, rgb.replaceAll(" ", ",")];
  });
  for (const file of [...files(".css"), ...files(".ts")]) {
    if (!/^src\/(shell|toast|pill)\//.test(file) || canvas.includes(file)) continue;
    if (["src/shell/glass-tokens.css", "src/shell/tokens.css"].includes(file)) continue;
    const text = bare(read(file)).toLowerCase().replace(/,\s+/g, ",");
    for (const value of spelt) assert.ok(!text.includes(value), `${file} writes ${value} itself`);
  }
});

test("the request window's own copies are the same as the shared ones", () => {
  const body = (path) => {
    const text = read(path);
    const at = text.indexOf("{\n", text.indexOf("function rimPoint("));
    return text.slice(at, text.indexOf("\n}\n", at));
  };
  assert.ok(body("src/shell/rim.ts").length > 300, "the light is found");
  assert.equal(body("src/request/view.ts"), body("src/shell/rim.ts"));

  const colors = bare(read("src/request/colors.css"));
  const own = (name) => colors.match(new RegExp(`--${name}\\s*:\\s*([^;]+);`))?.[1].trim();
  const same = {
    "surface-raised": "surface-3", border: "hair", code: "code", text: "text", "text-muted": "muted", iris: "primary",
    "iris-on": "on-primary", "iris-tint-text": "accent-soft", focus: "focus", amber: "need", "amber-text": "need",
    red: "failed", added: "added", rim: "rim",
  };
  for (const [mine, shared] of Object.entries(same)) {
    assert.ok(token(shared), shared);
    assert.equal(own(mine), token(shared), `--${mine} is --look-${shared}`);
  }
  // Tints of the shared colours; the fill is firmer than the bar's on purpose: a request is read before it is answered.
  assert.equal(own("surface"), `rgb(${token("fill-rgb")} / .95)`);
  for (const [mine, shared] of [["iris-tint", "accent"], ["iris-tint-border", "accent"], ["amber-tint", "need"], ["red-tint", "failed"]]) {
    assert.ok(own(mine).startsWith(`rgb(${token(`${shared}-rgb`)} /`), mine);
  }
});
