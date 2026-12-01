// What the theme's CSS may do with motion, read as text for the CSS tests.
// Every animation and transition sits under a `[data-motion=...]` selector or
// in a `prefers-reduced-motion` block whose selectors are all scoped with
// `:not([data-motion])` (the fallback for a page without the resolver). A
// reduced rule is a fade only. Nothing loops. Works on CRLF text too.

const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\r\n/g, "\n");

/** The top-level blocks of a text: [prelude, body] pairs. */
function blocks(css) {
  const out = [];
  let depth = 0;
  let start = 0;
  let open = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "{") {
      if (depth === 0) open = i;
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) {
        out.push([css.slice(start, open).trim(), css.slice(open + 1, i)]);
        start = i + 1;
      }
    }
  }
  return out;
}

const MOTION = /animation|transition/;

/** The rules (selector text, body) that move, with where they sit. */
export function motionRules(raw) {
  const found = [];
  for (const [prelude, body] of blocks(strip(raw))) {
    if (/^@keyframes/.test(prelude)) continue;
    if (/^@media/.test(prelude)) {
      for (const [selector, inner] of blocks(body)) if (MOTION.test(inner)) found.push({ selector, body: inner, media: prelude });
      continue;
    }
    if (MOTION.test(body)) found.push({ selector: prelude, body, media: null });
  }
  return found;
}

/** What breaks the rule; an empty list is a pass. */
export function motionViolations(raw) {
  const bad = [];
  for (const rule of motionRules(raw)) {
    for (const part of rule.selector.split(",").map((one) => one.trim())) {
      if (rule.media === null && !part.includes("[data-motion=")) bad.push(`unguarded: ${part}`);
      if (rule.media !== null && (!/prefers-reduced-motion/.test(rule.media) || !part.includes(":not([data-motion])"))) bad.push(`media fallback not scoped: ${part}`);
      if (part.includes('[data-motion="reduced"]') && /transform/.test(rule.body)) bad.push(`reduced moves: ${part}`);
    }
    if (/infinite/.test(rule.body)) bad.push(`loops: ${rule.selector}`);
  }
  if (/infinite/.test(strip(raw))) bad.push("infinite in the file");
  return bad;
}

/** Keyframes used by reduced rules must be a fade: no transform in them. */
export function fadeKeyframes(raw) {
  const names = new Set();
  for (const rule of motionRules(raw)) {
    if (!rule.selector.includes('[data-motion="reduced"]') && !(rule.media !== null && /reduce\)/.test(rule.media))) continue;
    for (const m of rule.body.matchAll(/animation:\s*([\w-]+)/g)) names.add(m[1]);
  }
  const bodies = {};
  for (const [prelude, body] of blocks(strip(raw))) if (/^@keyframes/.test(prelude)) bodies[prelude.replace("@keyframes", "").trim()] = body;
  return [...names].map((name) => [name, bodies[name] ?? null]);
}
