// The Koro glass look on its own: the theme shell (src/shell/) on the
// stand-in host, over a plain desktop, with the prototype's dev panel. Only
// what is ported to glass is driven from here; the old look's scenes stay in
// bar-preview.html. Not part of the app bundle; nothing in the app imports it.
//
//   npm run dev, then /dev/glass.html     (?lang=fr  ?text=200  ?dev=0 starts with the panel closed)
//   npm run glass:desktop                 (the same page over the real desktop, proto-shell/)
//
// The dev panel opens and closes with ` or Ctrl+`, wherever the focus is: it
// is caught before anything else (capture), as the bar's box keeps its keys to
// itself. A bare ` in a textarea still types; Ctrl+` works there too.
//
// A part ported to glass adds its own group of buttons with one call, below
// the ones here, under a header named after the part:
//
//   devGroup("Home", [
//     ["Home open", () => { fresh(); openHome(); }],
//     ["Home, nothing running", () => { fresh(idle); openHome(); }],
//     // A third item marks the button pressed while it returns true:
//     ["Folded", () => fold(true), () => folded()],
//   ]);
//
// An action may return a string: it is shown on the panel's status line.
// `fresh(set?, asking?)` mounts the theme anew on a new stand-in (set: what to change
// in it first; asking: keep the sample's agents' questions); `stand`, `view` (to show a state the stand-in cannot reach)
// and `handle` are the ones on show now. Calling devGroup again with the same
// title adds a row under the same header.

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
import "./glass.css";
import { createStandIn, ours, outside, yes, no, type Snapshot, type StandIn, type ThemeHost, type TurnState } from "../src/contract/index";
import { mountBar, type BarHandle } from "../src/shell/bar";
import { DEFAULT_SETTINGS } from "../src/core/state";
import { createPlainSettings } from "../src/plain-settings";
import type { SectionId } from "../src/shell/settings-model";
import { pickedLocale } from "./lang";
import { desktop } from "./glass-desktop";
import { handCamera } from "../src/hand/camera";
import { calm, div, heldHost, idle, settled, type HeldHost } from "./stand-kit";

const params = new URLSearchParams(location.search);
const root = document.documentElement;

// The page's own animation frames, counted from here on: at rest the theme asks for none.
let pageFrames = 0;
const askFrame = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
  pageFrames += 1;
  return askFrame(callback);
}) as typeof window.requestAnimationFrame;

// ------------------------------------------------------------ the page

const frame = div("gl-frame");
const wall = div("gl-desk", div("gl-window", "A window on the desktop, behind the bar."), div("gl-window", "Another window."), div("gl-window", "A third one."));
document.body.append(wall, frame);

const locale = pickedLocale();
type Motion = "follow" | "full" | "reduced";
let motion: Motion = "follow";
// Words sent to Koro play a sample turn (Thinking, then Done), as the prototype does.
let stand: StandIn = createStandIn({ turns: true });
let view: HeldHost = heldHost(stand);
let handle: BarHandle | null = null;

const theme = (): HTMLElement | null => frame.querySelector<HTMLElement>(".pk-bar-theme");

/**
 * Mounts the theme anew on a fresh stand-in: what `set` changes first, and the
 * page's motion choice. The sample's agents' questions are left out (nobody
 * asks) unless `asking`.
 */
function fresh(set: (stand: StandIn) => void = calm, asking = false): void {
  handle?.dispose();
  stand = createStandIn({ turns: true });
  if (motion !== "follow") void stand.ask({ type: "set-motion", motion });
  set(stand);
  view = heldHost(stand, asking ? {} : { patch: settled });
  // Settings → Size zooms the page on the desktop (glass-desktop.ts).
  stand.subscribe(() => desk?.changed());
  // The shell's press areas reach the desktop side as they reach a real host.
  const host: ThemeHost = {
    ...view.host,
    ask: (request) => {
      if (request.type === "set-press-areas" && request.size === (theme()?.dataset["size"] ?? "rest")) desk?.areas(request.areas);
      return view.host.ask(request);
    },
  };
  // V, Try again: the voice listens again, as the app's microphone would; the sample is the oven sentence.
  // Review: Koro's own request window opens (the preview page stands for it); it answers nothing.
  handle = mountBar(frame, host, { locale, camera: handCamera(), startup: new URLSearchParams(location.search).has("startup"), onHome() {}, onTalk: () => stand.controls.playTurn("oven"), onChats: () => handle?.openChats(), onReview: (id) => openWindow(id) });
  syncPanel();
}

// Away from what the theme draws Koro's window lets clicks through, so Koro sends it the pointer: the frame stands in for that here.
frame.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse") return;
  const box = frame.getBoundingClientRect();
  stand.controls.cursorAt({ x: event.clientX - box.left, y: event.clientY - box.top });
});
frame.addEventListener("pointerleave", () => stand.controls.cursorAt(null));

// ------------------------------------------------------------ the dev panel

type DevAction = () => void | string;
type DevButton = readonly [label: string, run: DevAction, pressed?: () => boolean];

const panel = div("gl-dev");
panel.id = "dev";
panel.setAttribute("role", "region");
panel.setAttribute("aria-label", "Dev panel");
const status = div("gl-dev-status");
status.setAttribute("aria-live", "polite");
const meter = div("meter");
const counted = div("meter");
const groups = div("gl-dev-groups");
const sync: (() => void)[] = [];

/** A header named after a part, and a row of its buttons (see the top of this file). */
function devGroup(title: string, buttons: readonly DevButton[]): void {
  let head = [...groups.querySelectorAll("h4")].find((one) => one.textContent === title);
  if (!head) {
    head = document.createElement("h4");
    head.textContent = title;
    groups.append(head);
  }
  const row = div("grp");
  for (const [label, run, pressed] of buttons) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    if (pressed) sync.push(() => button.classList.toggle("sel", pressed()));
    // A click must not take the focus: what a button opens in the bar (its
    // suggestions, its menu) closes when the bar's box loses it.
    button.addEventListener("mousedown", (e) => e.preventDefault());
    button.addEventListener("click", () => {
      let said: void | string;
      try {
        said = run();
      } catch (err) {
        said = `${label}: ${String(err)}`;
        console.error(err);
      }
      status.textContent = typeof said === "string" ? said : label;
      syncPanel();
    });
    row.append(button);
  }
  // After the header's last row: the next title's header comes after it.
  let at: Element = head;
  while (at.nextElementSibling && at.nextElementSibling.tagName !== "H4") at = at.nextElementSibling;
  at.after(row);
}

const key = (text: string): HTMLElement => {
  const k = document.createElement("kbd");
  k.textContent = text;
  return k;
};
const hd = document.createElement("h4");
hd.className = "dev-hd";
const hdName = document.createElement("span");
hdName.textContent = "Koro glass · dev";
const hdKey = document.createElement("span");
hdKey.className = "dev-key";
hdKey.title = "` or Ctrl+` opens and closes this panel (click the bar first in the desktop shell)";
hdKey.append(key("`"), " or ", key("Ctrl"), key("`"));
hd.append(hdName, hdKey);
const countButton = document.createElement("button");
countButton.type = "button";
countButton.textContent = "Count frames for 2 s";
countButton.addEventListener("click", countFrames);
const note = div("gl-dev-note", "The glass look is dark only: Theme changes the desktop behind it.");
panel.append(hd, groups, note, status, meter, counted, div("grp gl-dev-count", countButton));
document.body.append(panel);

let meterTimer = 0;
// ---- Settings: the sections, the search, the hotkeys and the states.
const settingsAt = (section?: SectionId, set: (stand: StandIn) => void = calm): void => {
  fresh(set);
  handle?.settings.open(section);
};
const settingsFromHome = (): void => {
  homeWith(calm, true);
  [...frame.querySelectorAll<HTMLElement>(".pk-home-ib")].at(-1)?.click();
  if (handle?.settings.shown() !== true) handle?.settings.open();
};
const settingsSearch = (): void => {
  settingsAt("general");
  const input = frame.querySelector<HTMLInputElement>(".pk-set-search");
  if (!input) return;
  input.value = "sound";
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const settingsDown = (): void => {
  fresh(calm);
  const away = { state: "unavailable" as const, words: ours("Not available in this look yet.") };
  view.hold({ prefs: { ...snap().prefs, feed: away } });
  handle?.settings.open("notifications");
};
const settingsLacking = (section: SectionId): void => {
  fresh(calm);
  view.hold({ prefs: { ...snap().prefs, settings: undefined, lists: undefined } });
  handle?.settings.open(section);
};
/** The app's own rows (src/plain-settings.ts) as the app gives them, with a connected server and a few words for Flow. */
const settingsOwn = (section: SectionId): void => {
  fresh(calm);
  const app = { ...DEFAULT_SETTINGS, ollamaUrl: "http://127.0.0.1:11434", flow: { ...DEFAULT_SETTINGS.flow, dictionary: ["Koro", "Tauri"], replacements: [["cloud code", "Claude Code"] as [string, string]], styles: [["slack", "sentences"] as [string, string]] } };
  view.hold({ prefs: { ...snap().prefs, ...createPlainSettings().areas(app) } });
  handle?.settings.open(section);
};
const press = (init: KeyboardEventInit): void => void window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
const record = (init: KeyboardEventInit | null, which = 0): void => {
  settingsAt("hotkeys");
  frame.querySelectorAll<HTMLElement>(".pk-set-hk[aria-label*=\"Press to change\"]")[which]?.click();
  if (init) press(init);
};
devGroup("Settings", [
  ["Open from Home", settingsFromHome],
  ["Open (the menu's Settings)", () => settingsAt()],
  ["General", () => settingsAt("general")],
  ["Appearance", () => settingsAt("appearance")],
  ["Agents", () => settingsAt("agents")],
  ["Voice", () => settingsAt("voice")],
]);
devGroup("Settings", [
  ["Permissions", () => settingsAt("permissions")],
  ["Notifications", () => settingsAt("notifications")],
  ["Integrations", () => settingsAt("integrations")],
  ["Hotkeys", () => settingsAt("hotkeys")],
  ["About", () => settingsAt("about")],
]);
devGroup("Settings", [
  ["Search: sound", settingsSearch],
  ["Prefs not available", settingsDown],
  ["General: host keeps none", () => settingsLacking("general")],
  ["Agents: host keeps none", () => settingsLacking("agents")],
  ["Chat: the app's rows", () => settingsOwn("chat")],
  ["Voice: the app's rows", () => settingsOwn("voice")],
  ["Dictation: the app's rows", () => settingsOwn("dictation")],
  ["Hotkeys: the app's rows", () => settingsOwn("hotkeys")],
  ["Voice: host keeps none", () => settingsLacking("voice")],
  ["Integrations: host keeps none", () => settingsLacking("integrations")],
  ["Record a hotkey", () => record(null)],
  ["Press Ctrl+Alt+T", () => record({ key: "t", ctrlKey: true, altKey: true })],
  ["Press Ctrl+K (refused)", () => record({ key: "k", ctrlKey: true })],
  ["Press Win+T (refused)", () => record({ key: "t", metaKey: true })],
  ["Press a bare Enter (refused)", () => record({ key: "Enter" })],
  ["Press a taken key", () => record({ key: " ", code: "Space", ctrlKey: true, shiftKey: true }, 2)],
]);
devGroup("Settings", [
  ["Reduced: Settings", () => (setMotion("reduced"), settingsAt("appearance"))],
  ["Motion: full again", () => setMotion("full")],
  ["Esc", () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))],
]);

const runningCss = (): number => document.getAnimations().filter((a) => a.playState === "running").length;
function syncPanel(): void {
  for (const one of sync) one();
  window.clearInterval(meterTimer);
  if (panel.classList.contains("on")) {
    const show = (): void => {
      meter.textContent = `form ${handle?.rest.form() ?? "-"} · needs ${handle?.needs.shown() === true ? "up" : "no"} · cards ${handle?.notes.shown() ?? 0}+${handle?.notes.more() ?? 0} · ask ${handle?.voice.face() ?? "-"} · frames ${(handle?.rest.frames() ?? 0) + (handle?.voice.frames() ?? 0) + (handle?.home.frames() ?? 0)} · loop ${handle?.rest.pending() === true || handle?.voice.pending() === true || handle?.home.pending() === true ? "running" : "still"} · css ${runningCss()}`;
    };
    show();
    // Only while the panel is open: closed, the page is as still as the theme.
    meterTimer = window.setInterval(show, 500);
  }
  desk?.changed();
}

/** The bar's frames over 2 s, the page's, and the CSS animations running: at rest all three are 0 (no CPU). */
function countFrames(): void {
  const bar0 = handle?.rest.frames() ?? 0;
  const voice0 = handle?.voice.frames() ?? 0;
  const home0 = handle?.home.frames() ?? 0;
  const page0 = pageFrames;
  counted.textContent = "counting…";
  window.setTimeout(() => {
    const bar = (handle?.rest.frames() ?? 0) - bar0 + (handle?.voice.frames() ?? 0) - voice0 + (handle?.home.frames() ?? 0) - home0;
    const pending = handle?.rest.pending() === true || handle?.voice.pending() === true || handle?.home.pending() === true;
    counted.textContent = `${bar} frames (the bar's loops), ${pageFrames - page0} page frames, ${runningCss()} CSS animations in 2 s; a frame pending: ${pending ? "yes" : "no"}`;
  }, 2000);
}

// ` or Ctrl+`, caught before the bar's box (capture). A bare ` in a textarea types.
window.addEventListener(
  "keydown",
  (e) => {
    const tick = e.key === "`" || e.code === "Backquote";
    if (!tick || e.altKey || e.metaKey || e.shiftKey || e.repeat) return;
    if (!e.ctrlKey && (e.target as Element | null)?.matches?.("textarea")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    panel.classList.toggle("on");
    syncPanel();
  },
  true,
);

// ------------------------------------------------------------ the bar at rest

const rest = (): BarHandle["rest"] | null => handle?.rest ?? null;
const snap = (): Snapshot => view.host.snapshot();
const ask = (request: Parameters<ThemeHost["ask"]>[0]): void => {
  void stand.ask(request);
};

/** Types into the bar's box, as a person would: the suggestions open. */
function typeAsk(text: string): void {
  fresh();
  const input = frame.querySelector<HTMLInputElement>(".pk-rest-ask");
  if (!input) return;
  input.focus();
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const click = (selector: string): boolean => {
  const el = frame.querySelector<HTMLElement>(selector);
  el?.click();
  return el !== null;
};
const waits = (agent: string, sessionId: string, summary: string): void => {
  stand.controls.setSessionState(sessionId, "needs-you");
  view.hold({ requests: [...snap().requests.filter((one) => one.sessionId !== sessionId), { id: `r-${sessionId}`, sessionId, from: agent, summary }] });
};
const running = (): number => snap().sessions.filter((one) => one.state === "working").length;

devGroup("Bar at rest", [
  ["Resting", () => fresh()],
  [
    "Four running",
    () => {
      view.hold({ ...settled(snap()), requests: [] });
      stand.controls.resolveRequest("r-1");
      if (!snap().sessions.some((one) => one.id === "s-docs")) stand.controls.addSession({ id: "s-docs", title: "docs", agent: { id: "claude-code", name: "Claude Code", color: "#D97757" }, state: "working", detail: "Writing a page" });
      for (const one of snap().sessions) stand.controls.setSessionState(one.id, "working");
      return `Four running: ${running()} sessions working`;
    },
    () => running() === 4 && snap().requests.length === 0,
  ],
  [
    "Nothing running",
    () => {
      view.hold({ ...settled(snap()), requests: [] });
      idle(stand);
      for (const one of snap().sessions) stand.controls.setSessionState(one.id, "done");
    },
    () => running() === 0 && snap().requests.length === 0,
  ],
  ["Something waits", () => waits("Claude Code", "s-peika", "Claude Code wants to run npm test")],
  ["Codex needs you", () => fresh(() => {}, true)],
]);
devGroup("Bar at rest", [
  ["Ask “su”", () => typeAsk("su")],
  ["Ask, no match", () => typeAsk("why is the build slow")],
  ["Ask, empty", () => typeAsk("")],
  [
    "Open the menu",
    () => {
      fresh();
      click(".pk-rest-more");
    },
  ],
  [
    "Open Capabilities",
    () => {
      fresh();
      click(".pk-rest-more");
      click(".pk-menu-caps");
    },
  ],
]);
devGroup("Bar at rest", [
  ["Quiet on", () => ask({ type: "set-quiet", on: true }), () => snap().quick.quiet],
  ["Quiet off", () => ask({ type: "set-quiet", on: false }), () => !snap().quick.quiet],
  ["Hidden 1 h", () => ask({ type: "hide-for", minutes: 60 }), () => (snap().prefs.hiddenUntil ?? 0) > Date.now()],
  [
    "Idle now",
    () => {
      rest()?.shrinkNow();
      const form = rest()?.form() ?? "-";
      return form === "small" ? "Idle now: the small form" : `Idle now: it stays ${form} (something needs you, or it is hidden or in Quiet)`;
    },
  ],
]);
devGroup(
  "Bar at rest",
  [100, 300, 500].map((ms): DevButton => [
    `Waking, still at ${ms} ms`,
    () => {
      rest()?.wakeAt(ms);
      // Reduced motion has no wake: the bar is simply full again.
      if (theme()?.dataset["motion"] === "reduced") return "Motion is reduced here: there is no wake to hold (press Motion: full)";
      return `Waking, held still ${ms} ms in (of 640); Resting lets it go`;
    },
  ]),
);

// ------------------------------------------------------------ Home

/** Ctrl+Shift+K, as a person presses it: Home opens under the resting bar. */
const openHome = (): void => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "K", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
/** Home on a stand-in that has been changed first. */
const homeWith = (set: (stand: StandIn) => void = calm, asking = false): void => {
  fresh(set, asking);
  openHome();
};
const homeEmpty = (): void => {
  fresh(calm);
  view.hold({
    ...settled(snap()),
    timers: { ...snap().timers, items: [] },
    today: { ...snap().today, cards: [] },
    happened: { ...snap().happened, items: [] },
    shelf: { ...snap().shelf, items: [] },
    music: { ...snap().music, track: null, playing: false, position: null },
    usage: { ...snap().usage, meters: [] },
  });
  openHome();
};
const homeDown = (): void => {
  fresh(calm);
  const away = { state: "unavailable" as const, words: ours("Not available in this look yet.") };
  view.hold({ jobs: { ...snap().jobs, feed: away }, timers: { ...snap().timers, feed: away }, music: { ...snap().music, feed: away }, usage: { ...snap().usage, feed: away }, today: { ...snap().today, feed: away }, happened: { ...snap().happened, feed: away }, shelf: { ...snap().shelf, feed: away }, quick: { ...snap().quick, feed: away } });
  openHome();
};
const dropFile = (done: boolean): string => {
  const target = theme();
  if (!target) return "no theme";
  const data = new DataTransfer();
  data.items.add(new File(["x"], "notes.txt"));
  target.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: data }));
  if (done) target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
  return done ? "Dropped: Put on the shelf. (it fades after 3 s)" : "A file over the window: the bar is a target (leave it with a drop or Esc)";
};
const homeLinks = (which: number): void => {
  const rows = [...frame.querySelectorAll<HTMLElement>(".pk-hc-lrow")];
  rows[which]?.click();
};
const narrow = (): string => {
  const w = theme()?.getBoundingClientRect().width ?? 0;
  return `The window is ${Math.round(w)} px wide: Home is ${w < 900 ? "one column" : "three columns"} here. Resize the browser to 800 px for the narrow form.`;
};

devGroup("Home", [
  ["Home open", () => homeWith(calm, true)],
  ["Home busy", () => { fresh(calm, true); waits("Claude Code", "s-peika", "Claude Code wants to run npm test"); openHome(); }],
  ["Home, nothing running", () => homeWith(idle)],
  ["Home, feeds unavailable", homeDown],
  ["Empty cards fold", homeEmpty],
]);
devGroup("Home", [
  ["Quiet on", () => ask({ type: "set-quiet", on: true }), () => snap().quick.quiet],
  ["Quiet off", () => ask({ type: "set-quiet", on: false }), () => !snap().quick.quiet],
  ["Music: playing", () => stand.controls.setMusic({ playing: true })],
  ["Music: paused", () => stand.controls.setMusic({ playing: false })],
  ["What happened open", () => homeLinks(0)],
  ["Shelf open", () => homeLinks(1)],
]);
devGroup("Home", [
  ["A file over the window", () => dropFile(false)],
  ["Drop a file", () => dropFile(true)],
  ["Narrow: how wide", narrow],
  ["Reduced: Home", () => (setMotion("reduced"), homeWith(calm, true))],
  ["Motion: full again", () => setMotion("full")],
  ["Esc", () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))],
]);

// ------------------------------------------------------------ A session's detail and Chats

const MD_SAMPLE = [
  "# A heading",
  "",
  "Some **bold**, `inline code`, a [link](https://example.com) and a [bad one](javascript:alert(1)).",
  "",
  "- one",
  "- two, with `code`",
  "",
  "1. first",
  "2. second",
  "",
  "```ts",
  "const total = fares.reduce((sum, f) => sum + f.price, 0);",
  "```",
  "",
  "<script>alert(1)</script>",
  "",
  "![an image](https://example.com/a.png)",
].join("\n");
const addPart = (text: string): void => {
  const part = { kind: "agent" as const, id: `md-${Date.now()}`, text: outside(text), at: Date.now(), who: null, edits: [], streaming: false };
  view.hold({ chats: { ...snap().chats, items: snap().chats.items.map((c) => (c.id === "c-peika" ? { ...c, parts: [...c.parts, part] } : c)) } });
};
const detailOf = (id: string, from?: (stand: StandIn) => void): void => {
  fresh(from ?? calm, true);
  handle?.openDetail(id);
};
const chatsOf = (opts: Parameters<BarHandle["openChats"]>[0] = {}, from?: (stand: StandIn) => void): void => {
  fresh(from ?? calm, true);
  handle?.openChats(opts);
};
const away = (): { state: "unavailable"; words: ReturnType<typeof ours> } => ({ state: "unavailable" as const, words: ours("Not available in this look yet.") });
devGroup("Detail and Chats", [
  ["Detail: Claude Code, Stop and a box", () => detailOf("s-peika")],
  ["Detail: waiting on a request", () => detailOf("s-web", (s) => { calm(s); s.controls.setSessionState("s-web", "needs-you"); })],
  ["Detail: Codex (no box, no Stop)", () => detailOf("s-web")],
  ["Detail: Review changes supported", () => { detailOf("s-peika"); view.hold({ details: { ...snap().details, items: snap().details.items.map((d) => ({ ...d, review: yes })) } }); }],
  ["Detail: feed unavailable", () => { detailOf("s-peika"); view.hold({ details: { ...snap().details, feed: away() } }); }],
  ["Detail: open from a Running row", () => { homeWith(calm, true); window.setTimeout(() => frame.querySelector<HTMLElement>(".pk-hc-running .pk-hc-row")?.click(), 700); }],
]);
devGroup("Detail and Chats", [
  ["Chats", () => chatsOf()],
  ["Chats: a conversation with edits", () => chatsOf({ chat: "c-peika" })],
  ["Chats: Markdown samples", () => { chatsOf({ chat: "c-peika" }); window.setTimeout(() => addPart(MD_SAMPLE), 600); }],
  ["Chats: a long line", () => { chatsOf({ chat: "c-peika" }); window.setTimeout(() => addPart(`A long line: ${"x".repeat(900)}`), 600); }],
  ["Chats: the model picker", () => chatsOf({ chat: "c-peika", picker: true })],
  ["Chats: a new chat", () => chatsOf({ fresh: {} })],
  ["Chats: from Claude Code", () => chatsOf({ chat: "c-tiles" })],
  ["Chats: feed unavailable", () => { chatsOf(); view.hold({ chats: { ...snap().chats, feed: away() } }); }],
  ["Chats: no new chat or folder dialog", () => { chatsOf(); view.hold({ chats: { ...snap().chats, newChat: no("Not yet."), chooseFolder: no("Not yet.") } }); }],
]);
devGroup("Detail and Chats", [
  ["A reply streams", () => { chatsOf({ chat: "c-peika" }); window.setTimeout(() => ask({ type: "send-chat", id: "c-peika", text: "Add the fares page to the footer, please." }), 700); }],
  ["Stop the reply", () => ask({ type: "stop-chat", id: "c-peika" })],
  ["Esc", () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))],
]);

// ------------------------------------------------------------ Listening, Thinking, Done

const SENTENCE = "Set a timer for twenty minutes and remind me to check the oven";
const LONG = "Compare the three pages that changed in the summer site today with what was there last week, list every heading that moved, every table that gained or lost a row, and every link that now points somewhere else, then tell me which of them a visitor would notice first and why";
const STEPS: readonly [string, "done" | "working" | "waiting"][] = [
  ["Heard you", "done"],
  ["A timer of 20 minutes, named “Oven”", "done"],
  ["Starting the timer…", "working"],
  ["A reminder when it ends", "waiting"],
];
const turnOf = (patch: Partial<Omit<TurnState, "feed">>): Omit<TurnState, "feed"> => ({
  id: "turn-dev",
  said: { text: outside(SENTENCE), by: "voice" },
  steps: STEPS.map(([label, state], at) => ({ id: `step-${at}`, label: ours(label), state })),
  goesTo: { kind: "here" },
  answer: null,
  stop: yes,
  ...patch,
});
const box = (): HTMLElement | null => frame.querySelector<HTMLElement>(".pk-ask");
/** The voice listens, with what it heard so far (the newest four still pale). */
const listening = (words: string, more: Parameters<StandIn["controls"]["setVoice"]>[2] = {}): void => {
  fresh();
  stand.controls.setVoice("listening", words, more);
};
/** A timer the answer started, so Done shows its ring. */
const ovenTimer = (): string => {
  void stand.ask({ type: "start-timer", minutes: 20, name: "Oven" });
  return stand.snapshot().timers.items.at(-1)?.id ?? "";
};
const ends = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/ [AP]M$/, "");
const doneTimer = (undo: boolean): void => {
  fresh();
  const timerId = ovenTimer();
  stand.controls.setTurn(
    turnOf({
      steps: STEPS.map(([label], at) => ({ id: `step-${at}`, label: ours(label), state: "done" })),
      answer: { line: ours(`Done. Your oven timer ends at ${ends(20)}, and I’ll remind you then.`), text: ours(`Done. Your oven timer ends at ${ends(20)}, and I’ll remind you then.`), undo: undo ? "ha-dev" : null, timerId },
      stop: no("It is done."),
    }),
  );
};
const doneAnswer = (text: string, said: string, away: boolean): void => {
  fresh();
  stand.controls.setTurn(
    turnOf({
      said: { text: outside(said), by: "typed" },
      goesTo: away ? { kind: "agent", id: "claude-code", name: outside("Claude Code") } : { kind: "here" },
      answer: { line: ours(away ? "Sent to Claude Code." : "Here’s what I found."), text: outside(text), undo: null, timerId: null },
      stop: no("It is done."),
    }),
  );
};

devGroup("Listening, Thinking, Done", [
  ["Talk (V): the oven, live", () => (fresh(), stand.controls.playTurn("oven"), "Listening: the words arrive, the pause sends, Thinking, Done")],
  ["Listening, speaking", () => listening("Set a timer for twenty minutes and remind me to")],
  ["Listening, every word", () => listening(SENTENCE)],
  ["Sending in a moment", () => listening(SENTENCE, { final: true, sending: { since: Date.now(), until: Date.now() + 1500 } })],
  ["Heard nothing, live", () => (fresh(), stand.controls.playTurn("silence"), "Listening to silence: in 3.6 s, I didn’t catch that")],
  [
    "Heard nothing",
    () => {
      fresh();
      stand.controls.setVoice("listening");
      stand.controls.setVoice("ready", undefined, { heard: "It was quiet: I heard no words." });
    },
  ],
]);
devGroup("Listening, Thinking, Done", [
  ["Thinking, here", () => (fresh(), stand.controls.setTurn(turnOf({})))],
  [
    "Thinking, sending to an agent",
    () => {
      fresh();
      stand.controls.setTurn(
        turnOf({
          said: { text: outside("Fix the failing test in summer-site"), by: "typed" },
          steps: [
            { id: "a", label: ours("Read it"), state: "done" },
            { id: "b", label: ours("Opening Claude Code in summer-site"), state: "done" },
            { id: "c", label: ours("Sending it to Claude Code…"), state: "working" },
            { id: "d", label: ours("Watching for its answer"), state: "waiting" },
          ],
          goesTo: { kind: "agent", id: "claude-code", name: outside("Claude Code") },
        }),
      );
    },
  ],
  ["Typed: timer 5, live", () => (fresh(), void stand.ask({ type: "send-words", text: "timer 5", to: { kind: "peika" } }), "Typed “timer 5”: Thinking step by step, then Done")],
  ["Typed: a question, live", () => (fresh(), stand.controls.playTurn("peika"))],
  ["Typed: to Claude Code, live", () => (fresh(), stand.controls.playTurn("agent"))],
  [
    "Stop",
    () => {
      fresh();
      stand.controls.playTurn("timer");
      window.setTimeout(() => frame.querySelector<HTMLButtonElement>(".pk-think-stop")?.click(), 900);
      return "Thinking, then Stop at 0.9 s: nothing is set, the box folds";
    },
  ],
]);
devGroup("Listening, Thinking, Done", [
  ["Done, with Undo", () => doneTimer(true)],
  ["Done, without Undo", () => doneAnswer("Three pages changed today: the home page, the fares table and the contact form.", "What changed in the summer site today?", false)],
  ["Done, sent to an agent", () => doneAnswer("Claude Code has it in summer-site · I’ll tell you when it answers", "Fix the failing test in summer-site", true)],
  ["Done, a long answer", () => doneAnswer(Array.from({ length: 12 }, () => LONG).join(" "), LONG, false)],
  [
    "Done, folding (3 s)",
    () => {
      fresh(() => void stand.ask({ type: "set-pref", pref: "foldAfter", value: 3 }));
      stand.controls.setTurn(turnOf({ steps: [], answer: { line: ours("Done. Nothing else to do."), text: ours("Done. Nothing else to do."), undo: null, timerId: null }, stop: no("It is done.") }));
      return "Done folds away in 3 s; Count frames after it: 0";
    },
  ],
  [
    "Hold (pointer over it)",
    () => {
      box()?.dispatchEvent(new PointerEvent("pointerenter"));
      return `Held: ${JSON.stringify(handle?.voice.fold())}`;
    },
  ],
  [
    "Let go",
    () => {
      box()?.dispatchEvent(new PointerEvent("pointerleave"));
      return `Running again: ${JSON.stringify(handle?.voice.fold())}`;
    },
  ],
]);
devGroup("Listening, Thinking, Done", [
  ["Reduced: Listening", () => (setMotion("reduced"), listening(SENTENCE))],
  ["Reduced: Thinking", () => (setMotion("reduced"), fresh(), stand.controls.setTurn(turnOf({})))],
  ["Reduced: Done", () => (setMotion("reduced"), doneTimer(true))],
  ["Motion: full again", () => setMotion("full")],
]);

// ------------------------------------------------------------ Requests and cards

const WINDOW_PAGE = new URL("./request-preview.html", location.href);
/** Koro's request window, as it comes up under the bar in the app: the real page, in a frame. Esc in it or Close takes it away. */
let windowFrame: HTMLIFrameElement | null = null;
/** Tells the theme where the window is, as Koro's host does (the request room). */
function windowRoom(shown: boolean): void {
  const count = snap().requests.length;
  view.hold({ requestRoom: { feed: { state: "live" }, shown, count, notes: [], place: shown ? { edge: "top", align: "center", top: 104, width: 368, height: 520 } : null } });
}
function closeWindow(): void {
  if (windowFrame) windowRoom(false);
  windowFrame?.remove();
  windowFrame = null;
}
function openWindow(id: string): string {
  closeWindow();
  windowFrame = document.createElement("iframe");
  windowFrame.className = "gl-request";
  windowFrame.title = "Koro's request window";
  windowFrame.src = `${WINDOW_PAGE.pathname}?case=glass-run&bare`;
  document.body.append(windowFrame);
  windowRoom(true);
  return `The request window is up for ${id}`;
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && windowFrame) closeWindow();
});
// The window's page says how tall its card is; the frame takes that height (and the line under it that says what was answered).
window.addEventListener("message", (e) => {
  const height = (e.data as { peikaRequestHeight?: unknown } | null)?.peikaRequestHeight;
  if (e.origin !== location.origin || typeof height !== "number" || !windowFrame) return;
  windowFrame.style.height = `${Math.ceil(height) + 28}px`;
});
const itemId = (): string => `dev-${Math.random().toString(36).slice(2, 8)}`;
/** An agent says it finished or failed: a new waiting item, as the host's would be. */
const said = (kind: "finished" | "failed", text: string, detail?: string): void => {
  view.hold({ waiting: [...snap().waiting, { id: itemId(), kind, text, ...(detail === undefined ? {} : { detail }), attention: kind === "failed" }] });
};
/** A timer that was running ends. */
const timerEnds = (name: string): void => {
  const id = itemId();
  const item = { id, name: ours(name), endsAt: Date.now() + 60_000, total: 60, state: "running" as const };
  view.hold({ timers: { ...snap().timers, items: [...snap().timers.items, item] } });
  view.hold({ timers: { ...snap().timers, items: snap().timers.items.map((one) => (one.id === id ? { ...one, state: "done" as const } : one)) } });
};
const cards = (): string => `${handle?.notes.shown() ?? 0} showing, ${handle?.notes.more() ?? 0} more`;
const hover = (on: boolean): string => {
  frame.querySelector<HTMLElement>(".pk-notes")?.dispatchEvent(new PointerEvent(on ? "pointerenter" : "pointerleave"));
  return on ? "Held: the time of every card waits" : "Let go: the time runs on";
};

devGroup("Requests and cards", [
  ["Needs you", () => (fresh(), waits("Claude Code", "s-peika", "Claude Code wants to run npm test"), "Needs you: Review (Enter), nothing allows")],
  [
    "Needs you, two waiting",
    () => {
      fresh();
      view.hold({
        requests: [
          { id: "r-peika", sessionId: "s-peika", from: "Claude Code", summary: "Claude Code wants to run npm test", risk: "run", scope: "npm test in peika", canNote: true },
          { id: "r-web", sessionId: "s-web", from: "Codex", summary: "Codex asks a question", risk: "ask" },
        ],
      });
      return "Two waiting: ‹ 1 of 2 › and “1 more waiting”";
    },
  ],
  ["Needs you, four", () => (fresh(), view.hold({ requests: Array.from({ length: 4 }, (_, n) => ({ id: `r-${n}`, sessionId: "s-web", from: "Codex", summary: `Codex wants to run command ${n + 1}` })) }), "Four waiting: 1 of 4")],
  ["All answered", () => (view.hold({ requests: [] }), "Nothing waits: the resting bar grows back")],
  ["Request window", () => openWindow("r-1")],
  ["Request window: close", () => (closeWindow(), "Closed")],
  ["Request window, every case (page)", () => (window.open(`${WINDOW_PAGE.pathname}?case=glass-run`, "_blank"), "Every case of the request window, on its own page")],
]);
devGroup("Requests and cards", [
  ["Card: finished", () => (fresh(), said("finished", "api finished", "All 12 tests pass"), cards())],
  ["Card: failed", () => (fresh(), said("failed", "peika failed", "The build stopped on an error"), cards())],
  ["Card: timer", () => (fresh(), timerEnds("Oven"), cards())],
  [
    "Two from one agent",
    () => {
      fresh();
      said("finished", "peika finished");
      said("finished", "docs finished");
      return `One card, “2 from Claude Code”: ${cards()}`;
    },
  ],
  [
    "Six in a second",
    () => {
      fresh();
      const push = handle?.notes.push;
      if (push === undefined) return "";
      const sources: readonly [string, "finished" | "failed" | "timer" | "mail", string][] = [
        ["Claude Code", "finished", "peika finished"],
        ["Codex", "failed", "web failed"],
        ["Gemini CLI", "finished", "api finished"],
        ["Timers", "timer", "Oven is done"],
        ["Mail", "mail", "A reply from Sam"],
        ["Agents", "finished", "docs finished"],
      ];
      sources.forEach(([source, kind, title], n) => push({ id: `dev-${n}`, kind, source, from: source, title, open: { kind: "home" } }));
      return `Six at once: ${cards()}`;
    },
  ],
  ["Hover: paused", () => hover(true)],
  ["Let go", () => hover(false)],
  ["Clear", () => (handle?.notes.clear(), cards())],
]);
devGroup("Requests and cards", [
  [
    "A request over cards",
    () => {
      fresh();
      said("finished", "api finished");
      view.hold({ requests: [{ id: "r-over", sessionId: "s-web", from: "Codex", summary: "Codex wants to run a command" }] });
      return "The cards stepped aside: " + cards();
    },
  ],
  ["Quiet, then a card", () => (fresh(), ask({ type: "set-quiet", on: true }), said("finished", "api finished"), `Quiet: nothing drops in (${cards()})`)],
  ["Reduced: card", () => (setMotion("reduced"), fresh(), said("finished", "api finished"), cards())],
  ["Motion: full again", () => setMotion("full")],
]);

// ------------------------------------------------------------ the page's own choices

const themeNow = (): string => root.dataset["theme"] ?? "system";
const setTheme = (value: "system" | "light" | "dark"): void => {
  if (value === "system") delete root.dataset["theme"];
  else root.dataset["theme"] = value;
  ask({ type: "set-mode", mode: value === "system" ? "follow" : value });
};
const setMotion = (value: Motion): void => {
  motion = value;
  ask({ type: "set-motion", motion: value });
};
const relocate = (name: string, value: string | null): void => {
  const next = new URL(location.href);
  if (value === null) next.searchParams.delete(name);
  else next.searchParams.set(name, value);
  next.searchParams.set("dev", panel.classList.contains("on") ? "1" : "0");
  location.assign(next.toString());
};
const textNow = (): string => (root.style.fontSize === "200%" ? "200" : "100");

devGroup("Page", [
  ["Theme: system", () => setTheme("system"), () => themeNow() === "system"],
  ["Theme: light", () => setTheme("light"), () => themeNow() === "light"],
  ["Theme: dark", () => setTheme("dark"), () => themeNow() === "dark"],
]);
devGroup("Page", [
  ["Motion: follow the system", () => setMotion("follow"), () => motion === "follow"],
  ["Motion: full", () => setMotion("full"), () => motion === "full"],
  ["Motion: reduced", () => setMotion("reduced"), () => motion === "reduced"],
]);
devGroup("Page", [
  ["English", () => relocate("lang", null), () => locale === "en"],
  ["Français", () => relocate("lang", "fr"), () => locale === "fr"],
  [
    "Text 100%",
    () => {
      root.style.fontSize = "";
    },
    () => textNow() === "100",
  ],
  [
    "Text 200%",
    () => {
      root.style.fontSize = "200%";
    },
    () => textNow() === "200",
  ],
]);

// ------------------------------------------------------------ start

const desk = desktop({
  theme,
  panel,
  size: () => stand.snapshot().prefs.size ?? 100,
  cursor: (p) => {
    const box = frame.getBoundingClientRect();
    stand.controls.cursorAt(p === null ? null : { x: p.x - box.left, y: p.y - box.top });
  },
});
const startTheme = params.get("mode");
if (startTheme === "light" || startTheme === "dark") root.dataset["theme"] = startTheme;
if (params.get("text") === "200") root.style.fontSize = "200%";
// Open from the start in a browser tab; on the desktop it would cover a corner of the screen.
if (params.get("dev") === "1" || (params.get("dev") !== "0" && desk === null)) panel.classList.add("on");
// On the desktop the theme mounts once the page has its zoom, so it starts at its own size.
await desk?.ready;
fresh();
