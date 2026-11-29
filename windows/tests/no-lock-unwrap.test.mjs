// A lock is taken through src-tauri/src/lock.rs, which gives the data back after
// a panic. Anything else that takes a standard lock would panic in its turn, or
// act as if there were no data. Read as text: code under #[cfg(test)] is left out.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src-tauri/src/", import.meta.url));

/** Not locks: the call, the file it is in, and what it is instead. */
const ALLOW = [
  { file: "portal.rs", code: "args.read().ok()", reason: "reads an argument of a D-Bus message, not a lock" },
];

/** The text with comments and what strings hold blanked, its length and lines kept. */
function blank(text) {
  const out = text.split("");
  const wipe = (from, to) => {
    for (let i = from; i < to && i < out.length; i++) if (out[i] !== "\n" && out[i] !== "\r") out[i] = " ";
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i, i + 40);
    let end;
    if (rest.startsWith("//")) {
      end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
      wipe(i, end);
    } else if (rest.startsWith("/*")) {
      // Rust's block comments nest.
      let depth = 0;
      end = i;
      do {
        if (text.startsWith("/*", end)) {
          depth++;
          end += 2;
        } else if (text.startsWith("*/", end)) {
          depth--;
          end += 2;
        } else end++;
      } while (depth > 0 && end < text.length);
      wipe(i, end);
    } else if (/^b?r#*"/.test(rest) && !/\w/.test(text[i - 1] ?? "")) {
      const open = rest.match(/^b?r(#*)"/);
      const close = text.indexOf(`"${open[1]}`, i + open[0].length);
      end = close < 0 ? text.length : close + 1 + open[1].length;
      wipe(i + open[0].length, end - 1 - open[1].length);
    } else if (rest[0] === '"') {
      end = i + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      wipe(i + 1, end);
      end++;
    } else if (rest[0] === "'") {
      // A character, not a lifetime.
      const char = rest.match(/^'(\\u\{[^}]*\}|\\x..|\\.|[^\\'])'/su);
      end = i + (char ? char[0].length : 1);
      if (char) wipe(i + 1, end - 1);
    } else {
      end = i + 1;
    }
    i = end;
  }
  return out.join("");
}

const DECLARED =
  /^\s*(pub\b|unsafe\b|async\b|const\b|fn\b|mod\b|use\b|struct\b|enum\b|impl\b|static\b|trait\b|type\b|extern\b|thread_local!|macro_rules!)/;

/** Where the item at `from` ends: its `;`, its closing brace, or the `,` of a field, a variant or an arm. */
function itemEnd(text, from) {
  const declared = DECLARED.test(text.slice(from, from + 200));
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      depth--;
      // What held it ends first: it was the last field, variant or arm.
      if (depth < 0) return i;
      if (depth === 0 && c === "}") return i + 1;
    } else if (depth === 0 && (c === ";" || (c === "," && !declared))) return i + 1;
  }
  return text.length;
}

/** The blanked text without the items under `#[cfg(test)]` or `#[cfg(all(test, …))]`. */
function withoutTests(text) {
  let out = blank(text);
  const marked = /#\[cfg\(\s*(?:all\(\s*)?test\b[^\]]*\)\]/g;
  for (let m; (m = marked.exec(out)); ) {
    let from = m.index + m[0].length;
    // The item's other attributes.
    for (let attr; (attr = /^\s*#\[/.exec(out.slice(from))); ) {
      let depth = 1;
      let i = from + attr[0].length;
      for (; depth > 0 && i < out.length; i++) {
        if (out[i] === "[") depth++;
        if (out[i] === "]") depth--;
      }
      from = i;
    }
    const end = itemEnd(out, from);
    out = out.slice(0, m.index) + out.slice(m.index, end).replace(/[^\r\n]/g, " ") + out.slice(end);
    marked.lastIndex = end;
  }
  return out;
}

const FORBIDDEN = [
  { name: "a lock, then unwrap", at: /\.\s*(?:lock|read|write)\s*\(\s*\)\s*\.\s*(?:unwrap|expect)\s*\(/g },
  { name: "a lock recovered by hand", at: /\.\s*(?:lock|read|write)\s*\(\s*\)\s*\.\s*unwrap_or(?:_else|_default)?\s*\(/g },
  { name: "a lock given up on", at: /\.\s*(?:(?:lock|read|write)\s*\(\s*\)\s*\.\s*ok|lock\s*\(\s*\)\s*\.\s*map)\s*\(/g },
  { name: "let Ok of a lock", at: /\blet\s+Ok\s*\([^=;]*\)\s*=\s*[^;{}]*\.\s*lock\s*\(\s*\)/g },
  // What is between the brackets may hold calls, two deep; nothing between them is a child process's `wait()`.
  {
    name: "a wait, then unwrap",
    at: /\.\s*wait(?:_timeout)?(?:_while)?\s*\((?!\s*\))(?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\.\s*(?:unwrap|expect)\s*\(/g,
  },
];

/** Every forbidden form in a file's text: its name, its line, and the code up to its bracket. */
function findHits(text) {
  const code = withoutTests(text);
  return FORBIDDEN.flatMap(({ name, at }) =>
    [...code.matchAll(at)].map((m) => {
      // With what stands before the dot, to compare with the allow list.
      const before = /[\w.]*$/.exec(code.slice(0, m.index))[0];
      return {
        name,
        line: code.slice(0, m.index).split("\n").length,
        code: (before + m[0]).replace(/\s+/g, "").replace(/\($/, "()"),
      };
    }),
  );
}

const allowed = (file, hit) => ALLOW.some((a) => a.file === file && a.code === hit.code);

const SAMPLES = {
  "a lock, then unwrap": [
    "let a = m.lock().unwrap();",
    'let a = m.lock().expect("held");',
    "let a = m\n    .lock()\n    .unwrap();",
    "let a = m.read().unwrap();",
    'let a = m.write() . expect("held");',
  ],
  "a lock recovered by hand": [
    "let a = m.lock().unwrap_or_else(|e| e.into_inner());",
    "let a = m.write().unwrap_or_else(PoisonError::into_inner);",
  ],
  "a lock given up on": [
    "let a = m.lock().ok()?.clone();",
    "let a = m.lock().map(|s| s.on).unwrap_or(false);",
    "let a = m.read().ok();",
  ],
  "let Ok of a lock": ["if let Ok(a) = m.lock() { a.go(); }", "let Ok(mut a) = self.m.lock() else { return };"],
  "a wait, then unwrap": [
    "g = cv.wait(g).unwrap();",
    "g = cv.wait_timeout(g, Duration::from_secs(1)).unwrap().0;",
    'g = cv.wait_while(g, |on| !*on).expect("held");',
  ],
};

test("each forbidden form is found in a made-up text, on its line", () => {
  assert.deepEqual(Object.keys(SAMPLES), FORBIDDEN.map((f) => f.name));
  for (const [name, codes] of Object.entries(SAMPLES)) {
    for (const code of codes) {
      const hits = findHits(`fn f() {\n    ${code}\n}\n`);
      // The line of the dot, which a chain puts under the name.
      assert.deepEqual(hits.map((h) => [h.line, h.name]), [[code.includes("\n") ? 3 : 2, name]], code);
    }
  }
});

test("what takes no standard lock by hand is left alone", () => {
  for (const code of [
    "let a = m.locked();",
    "g = cv.wait_recovered(g);",
    "let _turn = ONE_AT_A_TIME.lock().await;",
    "let input = stdin.lock();",
    "let status = child.wait().unwrap();",
    "let a = text.parse().ok();",
    "// m.lock().unwrap() used to be here",
    "/* a /* nested */ m.lock().unwrap() */",
    'let s = "m.lock().unwrap()";',
    'let s = r#"say "m.lock().unwrap()""#;',
  ]) {
    assert.deepEqual(findHits(`fn f<'a>() {\n    ${code}\n}\n`), [], code);
  }
});

test("code under #[cfg(test)] is left out, and the code after it is not", () => {
  const bad = "m.lock().unwrap();";
  for (const item of [
    `#[cfg(test)]\nmod tests {\n    fn f() { ${bad} }\n}`,
    `#[cfg(all(test, windows))]\n#[allow(dead_code)]\nfn f(a: u8, b: u8) -> Vec<(u8, u8)> {\n    let c = '{';\n    ${bad}\n}`,
    "#[cfg(test)]\nuse std::sync::Mutex;",
    "enum Out {\n    App(u8),\n    #[cfg(test)]\n    Test(Sender<u8>),\n}",
    "enum Out {\n    App(u8),\n    #[cfg(test)]\n    Test\n}",
  ]) {
    const hits = findHits(`${item}\nfn g() {\n    ${bad}\n}\n`);
    assert.deepEqual(hits.map((h) => h.line), [item.split("\n").length + 2], item);
  }
  assert.equal(findHits(`#[cfg(not(test))]\nfn f() { ${bad} }`).length, 1);
});

test("the allow list is what is there today, with a reason for each", () => {
  for (const { file, code, reason } of ALLOW) {
    assert.ok(reason.length > 10, file);
    assert.ok(findHits(readFileSync(SRC + file, "utf8")).some((hit) => hit.code === code), `${file}: ${code}`);
    assert.ok(!allowed("pipe.rs", { code }), "for its own file only");
  }
});

test("the real sources take every lock through lock.rs", () => {
  const files = readdirSync(SRC, { recursive: true })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".rs") && file !== "lock.rs");
  assert.ok(files.length > 60, "it found the source files");
  const found = files.flatMap((file) =>
    findHits(readFileSync(SRC + file, "utf8"))
      .filter((hit) => !allowed(file, hit))
      .map((hit) => `${file}:${hit.line} ${hit.name}: ${hit.code}`),
  );
  assert.deepEqual(found, []);
});
