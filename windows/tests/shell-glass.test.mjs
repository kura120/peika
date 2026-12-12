// The Peika glass look (src/shell/glass-*): the tokens as text, the contrast
// of the text on the glass fill at its lowest opacity, the scope of the CSS,
// where the aurora may appear, no style attribute or cssText, no Enamel left,
// and the blocks on a fake DOM.

import { test } from "node:test";
import assert from "node:assert/strict";
import { motionViolations } from "./motion-css.mjs";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

installFakeDom();
const parts = await import("../src/shell/glass-parts.ts");
const contrastLib = await import("../src/shell/glass-contrast.ts");
const { Disposer } = await import("../src/shell/dispose.ts");

const root = fileURLToPath(new URL("../", import.meta.url));
const shellDir = join(root, "src/shell");
const devDir = join(root, "dev");
const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\r\n/g, "\n");
const read = (file) => readFileSync(file, "utf8");
const tokensCss = strip(read(join(shellDir, "glass-tokens.css")));
const blocksCss = strip(read(join(shellDir, "glass-blocks.css")));
const shellCss = readdirSync(shellDir).filter((f) => f.endsWith(".css") && !f.startsWith("glass-tokens"));

// ------------------------------------------------------------------ tokens

const VALUES = {
  "fill-rgb": "23 23 43",
  "fill-hex": "#17172B",
  "fill-alpha": ".73",
  fill: "rgb(23 23 43 / .73)",
  text: "#F4F5FA",
  muted: "#A9AEC2",
  need: "#FDBA74",
  "need-dot": "#FDBA74",
  failed: "#F87171",
  live: "#5EEAD4",
  claude: "#FF9F7A",
  gemini: "#8DBBFF",
  local: "#74DDB6",
  codex: "#7FD9E4",
  "aurora-violet": "#8B7CFF",
  "aurora-teal": "#5EEAD4",
  "aurora-peach": "#FDBA8C",
  "rim-top": "rgb(255 255 255 / .34)",
  "rim-middle": "rgb(255 255 255 / .07)",
  "rim-bottom": "rgb(255 255 255 / .05)",
  rim: "linear-gradient(180deg, rgb(255 255 255 / .34), rgb(255 255 255 / .07) 50%, rgb(255 255 255 / .05))",
  shadow: "0 16px 40px rgb(0 0 0 / .35)",
  radius: "22px",
  "radius-bar": "28px",
  "radius-small": "12px",
  "radius-chip": "99px",
};

const rules = [...tokensCss.matchAll(/([^{}@][^{}]*)\{([^{}]*)\}/g)];
const glass = rules.find((m) => m[1].trim() === '.pk-look[data-look="glass"]')?.[2];
const valueOf = (name) => glass.match(new RegExp(`--look-${name}\\s*:\\s*([^;]+);`))?.[1].trim();

test("every value of the design is in the tokens, read as text", () => {
  assert.ok(glass, "the glass block");
  for (const [name, value] of Object.entries(VALUES)) assert.equal(valueOf(name), value, name);
  assert.equal(valueOf("surface-1"), valueOf("fill"));
});

test("the fill is rgb(23 23 43) at 72 to 74 percent, and the rim goes white 34 to 7 to 5 percent, top to bottom", () => {
  const alpha = Number(valueOf("fill-alpha"));
  assert.ok(alpha >= 0.72 && alpha <= 0.74, String(alpha));
  assert.ok(valueOf("fill").includes(`/ ${valueOf("fill-alpha")})`));
  assert.deepEqual(contrastLib.toRgb(valueOf("fill-hex")), [23, 23, 43]);
  const rim = valueOf("rim");
  assert.ok(rim.startsWith("linear-gradient(180deg,"), "vertical");
  const alphas = [...rim.matchAll(/rgb\(255 255 255 \/ ([.\d]+)\)/g)].map((m) => Number(m[1]));
  assert.deepEqual(alphas, [0.34, 0.07, 0.05]);
  assert.match(rim, /rgb\(255 255 255 \/ \.07\) 50%/);
});

test("--look-dot-rgb is the hex of --look-dot", () => {
  assert.equal(valueOf("dot-rgb"), contrastLib.toRgb(valueOf("dot")).join(" "));
});

test("the look is dark only: no colour-scheme query, no data-theme, no light block", () => {
  assert.ok(!/prefers-color-scheme|data-theme|@media/.test(tokensCss));
  assert.ok(!/prefers-color-scheme|data-theme/.test(blocksCss));
  assert.ok(!/prefers-color-scheme|MutationObserver|data-theme/.test(read(join(shellDir, "bar.ts"))), "the bar watches no colour scheme");
});

// ---------------------------------------------------------------- contrast

/** The darkest backdrops a desktop can show behind the glass, and a mid dark one. */
const BEHIND = { black: "#000000", ink: "#101018", slate: "#3A3A44" };
const LOWEST = 0.72;
const worst = (text) => {
  let low = Infinity;
  for (const behind of Object.values(BEHIND)) low = Math.min(low, contrastLib.textOnGlass(text, valueOf("fill-hex"), LOWEST, behind));
  return low;
};

test("text and every state colour meet 4.5 to 1 on the fill at its lowest opacity over a dark background", () => {
  const rows = [];
  for (const name of ["text", "muted", "need", "failed", "live", "claude", "gemini", "local", "codex"]) {
    const ratio = worst(valueOf(name));
    rows.push(`${name} ${ratio.toFixed(2)}`);
    assert.ok(ratio >= 4.5, `${name} is ${ratio.toFixed(2)}:1`);
  }
  for (const [name, behind] of Object.entries(BEHIND)) {
    const text = contrastLib.textOnGlass(valueOf("text"), valueOf("fill-hex"), LOWEST, behind);
    const muted = contrastLib.textOnGlass(valueOf("muted"), valueOf("fill-hex"), LOWEST, behind);
    console.log(`glass at ${LOWEST * 100}% over ${name}: text ${text.toFixed(2)}:1, secondary ${muted.toFixed(2)}:1`);
  }
  console.log(`worst case over the three backdrops: ${rows.join(", ")}`);
  assert.ok(contrastLib.contrast(contrastLib.toRgb(valueOf("on-primary")), contrastLib.toRgb(valueOf("primary"))) >= 4.5);
});

// ------------------------------------------------------------------- scope

function selectors(css) {
  return [...css.matchAll(/([^{}@;][^{}]*)\{[^{}]*\}/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith("@") && !/^\d|^from|^to/.test(s));
}

test("every selector of the blocks starts with .pk-look; no :root and no plain-theme token", () => {
  for (const sel of selectors(blocksCss)) {
    for (const part of sel.split(",")) assert.ok(part.trim().startsWith(".pk-look"), `selector ${part.trim()}`);
  }
  assert.ok(!blocksCss.includes(":root"));
  for (const sel of selectors(tokensCss)) assert.ok(sel.includes(".pk-look"), sel);
  for (const name of ["--surface", "--text", "--iris", "--border", "--divider", "--amber", "--red", "--chip"]) {
    for (const css of [tokensCss, blocksCss]) assert.ok(!new RegExp(`${name}\\s*[:)]`).test(css), name);
  }
});

test("scrollbars are thin and quiet on every part of the look, from one token", () => {
  assert.equal(valueOf("scroll"), "rgb(255 255 255 / .18)");
  assert.match(blocksCss, /\.pk-look \*\s*\{[^}]*scrollbar-width:\s*thin;[^}]*scrollbar-color:\s*var\(--look-scroll\) transparent/);
  for (const f of shellCss) for (const m of read(join(shellDir, f)).matchAll(/scrollbar-color:\s*([^;]+);/g)) assert.equal(m[1], "var(--look-scroll) transparent", `${f} sets its own scrollbar colour`);
});

test("the rim is a gradient border made without a style attribute: a pseudo-element with a mask", () => {
  assert.match(blocksCss, /\.pk-look \.pk-plate::before\s*\{[^}]*background:\s*var\(--look-rim\)/);
  assert.match(blocksCss, /\.pk-look \.pk-plate::before\s*\{[^}]*mask-composite:\s*exclude/);
  assert.match(blocksCss, /\.pk-look \.pk-plate\s*\{[^}]*background:\s*var\(--look-fill\)/);
  assert.match(blocksCss, /\.pk-look \.pk-plate\s*\{[^}]*box-shadow:\s*var\(--look-shadow\)/);
  assert.ok(!/backdrop-filter/.test(blocksCss + shellCss.map((f) => read(join(shellDir, f))).join("")), "no blur: the window is transparent, so it would blur nothing of the desktop");
});

test("the rules in text: no motion outside reduced-motion, weights, font sizes, forced colours", () => {
  assert.deepEqual(motionViolations(blocksCss), []);
  assert.ok(!/@keyframes|animation|transition/.test(tokensCss));
  assert.ok(!/@keyframes/.test(blocksCss));
  assert.ok(/data-motion="full"\][^{]*\{[^}]*transition/.test(blocksCss));
  assert.ok(/@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.pk-look:not\(\[data-motion\]\)[^{]*\{[^}]*transition/.test(blocksCss));
  for (const css of [tokensCss, blocksCss]) {
    for (const m of css.matchAll(/font-weight\s*:\s*(\w+)/g)) assert.ok(["400", "500", "600"].includes(m[1]), m[0]);
    for (const m of css.matchAll(/font\s*:\s*(\d+)\s/g)) assert.ok(["400", "500", "600"].includes(m[1]), m[0]);
    for (const m of css.matchAll(/font-size\s*:\s*([^;]+);/g)) assert.ok(!/px/.test(m[1]), m[0]);
  }
  assert.ok(blocksCss.includes("@media (forced-colors: active)"));
});

// ------------------------------------------------- style, enamel, aurora

const tsFiles = (dir) => readdirSync(dir).filter((f) => f.endsWith(".ts"));

test("no style attribute and no cssText in the glass files", () => {
  const files = [
    ...readdirSync(shellDir).filter((f) => /^glass-.*\.(ts|css)$/.test(f)).map((f) => join(shellDir, f)),
  ];
  assert.equal(files.length, 5);
  const banned = ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "cssText", 'setAttribute("style"', "style=", "<style", "localStorage", "fetch("];
  for (const file of files) {
    const text = read(file);
    for (const word of banned) assert.ok(!text.includes(word), `${file} contains ${word}`);
    if (file.endsWith(".ts")) for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) assert.ok(m[1].startsWith("./"), `${file} imports ${m[1]}`);
  }
});

test("the shell has no innerHTML, eval or cssText, and no setAttribute of style", () => {
  for (const file of tsFiles(shellDir)) {
    const text = read(join(shellDir, file));
    for (const word of ["innerHTML", "cssText", 'setAttribute("style"', "eval("]) assert.ok(!text.includes(word), `${file} contains ${word}`);
  }
});

test("no file named enamel is left, and no word of it in src or dev", () => {
  for (const dir of [shellDir, devDir]) {
    for (const file of readdirSync(dir)) {
      assert.ok(!/enamel/i.test(file), file);
      if (/\.(ts|css|html)$/.test(file)) assert.ok(!/enamel/i.test(read(join(dir, file))), `${file} names Enamel`);
    }
  }
  assert.ok(!existsSync(join(root, "tests/shell-enamel.test.mjs")));
  assert.ok(!/enamel/i.test(read(join(root, "tsconfig.strict.json"))));
  assert.ok(!/enamel/i.test(read(join(root, "src/contract/sample.ts"))));
});

/** Where the aurora's three values, or the tokens that hold them, may appear: the tokens, the plan-used fills, and the orb. */
const AURORA_LISTED = [
  { file: "glass-tokens.css", what: "the definitions" },
  { file: "bar.css", selector: ".pk-bar-meter-fill" },
  { file: "bar-home.css", selector: ".pk-hc-plan-fill::before" },
  { file: "orb-draw.ts", what: "the orb: sphere, glow, rings and arc" },
  { file: "bar-rest.css", selector: ".pk-rest-ring", what: "the resting bar's focus ring, violet to teal, as the prototype draws it (UI-23 c)" },
  { file: "bar-voice.css", selector: ".pk-ask", what: "the ask's violet and peach: the words' glow, the step that works, the fold track and the timer ring" },
];

test("the aurora appears only where the issue lists it: the plan-used fill and the orb", () => {
  const raw = ["#8B7CFF", "#FDBA8C", "look-aurora"];
  const files = [
    ...readdirSync(shellDir).filter((f) => /\.(css|ts)$/.test(f)).map((f) => join(shellDir, f)),
    ...readdirSync(devDir).filter((f) => /\.(css|ts|html)$/.test(f)).map((f) => join(devDir, f)),
  ];
  const seen = new Map();
  for (const file of files) {
    const text = strip(read(file));
    if (!raw.some((word) => text.toLowerCase().includes(word.toLowerCase()))) continue;
    const name = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1);
    const listed = AURORA_LISTED.find((one) => one.file === name);
    assert.ok(listed, `${name} uses the aurora and is not listed`);
    seen.set(name, text);
  }
  assert.deepEqual([...seen.keys()].sort(), AURORA_LISTED.map((one) => one.file).sort());
  for (const one of AURORA_LISTED.filter((x) => x.selector)) {
    const text = seen.get(one.file);
    const uses = [...text.matchAll(/([^{}]*)\{([^{}]*look-aurora[^{}]*)\}/g)].map((m) => m[1].trim());
    assert.deepEqual(uses, [`.pk-look ${one.selector}`], one.file);
  }
  // The three values are in the tokens file once each, plus the gradient that joins them.
  const tokens = seen.get("glass-tokens.css");
  for (const hex of ["#8B7CFF", "#5EEAD4", "#FDBA8C"]) assert.ok(tokens.includes(hex), hex);
  assert.match(valueOf("aurora"), /#8B7CFF.*#5EEAD4.*#FDBA8C/);
  // The orb draws all three, and only orb-draw.ts holds its colours (orb.ts and the pages draw nothing of their own).
  for (const hex of ["#8B7CFF", "#5EEAD4", "#FDBA8C"]) assert.ok(read(join(shellDir, "orb-draw.ts")).includes(hex), hex);
  for (const file of ["orb.ts", "bar-voice.ts", "bar-home.ts", "bar.ts"]) assert.ok(!/#[0-9a-f]{6}/i.test(read(join(shellDir, file))), file);
});

test("the aurora is not an agent's colour, a service's, or a state's", () => {
  for (const name of ["claude", "gemini", "local", "codex", "need", "need-dot", "failed"]) {
    for (const hex of [valueOf("aurora-violet"), valueOf("aurora-peach")]) assert.notEqual(valueOf(name).toUpperCase(), hex.toUpperCase(), name);
  }
});

// ------------------------------------------------------------------ blocks

test("action, toggle, fold, light, lamp, key, display and the agent mark on the fake DOM", () => {
  let clicked = 0;
  const quiet = parts.action("Later", { onClick: () => clicked++ });
  const primary = parts.action("Allow", { kind: "primary", disabled: true });
  assert.equal(quiet.className, "pk-action");
  assert.equal(primary.className, "pk-action pk-action-primary");
  assert.equal(primary.disabled, true);
  quiet.fire("click");
  assert.equal(clicked, 1);

  const seen = [];
  const sw = parts.toggle("Sounds", false, { onChange: (v) => seen.push(v) });
  assert.equal(sw.getAttribute("role"), "switch");
  assert.equal(sw.getAttribute("aria-checked"), "false");
  sw.fire("click");
  assert.equal(sw.getAttribute("aria-checked"), "true");
  sw.fire("click");
  assert.deepEqual(seen, [true, false]);

  const toggled = [];
  const closed = parts.fold({ title: "Claude", sub: "2", open: false, body: () => parts.key("x"), onToggle: (o) => toggled.push(o) });
  const head = closed.find("BUTTON")[0];
  assert.equal(closed.find(".pk-fold-body").length, 0);
  head.fire("click");
  const body = closed.find(".pk-fold-body")[0];
  assert.ok(body);
  assert.equal(head.getAttribute("aria-controls"), body.id);
  head.fire("click");
  assert.equal(closed.find(".pk-fold-body").length, 0);
  assert.deepEqual(toggled, [true, false]);

  const on = parts.light("see", true, "Seeing, on");
  const off = parts.light("see", false, "Seeing, off");
  assert.equal(on.find(".pk-light-dot").length, 1);
  assert.equal(off.find(".pk-light-dot").length, 0);
  assert.notEqual(on.find("SVG")[0].getAttribute("stroke-width"), off.find("SVG")[0].getAttribute("stroke-width"));

  const need = parts.lamp("need");
  assert.ok(need.find("CIRCLE").every((c) => c.getAttribute("fill") === "none"));
  assert.ok(parts.lamp("lit").find("CIRCLE").some((c) => c.getAttribute("fill") === "currentColor"));
  assert.equal(parts.key("Ctrl").tagName, "KBD");
  assert.equal(parts.display("h2", "Hi", "big").className, "pk-display-big");
  assert.equal(parts.display("p", "Hi").className, "pk-display");

  for (const id of ["claude", "gemini", "local", "codex"]) {
    const mark = parts.agentMark(id);
    assert.ok(mark.getAttribute("class").includes(`pk-mark-${id}`), id);
    assert.equal(mark.getAttribute("style"), null);
    assert.equal(mark.getAttribute("aria-hidden"), "true");
    assert.equal(mark.find("CIRCLE").length, 1);
  }
  assert.equal(parts.agentMark("zzz").getAttribute("class"), "pk-mark");
});

test("labels are text, never markup", () => {
  const evil = "<img onerror=x>";
  const nodes = [
    parts.action(evil), parts.toggle(evil, true), parts.key(evil), parts.display("p", evil),
    parts.fold({ title: evil, sub: evil, open: false, body: () => parts.key(evil) }),
    parts.plate(evil),
  ];
  for (const node of nodes) assert.equal(node.find("IMG").length, 0);
  assert.equal(nodes[0].textContent, evil);
});

test("building every block and disposing leaves nothing alive", () => {
  const leaks = watchLeaks();
  try {
    const own = new Disposer();
    parts.plate(parts.action("a"), parts.toggle("t", true), parts.key("k"), parts.lamp("lit"), parts.light("act", true, "x"), parts.agentMark("codex"));
    parts.fold({ title: "f", open: true, body: () => parts.key("b") });
    own.dispose();
    leaks.assertNone("glass blocks");
  } finally {
    leaks.clear();
    leaks.restore();
  }
});
