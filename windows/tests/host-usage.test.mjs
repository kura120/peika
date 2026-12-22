// Plan use in the Plain theme's host: Claude's numbers as Rust keeps them, and Codex asked only when Home opens.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readIsland } from "../src/contract/index.ts";
import { createHost } from "../src/host/host.ts";
import { hostUsage, metersOf } from "../src/host/usage.ts";
import { claudeNumbers, codexNumbers } from "../src/plain-usage.ts";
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
  const f = { claude, codex, asked: 0, follow: null, opened: null, stops: 0 };
  f.port = {
    claude: async () => f.claude,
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
  assert.match(usage.state().feed.words.text, /Claude Code/);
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

const CLAUDE_WAITS = "Send a message in Claude Code in a terminal and the number appears here. The desktop app does not send it.";

test("with nothing known the card says what to do, in the words the page gives it", () => {
  const saysWith = (port) => {
    const usage = hostUsage(port, () => NOW, () => {});
    usage.settingsChanged({ showPlanInNotch: true });
    const said = usage.state().feed.words.text;
    usage.dispose();
    return said;
  };
  assert.equal(saysWith(fakeUsage().port), CLAUDE_WAITS);
  assert.equal(saysWith({ ...fakeUsage().port, words: () => ({ off: "a", claude: "Envoie un message.", codex: "c" }) }), "Envoie un message.");
});

test("the card's waiting words are in every language, and they wrap instead of being cut off", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  const { strings } = JSON.parse(read("src/i18n/extra.json"));
  const keys = [...read("src/plain-usage.ts").matchAll(/\bt\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(keys.length, 3);
  assert.ok(keys.includes(CLAUDE_WAITS));
  for (const key of keys) assert.deepEqual(Object.keys(strings[key] ?? {}).sort(), ["ar", "bn", "es", "fr", "hi", "id", "pt-BR", "ru", "zh-Hans"], key);
  const css = read("src/shell/bar-home.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(",").some((s) => s.trim().replace(/\s+/g, " ") === selector)).map((m) => m[2]).join(" ");
  for (const state of ["empty", "down"]) {
    assert.match(rule(`.pk-look .pk-hc-plan[data-state="${state}"] .pk-hc-note`), /white-space:\s*normal/);
    assert.match(rule(`.pk-look .pk-hc-plan[data-state="${state}"] .pk-hc-hd`), /height:\s*auto/);
  }
});
