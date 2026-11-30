// Dev harness: the bar (rest and bar, four panels) over the stand-in, in a frame
// of a chosen width, with a strip of scenes. Not part of the app bundle;
// nothing in the app imports it. A scene replaces the stand-in with a new one
// and drives it through its `controls` (and, where it stands for the user's own
// choice in Peika's window, its `ask`), so the bar is only ever shown what a
// host could tell it.
//   ?width=1366|800|400   ?scene=<id>   ?mode=light|dark|system   ?text=200
//   ?dir=rtl   ?lang=<code>

import "../src/shell/enamel-tokens.css";
import "../src/shell/enamel-blocks.css";
import "../src/shell/bar.css";
import "./bar-preview.css";
import { createStandIn, no, ours, outside, yes, type AgentQuestion, type Job, type LightUse, type StandIn } from "../src/contract/index";
import { mountBar, type BarHandle } from "../src/shell/bar";
import { engravingScale, renderEngraving } from "../src/shell/enamel-engraving";
import { languagePicker, pickedLocale } from "./lang";

const params = new URLSearchParams(location.search);
const root = document.documentElement;
const app = document.getElementById("app");
if (!app) throw new Error("no #app");

function div(className: string, ...children: (Node | string)[]): HTMLDivElement {
  const node = document.createElement("div");
  node.className = className;
  node.append(...children);
  return node;
}

// -------------------------------------------------------------- the scenes

const NOW = Date.now();

const job = (id: string, title: string, doing: string, extra: Partial<Job> = {}): Job => ({
  id,
  kind: "agent",
  owner: { id: "claude-code", name: outside("Claude Code") },
  startedBy: { kind: "you", id: null, name: ours("You") },
  startedAt: NOW - 300_000,
  sessionId: null,
  title: outside(title),
  doing: outside(doing),
  progress: null,
  state: "running",
  needsYou: false,
  stop: yes,
  pause: no("This one cannot be paused."),
  ...extra,
});

const question = (id: string, text: string, extra: Partial<AgentQuestion> = {}): AgentQuestion => ({
  id,
  from: { kind: "agent", id: "gemini-cli", name: outside("Gemini CLI") },
  sessionId: null,
  jobId: null,
  text: outside(text),
  choices: [],
  multi: false,
  freeText: false,
  at: NOW - 30_000,
  answerHere: yes,
  ...extra,
});

const LONG_WORD = "Reorganisationsmassnahmenplanungsunterlagen_und_noch_mehr_Buchstaben_ohne_Leerzeichen";
const LONG_RU = "Подготовка многостраничного отчёта о результатах ежеквартальной проверки всех региональных подразделений";

type ChoiceMode = "always" | "when-in-use" | "never";

interface Scene {
  id: string;
  label: string;
  apply(stand: StandIn): void;
}

const setChoices = (stand: StandIn, mode: ChoiceMode, parts: readonly ("who" | "running" | "lights")[] = ["who", "running", "lights"]): void => {
  for (const part of parts) void stand.ask({ type: "set-bar-choice", part, mode });
};

const SCENES: readonly Scene[] = [
  { id: "sample", label: "Sample", apply() {} },
  {
    id: "asks",
    label: "Agent asks",
    apply(stand) {
      stand.controls.addQuestion(
        question("q-pages", "Which pages should I rebuild first?", {
          multi: true,
          choices: [
            { id: "c-home", label: outside("Home"), note: null },
            { id: "c-fares", label: outside("Fares"), note: outside("The busiest one.") },
            { id: "c-contact", label: outside("Contact"), note: null },
          ],
        }),
      );
      stand.controls.addQuestion(question("q-title", "What should the report be called?", { freeText: true }));
    },
  },
  {
    id: "nothing",
    label: "Nothing running",
    apply(stand) {
      void stand.ask({ type: "stop-everything" });
      setChoices(stand, "always");
    },
  },
  {
    id: "feeds",
    label: "Feeds unavailable",
    apply(stand) {
      setChoices(stand, "always");
      for (const area of ["people", "jobs", "questions", "lights"] as const) {
        stand.controls.setFeed(area, { state: "unavailable", words: ours("Peika cannot say this yet.") });
      }
    },
  },
  {
    id: "yours",
    label: "Bar unavailable",
    apply(stand) {
      stand.controls.setFeed("bar", { state: "unavailable", words: ours("Peika cannot change the bar yet.") });
    },
  },
  {
    id: "long",
    label: "Long names",
    apply(stand) {
      stand.controls.addJob(job("j-long", LONG_WORD, LONG_WORD, { owner: { id: "local-model", name: outside(LONG_WORD) } }));
      stand.controls.addJob(job("j-ru", LONG_RU, LONG_RU, { needsYou: true }));
      const use: LightUse = {
        id: "u-long",
        who: { kind: "agent", id: "gemini-cli", name: outside(LONG_WORD) },
        what: outside(LONG_RU),
        job: null,
        since: NOW - 3_600_000,
        stop: yes,
      };
      stand.controls.setLight("see", "in-use", [use]);
      stand.controls.addQuestion(
        question("q-long", LONG_RU, {
          from: { kind: "agent", id: null, name: outside(LONG_WORD) },
          choices: [
            { id: "c-a", label: outside(LONG_WORD), note: outside(LONG_RU) },
            { id: "c-b", label: outside("Ok"), note: null },
          ],
        }),
      );
    },
  },
  { id: "always", label: "Bar: always", apply: (stand) => setChoices(stand, "always") },
  { id: "never", label: "Bar: never", apply: (stand) => setChoices(stand, "never") },
  {
    id: "off",
    label: "A light turned off",
    apply(stand) {
      void stand.ask({ type: "set-light", light: "hear", on: false });
    },
  },
];

// ------------------------------------------------------------ the page

const locale = pickedLocale();
const frame = div("bv-frame");
const readout = div("bv-readout");
const homeLine = div("bv-readout");
let stand: StandIn = createStandIn();
let handle: BarHandle | null = null;
let homes = 0;
let sceneId = SCENES.some((one) => one.id === params.get("scene")) ? (params.get("scene") ?? "sample") : "sample";
let width = ["1366", "800", "400"].includes(params.get("width") ?? "") ? Number(params.get("width")) : 1366;
let direction: "ltr" | "rtl" = params.get("dir") === "rtl" ? "rtl" : "ltr";

/** Reports once the handlers of a press or a change have run. */
function watch(): void {
  void Promise.resolve().then(report);
}

function mount(): void {
  handle?.dispose();
  frame.replaceChildren(
    div("bv-desk", div("bv-window", "A window on the desktop, behind the bar."), div("bv-window", "Another window."), div("bv-window", "A third one.")),
  );
  stand = createStandIn();
  stand.subscribe(watch);
  SCENES.find((one) => one.id === sceneId)?.apply(stand);
  handle = mountBar(frame, stand, { locale, dir: direction, onHome: () => { homes += 1; report(); } });
  report();
}

/** Bar width at this frame, the last geometry told to Peika, and the home presses. */
function report(): void {
  const bar = frame.querySelector(".pk-bar");
  const size = frame.querySelector(".pk-bar-theme")?.getAttribute("data-size") ?? "rest";
  const rect = bar?.getBoundingClientRect();
  const areas = stand.controls.pressAreas(size === "bar" ? "bar" : "rest");
  const dots = stand.controls.dotPlaces();
  readout.textContent = `size ${size}; frame ${Math.round(frame.getBoundingClientRect().width)} px; bar ${size === "bar" && rect ? Math.round(rect.width) : "-"} px wide; press areas ${JSON.stringify(areas)}; dots ${JSON.stringify(dots)}`;
  drawRequest();
  homeLine.textContent = `Home asked for: ${homes} time${homes === 1 ? "" : "s"}`;
}

/** Stands for Peika's own request window, where the snapshot says it is, so a panel moving clear of it can be seen. */
function drawRequest(): void {
  const room = stand.snapshot().requestRoom;
  const place = room.shown ? room.place : null;
  let box = frame.querySelector<HTMLElement>(".bv-request");
  if (!place) {
    box?.remove();
    return;
  }
  if (!box) {
    box = div("bv-request", "Peika's own window: a request is waiting for your click.");
    frame.insertBefore(box, frame.querySelector(".pk-bar-theme"));
  }
  box.style.width = `${place.width}px`;
  box.style.height = `${place.height}px`;
  box.style.top = `${place.top}px`;
  box.style.left = `${(frame.getBoundingClientRect().width - place.width) / 2}px`;
}

function group(label: string, options: [string, string][], current: string, pick: (value: string) => void): HTMLElement {
  const wrap = div("bv-group");
  const name = document.createElement("span");
  name.textContent = label;
  wrap.append(name);
  const buttons: [HTMLButtonElement, string][] = options.map(([value, text]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.setAttribute("aria-pressed", String(value === current));
    button.addEventListener("click", () => {
      for (const [other, v] of buttons) other.setAttribute("aria-pressed", String(v === value));
      pick(value);
    });
    wrap.append(button);
    return [button, value];
  });
  return wrap;
}

const setTheme = (value: string): void => {
  if (value === "system") delete root.dataset["theme"];
  else root.dataset["theme"] = value;
};
const startTheme = params.get("mode");
if (startTheme === "light" || startTheme === "dark") root.dataset["theme"] = startTheme;
if (params.get("text") === "200") root.style.fontSize = "200%";

const toolbar = div(
  "bv-bar",
  group("Screen", [["1366", "1366"], ["800", "800"], ["400", "400"]], String(width), (value) => {
    width = Number(value);
    frame.style.width = `${width}px`;
    report();
  }),
  group("Scene", SCENES.map((one) => [one.id, one.label] as [string, string]), sceneId, (value) => {
    sceneId = value;
    mount();
  }),
  group("Theme", [["system", "System"], ["light", "Light"], ["dark", "Dark"]], startTheme === "light" || startTheme === "dark" ? startTheme : "system", setTheme),
  group("Text", [["100", "100%"], ["200", "200%"]], params.get("text") === "200" ? "200" : "100", (value) => {
    root.style.fontSize = `${value}%`;
  }),
  group("Direction", [["ltr", "LTR"], ["rtl", "RTL"]], direction, (value) => {
    direction = value === "rtl" ? "rtl" : "ltr";
    mount();
  }),
  languagePicker(),
);

// ------------------------------------------------------- the measurements

function measure(): HTMLElement {
  const out = div("bv-readout");
  const lines: string[] = [`machine: ${navigator.hardwareConcurrency} threads, ${navigator.userAgent}; device pixel ratio ${window.devicePixelRatio}, so the bar draws at scale ${engravingScale(window.devicePixelRatio || 1)}`];
  out.textContent = lines.join(" ");
  const table = div("bv-readout");
  const run = async (): Promise<void> => {
    for (const [mode, colour] of [["light", "#3C5CD2"], ["dark", "#B2C6FF"]] as const) {
      for (const scale of [1, 2] as const) {
        const r = await renderEngraving(colour, scale);
        const side = 960 * scale;
        const line = div("", `${mode} x${scale}: draw ${r.drawMs.toFixed(1)} ms, encode ${r.encodeMs.toFixed(1)} ms, blob ${(r.blob.size / 1e6).toFixed(2)} MB, decoded ${side} x ${side} = ${((side * side * 4) / 1e6).toFixed(1)} MB`);
        table.append(line);
      }
    }
  };
  void run();
  out.append(table);
  return out;
}

frame.style.width = `${width}px`;
app.append(toolbar, div("bv-stage", frame, readout, homeLine, measure()));
frame.addEventListener("click", watch);
document.addEventListener("keyup", watch);
mount();
if (typeof ResizeObserver === "function") new ResizeObserver(watch).observe(frame);
