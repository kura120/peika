// The queue of requests (src-tauri/src/kernel/requests.rs): its rules are pure,
// its host only mirrors what pipe.rs does, holds no lock over a send and ties an
// entry to its connection in one place, and what it gives is the contract's
// `RequestInfo`. Read as text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(ROOT + path, "utf8").replaceAll("\r\n", "\n");

const KERNEL = "src-tauri/src/kernel/";
const QUEUE = `${KERNEL}requests.rs`;
const HOST = `${KERNEL}requests_host.rs`;
const PIPE = "src-tauri/src/pipe.rs";

/** Comment lines left out. */
const withoutComments = (text) => text.replace(/^\s*\/\/.*$/gm, "");
/** The code before the tests, without comments. */
const code = (text) => withoutComments(text.split("\n#[cfg(test)]\nmod tests")[0]);

/** What the pure file must not hold (kernel-sessions.test.mjs), and no JSON either. */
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
  ["serde_json", /\bserde_json\b/],
];
const impure = (text) => IMPURE.filter(([, form]) => form.test(withoutComments(text))).map(([name]) => name);

/** What may panic, and so is not in a `Drop`. */
const PANICS = [
  ["unwrap(", /\bunwrap\(/],
  ["expect(", /\bexpect\(/],
  ["[", /[\w)\]]\[/],
  ["panic!", /\bpanic!/],
];
const panics = (body) => PANICS.filter(([, form]) => form.test(body)).map(([name]) => name);

/** A `match` arm that takes whatever is left. */
const hasWildcardArm = (text) => /(?:^|[\s|(])_\w*\s*(?:if [^=]*)?=>/m.test(text);

/** The text from `open` to the bracket that closes it. */
function balanced(text, open) {
  const pair = { "{": "}", "(": ")" }[text[open]];
  for (let at = open, depth = 0; at < text.length; at++) {
    if (text[at] === text[open]) depth++;
    else if (text[at] === pair && --depth === 0) return text.slice(open, at + 1);
  }
  return text.slice(open);
}

/** The block after the first `head`, or null. */
function block(text, head) {
  const at = text.indexOf(head);
  return at < 0 ? null : balanced(text, text.indexOf("{", at));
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

const SENDS = /\bemit(?:_to|_filter)?\(|\.await\b|\bspawn\(|\bset_waiting\(/;
/** A lock's guard that is still there where something is sent, spawned or awaited, or the table is told. */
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
const takesCaller = (text) => /\bfn kernel_requests\([^)]*\bcaller: Caller\b/.test(code(text));
/** What is written to the log, line by line. */
const logged = (text) => [...code(text).matchAll(/\blog::line\(([^()]*)\)/g)].map(([, said]) => said);

/** What pipe.rs calls in the host: the names, in order. Its imports are not calls. */
const mirrorCalls = (text) => [...code(text).matchAll(/\brequests_host::(\w+)\s*\(/g)].map(([, name]) => name);
/** Every `requests_host::` of the code. */
const mirrorNames = (text) => [...code(text).matchAll(/\brequests_host::(\w+)/g)].map(([, name]) => name);
/** Where the type `Entry` is named, imports left out: the trimmed lines. */
const namesEntry = (text) =>
  code(text).split("\n").filter((line) => /\bEntry\b/.test(line) && !/^use /.test(line)).map((line) => line.trim());

/** The fields of a Rust struct, in order. */
function fieldsOf(text, name) {
  const at = text.search(new RegExp(`\\bstruct ${name}\\b[^{;]*\\{`));
  if (at < 0) return [];
  return [...withoutComments(balanced(text, text.indexOf("{", at))).matchAll(/^\s+(?:pub )?(\w+):/gm)].map(([, field]) => field);
}
const camel = (name) => name.replace(/_(\w)/g, (_, letter) => letter.toUpperCase());

/** The keys of a TypeScript interface, all of them `readonly`. */
function keysOf(text, name) {
  const body = block(text, `export interface ${name} {`)?.replace(/\/\*[\s\S]*?\*\//g, "");
  return body ? [...body.matchAll(/^\s+readonly (\w+\??):/gm)].map(([, key]) => key) : [];
}

/** The sentences that name the agent. */
const sentences = (text) => [...code(text).matchAll(/const \w+: &str = (?:crate::i18n::n_\()?"([^"]*\{agent\}[^"]*)"\)?;/g)].map(([, said]) => said);
/** The words a user does not know. */
const OURS = ["kernel", "queue", "session", "hook", "relay"];
const oursIn = (said) => OURS.filter((word) => said.toLowerCase().includes(word));

test("the checks see what they should (made-up samples)", () => {
  assert.deepEqual(impure("// tauri, tokio, serde_json\nlet a = b.unwrap_or_default();\nstruct Profile;\n"), []);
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
    ["serde_json", "use serde_json::Value;"],
  ]) {
    assert.deepEqual(impure(sample), [name], sample);
  }

  assert.deepEqual(panics("{ a.unwrap(); }"), ["unwrap("]);
  assert.deepEqual(panics('{ a.expect("b"); }'), ["expect("]);
  assert.deepEqual(panics("{ a[0]; }"), ["["]);
  assert.deepEqual(panics("{ panic!(); }"), ["panic!"]);
  assert.deepEqual(panics("{ let [a] = b; a.unwrap_or_default(); &[a] }"), []);

  assert.ok(hasWildcardArm("match a {\n    _ => 1,\n}"));
  assert.ok(hasWildcardArm("A | _other => 1"));
  assert.ok(!hasWildcardArm("map(|_| 1)\nChanged::No => (),"));

  assert.deepEqual(heldOverASend("fn f() { let g = a.locked(); app.emit_to(b); }"), ["guard"]);
  assert.deepEqual(heldOverASend("fn f() { let g = a.locked(); f().await; }"), ["guard"]);
  assert.deepEqual(heldOverASend("fn f() { let g = a.locked(); spawn(b); }"), ["guard"]);
  assert.deepEqual(heldOverASend("fn f() { let g = a.locked(); set_waiting(b); }"), ["guard"]);
  assert.deepEqual(heldOverASend("fn f() { { let g = a.locked(); } app.emit_to(b); }"), []);
  assert.deepEqual(heldOverASend("fn f() { s.with(|t| app.emit_to(t)); }"), ["with"]);
  assert.deepEqual(heldOverASend("fn f() { s.with(|t| host::set_waiting(t)); }"), ["with"]);
  assert.deepEqual(heldOverASend("fn f() { let l = s.with(|t| p(t)); app.emit_to(l); }"), []);

  assert.ok(isAsync("pub async fn arrive(", "arrive"));
  assert.ok(!isAsync("pub fn arrive(\n// async fn arrive(", "arrive"));
  assert.ok(takesCaller("pub fn kernel_requests(\n  a: A,\n  caller: Caller,\n) {}"));
  assert.ok(!takesCaller("pub fn kernel_requests(a: A) {}\nfn x(caller: Caller) {}"));
  assert.deepEqual(logged('crate::log::line(line);\nlog::line("a");\n// log::line("b");'), ["line", '"a"']);

  const pipe = "use a::requests_host::Entry;\n// requests_host::left(\na::requests_host::arrive(&app);\nrequests_host::leave(x);\n";
  assert.deepEqual(mirrorCalls(pipe), ["arrive", "leave"]);
  assert.deepEqual(mirrorNames(pipe), ["Entry", "arrive", "leave"]);
  assert.deepEqual(namesEntry("use a::Entry;\nstruct W {\n    entry: Option<Entry>,\n}\nlet entry = 1;\n"), ["entry: Option<Entry>,"]);
  assert.deepEqual(bodies("fn part() -> P { a { kernel::x } }\nfn other() { b }", "part"), ["{ a { kernel::x } }"]);

  assert.deepEqual(fieldsOf("pub struct Row {\n    id: String,\n    // x: y\n    pub b_c: C,\n}\n", "Row"), ["id", "b_c"]);
  assert.deepEqual(fieldsOf("struct Row<'a> {\n    id: &'a str,\n}\n", "Row"), ["id"]);
  assert.equal(camel("session_id"), "sessionId");
  assert.deepEqual(keysOf("export interface A {\n  readonly id: string;\n  /** readonly no: x; */\n  readonly b?: string;\n  c: string;\n}", "A"), ["id", "b?"]);

  assert.deepEqual(sentences('const A: &str = "{agent} does";\nconst B: &str = "no";\n'), ["{agent} does"]);
  for (const word of OURS) assert.deepEqual(oursIn(`{agent} has a ${word} for you`), [word]);
  assert.deepEqual(oursIn("{agent} has a question for you"), []);
});

test("the rules are pure, and have no wildcard arm", () => {
  assert.deepEqual(impure(read(QUEUE)), []);
  assert.match(read(QUEUE), /^\/\/[^]*?pure and must stay so[^]*?\n\n(?=use )/);
  assert.ok(!hasWildcardArm(code(read(QUEUE))));
  assert.ok(!hasWildcardArm(code(read(HOST))));
});

test("the host does not wait, log a request, or hold a lock over a send", () => {
  const host = read(HOST);
  for (const name of ["arrive", "acked"]) {
    assert.ok(!isAsync(host, name), name);
    assert.match(code(host), new RegExp(`\\npub fn ${name}\\(app: &AppHandle, id: &str\\b`));
  }
  assert.ok(!host.includes("Deserialize"));
  assert.deepEqual(logged(host), ["line"]);
  assert.match(bodies(code(host), "guarded")[0], /^\{\s*guarded_with\(work, \|line\| crate::log::line\(line\)\)\s*\}$/);
  assert.deepEqual([...code(host).matchAll(/\bnote\(([^()]*)\)/g)].map(([, said]) => said), ['"request mirror: a panic"']);
  assert.ok(!host.includes("collapsed"), "a request is told while the island is collapsed too");
  assert.deepEqual(heldOverASend(host), []);
  // Each lock is taken in one place, and for the length of one call: the
  // queue's, and that of the payloads kept for a hand-over.
  assert.equal(code(host).match(/\.locked\(\)/g)?.length, 2);
  assert.match(code(host), /\n {8}work\(&mut self\.queue\.locked\(\)\)\n/);
  assert.match(code(host), /\n {8}work\(&mut self\.0\.locked\(\)\)\n/);
  // Lowered, then read: a change in between has a flush of its own.
  assert.match(code(host), /sleep\(FLUSH_AFTER\)\.await;\s*drop\(raised\);\s*send\(&app, &inner\);/);
});

test("nothing of the mirror can panic into a request", () => {
  const host = code(read(HOST));
  for (const name of ["arrive", "acked"]) {
    const body = block(host, `\npub fn ${name}(`);
    assert.match(body, /^\{\s*(?:let _ = )?guarded\(\|\| \{[^]*\}\);?\s*\}$/, name);
  }
  const drop = block(host, "impl Drop for Entry {");
  assert.ok(drop);
  assert.deepEqual(panics(drop), []);
  assert.match(drop, /fn drop\(&mut self\) \{\s*let _ = guarded\(\|\| \{[^]*\}\);\s*\}\s*\}$/);
  // An entry is made once it is held, and nowhere else.
  assert.equal(host.match(/(?<!struct |for |impl )\bEntry \{/g)?.length, 1);
  assert.match(host, /taken\.then\(\|\| Entry \{ id, inner, tell \}\)/);
});

test("pipe.rs tells the mirror twice, and its guard does the rest", () => {
  const pipe = read(PIPE);
  assert.deepEqual(mirrorNames(pipe), ["Entry", "arrive", "acked"]);
  assert.deepEqual(mirrorCalls(pipe), ["arrive", "acked"]);
  const [handle] = bodies(code(pipe), "handle");
  const observed = handle.indexOf("kernel::session_host::observe(");
  const arrived = handle.indexOf("requests_host::arrive(&app, &id, &payload);");
  assert.ok(observed >= 0 && arrived > observed);
  assert.ok(handle.indexOf("let id =") < arrived && arrived < handle.indexOf("let show ="));
  assert.match(handle, /\n {4}crate::recap::observe\(&app, &payload\);\n {4}crate::kernel::session_host::observe\(&app, &payload\);\n/);
  const [acknowledge] = bodies(code(pipe), "acknowledge");
  assert.match(acknowledge, /^\{\s*crate::kernel::requests_host::acked\(app, request_id, place\);\s*send\(app, request_id, Reply::Ack, true\);\s*\}$/);

  assert.deepEqual(namesEntry(pipe), [
    "entry: Option<Entry>,",
    "fn holding(mut self, entry: Option<Entry>) -> Self {",
    // The list's id of the request, for the island's event.
    "let public = entry.as_ref().and_then(Entry::public_id);",
    "entry: Option<Entry>,",
  ]);
  assert.deepEqual(fieldsOf(pipe, "Waiting"), ["pending", "id", "entry"]);
  assert.match(code(pipe), /async fn ask\([^)]*\bentry: Option<Entry>,/);
  assert.match(bodies(code(pipe), "ask")[0], /wait_for\(id\.to_string\(\)\);\s*let waiting = waiting\.holding\(entry\);/);
  for (const name of ["part", "serve", "release_all", "send_with", "send", "decline", "answer", "answer_question", "wait_for_decision", "release_waiting", "connection_with"]) {
    const found = bodies(code(pipe), name);
    assert.ok(found.length >= 1, name);
    for (const body of found) assert.ok(!/kernel::|\bentry\b|\bEntry\b/.test(body), name);
  }

  const lib = withoutComments(read("src-tauri/src/lib.rs"));
  assert.equal(lib.split(".manage(kernel::requests_host::Requests").length, 2);
  assert.equal(lib.split("kernel::requests_host::kernel_requests,").length, 2);
});

test("the read command is asked by a caller Peika makes", () => {
  assert.ok(takesCaller(read(HOST)));
  const bridge = read("src/core/bridge.ts");
  assert.ok(bridge.includes('kernelRequests: () => call<KernelRequests>("kernel_requests"),'));
  assert.equal(bridge.split('"kernel_requests"').length, 2);
  assert.ok(bridge.includes('{ name: "kernel-requests"; payload: KernelRequests }'));
  assert.ok(code(read(HOST)).includes('const EVENT: &str = "kernel-requests";'));
});

test("a request is the contract's, key by key", () => {
  const host = read(HOST);
  const keys = keysOf(read("src/contract/types.ts"), "RequestInfo");
  // The contract's optional keys (risk, scope, canNote) are for a host that knows them: Rust's row has the others.
  assert.deepEqual(keys, ["id", "sessionId", "from", "summary", "risk?", "scope?", "canNote?"]);
  assert.deepEqual(fieldsOf(host, "RequestInfo").map(camel), keys.filter((key) => !key.endsWith("?")));
  assert.match(host, /#\[serde\(rename_all = "camelCase"\)\]\nstruct RequestInfo \{/);
  const payload = ["version", "revision", "requests"];
  assert.deepEqual(fieldsOf(host, "RequestsPayload"), payload);
  assert.deepEqual(keysOf(read("src/core/bridge.ts"), "KernelRequests"), payload);
});

test("the summaries are plain words", () => {
  const said = sentences(read(HOST));
  assert.deepEqual(said, [
    "{agent} wants to run a command",
    "{agent} wants to change a file",
    "{agent} has a question for you",
    "{agent} wants to use a tool",
  ]);
  for (const sentence of said) {
    assert.equal(sentence.split("{agent}").length, 2, sentence);
    assert.deepEqual(oursIn(sentence), [], sentence);
  }
});
