// Dev harness: the bar over the real host (src/host/), fed by a fake port that
// stands in for the kernel's two tables. Not part of the app bundle; nothing in
// the app imports it. The buttons are what the kernel would do: a session goes
// to done or failed, a request comes and goes, an old table is sent again (the
// host ignores it), a burst comes (the host tells the bar at most ten times a
// second). Every area the host does not feed is drawn as "not available",
// which is what the bar shows in the real app until a part feeds it.
//   ?lang=<code>

import "../src/shell/glass-tokens.css";
import "../src/shell/glass-blocks.css";
import "../src/shell/bar.css";
import "../src/shell/bar-home.css";
import "../src/shell/settings.css";
import "../src/shell/bar-rest.css";
import "../src/shell/bar-voice.css";
import "../src/shell/moments.css";
import "../src/shell/bar-needs.css";
import "../src/shell/notes.css";
import "../src/shell/pages.css";
import "../src/shell/convo.css";
import "./bar-preview.css";
import type { RequestInfo, SessionRow } from "../src/contract/index";
import { DEFAULT_SETTINGS, type Settings } from "../src/core/state";
import { createHost } from "../src/host/host";
import type { ChatPort, HostPort, RequestsPayload, SessionsPayload } from "../src/host/port";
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
  { id: "s-web", title: "web", agent, state: "working", detail: "Editing a file" },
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
const chat: ChatPort = {
  send: (text) =>
    new Promise((resolve, reject) => {
      const end = (): void => {
        answerNow = null;
        if (/fail/i.test(text)) reject(new Error("No API key — add it in Settings."));
        else resolve({ text: /long/i.test(text) ? LONG : "Forty-two, as it was yesterday." });
      };
      const timer = window.setTimeout(end, 2500);
      answerNow = () => {
        window.clearTimeout(timer);
        reject(new Error("Stopped."));
      };
    }),
  stop: async () => answerNow?.(),
  reset: async () => {},
  conversations: async () => [
    { id: "a1", title: "The fares table", provider: "claudecode", dir: "C:/dev/web", updated: Math.floor(Date.now() / 1000) - 3600 },
    { id: "claude:b2", title: "Summer pages, with a title that is rather long for one row of the card", provider: "claudecode", dir: "C:/dev/web", updated: Math.floor(Date.now() / 1000) - 90000, external: true },
  ],
  read: async (id) => ({ title: id, provider: "claudecode", model: "", dir: "C:/dev/web", turns: [{ role: "user", content: `What do the fares cost? (${id})` }, { role: "assistant", content: LONG }, { role: "user", content: "And on Sundays?" }, { role: "assistant", content: "The same: there is **one table**." }] }),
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

const host = createHost(port);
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

const bar = mountBar(frame, host, { locale, onChats: () => bar.openChats() });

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
    button("web finishes", () => set("s-web", "done")),
    button("web fails", () => set("s-web", "failed")),
    button("web works again", () => set("s-web", "working")),
    button("api starts", () => set("s-api", "working")),
    button("api finishes", () => set("s-api", "done")),
  ),
  div(
    "bv-group",
    button("A request comes", () => {
      requestCount += 1;
      waits = [...waits, { id: `r-${requestCount}`, sessionId: "s-web", from: "Claude Code", summary: "Claude Code wants to run a command" }];
      sendRequests();
    }),
    button("Requests clear", () => {
      waits = [];
      sendRequests();
    }),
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
