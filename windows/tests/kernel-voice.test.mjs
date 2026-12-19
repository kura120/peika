// Voice calls the same entries as a click, with an identity of its own
// (src-tauri/src/kernel/voice_turns.rs, voice_host.rs): Rust begins a turn when
// it hears a sentence, and while it is live the island's calls are voice's.
// Where the tables ask for a click, Rust shows the words itself and only the
// toasts' window answers. Read as text; every check is tried on made-up
// samples first.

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
const TURNS = `${KERNEL}/voice_turns.rs`;
const HOST = `${KERNEL}/voice_host.rs`;
const CALLER = `${KERNEL}/caller.rs`;
const TOAST = `${RUST}/toast.rs`;
const VOICE = `${RUST}/voice/mod.rs`;
const MCP = `${RUST}/voice/mcp.rs`;
const CLOUD = `${RUST}/voice/cloud.rs`;
const LIB = `${RUST}/lib.rs`;
const REGISTRY = "src/core/capabilities/registry.ts";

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

const RUST_FILES = list(RUST, ".rs").map((file) => ({ file, all: read(file), text: code(read(file)) }));
const having = (form, files = RUST_FILES) => files.filter(({ text }) => form.test(text)).map(({ file }) => file);

const IMPURE = [
  ["tauri", /\btauri\b/], ["tokio", /\btokio\b/], ["std::fs", /\bstd::fs\b/], ["File", /\bFile\b/], ["SystemTime", /\bSystemTime\b/],
  ["Instant", /\bInstant\b/], ["thread", /\bthread\b/], ["async", /\basync\b/], ["await", /\bawait\b/], ["Mutex", /\bMutex\b/],
  ["static", /(?<!')\bstatic\b/], ["unwrap(", /\bunwrap\(/], ["expect(", /\bexpect\(/], ["panic!", /\bpanic!/], ["log::", /\blog::/],
];
const impure = (text) => IMPURE.filter(([, form]) => form.test(withoutComments(text))).map(([name]) => name);

/** The calls that make voice's identity. */
const VOICE_MADE = /\bCaller::voice\(/;
/** A model's id written as voice's, in a string. */
const VOICE_ID = /"voice(?:-cloud)?"/;
/** A log line: what goes in it. */
const logLines = (text) => [...text.matchAll(/\blog::line\(/g)].map(({ index }) => balanced(text, index + "log::line".length).slice(1, -1));
/** A log line is fixed: a string, with nothing put in it. */
const fixed = (line) => /^"[^"{}]*"$/.test(line);

test("the checks see what they should (made-up samples)", () => {
  for (const [name, sample] of [
    ["tauri", "use tauri::A;"], ["tokio", "use tokio::a;"], ["std::fs", "use std::fs;"], ["File", "a: File"], ["SystemTime", "SystemTime::a"],
    ["Instant", "a: Instant"], ["thread", "thread::a()"], ["async", "async fn a()"], ["await", "a.await"], ["Mutex", "Mutex<A>"],
    ["static", "static A: u8 = 1;"], ["unwrap(", "a.unwrap()"], ["expect(", 'a.expect("b")'], ["panic!", "panic!()"], ["log::", "log::a"],
  ]) {
    assert.deepEqual(impure(sample), [name], sample);
  }
  assert.deepEqual(impure("// tauri\nfn a(b: &'static str) { b.unwrap_or_default(); }"), []);
  assert.ok(VOICE_MADE.test("Caller::voice(&live)") && !VOICE_MADE.test("caller.is_voice()") && !VOICE_MADE.test("Surface::Voice"));
  assert.ok(VOICE_ID.test('Caller::model("voice")') && VOICE_ID.test('Id::new("voice-cloud")'));
  assert.ok(!VOICE_ID.test('"voice turn: begun"') && !VOICE_ID.test('"voice-call"'));
  assert.deepEqual(logLines('crate::log::line("a b"); log::line(format!("c {d}"));'), ['"a b"', 'format!("c {d}")']);
  assert.ok(fixed('"voice turn: ended"'));
  assert.ok(!fixed('format!("x {y}")') && !fixed('&said') && !fixed('"a {b}"'));
  assert.equal(block("fn a() { b { c } } d", "fn a("), "{ b { c } }");
});

test("the turns are pure, and a turn is the only way to voice's identity", () => {
  const turns = read(TURNS);
  // Its tests too.
  assert.deepEqual(impure(turns), []);
  assert.match(turns, /^\/\/[^]*?pure and must stay so/);
  assert.match(code(turns), /pub const MOST: Duration = Duration::from_secs\(180\);/);
  // `Live` has a private field: only `Turns::live` makes one.
  assert.match(code(turns), /\npub struct Live\(\(\)\);/);
  assert.equal(code(turns).match(/\bLive\(\(\)\)/g)?.length, 2);
  assert.match(block(code(turns), "pub fn live(&self, now: Duration) -> Option<Live>"), /now < turn\.until/);
  for (const name of ["voice_turns", "voice_host"]) {
    assert.match(read(`${KERNEL}/mod.rs`), new RegExp(`\\npub mod ${name};\\n`));
    assert.match(read(`${KERNEL}/mod.rs`), new RegExp(`\\n// - ${name}\\.rs: `));
  }
  // `Caller::voice` is made in voice_turns.rs only (and in caller.rs's own tests).
  assert.deepEqual(having(VOICE_MADE), [TURNS]);
  assert.match(block(code(turns), "pub fn who("), /if let Some\(live\) = turns\.live\(now\) \{\s*return Caller::voice\(&live\);\s*\}/);
  // It takes a `Live`, and nothing that came from outside.
  assert.match(code(read(CALLER)), /pub fn voice\(_live: &Live\) -> Caller \{\s*Caller \{ kind: Kind::Model, id: Id\(VOICE\.to_string\(\)\) \}\s*\}/);
});

test("voice's id is written in caller.rs alone", () => {
  // In the kernel the id is written in caller.rs alone; a surface's `word`, for
  // the log, is no id.
  const kernel = RUST_FILES.filter(({ file }) => file.startsWith(`${KERNEL}/`) && file !== CALLER);
  const WORD = /\n\s*Surface::Voice => "voice",\n/;
  const written = kernel.filter(({ text }) => VOICE_ID.test(text.replace(WORD, "\n"))).map(({ file }) => file);
  assert.deepEqual(written, []);
  for (const file of [`${KERNEL}/answers.rs`, `${KERNEL}/chat_rules.rs`]) {
    const surface = code(read(file)).slice(code(read(file)).indexOf("impl Surface {"));
    assert.match(block(surface, "pub fn word(self) -> &'static str"), WORD, file);
  }
  assert.match(code(read(CALLER)), /\nconst VOICE: &str = "voice";\n[^]*\nconst VOICE_CLOUD: &str = "voice-cloud";/);
  // Outside the kernel, the one id that is a caller's is the cloud's model, a constant of voice/mcp.rs.
  assert.match(code(read(MCP)), /\nconst MODEL_ID: &str = "voice-cloud";/);
  assert.equal(code(read(MCP)).match(new RegExp(VOICE_ID.source, "g"))?.length, 1);
  // A model's caller is made outside the tests only there, from that constant.
  const models = RUST_FILES.filter(({ text }) => /\bCaller::model\(/.test(text)).map(({ file, text }) => [file, [...text.matchAll(/\bCaller::model\(([^)]*)\)/g)].map(([, arg]) => arg)]);
  assert.deepEqual(models, [[MCP, ["MODEL_ID"]]]);
  // No surface or table is made from an id: voice is `is_voice`, in caller.rs.
  for (const file of [`${KERNEL}/answers.rs`, `${KERNEL}/chat_rules.rs`]) {
    assert.match(block(code(read(file)), "pub fn of(caller: &Caller) -> Surface"), /Kind::Model if caller\.is_voice\(\) => Surface::Voice,/, file);
  }
});

test("only the toasts' window answers a toast, and Rust's confirmations have ids no page may use", () => {
  const toast = code(read(TOAST));
  assert.match(block(toast, "pub fn toast_answer("), /^\{\s*if !answer_accepted\(window\.label\(\)\) \{\s*ignored\("answer"\);\s*return;\s*\}/);
  assert.match(block(toast, "fn answer_accepted("), /^\{\s*label == LABEL\s*\}$/);
  assert.match(toast, /const RESERVED_PREFIX: &str = "confirm-";/);
  // Rust's own: `confirm-<n>`, from a counter of its own.
  const host = code(read(HOST));
  assert.match(host, /let id = format!\("confirm-\{\}", CONFIRMS\.fetch_add\(1, Ordering::Relaxed\)\.wrapping_add\(1\)\);/);
  assert.match(host, /static CONFIRMS: AtomicU64 = AtomicU64::new\(0\);/);
  assert.equal(host.match(/\bCONFIRMS\b/g)?.length, 2);
});

test("the click: Rust's toast, a minute, and nothing but its button is a yes", () => {
  const host = code(read(HOST));
  const click = block(host, "impl Confirms for Toasted<'_> {");
  assert.match(click, /\.decision_labeled\(words\.action, crate::i18n::t\("Cancel"\)\)/);
  assert.match(click, /\.duration_ms\(CLICK_WAIT_MS\)/);
  assert.match(click, /match tokio::time::timeout\(CLICK_WAIT, toast::ask\(self\.0, asked\)\)\.await \{\s*Ok\(Answer::Yes\) => true,\s*Ok\(Answer::No \| Answer::Dismissed\) => false,\s*Err\(_elapsed\) => \{\s*toast::dismiss\(self\.0, &id\);\s*false\s*\}\s*\}/);
  assert.match(host, /const CLICK_WAIT_MS: u64 = 60_000;/);
  // The lock is taken and let go of in a statement, never over a wait.
  for (const line of host.split("\n").filter((line) => /\.locked\(\)/.test(line))) assert.doesNotMatch(line, /\.await\b/, line);
  assert.doesNotMatch(block(host, "impl Confirms for Toasted<'_> {"), /\bTURNS\b|\.locked\(/);
  // No timer for the deadline: it is looked at when a call is made.
  for (const file of [TURNS, HOST]) assert.doesNotMatch(code(read(file)), /\bspawn|\bsleep\b|\binterval\b|\bthread\b/, file);
});

test("the six guarded commands ask who calls, and deleting is never voice's", () => {
  const chat = code(read(`${KERNEL}/chat_host.rs`));
  const answers = code(read(`${KERNEL}/answers_host.rs`));
  const who = /Surface::of\(&voice_host::who\(caller\)\)/;
  for (const name of ["chat_send", "chat_stop", "chat_reset", "conversation_open"]) {
    assert.match(block(chat, `fn ${name}(`), who, name);
  }
  for (const name of ["approval_decision", "approval_answer"]) assert.match(block(answers, `fn ${name}(`), who, name);
  assert.equal(chat.match(/\bvoice_host::who\(/g)?.length, 4);
  assert.equal(answers.match(/\bvoice_host::who\(/g)?.length, 2);
  // The user's own clicks, for which voice has no row.
  assert.match(block(chat, "fn conversation_delete("), /Surface::of\(&caller\)/);
  assert.match(block(answers, "fn approval_decline("), /Surface::of\(&caller\)/);
  // `who` is asked nowhere else.
  assert.deepEqual(having(/\bvoice_host::who\(/).toSorted(), [`${KERNEL}/answers_host.rs`, `${KERNEL}/chat_host.rs`].toSorted());
});

test("a turn begins in Rust, for a sentence Rust heard, and a page only ends its own", () => {
  const voice = code(read(VOICE));
  assert.deepEqual(having(/\bvoice_host::begin\(/), [VOICE]);
  assert.match(voice, /"final" => Some\(crate::kernel::voice_host::begin\(true\)\),\s*"again" => Some\(crate::kernel::voice_host::begin\(false\)\),/);
  assert.equal(voice.match(/\bvoice_host::end\(\)/g)?.length, 2);
  for (const name of ["pub fn voice_cancel(", "pub fn voice_rest("]) assert.match(block(voice, name), /crate::kernel::voice_host::end\(\);/, name);
  // `voice_followed` comes at the start of the next sentence's own work: it ends nothing.
  assert.doesNotMatch(block(voice, "pub fn voice_followed("), /voice_host/);
  // The command ends the turn of that number, and only from the island.
  const end = block(code(read(HOST)), "pub fn voice_turn_end(");
  assert.match(end, /if !island \{\s*crate::log::line\("voice turn: end ignored"\);\s*return;\s*\}\s*let ended = TURNS\.locked\(\)\.end_of\(turn\);/);
  // The cloud asks nothing and a model's call is refused outside a live turn.
  assert.match(code(read(CLOUD)), /refused\(&settings, &system, &said, crate::kernel::voice_host::live\(\)\)/);
  assert.match(code(read(MCP)), /if !crate::kernel::voice_host::live\(\) \{\s*crate::log::line\("voice: cloud: refused: no voice turn"\);\s*return false;\s*\}/);
  // The two commands are registered once.
  const lib = code(read(LIB));
  for (const name of ["voice_turn_end", "confirm_ask"]) assert.equal(lib.match(new RegExp(`kernel::voice_host::${name},`, "g"))?.length, 1, name);
});

test("only the island and the bridge name the turn's end and the confirmation", () => {
  const pages = [...list("src", ".ts"), ...list("src", ".html"), ...list("src", ".js")];
  const naming = (form) => pages.filter((file) => form.test(read(file))).toSorted();
  assert.deepEqual(naming(/\bvoice_turn_end\b|\bvoiceTurnEnd\b/), ["src/core/bridge.ts", "src/island/voice.ts"]);
  assert.deepEqual(naming(/\bconfirm_ask\b|\bconfirmAsk\b/), ["src/core/bridge.ts", "src/host/real.ts", "src/island/app.ts"]);
  assert.match(read("src/core/bridge.ts"), /voiceTurnEnd: \(turn: number\) => call<void>\("voice_turn_end", \{ turn \}\),/);
  // No page begins a turn: there is no command for it.
  assert.equal(having(/\bfn voice_turn_begin\b|#\[tauri::command\]\s*pub fn begin\b/).length, 0);
});

test("the registry still refuses the instant tier, and skips its own toast only where Rust shows one", () => {
  const registry = read(REGISTRY);
  const confirm = block(registry, 'if (tier === "confirm")');
  const steps = [
    'if (context.origin === "instant") return refused(',
    "if (!capability.describe) return refused(",
    "if (!confirmedByKernel(capability, context.origin) && (await guard.confirm(await capability.describe(args))) !== true) {",
  ];
  const at = steps.map((step) => confirm.indexOf(step));
  assert.ok(at.every((place, n) => place > 0 && (n === 0 || place > at[n - 1])), String(at));
  assert.match(registry, /\nconst confirmedByKernel = \(capability: Capability, origin: Origin\) =>\s*capability\.confirmedBy === "kernel" && \(origin === "local" \|\| origin === "cloud"\);/);
  assert.equal(registry.match(/\bconfirmedBy\b/g)?.length, 1);
  assert.match(read("src/core/capabilities/types.ts"), /\n {2}confirmedBy\?: "kernel";/);
  // Exactly three carry it, the three the kernel confirms.
  const carrying = list("src/capabilities", ".ts").flatMap((file) => {
    const text = read(file);
    return [...text.matchAll(/confirmedBy: "kernel"/g)].map(({ index }) => /name: "([a-z_]+)"/g.exec(text.slice(text.lastIndexOf("capability({", index)))?.[1]);
  });
  assert.deepEqual(carrying.toSorted(), ["answer_agent_question", "decline_permission", "send_chat_message"]);
});

test("the log has fixed lines only: nothing of a sentence, a message or a request", () => {
  for (const file of [TURNS, HOST]) {
    for (const line of logLines(code(read(file)))) assert.ok(fixed(line), `${file}: ${line}`);
  }
  // The guards' notes put in nothing but the surface's and the verb's fixed words.
  for (const file of [`${KERNEL}/chat_host.rs`, `${KERNEL}/answers_host.rs`]) {
    const text = code(read(file));
    for (const { index } of text.matchAll(/\.note\(/g)) {
      const said = balanced(text, index + ".note".length).slice(1, -1);
      assert.ok(fixed(said) || /^&format!\("[^"]*", surface\.word\(\), verb\.word\(\)\)$/.test(said), `${file}: ${said}`);
    }
  }
  const mcp = code(read(MCP));
  assert.ok(logLines(mcp).includes('"voice: cloud: refused: no voice turn"'));
});
