// The contract of a session's detail and Chats: what the readers keep and drop,
// the six asks, and the stand-in that serves sample conversations.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createStandIn, readAsk, readChats, readDetails } from "../src/contract/index.ts";
import { sampleChats, sampleDetails } from "../src/contract/sample-chats.ts";
import { MAX_CHATS, MAX_PARTS } from "../src/contract/bounds.ts";

const NOW = 1_700_000_000_000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("the readers keep what is sound and give an area that is down as not available", () => {
  const down = { feed: { state: "unavailable", words: { text: "x", source: "ours" } } };
  assert.equal(readDetails(down).feed.state, "unavailable");
  assert.deepEqual(readDetails(down).items, []);
  assert.equal(readChats(undefined).feed.state, "unavailable");
  const chats = readChats(JSON.parse(JSON.stringify(sampleChats(NOW))));
  assert.equal(chats.feed.state, "live");
  assert.ok(chats.items.length > 0 && chats.items.length <= MAX_CHATS);
  const details = readDetails(JSON.parse(JSON.stringify(sampleDetails(NOW))));
  assert.ok(details.items.every((d) => d.parts.length <= MAX_PARTS));
});

test("the parts of a conversation: unique ids, the newest kept, a model's text as text", () => {
  const parts = Array.from({ length: MAX_PARTS + 10 }, (_, i) => ({ kind: "user", id: `p-${i}`, text: `<b>${i}</b>`, at: i }));
  parts.push({ kind: "user", id: "p-1", text: "again", at: 1 });
  const raw = { feed: { state: "live" }, items: [{ sessionId: "s", folder: "f", branch: "b", model: "m", startedAt: 0, steps: [], touched: [], parts, send: { ok: false, reason: "no" }, review: { ok: false, reason: "no" } }] };
  const read = readDetails(raw).items[0].parts;
  assert.equal(read.length, MAX_PARTS);
  assert.equal(new Set(read.map((p) => p.id)).size, read.length);
  assert.ok(read.some((p) => p.id === `p-${MAX_PARTS + 9}`), "the newest are kept");
  assert.ok(!read.some((p) => p.id === "p-0"), "the oldest go");
  assert.ok(read.find((p) => p.id === "p-30").text.text.startsWith("<b>"), "kept as text, not interpreted");
});

test("the chat asks are read with their fields, and anything else is refused", () => {
  assert.deepEqual(readAsk({ type: "open-chat", id: "c-1" }), { type: "open-chat", id: "c-1" });
  assert.deepEqual(readAsk({ type: "send-chat", id: "c-1", text: "hi" }), { type: "send-chat", id: "c-1", text: "hi" });
  assert.deepEqual(readAsk({ type: "stop-chat", id: "c-1" }), { type: "stop-chat", id: "c-1" });
  assert.deepEqual(readAsk({ type: "choose-folder", id: "c-1" }), { type: "choose-folder", id: "c-1" });
  assert.equal(readAsk({ type: "send-chat", id: "c-1" }), null);
  assert.equal(readAsk({ type: "choose-chat-model", id: "c-1", providerId: "p", modelId: "m", effort: "huge" }), null);
  assert.ok(readAsk({ type: "choose-chat-model", id: "c-1", providerId: "p", modelId: "m", effort: "high", mode: "plan" }));
});

test("the stand-in: a new chat, a message that streams a reply, and Stop", async () => {
  const stand = createStandIn();
  const before = stand.snapshot().chats.items.length;
  assert.equal((await stand.ask({ type: "new-chat" })).ok, true);
  const added = stand.snapshot().chats.items;
  assert.equal(added.length, before + 1);
  const fresh = added.find((c) => c.parts.length === 0);
  assert.ok(fresh);
  assert.equal((await stand.ask({ type: "send-chat", id: fresh.id, text: "A question" })).ok, true);
  const now = stand.snapshot().chats.items.find((c) => c.id === fresh.id);
  assert.equal(now.busy, true);
  assert.equal(now.parts[0].kind, "user");
  assert.equal((await stand.ask({ type: "stop-chat", id: fresh.id })).ok, true);
  await wait(50);
  assert.equal(stand.snapshot().chats.items.find((c) => c.id === fresh.id).busy, false);
  assert.equal(stand.controls.liveTimers(), 0);
});
