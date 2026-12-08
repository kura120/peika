// A click on the island's card while a voice turn is live counts as voice's:
// the kernel may ask for a toast, or refuse (voice never allows). The card goes
// at once; when nothing was sent its request comes back on the card, so no
// request is ever left waiting with no card (src/island/answering.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Answering } from "../src/island/answering.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(ROOT + path, "utf8").replaceAll("\r\n", "\n");

const request = (requestId) => ({ requestId, sessionId: "s", pillId: "integration_claude", tool: "Bash", command: "npm test" });

/** The text from the `{` after `head` to the bracket that closes it, or "". */
function block(text, head) {
  const at = text.indexOf(head);
  if (at < 0) return "";
  const open = text.indexOf("{", at);
  for (let end = open, depth = 0; end < text.length; end++) {
    if (text[end] === "{") depth++;
    else if (text[end] === "}" && --depth === 0) return text.slice(open, end + 1);
  }
  return text.slice(open);
}

test("the check sees what it should (made-up samples)", () => {
  assert.equal(block("a() { b { c } } d", "a("), "{ b { c } }");
  assert.equal(block("nothing", "a("), "");
});

test("an answer the kernel sent leaves the card gone", () => {
  const answering = new Answering();
  answering.begin(request("r1"));
  assert.equal(answering.settle("r1", true), null);
});

test("an answer the kernel did not send (Cancel on its toast, or refused) brings the card back", () => {
  const answering = new Answering();
  const asked = request("r1");
  answering.begin(asked);
  assert.equal(answering.settle("r1", false), asked);
  // Settled once: a second reply brings nothing more back.
  assert.equal(answering.settle("r1", false), null);
});

test("a request the kernel ended meanwhile does not come back", () => {
  const answering = new Answering();
  answering.begin(request("r1"));
  answering.begin(request("r2"));
  answering.ended("r1");
  assert.equal(answering.settle("r1", false), null);
  assert.equal(answering.settle("r2", false)?.requestId, "r2");
  // Ending one the card never sent changes nothing.
  answering.ended("r9");
  assert.equal(answering.settle("r9", false), null);
});

test("the card's Allow, Deny, Always and answers go through it, and the end of a request reaches it", () => {
  const island = read("src/island/island.ts");
  assert.match(block(island, "decide: (d) =>"), /void this\.answeredOnCard\(req, Bridge\.approvalDecision\(req\.requestId, d\)\);\s*this\.closeApproval\(\);/);
  assert.match(block(island, "answer: (answers) =>"), /void this\.answeredOnCard\(req, Bridge\.approvalAnswer\(req\.requestId, answers\)\);\s*this\.closeApproval\(\);/);
  assert.match(
    block(island, "private async answeredOnCard("),
    /^\{\s*this\.answering\.begin\(request\);\s*const back = this\.answering\.settle\(request\.requestId, await sent\);\s*if \(!back\) return;[^]*if \(State\.beginApproval\(back\) === "shown"\) showNextCard\(this, back\);\s*\}$/,
  );
  assert.match(block(read("src/island/hooks.ts"), "function endedApproval("), /island\.approvalEnded\(requestId\);\s*if \(!State\.approvals\.has\(requestId\)\) return;/);
  // A refusal is "nothing sent" too, not only a missing click.
  assert.match(block(read("src/core/bridge.ts"), "async function settled("), /if \(result\.error\.kind === "failed"\) \{\n[^\n]*\n\s*return false;\s*\}\s*return true;\s*\}$/);
});
