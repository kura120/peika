// Voice with no island under it (src/voice/runtime.ts): the whole life of a
// command, over a made-up theme that only answers the three ports
// (src/voice/ports.ts). And the rule that keeps it so: nothing voice loads
// comes from a theme.

import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { calls, sent } from "./tauri.mjs";
import { DEFAULT_SETTINGS, State } from "../src/core/state.ts";
import { ASK_WAITS_MS, VoiceRuntime } from "../src/voice/runtime.ts";
import { VOICE_PATIENCE_MS } from "../src/voice/listen.ts";

/** Lets every promise already on its way settle. */
const settled = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((next) => setImmediate(next));
};

/** A theme with one view open, "desk", which voice's two faces come over. */
function theme() {
  const at = { face: null, view: "desk", open: true };
  const log = [];
  const page = { now: { text: "", question: "" }, result: null, following: false, ears: false, words: false, level: null, paused: false, waiting: null, draws: 0 };
  let runtime;
  const leave = () => {
    if (at.face === null) return;
    at.face = null;
    runtime.left();
  };
  const ports = {
    show: {
      listening: () => at.face !== null,
      face: () => at.face,
      wake: () => {
        at.face = "listening";
        log.push("wake");
      },
      listen: () => {
        at.face = "listening";
        log.push("listen");
      },
      result: (result) => {
        at.face = "result";
        page.result = result;
        log.push(`result: ${result.outcome}`);
      },
      close: () => {
        if (at.face !== null) log.push("close");
        leave();
      },
      peek: () => log.push("peek"),
      place: () => ({ view: at.view, open: at.open }),
      resume: () => "last",
      placeOf: (name) => `the ${name}`,
      nameOf: (place) => place.replace("the ", ""),
      free: () => !page.paused && page.waiting === null,
      view: (place) => {
        leave();
        at.view = place;
        log.push(`view: ${place}`);
      },
      waiting: () => page.waiting,
      webAnswer: () => log.push("web answer"),
      screen: (place) => ({ view: place, subjects: [] }),
    },
    ask: {
      sessions: () => [],
      openSession: () => false,
      sessionOutput: () => [],
      services: () => [],
      serviceInfo: () => [],
      permission: () => (page.waiting === null ? null : { agent: "An agent", request: "Bash: npm test" }),
      agentQuestion: () => null,
      declinePermission: () => false,
      answerAgentQuestion: () => false,
      paused: () => page.paused,
      chat: () => ({ busy: false, draft: "", conversationId: null, messages: 0 }),
      prefillChat: () => true,
      sendChat: () => false,
      stopChat: () => false,
      newChat: () => false,
      openChat: async () => false,
      desktop: () => ({ supported: false, controller: { phase: "home", flyOutOrHome: async () => {}, flyHome: async () => {} } }),
    },
    tell: {
      now: (voice) => {
        page.now = voice;
      },
      draw: () => {
        page.draws += 1;
      },
      following: (on) => {
        page.following = on;
      },
      ears: (on) => {
        page.ears = on;
      },
      words: (some) => {
        page.words = some;
      },
      level: (level) => {
        page.level = level;
      },
      asked: (up) => log.push(up ? "question up" : "question down"),
      settingsChanged: () => {},
      paused: (on) => {
        page.paused = on;
      },
      outfit: () => {},
    },
  };
  runtime = new VoiceRuntime(ports);
  return { runtime, at, log, page, leave };
}

/** Puts an answer in the place of the three tiers, which have their own tests. */
function hears(runtime, answer) {
  const said = [];
  runtime.turns.hear = async (sentence, how) => {
    said.push([sentence, how.wake]);
    return await answer(how, sentence);
  };
  return said;
}

const done = (message, more = {}) => ({ taken: true, rest: false, result: { outcome: "success", message }, ...more });

beforeEach(() => {
  calls.length = 0;
  State.settings = structuredClone(DEFAULT_SETTINGS);
});

test("a command, from the wake phrase to its result, and back to where the page was", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { runtime, at, log, page } = theme();
  const said = hears(runtime, (how) => {
    how.taken();
    how.waiting("Looking");
    assert.equal(page.now.thinking, true);
    assert.equal(page.now.working, "Looking");
    return done("It is done.");
  });
  runtime.voiceWoke();
  assert.equal(at.face, "listening");
  runtime.voiceHeard("what", false);
  assert.equal(page.now.text, "what");
  assert.equal(page.words, true);
  assert.equal(said.length, 0, "words so far are not acted on");
  runtime.voiceHeard("what is the time", true);
  await settled();
  assert.deepEqual(said, [["what is the time", true]]);
  assert.deepEqual(log, ["wake", "result: success"]);
  assert.equal(page.now.thinking, false);
  assert.equal(page.result.message, "It is done.");
  t.mock.timers.tick(2000);
  assert.equal(at.face, null);
  assert.equal(at.view, "desk");
  assert.equal(sent("voice_cancel").length, 1, "Rust is told nobody waits for a command any more");
});

test("the real tiers run over it: with no model server chosen, the card says so", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { runtime, page } = theme();
  runtime.voiceWoke();
  runtime.voiceHeard("tell me something about whales", true);
  await settled();
  assert.deepEqual(page.result, { outcome: "failure", message: "Voice needs a model server. Choose one in Settings." });
});

test("a paused Peika does not come up", () => {
  const { runtime, at, page } = theme();
  page.paused = true;
  runtime.voiceWoke();
  assert.equal(at.face, null);
  assert.equal(sent("voice_cancel").length, 1);
  const said = hears(runtime, () => done("no"));
  runtime.voiceAgain("and this");
  assert.equal(said.length, 0);
});

test("a view a turn asks for comes up when the turn ends, in place of the result", async () => {
  const { runtime, log, page } = theme();
  hears(runtime, async (how) => {
    how.taken();
    const came = await runtime.registry.execute({ name: "show_view", arguments: { view: "chat" } }, { origin: "local", ask: async () => ({ kind: "dropped" }), working: () => {} });
    assert.equal(came.status, "done");
    assert.deepEqual(log, ["wake"], "not while it runs");
    return done("Here is the chat.");
  });
  runtime.voiceWoke();
  runtime.voiceHeard("open the chat", true);
  await settled();
  assert.deepEqual(log, ["wake", "view: the chat"]);
  assert.equal(page.result, null);
});

test("what is on screen is the view voice came over, not voice's own", async () => {
  const { runtime, at } = theme();
  at.view = "mail";
  assert.equal((await runtime.registry.snapshot()).screen.view, "mail");
  runtime.voiceWoke();
  at.view = "voice's own";
  assert.equal((await runtime.registry.snapshot()).screen.view, "mail");
});

test("an answer that takes too long is said so, and what comes later is for nobody", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { runtime, log, page } = theme();
  let answer;
  hears(runtime, (how) => {
    how.taken();
    return new Promise((ok) => {
      answer = ok;
    });
  });
  runtime.voiceWoke();
  runtime.voiceHeard("what is the weather", true);
  await settled();
  t.mock.timers.tick(VOICE_PATIENCE_MS);
  assert.equal(page.result.outcome, "failure");
  answer(done("Sunny."));
  await settled();
  assert.deepEqual(log, ["wake", "result: failure"]);
});

test("a question goes up, waits for the user and not for the clock, and its click goes on with the turn", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { runtime, log, page } = theme();
  const ask = { kind: "choice", question: "Which one?", options: [{ id: "a", label: "One" }, { id: "b", label: "Two" }] };
  let answered;
  hears(runtime, async (how) => {
    how.taken();
    answered = await runtime.turns.askUser(ask);
    return done("Two, then.");
  });
  runtime.voiceWoke();
  runtime.voiceHeard("open it", true);
  await settled();
  assert.equal(page.now.question, "Which one?");
  assert.equal(sent("voice_talk").length, 1, "its answer is listened for");
  t.mock.timers.tick(VOICE_PATIENCE_MS * 2);
  assert.equal(page.result, null);
  runtime.voiceAskKey("2");
  await settled();
  assert.deepEqual(answered, { kind: "choice", id: "b" });
  assert.deepEqual(log, ["wake", "question up", "question down", "result: success"]);
});

test("a question nobody answers is dropped, and so is one whose view was left", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ask = { kind: "confirm", question: "Sure?" };
  for (const end of [({ runtime: _ }) => t.mock.timers.tick(ASK_WAITS_MS), ({ leave }) => leave()]) {
    const made = theme();
    let answered;
    hears(made.runtime, async (how) => {
      how.taken();
      answered = await made.runtime.turns.askUser(ask);
      return done("ok");
    });
    made.runtime.voiceWoke();
    made.runtime.voiceHeard("do it", true);
    await settled();
    end(made);
    await settled();
    assert.deepEqual(answered, { kind: "dropped" });
  }
});

test("a sentence without the wake phrase shows nothing unless it was for Peika", async () => {
  const { runtime, log, page } = theme();
  runtime.voiceFollowing(true);
  assert.equal(page.ears, true);
  assert.deepEqual(log, ["peek"]);
  hears(runtime, () => ({ taken: false, rest: false, result: null }));
  runtime.voiceAgain("pass me the salt");
  await settled();
  assert.deepEqual(log, ["peek"]);
  hears(runtime, (how) => {
    how.taken();
    return done("Skipped.");
  });
  runtime.voiceAgain("and the next one");
  await settled();
  assert.deepEqual(log, ["peek", "wake", "result: success"]);
  assert.equal(sent("voice_followed").length, 1);
});

test("a voice in that time that was no sentence closes the view it opened", () => {
  const { runtime, at, page } = theme();
  runtime.voiceFollowing(true);
  runtime.voiceHearing();
  assert.equal(at.face, "listening");
  runtime.voiceFollowing(false);
  assert.equal(at.face, null);
  assert.equal(page.ears, false);
});

test("a request that waits is put in front, answered by nobody", async () => {
  const { runtime, log, page } = theme();
  page.waiting = "request";
  const context = { origin: "local", ask: async () => ({ kind: "dropped" }), working: () => {} };
  await runtime.registry.execute({ name: "approve_permission_request", arguments: {} }, context);
  assert.deepEqual(log, ["view: request"]);
  for (const name of ["approval_decision", "approval_answer", "approval_decline"]) assert.equal(sent(name).length, 0, name);
});

test("at rest nothing of it runs: no timer, no call", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const set = t.mock.method(globalThis, "setTimeout");
  const { runtime } = theme();
  await settled();
  runtime.voiceLevel(7);
  assert.equal(set.mock.callCount(), 0);
});

// ── It stands on its own ──────────────────────────────────────────────────────

test("nothing voice loads comes from a theme", () => {
  const src = resolve(fileURLToPath(import.meta.url), "..", "..", "src");
  const seen = new Set();
  const load = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const [line, from] of text.matchAll(/^(?:import|export)\b[^;]*?from "(\.[^"]+)";/gm)) {
      if (/^(?:import|export) type\b/.test(line)) continue;
      const path = resolve(dirname(file), from);
      const next = [path, `${path}.ts`].find((p) => /\.ts$/.test(p) && existsSync(p));
      if (next) load(next);
    }
  };
  load(resolve(src, "voice", "runtime.ts"));
  const names = [...seen].map((file) => relative(src, file).split(sep).join("/"));
  assert.ok(names.length > 30 && names.includes("voice/turn.ts") && names.includes("capabilities/index.ts"), `${names.length} files read`);
  assert.deepEqual(names.filter((name) => /^(?:island|views|shell|host)\//.test(name)), []);
});
