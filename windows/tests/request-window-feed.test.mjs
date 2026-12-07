// The real requests in the request window (src-tauri/src/kernel/request_feed.rs,
// requests_host.rs, request_window.rs): their text is kept for every request,
// goes to the window and nowhere else (and, handed over, to the island's card),
// leaves with its request, and an answer is passed on in one place, once it is
// checked. The debug switches are a debug build's only. Read as text; every
// check is tried on made-up samples first.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(ROOT + path, "utf8").replaceAll("\r\n", "\n");
const list = (dir) =>
  readdirSync(ROOT + dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".rs"))
    .map((entry) => `${entry.parentPath ?? entry.path}/${entry.name}`.replaceAll("\\", "/"))
    .map((path) => path.slice(path.lastIndexOf(`${dir}/`)));

const RUST = "src-tauri/src";
const KERNEL = `${RUST}/kernel`;
const FEED = `${KERNEL}/request_feed.rs`;
const HOST = `${KERNEL}/requests_host.rs`;
const WINDOW = `${KERNEL}/request_window.rs`;
const GUARD = `${KERNEL}/answers_host.rs`;
const PIPE = `${RUST}/pipe.rs`;

const withoutComments = (text) => text.replace(/^\s*\/\/.*$/gm, "");
/** The code before the tests, without comments. */
const code = (text) => withoutComments(text.split("\n#[cfg(test)]\nmod tests")[0]);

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

/** The files of `kernel/` whose code has that form. */
const having = (form, files = list(KERNEL)) => files.filter((file) => form.test(code(read(file))));

const IMPURE = [
  ["tauri", /\btauri\b/], ["tokio", /\btokio\b/], ["std::fs", /\bstd::fs\b/], ["File", /\bFile\b/], ["SystemTime", /\bSystemTime\b/],
  ["Instant", /\bInstant\b/], ["thread", /\bthread\b/], ["sleep", /\bsleep\b/], ["async", /\basync\b/], ["await", /\bawait\b/],
  ["unwrap(", /\bunwrap\(/], ["expect(", /\bexpect\(/], ["panic!", /\bpanic!/], ["log::", /\blog::/],
];
const impure = (text) => IMPURE.filter(([, form]) => form.test(withoutComments(text))).map(([name]) => name);
/** A `match` arm that takes whatever is left of an enum; a text's `_other` is no enum's. */
const hasWildcardArm = (text) => /(?:^|[\s|(])_\s*(?:if [^=]*)?=>/m.test(text);
const PANICS = [["unwrap(", /\bunwrap\(/], ["expect(", /\bexpect\(/], ["[", /[\w)\]]\[/], ["panic!", /\bpanic!/]];
const panics = (body) => PANICS.filter(([, form]) => form.test(body)).map(([name]) => name);

const SENDS = /\bemit(?:_to|_filter)?\(|\.await\b|\bspawn\(|\bset_waiting\(|\bself\.pass\)\(|\brequest_window::changed\(|\bpipe::|\brecap::/;
/** What is sent, spawned, awaited or passed on inside a lock; and one lock inside another. */
function heldOverASend(text) {
  const source = code(text);
  return [...source.matchAll(/\.with\(/g)]
    .map(({ index }) => balanced(source, index + ".with".length))
    .filter((held) => SENDS.test(held) || /\.with\(|\.locked\(\)/.test(held));
}

/** What is given to each `emit…(`, and to each `log::…(`; fixed texts left out. */
function given(text) {
  const source = code(text).replace(/"[^"{\n]*"/g, '""');
  return [...source.matchAll(/\b(?:emit(?:_to|_filter)?|log::\w+)\(/g)].map(({ index, 0: call }) => balanced(source, index + call.length - 1));
}
const OF_A_REQUEST = /\b(?:body|bodies|face|head|what|tool|folder|questions?|changes|always|input|said|answers?)\b/;
const namesText = (text) => given(text).filter((args) => OF_A_REQUEST.test(args));

/** Where an answer is passed on to the relay. */
const ANSWERS = /\bpipe::answer(?:_question)?\(/;

test("the checks see what they should (made-up samples)", () => {
  for (const [name, sample] of [
    ["tauri", "use tauri::A;"], ["tokio", "use tokio::a;"], ["std::fs", "use std::fs;"], ["File", "a: File"], ["SystemTime", "SystemTime::a"],
    ["Instant", "a: Instant"], ["thread", "thread::a()"], ["sleep", "sleep(a)"], ["async", "async fn a()"], ["await", "a.await"],
    ["unwrap(", "a.unwrap()"], ["expect(", 'a.expect("b")'], ["panic!", "panic!()"], ["log::", "log::a"],
  ]) {
    assert.deepEqual(impure(sample), [name], sample);
  }
  assert.deepEqual(impure("// tauri\na.unwrap_or_default();"), []);
  assert.ok(hasWildcardArm("match a {\n    _ => 1,\n}") && hasWildcardArm("A | _ => 1"));
  assert.ok(!hasWildcardArm('"a" => 1,\n_other => 2,\nSome(_) => 3'));
  assert.deepEqual(panics("{ a[0]; b.unwrap(); }"), ["unwrap(", "["]);

  assert.equal(heldOverASend("fn f() { i.bodies.with(|b| app.emit_to(b)); }").length, 1);
  assert.equal(heldOverASend("fn f() { i.bodies.with(|b| (self.pass)(b)); }").length, 1);
  assert.equal(heldOverASend("fn f() { i.with(|q| request_window::changed(q)); }").length, 1);
  assert.ok(heldOverASend("fn f() { i.with(|q| i.bodies.with(|b| b.a(q))); }").length > 0);
  assert.equal(heldOverASend("fn f() { let a = i.with(|q| q.a()); i.bodies.with(|b| b.a()); app.emit_to(a); }").length, 0);

  assert.equal(namesText("fn f() { app.emit_to(A, B, body); }").length, 1);
  assert.equal(namesText('fn f() { log::line(format!("{}", head.id())); }').length, 1);
  assert.equal(namesText('fn f() { app.emit_to(A, B, list); log::line("the face answers"); }').length, 0);
  assert.ok(ANSWERS.test("crate::pipe::answer(&app)") && ANSWERS.test("pipe::answer_question(") && !ANSWERS.test("self.answer("));
  assert.equal(block("fn a() { b { c } } d", "fn a"), "{ b { c } }");
});

test("what is kept of a request is made by rules alone", () => {
  const feed = read(FEED);
  assert.deepEqual(impure(feed), []);
  assert.match(feed, /^\/\/[^]*?pure and must stay so/);
  assert.ok(!hasWildcardArm(code(feed)));
  // The two that are matched by name are texts, not enums.
  assert.equal(code(feed).match(/\b_\w+\s*=>/g)?.length, 1);
  for (const file of list(KERNEL)) assert.ok(!read(file).includes("Deserialize"), file);
  // Nothing writes a text by a derive.
  assert.doesNotMatch(code(feed), /derive\([^)]*\b(?:Debug|Serialize)\b/);
  assert.match(code(feed), /impl fmt::Debug for Body \{/);
  // One lock, in one place.
  assert.equal(code(feed).match(/\.locked\(\)/g)?.length, 1);
  assert.match(read(`${KERNEL}/mod.rs`), /\npub mod request_feed;\n/);
  assert.match(read(`${KERNEL}/mod.rs`), /\n\/\/ - request_feed\.rs: /);
});

test("the rules read what the island reads", () => {
  const quoted = (text) => [...text.matchAll(/"([^"]+)"/g)].map(([, said]) => said);
  const hooks = read("src/island/hooks.ts");
  const of = (text, from) => quoted(text.slice(text.indexOf(from)).split("=")[1].split("]")[0]);
  assert.deepEqual(of(read(`${KERNEL}/request_face.rs`), "TARGETS: [&str; 7]"), of(hooks, "const APPROVAL_FIELDS"));
  assert.deepEqual(of(code(read(FEED)), "const DESTINATIONS"), of(hooks, "const RULE_DESTINATIONS"));
});

test("a text is kept for every request, with no switch, and its payload within a bound", () => {
  const host = code(read(HOST));
  const arrive = block(host, "pub(crate) fn arrive(");
  assert.doesNotMatch(read(HOST), /keep_text|keeps_text/);
  // Kept once the queue holds it: an entry that is not made keeps nothing.
  assert.ok(arrive.indexOf("Entry { id, inner, tell }") > 0 && arrive.indexOf("Entry { id, inner, tell }") < arrive.indexOf(".keep("));
  assert.match(arrive, /if let Some\(entry\) = &entry \{\s*entry\.inner\.keep\(&entry\.id, payload, &asker\);\s*\}\s*entry\s*\}$/);
  // Parsed and put in one place, by itself guarded: the text, then the
  // payload, and the payload only within its bound.
  const keep = block(host, "fn keep(&self, id");
  assert.match(keep, /^\{\s*let _ = guarded\(\|\| \{[^]*\}\);\s*\}$/);
  const steps = ["body_of(payload, agent)?", "bodies.insert(", "within(payload, MAX_PAYLOAD)?", "payloads.insert("].map((step) => keep.indexOf(step));
  assert.ok(steps.every((at, n) => at > 0 && (n === 0 || at > steps[n - 1])), String(steps));
  assert.match(host, /pub const MAX_PAYLOAD: usize = 64 \* 1024;/);
  assert.equal(host.match(/\bbody_of\(/g)?.length, 1);
  assert.equal(host.match(/bodies\.insert\(/g)?.length, 1);
  assert.equal(host.match(/payloads\.insert\(/g)?.length, 1);
  // The island's request keeps no payload.
  assert.match(block(host, "pub(crate) fn acked(&self"), /\(Changed::Yes, Place::Island\) => drop\(self\.0\.payloads\.with\(\|payloads\| payloads\.remove\(&id\)\)\)/);
  // What is kept says its length, never what it holds.
  assert.match(host, /impl fmt::Debug for Kept \{\s*fn fmt\(&self, f: &mut fmt::Formatter<'_>\) -> fmt::Result \{\s*write!\(f, "Kept \{\{ length: \{\} \}\}", self\.length\)\s*\}\s*\}/);
  // The feed is made by the window's set-up alone, in every build.
  assert.deepEqual(having(/\brequests_host::feed\(/), [WINDOW]);
  assert.match(code(read(WINDOW)), /if fed \{\s*if let Some\(feed\) = super::requests_host::feed\(app\) \{\s*if !state\.life\.install\(Arc::new\(feed\), true\)/);
  for (const name of ["arrive", "acked"]) assert.doesNotMatch(host, new RegExp(`async fn ${name}\\b`));
});

test("a text leaves with its request", () => {
  const drop = block(code(read(HOST)), "impl Drop for Entry {");
  assert.deepEqual(panics(drop), []);
  assert.match(drop, /let _ = guarded\(\|\| \{\s*drop\(self\.inner\.bodies\.with\(\|bodies\| bodies\.remove\(&self\.id\)\)\);\s*drop\(self\.inner\.payloads\.with\(\|payloads\| payloads\.remove\(&self\.id\)\)\);\s*let left = Event::Left/);
});

test("no lock is held over what is sent, nor two of them together", () => {
  for (const file of [HOST, FEED]) assert.deepEqual(heldOverASend(read(file)), [], file);
});

test("the text of a request is never in an event or in the log", () => {
  for (const file of [HOST, FEED, WINDOW]) assert.deepEqual(namesText(read(file)), [], file);
  // The line of the mirror's own panic, and no other.
  assert.equal(code(read(HOST)).match(/\blog::/g)?.length, 1);
  assert.equal(code(read(HOST)).match(/\.emit\w*\(/g)?.length, 1);
  // The relay's id is told to pipe.rs and to the recap, and is in no shape that is written.
  assert.deepEqual(having(/\.as_str\(\)(?!\.)/).filter((file) => /\bid\.as_str\(\)/.test(code(read(file)))), [HOST]);
  // Once for the window's answers, once for the kernel's decisions, which decline
  // by it, and once for a hand-over to the island.
  assert.equal(code(read(HOST)).match(/\bid\.as_str\(\)/g)?.length, 3);
  assert.match(block(code(read(HOST)), "pub(super) fn hand_over("), /Handed \{ id: id\.as_str\(\)\.to_string\(\), public, payload \}/);
  assert.match(code(read(HOST)), /\nfn relay_ids\(ids: &\[RequestId\]\) -> Vec<String> \{\n\s*ids\.iter\(\)\.map\(\|id\| id\.as_str\(\)\.to_string\(\)\)\.collect\(\)\n\}/);
  assert.match(code(read(`${KERNEL}/requests.rs`)), /pub\(super\) fn relay_id\(&self\) -> &RequestId/);
  assert.match(code(read(`${KERNEL}/requests.rs`)), /pub\(super\) fn as_str\(&self\) -> &str/);
});

test("an answer is passed on in one place, once it is checked", () => {
  assert.deepEqual(having(ANSWERS), [GUARD]);
  const guard = code(read(GUARD));
  assert.equal(guard.match(/\bpipe::answer(?:_question)?\(/g)?.length, 2);
  // Answered, and only then counted, when it reached a request.
  assert.match(
    block(guard, "fn send("),
    /Said::Decision\(word\) => replies\.answer\(id, word\),\s*Said::Answers\(answers\) => replies\.answer_question\(id, answers\),\s*\};\s*if !reached \{\s*return Ok\(Outcome::TooLate\);\s*\}\s*match said \{\s*Said::Decision\(word\) => replies\.record_decision\(id, word\),\s*Said::Answers\(_\) => replies\.forget_request\(id\),/,
  );
  // The window's answers go the way of the island's.
  const host = code(read(HOST));
  assert.doesNotMatch(host, /\b(?:pipe|recap)::/);
  const made = block(host, "pub(super) fn feed(app: &AppHandle)");
  assert.match(made, /\|id, said\| \{\s*let _ = answers_host::send\(&replies, Surface::RequestWindow, id\.as_str\(\), said\);\s*request_window::changed\(&app\);\s*\}\),/);
  // What the window failed goes to the island; what it drew is its receipt.
  assert.match(made, /Box::new\(move \|ids\| decisions_host::give_to_island\(&giving, &ids\)\),\s*Box::new\(move \|ids\| decisions_host::shown_in_window\(&seeing, &ids\)\),/);

  // Found, checked, taken out, and only then passed on.
  const answer = block(host, "fn answer(&self, public: &str");
  const steps = ["find_public(public)", "check(&head, answer)?;", "bodies.remove(&id)).ok_or(Refusal::NoSuchRequest)?;", "(self.pass)(&id, "];
  const at = steps.map((step) => answer.indexOf(step));
  assert.ok(at.every((place, n) => place > 0 && (n === 0 || place > at[n - 1])), String(at));
  assert.equal(host.match(/\(self\.pass\)\(/g)?.length, 1);
});

test("the window is told of each change of the list, and pipe.rs knows nothing of it", () => {
  const host = code(read(HOST));
  assert.match(block(host, "\nfn publish("), /flush\(app, inner\);\s*request_window::changed\(app\);\s*\}$/);
  assert.equal(host.match(/\brequest_window::changed\(/g)?.length, 2);
  // Without a feed that is nothing at all.
  assert.match(block(code(read(WINDOW)), "pub fn changed("), /^\{\s*let Some\(state\)[^;]*;\s*if state\.life\.feed\.get\(\)\.is_none\(\) \{\s*return;\s*\}\s*let Some\(real\)/);
  const pipe = code(read(PIPE));
  assert.deepEqual([...pipe.matchAll(/\brequests_host::(\w+)\(/g)].map(([, name]) => name), ["arrive", "acked"]);
  assert.doesNotMatch(read(PIPE), /request_window|request_feed|request_face/);
});

test("the switches are a debug build's, read in the window's set-up, and `=1` is gone", () => {
  const said = (name) => list(RUST).filter((file) => read(file).includes(name));
  assert.deepEqual(said("PEIKA_REQUEST_WINDOW"), [WINDOW]);
  assert.deepEqual(said("PEIKA_REQUEST_DEMO").filter((file) => ![WINDOW, `${KERNEL}/request_demo.rs`].includes(file)), []);
  const source = code(read(WINDOW));
  assert.equal(source.split("PEIKA_REQUEST_WINDOW").length, 2);
  assert.match(source, /#\[cfg\(debug_assertions\)\]\s*const SWITCH: &str = "PEIKA_REQUEST_WINDOW";/);
  assert.equal(source.match(/\bSWITCH\b/g)?.length, 2);
  assert.match(source, /#\[cfg\(debug_assertions\)\]\s*let switch = switched\(\|\| std::env::var\(SWITCH\)\.ok\(\)\);/);
  // Its three words, in one function of a debug build, and no other.
  const words = block(source, "fn switched(");
  assert.match(source, /#\[cfg\(debug_assertions\)\]\s*fn switched\(/);
  assert.match(source, /#\[cfg\(debug_assertions\)\]\s*#\[derive\([^)]*\)\]\s*enum Switch \{\s*Silent,\s*Stall,\s*Off,\s*\}/);
  for (const word of ['"silent"', '"stall"', '"off"']) {
    assert.equal(source.split(word).length, 2, word);
    assert.ok(words.includes(word), word);
  }
  assert.doesNotMatch(source, /"1"/);
  assert.doesNotMatch(read(WINDOW), /PEIKA_REQUEST_WINDOW=1/);
  // What each does is a debug build's too: the flags it sets, and what it reads.
  assert.match(source, /#\[cfg\(debug_assertions\)\]\s*match switch \{\s*Some\(Switch::Silent\) => state\.life\.deaf\.store\(true, Ordering::Release\),\s*Some\(Switch::Stall\) => state\.life\.stall\.store\(true, Ordering::Release\),\s*Some\(Switch::Off\) \| None => \(\),\s*\}/);
  assert.match(source, /#\[cfg\(debug_assertions\)\]\s*let fed = switch != Some\(Switch::Off\);\s*#\[cfg\(not\(debug_assertions\)\)\]\s*let fed = true;/);
  for (const flag of ["deaf", "stall"]) {
    assert.match(source, new RegExp(`#\\[cfg\\(debug_assertions\\)\\]\\s*${flag}: AtomicBool,`), flag);
    assert.match(source, new RegExp(`#\\[cfg\\(debug_assertions\\)\\]\\s*return self\\.${flag}\\.load\\(Ordering::Acquire\\)`), flag);
    assert.equal(source.match(new RegExp(`\\.${flag}\\.load\\(`, "g"))?.length, 1, flag);
  }
  // Written by the switch above, and by the demo of a debug build.
  assert.equal(source.match(/\.deaf\.store\(/g)?.length, 2);
  assert.equal(source.match(/\.stall\.store\(/g)?.length, 1);
  assert.match(source, /#\[cfg\(debug_assertions\)\]\s*if let Some\(demo\) = super::request_demo::start\(app\) \{\s*let _ = state\.life\.install\(demo\.feed, false\);\s*state\.life\.deaf\.store\(demo\.silent, Ordering::Release\);\s*\}/);
  // The window draws what it is fed; no switch of a release build decides it.
  assert.doesNotMatch(source, /\bfn draws\b/);
  assert.deepEqual(list(RUST).filter((file) => /request_window::draws\b/.test(code(read(file)))), []);
  // The demo first, and the first feed stays: the real requests go to the island then.
  assert.ok(source.indexOf("request_demo::start(app)") < source.indexOf("requests_host::feed(app)"));
  assert.match(block(source, "fn install(&self"), /let first = self\.feed\.set\(feed\)\.is_ok\(\);/);
  assert.match(block(source, "pub fn usable("), /takes_requests/);
  assert.match(block(source, "fn takes_requests("), /self\.real\.load\(Ordering::Acquire\)/);
  assert.match(block(source, "pub fn request_window_ready("), /^\{\s*only_here\(&webview\)\?;\s*if state\.life\.deaf\(\) \{\s*return Ok\(\(\)\);\s*\}/);
});
