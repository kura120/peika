// Counts the live listeners, timers, intervals and frames of the process, so a
// test can open a view, close it and check that nothing is left.
import assert from "node:assert/strict";

export function watchLeaks() {
  const g = globalThis;
  const names = ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"];
  const had = Object.fromEntries(names.map((n) => [n, Object.hasOwn(g, n)]));
  const orig = Object.fromEntries(names.map((n) => [n, g[n]]));
  const proto = EventTarget.prototype;
  const origAdd = proto.addEventListener;
  const origRemove = proto.removeEventListener;
  const timers = new Set(), intervals = new Set(), frames = new Set(), listeners = [];

  // Node has no animation frames: a timer stands in, the original one so it is not counted twice.
  const rawFrame = orig.requestAnimationFrame ?? ((fn) => orig.setTimeout(() => fn(Date.now()), 16));
  const rawCancel = orig.cancelAnimationFrame ?? ((id) => orig.clearTimeout(id));
  // A one-shot is live until it fires (maybe before start() returns) or is cleared.
  const oneShot = (live, start) => (fn, ...rest) => {
    let fired = false;
    let id;
    id = start((...a) => { fired = true; live.delete(id); return fn(...a); }, ...rest);
    if (!fired) live.add(id);
    return id;
  };
  const stop = (live, real) => (id) => { live.delete(id); return real(id); };
  g.setTimeout = oneShot(timers, orig.setTimeout);
  g.clearTimeout = stop(timers, orig.clearTimeout);
  g.setInterval = (fn, ...rest) => { const id = orig.setInterval(fn, ...rest); intervals.add(id); return id; };
  g.clearInterval = stop(intervals, orig.clearInterval);
  g.requestAnimationFrame = oneShot(frames, rawFrame);
  g.cancelAnimationFrame = stop(frames, rawCancel);

  const same = (r, target, type, handler, capture) =>
    r.target === target && r.type === type && r.handler === handler && r.capture === capture;
  const captureOf = (o) => (typeof o === "boolean" ? o : o?.capture === true);
  proto.addEventListener = function (type, handler, options) {
    const capture = captureOf(options);
    // Signals are Node's own plumbing (the test runner listens on them): not counted.
    if (this instanceof AbortSignal || handler == null || listeners.some((r) => same(r, this, type, handler, capture))) {
      return origAdd.call(this, type, handler, options);
    }
    const record = { target: this, type, handler, capture, actual: handler };
    if (typeof options === "object" && options?.once) {
      // A once listener goes at its firing: a proxy tells us when.
      record.actual = (event) => {
        listeners.splice(listeners.indexOf(record), 1);
        return typeof handler === "function" ? handler.call(this, event) : handler.handleEvent(event);
      };
    }
    listeners.push(record);
    return origAdd.call(this, type, record.actual, options);
  };
  proto.removeEventListener = function (type, handler, options) {
    const capture = captureOf(options);
    const at = listeners.findIndex((r) => same(r, this, type, handler, capture));
    if (at < 0) return origRemove.call(this, type, handler, options);
    const [record] = listeners.splice(at, 1);
    return origRemove.call(this, type, record.actual, options);
  };

  const counts = () => ({ timers: timers.size, intervals: intervals.size, frames: frames.size, listeners: listeners.length });
  return {
    counts,
    assertNone(label = "leaks") {
      const left = Object.entries(counts()).filter(([, n]) => n > 0).map(([kind, n]) => `${n} ${kind}`);
      assert.equal(left.length, 0, `${label}: still alive: ${left.join(", ")}`);
    },
    /** Cancels whatever is still live, so a failed test cannot keep the process alive. */
    clear() {
      for (const id of [...timers]) g.clearTimeout(id);
      for (const id of [...intervals]) g.clearInterval(id);
      for (const id of [...frames]) g.cancelAnimationFrame(id);
      for (const r of [...listeners]) proto.removeEventListener.call(r.target, r.type, r.handler, r.capture);
    },
    restore() {
      for (const n of names) if (had[n]) g[n] = orig[n]; else delete g[n];
      proto.addEventListener = origAdd;
      proto.removeEventListener = origRemove;
    },
  };
}
