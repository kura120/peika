// Dev harness: the Enamel look (colours, type, plates with the shared
// engraving, rosettes, buttons, switch, fold, lights, key, dots) in light and
// dark. Not part of the app bundle; nothing in the app imports it.
//   ?mode=both (default) | system     ?text=200     ?dir=rtl

import "../src/shell/enamel-tokens.css";
import "../src/shell/enamel-blocks.css";
import "./enamel-preview.css";
import { Disposer } from "../src/shell/dispose";
import { textOverEngraving } from "../src/shell/enamel-contrast";
import {
  createEngravingCache,
  engravingScale,
  placeEngraving,
  renderEngraving,
  setEngraving,
  type EngravingCache,
} from "../src/shell/enamel-engraving";
import { action, display, fold, key, lamp, light, plate, toggle } from "../src/shell/enamel-parts";
import { rosette } from "../src/shell/enamel-rosette";

const COLOURS = [
  "surface-1", "surface-2", "surface-3", "text", "muted", "wire", "hair", "primary", "on-primary", "dot",
  "need", "need-dot", "claude", "gemini", "local", "codex", "metal-hi", "metal-lo", "engrave", "focus", "off", "code",
];

const params = new URLSearchParams(location.search);
const own = new Disposer();
const root = document.documentElement;
const app = document.getElementById("app");
if (!app) throw new Error("no #app");

type Theme = "light" | "dark" | undefined;

function div(className: string, ...children: (Node | string)[]): HTMLDivElement {
  const node = document.createElement("div");
  node.className = className;
  node.append(...children);
  return node;
}

function small(content: string): HTMLSpanElement {
  const node = document.createElement("span");
  node.className = "pk-small";
  node.textContent = content;
  return node;
}

function cell(caption: string, thing: Node): HTMLElement {
  return div("pv-cell", thing, small(caption));
}

function heading(content: string): HTMLElement {
  return display("h2", content, "group");
}

function marked<T extends HTMLElement>(node: T, state: "is-hover" | "is-focus"): T {
  node.classList.add(state);
  return node;
}

interface PanelHandle {
  node: HTMLElement;
  refresh: () => void;
  mount: () => void;
  mode: () => string;
}

const dark = window.matchMedia("(prefers-color-scheme: dark)");

function buildPanel(theme: Theme, scale: number): PanelHandle {
  const panel = document.createElement("section");
  panel.className = "pk-look pv-panel";
  panel.dataset["look"] = "enamel";
  if (theme) panel.dataset["theme"] = theme;
  const cache: EngravingCache = createEngravingCache();

  const mode = (): string => {
    if (theme) return theme;
    const forced = root.dataset["theme"];
    if (forced === "light" || forced === "dark") return forced;
    return dark.matches ? "dark" : "light";
  };

  // ------------------------------------------------ the plates and the dot
  const centre = lamp("lit");
  const bar = plate(
    div("", rosette("claude"), small("Claude")),
    centre,
    small("needs you"),
  );
  bar.classList.add("pv-top");

  const sample = plate(
    display("p", "Approve the change?", "normal"),
    small("The engraving runs under this text, from the dot outward."),
  );
  sample.classList.add("pv-sample");

  const worstLine = small("");

  const card = plate(
    div("pv-body",
      display("h3", "Home", "normal"),
      small("One image, drawn once, behind every plate."),
      div("pv-inline", action("Not now"), action("Allow", { kind: "primary" })),
    ),
  );
  const cardTwo = plate(
    div("pv-body",
      display("h3", "Sessions", "normal"),
      small("The lines continue from the plate beside it."),
      div("pv-inline", rosette("claude"), rosette("gemini"), rosette("local")),
    ),
  );
  const stage = div("pv-stage", bar, sample, div("pv-row", card, cardTwo));

  // ------------------------------------------------------------ colours
  const swatches = div("pv-swatches");
  const fillSwatches = (): void => {
    swatches.replaceChildren();
    const style = getComputedStyle(panel);
    for (const name of COLOURS) {
      const box = document.createElement("i");
      box.style.background = `var(--look-${name})`;
      const label = document.createElement("span");
      label.textContent = `--look-${name}`;
      const value = document.createElement("code");
      value.textContent = style.getPropertyValue(`--look-${name}`).trim();
      label.append(value);
      swatches.append(div("pv-swatch", box, label));
    }
  };

  // ------------------------------------------------------------- type
  const typeScale = div("pv-type",
    display("p", "Display big, 1.625rem", "big"),
    display("p", "Display, 1.125rem", "normal"),
    display("p", "Display group, 1rem", "group"),
    div("", "Body, .875rem. The quick brown fox jumps over the lazy dog."),
    small("Small, .8125rem, muted."),
    div("", (() => { const c = document.createElement("code"); c.className = "pk-code"; c.textContent = "peika-hook --event stop"; return c; })()),
  );

  // --------------------------------------------------------- the blocks
  const rosettes = div("pv-cells",
    ...["claude", "gemini", "local", "codex", "other"].map((id) => cell(id, rosette(id))));

  const buttons = div("pv-cells",
    cell("quiet", action("Not now")),
    cell("quiet, hover", marked(action("Not now"), "is-hover")),
    cell("quiet, focus", marked(action("Not now"), "is-focus")),
    cell("quiet, disabled", action("Not now", { disabled: true })),
    cell("primary", action("Allow", { kind: "primary" })),
    cell("primary, hover", marked(action("Allow", { kind: "primary" }), "is-hover")),
    cell("primary, focus", marked(action("Allow", { kind: "primary" }), "is-focus")),
    cell("primary, disabled", action("Allow", { kind: "primary", disabled: true })),
  );

  const switches = div("pv-cells",
    cell("off", toggle("Sounds", false)),
    cell("on", toggle("Sounds", true)),
    cell("focus", marked(toggle("Sounds", true), "is-focus")),
    cell("disabled", toggle("Sounds", false, { disabled: true })),
  );

  const folds = plate(
    div("pv-body",
      fold({ title: "Claude Code", sub: "2 sessions", lead: rosette("claude"), open: false, body: () => small("Closed rows keep nothing in the page.") }),
      fold({ title: "Gemini CLI", sub: "1 session", lead: rosette("gemini"), open: true, body: () => small("The body exists only while the row is open.") }),
    ),
  );

  const lights = div("pv-cells",
    ...(["see", "hear", "act"] as const).flatMap((kind) => [
      cell(`${kind}, on`, light(kind, true, `${kind} on`)),
      cell(`${kind}, off`, light(kind, false, `${kind} off`)),
    ]));

  const dots = div("pv-cells",
    cell("lit", lamp("lit")),
    cell("needs you", lamp("need")),
    cell("quiet", lamp("quiet")));

  const keys = div("pv-inline", key("Ctrl"), key("Shift"), key("K"));

  panel.append(
    display("h1", theme ? `Enamel, ${theme}` : "Enamel, following the system", "big"),
    small("Glass over engraved metal."),
    stage, worstLine,
    heading("Colours"), swatches,
    heading("Type"), typeScale,
    heading("Rosettes"), rosettes,
    heading("Buttons"), buttons,
    heading("Switch"), switches,
    heading("Folding rows"), folds,
    heading("Lights"), lights,
    heading("Dots"), dots,
    heading("Key"), keys,
  );

  const refresh = (): void => {
    fillSwatches();
    const style = getComputedStyle(panel);
    const engrave = style.getPropertyValue("--look-engrave").trim();
    cache.url(mode(), engrave, scale, (css) => setEngraving(panel, css)).catch(() => {});
    const text = style.getPropertyValue("--look-text").trim();
    const worst = [1, 2].map((n) => textOverEngraving(text, engrave, style.getPropertyValue(`--look-surface-${n}`).trim(), 60));
    const low = Math.min(...worst.map((w) => w.ratio));
    worstLine.textContent = `Text from 60 px out, worst case under a full line (alpha ${(worst[0]?.alpha ?? 0).toFixed(2)}): ${low.toFixed(2)}:1`;
  };
  const mount = (): void => {
    refresh();
    placeEngraving(panel, centre, own);
  };
  return { node: panel, refresh, mount, mode };
}

// ------------------------------------------------------------- the page

const scale = engravingScale(window.devicePixelRatio || 1);
const panels = div("pv-panels");
let handles: PanelHandle[] = [];

function build(): void {
  handles = params.get("mode") === "system" ? [buildPanel(undefined, scale)] : [buildPanel("light", scale), buildPanel("dark", scale)];
  panels.replaceChildren(...handles.map((h) => h.node));
  for (const h of handles) h.mount();
  applyDir(params.get("dir") === "rtl" ? "rtl" : "ltr");
}

function applyDir(dir: "ltr" | "rtl"): void {
  for (const h of handles) h.node.dir = dir;
}

function choice(label: string, options: [string, string][], current: string, onPick: (value: string) => void): HTMLElement {
  const group = div("pv-group");
  const name = document.createElement("span");
  name.textContent = label;
  group.append(name);
  const buttons: [HTMLButtonElement, string][] = options.map(([value, text]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.setAttribute("aria-pressed", String(value === current));
    own.listen(b, "click", () => {
      for (const [other, v] of buttons) other.setAttribute("aria-pressed", String(v === value));
      onPick(value);
    });
    group.append(b);
    return [b, value];
  });
  return group;
}

function setTheme(value: string): void {
  if (value === "system") delete root.dataset["theme"];
  else root.dataset["theme"] = value;
  for (const h of handles) h.refresh();
}

const toolbar = div("pv-bar",
  choice("Theme", [["system", "System"], ["light", "Light"], ["dark", "Dark"]], params.get("theme") ?? "system", setTheme),
  choice("Text", [["100", "100%"], ["200", "200%"]], params.get("text") === "200" ? "200" : "100", (v) => { root.style.fontSize = `${v}%`; }),
  choice("Direction", [["ltr", "LTR"], ["rtl", "RTL"]], params.get("dir") === "rtl" ? "rtl" : "ltr", (v) => applyDir(v === "rtl" ? "rtl" : "ltr")),
);
if (params.get("text") === "200") root.style.fontSize = "200%";

own.listen(dark, "change", () => { for (const h of handles) h.refresh(); });

// ------------------------------------------------------- the measurements

function measure(): HTMLElement {
  const out = div("pv-measure");
  out.append(`machine: ${navigator.hardwareConcurrency} threads, ${navigator.userAgent}; device pixel ratio ${window.devicePixelRatio}`, document.createElement("br"));
  const run = async (): Promise<void> => {
    for (const [mode, colour] of [["light", "#3C5CD2"], ["dark", "#B2C6FF"]] as const) {
      for (const s of [1, 2] as const) {
        const r = await renderEngraving(colour, s);
        const side = 960 * s;
        out.append(`${mode} x${s}: draw ${r.drawMs.toFixed(1)} ms, encode ${r.encodeMs.toFixed(1)} ms, blob ${(r.blob.size / 1e6).toFixed(2)} MB, decoded ${((side * side * 4) / 1e6).toFixed(1)} MB`, document.createElement("br"));
      }
    }
  };
  void run();
  return out;
}

const startTheme = params.get("theme");
if (startTheme === "light" || startTheme === "dark") root.dataset["theme"] = startTheme;
app.append(toolbar, panels, measure());
build();
