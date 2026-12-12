// Chats (round 11): every conversation in one place, as the real app's chat
// has them (src/views/chat.ts), in Home's glass. On the left the list, by
// folder, newest first, with a search: each with its agent's or provider's
// mark; Claude Code's own sessions (from a terminal, from the Claude app) say
// so and are Claude Code's to delete, not Peika's. On the right the open
// conversation: its folder and branch, the folder's pull requests, the
// history (the same one a running session's detail shows), and the box to
// write in with the model picker — provider chips, then their models, and for
// Claude Code its folder, effort and permission mode.
//
// Round 12: the folder is a real picker (folders.ts): the recent folders with
// their paths, newest first, and "Choose a folder…", a folder browser (in the
// port: the native Windows folder dialog). A new chat starts in the newest.
//
// Opened from Home (a row, a button), from the bar ("chats", Open Chats, or
// Continue in Chats after an ask), from a session's detail (Open in Chats),
// or by its hotkey (none by default). Fake answers, streamed; no network.

import { h, glass } from "./dom";
import { RimGlow } from "./rim";
import { icon } from "./icons";
import { iconButton, setTip } from "./tip";
import { motion } from "./loop";
import { agentMark, type ProviderName } from "./agents";
import { buildHistory, buildComposer, edgeFade, watch, emit, play, stopWork, isBusy, ago, type Convo } from "./convo";
import { CHATS, PULLS, reply, titleOf, sessionOf } from "./talk";
import { buildFolderSheet, folderField, latestFolder, pathOf } from "./folders";

export interface ChatsHooks {
  home(): void;
  close(): void;
  /** A running session's detail. */
  session(name: string): void;
  hideTip(): void;
}

export interface ChatsOpts {
  delay?: number;
  from?: "home" | "session" | "rest";
  /** Show this conversation. */
  convo?: string;
  /** A new chat (with `ask`: that question sent to `who` at once). */
  fresh?: { who?: ProviderName; ask?: string };
  /** The model picker open (a still, for screenshots). */
  picker?: boolean;
}

export interface Chats {
  readonly el: HTMLElement;
  open(live: boolean, opts?: ChatsOpts): void;
  close(handoff?: boolean): void;
  closeMs(): number;
  /** Esc: closes the picker first (true), else nothing (false). */
  back(): boolean;
}

const STAGGER = 30;
const FIRST = 60;
const C_STAGGER = 20;
const C_CARD = 160;
const REACH = 160;

interface Provider {
  name: ProviderName;
  note: string;
  models: ReadonlyArray<readonly [string, string]>;
}
const PROVIDERS: Provider[] = [
  { name: "Peika", note: "On this computer", models: [["Llama 3.2 3B", "On this computer · fast"], ["Qwen 2.5 Coder 7B", "On this computer · code"]] },
  { name: "Claude Code", note: "Works in a folder", models: [["Sonnet 5.5", "Default"], ["Opus 5", "Most capable"], ["Haiku 4.5", "Fastest"]] },
  { name: "Anthropic", note: "API key", models: [["Claude Opus 5", ""], ["Claude Sonnet 5.5", ""], ["Claude Haiku 4.5", ""]] },
  { name: "OpenAI", note: "API key", models: [["GPT-4o", ""], ["GPT-4o mini", "Fast"]] },
  { name: "Google", note: "API key", models: [["Gemini 2.5 Pro", ""], ["Gemini 2.0 Flash", "Fast"]] },
];
/** Claude Code's --effort levels ("" leaves it to Claude Code) and --permission-mode (never "bypass"). */
const EFFORTS: ReadonlyArray<readonly [string, string]> = [["", "Default"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["max", "Max"]];
const MODES: ReadonlyArray<readonly [string, string]> = [["default", "Ask"], ["acceptEdits", "Accept edits"], ["plan", "Plan"], ["auto", "Auto"]];

const span = (cls: string, text: string): HTMLSpanElement => h("span", { class: cls }, text);
const TAG = { terminal: "from terminal", app: "from Claude app" } as const;

export function buildChats(hooks: ChatsHooks): Chats {
  const chats: Convo[] = CHATS;
  let cur: Convo = chats[0];
  /** A new chat not yet sent: not in the list until its first message. */
  let draft: Convo | null = null;
  let from: "home" | "session" | "rest" = "rest";
  let n = 0;

  // ── Head ──
  const newBtn = h("button", { class: "btn sq reveal d-hbtn", type: "button", onclick: () => newChat() }, icon("plus"), span("", "New chat"));
  setTip(newBtn, "Start a new conversation");
  const homeHint = h("span", { class: "kbd sm sb10" }, "Esc");
  const homeBtn = h("button", { class: "btn sq reveal s-home", type: "button", onclick: () => hooks.home() }, icon("home"), span("", "Home"), homeHint);
  const closeBtn = iconButton("x", "Close Chats", () => hooks.close(), "ib sq reveal s-close");
  const head = h("div", { class: "s-head" }, h("div", { class: "sb22 c1 reveal s-title" }, "Chats"), h("i", { style: "flex:1" }), newBtn, homeBtn, closeBtn);

  // ── The list ──
  const search = h("input", { class: "s-search m13", type: "text", placeholder: "Search chats", spellcheck: "false", autocomplete: "off", "aria-label": "Search chats" });
  const listEl = h("div", { class: "ch-list", role: "list" });
  const listSc = h("div", { class: "ch-sc" }, listEl);
  const fadeList = edgeFade(listSc, listEl);
  const undoLine = h("div", { class: "ch-undo r12 c2" });
  const side = glass(h("div", { class: "card glass h reveal ch-side" }, h("label", { class: "s-find" }, icon("search"), search), undoLine, listSc));

  const rowOf = new Map<Convo, HTMLElement>();
  function row(c: Convo): HTMLElement {
    const running = Boolean(c.session && sessionOf(c.session)?.state === "working");
    const tag = c.owner !== "peika" ? span("ch-tag m10", TAG[c.owner]) : null;
    if (tag) setTip(tag, `Claude Code keeps this one (started ${c.owner === "terminal" ? "in a terminal" : "in the Claude app"}): delete it in Claude Code`);
    const sub = h(
      "span",
      { class: "ch-sub m11 c2" },
      h("span", { class: "ch-subt" }, running ? h("i", { class: `ch-run${isBusy(c) ? " live" : ""}` }) : null, running ? (isBusy(c) ? "Writing…" : "Running") : c.who, ` · ${ago(c.at)}`),
      tag,
    );
    const b = h(
      "button",
      {
        class: `ch-row${c === cur ? " on" : ""}`,
        type: "button",
        role: "listitem",
        "aria-current": c === cur ? "true" : undefined,
        "aria-label": `${c.title}, ${c.who}${tag ? `, ${TAG[c.owner as "terminal" | "app"]}: Claude Code keeps it` : ""}`,
      },
      agentMark(c.who, 22),
      h("span", { class: "ch-txt" }, span("sb13 c1 ch-t", c.title), sub),
    );
    b.addEventListener("click", () => select(c));
    const wrap = h("div", { class: "ch-roww" }, b);
    if (c.owner === "peika" && !c.session) {
      wrap.classList.add("deletable");
      wrap.append(iconButton("trash", `Delete “${c.title}”`, () => remove(c), "ib ghost sm ch-del"));
    }
    rowOf.set(c, b);
    return wrap;
  }
  function drawList(): void {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (c: Convo): boolean => words.every((w) => `${c.title} ${c.folder ?? "no folder"} ${c.who} ${c.model}`.toLowerCase().includes(w));
    const groups = new Map<string, Convo[]>();
    for (const c of [...chats].sort((a, b) => b.at - a.at)) {
      if (!hit(c)) continue;
      const k = c.folder ?? "";
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(c);
    }
    rowOf.clear();
    // Folders by their newest chat; chats without a folder last.
    const keys = [...groups.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : 0));
    listEl.replaceChildren(
      ...keys.flatMap((k) => [
        h("div", { class: "ch-group m11 c2" }, icon(k ? "folder" : "chat", 13), span("", k || "No folder"), span("num ch-n", String(groups.get(k)!.length))),
        ...groups.get(k)!.map(row),
      ]),
    );
    if (!keys.length) listEl.append(h("div", { class: "ch-none r12 c2" }, `No chat matches “${search.value.trim()}”.`));
    fadeList();
  }
  search.addEventListener("input", drawList);
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && search.value) {
      e.preventDefault();
      e.stopPropagation();
      search.value = "";
      drawList();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      listEl.querySelector<HTMLElement>(".ch-row")?.focus();
    }
    if (e.key !== "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) e.stopPropagation();
  });
  // ↑/↓ move through the list.
  listEl.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...listEl.querySelectorAll<HTMLElement>(".ch-row")];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "ArrowUp" && i === 0) search.focus();
    else rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))].focus();
  });

  /** Deleting one of Peika's: it goes at once, with Undo for a few seconds. */
  let undoTimer = 0;
  function remove(c: Convo): void {
    const i = chats.indexOf(c);
    if (i < 0) return;
    chats.splice(i, 1);
    if (cur === c) select(chats.find((x) => x.folder === c.folder) ?? chats[0], false);
    drawList();
    const undo = h("button", { class: "lnk sb12", type: "button" }, "Undo");
    undo.addEventListener("click", () => {
      chats.splice(i, 0, c);
      undoLine.classList.remove("on");
      select(c);
    });
    undoLine.replaceChildren(span("", `Deleted “${c.title}”.`), undo);
    undoLine.classList.add("on");
    window.clearTimeout(undoTimer);
    undoTimer = window.setTimeout(() => undoLine.classList.remove("on"), 6000);
  }

  // ── The open conversation ──
  const cMark = h("span", { class: "ch-mark" });
  const cTitle = span("sb16 c1 ch-title", "");
  const cWhere = h("span", { class: "ch-where m12 c2" });
  const sessBtn = h("button", { class: "btn sq ch-sess", type: "button" }, icon("agents"), span("", "Session details"));
  setTip(sessBtn, "This conversation is a running session: see its steps and files");
  sessBtn.addEventListener("click", () => cur.session && hooks.session(cur.session));
  const prs = h("div", { class: "ch-prs" });
  const prBox = h("div", { class: "ch-prbox" }, h("span", { class: "ch-prl m11 c2" }, icon("pr", 13), "Pull requests"), prs);
  const hist = buildHistory("ch-hist");

  // The model picker's button, and the options in a line beside it.
  const pickMark = h("span", { class: "pk-mark" });
  const pickName = span("m12 c1", "");
  const pickBtn = h("button", { class: "pk-btn", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false" }, pickMark, pickName, icon("down", 14));
  const optLine = span("m11 c2 pk-opts", "");
  const composer = buildComposer({
    placeholder: "Ask anything…",
    send: (text) => send(text),
    stop: () => stopWork(cur),
    extra: [pickBtn, optLine],
  });
  const empty = h("div", { class: "ch-empty" });
  const main = glass(h("div", { class: "card glass h reveal ch-main" }, h("div", { class: "ch-hd" }, cMark, h("div", { class: "ch-hdt" }, cTitle, cWhere), sessBtn), prBox, hist.el, composer.el));

  // ── The picker ──
  const pkChips = h("div", { class: "pk-chips", role: "radiogroup", "aria-label": "Provider" });
  const pkModels = h("div", { class: "pk-models", role: "radiogroup", "aria-label": "Model" });
  const pkCC = h("div", { class: "pk-cc" });
  const pkNote = span("r12 c2 pk-note", "");
  const folderSheet = buildFolderSheet();
  const picker = glass(h("div", { id: "pk", class: "glass", role: "dialog", "aria-label": "Choose a model" }, span("m11 c2 pk-l", "Provider"), pkChips, span("m11 c2 pk-l", "Model"), pkModels, pkCC, pkNote));
  let pkProvider: ProviderName = "Claude Code";
  const locked = (): string | null =>
    cur.session ? `${cur.session} runs in ${cur.who}: its model is the session's. Start a new chat to pick another.` : cur.owner !== "peika" ? "Claude Code keeps this conversation: it goes on in Claude Code, with its models." : null;
  const segOf = (label: string, opts: ReadonlyArray<readonly [string, string]>, get: () => string, set: (v: string) => void): HTMLElement => {
    const box = h("div", { class: "seg-ctl", role: "radiogroup", "aria-label": label });
    const draw = (): void =>
      box.replaceChildren(
        ...opts.map(([v, l]) => {
          const b = h("button", { class: `seg-o m12${get() === v ? " on" : ""}`, type: "button", role: "radio", "aria-checked": String(get() === v) }, l);
          b.addEventListener("click", () => {
            set(v);
            draw();
            syncPick();
          });
          return b;
        }),
      );
    draw();
    return h("div", { class: "pk-opt" }, span("m12 c2 pk-ol", label), box);
  };
  function drawPicker(): void {
    const lock = locked();
    const onlyCC = cur.owner !== "peika" && !cur.session;
    pkChips.replaceChildren(
      ...PROVIDERS.map((p) => {
        const off = Boolean(cur.session) || (onlyCC && p.name !== "Claude Code");
        const b = h("button", { class: `pk-chip${p.name === pkProvider ? " on" : ""}`, type: "button", role: "radio", "aria-checked": String(p.name === pkProvider), disabled: off }, agentMark(p.name, 16), span("m12", p.name === "Peika" ? "This computer" : p.name));
        setTip(b, p.name === "Peika" ? "Peika's own model, on this computer: nothing leaves it" : `${p.name} · ${p.note}`);
        b.addEventListener("click", () => {
          pkProvider = p.name;
          drawPicker();
        });
        return b;
      }),
    );
    const prov = PROVIDERS.find((p) => p.name === pkProvider)!;
    pkModels.replaceChildren(
      ...prov.models.map(([m, note]) => {
        const on = cur.who === prov.name && cur.model === m;
        const b = h("button", { class: `pk-model${on ? " on" : ""}`, type: "button", role: "radio", "aria-checked": String(on), disabled: Boolean(cur.session) }, h("i", { class: "pk-ck" }, on ? icon("check", 14) : null), span("m13 c1", m), note ? span("m11 c2", note) : null);
        b.addEventListener("click", () => {
          cur.who = prov.name;
          cur.model = m;
          if (prov.name === "Claude Code" && !cur.claude) cur.claude = { folder: cur.folder ?? latestFolder(), effort: "", mode: "default" };
          if (prov.name === "Claude Code") cur.folder = cur.claude!.folder;
          else cur.folder = null;
          drawPicker();
          syncPick();
          drawHead();
          if (cur !== draft) drawList();
        });
        return b;
      }),
    );
    pkCC.replaceChildren();
    if (pkProvider === "Claude Code" && cur.who === "Claude Code" && !cur.session) {
      const o = (cur.claude ??= { folder: cur.folder, effort: "", mode: "default" });
      const setFolder = (v: string | null): void => {
        o.folder = v;
        cur.folder = v;
        drawHead();
        drawEmpty();
        if (pickerOpen()) drawPicker();
        if (cur !== draft) drawList();
      };
      const field = folderField({
        get: () => o.folder,
        set: setFolder,
        none: "None: chat only",
        opened: () => hooks.hideTip(),
        // The browser over Chats; the picker steps aside and comes back after.
        browse: () => {
          closePicker();
          folderSheet.open(o.folder ? pathOf(o.folder) : pathOf(latestFolder()), (path) => setFolder(path.split("\\").filter(Boolean).pop() ?? path), () => pickBtn.focus({ preventScroll: true }));
        },
      });
      pkCC.append(
        h("i", { class: "pk-sep" }),
        h("div", { class: "pk-opt" }, span("m12 c2 pk-ol", "Folder"), field.el),
        segOf("Effort", EFFORTS, () => o.effort, (v) => (o.effort = v)),
      );
      if (o.folder) pkCC.append(segOf("Permissions", MODES, () => o.mode, (v) => (o.mode = v)));
    }
    pkNote.textContent =
      lock ??
      (cur.who === "Claude Code"
        ? cur.folder
          ? "Claude Code can read, edit and run commands in this folder. What it must ask for shows in Peika's request window."
          : "Without a folder, Claude Code only chats and searches the web."
        : cur.who === "Peika"
          ? "Answers on this computer; nothing is sent anywhere."
          : `Sent to ${cur.who} with your key from Windows Credential Manager.`);
  }
  function syncPick(): void {
    pickMark.replaceChildren(agentMark(cur.who, 16));
    pickName.textContent = cur.who === "Peika" ? `This computer · ${cur.model}` : `${cur.who} · ${cur.model}`;
    const o = cur.claude;
    optLine.textContent =
      cur.who === "Claude Code" && o && !cur.session
        ? [o.folder ?? "No folder", `Effort ${EFFORTS.find(([v]) => v === o.effort)?.[1].toLowerCase()}`, o.folder ? MODES.find(([v]) => v === o.mode)?.[1] : null].filter(Boolean).join(" · ")
        : "";
    setTip(pickBtn, locked() ?? "Switch provider or model");
  }
  const pickerOpen = (): boolean => picker.classList.contains("on");
  function openPicker(): void {
    pkProvider = (PROVIDERS.some((p) => p.name === cur.who) ? cur.who : "Claude Code") as ProviderName;
    drawPicker();
    // Above the button, its left edge on the button's (stage px).
    const k = el.getBoundingClientRect().width / 1440 || 1;
    const r = pickBtn.getBoundingClientRect();
    const host = el.getBoundingClientRect();
    picker.style.left = `${(r.left - host.left) / k - 6}px`;
    picker.style.bottom = `${(host.bottom - r.top) / k + 10}px`;
    picker.classList.add("on");
    pickBtn.setAttribute("aria-expanded", "true");
    window.setTimeout(() => (picker.querySelector<HTMLElement>(".pk-chip.on:not(:disabled)") ?? picker.querySelector<HTMLElement>(".pk-chip:not(:disabled)"))?.focus({ preventScroll: true }), 0);
  }
  function closePicker(focusBack = false): void {
    if (!pickerOpen()) return;
    picker.classList.remove("on");
    pickBtn.setAttribute("aria-expanded", "false");
    if (focusBack) pickBtn.focus({ preventScroll: true });
  }
  pickBtn.addEventListener("click", () => (pickerOpen() ? closePicker() : openPicker()));
  document.addEventListener("pointerdown", (e) => {
    if (pickerOpen() && !picker.contains(e.target as Node) && !pickBtn.contains(e.target as Node)) closePicker();
  });

  // ── Showing one ──
  function drawHead(): void {
    cMark.replaceChildren(agentMark(cur.who, 28));
    cTitle.textContent = cur.title;
    cWhere.replaceChildren(
      ...(cur.folder
        ? [icon("folder", 13), h("span", { class: "mono12", "data-tip": pathOf(cur.folder) }, cur.folder), cur.branch ? icon("branch", 13) : null, cur.branch ? span("mono12", cur.branch) : null].filter((x): x is HTMLElement | SVGSVGElement => Boolean(x))
        : [span("", cur.who === "Claude Code" ? "Chat only, no folder" : `${cur.who === "Peika" ? "This computer" : cur.who} · ${cur.model}`)]),
      cur.owner !== "peika" ? span("ch-tag m10", TAG[cur.owner]) : "",
    );
    sessBtn.hidden = !cur.session;
    const pulls = cur.folder ? (PULLS[cur.folder] ?? []) : [];
    prBox.hidden = !pulls.length;
    prs.replaceChildren(
      ...pulls.map((p) => {
        const b = h(
          "button",
          { class: `pr pr-${p.state}${cur.branch === p.branch ? " mine" : ""}`, type: "button" },
          h("i", { class: "pr-dot" }),
          p.n ? span("m12 c2 num", `#${p.n}`) : null,
          span("m12 c1", p.title),
          p.state === "draft" ? span("pr-st m10", "Draft") : p.state === "local" ? span("pr-st m10", "Not pushed") : null,
          p.checks ? h("i", { class: `pr-ck ${p.checks}` }, icon(p.checks === "pass" ? "check" : p.checks === "fail" ? "x" : "timer", 12)) : null,
        );
        setTip(b, p.n ? `#${p.n} on GitHub · ${p.branch}${p.checks ? ` · checks ${p.checks === "pass" ? "pass" : p.checks === "fail" ? "fail" : "running"}` : ""}` : `${p.branch}: a local branch, not pushed yet`);
        return b;
      }),
    );
    syncPick();
    // The strip fades at its right end while more is beyond it.
    const more = (): boolean => prs.classList.toggle("more", prs.scrollWidth - prs.scrollLeft - prs.clientWidth > 2);
    prs.onscroll = more;
    requestAnimationFrame(more);
  }
  function drawEmpty(): void {
    empty.replaceChildren(
      agentMark(cur.who, 40),
      span("sb16 c1", "Start a conversation"),
      span("r12 c2", cur.who === "Claude Code" && cur.folder ? `Claude Code works in ${cur.folder}. Pick a model below, or just start typing.` : "Pick a model below, or just start typing."),
    );
  }
  let unwatch: (() => void) | null = null;
  function select(c: Convo, focus = true): void {
    closePicker();
    cur = c;
    if (c !== draft) draft = null;
    for (const [x, b] of rowOf) {
      b.classList.toggle("on", x === c);
      if (x === c) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    }
    drawHead();
    drawEmpty();
    hist.show(c, empty);
    unwatch?.();
    unwatch = watch(c, (e) => {
      if (e.type === "busy") {
        composer.busy(e.on);
        drawList();
      }
    });
    composer.busy(isBusy(c));
    composer.setPlaceholder(c.parts.length ? `Continue with ${c.who === "Peika" ? "Peika" : c.who}…` : "Ask anything…");
    if (focus && el.classList.contains("on")) composer.focus();
  }
  function newChat(o: { who?: ProviderName } = {}): void {
    const who = o.who ?? "Claude Code";
    const prov = PROVIDERS.find((p) => p.name === who)!;
    draft = {
      id: `new-${++n}`,
      title: "New chat",
      folder: who === "Claude Code" ? latestFolder() : null,
      who,
      model: prov.models[0][0],
      owner: "peika",
      claude: who === "Claude Code" ? { folder: latestFolder(), effort: "", mode: "default" } : undefined,
      parts: [],
      at: Date.now(),
    };
    select(draft);
    drawList();
  }
  function send(text: string): void {
    const c = cur;
    if (c === draft) {
      c.title = titleOf(text);
      chats.unshift(c);
      draft = null;
      drawHead();
    }
    c.parts.push({ kind: "user", text, at: Date.now() });
    emit(c, { type: "add", part: c.parts[c.parts.length - 1] });
    composer.setPlaceholder(`Continue with ${c.who}…`);
    play(c, reply(c, text));
    drawList();
  }

  const el = h(
    "div",
    { id: "chats", role: "dialog", "aria-label": "Chats", inert: true },
    head,
    h("div", { class: "s-grid" }, side, main),
    picker,
    folderSheet.el,
  );
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && folderSheet.isOpen()) {
      e.preventDefault();
      e.stopPropagation();
      folderSheet.close();
    } else if (e.key === "Escape" && pickerOpen()) {
      e.preventDefault();
      e.stopPropagation();
      closePicker(true);
    }
  });

  // ── Rims, open, close ──
  const glow = new RimGlow(el, REACH);
  el.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || motion.reduced || !el.classList.contains("on")) return;
    glow.aim([...el.querySelectorAll<HTMLElement>(".card.glass.h")], e);
  });
  el.addEventListener("pointerleave", () => glow.release());
  let closeTotal = 0;
  let closing = 0;
  const reveals = (): HTMLElement[] =>
    [...el.querySelectorAll<HTMLElement>(".reveal")]
      .map((x) => {
        const r = x.getBoundingClientRect();
        return { x, s: r.left + r.top };
      })
      .sort((a, b) => a.s - b.s)
      .map((v) => v.x);

  drawList();
  select(cur, false);

  return {
    el,
    open(live, opts = {}) {
      if (opts.from) from = opts.from;
      homeHint.hidden = from !== "home";
      setTip(closeBtn, from === "home" ? "Close Chats and Home" : "Close Chats (Esc)");
      window.clearTimeout(closing);
      el.classList.remove("closing");
      el.inert = false;
      const wasOn = el.classList.contains("on");
      if (!wasOn && search.value) search.value = "";
      if (opts.fresh) {
        newChat({ who: opts.fresh.who });
        if (opts.fresh.ask) send(opts.fresh.ask);
      } else if (opts.convo) {
        const c = chats.find((x) => x.id === opts.convo);
        if (c) select(c, false);
      } else if (!wasOn) select(cur, false);
      drawList();
      if (!wasOn) reveals().forEach((x, i) => x.style.setProperty("--d", `${(live && !motion.reduced ? (opts.delay ?? 0) : 0) + FIRST + i * STAGGER}ms`));
      el.classList.add("on");
      if (opts.picker) window.setTimeout(openPicker, 0);
      else if (live) window.setTimeout(() => el.classList.contains("on") && composer.focus(), motion.reduced ? 0 : (opts.delay ?? 0) + 260);
    },
    close(handoff = false) {
      closePicker();
      folderSheet.close();
      if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      const items = reveals();
      closeTotal = (items.length - 1) * C_STAGGER + C_CARD;
      items.forEach((x, i) => x.style.setProperty("--dc", `${(items.length - 1 - i) * C_STAGGER}ms`));
      if (handoff) head.querySelector<HTMLElement>(".s-title")?.style.setProperty("--dc", "0ms");
      el.classList.remove("on");
      el.inert = true;
      glow.release();
      // Nobody watches its conversation now (a session's work waits while unwatched).
      hist.release();
      unwatch?.();
      unwatch = null;
      hooks.hideTip();
      if (!motion.reduced) {
        el.classList.add("closing");
        window.clearTimeout(closing);
        closing = window.setTimeout(() => el.classList.remove("closing"), closeTotal + 20);
      }
    },
    closeMs: () => (motion.reduced ? 160 : closeTotal),
    back() {
      if (folderSheet.isOpen()) {
        folderSheet.close();
        return true;
      }
      if (!pickerOpen()) return false;
      closePicker(true);
      return true;
    },
  };
}
