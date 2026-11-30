// Dev harness: the request window's card, light and dark, on a fake api. Each
// answer shows the next case. Not part of the app bundle.
// `?case=<name>` picks the case, `?lang=ar` the language (English and Arabic).

import type { Api, Head, Pull, Words } from "../src/request/api";
import { mountRequest } from "../src/request/view";

const ENGLISH: Words = {
  allow: "Allow", deny: "Deny", always: "Always", alwaysAllow: "Always allow {rule}", position: "{n} of {total}",
  cut: "Only the first {n} characters are shown", hidden: "Characters you cannot see are marked with their code",
  more: "Scroll to see the rest", announce: "A request is waiting: {summary}", send: "Send",
  chooseOne: "Choose one", chooseMany: "Choose all that apply",
};
const ARABIC: Words = {
  allow: "السماح", deny: "رفض", always: "دائمًا", alwaysAllow: "السماح دائمًا بـ {rule}", position: "{n} من {total}",
  cut: "تظهر أول {n} من الأحرف فقط", hidden: "الأحرف غير المرئية معلَّمة برمزها",
  more: "مرِّر لرؤية الباقي", announce: "طلب في الانتظار: {summary}", send: "إرسال",
  chooseOne: "اختر واحدًا", chooseMany: "اختر كل ما ينطبق",
};

const base: Head = {
  id: "r-1", kind: "permission", title: "Claude Code wants to run a command", folder: "peika",
  path: "C:\\Users\\you\\projects\\peika", tool: "Bash", what: { text: "npm run test -- flow", cut: false },
  changes: null, always: null, questions: [],
};
const options = [
  { label: "Top centre", description: "Just under the closed island." },
  { label: "In the corner", description: "Where the short notes are." },
];
const line = (kind: "added" | "removed", text: string) => ({ kind, text });

const CASES: Record<string, Head> = {
  command: { ...base, always: "Bash(npm run test:*)" },
  long: { ...base, what: { text: Array.from({ length: 200 }, (_, n) => `echo step ${n} &&`).join(" ").slice(0, 2000), cut: true } },
  hidden: {
    ...base,
    what: { text: "cp notes.txt \u202Etxt.exe\u202C && printf '\u001B[2K' && rm -rf ./bu\u200Bild", cut: false },
    folder: "pei\u200Bka",
  },
  edit: {
    ...base, tool: "Edit", title: "Claude Code wants to change a file",
    what: { text: "C:\\Users\\you\\projects\\peika\\src\\greeting.ts", cut: false },
    changes: {
      path: "C:\\Users\\you\\projects\\peika\\src\\greeting.ts", added: 2, removed: 1, isNew: false, cut: false,
      lines: [
        line("removed", "  return \"Hello \" + name;"),
        line("added", "  const who = name.trim();"),
        line("added", "  return `Hello ${who}, and welcome back to the place where you left off!`;"),
      ],
    },
  },
  "long-edit": {
    ...base, tool: "Edit", title: "Claude Code wants to change a file", what: { text: "src/list.ts", cut: false },
    changes: {
      path: "src/list.ts", added: 60, removed: 4, isNew: false, cut: true,
      lines: Array.from({ length: 40 }, (_, n) => (n < 4 ? line("removed", `old ${n}`) : line("added", `  "item ${n}",`))),
    },
  },
  other: {
    ...base, tool: "mcp__notes__add", title: "Claude Code wants to use a tool", always: "mcp__notes__add",
    what: { text: "{\"pinned\":true,\"tags\":[\"todo\",\"peika\"],\"title\":\"Ship the window\"}", cut: false },
  },
  question: {
    ...base, kind: "question", tool: "AskUserQuestion", title: "Claude Code has a question for you", what: { text: "", cut: false },
    questions: [
      { text: "Where should the new window open?", multi: false, options },
      { text: "Which checks should run before it ships?", multi: true, options: [...options, { label: "Type check", description: "" }] },
    ],
  },
  several: {
    ...base, kind: "question", tool: "AskUserQuestion", title: "Claude Code has a question for you", what: { text: "", cut: false },
    questions: [
      {
        text: "Which checks should run before it ships?", multi: true,
        options: Array.from({ length: 8 }, (_, n) => ({ label: `Check number ${n + 1}`, description: "What it looks at, and how long it takes." })),
      },
    ],
  },
  rude: {
    ...base, title: "<b>Not bold</b> wants to run a command", folder: "<img src=x onerror=alert(1)>",
    path: `/home/you/${"a-very-long-folder-name/".repeat(9)}`, tool: "x".repeat(64), always: `Bash(${"y".repeat(150)})`,
    what: { text: "<script>alert(1)</script>\n\tindented\n\nالأمر rm -rf /tmp/مجلد", cut: false },
  },
};

const query = new URLSearchParams(location.search);
const names = Object.keys(CASES);
const first = Math.max(0, names.indexOf(query.get("case") ?? ""));
const arabic = query.get("lang") === "ar";

function panel(theme: "light" | "dark"): HTMLElement {
  const desk = document.createElement("div");
  desk.className = "desk";
  desk.dataset.theme = theme;
  const frame = document.createElement("div");
  frame.className = "window";
  const root = document.createElement("div");
  root.className = "root";
  const said = document.createElement("p");
  said.className = "said";
  frame.append(root);
  desk.append(frame, said);

  let at = first;
  let turn = 1;
  let placement = 1;
  const api: Api = {
    ready: async () => {},
    pull: async (): Promise<Pull> => {
      const head = CASES[names[at % names.length] ?? ""] ?? null;
      return {
        version: 1, revision: turn, placement, language: arabic ? "ar" : "en", dir: arabic ? "rtl" : "ltr",
        words: arabic ? ARABIC : ENGLISH, total: 3, head: head && { ...head, id: `r-${turn}` },
      };
    },
    fit: async (height) => {
      frame.style.height = `${height}px`;
      placement += 1;
      view.nudge();
    },
    answer: async (_id, answer) => {
      said.textContent = JSON.stringify(answer);
      at += 1;
      turn += 1;
      view.nudge();
    },
    giveBack: async () => {
      said.textContent = "The keyboard was given back.";
    },
    onNudge: async () => {},
  };
  const view = mountRequest(root, api);
  queueMicrotask(() => void view.refresh());
  return desk;
}

const bar = document.getElementById("bar");
for (const [text, change] of [...names.map((name) => [name, { case: name }] as const), ["English", { lang: "en" }] as const, ["Arabic", { lang: "ar" }] as const]) {
  const link = document.createElement("a");
  const next = new URL(location.href);
  for (const [key, value] of Object.entries(change)) next.searchParams.set(key, value);
  link.href = next.toString();
  link.textContent = text;
  link.setAttribute("aria-current", String(next.toString() === location.href || text === names[first] || (text === "Arabic" && arabic)));
  bar?.append(link);
}
document.getElementById("panels")?.append(panel("light"), panel("dark"));
