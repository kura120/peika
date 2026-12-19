// Every answer to an agent's request goes through one function
// (src-tauri/src/kernel/answers_host.rs), which looks its caller up in a table
// (answers.rs): nothing else reaches pipe.rs's replies, no page but the island
// asks for them, and every window has a row. Read as text; every check is tried
// on made-up samples first.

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
const KERNEL = `${RUST}/kernel`;
const RULES = `${KERNEL}/answers.rs`;
const GUARD = `${KERNEL}/answers_host.rs`;
const CHAT_GUARD = `${KERNEL}/chat_host.rs`;
const HOST = `${KERNEL}/requests_host.rs`;
const DECISIONS = `${KERNEL}/decisions_host.rs`;
const WINDOW = `${KERNEL}/request_window.rs`;
const PIPE = `${RUST}/pipe.rs`;
const RECAP = `${RUST}/recap.rs`;
const LIB = `${RUST}/lib.rs`;

// No page acknowledges or declines a request: the kernel decides (decisions_host.rs).
// `approval_decline` is the card's "Answer in the terminal", the user's own click.
const COMMANDS = ["approval_decision", "approval_answer", "approval_decline"];
const BRIDGE = ["approvalDecision", "approvalAnswer", "approvalDecline"];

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

const RUST_FILES = list(RUST, ".rs").map((file) => ({ file, text: code(read(file)) }));

const IMPURE = [
  ["tauri", /\btauri\b/], ["tokio", /\btokio\b/], ["std::fs", /\bstd::fs\b/], ["File", /\bFile\b/], ["SystemTime", /\bSystemTime\b/],
  ["Instant", /\bInstant\b/], ["thread", /\bthread\b/], ["async", /\basync\b/], ["await", /\bawait\b/], ["Mutex", /\bMutex\b/],
  ["unwrap(", /\bunwrap\(/], ["expect(", /\bexpect\(/], ["panic!", /\bpanic!/], ["log::", /\blog::/],
];
const impure = (text) => IMPURE.filter(([, form]) => form.test(withoutComments(text))).map(([name]) => name);
/** A `match` arm that takes whatever is left of an enum; a text's `_other` is no enum's. */
const hasWildcardArm = (text) => /(?:^|[\s|(])_\s*(?:if [^=]*)?=>/m.test(text);

/** The commands of a file: name and arguments. */
const commandsOf = (text) =>
  [...text.matchAll(/#\[tauri::command\]\s*pub (?:async )?fn (\w+)\(/g)].map(({ index, 0: head, 1: name }) => ({
    name,
    args: balanced(text, index + head.length - 1),
  }));
const callerFirst = (args) => /^\(\s*caller: Caller,/.test(args);

/** Where a reply of pipe.rs, or the recap's word on one, is called; imported or named in full. */
const REPLIES = /\bpipe::(?:\{[^}]*\b)?(?:answer|answer_question|decline|acknowledge)\b/;
const COUNTS = /\brecap::(?:\{[^}]*\b)?(?:record_decision|forget_request)\b/;
const having = (form, files = RUST_FILES) => files.filter(({ text }) => form.test(text)).map(({ file }) => file);
/** What is left of a text once its `head` block is taken out. */
const outside = (text, head) => text.replace(block(text, head), "");

/** The strings of a Rust list or a JSON one. */
const quoted = (text) => [...text.matchAll(/"([^"]+)"/g)].map(([, said]) => said);
const rustList = (text, name) => quoted(new RegExp(`const ${name}: \\[[^\\]]*\\] = \\[([^\\]]*)\\]`).exec(text)?.[1] ?? "");

/** The names of the four that a page's text holds. */
const namesIn = (text) => [...COMMANDS, ...BRIDGE].filter((name) => new RegExp(`\\b${name}\\b`).test(text));

/** The calls of the bridge's four in a block: name and arguments. */
const calls = (body) => [...body.matchAll(/\bBridge\.(approval\w+)(\([^)]*\))/g)].map(([, name, args]) => name + args);

test("the checks see what they should (made-up samples)", () => {
  for (const [name, sample] of [
    ["tauri", "use tauri::A;"], ["tokio", "use tokio::a;"], ["std::fs", "use std::fs;"], ["File", "a: File"], ["SystemTime", "SystemTime::a"],
    ["Instant", "a: Instant"], ["thread", "thread::a()"], ["async", "async fn a()"], ["await", "a.await"], ["Mutex", "Mutex<A>"],
    ["unwrap(", "a.unwrap()"], ["expect(", 'a.expect("b")'], ["panic!", "panic!()"], ["log::", "log::a"],
  ]) {
    assert.deepEqual(impure(sample), [name], sample);
  }
  assert.deepEqual(impure("// tauri\na.unwrap_or_default();"), []);
  assert.ok(hasWildcardArm("match a {\n    _ => 1,\n}") && hasWildcardArm("A | _ => 1") && hasWildcardArm("(A, _) | _ if b => 1"));
  assert.ok(!hasWildcardArm("Some(_) => 3,\n_other => 2"));

  const sample = "#[tauri::command]\npub fn a(caller: Caller, b: Vec<(u8, u8)>) -> X {}\n#[tauri::command]\npub fn c(app: A, caller: Caller) {}\n#[tauri::command]\npub async fn d(caller: Caller, b: B) {}";
  assert.deepEqual(commandsOf(sample).map(({ name, args }) => [name, callerFirst(args)]), [["a", true], ["c", false], ["d", true]]);

  for (const call of ["crate::pipe::answer(&a)", "pipe::answer_question(a)", "pipe::decline(", "use crate::pipe::{Pending, acknowledge};", "let f = pipe::answer;"]) {
    assert.ok(REPLIES.test(call), call);
  }
  for (const call of ["pipe::part()", "self.answer(a)", "pipe::release_waiting", "pipe::{start, stop}"]) assert.ok(!REPLIES.test(call), call);
  assert.ok(COUNTS.test("recap::record_decision(") && COUNTS.test("recap::{observe, forget_request}") && !COUNTS.test("recap::note_request("));
  assert.equal(outside("a impl X { b } c", "impl X").includes("b"), false);

  assert.deepEqual(rustList('const A: [&str; 2] = ["b", "c"];', "A"), ["b", "c"]);
  assert.deepEqual(rustList("const B: u8 = 1;", "A"), []);
  assert.deepEqual(namesIn('call("approval_decline") + Bridge.approvalAnswer(a)'), ["approval_decline", "approvalAnswer"]);
  assert.deepEqual(namesIn("approvalPreview approvals approval_fields"), []);
  assert.deepEqual(calls('{ void Bridge.approvalDecision(a.b, "deny"); Bridge.log(c); }'), ['approvalDecision(a.b, "deny")']);
});

test("the table is made by rules alone", () => {
  const rules = read(RULES);
  // Its tests too.
  assert.deepEqual(impure(rules), []);
  assert.match(rules, /^\/\/[^]*?pure and must stay so/);
  for (const file of [RULES, GUARD]) assert.ok(!hasWildcardArm(code(read(file))), file);
  const kernel = list(KERNEL, ".rs");
  assert.ok(kernel.includes(RULES) && kernel.includes(GUARD));
  for (const file of kernel) assert.ok(!read(file).includes("Deserialize"), file);
  for (const name of ["answers", "answers_host"]) {
    assert.match(read(`${KERNEL}/mod.rs`), new RegExp(`\\npub mod ${name};\\n`));
    assert.match(read(`${KERNEL}/mod.rs`), new RegExp(`\\n// - ${name}\\.rs: `));
  }
  // One arm per surface in the table, and no test of a name.
  const table = block(code(rules), "pub fn permit(surface: Surface, verb: Verb) -> Permit");
  assert.deepEqual([...table.matchAll(/Surface::(\w+)/g)].map(([, name]) => name), ["RequestWindow", "Island", "OtherShell", "Voice", "Machine"]);
  assert.doesNotMatch(table, /\bif\b|matches!|==/);
  // Voice: a click to deny or answer, never an allow, and nothing without one.
  const voice = block(table, "Surface::Voice => match verb");
  assert.match(voice, /^\{\s*Verb::Deny \| Verb::Answer => Permit::Click,\s*Verb::Ack \| Verb::Decline \| Verb::Terminal \| Verb::Allow \| Verb::Always \| Verb::Ready \| Verb::Shown => Permit::No,\s*\}$/);
  assert.equal(table.match(/Permit::Click/g)?.length, 1, "only voice is asked for a click");
  assert.match(code(rules), /pub enum Permit \{\s*No,\s*Yes,\s*Click,\s*\}/);
});

test("the guard holds nothing, waits only for the user's click, and logs fixed lines", () => {
  const guard = code(read(GUARD));
  assert.doesNotMatch(guard, /\bMutex\b|\.locked\(|\.lock\(|\bspawn|\bthread\b|\bsleep\b|\bemit|(?<!')\bstatic\b|unwrap\(|expect\(|panic!|request_window/);
  // The one thing waited on is the click, and only where the table asks for it.
  assert.equal(guard.match(/\.await\b/g)?.length, 3);
  assert.deepEqual([...guard.matchAll(/\basync\b(?: fn (\w+))?/g)].map(([, name]) => name), ["send_asked", "approval_decision", "approval_answer"]);
  assert.match(block(guard, "pub(super) async fn send_asked("), /if click && !confirms\.click\(words\(said\)\)\.await \{/);
  assert.equal(guard.match(/\blog::/g)?.length, 1);
  assert.equal(guard.match(/\.note\(/g)?.length, 2);
  assert.match(guard, /replies\.note\(&format!\("answer refused: \{\} \{\}", surface\.word\(\), verb\.word\(\)\)\);/);
  assert.match(guard, /replies\.note\(&format!\("answer refused: \{\} \{\} not confirmed", surface\.word\(\), verb\.word\(\)\)\);/);
  // The table comes first, then the request's own place, and what is refused
  // goes no further.
  assert.match(block(guard, "fn refused("), /^\{\s*replies\.note\([^]*?\);\s*Refused::NotYours\s*\}$/);
  assert.match(block(guard, "fn allowed("), /^\{\s*match answers::permit\(surface, verb\) \{\s*Permit::Yes => Ok\(\(\)\),\s*Permit::No \| Permit::Click => Err\(refused\(replies, surface, verb\)\),\s*\}\s*\}$/);
  assert.match(block(guard, "fn assigned("), /^\{\s*let place = replies\.place\(id\);\s*let given = match surface \{[^]*?\};\s*if given \{\s*return Ok\(\(\)\);\s*\}\s*Err\(refused\(replies, surface, verb\)\)\s*\}$/);
  assert.match(block(guard, "fn understood("), /^\{\s*answers::bounded\(said\)\.inspect_err\(\|_refused\| \{\s*replies\.forget_request\(id\);\s*replies\.decline\(id\);\s*\}\)\s*\}$/);
  assert.match(block(guard, "pub(super) fn send("), /^\{\s*let verb = answers::verb_of\(said\);\s*allowed\(replies, surface, verb\)\?;\s*assigned\(replies, surface, verb, id\)\?;\s*understood\(replies, id, said\)\?;\s*Ok\(reply\(replies, id, said\)\)\s*\}$/);
  // The asked way: the table, the place, what is said, the click, then the reply.
  assert.match(
    block(guard, "pub(super) async fn send_asked("),
    /^\{\s*let verb = answers::verb_of\(said\);\s*let click = match answers::permit\(surface, verb\) \{\s*Permit::No => return Err\(refused\(replies, surface, verb\)\),\s*Permit::Yes => false,\s*Permit::Click => true,\s*\};\s*assigned\(replies, surface, verb, id\)\?;\s*understood\(replies, id, said\)\?;\s*if click && !confirms\.click\(words\(said\)\)\.await \{\s*replies\.note\([^;]*\);\s*return Err\(Refused::Unconfirmed\);\s*\}\s*Ok\(reply\(replies, id, said\)\)\s*\}$/,
  );
  assert.match(block(guard, "fn terminal(replies: &impl"), /^\{\s*allowed\(replies, surface, Verb::Terminal\)\?;\s*assigned\(replies, surface, Verb::Terminal, id\)\?;\s*replies\.forget_request\(id\);\s*replies\.decline\(id\);\s*Ok\(\(\)\)\s*\}$/);
  // A surface answers only the requests whose place is its own; no place, nobody.
  // Voice sees the island's card, and nothing of the request window's.
  const given = block(guard, "fn assigned(");
  assert.match(given, /Surface::RequestWindow => place == Some\(Place::Window\),\s*Surface::Island \| Surface::Voice => place == Some\(Place::Island\),\s*Surface::OtherShell \| Surface::Machine => false,/);
  assert.doesNotMatch(given, /\b_\s*=>/);
  assert.doesNotMatch(guard, /\backnowledge\b|Verb::Ack\b|Verb::Decline\b/);
});

test("the three commands are the guard's, and each is told who calls", () => {
  const commands = commandsOf(code(read(GUARD)));
  assert.deepEqual(commands.map(({ name }) => name), COMMANDS);
  assert.equal(read(GUARD).split("#[tauri::command").length - 1, COMMANDS.length);
  const lib = code(read(LIB));
  // A page's answer is told by Peika whether a voice turn is live; the
  // terminal's button is a click, and no voice reaches it.
  const BODY = {
    approval_decision: /^\{\s*let surface = Surface::of\(&voice_host::who\(caller\)\);\s*told\(send_asked\(&Real\(app\.clone\(\)\), &Toasted\(&app\), surface, &request_id, /,
    approval_answer: /^\{\s*let surface = Surface::of\(&voice_host::who\(caller\)\);\s*told\(send_asked\(&Real\(app\.clone\(\)\), &Toasted\(&app\), surface, &request_id, /,
    approval_decline: /^\{\s*terminal\(&Real\(app\), Surface::of\(&caller\), &request_id\)/,
  };
  for (const { name, args } of commands) {
    assert.ok(callerFirst(args), name);
    assert.match(block(code(read(GUARD)), `fn ${name}(`), BODY[name], name);
    assert.deepEqual(having(new RegExp(`\\bfn ${name}\\b`)), [GUARD], name);
    // Named once in the whole of the code outside its file: its registration.
    assert.deepEqual(having(new RegExp(`\\b${name}\\b`)).filter((file) => file !== GUARD), [LIB], name);
    assert.equal(lib.match(new RegExp(`\\b${name}\\b`, "g"))?.length, 1, name);
    assert.ok(lib.includes(`kernel::answers_host::${name},`), name);
  }
});

test("the replies of pipe.rs and the recap's count are reached from two places", () => {
  // The guard, for what a page may say; the kernel's decisions, for what no page may.
  const places = [
    [GUARD, "impl Replies for Real {"],
    [DECISIONS, "impl Acts for Host<'_> {"],
  ];
  for (const form of [REPLIES, COUNTS]) {
    assert.deepEqual(having(form).toSorted(), places.map(([file]) => file).toSorted());
    for (const [file, head] of places) {
      const rest = outside(code(read(file)), head);
      assert.ok(form.test(block(code(read(file)), head)) && !form.test(rest), file);
    }
  }
  assert.doesNotMatch(code(read(GUARD)), /pipe::acknowledge/);
  assert.doesNotMatch(code(read(DECISIONS)), /pipe::(?:answer|acknowledge)|recap::record_decision/);
  // Nor by another name: no glob, and no import of either as something else.
  for (const { file, text } of RUST_FILES) {
    assert.doesNotMatch(text, /\buse [^;]*\b(?:pipe|recap)(?:::\*| as\b)/, file);
  }
  // Inside pipe.rs they are only defined, and in recap.rs each passes on to its store.
  for (const name of ["answer", "answer_question", "decline"]) {
    assert.equal(code(read(PIPE)).match(new RegExp(`(?<!\\.)\\b${name}\\(`, "g"))?.length, 1, name);
  }
  // The acknowledgement: defined, and sent by `handle` alone, for `Verdict::Ack`.
  assert.equal(code(read(PIPE)).match(/(?<!\.)\backnowledge\(/g)?.length, 2);
  assert.match(block(code(read(PIPE)), "Verdict::Ack(place) =>"), /\backnowledge\(&app, &id, place\);\s*\}$/);
  for (const name of ["record_decision", "forget_request"]) {
    assert.equal(code(read(RECAP)).match(new RegExp(`\\b${name}\\(`, "g"))?.length, 3, name);
  }
  // `Real` is made by the commands, the island's two words and the window's feed.
  assert.deepEqual(having(/\bReal\(app(?:\.clone\(\))?\)/).toSorted(), [GUARD, DECISIONS, HOST].toSorted());
  assert.equal(code(read(HOST)).match(/\bReal\(/g)?.length, 1);
});

test("a surface is made by Peika, in two places", () => {
  const made = RUST_FILES.filter(({ file, text }) => file !== RULES && /\bSurface::RequestWindow\b/.test(text)).map(({ file }) => file);
  assert.deepEqual(made, [GUARD, HOST].toSorted());
  // The guard only matches it, in the request's own check: it makes none.
  const guarded = code(read(GUARD));
  assert.equal(guarded.match(/\bSurface::RequestWindow\b/g)?.length, 1);
  assert.equal(outside(guarded, "fn assigned(").match(/\bSurface::RequestWindow\b/g), null);
  const host = code(read(HOST));
  assert.equal(host.match(/\bSurface::\w+/g)?.length, 1);
  assert.match(block(host, "pub(super) fn feed(app: &AppHandle)"), /Surface::RequestWindow/);
  // The chat's guard makes a surface of its own table (chat_rules.rs, see
  // kernel-chat.test.mjs), and uses nothing of answers.rs.
  assert.doesNotMatch(code(read(CHAT_GUARD)), /\banswers(?:_host)?::/);
  assert.deepEqual(having(/\bSurface::of\b/).filter((file) => file !== CHAT_GUARD).toSorted(), [GUARD, DECISIONS].toSorted());
  assert.equal(outside(code(read(GUARD)), "fn assigned(").match(/\bSurface::\w+/g)?.join(), COMMANDS.map(() => "Surface::of").join());
  assert.equal(code(read(DECISIONS)).match(/\bSurface::\w+/g)?.join(), "Surface::of,Surface::of");
  assert.doesNotMatch(block(code(read(RULES)), "pub fn of(caller: &Caller) -> Surface"), /RequestWindow/);
  // Behind the window's own check, and only while it is shown.
  const source = code(read(WINDOW));
  assert.match(block(source, "pub fn request_window_answer("), /^\{\s*only_here\(&webview\)\?;/);
  assert.match(block(source, "fn answer(&self, id: &str, sent: &Value) -> Result<(), Refusal> {"), /^\{\s*if !is_public_id\(id\) \|\| !self\.with\(\|inner\| inner\.shown\) \{\s*return Err\(Refusal::NoSuchRequest\);/);
});

test("every caller has a row", () => {
  // What each window may do: the four commands, its own, or nothing.
  const MAY = {
    island: "the three commands",
    settings: "nothing", peika: "nothing", pill: "nothing", capture: "nothing",
    toast: "no caller",
    request: "no caller; its own command",
  };
  const caller = read(`${KERNEL}/caller.rs`);
  const shells = rustList(caller, "SHELLS");
  const own = rustList(caller, "REQUEST_WINDOW");
  const labels = ["default", "request"].flatMap((name) => JSON.parse(read(`src-tauri/capabilities/${name}.json`)).windows);
  assert.ok(shells.length && own.length && labels.length);
  assert.deepEqual(list("src-tauri/capabilities", ".json").length, 2);
  for (const label of [...shells, ...own, ...labels]) assert.ok(label in MAY, label);
  assert.deepEqual(shells.filter((label) => MAY[label] === "the three commands"), ["island"]);
  assert.deepEqual(own.filter((label) => MAY[label].startsWith("no caller")), own);
  assert.match(code(read(RULES)), /const ISLAND: &str = "island";/);
  assert.equal(code(read(RULES)).match(/\bISLAND\b/g)?.length, 2);
});

test("pipe.rs is as it was: it knows nothing of the guard, and the stop answers nothing", () => {
  const pipe = code(read(PIPE));
  assert.doesNotMatch(read(PIPE), /answers_host|request_window|request_feed|request_face/);
  assert.deepEqual([...pipe.matchAll(/\brequests_host::(\w+)\(/g)].map(([, name]) => name), ["arrive", "acked"]);
  assert.match(block(pipe, "pub fn acknowledge(app: &AppHandle, request_id: &str, place: Place) {"), /^\{\s*crate::kernel::requests_host::acked\(app, request_id, place\);\s*send\(app, request_id, Reply::Ack, true\);\s*\}$/);
  assert.match(block(pipe, "pub fn decline(app: &AppHandle, request_id: &str) {"), /^\{\s*log::line\(format!\("decline id=\{request_id\}"\)\);\s*send\(app, request_id, Reply::Decline, false\);\s*\}$/);
  // What these give is what `send_with` found.
  assert.match(block(pipe, "pub fn answer(app: &AppHandle, request_id: &str, decision: &str) -> bool"), /send\(app, request_id, Reply::Decision\(word\.to_string\(\)\), false\)\s*\}$/);
  assert.match(block(pipe, "pub fn answer_question("), /send\(app, request_id, Reply::Decision\(line\), false\)\s*\}$/);
  assert.match(block(pipe, "fn send(app: &AppHandle"), /send_with\([^;]*\)\s*\}$/);
  for (const name of ["fn release_all(", "pub fn release_waiting(", "async fn wait_for_decision("]) {
    assert.ok(block(pipe, name).length > 2, name);
    assert.doesNotMatch(block(pipe, name), /\bkernel\b|\banswer(?:_question)?\(/, name);
  }
});

test("no page but the island calls the three, and only from its card", () => {
  const pages = [...list("src", ".ts"), ...list("src", ".html"), ...list("src", ".js")];
  const said = pages.map((file) => [file, namesIn(read(file))]).filter(([, names]) => names.length);
  assert.deepEqual(said.map(([file]) => file).sort(), ["src/core/bridge.ts", "src/island/island.ts"]);
  const of = Object.fromEntries(said);
  // The command strings are the bridge's alone.
  assert.deepEqual(of["src/core/bridge.ts"].toSorted(), [...COMMANDS, ...BRIDGE].toSorted());
  assert.deepEqual(of["src/island/island.ts"], ["approvalDecision", "approvalAnswer", "approvalDecline"]);
  for (const file of pages) assert.doesNotMatch(read(file), /\bapproval_?[aA]ck\b/, file);
  for (const folder of ["capabilities", "contract", "request", "shell", "toast", "views"]) {
    assert.ok(pages.some((file) => file.startsWith(`src/${folder}/`)), folder);
  }
});

test("voice cannot allow", () => {
  const island = read("src/island/island.ts");
  const declines = block(island, "private async declineWaiting(): Promise<boolean>");
  assert.deepEqual(calls(declines), ['approvalDecision(pending.requestId, "deny")']);
  assert.match(declines, /if \(!pending \|\| pending\.questions\) return false;/);
  const answers = block(island, "private async answerWaiting(answers: Record<string, string | string[]>): Promise<boolean>");
  assert.deepEqual(calls(answers), ["approvalAnswer(pending.requestId, answers)"]);
  assert.match(answers, /if \(!pending\?\.questions\) return false;/);
  // These two are what the abilities reach.
  const app = read("src/voice/app.ts");
  assert.match(app, /declinePermission: \(\) => ask\.declinePermission\(\),/);
  assert.match(app, /answerAgentQuestion: \(answers\) => ask\.answerAgentQuestion\(answers\),/);
  const ports = read("src/island/voice-ports.ts");
  assert.match(ports, /declinePermission: \(\) => island\.declineWaiting\(\),/);
  assert.match(ports, /answerAgentQuestion: \(answers\) => island\.answerWaiting\(answers\),/);
  const abilities = list("src/capabilities", ".ts").flatMap((file) => [...read(file).matchAll(/\bname: "([a-z_]+)"/g)].map(([, name]) => name));
  assert.ok(abilities.includes("decline_permission") && abilities.includes("answer_agent_question"));
  const allowing = abilities.filter((name) => name.split("_").some((part) => /^(?:approve|allow|accept|always|grant)$/.test(part)));
  assert.deepEqual(allowing, ["approve_permission_request"]);
});
