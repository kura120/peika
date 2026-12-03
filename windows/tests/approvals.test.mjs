// The queue of waiting permission requests (src/core/approvals.ts), as
// ApprovalQueueTests.swift tests the Mac's.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as approvals from "../src/core/approvals.ts";

const { ApprovalQueue, MAX_PENDING } = approvals;

const entry = (requestId, extra = {}) => ({
  requestId,
  sessionId: "s1",
  pillId: "integration_claude",
  tool: "Bash",
  ...extra,
});

const ids = (list) => list.map((e) => e.requestId);

test("the oldest request is the head, and the others wait in order", () => {
  const q = new ApprovalQueue();
  assert.equal(q.head, null);
  assert.equal(q.enqueue(entry("a")), true);
  assert.equal(q.enqueue(entry("b")), true);
  assert.equal(q.enqueue(entry("c")), true);
  assert.equal(q.head.requestId, "a");
  assert.equal(q.count, 3);
  assert.deepEqual(ids(q.all), ["a", "b", "c"]);
});

test("removing one leaves the others in their order", () => {
  const q = new ApprovalQueue();
  for (const id of ["a", "b", "c"]) q.enqueue(entry(id));
  assert.equal(q.remove("b").requestId, "b");
  assert.deepEqual(ids(q.all), ["a", "c"]);
  assert.equal(q.remove("b"), null);
  q.remove("a");
  assert.equal(q.head.requestId, "c");
});

test("past the bound the newest is refused, and the queue is unchanged", () => {
  const q = new ApprovalQueue();
  assert.equal(MAX_PENDING, 5);
  for (let i = 0; i < MAX_PENDING; i++) assert.equal(q.enqueue(entry(`r${i}`)), true);
  assert.equal(q.enqueue(entry("late")), false);
  assert.equal(q.count, MAX_PENDING);
  assert.equal(q.has("late"), false);
  q.remove("r0");
  assert.equal(q.enqueue(entry("late")), true);
});

test("the queue decides nothing: no clock, no matcher, no relay", () => {
  // What makes a request moot and when it ran out are the kernel's
  // (src-tauri/src/kernel/decisions.rs); the island only draws.
  const q = new ApprovalQueue();
  for (const gone of ["resolvedBy", "expired", "nextDeadline"]) assert.equal(q[gone], undefined, gone);
  assert.deepEqual(Object.keys(approvals).sort(), ["ApprovalQueue", "MAX_PENDING"]);
});
