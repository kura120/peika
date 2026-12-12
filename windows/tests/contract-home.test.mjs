// Home's one new ask, `show-request`: it names a request or a question and
// brings Peika's own window forward on it. It answers nothing. Plain Node.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createStandIn, readAsk } from "../src/contract/index.ts";

test("show-request carries one id and nothing else", () => {
  assert.deepEqual(readAsk({ type: "show-request", id: "r-1", choiceIds: ["x"], text: "yes" }), { type: "show-request", id: "r-1" });
  assert.equal(readAsk({ type: "show-request" }), null);
  assert.equal(readAsk({ type: "show-request", id: 5 }), null);
});

test("the stand-in shows a request or a question that waits, and refuses an id that does not", async () => {
  const stand = createStandIn();
  const snap = stand.snapshot();
  assert.deepEqual(await stand.ask({ type: "show-request", id: snap.requests[0].id }), { ok: true });
  if (snap.questions.questions[0]) assert.deepEqual(await stand.ask({ type: "show-request", id: snap.questions.questions[0].id }), { ok: true });
  const none = await stand.ask({ type: "show-request", id: "nope" });
  assert.equal(none.ok, false);
  assert.deepEqual(stand.snapshot().requests, snap.requests, "nothing was answered");
});
