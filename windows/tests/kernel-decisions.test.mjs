// What becomes of a permission request is decided in Rust
// (src-tauri/src/kernel/decisions.rs, decisions_host.rs): the island's page only
// draws, says it listens and says a card is up. Read as text; every check is
// tried on made-up samples first, so a check that sees nothing fails.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(ROOT + path, "utf8").replaceAll("\r\n", "\n");
const list = (dir, end) =>
  readdirSync(ROOT + dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(end))
    .map((entry) => `${entry.parentPath ?? entry.path}/${entry.name}`.replaceAll("\\", "/"))
    .map((path) => path.slice(path.lastIndexOf(`${dir}/`)));

const RUST = "src-tauri/src";
const RULES = `${RUST}/kernel/decisions.rs`;
const HOST = `${RUST}/kernel/decisions_host.rs`;
const QUEUE = `${RUST}/kernel/requests.rs`;
const LIB = `${RUST}/lib.rs`;
const HOOKS = "src/island/hooks.ts";
/** The Classic start (main.ts was it before the Plain theme). */
const MAIN = "src/boot-classic.ts";

const withoutComments = (text) => text.replace(/^\s*\/\/.*$/gm, "");
/** The code before the tests, without comments. */
const code = (text) => withoutComments(text.split("\n#[cfg(test)]\n")[0]);

/** The text from `open` to the bracket that closes it. */
function balanced(text, open) {
  const pair = { "{": "}", "(": ")" }[text[open]];
  for (let at = open, depth = 0; at < text.length; at++) {
    if (text[at] === text[open]) depth++;
    else if (text[at] === pair && --depth === 0) return text.slice(open, at + 1);
  }
  return text.slice(open);
}

/** The block after the first `head`, or "". */
function block(text, head) {
  const at = text.indexOf(head);
  return at < 0 ? "" : balanced(text, text.indexOf("{", at));
}

const IMPURE = [
  ["tauri", /\btauri\b/], ["tokio", /\btokio\b/], ["std::fs", /\bstd::fs\b/], ["File", /\bFile\b/], ["SystemTime", /\bSystemTime\b/],
  ["Instant", /\bInstant\b/], ["thread", /\bthread\b/], ["async", /\basync\b/], ["await", /\bawait\b/], ["Mutex", /\bMutex\b/],
  ["unwrap(", /\bunwrap\(/], ["expect(", /\bexpect\(/], ["panic!", /\bpanic!/], ["log::", /\blog::/], ["emit", /\bemit\w*\(/],
];
const impure = (text) => IMPURE.filter(([, form]) => form.test(withoutComments(text))).map(([name]) => name);
/** A `match` arm that takes whatever is left of an enum; a text's `_other` is no enum's. */
const hasWildcardArm = (text) => /(?:^|[\s|(])_\s*(?:if [^=]*)?=>/m.test(text);
/** A Rust `const NAME: usize = n;`. */
const constant = (text, name) => Number(new RegExp(`\\bconst ${name}: usize = (\\d+);`).exec(text)?.[1]);
/** A TypeScript `export const NAME = n;`. */
const exported = (text, name) => Number(new RegExp(`\\bexport const ${name} = (\\d+);`).exec(text)?.[1]);
/** The names of the functions whose bodies hold `form`. */
const writersOf = (text, form) =>
  [...text.matchAll(/\bfn (\w+)\(|\bconst (\w+) = \(/g)]
    .map((found) => ({ name: found[1] ?? found[2], body: block(text.slice(found.index), found[0]) }))
    .filter(({ body }) => form.test(body))
    .map(({ name }) => name);
const ACKS = /\bapproval_ack\b|\bapprovalAck\b/;
const DECLINES = /\bapproval_decline\b|\bapprovalDecline\b/;

test("the checks see what they should (made-up samples)", () => {
  for (const [name, sample] of [
    ["tauri", "use tauri::A;"], ["tokio", "tokio::a"], ["std::fs", "std::fs::a"], ["File", "File"], ["SystemTime", "SystemTime"],
    ["Instant", "Instant"], ["thread", "thread::a"], ["async", "async fn"], ["await", "a.await"], ["Mutex", "Mutex<A>"],
    ["unwrap(", "a.unwrap()"], ["expect(", 'a.expect("b")'], ["panic!", "panic!()"], ["log::", "log::a"], ["emit", "a.emit_to(b)"],
  ]) {
    assert.deepEqual(impure(sample), [name], sample);
  }
  assert.deepEqual(impure("// tauri\na.unwrap_or_default();"), []);
  assert.ok(hasWildcardArm("match a {\n    _ => 1,\n}") && hasWildcardArm("A | _ => 1"));
  assert.ok(!hasWildcardArm("Some(_) => 3,\n_other => 2"));
  assert.equal(constant("pub const MAX_ASKED: usize = 5;", "MAX_ASKED"), 5);
  assert.ok(Number.isNaN(constant("pub const MAX_ASKED: u8 = 5;", "MAX_ASKED")));
  assert.equal(exported("export const MAX_PENDING = 5;", "MAX_PENDING"), 5);
  assert.deepEqual(writersOf("fn a() { X.store(1) }\nfn b() { y }\nconst c = (on) => { X.store(2) };", /X\.store/), ["a", "c"]);
  assert.ok(ACKS.test("Bridge.approvalAck(id)") && ACKS.test('call("approval_ack")') && !ACKS.test("approvalAcks"));
  assert.ok(DECLINES.test("Bridge.approvalDecline(id)") && !DECLINES.test("declined"));
});

test("the rules are pure, have no wildcard arm, and decide in the island's order", () => {
  const rules = read(RULES);
  // Its tests too.
  assert.deepEqual(impure(rules), []);
  assert.match(rules, /^\/\/[^]*?pure and must stay so/);
  assert.ok(!hasWildcardArm(code(rules)));
  assert.ok(!hasWildcardArm(code(read(HOST))));
  const judge = block(code(rules), "pub fn judge(inputs: &Inputs) -> Verdict");
  const order = [...judge.matchAll(/Why::(\w+)/g)].map(([, why]) => why);
  assert.deepEqual(order, ["Paused", "Agent", "NoSession", "Full", "NoPlace"]);
  assert.match(judge, /inputs\.held > MAX_ASKED/);
  // One place for each request it acknowledges: the window first, then the island.
  assert.match(judge, /if inputs\.window_holds \{\s*return Verdict::Ack\(Place::Window\);\s*\}\s*if inputs\.island_ready \{\s*return Verdict::Ack\(Place::Island\);\s*\}\s*Verdict::Decline\(Why::NoPlace\)\s*\}$/);
  assert.doesNotMatch(read(RULES), /window_draws/);
  for (const name of ["decisions", "decisions_host"]) {
    assert.match(read(`${RUST}/kernel/mod.rs`), new RegExp(`\\npub mod ${name};\\n`));
    assert.match(read(`${RUST}/kernel/mod.rs`), new RegExp(`\\n// - ${name}\\.rs: `));
  }
});

test("the island's bound is the kernel's", () => {
  const asked = constant(read(QUEUE), "MAX_ASKED");
  assert.equal(asked, 5);
  assert.equal(exported(read("src/core/approvals.ts"), "MAX_PENDING"), asked);
  assert.ok(asked < constant(read(QUEUE), "MAX_REQUESTS") || /MAX_REQUESTS: usize = MAX_WAITING/.test(read(QUEUE)));
});

test("the island's page neither acknowledges nor declines a request", () => {
  const hooks = read(HOOKS);
  assert.doesNotMatch(hooks, ACKS);
  assert.doesNotMatch(hooks, DECLINES);
  // "Answer in the terminal" on the card is the one caller left.
  const pages = list("src", ".ts").filter((file) => DECLINES.test(read(file)));
  assert.deepEqual(pages.toSorted(), ["src/core/bridge.ts", "src/island/island.ts"]);
  assert.match(block(read("src/island/island.ts"), "answerInTerminal"), /Bridge\.approvalDecline\(/);
  // No acknowledgement anywhere in the pages or among the commands.
  for (const file of [...list("src", ".ts"), ...list("src", ".html"), LIB]) assert.doesNotMatch(read(file), ACKS, file);
  assert.doesNotMatch(read(`${RUST}/kernel/answers_host.rs`), ACKS);
});

test("the page says it listens only once it does, and a receipt for each card it draws", () => {
  const register = block(read(HOOKS), "export async function registerHookHandlers(");
  const listening = register.indexOf("await Promise.all([");
  assert.ok(listening > 0 && register.includes('onEvent<HookPayload>("hook"') && register.includes('onEvent<string>("approval-ended"'));
  assert.ok(register.indexOf("Bridge.islandReady()") > register.indexOf("]);", listening));
  // The kernel's list: followed, and read once at start.
  assert.ok(register.indexOf('onEvent<KernelRequests>("kernel-requests"') > listening);
  assert.ok(register.indexOf("Bridge.kernelRequests()") > register.indexOf("]);", listening));
  const request = block(read(HOOKS), 'case "PermissionRequest": {');
  assert.match(request, /^\{\s*[^]*?if \(payload\.declined\) break;/);
  assert.equal(request.match(/Bridge\.approvalShown\(requestId\)/g)?.length, 2);
  assert.ok(request.indexOf("State.beginApproval(") < request.lastIndexOf("Bridge.approvalShown("));
  // A request in the request window: no card, no sound, no receipt.
  const windowed = block(request, 'if (payload.place === "window" && !payload.handed_over) {');
  assert.ok(windowed.length > 2);
  assert.match(windowed, /\bbreak;\s*\}$/);
  assert.doesNotMatch(windowed, /beginApproval|approvalShown|Sound\.|alert\(|reveal\(|isPinned/);
  assert.ok(request.indexOf(windowed) < request.indexOf("State.beginApproval("));
  // Handed over by the window: the card and its receipt, and no second sound.
  assert.match(request, /if \(!payload\.handed_over\) Sound\.play\(view\);/);
  assert.equal(request.match(/Sound\.play\(/g)?.length, 1);
  assert.doesNotMatch(read(HOOKS), /armExpiry|resolvedBy|approvals.nextDeadline|approvals.expired|WAIT_MS/);
});

test("pause is one switch: Rust's, written in one place and read by the page at start", () => {
  const writers = list("src", ".ts").filter((file) => /\bState\.paused =(?!=)/.test(read(file)));
  assert.deepEqual(writers, [MAIN]);
  const main = read(MAIN);
  // Twice: in `setPaused`, and the start-up read.
  assert.equal(main.match(/\bState\.paused =(?!=)/g)?.length, 2);
  assert.match(block(main, "const setPaused = ("), /State\.paused = on;\s*void Bridge\.setPaused\(on\);/);
  assert.match(main, /State\.paused = \(await Bridge\.isPaused\(\)\) === true;\s*void registerHookHandlers\(island\);/);
  const rust = list(RUST, ".rs").filter((file) => /\bPAUSED\.store\(/.test(code(read(file))));
  assert.deepEqual(rust, [`${RUST}/integrations.rs`]);
  assert.deepEqual(writersOf(code(read(`${RUST}/integrations.rs`)), /\bPAUSED\.store\(/), ["set_paused"]);
  assert.match(block(code(read(LIB)), "fn is_paused() -> bool"), /^\{\s*integrations::PAUSED\.load\(std::sync::atomic::Ordering::Relaxed\)\s*\}$/);
  assert.match(block(code(read(HOST)), "pub fn admit("), /crate::integrations::PAUSED\.load\(Ordering::Relaxed\)/);
});

test("the agents that get a card send a session, and none says it is claude-code", () => {
  // The relay fills `session_id` from each agent's own field (Codex, Copilot CLI, Muse Code).
  const normalize = read("hook/src/normalize.rs");
  assert.match(normalize, /\["conversationId", "conversation_id", "sessionId", "GEMINI_SESSION_ID"\]/);
  // No relay is installed with `--agent claude-code`, so the kernel's reading of it
  // (Claude Code) and the island's (no card) never meet; the kernel declines it all the same.
  for (const file of [`${RUST}/agents.rs`, `${RUST}/agent_hooks.rs`, "hook/src/main.rs"]) {
    assert.doesNotMatch(read(file), /--agent claude-code|'--agent', 'claude-code'/, file);
  }
  assert.match(read(HOST), /const NAMED_CLAUDE_CODE: &str = "claude-code";/);
});

test("the page load and the receipt are the only roads to `no place`, and nothing of a request is logged", () => {
  const host = code(read(HOST));
  assert.match(read(LIB), /\.on_page_load\(\|webview, payload\| \{\s*if webview\.label\(\) == island::WINDOW_LABEL && matches!\(payload\.event\(\), tauri::webview::PageLoadEvent::Started\) \{\s*kernel::decisions_host::page_started\(webview\.app_handle\(\)\);/);
  assert.match(host, /pub const SHOWN_WITHIN: Duration = Duration::from_secs\(3\);/);
  // Every line it writes is fixed words.
  const lines = [...host.matchAll(/note\(&?format!\("([^"]*)"/g), ...host.matchAll(/log::line\("([^"]*)"\)/g)].map(([, line]) => line);
  assert.deepEqual(lines.toSorted(), ["request decisions: a panic", "request declined: {}", "request declined: {}"].toSorted());
  assert.equal(host.match(/why\.word\(\)/g)?.length, 2);
  // The hand-over's one line is fixed words too.
  const fixed = [...host.matchAll(/\.note\("([^"]*)"\)/g)].map(([, line]) => line);
  assert.deepEqual(fixed, ["request window: given to the island"]);
});

test("the setting is one atomic: written at start and on save, read by `admit` alone", () => {
  const host = code(read(HOST));
  assert.match(host, /static REQUESTS_IN_WINDOW: AtomicBool = AtomicBool::new\(true\);/);
  assert.deepEqual(writersOf(host, /\bREQUESTS_IN_WINDOW\.store\(/), ["set_requests_in_window"]);
  assert.deepEqual(writersOf(host, /\bREQUESTS_IN_WINDOW\.load\(/), ["window_holds"]);
  assert.deepEqual(writersOf(host, /\bwindow_holds\(/).filter((name) => name !== "window_holds"), ["admit"]);
  const admit = block(host, "pub fn admit(");
  assert.match(admit, /window_holds\(request_window::usable\(app\), requests\.has_body\(entry\)\)/);
  assert.doesNotMatch(admit, /\bsettings\b|\bShared\b/);
  const lib = code(read(LIB));
  assert.deepEqual(writersOf(lib, /\bset_requests_in_window\(/).toSorted(), ["run", "save_settings"]);
  // The setting, or on while the Plain theme is chosen (theme.rs: Plain has no card to fall back to).
  assert.match(block(lib, "pub fn run()"), /kernel::decisions_host::set_requests_in_window\(theme::requests_in_window\(&loaded\)\);/);
  assert.match(block(lib, "fn save_settings("), /kernel::decisions_host::set_requests_in_window\(theme::requests_in_window\(&settings\)\);/);
  const theme = code(read(`${RUST}/theme.rs`));
  assert.deepEqual(writersOf(theme, /\bset_requests_in_window\(/), ["follow"]);
  assert.match(block(theme, "pub fn requests_in_window("), /^\{\s*settings\.requests_in_window \|\| settings\.plain_theme\(\)\s*\}$/);
  const writers = list(RUST, ".rs").filter((file) => /\bset_requests_in_window\(/.test(code(read(file))));
  assert.deepEqual(writers.toSorted(), [HOST, LIB, `${RUST}/theme.rs`].toSorted());
});

test("nothing in the kernel unwraps or expects", () => {
  const files = list(`${RUST}/kernel`, ".rs");
  assert.ok(files.length > 10);
  assert.ok(/\.unwrap\(\)|\.expect\(/.test("let a = b.unwrap();") && !/\.unwrap\(\)|\.expect\(/.test("b.unwrap_or(c)"));
  for (const file of files) assert.doesNotMatch(code(read(file)), /\.unwrap\(\)|\.expect\(/, file);
});
