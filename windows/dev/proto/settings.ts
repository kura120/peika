// Settings (round 5): a window of glass cards, opened the way Home is — the
// scrim dims, the cards surface from the top left, and the close is the same
// order backwards, faster. A sidebar of sections with a search at its top, and
// on the right the section's cards: rows of a label, a line that says what it
// does, and a control (switch, choice, list, slider, hotkey). All on fake
// state; the switches Home and the quick menu also show (Quiet and the
// capabilities) are the same switches. Round 12: the look, the size, the
// status chip and auto-shrink have their own section, Appearance. Hotkeys are recorded for real and
// kept in localStorage (hotkeys.ts). Anything that would touch a secret
// (connecting mail, an agent's hook) only shows how the flow would go.

import { h, glass } from "./dom";
import { RimGlow } from "./rim";
import { icon, type IconName } from "./icons";
import { iconButton, setTip } from "./tip";
import { motion } from "./loop";
import { HOTKEYS, FIXED, keysOf, say, refuse, comboOf, modsOf, loadHotkeys, type Hotkeys, type HotkeyId } from "./hotkeys";
import type { CapName } from "./home";
import { agentMark } from "./agents";
import { NOTE_KINDS, notePref, setNotePref } from "./notify";
import { NEEDS_SOUNDS, soundPrefs, setSoundPref, needs as needsSound, sample as soundSample, type NeedsSound } from "./sounds";

export type SectionId = "general" | "appearance" | "agents" | "voice" | "abilities" | "notify" | "integrations" | "hotkeys" | "about";

export interface SettingsHooks {
  /** Home, from the Home button. */
  home(): void;
  /** Away entirely (the close button). */
  close(): void;
  caps(): Record<CapName, boolean>;
  setCap(name: CapName, on: boolean): void;
  quietOn(): boolean;
  setQuietOn(on: boolean): void;
  frosted(): boolean;
  setFrosted(on: boolean): void;
  /** Size, in %: the whole stage scales with it (main.ts, fit). */
  setSize(pct: number): void;
  /** Appearance → Auto-shrink after, in seconds (0: never). */
  setShrink(secs: number): void;
  shelf(): number;
  clearShelf(): void;
  /** How many sessions an agent has running. */
  running(agent: string): number;
  hideTip(): void;
}

export interface OpenOpts {
  /** Wait this long before the first card (while Home's cards leave). */
  delay?: number;
  /** Where Esc goes back to. */
  from?: "home" | "rest";
  section?: SectionId;
  /** Put the caret in the search (opened from the keys). */
  focus?: boolean;
}

export interface Settings {
  readonly el: HTMLElement;
  readonly hotkeys: Hotkeys;
  open(live: boolean, opts?: OpenOpts): void;
  /** `handoff`: Home takes its place, so the title goes first, not last. */
  close(handoff?: boolean): void;
  /** How long the close takes (the open, backwards). */
  closeMs(): number;
  show(id: SectionId): void;
  /** Redraws every control from the state (after a change elsewhere). */
  sync(): void;
  readonly sections: ReadonlyArray<{ id: SectionId; label: string }>;
  /** Integrations → Mail is connected (round 10: mail notes only then). */
  mailOn(): boolean;
}

// The same rhythm as Home (home.ts): the open staggers 30 ms by x + y, the
// close runs backwards at 20 ms a card with an ease-out.
const STAGGER = 30;
const FIRST = 60;
const C_STAGGER = 20;
const C_CARD = 160;
const REACH = 160;

type Val = string | number | boolean;

const SIZE_KEY = "peika-proto.size";
/** Settings → Appearance → Size, in % (90 to 130), as last set; kept in localStorage. */
export function loadSize(): number {
  const n = Number(localStorage.getItem(SIZE_KEY));
  return Number.isFinite(n) && n >= 90 && n <= 130 ? n : 100;
}

const SHRINK_KEY = "peika-proto.shrink";
/** After this long with nothing happening on it, the bar shrinks to its small form (s; Appearance → Auto-shrink after). */
export const SHRINK_DEFAULT_S = 60;
const SHRINK_CHOICES = [["0", "Never"], ["30", "30 s"], ["60", "1 min"], ["300", "5 min"]] as const;
/** Appearance → Auto-shrink after, in seconds (0: never), as last set; kept in localStorage. */
export function loadShrink(): number {
  const v = localStorage.getItem(SHRINK_KEY);
  return SHRINK_CHOICES.some(([k]) => k === v) ? Number(v) : SHRINK_DEFAULT_S;
}

export function buildSettings(hooks: SettingsHooks): Settings {
  const hotkeys = loadHotkeys();
  const syncs: Array<() => void> = [];
  const syncAll = (): void => syncs.forEach((f) => f());
  /** Timers that end on their own (a "Checking…" that becomes "Up to date"); no frame while they wait. */
  const soon = (ms: number, fn: () => void): void => void window.setTimeout(fn, motion.reduced ? Math.min(ms, 400) : ms);

  // ── Fake state ──
  const DEFAULTS: Record<string, Val> = {
    launch: true,
    screen: "pointer",
    fullscreen: true,
    size: 100,
    chip: "always",
    lang: "en",
    clock: "12",
    fold: 6,
    "agent.claude.show": true,
    "agent.claude.ask": true,
    "agent.codex.show": true,
    "agent.codex.ask": true,
    "agent.gemini.show": true,
    "agent.gemini.ask": true,
    "agent.antigravity.show": true,
    "agent.antigravity.ask": true,
    "agent.antigravity.on": false,
    idle: false,
    sens: 6,
    mic: "default",
    speak: true,
    voiceName: "ava",
    speed: 1,
    sees: "claude",
    askClick: true,
    autoVideo: true,
    autoShare: true,
    hours: "off",
    winNotify: false,
    badge: true,
    music: true,
    musicHome: true,
    timers: true,
    timerSound: "bell",
    timerSay: true,
    keep: "7",
    mail: "off",
    mailFrom: "known",
    mailProvider: "outlook",
  };
  const st: Record<string, Val> = { ...DEFAULTS, size: loadSize(), shrink: String(loadShrink()) };
  const bool = (k: string): [() => boolean, (v: boolean) => void] => [() => st[k] as boolean, (v) => (st[k] = v)];
  const str = (k: string): [() => string, (v: string) => void] => [() => String(st[k]), (v) => (st[k] = v)];
  const num = (k: string): [() => number, (v: number) => void] => [() => st[k] as number, (v) => (st[k] = v)];

  // ── Controls ──

  function sw(label: string, [get, set]: [() => boolean, (v: boolean) => void], after?: () => void): HTMLButtonElement {
    const b = h("button", { class: "sw", type: "button", role: "switch", "aria-label": label }, h("i", { class: "switch" }, h("i")));
    const sync = (): void => {
      const v = get();
      b.classList.toggle("on", v);
      b.setAttribute("aria-checked", String(v));
    };
    b.addEventListener("click", () => {
      set(!get());
      after?.();
      syncAll();
    });
    syncs.push(sync);
    return b;
  }

  function seg(label: string, opts: ReadonlyArray<readonly [string, string]>, [get, set]: [() => string, (v: string) => void]): HTMLElement {
    const g = h("div", { class: "seg-ctl", role: "radiogroup", "aria-label": label });
    const bs = opts.map(([v, text], i) => {
      const b = h("button", { class: "seg-o m12", type: "button", role: "radio" }, text);
      b.addEventListener("click", () => {
        set(v);
        syncAll();
      });
      b.addEventListener("keydown", (e) => {
        const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        e.stopPropagation();
        const j = (i + by + opts.length) % opts.length;
        set(opts[j][0]);
        syncAll();
        bs[j].focus();
      });
      g.append(b);
      return b;
    });
    syncs.push(() => {
      const v = get();
      bs.forEach((b, i) => {
        const on = opts[i][0] === v;
        b.classList.toggle("on", on);
        b.setAttribute("aria-checked", String(on));
        b.tabIndex = on ? 0 : -1;
      });
    });
    return g;
  }

  // One list for every dropdown: glass, under its button, kept on the stage.
  const popList = h("div", { class: "pop-list", role: "listbox", tabindex: "-1" });
  const pop = glass(h("div", { id: "spop", class: "glass" }, popList));
  let popFor: HTMLButtonElement | null = null;
  let popSel = 0;
  let popOpts: ReadonlyArray<readonly [string, string]> = [];
  let popSet: (v: string) => void = () => {};
  const popPaint = (): void => {
    [...popList.children].forEach((n, i) => {
      n.classList.toggle("sel", i === popSel);
      n.setAttribute("aria-selected", String(i === popSel));
    });
    popList.setAttribute("aria-activedescendant", `spop-${popSel}`);
  };
  function closePop(focusBack = false): void {
    if (!popFor) return;
    const b = popFor;
    popFor = null;
    pop.classList.remove("on");
    b.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", popOutside, true);
    if (focusBack) b.focus();
  }
  const popOutside = (e: PointerEvent): void => {
    const t = e.target as Node;
    if (!pop.contains(t) && !popFor?.contains(t)) closePop();
  };
  function openPop(b: HTMLButtonElement, opts: ReadonlyArray<readonly [string, string]>, get: () => string, set: (v: string) => void): void {
    hooks.hideTip();
    popFor = b;
    popOpts = opts;
    popSet = set;
    popSel = Math.max(0, opts.findIndex((o) => o[0] === get()));
    popList.replaceChildren(
      ...opts.map(([v, text], i) =>
        h(
          "div",
          {
            class: "pop-o m13",
            id: `spop-${i}`,
            role: "option",
            onpointermove: () => {
              if (popSel !== i) {
                popSel = i;
                popPaint();
              }
            },
            onclick: () => pick(i),
          },
          h("span", { class: "pop-ck" }, v === get() ? icon("check", 14) : null),
          text,
        ),
      ),
    );
    popList.setAttribute("aria-label", b.getAttribute("aria-label") ?? "");
    popPaint();
    // Stage coordinates: the window is the stage's size, scaled with it.
    const s = el.getBoundingClientRect();
    const k = s.width / (el.offsetWidth || 1);
    const r = b.getBoundingClientRect();
    pop.style.left = `${(r.left - s.left) / k}px`;
    pop.style.width = `${Math.max(r.width / k, 180)}px`;
    pop.classList.add("on");
    const hgt = pop.offsetHeight;
    const below = (r.bottom - s.top) / k + 6;
    const up = below + hgt > 840;
    pop.style.top = `${up ? (r.top - s.top) / k - 6 - hgt : below}px`;
    pop.style.transformOrigin = up ? "50% 100%" : "50% 0";
    b.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", popOutside, true);
    popList.focus({ preventScroll: true });
  }
  function pick(i: number): void {
    popSet(popOpts[i][0]);
    closePop(true);
    syncAll();
  }
  popList.addEventListener("keydown", (e) => {
    const k = e.key;
    if (k === "ArrowDown") popSel = (popSel + 1) % popOpts.length;
    else if (k === "ArrowUp") popSel = (popSel - 1 + popOpts.length) % popOpts.length;
    else if (k === "Home") popSel = 0;
    else if (k === "End") popSel = popOpts.length - 1;
    else if (k === "Enter" || k === " ") return void (e.preventDefault(), e.stopPropagation(), pick(popSel));
    else if (k === "Escape" || k === "Tab") closePop(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
    popPaint();
  });

  function dd(label: string, opts: ReadonlyArray<readonly [string, string]>, [get, set]: [() => string, (v: string) => void], width = 220): HTMLButtonElement {
    const val = h("span", { class: "dd-v m13" });
    const b = h("button", { class: "dd", type: "button", "aria-haspopup": "listbox", "aria-expanded": "false", style: `width:${width}px` }, val, icon("down"));
    const open = (): void => (popFor === b ? closePop() : openPop(b, opts, get, set));
    b.addEventListener("click", open);
    b.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        openPop(b, opts, get, set);
      }
    });
    syncs.push(() => {
      const text = opts.find((o) => o[0] === get())?.[1] ?? "";
      val.textContent = text;
      b.setAttribute("aria-label", `${label}: ${text}`);
    });
    return b;
  }

  /** `commit`: called once the value is chosen (the drag ends, or a key), not on every move. */
  function slider(label: string, min: number, max: number, step: number, [get, set]: [() => number, (v: number) => void], fmt: (v: number) => string, commit?: (v: number) => void): HTMLElement {
    const fill = h("i", { class: "fi" });
    const knob = h("i", { class: "kn" });
    const s = h("div", { class: "sl", role: "slider", tabindex: "0", "aria-label": label, "aria-valuemin": String(min), "aria-valuemax": String(max) }, h("i", { class: "tr" }), fill, knob);
    const out = h("span", { class: "sl-v m12 c2 num" });
    const put = (v: number): void => {
      const n = Math.round((Math.max(min, Math.min(max, v)) - min) / step) * step + min;
      set(Number(n.toFixed(4)));
      syncAll();
    };
    const at = (x: number): void => {
      const r = s.getBoundingClientRect();
      put(min + Math.max(0, Math.min(1, (x - r.left) / r.width)) * (max - min));
    };
    s.addEventListener("pointerdown", (e) => {
      s.setPointerCapture(e.pointerId);
      s.classList.add("drag");
      at(e.clientX);
    });
    s.addEventListener("pointermove", (e) => s.hasPointerCapture(e.pointerId) && at(e.clientX));
    const end = (): void => {
      if (s.classList.contains("drag")) commit?.(get());
      s.classList.remove("drag");
    };
    s.addEventListener("pointerup", end);
    s.addEventListener("pointercancel", end);
    s.addEventListener("keydown", (e) => {
      const v = get();
      const by: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: 5 * step, PageDown: -5 * step };
      if (by[e.key] !== undefined) put(v + by[e.key]);
      else if (e.key === "Home") put(min);
      else if (e.key === "End") put(max);
      else return;
      commit?.(get());
      e.preventDefault();
      e.stopPropagation();
    });
    syncs.push(() => {
      const v = get();
      const p = ((v - min) / (max - min)) * 100;
      fill.style.width = `${p.toFixed(2)}%`;
      knob.style.left = `${p.toFixed(2)}%`;
      out.textContent = fmt(v);
      s.setAttribute("aria-valuenow", String(v));
      s.setAttribute("aria-valuetext", fmt(v));
    });
    return h("div", { class: "sl-wrap" }, s, out);
  }

  const btn = (label: string, onclick: (e: Event) => void, cls = ""): HTMLButtonElement => h("button", { class: `btn sq sbtn ${cls}`, type: "button", onclick }, label);
  /** Says something on a button for a moment (Checking…, Played), then puts it back. */
  const flash = (b: HTMLButtonElement, text: string, ms: number, then?: string): void => {
    const was = b.dataset.was ?? b.textContent ?? "";
    b.dataset.was = was;
    b.textContent = text;
    soon(ms, () => {
      if (then) {
        b.textContent = then;
        soon(1600, () => {
          b.textContent = was;
          delete b.dataset.was;
        });
      } else {
        b.textContent = was;
        delete b.dataset.was;
      }
    });
  };
  /** Keys as keycaps. */
  const keycaps = (combo: string): HTMLElement[] => keysOf(combo).map((k) => h("span", { class: "kc sb12" }, k));
  /** A setting nobody changes: a padlock and a word. */
  const fixed = (word: string, tip: string): HTMLElement => {
    const f = h("span", { class: "fixed m12 c2", tabindex: "0" }, icon("lock", 14), word);
    setTip(f, tip);
    return f;
  };

  // ── Sections, cards, rows ──

  interface Row {
    el: HTMLElement;
    text: string;
  }
  interface Section {
    id: SectionId;
    label: string;
    icon: IconName;
    title: string;
    blurb: string;
    body: HTMLElement;
    nav: HTMLButtonElement;
    count: HTMLElement;
    rows: Row[];
    cards: HTMLElement[];
  }
  const sections: Section[] = [];
  let cur: Section;
  /** Rows built while the sections are built are searchable; later ones (a flow's steps) are not. */
  let building = true;

  function row(label: string, sub: string, ...ctl: Array<Node | null>): HTMLElement {
    const r = h(
      "div",
      { class: "srow" },
      h("div", { class: "s-txt" }, h("span", { class: "sb13 c1 s-l" }, label), sub ? h("span", { class: "r12 c2 s-sub" }, sub) : null),
      h("div", { class: "sctl" }, ...ctl),
    );
    if (building) cur.rows.push({ el: r, text: `${label} ${sub}`.toLowerCase() });
    return r;
  }
  /** More words search finds `r` by, beyond its title and line. */
  function keys(r: HTMLElement, words: string): HTMLElement {
    const rec = cur.rows.find((x) => x.el === r);
    if (rec) rec.text += ` ${words.toLowerCase()}`;
    return r;
  }
  function card(title: string | null, ...kids: Array<Node | null>): HTMLElement {
    const c = glass(h("div", { class: "card glass h reveal scard" }, title ? h("div", { class: "hd s-hd" }, h("span", { class: "b13 c1" }, title)) : null, ...kids));
    cur.cards.push(c);
    return c;
  }
  function section(id: SectionId, label: string, ic: IconName, title: string, blurb: string, build: () => HTMLElement[]): void {
    const count = h("span", { class: "nav-n m11" });
    const nav = h("button", { class: "nav", type: "button", role: "tab", "aria-controls": `ss-${id}` }, icon(ic), h("span", { class: "m13" }, label), count);
    const body = h("div", { class: "ssec", id: `ss-${id}`, role: "tabpanel", "aria-label": title });
    const s: Section = { id, label, icon: ic, title, blurb, body, nav, count, rows: [], cards: [] };
    sections.push(s);
    cur = s;
    body.append(h("div", { class: "s-sec-hd reveal" }, h("div", { class: "sb16 c1" }, title), h("div", { class: "r12 c2" }, blurb)), ...build());
    nav.addEventListener("click", () => {
      if (search.value) {
        search.value = "";
        filter();
      }
      show(id, true);
    });
  }

  /** A row with an icon well, like Home's chips: teal while it is on. */
  function wellRow(ic: IconName, label: string, sub: () => string, toggle: [() => boolean, (v: boolean) => void]): HTMLElement {
    const subEl = h("span", { class: "r12 c2 s-sub" });
    const r = h("div", { class: "srow well-row" }, h("i", { class: "well" }, icon(ic)), h("div", { class: "s-txt" }, h("span", { class: "sb14 c1 s-l" }, label), subEl), h("div", { class: "sctl" }, sw(label, toggle)));
    syncs.push(() => {
      subEl.textContent = sub();
      r.classList.toggle("on", toggle[0]());
    });
    cur.rows.push({ el: r, text: `${label} ${sub()}`.toLowerCase() });
    return r;
  }

  // ── General ──
  section("general", "General", "general", "General", "How Peika starts, where it sits, its language and its clock.", () => [
    card(
      "Start",
      row("Open Peika when Windows starts", "It waits at the top of the screen, small and still", sw("Open Peika when Windows starts", bool("launch"))),
      keys(row("Screen", "Where the bar sits", dd("Screen", [["pointer", "The screen with the pointer"], ["main", "Main · DELL U2723QE"], ["laptop", "Built-in screen"]], str("screen"))), "monitor display"),
      row("Step aside for full screen", "Games and slides keep the whole screen", sw("Step aside for full screen", bool("fullscreen"))),
    ),
    card(
      "Language and time",
      row("Language", "For the bar, Home and Peika’s voice", dd("Language", [["en", "English"], ["fr", "Français"], ["es", "Español"], ["de", "Deutsch"], ["it", "Italiano"]], str("lang"))),
      keys(row("Clock", "Timers and “ends at”", seg("Clock", [["12", "7:42 PM"], ["24", "19:42"]], str("clock"))), "time 24 hour 12 hour"),
    ),
    card("When something is done", row("Fold the answer away after", "It stays while you look at it", slider("Fold the answer away after", 3, 15, 1, num("fold"), (v) => `${v} s`))),
  ]);

  // ── Appearance (round 12): everything that changes how Peika looks ──
  section("appearance", "Appearance", "look", "Appearance", "How Peika looks: its glass, its size, the status under the bar and its small form.", () => [
    card(
      "Look",
      keys(
        row("Look", "Peika glass is sharp; Frosted is Windows’ own acrylic", seg("Look", [["glass", "Peika glass"], ["frosted", "Frosted"]], [() => (hooks.frosted() ? "frosted" : "glass"), (v) => hooks.setFrosted(v === "frosted")])),
        "appearance theme glass frosted acrylic blur transparency style",
      ),
    ),
    card(
      "Size and status",
      keys(
        row("Size", "The bar and Home together", slider("Size", 90, 130, 5, num("size"), (v) => `${v} %`, (v) => {
            localStorage.setItem(SIZE_KEY, String(v));
            hooks.setSize(v);
          })),
        "scale zoom bigger smaller appearance",
      ),
      keys(row("Status under the bar", "What runs, in a small chip while Peika rests", seg("Status under the bar", [["always", "Always"], ["busy", "When busy"], ["never", "Never"]], str("chip"))), "chip pill appearance"),
      keys(
        row("Auto-shrink after", "With nothing going on, the bar becomes a small dot until you come near", seg("Auto-shrink after", SHRINK_CHOICES, [
            () => String(st.shrink),
            (v) => {
              st.shrink = v;
              localStorage.setItem(SHRINK_KEY, v);
              hooks.setShrink(Number(v));
            },
          ])),
        "small form dot minimise minimize idle appearance",
      ),
    ),
  ]);

  // ── Agents ──
  interface Agent {
    key: string;
    name: string;
    file: string;
  }
  const AGENTS: Agent[] = [
    { key: "claude", name: "Claude Code", file: "~/.claude/settings.json" },
    { key: "codex", name: "Codex", file: "~/.codex/config.toml" },
    { key: "gemini", name: "Gemini CLI", file: "~/.gemini/settings.json" },
    { key: "antigravity", name: "Antigravity", file: "~/.gemini/antigravity/settings.json" },
  ];
  const isOn = (a: Agent): boolean => a.key !== "antigravity" || Boolean(st["agent.antigravity.on"]);
  function agentCard(a: Agent): HTMLElement {
    const sub = h("span", { class: "r12 c2" });
    const stat = h("span", { class: "stat m12" }, h("i"), h("span"));
    const head = h(
      "div",
      { class: "agent-hd" },
      agentMark(a.name, 32, "amark"),
      h("div", { class: "s-txt" }, h("span", { class: "sb14 c1" }, a.name), sub),
      stat,
    );
    const check = btn("Check", () => flash(check, "Checking…", 700, "Works · 4 ms"));
    const rows = h(
      "div",
      { class: "agent-rows" },
      row("Show its sessions", "In the status chip and in Home", sw(`Show ${a.name}’s sessions`, bool(`agent.${a.key}.show`))),
      row("Bring its requests to Peika", "You answer in Peika’s window; Peika never presses Allow for you", sw(`Bring ${a.name}’s requests to Peika`, bool(`agent.${a.key}.ask`))),
      row("Hook", `peika-hook in ${a.file}, backed up before every change`, check),
    );
    // Connecting: the change is shown first, written only on a click (CLAUDE.md).
    const flow = h(
      "div",
      { class: "flow" },
      h("div", { class: "r12 c2", style: "line-height:18px" }, `Peika adds one hook to ${a.file}. It backs the file up first, merges, and writes only when you say so. The change:`),
      h(
        "pre",
        { class: "diff mono12" },
        h("span", { class: "c2" }, '  "hooks": {\n'),
        h("span", { class: "add" }, `+   "PreToolUse": [{ "command": "peika-hook ${a.key}" }],\n`),
        h("span", { class: "add" }, `+   "Notification": [{ "command": "peika-hook ${a.key}" }]\n`),
        h("span", { class: "c2" }, "  }"),
      ),
      h("div", { class: "r12 c2" }, `Backup: ${a.file.replace(/\.json$/, "")}.2026-12-11.json`),
      h(
        "div",
        { class: "flow-acts" },
        btn("Cancel", () => {
          c.classList.remove("flowing");
          connect.focus();
        }),
        btn("Write the change", () => {
          st[`agent.${a.key}.on`] = true;
          c.classList.remove("flowing");
          syncAll();
        }, "pri"),
      ),
    );
    const connect = btn("Connect…", () => {
      c.classList.add("flowing");
      (flow.querySelector(".pri") as HTMLElement | null)?.focus();
    });
    const off = h("div", { class: "agent-off" }, h("span", { class: "r12 c2" }, "Connect it to see its sessions here and answer its requests in Peika’s window."), connect);
    const c = card(null, head, rows, off, flow);
    c.classList.add("agent-card");
    syncs.push(() => {
      const on = isOn(a);
      const n = hooks.running(a.name);
      c.classList.toggle("off", !on);
      stat.classList.toggle("ok", on);
      (stat.lastChild as HTMLElement).textContent = on ? "Connected" : "Not connected";
      sub.textContent = on ? `Hook installed · ${n === 0 ? "nothing running" : n === 1 ? "1 session running" : `${n} sessions running`}` : "Found on this computer · no hook yet";
    });
    cur.rows.push({ el: head, text: `${a.name} agent hook connect`.toLowerCase() });
    return c;
  }
  const look = btn("Look now", () => flash(look, "Looking…", 900, "Found 4 · nothing new"));
  section("agents", "Agents", "agents", "Agents", "The coding agents Peika watches, and what it shows of them.", () => [
    ...AGENTS.map(agentCard),
    card(
      "Every agent",
      row("Show agents with nothing to do", "Idle sessions stay out of the chip", sw("Show agents with nothing to do", bool("idle"))),
      row("Look for agents", "Claude Code, Codex, Gemini CLI and Antigravity, at each start", look),
    ),
  ]);

  // ── Voice ──
  const tryBtn = btn("Try it", () => {
    flash(tryBtn, "Say “Hey Peika”…", 1800, "Hi, I heard you");
  });
  const talkKeys = h("span", { class: "hk-ro" });
  syncs.push(() => {
    const c = hotkeys.get("talk");
    talkKeys.replaceChildren(...(c ? keycaps(c) : [h("span", { class: "m12 c2" }, "Not set")]));
  });
  const hearIt = btn("Hear it", () => flash(hearIt, "Playing…", 1400));
  section("voice", "Voice", "voice", "Voice", "Greeting Peika with “Hey Peika”, the microphone, and how Peika answers out loud.", () => [
    card(
      "Hey Peika",
      keys(row("Greet Peika", "Say “Hey Peika” and Peika listens. Heard on this computer; nothing is recorded or sent", sw("Greet Peika", [() => hooks.caps().voice, (v) => hooks.setCap("voice", v)])), "hey wake word listen voice ok"),
      row("Sensitivity", "Higher hears you from further, with more false starts", slider("Sensitivity", 1, 10, 1, num("sens"), (v) => (v <= 3 ? "Low" : v <= 7 ? "Balanced" : "High"))),
      row("Try it", "Press, then say “Hey Peika”", tryBtn),
    ),
    card(
      "Microphone",
      row("Microphone", "", dd("Microphone", [["default", "Default · Realtek Audio"], ["usb", "Headset · USB"], ["cam", "Webcam · C920"]], str("mic"), 240)),
      row("Talk hotkey", "Press it once, then speak", talkKeys, btn("Change", () => show("hotkeys", true))),
    ),
    card(
      "Peika’s voice",
      row("Speak answers aloud", "Short answers only; longer ones stay on screen", sw("Speak answers aloud", bool("speak"))),
      row("Voice", "", dd("Voice", [["ava", "Ava · warm"], ["leo", "Leo · calm"], ["iris", "Iris · bright"]], str("voiceName"), 180), hearIt),
      row("Speed", "", slider("Speed", 0.8, 1.5, 0.1, num("speed"), (v) => `${v.toFixed(1)}×`)),
    ),
  ]);

  // ── What Peika may do ──
  const capSub = (n: CapName, on: string, off: string) => (): string => (hooks.caps()[n] ? on : off);
  const capToggle = (n: CapName): [() => boolean, (v: boolean) => void] => [() => hooks.caps()[n], (v) => hooks.setCap(n, v)];
  const tags = h("div", { class: "tags" });
  const NEVER = ["Password managers", "Banking", "Private windows"];
  const MORE = ["Messages", "Mail"];
  const drawTags = (): void => {
    tags.replaceChildren(
      ...NEVER.map((t) => h("span", { class: "tag m12" }, t)),
      MORE.length
        ? iconButton("plus", `Add “${MORE[0]}”`, () => {
            NEVER.push(MORE.shift()!);
            drawTags();
            (tags.lastElementChild as HTMLElement | null)?.focus();
          }, "ib sq sm")
        : "",
    );
  };
  drawTags();
  section("abilities", "Permissions", "shield", "What Peika may do", "Seeing, hearing and acting: the same switches as Home’s Capabilities card and the menu.", () => [
    card(
      null,
      wellRow("screen", "Screen", capSub("screen", "On · watching the Claude window", "Off · sees nothing"), capToggle("screen")),
      row("What I look at", "", seg("What I look at", [["claude", "The Claude window"], ["agents", "Agent windows"], ["all", "Whole screen"]], str("sees"))),
      row("Never look at", "Skipped even when they’re in front", tags),
    ),
    card(
      null,
      wellRow("voice", "Voice", capSub("voice", "On · say “Hey Peika”", "Off · not listening"), capToggle("voice")),
      keys(row("Hey Peika, microphone, voice", "", btn("Voice settings", () => show("voice", true))), "wake word greet listen"),
    ),
    card(
      null,
      wellRow("control", "Control", capSub("control", "On · clicks and types for you", "Off · can’t click"), capToggle("control")),
      row("Ask before each click", "I show where I’ll click and wait for your word", sw("Ask before each click", bool("askClick"))),
      row("Passwords and payments", "I never type them, even when asked", fixed("Never", "Fixed: Peika never types a password or pays")),
      row("Permission requests", "Peika never presses Allow for you", fixed("Your click", "Fixed: only your click allows a request")),
    ),
  ]);

  // ── Notifications and Quiet ──
  // Sounds (sounds.ts): real, kept in localStorage.
  const snd = <K extends "ui" | "volume" | "evenInQuiet">(k: K): [() => ReturnType<typeof soundPrefs>[K], (v: ReturnType<typeof soundPrefs>[K]) => void] => [
    () => soundPrefs()[k],
    (v) => setSoundPref(k, v),
  ];
  const hearSound = btn("Hear it", () => {
    const none = soundPrefs().needs === "none";
    if (!none) needsSound(true);
    flash(hearSound, none ? "No sound" : "Playing…", 900);
  });
  setTip(hearSound, "Play the sound an agent makes when it needs you");
  section("notify", "Notifications", "bell", "Notifications and Quiet", "When Peika speaks up, and when it keeps to a dot.", () => [
    card(
      "Quiet",
      row("Quiet", "Only a small dot shows; nothing speaks or pops up", sw("Quiet", [() => hooks.quietOn(), (v) => hooks.setQuietOn(v)])),
      row("When a video plays full screen", "Quiet comes on by itself, and goes", sw("Quiet when a video plays full screen", bool("autoVideo"))),
      row("When I share my screen", "So nothing private shows in a call", sw("Quiet when I share my screen", bool("autoShare"))),
      row("Quiet hours", "", dd("Quiet hours", [["off", "Off"], ["22", "10 PM – 7 AM"], ["23", "11 PM – 8 AM"], ["we", "Weekends"]], str("hours"), 180)),
    ),
    // Round 10: the notification cards, one switch a source (notify.ts).
    card(
      "Cards under the bar",
      ...NOTE_KINDS.map(([k, label, sub]) => keys(row(label, sub, sw(label, [() => notePref(k), (v) => setNotePref(k, v)])), "notification card toast alert")),
      row("Requests", "Never a card: an agent’s request always comes to the bar", fixed("Always the bar", "Fixed: a request always comes to the bar, and waits there")),
    ),
    card(
      "Sounds",
      keys(row("Interface sounds", "Soft sounds as Peika starts, opens, listens and finishes", sw("Interface sounds", snd("ui"))), "audio sfx mute"),
      keys(row("Volume", "Every sound Peika makes", slider("Volume", 0, 100, 5, snd("volume"), (v) => `${v} %`, () => soundSample())), "loud quiet audio"),
    ),
    card(
      "When an agent needs you",
      row(
        "Sound",
        "Two soft notes, never an alarm",
        dd("Sound", NEEDS_SOUNDS, [
          () => soundPrefs().needs,
          (v) => {
            setSoundPref("needs", v as NeedsSound);
            needsSound(true);
          },
        ], 180),
        hearSound,
      ),
      row("Even in Quiet", "A request still shows as an amber dot, with its sound", sw("Requests show even in Quiet", snd("evenInQuiet"))),
    ),
    card(
      "Windows",
      row("Also in the notification centre", "For when Peika is hidden", sw("Also in the notification centre", bool("winNotify"))),
      row("Badge on the taskbar icon", "How many wait for you", sw("Badge on the taskbar icon", bool("badge"))),
    ),
  ]);

  // ── Integrations ──
  const shelfN = h("span", {});
  const clearBtn = btn("Clear the shelf", () => {
    hooks.clearShelf();
    syncAll();
  });
  syncs.push(() => {
    const n = hooks.shelf();
    shelfN.textContent = n === 0 ? "Empty" : `${n} file${n === 1 ? "" : "s"} waiting`;
    clearBtn.disabled = n === 0;
  });
  // Mail: off → choose → waiting for the browser → connected. No password is ever asked here.
  const mailStep = h("div", { class: "mail-step" });
  const mailSub = (): string =>
    st.mail === "on" ? `Connected · ${st.mailProvider === "gmail" ? "Gmail" : st.mailProvider === "imap" ? "Other mail" : "Outlook"} · reads only` : "Not connected";
  function drawMail(): void {
    const m = st.mail;
    mailCard.classList.toggle("flowing", m === "choose" || m === "wait");
    if (m === "choose") {
      mailStep.replaceChildren(
        h("div", { class: "flow" },
          row("Your mail", "", seg("Your mail", [["outlook", "Outlook"], ["gmail", "Gmail"], ["imap", "Other"]], str("mailProvider"))),
          h("div", { class: "r12 c2", style: "line-height:18px" }, "Your browser opens the provider’s own sign-in page. Peika never sees your password: the sign-in gives it a key that only reads mail, kept in Windows Credential Manager."),
          h("div", { class: "flow-acts" }, btn("Cancel", () => setMail("off")), btn("Continue in the browser", () => setMail("wait"), "pri ext")),
        ),
      );
      syncAll();
    } else if (m === "wait") {
      mailStep.replaceChildren(
        h("div", { class: "flow" },
          h("div", { class: "wait-line sb13 c1" }, h("i", { class: "wdot" }), "Waiting for the sign-in in your browser…"),
          h("div", { class: "r12 c2" }, "In the prototype no browser opens and nothing is sent."),
          h("div", { class: "flow-acts" }, btn("Cancel", () => setMail("off")), btn("Pretend it worked", () => setMail("on"), "pri")),
        ),
      );
    } else if (m === "on") {
      mailStep.replaceChildren(
        row("Tell me about new mail from", "", dd("Tell me about new mail from", [["all", "Everyone"], ["known", "People I know"], ["none", "Nobody"]], str("mailFrom"), 180)),
        row("Sending", "Peika never sends a mail without your click", fixed("Your click", "Fixed: Peika never sends a mail on its own")),
        row("Disconnect", "Deletes the key from Windows Credential Manager", btn("Disconnect", () => setMail("off"))),
      );
      syncAll();
    } else mailStep.replaceChildren();
    mailConnect.hidden = m !== "off";
  }
  const setMail = (m: string): void => {
    st.mail = m;
    drawMail();
    syncAll();
    (mailCard.querySelector<HTMLElement>(".flow .pri") ?? mailCard.querySelector<HTMLElement>(".mail-step .btn, .mail-step .dd"))?.focus();
    if (m === "off") mailConnect.focus();
  };
  const mailConnect = btn("Connect…", () => setMail("choose"));
  let mailCard!: HTMLElement;
  section("integrations", "Integrations", "plug", "Integrations", "Music, timers, the shelf and mail.", () => [
    card(null, wellRow("music", "Music", () => (st.music ? "Controls what plays in Windows" : "Off"), bool("music")), row("Show the player in Home", "", sw("Show the player in Home", bool("musicHome")))),
    card(
      null,
      wellRow("timer", "Timers", () => (st.timers ? "Built in · “Hey Peika, set a timer”" : "Off"), bool("timers")),
      row("Sound when a timer ends", "", dd("Sound when a timer ends", [["bell", "Bell"], ["chime", "Soft chime"], ["knock", "Knock"]], str("timerSound"), 180)),
      row("Say it aloud", "“Your oven timer is done”", sw("Say it aloud", bool("timerSay"))),
    ),
    (() => {
      const c = card(null, h("div", { class: "srow well-row on" }, h("i", { class: "well" }, icon("shelf")), h("div", { class: "s-txt" }, h("span", { class: "sb14 c1 s-l" }, "Shelf"), h("span", { class: "r12 c2 s-sub" }, shelfN))));
      cur.rows.push({ el: c.lastElementChild as HTMLElement, text: "shelf files dropped" });
      c.append(
        row("Keep dropped files for", "", dd("Keep dropped files for", [["1", "1 day"], ["7", "7 days"], ["30", "30 days"], ["ever", "Until I clear them"]], str("keep"), 180)),
        row("Clear the shelf", "The originals stay where they are", clearBtn),
      );
      return c;
    })(),
    (() => {
      const mSub = h("span", { class: "r12 c2 s-sub" });
      const mRow = h("div", { class: "srow well-row" }, h("i", { class: "well" }, icon("mail")), h("div", { class: "s-txt" }, h("span", { class: "sb14 c1 s-l" }, "Mail"), mSub), h("div", { class: "sctl" }, mailConnect));
      syncs.push(() => {
        mSub.textContent = mailSub();
        mRow.classList.toggle("on", st.mail === "on");
      });
      cur.rows.push({ el: mRow, text: "mail email connect outlook gmail" });
      mailCard = card(null, mRow, mailStep);
      return mailCard;
    })(),
  ]);

  // ── Hotkeys ──
  let rec: { id: HotkeyId; ctl: HotkeyCtl } | null = null;
  interface HotkeyCtl {
    id: HotkeyId;
    render(): void;
    note(text: string, kind: "warn" | "err" | "ok" | "", acts?: HTMLElement[]): void;
    live(mods: string[]): void;
    button: HTMLButtonElement;
  }
  const hkCtls: HotkeyCtl[] = [];
  function hotkeyRow(id: HotkeyId): HTMLElement[] {
    const d = HOTKEYS.find((x) => x.id === id)!;
    const caps = h("span", { class: "hk-keys" });
    const b = h("button", { class: "hk", type: "button" }, caps);
    const reset = iconButton("undo", "", () => {
      hotkeys.reset(id);
      ctl.note("", "");
      b.focus();
    }, "ib sq sm hk-reset");
    const clear = iconButton("x", "Remove this hotkey", () => {
      hotkeys.set(id, "");
      ctl.note("", "");
      b.focus();
    }, "ib sq sm hk-clear");
    const note = h("div", { class: "hk-note r12" });
    const ctl: HotkeyCtl = {
      id,
      button: b,
      render() {
        const c = hotkeys.get(id);
        const recording = rec?.id === id;
        b.classList.toggle("rec", recording);
        if (!recording) caps.replaceChildren(...(c ? keycaps(c) : [h("span", { class: "m12 c2 none" }, "Not set")]));
        b.setAttribute("aria-label", `${d.label}: ${c ? say(c) : "not set"}. ${recording ? "Press the new keys; Esc cancels." : "Press to change."}`);
        const isDef = hotkeys.isDefault(id);
        reset.classList.toggle("hide", isDef);
        reset.tabIndex = isDef ? -1 : 0;
        setTip(reset, d.def ? `Back to ${say(d.def)}` : "Back to none");
        clear.classList.toggle("hide", !c);
        clear.tabIndex = c ? 0 : -1;
      },
      note(text, kind, acts = []) {
        note.className = `hk-note r12 ${kind}`;
        note.replaceChildren(...(text ? [h("span", {}, text), ...acts] : []));
      },
      live(mods) {
        caps.replaceChildren(...mods.map((m) => h("span", { class: "kc sb12" }, m)), h("span", { class: "m12 rec-t" }, mods.length ? "…" : "Press the keys"));
      },
    };
    b.addEventListener("click", () => (rec?.id === id ? stopRec() : startRec(ctl)));
    hkCtls.push(ctl);
    const r = row(d.label, d.hint, b, reset, clear);
    r.classList.add("hk-row");
    return [r, note];
  }
  function startRec(ctl: HotkeyCtl): void {
    if (rec) stopRec();
    hooks.hideTip();
    rec = { id: ctl.id, ctl };
    ctl.note("Press the new keys. Esc cancels, Backspace removes it.", "");
    ctl.render();
    ctl.live([]);
    window.addEventListener("keydown", recKey, true);
    window.addEventListener("keyup", recUp, true);
    document.addEventListener("pointerdown", recOutside, true);
  }
  function stopRec(keepNote = false): void {
    if (!rec) return;
    const { ctl } = rec;
    rec = null;
    window.removeEventListener("keydown", recKey, true);
    window.removeEventListener("keyup", recUp, true);
    document.removeEventListener("pointerdown", recOutside, true);
    if (!keepNote) ctl.note("", "");
    ctl.render();
  }
  const recOutside = (e: PointerEvent): void => {
    if (rec && !rec.ctl.button.contains(e.target as Node)) stopRec();
  };
  const recUp = (e: KeyboardEvent): void => {
    if (!rec) return;
    e.stopImmediatePropagation();
    rec.ctl.live(modsOf(e).filter((m) => m !== e.key.replace("Control", "Ctrl")));
  };
  function recKey(e: KeyboardEvent): void {
    if (!rec) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const { ctl, id } = rec;
    const bare = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    if (bare && e.key === "Escape") return stopRec();
    if (bare && e.key === "Tab") return stopRec();
    if (bare && (e.key === "Backspace" || e.key === "Delete")) {
      stopRec();
      hotkeys.set(id, "");
      ctl.note("Removed. Nothing opens this now.", "ok");
      return;
    }
    const c = comboOf(e);
    if (!c) return ctl.live(modsOf(e));
    const why = refuse(c);
    if (why) {
      ctl.live([]);
      ctl.note(`${say(c)}: ${why}`, "err");
      return;
    }
    const other = hotkeys.owner(c, id);
    stopRec(true);
    if (other) {
      // Taken: say by what, and let the user move it here or keep it there.
      ctl.note(`${say(c)} is already used by “${other.label}”.`, "warn", [
        btn("Use it here", () => {
          hotkeys.set(other.id, "");
          hotkeys.set(id, c);
          ctl.note(`${say(c)} now does this. “${other.label}” has no hotkey.`, "ok");
          ctl.button.focus();
        }, "pri sm"),
        btn("Keep it there", () => {
          ctl.note("", "");
          ctl.button.focus();
        }, "sm"),
      ]);
      ((ctl.button.closest(".scard")?.querySelector(".hk-note.warn .pri") as HTMLElement | null) ?? ctl.button).focus();
      return;
    }
    hotkeys.set(id, c);
    ctl.note(`Saved. ${say(c)} now does this.`, "ok");
  }
  hotkeys.onChange(() => {
    hkCtls.forEach((c) => c.render());
    syncAll();
  });
  const resetAll = btn("Reset to defaults", () => {
    stopRec();
    hotkeys.resetAll();
    hkCtls.forEach((c) => c.note("", ""));
    flash(resetAll, "Done", 1200);
  }, "sm");
  // A fixed key lines up with the ones that change: the same box, a padlock where × is.
  const fixedRow = (keys: string[], label: string, sub: string): HTMLElement => {
    const lock = h("span", { class: "hk-lock", tabindex: "0" }, icon("lock", 14));
    setTip(lock, keys.join(" ") === say(FIXED) ? "Fixed: Ctrl K always puts the caret in the bar" : "Fixed: these keys can’t be changed");
    return row(label, sub, h("span", { class: "hk ro" }, h("span", { class: "hk-keys" }, ...keys.map((k) => h("span", { class: "kc sb12" }, k)))), h("i", { class: "hk-gap" }), lock);
  };
  section("hotkeys", "Hotkeys", "keyboard", "Hotkeys", "Click a hotkey and press the new keys. In this prototype they work while its window has focus.", () => {
    const c = card(
      null,
      h("div", { class: "hd s-hd" }, h("span", { class: "b13 c1" }, "Shortcuts"), resetAll),
      fixedRow(keysOf(FIXED), "Put the caret in the bar", "Always Ctrl K, from anywhere"),
      ...HOTKEYS.flatMap((d) => hotkeyRow(d.id)),
    );
    return [
      c,
      card(
        "Keys on screen",
        fixedRow(["Esc"], "One step back", "Closes, cancels, or denies a request"),
        fixedRow(["Enter"], "Go ahead", "Opens what waits; allows once in a request"),
        fixedRow(["←", "→"], "The next one waiting", "When more than one agent needs you"),
      ),
    ];
  });

  // ── About ──
  const upd = btn("Check for updates", () => flash(upd, "Checking…", 1100, "Up to date"));
  const logBtn = btn("Open the folder", () => flash(logBtn, "Opened", 1200));
  const resetBox = h("div", { class: "sctl" });
  const askReset = (): void => {
    resetBox.replaceChildren(
      h("span", { class: "m12 c2" }, "Every setting, back as it came?"),
      btn("Cancel", () => drawReset(true)),
      btn("Reset", () => {
        Object.assign(st, DEFAULTS);
        hotkeys.resetAll();
        hooks.setFrosted(false);
        drawMail();
        syncAll();
        drawReset(true);
        flash(resetBox.firstElementChild as HTMLButtonElement, "Reset", 1400);
      }, "red"),
    );
    (resetBox.querySelector(".red") as HTMLElement).focus();
  };
  const drawReset = (focus = false): void => {
    const b = btn("Reset everything…", askReset);
    resetBox.replaceChildren(b);
    if (focus) b.focus();
  };
  drawReset();
  section("about", "About", "info", "About Peika", "The version, what Peika keeps, and what it sends.", () => {
    const top = card(
      null,
      h("div", { class: "about-hd" }, h("i", { class: "about-orb" }), h("div", { class: "s-txt" }, h("span", { class: "b16 c1" }, "Peika"), h("span", { class: "r12 c2" }, "Version 0.9.0 · prototype · a fork of Coucou")), upd),
    );
    cur.rows.push({ el: top.lastElementChild as HTMLElement, text: "peika version update" });
    const resetRow = row("Reset all settings", "Hotkeys, the look and every switch go back as they came", resetBox);
    resetRow.lastElementChild?.replaceWith(resetBox);
    return [
      top,
      card(
        "Privacy",
        row("Telemetry", "Peika sends nothing about you, anywhere", fixed("None", "Fixed: there is no telemetry")),
        row("Network", "Only to services you set up: mail, if connected, and updates", fixed("Yours only", "Fixed: no other calls")),
        row("Secrets", "Keys live in Windows Credential Manager, never in a file", fixed("Kept safe", "Fixed: never on disk")),
      ),
      card(null, row("Peika’s log", "For a bug report; it never holds what you say", logBtn), resetRow),
    ];
  });

  building = false;

  // ── The window ──
  const search = h("input", { class: "s-search m13", type: "text", placeholder: "Search settings", spellcheck: "false", autocomplete: "off", "aria-label": "Search settings" });
  const nav = h("div", { class: "nav-list", role: "tablist", "aria-orientation": "vertical", "aria-label": "Settings" }, ...sections.map((s) => s.nav));
  const side = glass(
    h(
      "div",
      { class: "card glass h reveal sside" },
      h("label", { class: "s-find" }, icon("search"), search),
      nav,
    ),
  );
  const note = glass(h("div", { class: "card glass h reveal snote" }, h("span", { class: "r12 c2" }, "Everything here stays on this computer. Keys and passwords go to Windows Credential Manager.")));
  const empty = h("div", { class: "s-empty r14 c2" });
  const scroll = h("div", { class: "s-scroll" }, ...sections.map((s) => s.body), empty);
  const homeHint = h("span", { class: "kbd sm sb10" }, "Esc");
  const title = h("div", { class: "sb22 c1 reveal s-title" }, "Settings");
  const homeBtn = h("button", { class: "btn sq reveal s-home", type: "button", onclick: () => hooks.home() }, icon("home"), h("span", {}, "Home"), homeHint);
  const closeBtn = iconButton("x", "Close settings", () => hooks.close(), "ib sq reveal s-close");
  const el = h(
    "div",
    { id: "settings", role: "dialog", "aria-label": "Peika settings", inert: true },
    h("div", { class: "s-head" }, title, h("i", { style: "flex:1" }), homeBtn, closeBtn),
    h("div", { class: "s-grid" }, h("div", { class: "col", style: "width:240px" }, side, note), scroll),
    pop,
  );

  let active: SectionId = "general";
  function show(id: SectionId, animate = false): void {
    const changed = id !== active;
    active = id;
    closePop();
    if (rec) stopRec();
    for (const s of sections) {
      const on = s.id === id;
      s.nav.classList.toggle("on", on);
      s.nav.setAttribute("aria-selected", String(on));
      s.nav.tabIndex = on ? 0 : -1;
      if (!search.value.trim()) s.body.hidden = !on;
    }
    if (search.value.trim()) return;
    scroll.scrollTop = 0;
    // A new section rises in, card after card; the animations end, so nothing runs after.
    if (animate && changed && !motion.reduced && el.classList.contains("on")) {
      const s = sections.find((x) => x.id === id)!;
      [...s.body.querySelectorAll<HTMLElement>(".reveal")].forEach((n, i) =>
        n.animate([{ opacity: 0, transform: "translateY(6px)", filter: "blur(2px)" }, { opacity: 1, transform: "none", filter: "none" }], {
          duration: 240,
          delay: i * 30,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "backwards",
        }),
      );
    }
  }
  // The section list: ↑/↓ move and show, Home/End jump.
  nav.addEventListener("keydown", (e) => {
    const i = sections.findIndex((s) => s.nav === document.activeElement);
    if (i < 0) return;
    const k = e.key;
    const j = k === "ArrowDown" ? i + 1 : k === "ArrowUp" ? i - 1 : k === "Home" ? 0 : k === "End" ? sections.length - 1 : -99;
    if (j === -99) return;
    e.preventDefault();
    e.stopPropagation();
    const s = sections[(j + sections.length) % sections.length];
    if (search.value) {
      search.value = "";
      filter();
    }
    show(s.id, true);
    s.nav.focus();
  });

  // Search: every word must be in a row's words (or the section's name); the
  // matching rows of every section show, under their section's title.
  function filter(): void {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const on = words.length > 0;
    el.classList.toggle("searching", on);
    let any = false;
    for (const s of sections) {
      const whole = on && words.every((w) => s.label.toLowerCase().includes(w));
      let n = 0;
      for (const r of s.rows) {
        const hit = !on || whole || words.every((w) => r.text.includes(w));
        r.el.hidden = !hit;
        if (hit) n++;
      }
      for (const c of s.cards) c.hidden = on && !whole && ![...c.querySelectorAll<HTMLElement>(".srow, .agent-hd, .about-hd")].some((r) => !r.hidden && s.rows.some((x) => x.el === r));
      s.body.hidden = on ? n === 0 : s.id !== active;
      s.count.textContent = on && n ? String(n) : "";
      s.nav.classList.toggle("faint", on && n === 0);
      if (on && n) any = true;
    }
    empty.hidden = !on || any;
    empty.textContent = `Nothing matches “${search.value.trim()}”.`;
    if (!on) show(active);
    scroll.scrollTop = 0;
  }
  search.addEventListener("input", filter);
  search.addEventListener("keydown", (e) => {
    // Esc clears the search first; empty, it lets Esc go back a level.
    if (e.key === "Escape" && search.value) {
      e.preventDefault();
      e.stopPropagation();
      search.value = "";
      filter();
    } else if (e.key === "Enter") {
      // Enter goes to the first match.
      e.preventDefault();
      const first = scroll.querySelector<HTMLElement>(".ssec:not([hidden]) .srow:not([hidden]) :is(button, [tabindex='0'])");
      first?.focus();
    } else if (e.key === "ArrowDown" && !search.value) {
      e.preventDefault();
      sections.find((s) => s.id === active)?.nav.focus();
    }
    if (e.key !== "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) e.stopPropagation();
  });
  scroll.addEventListener("scroll", () => closePop(), { passive: true });

  // ── Soft edges (round 9) ──
  // The column fades out over FADE px at an edge only while there is more
  // beyond it: none at the top when scrolled to the top, none at the bottom at
  // the end, and in between the fade grows with what is left to scroll, so it
  // eases in and out. Recomputed on scroll and when the content's size
  // changes, never per frame. The mask is on each card, not on the column:
  // a mask on the column would make it the cards' backdrop root, and their
  // glass would blur nothing. Each mask reaches MASK_OUT px past its card so
  // its shadow is not cut.
  const FADE = 28;
  const MASK_OUT = 48;
  const masked = new Set<HTMLElement>();
  function fadeEdges(): void {
    const view = scroll.getBoundingClientRect();
    const k = view.height / (scroll.offsetHeight || 1) || 1;
    const top = Math.min(1, scroll.scrollTop / FADE);
    const bottom = Math.min(1, Math.max(0, scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop) / FADE);
    const now = new Set<HTMLElement>();
    for (const n of scroll.querySelectorAll<HTMLElement>(".ssec:not([hidden]) > *, .s-empty:not([hidden])")) {
      const r = n.getBoundingClientRect();
      if (!r.height) continue;
      // The column's edges in the element's own px (0 = its top).
      const yT = (view.top - r.top) / k;
      const yB = (view.bottom - r.top) / k;
      const hgt = r.height / k;
      const atTop = top > 0 && yT + FADE > -MASK_OUT && yT < hgt + MASK_OUT;
      const atBottom = bottom > 0 && yB - FADE < hgt + MASK_OUT && yB > -MASK_OUT;
      if (!atTop && !atBottom) continue;
      // In the mask's px (it starts MASK_OUT above the element). Past an edge
      // the column clips the content anyway.
      const o = MASK_OUT;
      const aT = `rgba(0,0,0,${(1 - top).toFixed(3)})`;
      const aB = `rgba(0,0,0,${(1 - bottom).toFixed(3)})`;
      const stops = atTop ? [`${aT} 0px`, `${aT} ${(yT + o).toFixed(1)}px`, `#000 ${(yT + o + FADE).toFixed(1)}px`] : ["#000 0px"];
      if (atBottom) stops.push(`#000 ${(yB + o - FADE).toFixed(1)}px`, `${aB} ${(yB + o).toFixed(1)}px`, `${aB} 100%`);
      else stops.push("#000 100%");
      n.style.setProperty("--fade", `linear-gradient(180deg, ${stops.join(", ")})`);
      n.classList.add("edge-fade");
      now.add(n);
    }
    for (const n of masked) {
      if (now.has(n)) continue;
      n.classList.remove("edge-fade");
      n.style.removeProperty("--fade");
    }
    masked.clear();
    for (const n of now) masked.add(n);
  }
  scroll.addEventListener("scroll", fadeEdges, { passive: true });
  const fadeSizes = new ResizeObserver(() => fadeEdges());
  fadeSizes.observe(scroll);
  for (const s of sections) fadeSizes.observe(s.body);

  // The light on the rims, by Home's rule.
  const lit = (): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(".glass.h")].filter((c) => c.offsetParent);
  const glow = new RimGlow(el, REACH);
  el.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || motion.reduced || !el.classList.contains("on")) return;
    glow.aim(lit(), e);
  });
  el.addEventListener("pointerleave", () => glow.release());

  // Open and close: the cards in the order of x + y on screen.
  let closeTotal = 0;
  let closing = 0;
  const shown = (): HTMLElement[] =>
    [...el.querySelectorAll<HTMLElement>(".reveal")]
      .filter((n) => n.getClientRects().length > 0)
      .map((n) => {
        const r = n.getBoundingClientRect();
        return { n, s: r.left + r.top };
      })
      .sort((a, b) => a.s - b.s)
      .map((x) => x.n);
  const stagger = (delay: number): void => {
    shown().forEach((n, i) => n.style.setProperty("--d", `${delay + FIRST + i * STAGGER}ms`));
  };
  const staggerClose = (): void => {
    const items = shown();
    // Cards scrolled out of sight leave at once: only what is seen takes time.
    const view = scroll.getBoundingClientRect();
    const seen = items.filter((n) => !scroll.contains(n) || (n.getBoundingClientRect().bottom > view.top && n.getBoundingClientRect().top < view.bottom));
    closeTotal = (seen.length - 1) * C_STAGGER + C_CARD;
    items.forEach((n) => {
      const i = seen.indexOf(n);
      n.style.setProperty("--dc", `${i < 0 ? 0 : (seen.length - 1 - i) * C_STAGGER}ms`);
    });
  };

  let from: "home" | "rest" = "rest";
  const sync = (): void => {
    syncAll();
    hkCtls.forEach((c) => c.render());
  };
  sync();
  show("general");
  empty.hidden = true;

  return {
    el,
    hotkeys,
    open(live, opts = {}) {
      window.clearTimeout(closing);
      el.classList.remove("closing");
      el.inert = false;
      if (opts.from) from = opts.from;
      // A new opening starts with an empty search.
      if (!el.classList.contains("on") && search.value) {
        search.value = "";
        filter();
      }
      if (opts.section) {
        if (search.value) {
          search.value = "";
          filter();
        }
        show(opts.section);
      }
      homeHint.hidden = from !== "home";
      setTip(closeBtn, from === "home" ? "Close settings and Home" : "Close settings (Esc)");
      sync();
      const wasOn = el.classList.contains("on");
      if (!wasOn) stagger(live && !motion.reduced ? (opts.delay ?? 0) : 0);
      el.classList.add("on");
      if (opts.focus) search.focus({ preventScroll: true });
    },
    close(handoff = false) {
      closePop();
      stopRec();
      if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      staggerClose();
      if (handoff) title.style.setProperty("--dc", "0ms");
      el.classList.remove("on");
      glow.release();
      el.inert = true;
      if (!motion.reduced) {
        el.classList.add("closing");
        window.clearTimeout(closing);
        closing = window.setTimeout(() => el.classList.remove("closing"), closeTotal + 20);
      }
    },
    closeMs: () => (motion.reduced ? 160 : closeTotal),
    show: (id) => show(id, true),
    sync,
    sections: sections.map((s) => ({ id: s.id, label: s.label })),
    mailOn: () => st.mail === "on",
  };
}
