// The table of running sessions (src-tauri/src/kernel/sessions.rs): its rules
// are pure, its feed reads six keys and no content, its host holds no lock over
// a send, and what it gives is the contract's `SessionRow`. Read as text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(ROOT + path, "utf8").replaceAll("\r\n", "\n");

const KERNEL = "src-tauri/src/kernel/";
const SESSIONS = `${KERNEL}sessions.rs`;
const FEED = `${KERNEL}session_feed.rs`;
const HOST = `${KERNEL}session_host.rs`;

/** Comment lines left out. */
const withoutComments = (text) => text.replace(/^\s*\/\/.*$/gm, "");
/** The code before the tests, without comments. */
const code = (text) => withoutComments(text.split("\n#[cfg(test)]\nmod tests")[0]);

/** What the pure files must not hold. */
const IMPURE = [
  ["tauri", /\btauri\b/],
  ["tokio", /\btokio\b/],
  ["std::fs", /\bstd::fs\b/],
  ["File", /\bFile\b/],
  ["SystemTime", /\bSystemTime\b/],
  ["Instant", /\bInstant\b/],
  ["thread", /\bthread\b/],
  ["sleep", /\bsleep\b/],
  ["async", /\basync\b/],
  ["await", /\bawait\b/],
  ["unwrap(", /\bunwrap\(/],
  ["expect(", /\bexpect\(/],
  ["panic!", /\bpanic!/],
  ["log::", /\blog::/],
];
const impure = (text) => IMPURE.filter(([, form]) => form.test(withoutComments(text))).map(([name]) => name);

/** The payload's keys the feed may read, and the words it compares with. */
const KEYS = ["hook_event_name", "peika_agent", "session_id", "cwd", "tool_name", "message"];
const WORDS = [
  "", "StatusLine", "SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure",
  "Notification", "Stop", "StopFailure", "Interrupt", "SessionEnd", "rate limit", "limite d",
];
/** Every string literal of the feed's code that is neither. */
const otherLiterals = (text) =>
  [...code(text).matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, said]) => said).filter((said) => !KEYS.includes(said) && !WORDS.includes(said));

/** The text from `open` to the bracket that closes it. */
function balanced(text, open) {
  const pair = { "{": "}", "(": ")" }[text[open]];
  for (let at = open, depth = 0; at < text.length; at++) {
    if (text[at] === text[open]) depth++;
    else if (text[at] === pair && --depth === 0) return text.slice(open, at + 1);
  }
  return text.slice(open);
}

/** The bodies of the functions of that name. */
function bodies(text, name) {
  const found = [];
  for (const { index } of text.matchAll(new RegExp(`\\bfn\\s+${name}\\s*(?:<[^>]*>)?\\(`, "g"))) {
    found.push(balanced(text, text.indexOf("{", index)));
  }
  return found;
}

/** What is after `at`, to the end of the block it is in. */
function restOfBlock(text, at) {
  for (let i = at, depth = 0; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth < 0) return text.slice(at, i);
  }
  return text.slice(at);
}

const SENDS = /\bemit(?:_to|_filter)?\(|\.await\b|\bspawn\(/;
/** A lock's guard that is still there where something is sent, spawned or awaited. */
function heldOverASend(text) {
  const source = code(text);
  const found = [];
  for (const { index } of source.matchAll(/\blet\b[^;=]*=[^;]*\.locked\(\)/g)) {
    if (SENDS.test(restOfBlock(source, index))) found.push("guard");
  }
  for (const { index } of source.matchAll(/\.with\(/g)) {
    if (SENDS.test(balanced(source, index + ".with".length))) found.push("with");
  }
  return found;
}

const isAsync = (text, name) => new RegExp(`\\basync\\s+(?:unsafe\\s+)?fn\\s+${name}\\b`).test(withoutComments(text));
const deserializes = (text) => /Deserialize/.test(text);
const takesCaller = (text) => /\bfn kernel_sessions\([^)]*\bcaller: Caller\b/.test(code(text));
const observes = (text) => (code(text).match(/\bkernel::session_host::observe\(/g) ?? []).length;

/** The fields of a Rust struct, in order. */
function fieldsOf(text, name) {
  const at = text.search(new RegExp(`\\bstruct ${name} \\{`));
  if (at < 0) return [];
  return [...withoutComments(balanced(text, text.indexOf("{", at))).matchAll(/^\s+(?:pub )?(\w+):/gm)].map(([, field]) => field);
}

/** The variants of a plain Rust enum, as kebab-case writes them. */
function kebabVariants(text, name) {
  const at = text.search(new RegExp(`\\benum ${name} \\{`));
  if (at < 0) return [];
  return [...balanced(text, text.indexOf("{", at)).matchAll(/^\s+([A-Z]\w*),/gm)].map(([, variant]) =>
    variant.replace(/(?<!^)[A-Z]/g, "-$&").toLowerCase(),
  );
}

/** `SessionRow` of the contract: its keys, its agent's keys and its states. */
function contractRow(text) {
  const at = text.indexOf("export interface SessionRow {");
  if (at < 0) return null;
  const body = balanced(text, text.indexOf("{", at)).slice(1, -1).replace(/\/\*[\s\S]*?\*\//g, "");
  const agentBody = body.match(/\bagent: (\{[^}]*\})/)?.[1] ?? "";
  const names = (fields) => [...fields.matchAll(/\breadonly (\w+)(\??):/g)].map(([, key, optional]) => key + optional);
  const states = body.match(/\bstate: ([^;]+);/)?.[1] ?? "";
  return {
    keys: names(body.replace(agentBody, "Agent")),
    agent: names(agentBody),
    states: [...states.matchAll(/"([^"]+)"/g)].map(([, state]) => state),
  };
}

test("the checks see what they should (made-up samples)", () => {
  assert.deepEqual(impure("// tauri, tokio, async\nlet a = b.unwrap_or_default();\nstruct Profile;\n"), []);
  for (const [name, sample] of [
    ["tauri", "use tauri::AppHandle;"],
    ["tokio", "use tokio::sync;"],
    ["std::fs", "use std::fs;"],
    ["File", "let f: File = x;"],
    ["SystemTime", "let t = SystemTime::UNIX_EPOCH;"],
    ["Instant", "fn f(t: Instant) {}"],
    ["thread", "std::thread::spawn(f);"],
    ["sleep", "sleep(a);"],
    ["async", "async fn f() {}"],
    ["await", "f().await;"],
    ["unwrap(", "a.unwrap();"],
    ["expect(", 'a.expect("b");'],
    ["panic!", "panic!();"],
    ["log::", 'log::line("a");'],
  ]) {
    assert.deepEqual(impure(sample), [name], sample);
  }
  assert.deepEqual(impure("#[cfg(test)]\nmod tests {\n  a.unwrap();\n}"), ["unwrap("], "the tests too");

  assert.deepEqual(otherLiterals('text(payload, "cwd"); // "prompt"\n"Stop" => 1\n').filter((said) => said !== "prompt"), []);
  for (const key of ["prompt", "tool_input", "last_assistant_message"]) {
    assert.deepEqual(otherLiterals(`payload.get("${key}")`), [key]);
    assert.deepEqual(otherLiterals(`payload["${key}"]`), [key]);
    assert.deepEqual(otherLiterals(`fn f() {}\n#[cfg(test)]\nmod tests {\n"${key}"\n}`), [], "not the tests");
  }

  assert.deepEqual(heldOverASend("fn f() { let g = a.locked(); app.emit_to(b); }"), ["guard"]);
  assert.deepEqual(heldOverASend("fn f() { let mut g = self.a.locked();\n if x { f().await; } }"), ["guard"]);
  assert.deepEqual(heldOverASend("fn f() { let g = a.locked(); spawn(b); }"), ["guard"]);
  assert.deepEqual(heldOverASend("fn f() { { let g = a.locked(); } app.emit_to(b); }"), []);
  assert.deepEqual(heldOverASend("fn f() { s.with(|t| app.emit_to(t)); }"), ["with"]);
  assert.deepEqual(heldOverASend("fn f() { let l = s.with(|t| p(t)); app.emit_to(l); }"), []);

  assert.ok(isAsync("pub async fn observe(", "observe"));
  assert.ok(!isAsync("pub fn observe(", "observe"));
  assert.ok(deserializes("#[derive(Serialize, Deserialize)]"));
  assert.ok(!deserializes("#[derive(Serialize)]"));
  assert.ok(takesCaller("pub fn kernel_sessions(\n  a: A,\n  caller: Caller,\n) {}"));
  assert.ok(!takesCaller("pub fn kernel_sessions(a: A) {}\nfn x(caller: Caller) {}"));
  assert.equal(observes("a;\ncrate::kernel::session_host::observe(&app);\n// kernel::session_host::observe(\n"), 1);
  assert.deepEqual(bodies("fn part() -> P { a { kernel::x } }\nfn other() { b }", "part"), ["{ a { kernel::x } }"]);

  assert.deepEqual(fieldsOf("pub struct Row {\n    id: String,\n    // x: y\n    #[serde(a)]\n    pub b: C,\n}\n", "Row"), ["id", "b"]);
  assert.deepEqual(kebabVariants("pub enum S {\n    Idle,\n    NeedsYou,\n}\n", "S"), ["idle", "needs-you"]);
  assert.deepEqual(
    contractRow(
      'export interface SessionRow {\n  readonly id: string;\n  /** readonly no: x; */\n  readonly agent: { readonly id: string; readonly color: string };\n  readonly state: "a" | "b-c";\n  readonly d?: string;\n}',
    ),
    { keys: ["id", "agent", "state", "d?"], agent: ["id", "color"], states: ["a", "b-c"] },
  );
});

test("the rules and the feed are pure", () => {
  for (const file of [SESSIONS, FEED]) assert.deepEqual(impure(read(file)), [], file);
  assert.match(read(SESSIONS).split("\n\n")[0], /pure and must stay so/);
});

test("the feed reads six keys and nothing of the content", () => {
  const feed = read(FEED);
  assert.deepEqual(otherLiterals(feed), []);
  for (const key of KEYS) assert.ok(code(feed).includes(`text(payload, "${key}")`), key);
  for (const key of ["prompt", "tool_input", "last_assistant_message"]) assert.ok(!code(feed).includes(key), key);
});

test("the rules have no wildcard arm", () => {
  assert.doesNotMatch(code(read(SESSIONS)), /(?:^|[\s|(])_\w*\s*(?:if [^=]*)?=>/);
});

test("the host does not wait, log, or hold a lock over a send", () => {
  const host = read(HOST);
  assert.ok(!isAsync(host, "observe"));
  assert.match(code(host), /\npub fn observe\(app: &AppHandle, payload: &Value\) \{/);
  assert.ok(!code(host).includes("log::"));
  assert.deepEqual(heldOverASend(host), []);
  // The lock is taken in one place, and for the length of one call.
  assert.equal(code(host).match(/\.locked\(\)/g)?.length, 1);
  assert.match(code(host), /\n {8}work\(&mut self\.table\.locked\(\)\)\n/);
  // Lowered, then built: a change in between has a flush of its own.
  assert.match(code(host), /sleep\(FLUSH_AFTER\)\.await;\s*drop\(raised\);\s*send\(&app\);/);
  assert.match(code(host), /sleep\(sleep\)\.await;\s*drop\(raised\);/);
  for (const name of readdirSync(ROOT + KERNEL)) assert.ok(!deserializes(read(KERNEL + name)), name);
});

test("the relay feeds the table once, and does not own it", () => {
  const pipe = withoutComments(read("src-tauri/src/pipe.rs"));
  assert.equal(observes(pipe), 1);
  const [handle] = bodies(pipe, "handle");
  assert.match(handle, /\n {4}crate::recap::observe\(&app, &payload\);\n {4}crate::kernel::session_host::observe\(&app, &payload\);\n/);
  const others = [...bodies(pipe, "part"), ...bodies(pipe, "serve")];
  assert.ok(others.length >= 2);
  for (const body of others) assert.ok(!body.includes("kernel::"));
  const lib = withoutComments(read("src-tauri/src/lib.rs"));
  assert.equal(lib.split(".manage(kernel::session_host::Sessions").length, 2);
  assert.equal(lib.split("kernel::session_host::kernel_sessions,").length, 2);
});

test("the read command is asked by a caller Peika makes", () => {
  assert.ok(takesCaller(read(HOST)));
  const bridge = read("src/core/bridge.ts");
  assert.ok(bridge.includes('kernelSessions: () => call<KernelSessions>("kernel_sessions"),'));
  assert.equal(bridge.split('"kernel_sessions"').length, 2);
  assert.ok(bridge.includes('{ name: "kernel-sessions"; payload: KernelSessions }'));
  assert.ok(code(read(HOST)).includes('const EVENT: &str = "kernel-sessions";'));
});

test("a row is the contract's, key by key and state by state", () => {
  const host = read(HOST);
  const row = contractRow(read("src/contract/types.ts"));
  assert.deepEqual(row?.keys, ["id", "title", "agent", "state", "detail?"]);
  assert.deepEqual(fieldsOf(host, "SessionRow"), row.keys.map((key) => key.replace("?", "")));
  assert.match(host, /#\[serde\(skip_serializing_if = "Option::is_none"\)\]\n {4}detail: Option<String>,/);
  assert.deepEqual(fieldsOf(host, "AgentInfo"), row.agent);
  assert.equal(row.states.length, 5);
  assert.deepEqual(kebabVariants(read(SESSIONS), "State").sort(), [...row.states].sort());
  assert.match(read(SESSIONS), /#\[serde\(rename_all = "kebab-case"\)\]\npub enum State \{/);

  const version = read("src/contract/version.ts").match(/CONTRACT_VERSION = (\d+)/)?.[1];
  assert.ok(version && host.includes(`const CONTRACT_VERSION: u32 = ${version};`));
  assert.deepEqual(fieldsOf(host, "SessionsPayload"), ["version", "revision", "sessions"]);
});
