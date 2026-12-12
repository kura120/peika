// The fake conversations (round 11): the four running sessions' histories and
// the chats Chats lists, with what each says back when you write to it. All
// made up but believable, on the prototype's one project (summer-site, a
// ferry company's summer pages) and its fares sheet. Nothing leaves the page.

import type { Convo, Edit, Part, Step } from "./convo";
import { minsAgo } from "./convo";

// ── Edits ────────────────────────────────────────────────────────────────

const NAV: Edit = {
  path: "src/nav.html",
  add: 2,
  del: 1,
  diff: [
    [" ", 12, '<li><a href="/">Home</a></li>'],
    [" ", 13, '<li><a href="/beaches">Beaches</a></li>'],
    ["-", 14, '<li><a href="/ferry">Ferry</a></li>'],
    ["+", 14, '<li><a href="/timetable">Timetable</a></li>'],
    ["+", 15, '<li><a href="/fares">Fares</a></li>'],
    [" ", 16, "</ul>"],
  ],
};
const SUMMER: Edit = {
  path: "src/pages/summer.html",
  add: 18,
  del: 3,
  diff: [
    [" ", 4, "<main class=\"summer\">"],
    ["-", 5, "  <h1>Summer</h1>"],
    ["+", 5, "  <h1>Summer on the islands</h1>"],
    ["+", 6, "  <p class=\"lede\">Ferries every hour from 7 AM.</p>"],
    ["+", 7, "  <section id=\"beaches\">"],
    [" ", 8, "  <ul class=\"cards\">"],
  ],
};
const STYLES: Edit = {
  path: "src/styles/summer.css",
  add: 24,
  del: 0,
  isNew: true,
  diff: [
    ["+", 1, ".summer { max-width: 72rem; margin: 0 auto; }"],
    ["+", 2, ".summer .lede { color: var(--ink-2); font-size: 1.125rem; }"],
    ["+", 3, ".cards { display: grid; gap: 1rem; }"],
    ["+", 4, "@media (min-width: 48rem) { .cards { grid-template-columns: repeat(3, 1fr); } }"],
  ],
};
const TIMETABLE: Edit = {
  path: "src/pages/timetable.html",
  add: 41,
  del: 0,
  isNew: true,
  diff: [
    ["+", 1, "<main class=\"timetable\">"],
    ["+", 2, "  <h1>Timetable</h1>"],
    ["+", 3, "  <table>"],
    ["+", 4, "    <thead><tr><th>Leaves</th><th>Town quay</th><th>North pier</th></tr></thead>"],
  ],
};
const TEST: Edit = {
  path: "tests/timetable.test.ts",
  add: 22,
  del: 0,
  isNew: true,
  diff: [
    ["+", 1, "import { render } from \"./render\";"],
    ["+", 2, ""],
    ["+", 3, "test(\"the first sailing is at 7:00\", () => {"],
    ["+", 4, "  expect(render(\"timetable\").first(\"td\")).toBe(\"7:00\");"],
  ],
};
const COLUMN: Edit = {
  path: "fares-2027.csv",
  add: 48,
  del: 48,
  diff: [
    [" ", 1, "route,adult,child,car,fare_2027"],
    ["-", 2, "town-north,4.50,2.20,18.00,"],
    ["+", 2, "town-north,4.50,2.20,18.00,4.80"],
    ["-", 3, "town-east,6.00,3.00,24.00,"],
    ["+", 3, "town-east,6.00,3.00,24.00,6.40"],
  ],
};
const ALT: Edit = {
  path: "src/pages/timetable.html",
  add: 1,
  del: 1,
  diff: [
    ["-", 18, "  <img src=\"/img/ferry.jpg\">"],
    ["+", 18, "  <img src=\"/img/ferry.jpg\" alt=\"The morning ferry at Town quay\">"],
  ],
};

const tool = (icon: Extract<Part, { kind: "tool" }>["icon"], label: string, m: number, more: Partial<Extract<Part, { kind: "tool" }>> = {}): Part => ({ kind: "tool", icon, label, at: minsAgo(m), ...more });
const you = (text: string, m: number): Part => ({ kind: "user", text, at: minsAgo(m) });
const said = (text: string, m: number, edits?: Edit[]): Part => ({ kind: "agent", text, at: minsAgo(m), edits });

// ── The four sessions (Home's Running) ───────────────────────────────────

export type SessionState = "working" | "done" | "failed" | "stopped";

export interface SessionInfo {
  name: string;
  agent: string;
  folder: string;
  branch: string;
  /** Minutes it has run. */
  started: number;
  state: SessionState;
  convo: Convo;
  /** What it does while its detail is open (the one that feels alive). */
  alive?: Step[];
}

const summerPages: Convo = {
  id: "s-summer",
  title: "Summer pages",
  folder: "summer-site",
  branch: "feat/summer-pages",
  who: "Claude Code",
  model: "Sonnet 5.5",
  owner: "peika",
  session: "Summer pages",
  claude: { folder: "summer-site", effort: "high", mode: "default" },
  at: minsAgo(1),
  parts: [
    you("Build the six summer pages from the brief in docs/summer.md. Keep the look of the home page, and make them work on phones.", 26),
    tool("eye", "Read docs/summer.md", 25),
    tool("find", "Searched for “class=\"cards\"”", 25, { result: "4 files" }),
    tool("eye", "Read src/pages/home.html", 24),
    said("The brief asks for six pages: **Beaches**, **Walks**, **Eat**, **Stay**, **Ferries** and **Events**. The home page already has the card grid I need, so I'll reuse it rather than add a new one.\n\nPlan:\n1. One shared stylesheet, `summer.css`, for the hero and the cards\n2. The six pages, each from the same template\n3. A check at 375 px wide before I call it done", 23),
    tool("pencil", "Edited 2 files", 18, { edits: [SUMMER, STYLES] }),
    tool("terminal", "Ran npm run build", 12, { result: "built in 2.4 s", output: "vite v6.0.3 building for production...\n✓ 48 modules transformed.\ndist/summer.html   6.12 kB\ndist/assets/summer-3f2a.css  2.08 kB\n✓ built in 2.41s" }),
    said("The first three pages are in and build cleanly. On a phone the cards fall into one column; the hero image was too tall at 375 px, so it now stops at 40 % of the screen.\n\n```css\n.summer .hero { max-height: 40vh; object-fit: cover; }\n```\n\nNext: Stay, Ferries and Events.", 11, [SUMMER, STYLES]),
    tool("pencil", "Created src/pages/stay.html", 6, { result: "+64" }),
    tool("pencil", "Created src/pages/ferries.html", 3, { result: "+71" }),
  ],
};

const timetable: Convo = {
  id: "s-timetable",
  title: "Timetable",
  folder: "summer-site",
  branch: "feat/timetable",
  who: "Claude Code",
  model: "Sonnet 5.5",
  owner: "peika",
  session: "Timetable",
  claude: { folder: "summer-site", effort: "medium", mode: "default" },
  at: minsAgo(2),
  parts: [
    you("Write the timetable page from timetable.csv, and link it from the menu in place of the old Ferry page.", 19),
    tool("eye", "Read data/timetable.csv", 18, { result: "212 sailings" }),
    tool("pencil", "Created src/pages/timetable.html", 14, { result: "+41", edits: [TIMETABLE] }),
    tool("pencil", "Created tests/timetable.test.ts", 9, { result: "+22", edits: [TEST] }),
    tool("terminal", "Ran npm test", 7, { result: "12 passed", output: " ✓ tests/timetable.test.ts (4)\n ✓ tests/nav.test.ts (3)\n ✓ tests/home.test.ts (5)\n\n Test Files  3 passed (3)\n      Tests  12 passed (12)\n   Duration  1.18s" }),
    said("The timetable page reads the CSV at build time and shows the next sailing in bold. All 12 tests pass.\n\nLast step: the menu still points at `/ferry`. I'd like to change `src/nav.html` so it links to **Timetable** and adds **Fares**.", 4, [TIMETABLE, TEST]),
  ],
};

const columnD: Convo = {
  id: "s-columnd",
  title: "Filling column D",
  folder: "fares-sheet",
  branch: "main",
  who: "Gemini CLI",
  model: "Gemini 2.5 Pro",
  owner: "peika",
  session: "Filling column D",
  at: minsAgo(3),
  parts: [
    you("Fill column D of fares-2027.csv with the 2027 fares from the Fares table. Leave a cell blank if you can't find the route.", 11),
    tool("eye", "Read fares-2027.csv", 10, { result: "48 rows" }),
    tool("eye", "Read the Fares table", 8, { result: "52 routes" }),
    said("I matched 46 of the 48 routes by name. Two (`town-west` and `north-far`) aren't in the Fares table; the 2027 prices may only be on the ferry company's site.", 5),
    tool("pencil", "Edited fares-2027.csv", 3, { result: "46 cells", edits: [COLUMN] }),
  ],
};

const checks: Convo = {
  id: "s-checks",
  title: "Summer page checks",
  folder: "summer-site",
  branch: "chore/page-checks",
  who: "Codex",
  model: "GPT-5 Codex",
  owner: "peika",
  session: "Summer page checks",
  at: minsAgo(4),
  parts: [
    you("Watch the summer pages while the others work on them: run the linter and the link checker whenever a page changes, and tell me what breaks.", 34),
    tool("terminal", "Ran npm run lint", 30, { result: "no problems" }),
    tool("terminal", "Ran npm run check-links", 21, { result: "86 links, all fine" }),
    tool("terminal", "Ran npm run lint", 8, { result: "1 warning", output: "src/pages/timetable.html\n  18:3  warning  <img> has no alt text  a11y/alt-text\n\n✖ 1 problem (0 errors, 1 warning)" }),
    said("One warning on the new timetable page: the ferry photo has no **alt** text. It's Timetable's file, so I've left it to that session; say the word and I'll fix it here.", 7),
    tool("eye", "Watching src/pages for changes", 4),
  ],
};

/** What “Summer pages” does while you watch it: it finishes the last page and checks it. */
const SUMMER_ALIVE: Step[] = [
  { wait: 1400, tool: { icon: "eye", label: "Read src/pages/ferries.html" }, ms: 700 },
  { wait: 500, tool: { icon: "pencil", label: "Created src/pages/events.html", result: "+58" }, ms: 1500 },
  { wait: 600, tool: { icon: "terminal", label: "Ran npm run build", result: "built in 2.1 s", output: "vite v6.0.3 building for production...\n✓ 52 modules transformed.\n✓ built in 2.09s" }, ms: 2200 },
  {
    wait: 700,
    say: "All six pages are in: **Beaches**, **Walks**, **Eat**, **Stay**, **Ferries** and **Events**. The build is clean.\n\nBefore I commit I'd like to run the tests once more, so I'll ask you for `npm test`.",
    edits: [SUMMER, STYLES],
  },
];

export const SESSIONS: SessionInfo[] = [
  { name: "Summer pages", agent: "Claude Code", folder: "summer-site", branch: "feat/summer-pages", started: 26, state: "working", convo: summerPages, alive: SUMMER_ALIVE },
  { name: "Timetable", agent: "Claude Code", folder: "summer-site", branch: "feat/timetable", started: 19, state: "working", convo: timetable },
  { name: "Filling column D", agent: "Gemini CLI", folder: "fares-sheet", branch: "main", started: 11, state: "working", convo: columnD },
  { name: "Summer page checks", agent: "Codex", folder: "summer-site", branch: "chore/page-checks", started: 34, state: "working", convo: checks },
];
export const sessionOf = (name: string): SessionInfo | undefined => SESSIONS.find((s) => s.name === name);

/** The files a session touched, newest first, each once. */
export function touched(c: Convo): Edit[] {
  const seen = new Map<string, Edit>();
  for (const p of [...c.parts].reverse()) for (const e of (p.kind === "tool" || p.kind === "agent" ? p.edits : undefined) ?? []) if (!seen.has(e.path)) seen.set(e.path, e);
  return [...seen.values()];
}

// ── The chats (Chats' list) ──────────────────────────────────────────────

export const CHATS: Convo[] = [
  ...SESSIONS.map((s) => s.convo),
  {
    id: "c-planning",
    title: "Timetable planning",
    folder: "summer-site",
    branch: "main",
    who: "Claude Code",
    model: "Opus 5",
    owner: "app",
    claude: { folder: "summer-site", effort: "high", mode: "plan" },
    at: minsAgo(95),
    parts: [
      you("How should the timetable page get its data? The CSV changes twice a year.", 100),
      said("Read it at **build time**. Twice a year is rare enough that a rebuild is the simplest thing that works, and the page stays a plain HTML file:\n\n- no fetch on the page, so it works offline on the quay\n- the build fails loudly if the CSV is malformed\n- one place to change: `data/timetable.csv`\n\nIf it ever changes daily, move to a small JSON file the page fetches.", 95),
    ],
  },
  {
    id: "c-tiles",
    title: "Fix the ferry map tiles",
    folder: "summer-site",
    branch: "fix/map-tiles",
    who: "Claude Code",
    model: "Sonnet 5.5",
    owner: "terminal",
    claude: { folder: "summer-site", effort: "", mode: "acceptEdits" },
    at: minsAgo(60 * 26),
    parts: [
      you("the map tiles are blurry on retina screens", 60 * 26 + 6),
      tool("eye", "Read src/map.ts", 60 * 26 + 5),
      said("The tiles are requested at 1×. Asking for `@2x` tiles when `devicePixelRatio > 1` fixes it:\n\n```ts\nconst scale = window.devicePixelRatio > 1 ? \"@2x\" : \"\";\nconst url = `${TILES}/${z}/${x}/${y}${scale}.png`;\n```", 60 * 26, [{ path: "src/map.ts", add: 2, del: 1, diff: [["-", 31, "const url = `${TILES}/${z}/${x}/${y}.png`;"], ["+", 31, "const scale = window.devicePixelRatio > 1 ? \"@2x\" : \"\";"], ["+", 32, "const url = `${TILES}/${z}/${x}/${y}${scale}.png`;"]] }]),
    ],
  },
  {
    id: "c-fares",
    title: "Fares for 2027",
    folder: "fares-sheet",
    who: "Claude Code",
    model: "Sonnet 5.5",
    owner: "peika",
    claude: { folder: "fares-sheet", effort: "medium", mode: "default" },
    at: minsAgo(60 * 50),
    parts: [
      you("What changed between the 2026 and 2027 fares?", 60 * 50 + 3),
      said("Most routes go up by **6 to 7 %**. Two exceptions:\n\n- `town-north` child fares stay at 2.20\n- cars on `town-east` go from 24.00 to 26.50 (+10 %)", 60 * 50),
    ],
  },
  {
    id: "c-slow",
    title: "Why is the build slow",
    folder: null,
    who: "Peika",
    model: "Llama 3.2 3B",
    owner: "peika",
    at: minsAgo(40),
    parts: [
      you("why is the build slow", 41),
      said("From what's on screen, the build spends most of its time on **image optimisation**: 38 JPEGs are re-encoded on every run.\n\nTwo easy wins:\n1. Cache the optimised images (`vite-imagetools` can)\n2. Skip optimisation in dev", 40),
    ],
  },
  {
    id: "c-tides",
    title: "Tide tables explained",
    folder: null,
    who: "Anthropic",
    model: "Claude Opus 5",
    owner: "peika",
    at: minsAgo(60 * 74),
    parts: [
      you("Explain how to read a tide table in two sentences, for the Walks page.", 60 * 74 + 2),
      said("A tide table lists each day's **high and low water** with their times and heights in metres. Plan a coastal walk for the hours around low water, and be off the sands before the tide turns.", 60 * 74),
    ],
  },
];

// ── Pull requests, by folder ─────────────────────────────────────────────

export interface Pull {
  /** A number on GitHub; none for a local branch not yet pushed. */
  n?: number;
  title: string;
  branch: string;
  state: "open" | "draft" | "local";
  checks?: "pass" | "fail" | "run";
}
export const PULLS: Record<string, Pull[]> = {
  "summer-site": [
    { n: 42, title: "Summer pages", branch: "feat/summer-pages", state: "draft", checks: "run" },
    { n: 41, title: "Timetable page", branch: "feat/timetable", state: "open", checks: "pass" },
    { n: 39, title: "Sharper map tiles", branch: "fix/map-tiles", state: "open", checks: "fail" },
    { title: "Page checks", branch: "chore/page-checks", state: "local" },
  ],
  "fares-sheet": [{ n: 7, title: "Fares for 2027", branch: "main", state: "open", checks: "pass" }],
};

// ── What each says back (Send) ───────────────────────────────────────────

const short = (s: string): string => (s.length > 60 ? `${s.slice(0, 57)}…` : s);

/** The steps of an answer to `text`: an agent in a folder looks and works first; a chat model just answers. */
export function reply(c: Convo, text: string): Step[] {
  const q = text.toLowerCase();
  if (!c.folder) {
    const code = /code|function|css|regex|script|example/.test(q);
    return [
      {
        wait: 700,
        say: code
          ? `Here's a small example for “${short(text)}”:\n\n\`\`\`ts\nexport function nextSailing(times: string[], now = new Date()): string | undefined {\n  const hhmm = now.toTimeString().slice(0, 5);\n  return times.find((t) => t > hhmm);\n}\n\`\`\`\n\nIt returns the first time after now, or nothing after the last boat.`
          : `Good question. In short: **it depends on what you need it for**, but here's how I'd think about it.\n\n- Start from what the reader wants to do with “${short(text)}”\n- Keep the first sentence plain; details can follow\n- If it's for the summer pages, one short paragraph is enough\n\nWant me to draft the paragraph?`,
      },
    ];
  }
  const tests = /test|check|lint/.test(q);
  const fix = /fix|change|rename|add|alt|make/.test(q);
  const steps: Step[] = [{ wait: 500, tool: { icon: "eye", label: c.folder === "fares-sheet" ? "Read fares-2027.csv" : "Read src/pages/timetable.html" }, ms: 700 }];
  if (fix) {
    steps.push({ wait: 400, tool: { icon: "pencil", label: "Edited src/pages/timetable.html", result: "+1 −1", edits: [ALT] }, ms: 1200 });
  }
  if (tests || fix) {
    steps.push({ wait: 400, tool: { icon: "terminal", label: "Ran npm test", result: "12 passed", output: " Test Files  3 passed (3)\n      Tests  12 passed (12)\n   Duration  1.21s" }, ms: 1800 });
  }
  steps.push({
    wait: 500,
    say: fix
      ? `Done: the ferry photo now has alt text (“The morning ferry at Town quay”), and the tests still pass. One line changed in \`src/pages/timetable.html\`.`
      : tests
        ? "The tests pass: **12 of 12**. Nothing else changed since the last run."
        : `On “${short(text)}”: I'll keep it in mind for this session. For now I'm carrying on with what I was doing; tell me if it should come first.`,
    edits: fix ? [ALT] : undefined,
  });
  return steps;
}

/** A new chat's first title: its first words. */
export const titleOf = (text: string): string => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 38 ? `${t.slice(0, 36).replace(/\s\S*$/, "")}…` : t;
};

// ── After an answer in the request window ────────────────────────────────

/** What a session does once you have answered its request (never before: the window's click is the answer). */
export function afterAnswer(askId: string, kind: "allow" | "always" | "deny" | "decide" | "note" | "answer", answer?: string): Step[] {
  const yes = kind === "allow" || kind === "always";
  if (askId === "npm-test")
    return yes
      ? [
          { wait: 600, tool: { icon: "terminal", label: "Ran npm test -- --watch=false", result: "14 passed", output: " Test Files  4 passed (4)\n      Tests  14 passed (14)\n   Duration  1.32s" }, ms: 1800 },
          { wait: 500, say: "All **14 tests** pass, the two new ones included. The summer pages are ready for a look: `npm run preview` serves them on port 4173." },
        ]
      : [{ wait: 500, say: kind === "note" ? "Understood, I won't run the tests. I've read your note and will leave them for you." : "Okay, no tests. The pages build cleanly; run `npm test` yourself when it suits you." }];
  if (askId === "edit-nav")
    return yes
      ? [
          { wait: 500, tool: { icon: "pencil", label: "Edited src/nav.html", result: "+2 −1", edits: [NAV] }, ms: 1000 },
          { wait: 400, say: "The menu now links to **Timetable** and **Fares**. That was the last step: the timetable is done.", edits: [NAV] },
        ]
      : [{ wait: 500, say: "I've left `src/nav.html` as it was. The timetable page works at `/timetable`; it just isn't in the menu yet." }];
  if (askId === "fetch-fares")
    return yes
      ? [
          { wait: 500, tool: { icon: "globe", label: "Opened islandferries.example/fares/2027", result: "2 fares found" }, ms: 1400 },
          { wait: 300, tool: { icon: "pencil", label: "Edited fares-2027.csv", result: "2 cells", edits: [COLUMN] }, ms: 900 },
          { wait: 400, say: "Found both: `town-west` is **5.10** and `north-far` is **7.80**. Column D is complete." },
        ]
      : [{ wait: 500, say: "I won't open the site. The two cells stay blank, marked in yellow so they're easy to find." }];
  if (askId === "page-name")
    return [{ wait: 500, say: answer ? `Thanks, it's **${answer}**. I'll check the page under that name once Timetable has made it.` : "I'll call it **Timetable**, as the menu does." }];
  return [];
}

/** A finished session (its note said so): done, with a last word. */
export function finishSession(s: SessionInfo): void {
  if (s.state !== "working") return;
  s.state = "done";
  s.alive = undefined;
  s.convo.parts.push(
    s.name === "Summer pages"
      ? { kind: "agent", text: "Done. All six summer pages are in and the tests pass; **3 files changed**. They're ready for your review.", at: Date.now(), edits: [SUMMER, STYLES] }
      : { kind: "agent", text: "Done. Filled **48 fares** from the Fares table; 2 were left blank (`town-west`, `north-far`) and marked in yellow.", at: Date.now(), edits: [COLUMN] },
  );
}
/** A session that stopped on an error (its note said so). */
export function failSession(s: SessionInfo): void {
  if (s.state !== "working") return;
  s.state = "failed";
  s.convo.parts.push(
    { kind: "tool", icon: "terminal", label: "Ran npm run lint", result: "2 errors", ok: false, output: "src/pages/timetable.html\n  18:3  error  <img> has no alt text   a11y/alt-text\n  52:1  error  Unclosed <tr>           html/close-tags\n\n✖ 2 problems (2 errors, 0 warnings)", at: Date.now() },
    { kind: "agent", text: "I stopped: **npm run lint** failed with 2 errors in `timetable.html` (a missing alt, an unclosed tag). Tell me to fix them, or leave them to the Timetable session.", at: Date.now() },
  );
}
