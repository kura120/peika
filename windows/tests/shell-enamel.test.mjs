// The Enamel look (src/shell/enamel-*): the tokens as text, the contrast
// computed from them, the scope of the CSS, the engraving's geometry and
// cache, the rosettes, and the blocks on a fake DOM.

import { test } from "node:test";
import assert from "node:assert/strict";
import { motionViolations, fadeKeyframes } from "./motion-css.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";

installFakeDom();
const eng = await import("../src/shell/enamel-engraving.ts");
const ros = await import("../src/shell/enamel-rosette.ts");
const parts = await import("../src/shell/enamel-parts.ts");
const contrastLib = await import("../src/shell/enamel-contrast.ts");
const { Disposer } = await import("../src/shell/dispose.ts");

const shellDir = fileURLToPath(new URL("../src/shell/", import.meta.url));
const devDir = fileURLToPath(new URL("../dev/", import.meta.url));
const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "");
const tokensCss = strip(readFileSync(join(shellDir, "enamel-tokens.css"), "utf8"));
const blocksCss = strip(readFileSync(join(shellDir, "enamel-blocks.css"), "utf8"));

// ------------------------------------------------------------------ tokens

const DARK = {
  "surface-1": "#1B2754", "surface-2": "#0F1739", "surface-3": "#26346B", text: "#F2F5FD", muted: "#B9C4E2",
  wire: "#5A688F", hair: "#2E3C6E", primary: "#EDF1FB", "on-primary": "#101A40", dot: "#E2E9FF", "dot-rgb": "226 233 255",
  need: "#FFCB85", "need-dot": "#F2AC4E", claude: "#FF9F7A", gemini: "#8DBBFF", local: "#74DDB6", codex: "#7FD9E4",
  "metal-hi": "#E9EDF6", "metal-lo": "#39456B", engrave: "#B2C6FF", focus: "#A9C2FF", off: "#8E9ABD", code: "#0B1230",
  metal: "linear-gradient(155deg, var(--look-metal-hi), #67739A 28%, #B9C2D8 50%, var(--look-metal-lo) 76%, #8E99B6)",
  keyline: "rgba(170, 190, 255, .20)", gloss: "rgba(196, 212, 255, .13)",
  shadow: "0 1px 2px rgba(0, 0, 0, .55), 0 22px 54px rgba(0, 0, 0, .52)",
};
const LIGHT = {
  "surface-1": "#FEFEFF", "surface-2": "#EEF2F9", "surface-3": "#E3E9F4", text: "#10182F", muted: "#46516D",
  wire: "#A9B4CB", hair: "#D3DAE8", primary: "#1C2C6A", "on-primary": "#FFFFFF", dot: "#1C2C6A", "dot-rgb": "28 44 106",
  need: "#8A4300", "need-dot": "#C26600", claude: "#B24A22", gemini: "#1F63C9", local: "#14785C", codex: "#0D7480",
  "metal-hi": "#93A4D8", "metal-lo": "#2A3F95", engrave: "#3C5CD2", focus: "#1C4BD6", off: "#6A7389", code: "#E8EDF6",
  metal: "linear-gradient(155deg, var(--look-metal-lo), var(--look-metal-hi) 28%, #D9E1F4 48%, #3B52A6 76%, #8C9DD2)",
  keyline: "rgba(42, 64, 150, .20)", gloss: "rgba(255, 255, 255, .90)",
  shadow: "0 1px 2px rgba(20, 30, 70, .16), 0 18px 44px rgba(20, 30, 70, .20)",
};
const SHAPES = {
  radius: "14px", "radius-small": "9px",
  "font-display": '"Sitka Display", "Sitka Text", Georgia, serif',
  "font-ui": 'system-ui, "Segoe UI", sans-serif',
  "font-mono": 'ui-monospace, "Cascadia Mono", Consolas, monospace',
};

function block(selectorTest) {
  const rules = [...tokensCss.matchAll(/([^{}@][^{}]*)\{([^{}]*)\}/g)];
  const found = rules.find((m) => selectorTest(m[1].trim()));
  assert.ok(found, "rule not found");
  return found[2];
}
const namesOf = (body) => [...body.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1].slice(2));
const valueOf = (body, name) => body.match(new RegExp(`--look-${name}\\s*:\\s*([^;]+);`))?.[1].trim();

const light = block((s) => s === '.pk-look[data-look="enamel"]');
const darkMedia = block((s) => s.startsWith(':root:not([data-theme="light"]) .pk-look'));
const darkForced = block((s) => s.startsWith(':root[data-theme="dark"] .pk-look'));

test("every token is in the light block and in both dark blocks, with the table's value", () => {
  const all = { ...LIGHT, ...SHAPES };
  for (const name of Object.keys(all)) assert.ok(namesOf(light).includes(`look-${name}`), `light ${name}`);
  for (const name of Object.keys({ ...DARK, ...SHAPES })) {
    assert.ok(namesOf(darkMedia).includes(`look-${name}`), `dark media ${name}`);
    assert.ok(namesOf(darkForced).includes(`look-${name}`), `dark forced ${name}`);
  }
  assert.deepEqual([...namesOf(darkMedia)].sort(), [...namesOf(darkForced)].sort());
  assert.deepEqual([...namesOf(light)].sort(), [...namesOf(darkForced)].sort());
  for (const [name, v] of Object.entries(LIGHT)) assert.equal(valueOf(light, name), v, `light ${name}`);
  for (const [name, v] of Object.entries(DARK)) {
    assert.equal(valueOf(darkMedia, name), v, `dark media ${name}`);
    assert.equal(valueOf(darkForced, name), v, `dark forced ${name}`);
  }
  for (const [name, v] of Object.entries(SHAPES)) {
    for (const body of [light, darkMedia, darkForced]) assert.equal(valueOf(body, name), v, name);
  }
});

test("--look-dot-rgb is the hex of --look-dot in both modes", () => {
  for (const body of [light, darkMedia, darkForced]) {
    const hex = valueOf(body, "dot");
    const rgb = contrastLib.toRgb(hex).join(" ");
    assert.equal(valueOf(body, "dot-rgb"), rgb);
  }
});

// ---------------------------------------------------------------- contrast

const ratio = (body, a, b) => contrastLib.contrast(contrastLib.toRgb(valueOf(body, a)), contrastLib.toRgb(valueOf(body, b)));
const MODELS = ["claude", "gemini", "local", "codex"];

test("contrast holds in both modes, computed from the tokens", () => {
  for (const [mode, body] of [["light", light], ["dark", darkForced]]) {
    const check = (what, against, min) => {
      for (const on of against) {
        const r = ratio(body, what, on);
        assert.ok(r >= min, `${mode}: ${what} on ${on} is ${r.toFixed(2)}, needs ${min}`);
      }
    };
    const s123 = ["surface-1", "surface-2", "surface-3"];
    for (const t of ["text", "muted"]) check(t, s123, 4.5);
    check("on-primary", ["primary"], 4.5);
    check("need", s123, 4.5);
    for (const m of MODELS) check(m, ["surface-1", "surface-2"], 4.5);
    for (const t of ["text", "muted"]) check(t, ["code"], 4.5);
    for (const m of MODELS) check(m, s123, 3);
    for (const t of ["dot", "primary", "off", "focus", "need-dot"]) check(t, s123, 3);
  }
});

test("the engraving under text: the worst case is printed, and text stays readable from 60 px out", () => {
  for (const [mode, body] of [["light", light], ["dark", darkForced]]) {
    const near = contrastLib.textOverEngraving(valueOf(body, "text"), valueOf(body, "engrave"), valueOf(body, "surface-1"), 0);
    const far = contrastLib.textOverEngraving(valueOf(body, "text"), valueOf(body, "engrave"), valueOf(body, "surface-1"), 60);
    console.log(`engraving ${mode}: under the strongest line text is ${near.ratio.toFixed(2)}:1 (alpha ${near.alpha.toFixed(2)}); from 60 px out ${far.ratio.toFixed(2)}:1 (alpha ${far.alpha.toFixed(2)})`);
    assert.ok(far.ratio >= 4.5, `${mode}: ${far.ratio}`);
  }
});

// ------------------------------------------------------------------- scope

/** Selectors of every rule, with the at-rule they sit in dropped. */
function selectors(css) {
  return [...css.matchAll(/([^{}@;][^{}]*)\{[^{}]*\}/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith("@") && !/^\d|^from|^to/.test(s));
}

test("every selector of the blocks starts with .pk-look; no :root and no plain-theme token outside the token blocks", () => {
  for (const sel of selectors(blocksCss)) {
    for (const part of sel.split(",")) assert.ok(part.trim().startsWith(".pk-look"), `selector ${part.trim()}`);
  }
  assert.ok(!blocksCss.includes(":root"));
  const outside = tokensCss.replace(/@media[^{]*\{[\s\S]*?\n\}\r?\n/, "");
  for (const sel of selectors(outside)) {
    assert.ok(sel.includes(".pk-look"), sel);
  }
  for (const name of ["--surface", "--text", "--iris", "--border", "--divider", "--amber", "--red", "--chip"]) {
    for (const css of [tokensCss, blocksCss]) assert.ok(!new RegExp(`${name}\\s*[:)]`).test(css), name);
  }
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
    for (const m of css.matchAll(/(?<![\w-])font\s*:\s*([^;]+);/g)) assert.ok(!/\d\s*px\s*\//.test(m[1]) && !/^\S+\s+\d*\.?\d+px/.test(m[1]), m[0]);
  }
  assert.ok(blocksCss.includes("@media (forced-colors: active)"));
});

test("new TypeScript and preview files hold no loop, timer, markup string, style string, storage or network", () => {
  const files = [
    ...readdirSync(shellDir).filter((f) => /^enamel-.*\.(ts|css)$/.test(f)).map((f) => join(shellDir, f)),
    ...readdirSync(devDir).filter((f) => /^enamel-preview\./.test(f)).map((f) => join(devDir, f)),
  ];
  assert.ok(files.length >= 9);
  const banned = ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "cssText", 'setAttribute("style"', "style=", "<style", "localStorage", "fetch("];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const word of banned) assert.ok(!text.includes(word), `${file} contains ${word}`);
    if (file.startsWith(shellDir)) {
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) assert.ok(m[1].startsWith("./"), `${file} imports ${m[1]}`);
    }
  }
});

// ---------------------------------------------------------------- engraving

/** A canvas context that only records. */
function fakeContext() {
  const log = { stroke: 0, lineTo: 0, moveTo: 0, closePath: 0, alphas: [], lineWidth: 0, translate: null, scale: null };
  const ctx = {
    strokeStyle: "", lineWidth: 0,
    beginPath() {}, moveTo() { log.moveTo++; }, lineTo() { log.lineTo++; }, closePath() { log.closePath++; },
    stroke() { log.stroke++; log.alphas.push(Number(/,\s*([\d.]+)\)$/.exec(ctx.strokeStyle)?.[1])); log.lineWidth = ctx.lineWidth; },
    translate(x, y) { log.translate = [x, y]; }, scale(x, y) { log.scale = [x, y]; },
  };
  return { ctx, log };
}

test("the engraving's numbers", () => {
  const spec = eng.engravingSpec();
  assert.equal(spec.rings, 34);
  assert.equal(spec.lobes, 24);
  assert.equal(spec.steps, 720);
  assert.equal(spec.stroke, 0.7);
  assert.equal(eng.ringRadius(0), 22);
  assert.equal(eng.ringRadius(33), 451);
  assert.equal(spec.size, 960);
  assert.ok(eng.ringRadius(33) + eng.ringAmplitude(33) < 480);
  assert.ok(Math.abs(eng.ringAmplitude(0) - 4.99) < 0.01 && Math.abs(eng.ringAmplitude(33) - 24.295) < 0.01);
  // Alpha by radius over 451, straight between the stops.
  const [a0, a1, a2, a3] = [0, 0.16, 0.45, 1].map((t) => eng.alphaAt(t));
  assert.deepEqual([a0, a1, a2, a3].map((a) => Number(a.toFixed(2))), [0.75, 0.36, 0.11, 0.02]);
  assert.ok(Math.abs(eng.alphaAt(0.08) - 0.555) < 1e-9);
  assert.ok(Math.abs(eng.alphaAt(0.725) - 0.065) < 1e-9);
  assert.equal(Number(eng.ringAlpha(33).toFixed(4)), 0.02);
  for (let k = 1; k < 34; k++) assert.ok(eng.ringAlpha(k) < eng.ringAlpha(k - 1), `alpha falls at ${k}`);
  assert.ok(eng.ringAlpha(0) < 0.75 && eng.ringAlpha(0) > 0.6);
});

test("ring(k): 721 points, closed, within R +/- A, neighbours in opposite phase", () => {
  for (let k = 0; k < 34; k++) {
    const pts = eng.ring(k, 720);
    assert.equal(pts.length, 721);
    assert.deepEqual(pts[0], pts[720]);
    const R = eng.ringRadius(k);
    const A = eng.ringAmplitude(k);
    for (const p of pts) {
      const r = Math.hypot(p.x, p.y);
      assert.ok(r >= R - A - 1e-6 && r <= R + A + 1e-6, `ring ${k} radius ${r}`);
    }
  }
  for (let k = 0; k < 33; k++) {
    const here = Math.hypot(eng.ring(k)[0].x, eng.ring(k)[0].y);
    const next = Math.hypot(eng.ring(k + 1)[0].x, eng.ring(k + 1)[0].y);
    const maxHere = k % 2 === 0;
    assert.ok(Math.abs(here - (eng.ringRadius(k) + (maxHere ? 1 : -1) * eng.ringAmplitude(k))) < 1e-6);
    assert.ok(Math.abs(next - (eng.ringRadius(k + 1) + (maxHere ? -1 : 1) * eng.ringAmplitude(k + 1))) < 1e-6);
  }
});

test("drawEngraving: 34 strokes, at most 24,480 segments, alpha falling ring by ring", () => {
  const { ctx, log } = fakeContext();
  eng.drawEngraving(ctx, 1, "#B2C6FF");
  assert.equal(log.stroke, 34);
  assert.equal(log.moveTo, 34);
  assert.ok(log.lineTo <= 24480 && log.lineTo >= 34 * 700, String(log.lineTo));
  assert.equal(log.lineWidth, 0.7);
  assert.deepEqual(log.translate, [480, 480]);
  for (let k = 1; k < 34; k++) assert.ok(log.alphas[k] < log.alphas[k - 1], `ring ${k}`);
  assert.equal(log.alphas[33], 0.02);
  const two = fakeContext();
  eng.drawEngraving(two.ctx, 2, "#3C5CD2");
  assert.deepEqual(two.log.scale, [2, 2]);
});

test("offsetFor: the dot's offset from the plate, and neighbouring plates agree on the same dot", () => {
  const dot = { left: 300, top: 40, width: 30, height: 30 };
  const a = { left: 100, top: 20, width: 500, height: 60 };
  const b = { left: 120, top: 100, width: 220, height: 200 };
  assert.deepEqual(eng.offsetFor(a, dot), { x: 215, y: 35 });
  assert.deepEqual(eng.offsetFor(b, dot), { x: 195, y: -45 });
  // The image sits at (offset - 480) in each plate: both put its centre on the dot.
  for (const p of [a, b]) {
    const at = eng.offsetFor(p, dot);
    assert.equal(p.left + at.x, 315);
    assert.equal(p.top + at.y, 55);
  }
});

/** A canvas that counts its encodings; `toBlob` answers when `release()` is called, so a test can make a result late. */
function fakeMaker(counter) {
  return () => ({
    width: 0, height: 0,
    getContext: () => fakeContext().ctx,
    toBlob: (done, type) => {
      counter.n++;
      counter.types.push(type);
      const answer = () => done(new Blob([`png ${counter.n}`], { type }));
      if (counter.hold) counter.held.push(answer);
      else answer();
    },
  });
}

/** Counts the object URLs made and revoked. */
function fakePort() {
  const port = { made: [], revoked: [] };
  port.createObjectURL = () => { const url = `blob:test/${port.made.length + 1}`; port.made.push(url); return url; };
  port.revokeObjectURL = (url) => port.revoked.push(url);
  return port;
}

test("the cache holds one image: the same mode and scale is one drawing and one object URL, a change revokes the old one after the new is applied", async () => {
  const counter = { n: 0, types: [], held: [] };
  const port = fakePort();
  const cache = eng.createEngravingCache(fakeMaker(counter), port);
  assert.equal(cache.size(), 0);
  const order = [];
  const first = await cache.url("dark", "#B2C6FF", 1, (css) => order.push(["apply", css]));
  assert.equal(first, 'url("blob:test/1")');
  assert.match(first, /^url\("blob:/);
  assert.equal(await cache.url("dark", "#B2C6FF", 1), first);
  assert.equal(counter.n, 1);
  assert.equal(port.made.length, 1);
  assert.deepEqual(counter.types, ["image/png"]);
  assert.equal(cache.size(), 1);

  port.revokeObjectURL = (url) => { order.push(["revoke", url]); port.revoked.push(url); };
  await cache.url("light", "#3C5CD2", 1, (css) => order.push(["apply", css]));
  assert.deepEqual(order.slice(1), [["apply", 'url("blob:test/2")'], ["revoke", "blob:test/1"]], "applied first, then the old one revoked");
  assert.equal(cache.size(), 1);
  await cache.url("light", "#3C5CD2", 2);
  assert.equal(counter.n, 3);
  assert.deepEqual(port.revoked, ["blob:test/1", "blob:test/2"]);
  cache.clear();
  assert.equal(cache.size(), 0);
  assert.deepEqual(port.revoked, ["blob:test/1", "blob:test/2", "blob:test/3"], "clear revokes the held image");
});

test("two requests for the same key while it is drawn are one drawing, and both appliers run", async () => {
  const counter = { n: 0, types: [], hold: true, held: [] };
  const port = fakePort();
  const cache = eng.createEngravingCache(fakeMaker(counter), port);
  const seen = [];
  const a = cache.url("dark", "#B2C6FF", 2, (css) => seen.push(["a", css]));
  const b = cache.url("dark", "#B2C6FF", 2, (css) => seen.push(["b", css]));
  assert.equal(counter.n, 1);
  counter.held.shift()();
  assert.equal(await a, await b);
  assert.equal(port.made.length, 1);
  assert.deepEqual(seen.map((x) => x[0]), ["a", "b"]);
});

test("a result that arrives after the mode changed again is revoked and never applied", async () => {
  const counter = { n: 0, types: [], hold: true, held: [] };
  const port = fakePort();
  const cache = eng.createEngravingCache(fakeMaker(counter), port);
  const applied = [];
  const late = cache.url("dark", "#B2C6FF", 1, (css) => applied.push(css));
  const newer = cache.url("light", "#3C5CD2", 1, (css) => applied.push(css));
  assert.equal(counter.n, 2);
  counter.held[1]();
  const wanted = await newer;
  counter.held[0]();
  assert.equal(await late, wanted, "the late request is given the newest image");
  assert.deepEqual(applied, [wanted], "only the newest was applied");
  assert.deepEqual(port.revoked, ["blob:test/2"], "the late one's object URL was revoked at once");
  assert.equal(cache.size(), 1);
  // A result that arrives after clear() is dropped the same way.
  const third = cache.url("dark", "#B2C6FF", 2);
  cache.clear();
  counter.held[2]();
  assert.equal(await third, "");
  assert.equal(cache.size(), 0);
  assert.equal(port.made.length, port.revoked.length, "every object URL made was revoked");
});

test("a failed encoding leaves nothing held and the next request draws again", async () => {
  const port = fakePort();
  let fail = true;
  const cache = eng.createEngravingCache(() => ({
    width: 0, height: 0, getContext: () => fakeContext().ctx,
    toBlob: (done) => done(fail ? null : new Blob(["x"])),
  }), port);
  await assert.rejects(cache.url("dark", "#B2C6FF", 1), /could not be encoded/);
  assert.equal(cache.size(), 0);
  fail = false;
  assert.match(await cache.url("dark", "#B2C6FF", 1), /^url\("blob:/);
});

test("the scale is 1 up to a ratio of 1.25 and 2 above it", () => {
  for (const ratio of [0.5, 1, 1.1, 1.25]) assert.equal(eng.engravingScale(ratio), 1, String(ratio));
  for (const ratio of [1.26, 1.5, 2, 3]) assert.equal(eng.engravingScale(ratio), 2, String(ratio));
});

// ----------------------------------------------------------------- rosette

test("rosettes: lobes 8, 4, 6, 5 and 7 for the rest; 121 points; two paths that differ; inside the box; no style", () => {
  assert.deepEqual(["claude", "gemini", "local", "codex", "anything"].map(ros.lobesFor), [8, 4, 6, 5, 7]);
  for (const n of [8, 4, 6, 5, 7]) {
    const a = ros.rosettePoints(n, 0);
    const b = ros.rosettePoints(n, Math.PI);
    assert.equal(a.length, 121);
    assert.equal(b.length, 121);
    assert.notDeepEqual(a, b);
    for (const p of [...a, ...b]) assert.ok(p.x >= 0 && p.x <= 22 && p.y >= 0 && p.y <= 22);
  }
  const svg = ros.rosette("claude");
  assert.equal(svg.getAttribute("style"), null);
  assert.equal(svg.getAttribute("aria-hidden"), "true");
  assert.equal(svg.find("PATH").length, 2);
  assert.equal(svg.find("CIRCLE").length, 1);
  assert.ok(svg.getAttribute("class").includes("pk-rosette-claude"));
  assert.ok(!ros.rosette("zzz").getAttribute("class").includes("claude"));
});

// ------------------------------------------------------------------ blocks

test("action, toggle, fold, light, lamp, key and display on the fake DOM", () => {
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
  assert.equal(sw.getAttribute("aria-label"), "Sounds");
  assert.equal(sw.getAttribute("aria-checked"), "false");
  sw.fire("click");
  assert.equal(sw.getAttribute("aria-checked"), "true");
  sw.fire("click");
  assert.deepEqual(seen, [true, false]);

  const toggled = [];
  const closed = parts.fold({ title: "Claude", sub: "2", open: false, body: () => parts.key("x"), onToggle: (o) => toggled.push(o) });
  const head = closed.find("BUTTON")[0];
  assert.equal(closed.find(".pk-fold-body").length, 0);
  assert.equal(head.getAttribute("aria-expanded"), "false");
  head.fire("click");
  const body = closed.find(".pk-fold-body")[0];
  assert.ok(body);
  assert.equal(head.getAttribute("aria-expanded"), "true");
  assert.equal(head.getAttribute("aria-controls"), body.id);
  head.fire("click");
  assert.equal(closed.find(".pk-fold-body").length, 0);
  assert.deepEqual(toggled, [true, false]);
  assert.equal(parts.fold({ title: "G", open: true, body: () => parts.key("y") }).find(".pk-fold-body").length, 1);

  const on = parts.light("see", true, "Seeing, on");
  const off = parts.light("see", false, "Seeing, off");
  for (const l of [on, off]) {
    assert.equal(l.getAttribute("role"), "img");
    assert.ok(l.getAttribute("aria-label"));
  }
  assert.equal(on.find(".pk-light-dot").length, 1);
  assert.equal(off.find(".pk-light-dot").length, 0);
  assert.notEqual(on.find("SVG")[0].getAttribute("stroke-width"), off.find("SVG")[0].getAttribute("stroke-width"));

  const need = parts.lamp("need");
  assert.ok(need.find("CIRCLE").length >= 1);
  assert.ok(need.find("CIRCLE").every((c) => c.getAttribute("fill") === "none"));
  assert.ok(parts.lamp("lit").find("CIRCLE").some((c) => c.getAttribute("fill") === "currentColor"));
  assert.equal(parts.lamp("lit").getAttribute("aria-hidden"), "true");

  assert.equal(parts.key("Ctrl").tagName, "KBD");
  assert.equal(parts.display("h2", "Hi", "big").className, "pk-display-big");
  assert.equal(parts.display("h2", "Hi", "group").className, "pk-display-group");
  assert.equal(parts.display("p", "Hi").className, "pk-display");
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
  assert.equal(nodes[2].textContent, evil);
});

test("building every block and disposing leaves nothing alive", () => {
  const leaks = watchLeaks();
  try {
    const own = new Disposer();
    parts.plate(parts.action("a"), parts.toggle("t", true), parts.key("k"), parts.lamp("lit"), parts.light("act", true, "x"), ros.rosette("codex"));
    parts.fold({ title: "f", open: true, body: () => parts.key("b") });
    own.dispose();
    leaks.assertNone("enamel blocks");
  } finally {
    leaks.clear();
    leaks.restore();
  }
});
