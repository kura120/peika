// Dev harness: the bar over the real host (src/host/), fed by a fake port that
// stands in for the kernel's two tables. Not part of the app bundle; nothing in
// the app imports it. The buttons are what the kernel would do: a session goes
// to done or failed, a request comes and goes, an old table is sent again (the
// host ignores it), a burst comes (the host tells the bar at most ten times a
// second). Every area the host does not feed is drawn as "not available",
// which is what the bar shows in the real app until a part feeds it.
//   ?lang=<code>

import "../src/shell/font.css";
import "../src/shell/glass-tokens.css";
import "../src/shell/glass-blocks.css";
import "../src/shell/rim.css";
import "../src/shell/card.css";
import "../src/shell/bar.css";
import "../src/shell/bar-home.css";
import "../src/shell/home-open.css";
import "../src/shell/settings.css";
import "../src/shell/bar-rest.css";
import "../src/shell/bar-voice.css";
import "../src/shell/moments.css";
import "../src/shell/bar-needs.css";
import "../src/shell/bar-frame.css";
import "../src/shell/notes.css";
import "../src/shell/pages.css";
import "../src/shell/convo.css";
import "./bar-preview.css";
import type { RequestInfo, SessionRow } from "../src/contract/index";
import { DEFAULT_SETTINGS, type Settings } from "../src/core/state";
import { createHost } from "../src/host/host";
import type { ChatPort, FileChange, HostPort, LiveAnswer, ReadChat, RequestsPayload, SessionsPayload, VoicePort, VoiceReport } from "../src/host/port";
import { withChange } from "../src/host/real";
import { mountBar } from "../src/shell/bar";
import { languagePicker, pickedLocale } from "./lang";

const app = document.getElementById("app");
if (!app) throw new Error("no #app");

const div = (className: string, ...children: (Node | string)[]): HTMLDivElement => {
  const node = document.createElement("div");
  node.className = className;
  node.append(...children);
  return node;
};

// ---------------------------------------------------------------- the fake kernel

const agent = { id: "claude-code", name: "Claude Code", color: "#D97757" };
let rows: SessionRow[] = [
  { id: "claude-code:b2", title: "web", agent, state: "working", detail: "Editing a file" },
  { id: "s-api", title: "api", agent: { id: "codex", name: "Codex", color: "#14B8A6" }, state: "idle" },
];
let waits: RequestInfo[] = [];
let sessionsRevision = 1;
let requestsRevision = 1;
const handlers = new Map<string, (payload: unknown) => void>();
let readings = 0;

const sessionsNow = (): SessionsPayload => ({ version: 1, revision: sessionsRevision, sessions: rows });
const requestsNow = (): RequestsPayload => ({ version: 1, revision: requestsRevision, requests: waits });

/** The settings, kept by this page only. */
let settings: Settings = { ...DEFAULT_SETTINGS, voice: { ...DEFAULT_SETTINGS.voice, enabled: true } };

/** The fake chat: nothing is sent anywhere. The question picks the answer ("long", "fail", "click" for the toast). */
const LONG = `Here is **what changed** in the fares page:\n\n- The table reads from \`fares.ts\`\n- Prices are *per zone*, as the council lists them\n- A missing price shows a dash\n\n\`\`\`ts\nexport const fare = (zone: number) => TABLE[zone] ?? null;\n\`\`\`\n\n${"The rest of this answer goes on for a while so that it has to scroll. ".repeat(40)}`;
let answerNow: (() => void) | null = null;
let follow: ((part: LiveAnswer) => void) | null = null;
const MIN = 60_000;
const CHANGE: FileChange = {
  path: "C:/dev/web/src/pages/summer.html",
  add: 2,
  del: 1,
  isNew: false,
  rows: [
    { sign: " ", line: 12, text: "<section class=\"fares\">" },
    { sign: "-", line: 13, text: "  <h2>Fares</h2>" },
    { sign: "+", line: 13, text: "  <h2>Summer fares</h2>" },
    { sign: "+", line: 14, text: "  <p>From June to September.</p>" },
    { sign: " ", line: 15, text: "</section>" },
  ],
  cut: false,
};
const CSS_FILE: FileChange = { path: "C:/dev/web/src/styles/summer.css", add: 3, del: 0, isNew: true, rows: ["/* Summer */", ".fares {", "}"].map((text, at) => ({ sign: "+" as const, line: at + 1, text })), cut: false };
const words = (id: string): ReadChat => ({
  title: id,
  provider: "claudecode",
  model: "claude-opus-5-5",
  dir: "C:/dev/web",
  turns: [
    { role: "user", content: `What do the fares cost? (${id})` },
    { role: "assistant", content: LONG },
    { role: "user", content: "Make a summer page." },
    { role: "assistant", content: "Done: there is **one page** and its styles.", changes: [CHANGE, CSS_FILE] },
  ],
  facts: {
    session: "b2",
    branch: "feat/summer-pages",
    model: "claude-opus-5-5",
    startedAt: Date.now() - 42 * MIN,
    steps: [
      { id: "t1", tool: "Read", what: "C:/dev/web/src/fares.ts", at: Date.now() - 9 * MIN, ended: Date.now() - 9 * MIN, failed: false },
      { id: "t2", tool: "Edit", what: CHANGE.path, at: Date.now() - 6 * MIN, ended: Date.now() - 6 * MIN, failed: false },
      { id: "t3", tool: "Write", what: CSS_FILE.path, at: Date.now() - 4 * MIN, ended: Date.now() - 4 * MIN, failed: false },
      { id: "t4", tool: "Bash", what: "Build the site", at: Date.now() - 2 * MIN, ended: Date.now() - 2 * MIN + 2100, failed: false },
      { id: "t5", tool: "Bash", what: "Run the tests", at: Date.now(), ended: null, failed: false },
    ],
    changes: [{ ...CHANGE, step: "t2" }, { ...CSS_FILE, step: "t3" }],
  },
});
let kept = [
  { id: "a1", title: "The fares table", provider: "claudecode", dir: "C:/dev/web", updated: Math.floor(Date.now() / 1000) - 3600, session: "a1" },
  { id: "a3", title: "A poem about trams", provider: "ollama", model: "llama3.2", dir: "", updated: Math.floor(Date.now() / 1000) - 7200 },
  { id: "claude:b2", title: "Summer pages, with a title that is rather long for one row of the card", provider: "claudecode", dir: "C:/dev/web", updated: Math.floor(Date.now() / 1000) - 60, external: true, session: "b2", entry: "cli" },
];
const chat: ChatPort = {
  send: (text) =>
    new Promise((resolve, reject) => {
      const end = (): void => {
        answerNow = null;
        if (/fail/i.test(text)) reject(new Error("No API key — add it in Settings."));
        else resolve({ text: /long/i.test(text) ? LONG : "Forty-two, as it was yesterday." });
      };
      const timer = window.setTimeout(end, 4000);
      // The answer comes a little at a time, as the app sends it.
      const said = /long/i.test(text) ? LONG : "Forty-two, as it was yesterday.";
      const bits = [1, 2, 3, 4, 5, 6].map((n) => window.setTimeout(() => follow?.(n === 3 && /edit/i.test(text) ? { change: CHANGE } : { text: said.slice(0, Math.ceil((said.length * n) / 6)) }), n * 550));
      answerNow = () => {
        bits.forEach((one) => window.clearTimeout(one));
        window.clearTimeout(timer);
        reject(new Error("Stopped."));
      };
    }),
  stop: async () => answerNow?.(),
  reset: async () => {},
  conversations: async () => kept,
  live: async (handler) => {
    follow = handler;
    return () => {
      follow = null;
    };
  },
  remove: async (id) => {
    kept = kept.filter((one) => one.id !== id);
  },
  models: async (provider) => {
    if (provider === "openai") throw new Error("No API key — add it in Settings.");
    return provider === "claudecode" ? [{ id: "claude-opus-5-5", label: "Opus 5.5" }, { id: "claude-sonnet-5-5", label: "Sonnet 5.5" }] : [{ id: "llama3.2", label: "Llama 3.2" }, { id: "org/other", label: "Other" }];
  },
  pulls: async () => ({
    remote: [
      { number: 41, title: "Summer pages", branch: "feat/summer-pages", url: "https://example.com/41", draft: false },
      { number: 38, title: "Fares from the council's list", branch: "feat/fares", url: "https://example.com/38", draft: true },
    ],
    local: [{ branch: "fix/footer", pushed: false, current: false }],
  }),
  pickFolder: async () => "C:/dev/picked",
  openSession: async () => true,
  openUrl: async (url) => console.info("open", url),
  read: async (id) => (id === "a3" ? { title: id, provider: "ollama", model: "llama3.2", dir: "", turns: [{ role: "user", content: "A poem about trams" }, { role: "assistant", content: "The tram goes by." }], facts: null } : words(id)),
  open: async (id) => ({ title: id, provider: "claudecode", model: "claude-sonnet-5-5", dir: "C:/dev/web", turns: [{ role: "user", content: "What do the fares cost?" }, { role: "assistant", content: LONG }] }),
  confirm: async (title, change) => window.confirm(`${title}\n${change}`),
};

const port: HostPort = {
  chat,
  settings: {
    read: async () => settings,
    save: async (change) => {
      settings = withChange(settings, change);
      handlers.get("settings-changed")?.(settings);
    },
  },
  sessions: async () => {
    readings += 1;
    return sessionsNow();
  },
  requests: async () => {
    readings += 1;
    return requestsNow();
  },
  follow: async (event, handler) => {
    handlers.set(event, handler);
    return () => {
      handlers.delete(event);
    };
  },
};

const sendSessions = (): void => {
  sessionsRevision += 1;
  handlers.get("kernel-sessions")?.(sessionsNow());
};
const sendRequests = (): void => {
  requestsRevision += 1;
  handlers.get("kernel-requests")?.(requestsNow());
};

// ---------------------------------------------------------------- the host and the bar

/** The fake voice: what the buttons say it does. No microphone here. */
const QUIET: VoiceReport = { state: "ready", reason: null, words: null, heard: null, question: null, turn: null };
let voiceNow = QUIET;
let voiceTold: (() => void) | null = null;
let loud: ((level: number) => void) | null = null;
const voiceIs = (next: Partial<VoiceReport>): void => {
  voiceNow = { ...QUIET, ...next };
  voiceTold?.();
};
const voice: VoicePort = {
  now: () => voiceNow,
  follow(handler) {
    voiceTold = handler;
    return () => (voiceTold = null);
  },
  level(handler) {
    loud = handler;
    return () => (loud = null);
  },
  stop: () => voiceIs({}),
  hush: () => voiceIs({ turn: voiceNow.turn }),
  answer: (given) => voiceIs({ turn: { id: `voice-${Date.now()}`, said: "open the report", steps: [], answer: `You answered ${"text" in given ? given.text : given.at + 1}.` } }),
};
const ASKED = { state: "listening", turn: { id: "voice-q", said: "open the report", steps: [], answer: null } } as const;

const host = createHost({ ...port, voice });
let told = 0;
host.subscribe(() => {
  told += 1;
  report();
});

const locale = pickedLocale();
const frame = div("bv-frame");
const readout = div("bv-readout");
const lines = div("bv-readout");
const answers = div("bv-readout");

const bar = mountBar(frame, host, { locale, onChats: () => bar.openChats(), onTalk: () => voiceIs({ state: "listening" }) });

const set = (id: string, state: SessionRow["state"]): void => {
  rows = rows.map((one) => (one.id === id ? { ...one, state } : one));
  sendSessions();
};

const button = (label: string, run: () => void): HTMLButtonElement => {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = label;
  node.addEventListener("click", run);
  return node;
};

let requestCount = 0;
const toolbar = div(
  "bv-bar",
  languagePicker(),
  div(
    "bv-group",
    button("web finishes", () => set("claude-code:b2", "done")),
    button("web fails", () => set("claude-code:b2", "failed")),
    button("web works again", () => set("claude-code:b2", "working")),
    button("api starts", () => set("s-api", "working")),
    button("api finishes", () => set("s-api", "done")),
  ),
  div(
    "bv-group",
    button("A request comes", () => {
      requestCount += 1;
      waits = [...waits, { id: `r-${requestCount}`, sessionId: "claude-code:b2", from: "Claude Code", summary: "Claude Code wants to run a command" }];
      sendRequests();
    }),
    button("Requests clear", () => {
      waits = [];
      sendRequests();
    }),
  ),
  div(
    "bv-group",
    button("Voice listens", () => {
      voiceIs({ state: "listening", words: { text: "what changed in the summer site", final: false } });
      loud?.(0.6);
    }),
    button("Voice thinks", () => voiceIs({ state: "thinking", turn: { id: "voice-t", said: "what changed in the summer site", steps: [{ id: "s1", label: "Thinking…", state: "done" }, { id: "s2", label: "Reading the sessions", state: "working" }], answer: null } })),
    button("Voice answers", () => voiceIs({ state: "speaking", turn: { id: "voice-t", said: "what changed in the summer site", steps: [], answer: "The fares page has a new table." } })),
    button("Voice hears nothing", () => voiceIs({ heard: "Command not recognised" })),
    button("Voice asks which", () => voiceIs({ ...ASKED, question: { id: "voice-q-1", text: "Which report do you mean?", choices: [{ label: "Summer fares", hint: "web" }, { label: "Winter fares", hint: "web" }, { label: "A report with a long name that does not fit on its row at all", hint: "notes, last changed in the week before the holidays" }], freeText: false, at: 1 } })),
    button("Voice asks yes or no", () => voiceIs({ ...ASKED, question: { id: "voice-q-2", text: "Close the window?", choices: [{ label: "Yes", hint: "" }, { label: "No", hint: "" }], freeText: false, at: 1 } })),
    button("Voice asks for words", () => voiceIs({ ...ASKED, words: { text: "milk and eggs", final: true }, question: { id: "voice-q-3", text: "What shall the note say?", choices: [], freeText: true, at: 1 } })),
    button("Voice is off", () => voiceIs({ state: "stopped", reason: "The voice is off." })),
  ),
  div(
    "bv-group",
    button("Send an old table", () => {
      handlers.get("kernel-sessions")?.({ version: 1, revision: 0, sessions: [] });
      report();
    }),
    button("Burst of 20", () => {
      for (let at = 0; at < 20; at += 1) set("s-api", at % 2 === 0 ? "working" : "idle");
    }),
    button("Ask: show", () => {
      void host.ask({ type: "show" }).then((result) => {
        answers.textContent = `show: ${JSON.stringify(result)}`;
      });
    }),
    button("Ask: send words", () => {
      void host.ask({ type: "send-words", text: "hello", to: { kind: "peika" } }).then((result) => {
        answers.textContent = `send-words: ${JSON.stringify(result)}`;
      });
    }),
  ),
);

function report(): void {
  const snap = host.snapshot();
  readout.textContent = `sessions ${snap.sessions.map((one) => `${one.id}:${one.state}`).join(", ")}; requests ${snap.requests.length}; waiting ${snap.waiting.map((one) => one.text).join(", ") || "none"}`;
  lines.textContent = `told the bar ${told} time${told === 1 ? "" : "s"}; sessions revision ${sessionsRevision}, requests revision ${requestsRevision}; ${readings} reading${readings === 1 ? "" : "s"} (the first only)`;
}

app.append(toolbar, frame, readout, lines, answers);
void host.ready().then(report);
report();

window.addEventListener("pagehide", () => {
  bar.dispose();
  host.dispose();
});
