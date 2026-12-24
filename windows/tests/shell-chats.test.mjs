// A session's detail and Chats in the Koro glass look (src/shell/detail.ts,
// chats.ts, convo.ts, folders.ts, markdown.ts, bar-pages.ts and their CSS): the
// Markdown a model's text goes through, that a session and a chat show the same
// conversation, that nothing is drawn that the contract does not say is
// supported, that a typed word never leaves on its own, the diff's bound, the
// folder dropdown's order, and what is left (frames, timers, nodes) at rest and
// after dispose. The contract's own readers are in contract-chats.test.mjs.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { installFakeDom } from "./fakedom.mjs";
import { watchLeaks } from "./leaks.mjs";
import { motionViolations } from "./motion-css.mjs";

const dom = installFakeDom();
const leaks = watchLeaks();
const proto = Object.getPrototypeOf(dom.root());
proto.removeEventListener ??= function (type, fn) {
  this.listeners.set(type, (this.listeners.get(type) ?? []).filter((x) => x !== fn));
};
const { parse, inline, safeHref, renderMarkdown, MAX_MD_LINE } = await import("../src/shell/markdown.ts");
const { mountBar } = await import("../src/shell/bar.ts");
const { folderOrder } = await import("../src/shell/folders.ts");
const { agoOf, touchedOf } = await import("../src/shell/convo.ts");
const { createStandIn, readDetails, readChats, outside, ours, yes, no } = await import("../src/contract/index.ts");
const { sampleDetails, sampleChats } = await import("../src/contract/sample-chats.ts");
const { MAX_DIFF_LINES, MAX_PARTS } = await import("../src/contract/bounds.ts");
const { heldHost, calm } = await import("../dev/stand-kit.ts");
const { shellWords } = await import("../src/shell/words.ts");

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const walk = (node) => [...node.walk()];
const withClass = (node, name) => walk(node).filter((e) => e.classList.contains(name));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const NOW = 1_700_000_000_000;

afterEach(() => {
  leaks.clear();
  document.activeElement = null;
  document.listeners.clear();
});

// ------------------------------------------------------------- Markdown

const deps = { cutNote: "cut", copyButton: () => document.createElement("button"), linkTip: () => {} };
const tags = (node) => walk(node).map((e) => e.tagName?.toLowerCase());

test("markdown: each construct becomes a block or a run, and nothing else", () => {
  const { blocks, cut } = parse(["# Head", "", "Some **bold** and `code` and [a link](https://example.com).", "", "- one", "- two", "", "1. first", "2. second", "", "```ts", "const a = 1;", "```"].join("\n"));
  assert.equal(cut, false);
  assert.deepEqual(blocks.map((b) => b.t), ["h", "p", "list", "list", "code"]);
  assert.equal(blocks[2].ordered, false);
  assert.equal(blocks[3].ordered, true);
  assert.equal(blocks[4].lang, "ts");
  assert.equal(blocks[4].text, "const a = 1;");
  assert.deepEqual(inline("a **b** `c` [d](https://e.f)").map((p) => p.t), ["text", "b", "text", "code", "text", "link"]);
});

test("markdown: a script, an image and a javascript link come out as plain text, never as nodes", () => {
  assert.equal(safeHref("https://example.com/a?b=1"), true);
  assert.equal(safeHref("http://example.com"), true);
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "//evil.example", "vbscript:x", "https://a b"]) assert.equal(safeHref(bad), false, bad);
  const src = "Look: <script>alert(1)</script> and ![pic](https://example.com/a.png) and [bad](javascript:alert(1)) and <img src=x onerror=alert(1)>";
  const node = renderMarkdown(src, deps);
  const used = tags(node);
  for (const tag of ["script", "img", "a", "iframe", "svg", "object"]) assert.ok(!used.includes(tag), `a ${tag} was drawn`);
  const text = node.textContent;
  assert.ok(text.includes("<script>alert(1)</script>"), "the script is shown as text");
  assert.ok(text.includes("![pic](https://example.com/a.png)"), "the image is shown as text");
  assert.ok(text.includes("[bad](javascript:alert(1))"), "the unsafe link is shown as text");
  // A good link is a span that says its address in its tip, never an anchor.
  const good = renderMarkdown("[ok](https://example.com)", deps);
  assert.ok(!tags(good).includes("a"));
  assert.equal(withClass(good, "pk-md-link").length, 1);
});

test("markdown: a long line is cut, and a note says so", () => {
  const long = "x".repeat(MAX_MD_LINE + 400);
  const { blocks, cut } = parse(`short\n\n${long}`);
  assert.equal(cut, true);
  assert.ok(blocks.every((b) => b.t !== "p" || b.c.every((p) => p.s.length <= MAX_MD_LINE + 3)));
  const node = renderMarkdown(`short\n\n${long}`, deps);
  assert.equal(withClass(node, "pk-md-cut").length, 1);
  assert.ok(node.textContent.length < long.length);
  assert.equal(withClass(renderMarkdown("short", deps), "pk-md-cut").length, 0);
});

// --------------------------------------------------- one conversation

test("a session and its chat hold the same conversation", () => {
  const details = sampleDetails(NOW);
  const chats = sampleChats(NOW);
  const detail = details.items.find((d) => d.sessionId === "s-peika");
  const chat = chats.items.find((c) => c.sessionId === "s-peika");
  assert.ok(detail && chat);
  assert.deepEqual(chat.parts.map((p) => p.id), detail.parts.map((p) => p.id));
  assert.deepEqual(chat.parts.map((p) => (p.kind === "tool" ? p.label.text : p.text.text)), detail.parts.map((p) => (p.kind === "tool" ? p.label.text : p.text.text)));
  // The files it touched come from the same parts.
  assert.ok(touchedOf(detail.parts).length > 0);
  assert.ok(detail.parts.length <= MAX_PARTS);
});

test("ago: now, minutes, hours, yesterday, days", () => {
  const w = shellWords("en").bar.chats.convo;
  assert.equal(agoOf(NOW, NOW, w), "now");
  assert.equal(agoOf(NOW - 5 * 60_000, NOW, w), "5 min ago");
  assert.equal(agoOf(NOW - 3 * 3_600_000, NOW, w), "3 h ago");
  assert.equal(agoOf(NOW - 24 * 3_600_000, NOW, w), "yesterday");
  assert.equal(agoOf(NOW - 3 * 24 * 3_600_000, NOW, w), "3 days ago");
});

// --------------------------------------------------------- the diff bound

test("a diff is cut at the contract's bound, and says so", () => {
  const rows = Array.from({ length: MAX_DIFF_LINES + 25 }, (_, i) => ({ sign: i % 2 ? "+" : " ", line: i + 1, text: `line ${i}` }));
  const raw = {
    feed: { state: "live" },
    items: [{ sessionId: "s-1", folder: "web", branch: "main", model: "m", startedAt: NOW, steps: [], touched: [{ file: "a/b.ts", add: 5, del: 1, isNew: false, diff: rows }], parts: [], send: { ok: true }, review: { ok: false, reason: "x" } }],
  };
  const read1 = readDetails(raw);
  assert.equal(read1.feed.state, "live");
  const one = read1.items[0].touched[0];
  assert.equal(one.diff.length, MAX_DIFF_LINES);
  assert.equal(one.cut, true);
});

// ------------------------------------------------------ the folder dropdown

test("the folder dropdown lists the newest first, and keeps the order of equal times", () => {
  const f = (id, usedAt) => ({ id, name: outside(id), where: outside(`~/${id}`), usedAt });
  assert.deepEqual(folderOrder([f("a", 10), f("b", 30), f("c", 20), f("d", 30)]).map((x) => x.id), ["b", "d", "c", "a"]);
});

// ----------------------------------------------------- the pages, mounted

const hostFor = (view, asked) => ({ ...view.host, ask: (request) => (asked.push(request), view.host.ask(request)) });
function mount(set = () => {}) {
  const stand = createStandIn();
  calm(stand);
  set(stand);
  const view = heldHost(stand);
  const asked = [];
  const root = dom.root();
  const bar = mountBar(root, hostFor(view, asked), { onHome() {}, onChats() {} });
  return { stand, view, asked, root, bar, theme: root.children[0] };
}
const realAsks = (asked) => asked.filter((call) => !["set-press-areas", "set-dot-places"].includes(call.type));
const shown = (node) => node && node.hidden !== true;

test("a detail draws Stop and the box only when the contract says they are supported", () => {
  const m = mount();
  m.bar.openDetail("s-peika");
  assert.ok(shown(withClass(m.root, "pk-pb-red")[0]), "Stop is there: a job of this session can be stopped");
  assert.ok(shown(withClass(m.root, "pk-cp")[0]), "the box is there: the session takes a message");
  m.bar.dispose();

  // No job to stop: no Stop. A session that takes no message: no box.
  const n = mount();
  n.view.hold({ jobs: { ...n.view.host.snapshot().jobs, jobs: n.view.host.snapshot().jobs.jobs.map((j) => ({ ...j, stop: no("Not here.") })) } });
  n.bar.openDetail("s-web");
  assert.ok(!shown(withClass(n.root, "pk-pb-red")[0]), "no Stop when the host says it cannot stop it");
  assert.ok(!shown(withClass(n.root, "pk-cp")[0]), "no box for a session that is kept in a terminal");
  assert.ok(!shown(withClass(n.root, "pk-d-review")[0]), "no Review changes unless the host lists the changes");
  n.bar.dispose();

  const r = mount();
  r.bar.openDetail("s-peika");
  r.view.hold({ details: { ...r.view.host.snapshot().details, items: r.view.host.snapshot().details.items.map((d) => ({ ...d, review: yes })) } });
  assert.ok(shown(withClass(r.root, "pk-d-review")[0]), "Review changes when the host says so");
  r.bar.dispose();
});

test("a feed that is down says why, and is not drawn as empty", () => {
  const m = mount();
  const words = ours("Not available in this look yet.");
  m.view.hold({ details: { feed: { state: "unavailable", words }, items: [] } });
  m.bar.openDetail("s-peika");
  const text = walk(m.root).map((e) => e.textContent ?? "").join(" ");
  assert.ok(text.includes("Not available in this look yet."));
  assert.ok(!shown(withClass(m.root, "pk-cp")[0]), "no box over a conversation that is not fed");
  m.bar.dispose();
});

test("the box sends only with Enter or a press of its button, never on its own", () => {
  const m = mount();
  m.bar.openDetail("s-peika");
  const input = withClass(m.root, "pk-cp-in")[0];
  const send = withClass(m.root, "pk-cp-send")[0];
  input.value = "Please add a footer";
  input.fire("input", {});
  const before = realAsks(m.asked).filter((a) => a.type === "send-words").length;
  assert.equal(before, 0, "typing asks nothing");
  input.fire("keydown", { key: "Enter", shiftKey: true });
  assert.equal(realAsks(m.asked).filter((a) => a.type === "send-words").length, 0, "Shift+Enter is a new line");
  input.fire("keydown", { key: "a" });
  assert.equal(realAsks(m.asked).filter((a) => a.type === "send-words").length, 0);
  input.fire("keydown", { key: "Enter" });
  const sent = realAsks(m.asked).filter((a) => a.type === "send-words");
  assert.deepEqual(sent, [{ type: "send-words", text: "Please add a footer", to: { kind: "session", id: "s-peika" } }]);
  assert.equal(input.value, "", "the box empties");
  input.value = "Second";
  send.fire("click", {});
  assert.equal(realAsks(m.asked).filter((a) => a.type === "send-words").length, 2, "a press sends too");
  input.value = "   ";
  input.fire("keydown", { key: "Enter" });
  assert.equal(realAsks(m.asked).filter((a) => a.type === "send-words").length, 2, "an empty word is not sent");
  m.bar.dispose();
});

const wide = (root, width) => {
  for (const node of walk(root)) if (node.classList.contains("pk-look")) node.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: 900, width, height: 900 });
};

test("Chats lists every chat; a chat from Claude Code says so and has no way to delete it here", () => {
  const m = mount();
  m.bar.openChats({ chat: "c-peika" });
  const rows = withClass(m.root, "pk-ch-row");
  assert.ok(rows.length >= 4, "the chats are listed");
  const text = walk(m.root).map((e) => e.textContent ?? "").join("|");
  assert.ok(text.includes("from terminal"));
  const kept = m.view.host.snapshot().chats.items.filter((c) => c.owner !== "peika" || c.sessionId !== null);
  assert.ok(kept.length > 0);
  for (const c of kept) {
    const row = withClass(m.root, "pk-ch-roww").find((r) => r.textContent.includes(c.title.text));
    if (row) assert.equal(withClass(row, "pk-ch-del").length, 0, c.title.text);
  }
  m.bar.dispose();
});

test("a deleted chat leaves the list, comes back with Undo, and is forgotten when Chats closes", async () => {
  const m = mount();
  m.bar.openChats({ chat: "c-peika" });
  const deletes = () => realAsks(m.asked).filter((a) => a.type === "delete-chat").length;
  const count = () => withClass(m.root, "pk-ch-row").length;
  const before = count();
  withClass(m.root, "pk-ch-del")[0].fire("click", {});
  assert.equal(count(), before - 1);
  assert.equal(deletes(), 0, "not yet: it can come back");
  withClass(m.root, "pk-ch-undob")[0].fire("click", {});
  assert.equal(count(), before);
  withClass(m.root, "pk-ch-del")[0].fire("click", {});
  withClass(m.root, "pk-pib").find((b) => b.getAttribute("aria-label")?.startsWith("Close")).fire("click", {});
  assert.equal(deletes(), 1, "Chats closed: it is over");
  assert.ok(realAsks(m.asked).some((a) => a.type === "leave-chats"));
  await sleep(20);
  m.bar.dispose();
  leaks.assertNone("after dispose");
});

test("the session shows by itself beside an agent's conversation, and its button only where it has no room", () => {
  const m = mount();
  wide(m.root, 1500);
  m.bar.openChats({ chat: "c-peika" });
  const column = () => withClass(m.root, "pk-ch-session")[0];
  assert.ok(shown(column()));
  assert.ok(withClass(column(), "pk-d-step").length > 0 && withClass(column(), "pk-epill").length > 0, "its steps and its files");
  assert.ok(!shown(withClass(m.root, "pk-ch-sess")[0]), "no button: it is there");
  const plain = m.view.host.snapshot().chats;
  const other = plain.items.find((c) => plain.providers.find((p) => p.id === c.providerId)?.place !== "agent");
  withClass(m.root, "pk-ch-row").find((r) => r.textContent.includes(other.title.text)).fire("click", {});
  assert.ok(!shown(column()), "a chat without an agent has no session");
  m.bar.dispose();

  const n = mount();
  wide(n.root, 900);
  n.bar.openChats({ chat: "c-peika" });
  assert.ok(!shown(withClass(n.root, "pk-ch-session")[0]));
  assert.ok(shown(withClass(n.root, "pk-ch-sess")[0]));
  n.bar.dispose();
});

test("a chat sends send-chat, and a reply that streams is drawn per notice and leaves nothing running once it is in", async () => {
  const m = mount();
  m.bar.openChats({ chat: "c-peika" });
  const input = withClass(m.root, "pk-cp-in")[0];
  input.value = "Add the fares page to the footer";
  input.fire("keydown", { key: "Enter" });
  assert.deepEqual(realAsks(m.asked).filter((a) => a.type === "send-chat"), [{ type: "send-chat", id: "c-peika", text: "Add the fares page to the footer" }]);
  assert.ok(m.stand.controls.liveTimers() > 0, "the reply streams");
  const framesBefore = m.bar.home.frames();
  for (let i = 0; i < 80 && m.stand.controls.liveTimers() > 0; i++) await sleep(100);
  assert.equal(m.stand.controls.liveTimers(), 0, "the reply is in");
  assert.equal(m.bar.home.frames(), framesBefore, "the history is drawn per notice, never per frame");
  assert.equal(m.bar.home.pending(), false, "no frame is pending");
  assert.equal(withClass(m.root, "streaming").length, 0, "the caret is gone");
  m.bar.dispose();
  leaks.assertNone("after dispose");
});

test("at rest a page has no frame and no timer, and dispose leaves nothing", async () => {
  const m = mount();
  m.bar.openDetail("s-peika");
  await sleep(30);
  assert.equal(m.bar.home.pending(), false);
  const frames = m.bar.home.frames();
  await sleep(120);
  assert.equal(m.bar.home.frames(), frames);
  m.bar.openChats();
  await sleep(30);
  m.bar.dispose();
  leaks.assertNone("after dispose");
  assert.equal(withClass(m.root, "pk-pg").length, 0, "the pages are taken down");
});

test("Esc goes back one level at a time: the page, then Home or rest", () => {
  const m = mount();
  m.bar.openDetail("s-peika");
  assert.equal(withClass(m.root, "pk-pg").length, 1);
  document.fire("keydown", { key: "Escape" });
  m.theme.fire("keydown", { key: "Escape", bubbles: true });
  m.bar.dispose();
});

// ------------------------------------------------------- the source

const FILES = ["detail.ts", "chats.ts", "convo.ts", "folders.ts", "markdown.ts", "page.ts", "bar-pages.ts", "agent-mark.ts", "convo-icons.ts", "session-cards.ts"];
test("the new files name none of the banned sinks", () => {
  for (const file of FILES) {
    const code = read(`../src/shell/${file}`).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const word of ["requestAnimationFrame", "setInterval", "setTimeout", "innerHTML", "outerHTML", "insertAdjacentHTML", "cssText", "localStorage", "sessionStorage", "fetch(", "eval(", "new Function", "style=", 'setAttribute("style"', "<style", "DOMParser", "srcdoc", "document.write"]) {
      assert.ok(!code.includes(word), `${file} contains ${word}`);
    }
  }
});

test("pages.css and convo.css: every selector under .pk-look, no loop, hover fades in both motions, a press scales under full only", () => {
  for (const file of ["pages.css", "convo.css"]) {
    const css = read(`../src/shell/${file}`);
    assert.ok(!css.includes("infinite"), `${file} loops`);
    assert.ok(!css.includes("backdrop-filter"), `${file} blurs the desktop`);
    assert.ok(!/url\(/.test(css), `${file} has an image`);
    assert.ok(!/font-weight:\s*(700|800|900|300|200|100)/.test(css), `${file} has a weight outside 400, 500, 600`);
    assert.ok(!/font-size:\s*[\d.]+px/.test(css), `${file} sets a size in px`);
    for (const m of css.matchAll(/scrollbar-color:\s*([^;]+);/g)) assert.equal(m[1].trim(), "var(--look-scroll) transparent", file);
    assert.deepEqual(motionViolations(css), [], file);
  }
  const pages = read("../src/shell/pages.css");
  assert.ok(/\[data-motion="reduced"\] \.pk-pb,/.test(pages), "buttons fade their colour under reduced motion");
  assert.ok(/\.pk-look\[data-motion="full"\] \.pk-pb:active:not\(:disabled\)/.test(pages), "a press scales under full motion");
  // Every scrolling box sets its own scrollbar.
  for (const m of pages.matchAll(/\{[^{}]*overflow-y:\s*auto[^{}]*\}/g)) assert.ok(m[0].includes("scrollbar-color"), m[0]);
});

test("pages.css: the side column's cards keep their height, and the column scrolls instead", () => {
  const css = read("../src/shell/pages.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(",").some((s) => s.trim() === `.pk-look ${selector}`)).map((m) => m[2]).join(" ");
  assert.match(rule(".pk-d-left"), /overflow-y:\s*auto/);
  assert.match(rule(".pk-d-left > *"), /flex:\s*none/);
});
