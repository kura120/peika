// Every chat message, "Stop", "New chat", and the opening and deleting of a
// saved conversation go through one guard (src-tauri/src/kernel/chat_host.rs),
// which looks its caller up in a table (chat_rules.rs): nothing else reaches the
// chat's send or the saved conversations, no page but the island's asks for
// them, and voice still asks for its click in the page. Read as text; every
// check is tried on made-up samples first.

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
const RULES = `${KERNEL}/chat_rules.rs`;
const GUARD = `${KERNEL}/chat_host.rs`;
const LIB = `${RUST}/lib.rs`;
const BRIDGE_FILE = "src/core/bridge.ts";

const COMMANDS = ["chat_send", "chat_stop", "chat_reset", "conversation_open", "conversation_delete"];
const BRIDGE = ["chatSend", "chatStop", "chatReset", "conversationOpen", "conversationDelete"];
/** The island's page: its chat view and the island's own files. */
const ISLAND_PAGES = ["src/views/chat.ts", "src/island/island.ts", "src/island/capture.ts", "src/island/shortcuts.ts"];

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
const having = (form, files = RUST_FILES) => files.filter(({ text }) => form.test(text)).map(({ file }) => file);

const IMPURE = [
  ["tauri", /\btauri\b/], ["tokio", /\btokio\b/], ["std::fs", /\bstd::fs\b/], ["File", /\bFile\b/], ["SystemTime", /\bSystemTime\b/],
  ["Instant", /\bInstant\b/], ["thread", /\bthread\b/], ["async", /\basync\b/], ["await", /\bawait\b/], ["Mutex", /\bMutex\b/],
  ["lock", /\block(?:ed)?\b|\.lock\(/], ["unwrap(", /\bunwrap\(/], ["expect(", /\bexpect\(/], ["panic!", /\bpanic!/], ["log::", /\blog::/],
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

/** Where the chat's send is called; imported or named in full. */
const SENDS = /\bchat::(?:\{[^}]*\b)?send\b/;
/** Where a saved conversation is written, opened or deleted. */
const SAVES = /\bconversations::(?:\{[^}]*\b)?(?:record|open|delete)\b/;

/** The names of the ten that a page's text holds. */
const namesIn = (text) => [...COMMANDS, ...BRIDGE].filter((name) => new RegExp(`\\b${name}\\b`).test(text));

test("the checks see what they should (made-up samples)", () => {
  for (const [name, sample] of [
    ["tauri", "use tauri::A;"], ["tokio", "use tokio::a;"], ["std::fs", "use std::fs;"], ["File", "a: File"], ["SystemTime", "SystemTime::a"],
    ["Instant", "a: Instant"], ["thread", "thread::a()"], ["async", "async fn a()"], ["await", "a.await"], ["Mutex", "Mutex<A>"],
    ["lock", "a.locked()"], ["unwrap(", "a.unwrap()"], ["expect(", 'a.expect("b")'], ["panic!", "panic!()"], ["log::", "log::a"],
  ]) {
    assert.deepEqual(impure(sample), [name], sample);
  }
  assert.deepEqual(impure("// tauri\na.unwrap_or_default(); let blocked = 1;"), []);
  assert.ok(hasWildcardArm("match a {\n    _ => 1,\n}") && hasWildcardArm("A | _ => 1"));
  assert.ok(!hasWildcardArm("Some(_) => 3,\n_other => 2"));

  const sample = "#[tauri::command]\npub async fn a(caller: Caller, b: Vec<(u8, u8)>) -> X {}\n#[tauri::command]\npub fn c(app: A, caller: Caller) {}";
  assert.deepEqual(commandsOf(sample).map(({ name, args }) => [name, callerFirst(args)]), [["a", true], ["c", false]]);

  for (const call of ["chat::send(&a)", "crate::chat::send(a).await", "use crate::chat::{self, send};"]) assert.ok(SENDS.test(call), call);
  for (const call of ["chat::models(", "chat::send_more(", "self.send(", "pipe::send("]) assert.ok(!SENDS.test(call), call);
  for (const call of ["conversations::record(", "conversations::open(", "use crate::conversations::{Saved, delete};"]) assert.ok(SAVES.test(call), call);
  for (const call of ["conversations::list(", "conversations::Saved", "conversations::supports("]) assert.ok(!SAVES.test(call), call);

  assert.deepEqual(namesIn('call("chat_send") + Bridge.chatReset()'), ["chat_send", "chatReset"]);
  assert.deepEqual(namesIn("chatModels conversationsList chat_models conversations_list chatSending"), []);
});

test("the table is made by rules alone", () => {
  const rules = read(RULES);
  // Its tests too.
  assert.deepEqual(impure(rules), []);
  assert.match(rules, /^\/\/[^]*?pure and must stay so/);
  for (const file of [RULES, GUARD]) assert.ok(!hasWildcardArm(code(read(file))), file);
  for (const file of [RULES, GUARD]) assert.ok(!read(file).includes("Deserialize"), file);
  for (const name of ["chat_rules", "chat_host"]) {
    assert.match(read(`${KERNEL}/mod.rs`), new RegExp(`\\npub mod ${name};\\n`));
    assert.match(read(`${KERNEL}/mod.rs`), new RegExp(`\\n// - ${name}\\.rs: `));
  }
  // One arm per surface in the table, and no test of a name.
  const table = block(code(rules), "pub fn permitted(surface: Surface, verb: Verb) -> bool");
  assert.deepEqual([...table.matchAll(/Surface::(\w+)/g)].map(([, name]) => name), ["Island", "OtherShell", "Machine"]);
  assert.doesNotMatch(table, /\bif\b|matches!|==/);
  // Who first, then blank, then too long; and nothing about a turn that runs.
  const verdict = block(code(rules), "pub fn verdict(");
  assert.match(verdict, /^\{\s*if !permitted\(surface, verb\) \{\s*return Err\(Refused::NotYours\);\s*\}\s*if inputs\.blank \{\s*return Err\(Refused::Empty\);\s*\}\s*if inputs\.query_chars > MAX_QUERY \{\s*return Err\(Refused::TooLong\);\s*\}\s*Ok\(\(\)\)\s*\}$/);
  assert.match(code(rules), /pub const MAX_QUERY: usize = 200_000;/);
  assert.doesNotMatch(code(rules), /running|busy|in_flight/i);
});

test("the five commands are the guard's, and each is told who calls", () => {
  const guard = code(read(GUARD));
  const commands = commandsOf(guard);
  assert.deepEqual(commands.map(({ name }) => name), COMMANDS);
  assert.equal(read(GUARD).split("#[tauri::command").length - 1, COMMANDS.length);
  const lib = code(read(LIB));
  for (const { name, args } of commands) {
    assert.ok(callerFirst(args), name);
    assert.match(block(guard, `pub ${name === "chat_send" ? "async " : ""}fn ${name}(`), /\(&Live \{ app: &app, shared: &shared, chat: &chat \}, Surface::of\(&caller\)/, name);
    assert.deepEqual(having(new RegExp(`\\bfn ${name}\\b`)), [GUARD], name);
    // Named once in the whole of the code outside its file: its registration.
    assert.deepEqual(having(new RegExp(`\\b${name}\\b`)).filter((file) => file !== GUARD), [LIB], name);
    assert.equal(lib.match(new RegExp(`\\b${name}\\b`, "g"))?.length, 1, name);
    assert.ok(lib.includes(`kernel::chat_host::${name},`), name);
  }
});

test("a chat surface is made by the commands alone", () => {
  const guard = code(read(GUARD));
  assert.equal(guard.match(/\bSurface::\w+/g)?.join(), COMMANDS.map(() => "Surface::of").join());
  assert.deepEqual(having(/\bchat_rules\b/).toSorted(), [GUARD, `${KERNEL}/mod.rs`].toSorted());
  assert.doesNotMatch(read(GUARD), /\banswers(?:_host)?::/);
});

test("the chat's send and the saved conversations are reached from the guard only", () => {
  assert.deepEqual(having(SENDS), [GUARD]);
  assert.deepEqual(having(SAVES), [GUARD]);
  const real = block(code(read(GUARD)), "impl Chats for Live<'_> {");
  assert.ok(SENDS.test(real) && SAVES.test(real));
  const rest = code(read(GUARD)).replace(real, "");
  assert.ok(!SENDS.test(rest) && !SAVES.test(rest));
  // Nor by another name: no glob, and no import of either as something else.
  for (const { file, text } of RUST_FILES) {
    assert.doesNotMatch(text, /\buse [^;]*\b(?:chat|conversations)(?:::\*| as\b)/, file);
  }
  assert.match(read(`${RUST}/chat.rs`), /\npub\(crate\) async fn send\(/);
  for (const name of ["record", "open", "delete"]) assert.match(read(`${RUST}/conversations.rs`), new RegExp(`\\npub\\(crate\\) fn ${name}\\(`), name);
  // Saved only after a turn that answered, and only in the conversation it was asked in.
  const turn = block(real, "async fn turn(");
  assert.match(turn, /let epoch = self\.chat\.epoch\(\);[^]*chat::send\([^;]*\)\.await\?;[^]*kept\(self\.chat, epoch, \|\| conversations::record\(/);
  assert.match(block(code(read(GUARD)), "fn kept("), /^\{\s*\(chat\.epoch\(\) == epoch\)\.then\(record\)\.flatten\(\)\s*\}$/);
});

test("the guard holds nothing over a wait, and logs fixed lines only", () => {
  const guard = code(read(GUARD));
  assert.doesNotMatch(guard, /\bMutex\b|\.lock\(|\bspawn|\bthread\b|\bsleep\b|\bemit|unwrap\(|expect\(|panic!/);
  // The settings are copied in a statement of their own, before the turn waits.
  assert.equal(guard.match(/\.locked\(\)/g)?.length, 1);
  assert.match(guard, /let settings = self\.shared\.settings\.locked\(\)\.clone\(\);/);
  // The provider's answer, the turn, and the command's own wait on the guard.
  assert.equal(guard.match(/\.await\b/g)?.length, 3);
  assert.equal(guard.match(/\blog::/g)?.length, 1);
  const notes = [...guard.matchAll(/\.note\(/g)].map(({ index }) => balanced(guard, index + ".note".length).slice(1, -1));
  assert.deepEqual(notes, [
    '&format!("chat refused: {} {}", surface.word(), verb.word())',
    '"chat refused: empty"',
    '"chat refused: too long"',
  ]);
  assert.equal(guard.match(/\bformat!/g)?.length, 1);
  // Who may, then what may be sent, then the turn, counted until it ends.
  assert.match(block(guard, "pub(super) async fn send("), /^\{\s*if let Err\(why\) = chat_rules::verdict\(surface, Verb::Send, Inputs::of\(&query\)\) \{\s*return Err\(refused\(chats, surface, Verb::Send, why\)\.words\(\)\.to_string\(\)\);\s*\}\s*let _running = Running::begin\(chats\.turns\(\)\);\s*chats\.turn\(query, context\)\.await\s*\}$/);
  for (const [verb, call] of [["Stop", "chats.stop()"], ["Reset", "chats.reset()"], ["Delete", "chats.delete(id)"]]) {
    const body = block(guard, `fn ${verb.toLowerCase()}(chats: &impl Chats`);
    assert.ok(body.startsWith(`{\n    allowed(chats, surface, Verb::${verb})?;\n    ${call};`), verb);
  }
  assert.match(block(guard, "fn open(chats: &impl Chats"), /^\{\s*allowed\(chats, surface, Verb::Open\)\.map_err\(\|why\| why\.words\(\)\.to_string\(\)\)\?;\s*chats\.open\(id\)\s*\}$/);
  assert.match(block(guard, "impl Drop for Running<'_> {"), /fetch_sub\(1/);
});

test("no page but the island's names the five", () => {
  const pages = [...list("src", ".ts"), ...list("src", ".html"), ...list("src", ".js")];
  const said = Object.fromEntries(pages.map((file) => [file, namesIn(read(file))]).filter(([, names]) => names.length));
  assert.deepEqual(Object.keys(said).toSorted(), [BRIDGE_FILE, ...ISLAND_PAGES].toSorted());
  // The command strings are the bridge's alone.
  assert.deepEqual(said[BRIDGE_FILE].toSorted(), [...COMMANDS, ...BRIDGE].toSorted());
  for (const file of ISLAND_PAGES) assert.ok(said[file].every((name) => BRIDGE.includes(name)), file);
  // The send is the chat view's, from `submit` only.
  assert.deepEqual(Object.entries(said).filter(([, names]) => names.includes("chatSend")).map(([file]) => file).toSorted(), [BRIDGE_FILE, "src/views/chat.ts"].toSorted());
  assert.equal(read("src/views/chat.ts").match(/\bBridge\.chatSend\(/g)?.length, 1);
  assert.match(block(read("src/views/chat.ts"), "async function submit()"), /\bBridge\.chatSend\(query, context\)/);
  for (const folder of ["settings", "peika", "pill", "capture", "request", "toast"]) {
    assert.ok(pages.some((file) => file.startsWith(`src/${folder}/`)), folder);
    assert.ok(!Object.keys(said).some((file) => file.startsWith(`src/${folder}/`)), folder);
  }
  // The bridge sends no caller and the same arguments as before.
  const bridge = read(BRIDGE_FILE);
  assert.match(bridge, /"chat_send", \{ query, context \}\)/);
  assert.match(bridge, /"conversation_open", \{ id \}\)/);
  assert.match(bridge, /"conversation_delete", \{ id \}\)/);
  assert.match(bridge, /call<void>\("chat_reset"\)/);
  assert.match(bridge, /call<void>\("chat_stop"\)/);
});

test("voice still sends only after its click", () => {
  const chat = read("src/capabilities/chat.ts");
  const at = chat.indexOf('name: "send_chat_message"');
  assert.ok(at > 0);
  const entry = chat.slice(at, chat.indexOf("capability({", at));
  assert.match(entry, /\btier: "confirm",/);
  assert.match(entry, /\bdescribe\(\) \{/);
  assert.match(entry, /\bhost\.sendChat\(\)/);
  const registry = read("src/core/capabilities/registry.ts");
  const confirm = block(registry, 'if (tier === "confirm")');
  assert.match(confirm, /if \(context\.origin === "instant"\) return refused\(/);
  assert.match(confirm, /if \(\(await guard\.confirm\(await capability\.describe\(args\)\)\) !== true\) \{\s*return /);
  assert.ok(registry.indexOf('if (tier === "confirm")') < registry.indexOf("await capability.run(args, context)"));
  // The island's yes is the toast's click, and its send is the chat view's own.
  const app = read("src/island/app.ts");
  assert.match(app, /confirm: async \(\{ title, change, action \}\) =>\s*\(await askToast\(\{[^}]*actions: \{ yes: action, no: t\("Cancel"\) \} \}\)\) === "yes",/);
  assert.match(app, /\bsendChat: async \(\) => ChatControls\.send\(\),/);
  assert.match(block(read("src/views/chat.ts"), "ChatControls.send = () =>"), /\bvoid submit\(\);/);
});
