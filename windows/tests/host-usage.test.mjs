// Plan use in the Plain theme's host: Claude's numbers as Rust keeps them, and Codex asked only when Home opens.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readIsland } from "../src/contract/index.ts";
import { createHost } from "../src/host/host.ts";
import { hostUsage, metersOf } from "../src/host/usage.ts";
import { claudeNumbers, codexNumbers } from "../src/plain-usage.ts";
import { parseClaudeUsageText } from "../src/core/plan.ts";
import { planOf } from "../src/shell/bar-home-model.ts";

const settle = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r));
};

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const IN_AN_HOUR = NOW / 1000 + 3600;
const IN_A_DAY = NOW / 1000 + 86_400;

const claudeSaved = (five = 42.6, week = 10) => ({
  updatedAt: NOW,
  rateLimits: { five_hour: { used_percentage: five, resets_at: IN_AN_HOUR }, seven_day: { used_percentage: week, resets_at: IN_A_DAY } },
});

const codexResult = { rateLimits: { primary: { usedPercent: 80, resetsAt: IN_AN_HOUR, windowDurationMins: 300 }, secondary: { usedPercent: 5, resetsAt: IN_A_DAY } } };

const facts = (meters) => meters.map((m) => [m.id, m.label.text, m.window, m.usedPercent, m.resetsAt]);

const claudeMeters = (saved, now) => metersOf("claude", "Claude", claudeNumbers(saved), now);

test("Claude's kept numbers become two meters in whole percent and milliseconds", () => {
  assert.deepEqual(facts(claudeMeters(claudeSaved(), NOW)), [
    ["claude-five-hours", "Claude, five hours", "five-hours", 43, IN_AN_HOUR * 1000],
    ["claude-week", "Claude, week", "week", 10, IN_A_DAY * 1000],
  ]);
});

test("a window that has reset reads zero with no reset time", () => {
  const [five, week] = claudeMeters(claudeSaved(), NOW + 2 * 3_600_000);
  assert.deepEqual([five.usedPercent, five.resetsAt], [0, null]);
  assert.deepEqual([week.usedPercent, week.resetsAt], [10, IN_A_DAY * 1000]);
});

test("nothing kept, or nonsense, is no meter", () => {
  for (const saved of [null, undefined, 3, {}, { rateLimits: "x", updatedAt: NOW }, { rateLimits: { five_hour: { used_percentage: "9" } }, updatedAt: NOW }]) {
    assert.deepEqual(claudeMeters(saved, NOW), []);
  }
  assert.equal(codexNumbers(null, NOW), null);
  assert.deepEqual(metersOf("codex", "Codex", null, NOW), []);
});

const fakeUsage = ({ claude = null, codex = codexNumbers(codexResult, NOW) } = {}) => {
  const f = { claude, codex, asked: 0, follow: null, opened: null, stops: 0, usageText: null, usageAsked: 0 };
  f.port = {
    claude: async () => f.claude,
    claudeAsk: async () => ((f.usageAsked += 1), f.usageText),
    follow: async (h) => ((f.follow = h), () => ((f.stops += 1), (f.follow = null))),
    codex: async () => ((f.asked += 1), f.codex),
    opened: (h) => ((f.opened = h), () => (f.opened = null)),
  };
  return f;
};

const ON = { showPlanInNotch: true, showCodexPlanInNotch: true };

test("with both switches off nothing is read or asked, and the words say where to turn it on", async () => {
  const f = fakeUsage({ claude: claudeNumbers(claudeSaved()) });
  const usage = hostUsage(f.port, () => NOW, () => undefined);
  usage.settingsChanged({ showPlanInNotch: false, showCodexPlanInNotch: false });
  f.opened?.();
  await settle();
  assert.equal(usage.state().feed.state, "unavailable");
  assert.match(usage.state().feed.words.text, /Settings/);
  assert.equal(f.asked, 0);
  assert.equal(f.follow, null);
  usage.dispose();
});

test("Claude's numbers are read at once and followed; nothing known says so in words", async () => {
  const f = fakeUsage();
  const told = [];
  const usage = hostUsage(f.port, () => NOW, (s) => told.push(s));
  usage.settingsChanged({ showPlanInNotch: true, showCodexPlanInNotch: false });
  await settle();
  assert.equal(usage.state().feed.state, "unavailable");
  assert.match(usage.state().feed.words.text, /Claude plan/);
  f.follow(claudeNumbers(claudeSaved(71, 3)));
  assert.equal(usage.state().feed.state, "live");
  assert.equal(usage.state().meters[0].usedPercent, 71);
  for (const s of told) assert.deepEqual(readIsland({ usage: s }).usage, s);
  usage.settingsChanged({ showPlanInNotch: false, showCodexPlanInNotch: false });
  assert.equal(usage.state().meters.length, 0);
  assert.equal(f.stops, 1);
  usage.dispose();
});

test("an event that comes before the first read is not overwritten by it", async () => {
  const f = fakeUsage({ claude: claudeNumbers(claudeSaved(10, 1)) });
  let answer;
  f.port.claude = () => new Promise((r) => (answer = r));
  const usage = hostUsage(f.port, () => NOW, () => undefined);
  usage.settingsChanged(ON);
  await settle();
  f.follow(claudeNumbers(claudeSaved(55, 1)));
  answer(claudeNumbers(claudeSaved(10, 1)));
  await settle();
  assert.equal(usage.state().meters[0].usedPercent, 55);
  usage.dispose();
});

test("Codex is asked only when Home opens, once at a time, and not again within a minute", async () => {
  const f = fakeUsage();
  let clock = NOW;
  let answer;
  f.port.codex = () => ((f.asked += 1), new Promise((r) => (answer = r)));
  const usage = hostUsage(f.port, () => clock, () => undefined);
  usage.settingsChanged({ showPlanInNotch: false, showCodexPlanInNotch: true });
  await settle();
  assert.equal(f.asked, 0);
  f.opened();
  f.opened();
  assert.equal(f.asked, 1);
  answer(codexNumbers(codexResult, NOW));
  await settle();
  assert.deepEqual(usage.state().meters.map((m) => m.id), ["codex-five-hours", "codex-week"]);
  f.opened();
  assert.equal(f.asked, 1);
  clock += 60_000;
  f.opened();
  assert.equal(f.asked, 2);
  // No answer keeps the last numbers.
  answer(null);
  await settle();
  assert.equal(usage.state().meters.length, 2);
  usage.dispose();
});

test("Codex switched off drops its numbers, a late answer too", async () => {
  const f = fakeUsage();
  let answer;
  f.port.codex = () => new Promise((r) => (answer = r));
  const usage = hostUsage(f.port, () => NOW, () => undefined);
  usage.settingsChanged({ showCodexPlanInNotch: true });
  f.opened();
  usage.settingsChanged({ showCodexPlanInNotch: false });
  answer(codexNumbers(codexResult, NOW));
  await settle();
  assert.equal(usage.state().meters.length, 0);
  usage.dispose();
});

test("the host feeds Home's card with the meter nearest its limit", async () => {
  const f = fakeUsage({ claude: claudeNumbers(claudeSaved()) });
  const settings = { ...ON, plain: { quiet: false, mode: "follow", motion: "follow", look: "", bar: {} } };
  const port = {
    sessions: async () => null,
    requests: async () => null,
    follow: async () => () => undefined,
    settings: { read: async () => settings, save: async () => undefined },
    usage: f.port,
  };
  const host = createHost(port, { now: () => NOW });
  await host.ready();
  await settle();
  f.opened();
  await settle();
  assert.deepEqual(planOf(host.snapshot()), { percent: 80, resetsAt: IN_AN_HOUR * 1000 });
  host.dispose();
  assert.equal(f.follow, null);
  assert.equal(f.opened, null);
});

const CLAUDE_WAITS = "Koro has not read your Claude plan usage yet.";
const CLAUDE_FAILED = "Koro could not read your plan usage. Check that Claude Code is installed and signed in.";

test("with nothing known the card says what to do, in the words the page gives it", () => {
  const saysWith = (port) => {
    const usage = hostUsage(port, () => NOW, () => {});
    usage.settingsChanged({ showPlanInNotch: true });
    const said = usage.state().feed.words.text;
    usage.dispose();
    return said;
  };
  assert.equal(saysWith(fakeUsage().port), CLAUDE_WAITS);
  assert.equal(saysWith({ ...fakeUsage().port, words: () => ({ off: "a", claude: "Envoie un message.", claudeFailed: "f", codex: "c" }) }), "Envoie un message.");
});

test("the card's waiting words are in every language, and they wrap instead of being cut off", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  const { strings } = JSON.parse(read("src/i18n/extra.json"));
  const keys = [...read("src/plain-usage.ts").matchAll(/\bt\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(keys.length, 4);
  assert.ok(keys.includes(CLAUDE_WAITS));
  assert.ok(keys.includes(CLAUDE_FAILED));
  for (const key of keys) assert.deepEqual(Object.keys(strings[key] ?? {}).sort(), ["ar", "bn", "es", "fr", "hi", "id", "pt-BR", "ru", "zh-Hans"], key);
  const css = read("src/shell/bar-home.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(",").some((s) => s.trim().replace(/\s+/g, " ") === selector)).map((m) => m[2]).join(" ");
  for (const state of ["empty", "down"]) {
    assert.match(rule(`.pk-look .pk-hc-plan[data-state="${state}"] .pk-hc-note`), /white-space:\s*normal/);
    assert.match(rule(`.pk-look .pk-hc-plan[data-state="${state}"] .pk-hc-hd`), /height:\s*auto/);
  }
});

// What `claude -p "/usage"` printed on 2026-12-22 (Claude Code 2.1.355), in New York's local time.
const SAMPLE = [
  "Current session: 3% used \u00b7 11m of 5h \u00b7 resets Dec 22, 11:30am (America/New_York)",
  "Current week (all models): 7% used \u00b7 day 6 of 7 \u00b7 resets Dec 23, 12pm (America/New_York)",
].join("\n");
const at = (month, day, hour, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute).getTime();
const MORNING = at(12, 22, 6, 41);

test("the two lines of /usage become the two windows, with reset times in local time", () => {
  assert.deepEqual(parseClaudeUsageText(SAMPLE, MORNING), {
    updatedAt: MORNING,
    fiveHour: { usedPct: 3, resetsAt: at(12, 22, 11, 30) },
    sevenDay: { usedPct: 7, resetsAt: at(12, 23, 12) },
  });
});

test("odd wordings: a time alone, noon and midnight, a new year, decimals, one line, model lines", () => {
  const read = (text, now = MORNING) => parseClaudeUsageText(text, now);
  assert.equal(read("Current session: 40% used, resets 11:30am").fiveHour.resetsAt, at(12, 22, 11, 30));
  assert.equal(read("Current session: 40% used - resets 1am", at(12, 22, 22)).fiveHour.resetsAt, at(12, 23, 1));
  assert.equal(read("current session:  40.5% used  resets at 12am", at(12, 22, 23)).fiveHour.resetsAt, at(12, 23, 0));
  assert.equal(read("Current week: 9% used \u00b7 resets Jan 2 at 12pm", at(12, 29, 9)).sevenDay.resetsAt, at(1, 2, 12, 0, 2027));
  const models = "Current week (Sonnet only): 88% used\nCurrent week (all models): 9% used\n";
  assert.deepEqual(read(models), { updatedAt: MORNING, sevenDay: { usedPct: 9, resetsAt: null } });
  assert.equal(read("Current week (Opus): 88% used"), null);
  assert.equal(read("Current session: 140% used").fiveHour.usedPct, 100);
});

test("a reset time that cannot be right is left out, and the percentage stays", () => {
  for (const when of ["soon", "Smarch 3, 1pm", "13:00pm", "Jun 1, 1pm", "in 2 hours"]) {
    assert.deepEqual(parseClaudeUsageText(`Current session: 5% used \u00b7 resets ${when}`, MORNING).fiveHour, { usedPct: 5, resetsAt: null }, when);
  }
});

test("anything else is no number at all", () => {
  for (const text of ["", "Unknown command: /usage", "Current session: 3% left", "Current session: used", "Current session: 900% used", "You are not signed in.\n12% used", null, 7]) {
    assert.equal(parseClaudeUsageText(text, MORNING), null, String(text));
  }
});

const CLAUDE_ON = { showPlanInNotch: true, showCodexPlanInNotch: false };

test("Claude is asked only when Home opens, once at a time, and not again within five minutes", async () => {
  const f = fakeUsage();
  let clock = NOW;
  let answer;
  f.port.claudeAsk = () => ((f.usageAsked += 1), new Promise((r) => (answer = r)));
  const usage = hostUsage(f.port, () => clock, () => undefined);
  usage.settingsChanged(CLAUDE_ON);
  await settle();
  assert.equal(f.usageAsked, 0);
  f.opened();
  f.opened();
  assert.equal(f.usageAsked, 1);
  answer({ updatedAt: clock, fiveHour: { usedPct: 3, resetsAt: null } });
  await settle();
  assert.deepEqual(facts(usage.state().meters), [["claude-five-hours", "Claude, five hours", "five-hours", 3, null]]);
  clock += 5 * 60_000 - 1;
  f.opened();
  assert.equal(f.usageAsked, 1);
  clock += 1;
  f.opened();
  assert.equal(f.usageAsked, 2);
  // A failure keeps the last numbers.
  answer("failed");
  await settle();
  assert.equal(usage.state().meters[0].usedPercent, 3);
  usage.dispose();
});

test("with no number, a failure says to check Claude Code, and an ask not made does not", async () => {
  const f = fakeUsage();
  let clock = NOW;
  const usage = hostUsage(f.port, () => clock, () => undefined);
  usage.settingsChanged(CLAUDE_ON);
  f.opened();
  await settle();
  assert.equal(usage.state().feed.words.text, CLAUDE_WAITS);
  // Not asked (Koro paused): the next opening may try again at once.
  f.usageText = "failed";
  f.opened();
  await settle();
  assert.equal(f.usageAsked, 2);
  assert.equal(usage.state().feed.words.text, CLAUDE_FAILED);
  usage.dispose();
});

test("the newest numbers win, from the status line or from /usage", async () => {
  const f = fakeUsage();
  let clock = NOW;
  const usage = hostUsage(f.port, () => clock, () => undefined);
  usage.settingsChanged(CLAUDE_ON);
  await settle();
  f.usageText = { updatedAt: NOW, fiveHour: { usedPct: 20, resetsAt: null } };
  f.opened();
  await settle();
  f.follow(claudeNumbers({ ...claudeSaved(90, 1), updatedAt: NOW - 1000 }));
  assert.equal(usage.state().meters[0].usedPercent, 20);
  f.follow(claudeNumbers({ ...claudeSaved(30, 1), updatedAt: NOW + 1000 }));
  assert.equal(usage.state().meters[0].usedPercent, 30);
  usage.dispose();
});

test("Claude switched off is not asked, and a late answer is dropped", async () => {
  const f = fakeUsage();
  let answer;
  f.port.claudeAsk = () => ((f.usageAsked += 1), new Promise((r) => (answer = r)));
  const usage = hostUsage(f.port, () => NOW, () => undefined);
  usage.settingsChanged(CLAUDE_ON);
  f.opened();
  usage.settingsChanged({ showPlanInNotch: false, showCodexPlanInNotch: false });
  answer({ updatedAt: NOW, fiveHour: { usedPct: 3, resetsAt: null } });
  await settle();
  f.opened();
  assert.equal(f.usageAsked, 1);
  assert.equal(usage.state().meters.length, 0);
  usage.dispose();
});
