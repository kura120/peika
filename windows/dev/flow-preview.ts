// Dev harness: the plain theme's dictation pill and capture card, light and
// dark side by side. Not part of the app bundle; nothing in the app imports it.
// The pill is drawn in a box the size of its real window (340 by 112) and the
// card sits at its foot. `?still` stops the moving voice in the gallery.

import "../src/shell/tokens.css";
import "../src/shell/controls.css";
import "../src/shell/pill-card.css";
import "../src/shell/capture-card.css";
import { button } from "../src/shell/controls";
import { drawCaptureCard, type CapturePicture } from "../src/shell/capture-card";
import { drawPillCard, type PillCard, type PillView } from "../src/shell/pill-card";
import { languagePicker, pickedLocale } from "./lang";

const TEXT = {
  light: "Light",
  dark: "Dark",
  pillTitle: "Dictation pill",
  everyState: "Every state, in the window's size",
  tryIt: "Try it",
  stateLabel: "Pill state",
  speak: "Speak",
  voice: "Moving voice in the gallery",
  captureTitle: "Capture card",
  guardNote: "Clicks in the first 600 ms after a picture appears are ignored, as in the app.",
  show: "Show picture",
  another: "Another picture",
  empty: "Empty the card",
  last: "Last action: ",
  none: "none",
  pasted: "Paste",
  copied: "Copy",
  asked: "Ask",
  drew: "Draw on it",
  closed: "Close",
  cancelled: "Cancel",
  pillPasted: "Paste",
} as const;

const NOTHING = { message: "", detail: "" };
const STATES: { name: string; view: PillView }[] = [
  { name: "Listening", view: { state: "listening", ...NOTHING } },
  { name: "Hands-free", view: { state: "locked", ...NOTHING } },
  { name: "Working", view: { state: "working", ...NOTHING } },
  { name: "Translating", view: { state: "cleaning", message: "translate", detail: "" } },
  { name: "Cleaning up", view: { state: "cleaning", message: "", detail: "" } },
];
const MESSAGES: { name: string; message: string; detail: string }[] = [
  { name: "Message: empty", message: "empty", detail: "" },
  { name: "Message: no engine", message: "noengine", detail: "" },
  { name: "Message: busy", message: "busy", detail: "" },
  { name: "Message: elevated (longest)", message: "elevated", detail: "" },
  { name: "Message: away", message: "away", detail: "" },
  { name: "Message: copied", message: "copied", detail: "" },
  { name: "Message: as heard, slow", message: "asheard", detail: "slow" },
  { name: "Message: as heard, no provider", message: "asheard", detail: "unavailable" },
  { name: "Message: as heard, failed", message: "asheard", detail: "x" },
  { name: "Message: stopped, with a detail", message: "other", detail: "<img src=x onerror=alert(1)> the microphone was unplugged" },
  { name: "Message: stopped", message: "other", detail: "" },
];

function div(className?: string, ...children: (Node | string)[]): HTMLDivElement {
  const node = document.createElement("div");
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function heading(tag: "h1" | "h2", text: string): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function group(label: string, ...children: HTMLElement[]): HTMLDivElement {
  const node = div("group", ...children);
  node.setAttribute("role", "group");
  node.setAttribute("aria-label", label);
  return node;
}

/** A sample picture made here with a canvas: a plain data URL, no file. */
function samplePicture(width: number, height: number, hue: number): CapturePicture {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = Math.round((320 * height) / width);
  const g = canvas.getContext("2d");
  if (g) {
    const fill = g.createLinearGradient(0, 0, canvas.width, canvas.height);
    fill.addColorStop(0, `hsl(${hue} 55% 78%)`);
    fill.addColorStop(1, `hsl(${hue + 50} 60% 58%)`);
    g.fillStyle = fill;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = "rgba(255,255,255,.85)";
    g.fillRect(16, 16, canvas.width - 32, 18);
    g.fillRect(16, 46, canvas.width * 0.5, 10);
    g.fillStyle = "rgba(0,0,0,.18)";
    g.fillRect(16, 70, canvas.width - 32, canvas.height - 86);
  }
  return { width, height, thumb: canvas.toDataURL("image/png") };
}

const locale = pickedLocale();
const stillOnly = new URLSearchParams(location.search).has("still");

/** A made-up voice: a slow wave with a little jitter, 0 to 1. */
function voice(tick: number): number {
  return Math.max(0, Math.min(1, 0.5 + 0.38 * Math.sin(tick / 2.2) + 0.12 * Math.sin(tick * 1.7)));
}

function pillWindow(card: PillCard): HTMLElement {
  return div("window", card.node);
}

function panel(theme: "light" | "dark"): HTMLElement {
  const node = div("panel pk-text");
  node.dataset.theme = theme;
  node.append(heading("h1", theme === "light" ? TEXT.light : TEXT.dark));

  // Every pill state, each in a box of the window's size.
  node.append(heading("h2", `${TEXT.pillTitle}: ${TEXT.everyState}`));
  const gallery = div("gallery");
  const voiced: PillCard[] = [];
  const noop = { onCancel: () => {}, onPaste: () => {} };
  const cases: { name: string; view: PillView }[] = [
    ...STATES,
    ...MESSAGES.map((m) => ({ name: m.name, view: { state: "message" as const, message: m.message, detail: m.detail } })),
  ];
  for (const item of cases) {
    const card = drawPillCard(noop, { locale });
    card.show(item.view);
    if (item.view.state === "listening" || item.view.state === "locked") voiced.push(card);
    const cell = document.createElement("figure");
    cell.className = "cell";
    cell.style.margin = "0";
    const caption = document.createElement("figcaption");
    caption.textContent = item.name;
    cell.append(caption, pillWindow(card));
    gallery.append(cell);
  }
  node.append(gallery);

  // One live pill with controls.
  node.append(heading("h2", `${TEXT.pillTitle}: ${TEXT.tryIt}`));
  const log = div("log");
  const logLine = (text: string): void => {
    log.textContent = TEXT.last + text;
  };
  log.textContent = TEXT.last + TEXT.none;
  const live = drawPillCard({ onCancel: () => logLine(TEXT.cancelled), onPaste: () => logLine(TEXT.pillPasted) }, { locale });
  live.show(STATES[1]!.view);
  const switches: HTMLButtonElement[] = [];
  const pick = (index: number, view: PillView): void => {
    live.show(view);
    switches.forEach((control, i) => control.setAttribute("aria-pressed", String(i === index)));
  };
  const all = [...STATES.map((s) => s), ...MESSAGES.map((m) => ({ name: m.name, view: { state: "message" as const, message: m.message, detail: m.detail } }))];
  all.forEach((item, i) => {
    const control = button(item.name, { onClick: () => pick(i, item.view) });
    control.setAttribute("aria-pressed", String(i === 1));
    switches.push(control);
  });
  const speak = button(TEXT.speak, {
    onClick: () => {
      let n = 0;
      const send = (): void => {
        live.level(voice(n * 2));
        n += 1;
        if (n < 14) setTimeout(send, 66);
      };
      send();
    },
  });
  node.append(
    div("bar", group(TEXT.stateLabel, ...switches), speak),
    div("window", live.node),
    log,
  );

  const toggle = document.createElement("label");
  toggle.className = "toggle";
  const check = document.createElement("input");
  check.type = "checkbox";
  check.checked = !stillOnly;
  const checkText = document.createElement("span");
  checkText.textContent = TEXT.voice;
  toggle.append(check, checkText);
  let tick = 0;
  let timer: number | undefined;
  const run = (): void => {
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined;
    if (!check.checked) return;
    timer = window.setInterval(() => {
      tick += 1;
      for (const card of voiced) card.level(voice(tick));
    }, 66);
  };
  check.addEventListener("change", run);
  run();
  node.append(div("bar", toggle));

  // The capture card.
  node.append(heading("h2", TEXT.captureTitle));
  const captureLog = div("log");
  captureLog.textContent = TEXT.last + TEXT.none;
  const said = (text: string) => (): void => {
    captureLog.textContent = TEXT.last + text;
  };
  const capture = drawCaptureCard({
    onPaste: said(TEXT.pasted),
    onCopy: said(TEXT.copied),
    onAsk: said(TEXT.asked),
    onDraw: said(TEXT.drew),
    onClose: said(TEXT.closed),
  }, undefined, { locale });
  const pictures = [samplePicture(1280, 720, 210), samplePicture(1024, 768, 20)];
  let which = 0;
  capture.show(pictures[0]!);
  const shelf = div("shelf", capture.node);
  node.append(
    div(
      "bar",
      button(TEXT.show, { onClick: () => capture.show(pictures[which]!) }),
      button(TEXT.another, {
        onClick: () => {
          which = (which + 1) % pictures.length;
          capture.show(pictures[which]!);
        },
      }),
      button(TEXT.empty, { onClick: () => capture.show(null) }),
    ),
    shelf,
    captureLog,
  );
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = TEXT.guardNote;
  node.append(note);
  return node;
}

document.getElementById("tools")!.append(languagePicker());
const root = document.getElementById("panels");
if (root) root.append(panel("light"), panel("dark"));
