// The app's own settings rows in Plain (src/plain-settings.ts): what they show
// from the settings, what each change saves, and that the host routes the rows'
// asks to them. Bridge calls answer nothing here, as outside the app.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readIsland } from "../src/contract/index.ts";
import { DEFAULT_SETTINGS } from "../src/core/state.ts";
import { createHost } from "../src/host/host.ts";
import { withChange } from "../src/host/real.ts";
import { holds } from "../src/host/settings.ts";
import { appKeys, createPlainSettings, flowList, full, plainKeys } from "../src/plain-settings.ts";

const tick = () => new Promise((resolve) => setImmediate(resolve));

async function open(settings = DEFAULT_SETTINGS) {
  const kept = { now: structuredClone(settings), saves: [] };
  const port = {
    sessions: async () => null,
    requests: async () => null,
    follow: async () => () => undefined,
    settings: {
      read: async () => structuredClone(kept.now),
      save: async (change) => {
        kept.saves.push(change);
        await tick();
        kept.now = withChange(kept.now, change);
      },
    },
  };
  const host = createHost(port, { now: () => 1_000_000, fields: createPlainSettings() });
  await host.ready();
  return { host, kept };
}

const groupsOf = (host) => readIsland(host.snapshot()).prefs.groups ?? [];
const fieldOf = (host, id) => groupsOf(host).flatMap((g) => g.fields).find((f) => f.id === id);

test("the rows come with the settings, and the contract reads every one of them", async () => {
  const { host } = await open({ ...DEFAULT_SETTINGS, model: "claude-sonnet-5", flow: { ...DEFAULT_SETTINGS.flow, dictionary: ["Koro"], replacements: [["cloud code", "Claude Code"]] } });
  const raw = host.snapshot().prefs.groups;
  const read = groupsOf(host);
  assert.ok(raw.length >= 8);
  assert.equal(read.length, raw.length, "no group is dropped by the reader");
  for (const [i, g] of raw.entries()) assert.equal(read[i].fields.length, g.fields.length, g.id);
  const sections = new Set(read.map((g) => g.section));
  for (const s of ["chat", "voice", "dictation", "notifications", "hotkeys"]) assert.ok(sections.has(s), s);
  assert.equal(fieldOf(host, "chat.model").value, "claude-sonnet-5");
  assert.deepEqual(fieldOf(host, "flow.dictionary").items, [["Koro"]]);
  assert.deepEqual(fieldOf(host, "flow.replacements").items, [["cloud code", "Claude Code"]]);
  assert.equal(fieldOf(host, "key:anthropic-api-key").kind, "secret");
  assert.equal(fieldOf(host, "key:anthropic-api-key").stored, false, "no key is known outside the app");
  assert.equal(fieldOf(host, "shortcut:openChat").value, "Ctrl+Alt+Space");
  assert.equal(fieldOf(host, "shortcut:nextPill"), undefined, "a shortcut that does nothing in Plain has no row");
  assert.equal(groupsOf(host).some((g) => g.section === "agents"), false, "the agents' rows wait for the app to say what is connected");
  host.dispose();
});

test("each row saves to the app's own setting, and the read-back holds it", async () => {
  const { host, kept } = await open();
  const cases = [
    [{ id: "flow.enabled", value: true }, (s) => s.flow.enabled === true],
    [{ id: "flow.key", value: "RightShift" }, (s) => s.flow.key === "RightShift"],
    [{ id: "flow.dictionary", value: [["koro"], ["  "], ["Peika"]] }, (s) => JSON.stringify(s.flow.dictionary) === JSON.stringify(["koro", "Peika"])],
    [{ id: "flow.snippets", value: [["my address", "1 Main St \u21b5 Town"]] }, (s) => s.flow.snippets[0][1] === "1 Main St\nTown"],
    [{ id: "flow.styles", value: [["slack", "sentences"], ["code", "nonsense"]] }, /* a style Flow does not have is left out */ (s) => s.flow.styles.length === 1 && s.flow.styles[0][1] === "sentences"],
    [{ id: "voice.followUp", value: "15" }, (s) => s.voice.followUp === 15],
    [{ id: "voice.webSearch", value: "brave" }, (s) => s.voice.webSearch === "brave"],
    [{ id: "voice.speaker", value: "male" }, (s) => s.voice.speaker === "male"],
    [{ id: "searchEngine", value: "duckduckgo" }, (s) => s.searchEngine === "duckduckgo"],
    [{ id: "soundEnabled", value: false }, (s) => s.soundEnabled === false],
    [{ id: "soundVolume", value: 50 }, (s) => Math.abs(s.soundVolume - 0.1) < 1e-9],
    [{ id: "chat.model", value: "claude-haiku-4-5" }, (s) => s.model === "claude-haiku-4-5"],
    [{ id: "plan.codex", value: false }, (s) => s.showCodexPlanInNotch === false],
    [{ id: "shortcut:openChat", value: "Ctrl+Shift+K" }, (s) => s.shortcuts.openChat.keys === "Ctrl+Shift+K" && s.shortcuts.openChat.enabled],
    [{ id: "shortcut:goToAlert", value: "" }, (s) => s.shortcuts.goToAlert.enabled === false],
  ];
  for (const [{ id, value }, check] of cases) {
    const result = await host.ask({ type: "set-field", id, value });
    assert.deepEqual(result, { ok: true }, id);
    assert.ok(check(kept.now), id);
    assert.ok(holds(kept.now, kept.saves.at(-1)), id);
  }
  assert.equal(fieldOf(host, "shortcut:openChat").value, "Ctrl+Shift+K", "the row shows what was saved");
  assert.equal(fieldOf(host, "soundVolume").value, 50);
  host.dispose();
});

test("what cannot be saved is refused with a reason, and nothing is written", async () => {
  const { host, kept } = await open();
  for (const ask of [
    { type: "set-field", id: "shortcut:openChat", value: "K" },
    { type: "set-field", id: "shortcut:nextPill", value: "Ctrl+K" },
    { type: "set-field", id: "voice.brain", value: "ollama" },
    { type: "set-field", id: "flow.key", value: "CapsLock" },
    { type: "set-field", id: "nothing.here", value: true },
    { type: "set-secret", id: "key:stripe-api-key", value: "sk_x" },
    { type: "field-action", id: "plan.relay", confirm: true },
  ]) {
    const result = await host.ask(ask);
    assert.equal(result.ok, false, JSON.stringify(ask));
    assert.ok(result.reason.length > 0);
  }
  assert.equal(kept.saves.length, 0);
  host.dispose();
});

test("a file outside Koro is never written without the review; outside the app the preview fails and says so", async () => {
  const { host, kept } = await open();
  const result = await host.ask({ type: "field-action", id: "claude.connect" });
  assert.equal(result.ok, false);
  const prefs = readIsland(host.snapshot()).prefs;
  assert.equal(prefs.review, undefined, "no review without a preview");
  assert.equal(prefs.fieldNote?.id, "claude.connect");
  assert.equal(prefs.fieldNote?.tone, "err");
  assert.equal(kept.saves.length, 0);
  host.dispose();
});

test("a server not connected yet keeps what is typed until Connect", async () => {
  const { host, kept } = await open();
  assert.deepEqual(await host.ask({ type: "set-field", id: "local.url:ollama", value: " http://10.0.0.2:11434 " }), { ok: true });
  assert.equal(fieldOf(host, "local.url:ollama").value, "http://10.0.0.2:11434");
  assert.match(fieldOf(host, "local.url:ollama").line, /another machine/);
  assert.equal(kept.saves.length, 0, "typing an address saves nothing");
  host.dispose();
});

test("a connected server can be used in chat and let go", async () => {
  const { host, kept } = await open({ ...DEFAULT_SETTINGS, ollamaUrl: "http://127.0.0.1:11434" });
  assert.equal(fieldOf(host, "local.url:ollama"), undefined);
  assert.deepEqual(await host.ask({ type: "field-action", id: "local.use:ollama" }), { ok: true });
  assert.equal(kept.now.chatProvider, "ollama");
  assert.equal(fieldOf(host, "local.use:ollama").off !== undefined, true, "in use: its button rests");
  assert.ok(fieldOf(host, "voice.brain").options.some((o) => o.id === "ollama"), "voice may ask it");
  assert.deepEqual(await host.ask({ type: "field-action", id: "local.off:ollama" }), { ok: true });
  assert.equal(kept.now.ollamaUrl, "");
  assert.equal(kept.now.chatProvider, "anthropic");
  host.dispose();
});

test("the combinations go both ways between the theme's form and the app's", () => {
  assert.equal(appKeys("Ctrl+Alt+→"), "Ctrl+Alt+Right");
  assert.equal(appKeys("Ctrl+Win+,"), "Ctrl+Super+Comma");
  assert.equal(appKeys("Shift+K"), null, "Shift alone is not enough");
  assert.equal(appKeys("Ctrl+"), null);
  assert.equal(plainKeys("Ctrl+Super+Comma"), "Ctrl+Win+,");
  assert.equal(plainKeys("Ctrl+Alt+Right"), "Ctrl+Alt+→");
  for (const keys of ["Ctrl+Alt+Space", "Ctrl+Alt+Left", "Alt+Shift+F5", "Ctrl+Super+Slash"]) assert.equal(appKeys(plainKeys(keys)), keys);
});

test("Flow's lists are rebuilt through Flow's own rules", () => {
  assert.deepEqual(flowList("replacements", [["a", "b"], ["A", "c"], ["", "x"]]), [["A", "c"]]);
  assert.deepEqual(flowList("styles", [["Slack.exe", "clean"]]).length, 1);
  assert.equal(flowList("dictionary", "nope"), null);
  assert.deepEqual(full(null).flow, DEFAULT_SETTINGS.flow);
  assert.equal(full({ voice: { cloud: true } }).voice.followUp, DEFAULT_SETTINGS.voice.followUp, "a part missing from the file is the default");
});

test("GitHub is connected under Integrations: a switch and a token that is only ever stored", async () => {
  const { host, kept } = await open();
  const group = groupsOf(host).find((g) => g.id === "github");
  assert.equal(group.section, "integrations");
  assert.equal(fieldOf(host, "key:github-token").kind, "secret");
  assert.equal(fieldOf(host, "key:github-token").stored, false);
  assert.equal(fieldOf(host, "github.on").value, true);
  assert.deepEqual(await host.ask({ type: "set-field", id: "github.on", value: false }), { ok: true });
  assert.equal(kept.now.activeIntegrations.includes("integration_github"), false);
  assert.equal(fieldOf(host, "github.on").value, false);
  host.dispose();
});
