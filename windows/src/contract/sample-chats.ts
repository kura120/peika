// The sample conversations of the stand-in: a session's detail and Chats. The
// prototype's fake conversations are sample data only; nothing here is real,
// and the real host fills these areas from what it can really read.

import type { ChatRow, ChatsState, ConversationPart, DetailsState, SessionDetail, TouchedFile } from "./island-chats";
import { live, no, ours, outside, yes } from "./label";

const edit = (path: string, add: number, del: number, diff: readonly (readonly ["+" | "-" | " ", number, string])[], isNew = false): TouchedFile => ({
  file: outside(path),
  add,
  del,
  isNew,
  diff: diff.map(([sign, line, text]) => ({ sign, line, text })),
  cut: false,
});

export const NAV = edit("src/nav.html", 2, 1, [
  [" ", 12, '<li><a href="/">Home</a></li>'],
  [" ", 13, '<li><a href="/beaches">Beaches</a></li>'],
  ["-", 14, '<li><a href="/ferry">Ferry</a></li>'],
  ["+", 14, '<li><a href="/timetable">Timetable</a></li>'],
  ["+", 15, '<li><a href="/fares">Fares</a></li>'],
  [" ", 16, "</ul>"],
]);
const SUMMER = edit("src/pages/summer.html", 18, 3, [
  [" ", 4, '<main class="summer">'],
  ["-", 5, "  <h1>Summer</h1>"],
  ["+", 5, "  <h1>Summer on the islands</h1>"],
  ["+", 6, '  <p class="lede">Ferries every hour from 7 AM.</p>'],
  ["+", 7, '  <section id="beaches">'],
  [" ", 8, '  <ul class="cards">'],
]);
const STYLES = edit(
  "src/styles/summer.css",
  24,
  0,
  [
    ["+", 1, ".summer { max-width: 72rem; margin: 0 auto; }"],
    ["+", 2, ".summer .lede { color: var(--ink-2); font-size: 1.125rem; }"],
    ["+", 3, ".cards { display: grid; gap: 1rem; }"],
    ["+", 4, "@media (min-width: 48rem) { .cards { grid-template-columns: repeat(3, 1fr); } }"],
  ],
  true,
);
export const ALT = edit("src/pages/timetable.html", 1, 1, [
  ["-", 18, '  <img src="/img/ferry.jpg">'],
  ["+", 18, '  <img src="/img/ferry.jpg" alt="The morning ferry at Town quay">'],
]);

const user = (id: string, text: string, at: number): ConversationPart => ({ kind: "user", id, text: outside(text), at });
const said = (id: string, text: string, at: number, edits: readonly TouchedFile[] = []): ConversationPart => ({ kind: "agent", id, text: outside(text), at, who: null, edits, streaming: false });
const tool = (id: string, kind: Extract<ConversationPart, { kind: "tool" }>["tool"], label: string, at: number, more: { result?: string; output?: string; edits?: readonly TouchedFile[] } = {}): ConversationPart => ({
  kind: "tool",
  id,
  tool: kind,
  label: outside(label),
  result: more.result === undefined ? null : outside(more.result),
  ok: true,
  output: more.output === undefined ? null : outside(more.output),
  edits: more.edits ?? [],
  at,
  live: false,
});

const MIN = 60_000;

const summerParts = (now: number): ConversationPart[] => [
  user("p1", "Build the six summer pages from the brief in docs/summer.md. Keep the look of the home page, and make them work on phones.", now - 26 * MIN),
  tool("t1", "read", "Read docs/summer.md", now - 25 * MIN),
  tool("t2", "search", 'Searched for "class=cards"', now - 25 * MIN, { result: "4 files" }),
  said(
    "a1",
    "The brief asks for six pages: **Beaches**, **Walks**, **Eat**, **Stay**, **Ferries** and **Events**. The home page already has the card grid I need, so I'll reuse it.\n\nPlan:\n1. One shared stylesheet, `summer.css`\n2. A page at a time, starting with Beaches\n3. A build after every page",
    now - 22 * MIN,
  ),
  tool("t3", "edit", "Edited 2 files", now - 18 * MIN, { edits: [SUMMER, STYLES] }),
  tool("t4", "run", "Ran npm run build", now - 12 * MIN, {
    result: "built in 2.4 s",
    output: "vite v6.0.3 building for production...\n✓ 48 modules transformed.\ndist/summer.html   6.12 kB\n✓ built in 2.41s",
  }),
  said(
    "a2",
    "The first three pages are in and build cleanly. On a phone the cards fall into one column; the hero image now stops at 40 % of the screen.\n\n```css\n.summer .hero { max-height: 40vh; object-fit: cover; }\n```\n\nNext: Stay and Ferries.",
    now - 9 * MIN,
    [SUMMER, STYLES],
  ),
  tool("t5", "edit", "Created src/pages/stay.html", now - 6 * MIN, { result: "+64" }),
];

const detailOf = (id: string, o: Partial<SessionDetail>): SessionDetail => ({
  sessionId: id,
  folder: outside("summer-site"),
  branch: outside("feat/summer-pages"),
  model: outside("Sonnet 5.5"),
  startedAt: 0,
  steps: [],
  touched: [],
  parts: [],
  send: no("It runs in a terminal, which Peika cannot write into yet."),
  review: no("Only each edit's own changes are listed so far."),
  ...o,
});

export const sampleDetails = (now: number): DetailsState => {
  const peika = summerParts(now);
  const touchedOf = (parts: readonly ConversationPart[]): TouchedFile[] => {
    const seen = new Map<string, TouchedFile>();
    for (const part of [...parts].reverse()) if (part.kind !== "user") for (const file of part.edits) if (!seen.has(file.file.text)) seen.set(file.file.text, file);
    return [...seen.values()];
  };
  const stepsOf = (parts: readonly ConversationPart[]): SessionDetail["steps"] =>
    parts.flatMap((part) => (part.kind === "tool" ? [{ id: part.id, label: part.label, state: part.live ? ("working" as const) : ("done" as const) }] : [])).slice(-8);
  const webParts: ConversationPart[] = [
    user("w1", "Run the tests on the web folder before you push.", now - 8 * MIN),
    tool("wt1", "read", "Read package.json", now - 7 * MIN),
    said("wa1", "The tests need `npm test` in `web`. I'll ask first, since it runs a command.", now - 6 * MIN),
  ];
  const apiParts: ConversationPart[] = [
    user("a-1", "Fill column D of fares-2027.csv with the 2027 fares from the Fares table.", now - 40 * MIN),
    tool("at1", "read", "Read fares-2027.csv", now - 39 * MIN, { result: "48 rows" }),
    said("aa1", "I matched 46 of the 48 routes by name. Two (`town-west` and `north-far`) are not in the Fares table.", now - 33 * MIN),
  ];
  return {
    feed: live,
    items: [
      detailOf("s-peika", { startedAt: now - 26 * MIN, steps: stepsOf(peika), touched: touchedOf(peika), parts: peika, send: yes }),
      detailOf("s-web", { folder: outside("web"), branch: outside("main"), model: outside("GPT-5 Codex"), startedAt: now - 8 * MIN, steps: stepsOf(webParts), parts: webParts }),
      detailOf("s-api", { folder: outside("fares-sheet"), branch: outside("main"), model: outside("Gemini 2.5 Pro"), startedAt: now - 40 * MIN, steps: stepsOf(apiParts), parts: apiParts }),
    ],
  };
};

const chat = (id: string, o: Partial<ChatRow> & Pick<ChatRow, "title" | "providerId" | "model" | "parts">): ChatRow => ({
  id,
  folderId: null,
  branch: null,
  owner: "peika",
  sessionId: null,
  updatedAt: 0,
  claude: null,
  busy: false,
  send: yes,
  stop: no("Nothing is being written."),
  ...o,
});
const model = (id: string, name: string): ChatRow["model"] => ({ id, name: outside(name), note: null });

export const sampleChats = (now: number): ChatsState => {
  const summer = summerParts(now);
  const rows: ChatRow[] = [
    chat("c-peika", {
      title: outside("Summer pages"),
      providerId: "claude-code",
      model: model("sonnet", "Sonnet 5.5"),
      folderId: "f-summer",
      branch: outside("feat/summer-pages"),
      owner: "peika",
      sessionId: "s-peika",
      updatedAt: now - MIN,
      claude: { folderId: "f-summer", effort: "high", mode: "ask" },
      parts: summer,
    }),
    chat("c-planning", {
      title: outside("Timetable planning"),
      providerId: "claude-code",
      model: model("opus", "Opus 5"),
      folderId: "f-summer",
      branch: outside("main"),
      owner: "app",
      updatedAt: now - 95 * MIN,
      claude: { folderId: "f-summer", effort: "high", mode: "plan" },
      send: no("Claude Code keeps this one: it goes on in Claude Code."),
      parts: [
        user("cp1", "How should the timetable page get its data? The CSV changes twice a year.", now - 100 * MIN),
        said("cp2", "Read it at **build time**. Twice a year is rare enough that a rebuild is the simplest thing that works:\n\n- no fetch on the page, so it works offline\n- the page stays a plain HTML file\n- a wrong row fails the build, not a visitor\n\n### What to watch\nThe CSV needs a stable header row. If a column is renamed the build should stop.", now - 99 * MIN),
      ],
    }),
    chat("c-tiles", {
      title: outside("Fix the ferry map tiles"),
      providerId: "claude-code",
      model: model("sonnet", "Sonnet 5.5"),
      folderId: "f-summer",
      branch: outside("fix/map-tiles"),
      owner: "terminal",
      updatedAt: now - 26 * 60 * MIN,
      claude: { folderId: "f-summer", effort: "default", mode: "accept-edits" },
      send: no("Claude Code keeps this one: it goes on in Claude Code."),
      parts: [
        user("ct1", "the map tiles are blurry on retina screens", now - 26 * 60 * MIN - 6 * MIN),
        said("ct2", "The tiles are requested at 1x. Asking for `@2x` tiles when `devicePixelRatio > 1` fixes it:\n\n```ts\nconst scale = window.devicePixelRatio > 1 ? \"@2x\" : \"\";\nconst url = `${TILES}/${z}/${x}/${y}${scale}.png`;\n```", now - 26 * 60 * MIN),
      ],
    }),
    chat("c-slow", {
      title: outside("Why is the build slow"),
      providerId: "peika",
      model: model("llama", "Llama 3.2 3B"),
      updatedAt: now - 40 * MIN,
      parts: [
        user("cs1", "why is the build slow", now - 41 * MIN),
        said("cs2", "The build spends most of its time on **image optimisation**: 38 JPEGs are re-encoded on every run.\n\nTwo easy wins:\n1. Cache the optimised images between runs\n2. Skip files that have not changed", now - 40 * MIN),
      ],
    }),
    chat("c-tides", {
      title: outside("Tide tables explained"),
      providerId: "anthropic",
      model: model("opus-api", "Claude Opus 5"),
      updatedAt: now - 74 * 60 * MIN,
      parts: [
        user("cd1", "Explain how to read a tide table in two sentences, for the Walks page.", now - 74 * 60 * MIN - 2 * MIN),
        said("cd2", "A tide table lists each day's **high and low water** with their times and heights in metres. Plan a coastal walk for the hours around low water, and be off the sands before the tide turns.", now - 74 * 60 * MIN),
      ],
    }),
  ];
  return {
    feed: live,
    items: rows,
    providers: [
      { id: "peika", name: ours("Peika"), note: ours("On this computer"), place: "this-computer", models: [{ id: "llama", name: outside("Llama 3.2 3B"), note: ours("On this computer, fast") }, { id: "qwen", name: outside("Qwen 2.5 Coder 7B"), note: ours("On this computer, code") }] },
      { id: "claude-code", name: outside("Claude Code"), note: ours("Works in a folder"), place: "agent", models: [{ id: "sonnet", name: outside("Sonnet 5.5"), note: ours("Default") }, { id: "opus", name: outside("Opus 5"), note: ours("Most capable") }, { id: "haiku", name: outside("Haiku 4.5"), note: ours("Fastest") }] },
      { id: "anthropic", name: outside("Anthropic"), note: ours("API key"), place: "online", models: [{ id: "opus-api", name: outside("Claude Opus 5"), note: null }, { id: "sonnet-api", name: outside("Claude Sonnet 5.5"), note: null }] },
      { id: "openai", name: outside("OpenAI"), note: ours("API key"), place: "online", models: [{ id: "gpt4o", name: outside("GPT-4o"), note: null }, { id: "gpt4o-mini", name: outside("GPT-4o mini"), note: ours("Fast") }] },
      { id: "google", name: outside("Google"), note: ours("API key"), place: "online", models: [{ id: "gemini-pro", name: outside("Gemini 2.5 Pro"), note: null }, { id: "gemini-flash", name: outside("Gemini 2.0 Flash"), note: ours("Fast") }] },
    ],
    folders: [
      { id: "f-summer", name: outside("summer-site"), where: outside("C:\\dev\\summer-site"), usedAt: now - MIN },
      { id: "f-fares", name: outside("fares-sheet"), where: outside("C:\\dev\\fares-sheet"), usedAt: now - 2 * 60 * MIN },
      { id: "f-notes", name: outside("harbour-notes"), where: outside("D:\\work\\harbour-notes"), usedAt: now - 30 * 60 * MIN },
    ],
    pulls: [
      { id: "pr-42", folderId: "f-summer", n: 42, title: outside("Summer pages"), branch: outside("feat/summer-pages"), state: "draft", checks: "run" },
      { id: "pr-41", folderId: "f-summer", n: 41, title: outside("Timetable page"), branch: outside("feat/timetable"), state: "open", checks: "pass" },
      { id: "pr-39", folderId: "f-summer", n: 39, title: outside("Sharper map tiles"), branch: outside("fix/map-tiles"), state: "open", checks: "fail" },
      { id: "pr-l1", folderId: "f-summer", n: null, title: outside("Page checks"), branch: outside("chore/page-checks"), state: "local", checks: null },
      { id: "pr-7", folderId: "f-fares", n: 7, title: outside("Fares for 2027"), branch: outside("main"), state: "open", checks: "pass" },
    ],
    newChat: yes,
    chooseFolder: yes,
  };
};

/** What a sample answer says back, by the words that were sent: a plain answer, one with code, or one that edits a file. */
export const sampleAnswer = (text: string, inFolder: boolean): { readonly say: string; readonly edits: readonly TouchedFile[]; readonly tool: { readonly label: string; readonly result: string } | null } => {
  const q = text.toLowerCase();
  const short = text.length > 50 ? `${text.slice(0, 47)}...` : text;
  if (inFolder && /fix|change|rename|add|alt|make/.test(q)) {
    return { say: "Done: the ferry photo now has alt text (\"The morning ferry at Town quay\"), and the tests still pass. One line changed in `src/pages/timetable.html`.", edits: [ALT], tool: { label: "Edited src/pages/timetable.html", result: "+1 -1" } };
  }
  if (/code|function|css|regex|script|example/.test(q)) {
    return { say: `Here is a small example for "${short}":\n\n\`\`\`ts\nexport function nextSailing(times: string[], now = new Date()): string | undefined {\n  const hhmm = now.toTimeString().slice(0, 5);\n  return times.find((t) => t > hhmm);\n}\n\`\`\`\n\nIt returns the first time later than now, or nothing after the last sailing.`, edits: [], tool: null };
  }
  return { say: `Good question. In short: **it depends on what you need it for**, but here is how I would think about it.\n\n- Start from what the reader wants to do with "${short}"\n- Keep the first answer short, then add detail on request\n\nSay more and I will be specific.`, edits: [], tool: null };
};
