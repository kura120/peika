// The request window (src-tauri/src/kernel/request_*.rs, request.html,
// src/request/): no other window can call it, feed it, move it or cover it for
// good, and its page is fixed. Read as text; every check is tried on made-up
// samples first.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(ROOT + path, "utf8").replaceAll("\r\n", "\n");
const list = (dir, ext) =>
  readdirSync(ROOT + dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(ext))
    .map((entry) => `${entry.parentPath ?? entry.path}/${entry.name}`.replaceAll("\\", "/"))
    .map((path) => path.slice(path.lastIndexOf(`${dir}/`)));

const RUST = "src-tauri/src";
const KERNEL = `${RUST}/kernel/`;
const WINDOW = `${KERNEL}request_window.rs`;
const PAGE = list("src/request", ".ts");
const SHEETS = list("src/request", ".css");

const withoutComments = (text) => text.replace(/^\s*\/\/.*$/gm, "");
/** The code before the tests, without comments. */
const code = (text) => withoutComments(text.split("\n#[cfg(test)]\nmod tests")[0]);
/** A TypeScript or CSS text without its comments. */
const bare = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const COMMANDS = ["request_window_ready", "request_window_pull", "request_window_fit", "request_window_answer", "request_window_give_back"];

/** The commands of a Rust text: name, parameters, and what it does first. */
const commandsOf = (text) =>
  [...withoutComments(text).matchAll(/#\[tauri::command[^\]]*\]\s*pub (async )?fn (\w+)\(([^{]*)\)(?: -> [^{]+)?\s*\{\s*([^\n]*)/g)].map(
    ([, waits, name, params, first]) => ({ name, waits: Boolean(waits), params: params.trim(), first: first.trim() }),
  );

/** What is wrong with a command. */
function wrongIn({ waits, params, first }) {
  const wrong = [];
  if (waits) wrong.push("async");
  if (!/^webview: tauri::Webview\b(?!Window)/.test(params)) wrong.push("webview");
  if (!/^only_here\(&webview\)\?;$/.test(first)) wrong.push("check");
  if (/\bCaller\b/.test(params)) wrong.push("caller");
  if (/\b\w*(?:label|window)\w*\s*:/i.test(params)) wrong.push("label");
  return wrong;
}

/** Each `log::line(` and what is given to it. */
const logged = (text) => [...code(text).matchAll(/\blog::line\(([^;]*?)\)(?=[;,\s]|$)/g)].map(([, said]) => said.trim());
const isFixed = (said) => /^"[^"{]*"$/.test(said);

const FORBIDDEN = [
  "innerHTML", "insertAdjacentHTML", "outerHTML", "document.write", "srcdoc", "DOMParser", "eval", "new Function", "fetch(",
  "XMLHttpRequest", "WebSocket", "localStorage", "sessionStorage", "indexedDB", "window.open", "location.", "setInterval",
  "requestAnimationFrame", 'createElement("a")', 'createElement("img")', "data-tauri-drag-region", "dataset.theme", 'setAttribute("style"',
];
const forbidden = (text) => FORBIDDEN.filter((name) => (name === "eval" ? /\beval\b/.test(text) : text.includes(name)));

const importsOf = (text) => [...bare(text).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)].map(([, from]) => from);
const badImports = (text) => importsOf(text).filter((from) => !/^\.\/[a-z]+$/.test(from) && !["@tauri-apps/api/core", "@tauri-apps/api/event"].includes(from));

/** The policy of a page, as a set of directives. */
const policyOf = (html) => {
  const policy = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/)?.[1] ?? "";
  return policy.split(";").map((directive) => directive.trim()).filter(Boolean).sort();
};

/** What a page must not hold. */
function badHtml(html) {
  const bad = [];
  if (/<style\b/i.test(html)) bad.push("style element");
  if (/\sstyle\s*=/i.test(html)) bad.push("style attribute");
  if (/\son\w+\s*=/i.test(html)) bad.push("handler");
  if (/<script\b(?![^>]*\ssrc=)/i.test(html) || /<script\b[^>]*>\s*[^<\s]/i.test(html)) bad.push("inline script");
  for (const [, address] of html.matchAll(/\s(?:src|href)\s*=\s*"([^"]*)"/gi)) if (!/^\.\/[\w./-]+$/.test(address)) bad.push(address);
  return bad;
}

const RAISES = /\bset_always_on_top\(|\balways_on_top\(true\)|\braise_topmost\(/;
/** The only places that put a window above the others. */
const RAISERS = ["island.rs", "desktop.rs", "flow/pill.rs", "capture/mod.rs", "toast.rs", "platform/windows.rs", "platform/linux.rs", "kernel/request_window.rs"];

const hasWildcardArm = (text) => /(?:^|[\s|(])_\w*\s*(?:if [^=]*)?=>/m.test(text);
const IMPURE = [
  ["tauri", /\btauri\b/], ["tokio", /\btokio\b/], ["std::fs", /\bstd::fs\b/], ["File", /\bFile\b/], ["SystemTime", /\bSystemTime\b/],
  ["Instant", /\bInstant\b/], ["thread", /\bthread\b/], ["sleep", /\bsleep\b/], ["async", /\basync\b/], ["await", /\bawait\b/],
  ["unwrap(", /\bunwrap\(/], ["expect(", /\bexpect\(/], ["panic!", /\bpanic!/], ["log::", /\blog::/],
];
const impure = (text) => IMPURE.filter(([, form]) => form.test(withoutComments(text))).map(([name]) => name);

const SENDS = /\bemit(?:_to|_filter)?\(|\.await\b|\bspawn\(|\bhands\./;
/** What is sent, spawned, awaited or done to the window inside the lock. */
function heldOverASend(text) {
  const source = code(text);
  const found = [];
  for (const { index } of source.matchAll(/\.with\(/g)) {
    let depth = 0;
    let end = index + ".with".length;
    do {
      if (source[end] === "(") depth++;
      else if (source[end] === ")") depth--;
      end++;
    } while (depth > 0 && end < source.length);
    if (SENDS.test(source.slice(index, end))) found.push(source.slice(index, end));
  }
  return found;
}

test("the checks see what they should (made-up samples)", () => {
  const command = (params, first, waits = "") => commandsOf(`#[tauri::command]\npub ${waits}fn a(${params}) -> Result<(), &'static str> {\n    ${first}\n    b();\n}\n`)[0];
  const good = "webview: tauri::Webview, state: State<R>, id: String";
  assert.deepEqual(wrongIn(command(good, "only_here(&webview)?;")), []);
  assert.deepEqual(wrongIn(command(good, "let a = 1;")), ["check"]);
  assert.deepEqual(wrongIn(command(good, "// only_here(&webview)?;")), ["check"]);
  assert.deepEqual(wrongIn(command(good, "let _ = only_here(&webview);")), ["check"]);
  assert.deepEqual(wrongIn(command(good, "only_here(&webview)?;", "async ")), ["async"]);
  assert.deepEqual(wrongIn(command("id: String, webview: tauri::Webview", "only_here(&webview)?;")), ["webview"]);
  assert.deepEqual(wrongIn(command("webview: tauri::WebviewWindow", "only_here(&webview)?;")), ["webview"]);
  assert.deepEqual(wrongIn(command(`${good}, caller: Caller`, "only_here(&webview)?;")), ["caller"]);
  assert.deepEqual(wrongIn(command(`${good}, label: String`, "only_here(&webview)?;")), ["label"]);
  assert.deepEqual(wrongIn(command(`${good}, window_name: String`, "only_here(&webview)?;")), ["label"]);

  assert.deepEqual(logged('log::line("a");\nA => log::line("b"),\n// log::line("c");\nlog::line(format!("d {e}"));'), ['"a"', '"b"', 'format!("d {e}")']);
  assert.ok(isFixed('"a b"') && !isFixed('"a {b}"') && !isFixed('format!("a")') && !isFixed("said"));

  for (const name of FORBIDDEN) assert.deepEqual(forbidden(`x ${name} y`), [name], name);
  assert.deepEqual(forbidden("const evaluate = 1; setTimeout(a); allocation = 2;"), []);
  assert.deepEqual(badImports('import { a } from "./api";\nimport { invoke } from "@tauri-apps/api/core";'), []);
  for (const from of ["../core/bridge", "./../shell/x", "@tauri-apps/api/window", "@tauri-apps/api", "https://x.example/a.js", "./request.css"]) {
    assert.deepEqual(badImports(`import { a } from "${from}";`), [from]);
    assert.deepEqual(badImports(`await import("${from}");`), [from]);
    assert.deepEqual(badImports(`import "${from}";`), [from]);
  }

  assert.deepEqual(badHtml('<link href="./a.css"><script type="module" src="./a.ts"></script>'), []);
  assert.deepEqual(badHtml("<style>a</style>"), ["style element"]);
  assert.deepEqual(badHtml('<p style="a">'), ["style attribute"]);
  assert.deepEqual(badHtml('<p onclick="a">'), ["handler"]);
  assert.deepEqual(badHtml("<script>a()</script>"), ["inline script"]);
  assert.deepEqual(badHtml('<script src="https://x/a.js"></script>'), ["https://x/a.js"]);
  assert.deepEqual(badHtml('<script src="//x/a.js"></script>'), ["//x/a.js"]);
  assert.deepEqual(policyOf('<meta http-equiv="Content-Security-Policy" content="b c; a;">'), ["a", "b c"]);

  for (const raises of ["win.set_always_on_top(true);", ".always_on_top(true)", "platform::raise_topmost(&win);"]) assert.ok(RAISES.test(raises));
  assert.ok(!RAISES.test(".always_on_top(false)"));
  assert.ok(hasWildcardArm("match a {\n    _ => 1,\n}") && hasWildcardArm("A | _other => 1") && !hasWildcardArm("map(|_| 1)\nA(_) => 2"));
  assert.deepEqual(impure("// tokio\nlet d: Duration;\n"), []);
  assert.deepEqual(impure("a.unwrap();"), ["unwrap("]);
  assert.equal(heldOverASend("fn f() { s.with(|i| { hands.raise(); }); }").length, 1);
  assert.equal(heldOverASend("fn f() { s.with(|i| i.a()); hands.raise(); }").length, 0);
});

// ── The commands ──────────────────────────────────────────────────────────────

test("every command first checks that the window itself calls it", () => {
  const commands = commandsOf(read(WINDOW));
  assert.deepEqual(commands.map((command) => command.name), COMMANDS);
  assert.equal(read(WINDOW).split("#[tauri::command").length - 1, COMMANDS.length);
  for (const command of commands) assert.deepEqual(wrongIn(command), [], command.name);
  // The check is the label Tauri puts on the call, and that the window was made.
  const source = code(read(WINDOW));
  assert.match(source, /fn only_here\(webview: &tauri::Webview\) -> Result<\(\), &'static str> \{[^}]*request_state::only_here\(webview\.label\(\), made\)/);
  assert.ok(!/\bCaller\b/.test(source));
  assert.ok(!read(WINDOW).includes("Deserialize"));
  assert.match(read(`${KERNEL}caller.rs`), /const REQUEST_WINDOW: \[&str; 2\] = \["toast", "request"\];/);
});

test("the commands are registered once, and only there", () => {
  for (const name of COMMANDS) {
    const said = list(RUST, ".rs").filter((file) => file !== WINDOW && new RegExp(`\\b${name}\\b`).test(read(file)));
    assert.deepEqual(said, [`${RUST}/lib.rs`], name);
    assert.equal(read(`${RUST}/lib.rs`).split(`kernel::request_window::${name},`).length, 2, name);
    const pages = list("src", ".ts").filter((file) => read(file).includes(name));
    assert.deepEqual(pages, ["src/request/api.ts"], name);
  }
});

test("the state is there from the start, and made is said once", () => {
  assert.equal(read(`${RUST}/lib.rs`).split(".manage(kernel::request_window::RequestWindow::default())").length, 2);
  assert.equal(code(read(WINDOW)).split("made.store(").length, 2);
});

test("an event says that something changed, and no more", () => {
  const source = code(read(WINDOW));
  assert.equal(source.match(/\.emit\w*\(/g)?.length, 1);
  assert.match(source, /fn send_nudge\(app: &AppHandle, revision: u64\) \{\s*let _ = app\.emit_to\(LABEL, NUDGE, revision\);\s*\}/);
  assert.match(source, /const NUDGE: &str = "request-window-nudge";/);
  assert.match(read(`${KERNEL}request_state.rs`), /pub const LABEL: &str = "request";/);
  for (const name of ["request_face", "request_state", "request_demo"]) assert.ok(!/\bemit/.test(code(read(`${KERNEL}${name}.rs`))), name);
});

test("no lock is held over what is sent or done to the window", () => {
  const source = code(read(WINDOW));
  assert.deepEqual(heldOverASend(source), []);
  assert.equal(source.match(/self\.inner\.locked\(\)/g)?.length, 1);
  // Lowered, then sent: a change in between has a nudge of its own.
  assert.match(source, /sleep\(NUDGE_AFTER\)\.await;\s*drop\(raised\);\s*real\.on_main\(/);
});

test("the log says fixed lines only", () => {
  for (const name of ["request_window", "request_demo"]) {
    const lines = logged(read(`${KERNEL}${name}.rs`));
    assert.ok(lines.length > 0);
    assert.equal(lines.length, code(read(`${KERNEL}${name}.rs`)).match(/\blog::line\(/g)?.length);
    for (const line of lines) assert.ok(isFixed(line), line);
  }
});

// ── The window ────────────────────────────────────────────────────────────────

test("the window takes no focus, and stays where it is", () => {
  const source = code(read(WINDOW));
  for (const flag of [
    ".always_on_top(true)", ".focusable(false)", ".focused(false)", ".closable(false)", ".minimizable(false)", ".maximizable(false)",
    ".skip_taskbar(true)", ".decorations(false)", ".on_navigation(", 'WebviewUrl::App("request.html"', "prevent_close()", ".visible(PARK)",
  ]) {
    assert.ok(source.includes(flag), flag);
  }
  assert.ok(!/\btoast::/.test(source));
  // The focus is taken in one place, for the user's own shortcut.
  assert.equal(source.match(/\.set_focus\(/g)?.length, 1);
  assert.match(source, /pub fn take_keyboard<[^{]*\{[^}]*(?:\}[^}]*)*\.set_focus\(\)/);
  assert.equal(source.match(/\bset_activating\(/g)?.length, 1);
  // Shown by a move where it is parked.
  assert.match(source, /if appearing && !PARK \{\s*let _ = win\.show\(\);\s*\}/);
  assert.equal(source.match(/win\.show\(\)/g)?.length, 1);
  const shortcuts = read(`${RUST}/shortcuts.rs`);
  assert.equal(shortcuts.split('action == "goToAlert" && crate::kernel::request_window::take_keyboard(app)').length, 2);
});

test("the keeper is the only repeated thing, and it ends with the showing", () => {
  const source = code(read(WINDOW));
  assert.equal(source.match(/\bloop\b/g)?.length, 1);
  assert.equal(source.match(/\bwhile\b|\binterval\(/g), null);
  assert.match(source, /loop \{\s*tokio::time::sleep\(KEEP_EVERY\)\.await;\s*if !real\.life\.keeps\(turn\) \{\s*return;\s*\}/);
});

test("whatever puts a window above the others is known to the keeper", () => {
  const raisers = list(RUST, ".rs")
    .filter((file) => RAISES.test(code(read(file))))
    .map((file) => file.slice(RUST.length + 1));
  assert.deepEqual(
    raisers.filter((file) => !RAISERS.includes(file)),
    [],
    "a new place raises a window: make sure the request window's keeper (kernel/request_window.rs) still puts it back above, then list it here",
  );
  for (const file of RAISERS) assert.ok(raisers.includes(file), `${file} no longer raises a window: take it off the list`);
});

test("the window may hear an event, and nothing else", () => {
  const capability = JSON.parse(read("src-tauri/capabilities/request.json"));
  assert.deepEqual(capability.windows, ["request"]);
  assert.deepEqual(capability.permissions, ["core:event:allow-listen", "core:event:allow-unlisten"]);
  assert.equal(capability.webviews, undefined);
  for (const file of list("src-tauri/capabilities", ".json")) {
    if (file.endsWith("/request.json")) continue;
    const other = JSON.parse(read(file));
    assert.ok(![...(other.windows ?? []), ...(other.webviews ?? [])].some((name) => name === "request" || name.includes("*")), file);
  }
});

test("the step is named, and optional", () => {
  assert.match(read(`${RUST}/lib.rs`), /\(Step::RequestWindow, "request-window", &\[\], Role::Optional\),/);
  const reason = code(read(WINDOW)).match(/Err\("([^"]*)"\.to_string\(\)\)/)?.[1];
  assert.equal(reason, "the request window could not be made");
  assert.doesNotMatch(reason, /\b(kernel|hook|pipe|shell|tier|mcp|manifest|capabilit)/i);
});

test("the demo is in debug builds only, and its variable in its file only", () => {
  assert.match(read(`${KERNEL}mod.rs`), /#\[cfg\(debug_assertions\)\]\npub mod request_demo;/);
  const said = list(RUST, ".rs").filter((file) => read(file).includes("PEIKA_REQUEST_DEMO"));
  assert.deepEqual(said, [`${KERNEL}request_demo.rs`]);
  assert.match(code(read(WINDOW)), /#\[cfg\(debug_assertions\)\]\s*if let Some\(demo\) = super::request_demo::start\(app\)/);
  assert.equal(code(read(WINDOW)).match(/request_demo/g)?.length, 1);
});

test("the rules are pure, and have no wildcard arm", () => {
  for (const name of ["request_face", "request_state"]) {
    const text = read(`${KERNEL}${name}.rs`);
    assert.deepEqual(impure(text), [], name);
    assert.ok(!hasWildcardArm(code(text)), name);
    assert.match(text, /^\/\/[^]*?pure and must stay so/);
  }
  for (const file of list(KERNEL.slice(0, -1), ".rs")) assert.ok(!read(file).includes("Deserialize"), file);
  const mod = read(`${KERNEL}mod.rs`);
  for (const attribute of ["#![forbid(unsafe_code)]", "#![deny(clippy::wildcard_enum_match_arm)]", "#![deny(clippy::unwrap_used, clippy::expect_used)]"]) {
    assert.ok(mod.includes(attribute), attribute);
  }
});

test("the four summaries are found by the language scan", () => {
  const said = [...read(`${KERNEL}requests_host.rs`).matchAll(/const \w+: &str = crate::i18n::n_\("([^"]*)"\);/g)].map(([, text]) => text);
  assert.equal(said.length, 4);
  for (const sentence of said) {
    assert.equal(sentence.split("{agent}").length, 2, sentence);
    assert.doesNotMatch(sentence, /kernel|queue|session|hook|relay/i);
  }
});

// ── The page ──────────────────────────────────────────────────────────────────

test("the page loads its own files and nothing else", () => {
  const html = read("request.html");
  assert.deepEqual(policyOf(html), [
    "base-uri 'none'", "connect-src ipc: http://ipc.localhost", "default-src 'none'", "font-src 'none'", "form-action 'none'",
    "frame-src 'none'", "img-src 'none'", "media-src 'none'", "object-src 'none'", "script-src 'self'", "style-src 'self'",
  ]);
  assert.doesNotMatch(policyOf(html).join(";"), /unsafe|\*|data:|blob:/);
  assert.deepEqual(badHtml(html), []);
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="\.\/([^"]+)"/g)].map(([, file]) => file);
  assert.deepEqual(sheets.sort(), [...SHEETS].sort());
  assert.equal(sheets.length, 2);
  assert.equal(html.match(/<script\b/g)?.length, 1);
  assert.equal(read("vite.config.ts").split('request: resolve(__dirname, "request.html"),').length, 2);
});

test("the page imports its own files, and two of Tauri's", () => {
  assert.deepEqual(PAGE.map((file) => file.split("/").pop()).sort(), ["api.ts", "guard.ts", "main.ts", "text.ts", "view.ts"]);
  for (const file of PAGE) {
    const text = read(file);
    assert.deepEqual(badImports(text), [], file);
    const tauri = importsOf(text).filter((from) => from.startsWith("@"));
    assert.deepEqual(tauri, file.endsWith("/api.ts") ? ["@tauri-apps/api/core", "@tauri-apps/api/event"] : [], file);
    if (!file.endsWith("/api.ts")) assert.doesNotMatch(bare(text), /\binvoke\b|\blisten\(["']/, file);
  }
  const api = bare(read("src/request/api.ts"));
  assert.deepEqual([...api.matchAll(/\binvoke(?:<\w+>)?\(([^),]*)/g)].map(([, name]) => name), COMMANDS.map((name) => `"${name}"`));
  assert.deepEqual([...api.matchAll(/\blisten\(([^,]*),/g)].map(([, name]) => name), ['"request-window-nudge"']);
});

test("the page turns no text into markup, and reaches nothing", () => {
  for (const file of [...PAGE, ...SHEETS, "request.html"]) {
    assert.deepEqual(forbidden(file.endsWith(".html") ? read(file) : bare(read(file))), [], file);
  }
  for (const file of PAGE) assert.doesNotMatch(bare(read(file)), /data-theme/, file);
  for (const file of SHEETS) {
    assert.doesNotMatch(read(file), /@import|url\(|@font-face|shell/, file);
    assert.doesNotMatch(read(file), /@keyframes|\banimation\b/, file);
  }
});
