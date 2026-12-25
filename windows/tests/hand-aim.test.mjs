// The hand as numbers (src/shell/hand-aim.ts): the pose that takes control, a
// pinch, a pointer that stays while the fingers close, and two hands.

import { test } from "node:test";
import assert from "node:assert/strict";

const { readHand, watchHands, joint } = await import("../src/shell/hand-aim.ts");
const RATIO = 4 / 3;
const STEP = 33;

/** A hand of 21 points: its palm at (x, y) in the picture, `size` high, the fingers as asked. */
function hand({ x = 0.5, y = 0.6, size = 0.2, pinched = false, curled = true, side = "Right" } = {}) {
  const at = (dx, dy) => ({ x: x + (dx * size) / RATIO, y: y + dy * size, z: 0 });
  const p = [at(0, 0.5), at(-0.25, 0.35), at(-0.42, 0.1), at(-0.5, -0.15), pinched ? at(-0.35, -0.72) : at(-0.75, -0.35)];
  p.push(at(-0.25, -0.45), at(-0.3, -0.7), at(-0.33, -0.76), pinched ? at(-0.33, -0.74) : at(-0.35, -1.15));
  for (const dx of [0, 0.2, 0.38]) {
    const straight = [at(dx, -0.5), at(dx, -0.8), at(dx, -1), at(dx, -1.2)];
    const bent = [at(dx, -0.5), at(dx, -0.8), at(dx, -0.6), at(dx, -0.4)];
    p.push(...(curled ? bent : straight));
  }
  return { points: p, side };
}
/** Shows `hands(t)` for `ms`, and returns the last answer. */
function run(watch, from, ms, hands) {
  let last;
  for (let t = from; t <= from + ms; t += STEP) last = watch.update(hands(t), RATIO, t);
  return last;
}

test("only the pose takes control, after it is held a moment; an open hand never does", () => {
  const watch = watchHands();
  assert.equal(run(watch, 0, 1500, () => [hand({ curled: false })]).lead, null, "an open hand");
  assert.equal(run(watch, 1600, 150, () => [hand()]).lead, null, "not yet");
  const now = run(watch, 1800, 400, () => [hand()]);
  assert.ok(now.lead, "held");
  assert.ok(run(watch, 2300, 700, () => [hand({ curled: false })]).lead === null, "opened, it lets go");
});

test("a pinch closes and opens, and neither a pinch before control nor a doubtful one counts", () => {
  const watch = watchHands();
  assert.equal(run(watch, 0, 1000, () => [hand({ pinched: true })]).lead, null, "already pinched is not the pose");
  run(watch, 1100, 600, () => [hand()]);
  assert.equal(run(watch, 1800, 200, () => [hand({ pinched: true })]).lead.move.pinch, true);
  assert.equal(run(watch, 2100, 200, () => [hand()]).lead.move.pinch, false);
});

test("closing the fingers does not move the pointer, and moving the palm does", () => {
  const one = readHand();
  let t = 0;
  let open;
  for (; t < 600; t += STEP) open = one.read(hand().points, RATIO, t, t > 400);
  let shut;
  for (; t < 1200; t += STEP) shut = one.read(hand({ pinched: true }).points, RATIO, t, true);
  assert.ok(shut.pinch);
  assert.ok(Math.hypot(shut.x - open.x, shut.y - open.y) < 0.01, "the pointer stays");
  let moved;
  for (; t < 2400; t += STEP) moved = one.read(hand({ x: 0.4, pinched: true }).points, RATIO, t, true);
  assert.ok(moved.x - shut.x > 0.1, "mirrored: a hand going left in the picture goes right");
});

test("pulling back grows `pulled`, pushing in takes it down again", () => {
  const one = readHand();
  let t = 0;
  const show = (size) => {
    let last;
    for (const end = t + 900; t < end; t += STEP) last = one.read(hand({ size }).points, RATIO, t, t > 400);
    return last.pulled;
  };
  assert.ok(Math.abs(show(0.2)) < 0.02);
  const out = show(0.13);
  assert.ok(out > 0.35, String(out));
  assert.ok(show(0.2) < 0.05);
});

test("two hands are both seen and one leads; laid over each other neither does", () => {
  const watch = watchHands();
  const left = () => hand({ x: 0.2, side: "Left", curled: false });
  const now = run(watch, 0, 800, () => [left(), hand({ x: 0.75 })]);
  assert.equal(now.tracks.length, 2);
  assert.equal(now.lead?.side, "Right");
  const crossed = run(watch, 900, 600, () => [hand({ x: 0.5, side: "Left", curled: false }), hand({ x: 0.52 })]);
  assert.equal(crossed.lead, null);
});

test("a joint the model did not give is a point, not a crash", () => {
  assert.deepEqual(joint([], 8), { x: 0, y: 0, z: 0 });
});
