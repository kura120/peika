// The folder picker (round 12): wherever a folder is chosen (Claude Code's
// folder in Chats' model picker, a new chat), a dropdown of the recent
// folders, newest first, with their paths, and "Choose a folder…", which
// opens a folder browser in the glass: places and drives on the left, a
// breadcrumb, the folders here with a filter, a path field to type or paste
// into, Select and Cancel. The file system is fake, a Windows user's.
//
// In the port the real app opens the native Windows folder dialog (the
// Tauri dialog plugin's open({ directory: true })) instead of this browser;
// the dropdown of recent folders stays.

import { h, glass } from "./dom";
import { icon, type IconName } from "./icons";
import { iconButton, setTip } from "./tip";

interface Dir {
  name: string;
  /** When it last changed, as Explorer would say it. */
  mod: string;
  kids?: Dir[];
}
const d = (name: string, mod: string, ...kids: Dir[]): Dir => ({ name, mod, kids });

const USER = "alex";
const HOME = `C:\\Users\\${USER}`;

// ── The fake disks ──
const C = d("C:", "",
  d("dev", "12/3/2026", d("scratch", "12/3/2026"), d("tools", "11/20/2026")),
  d("Program Files", "11/28/2026", d("Git", "10/2/2026"), d("nodejs", "11/14/2026"), d("PowerShell", "9/30/2026"), d("Windows Terminal", "11/2/2026")),
  d("Program Files (x86)", "10/16/2026", d("Microsoft", "10/16/2026"), d("Steam", "11/30/2026")),
  d("Users", "6/4/2026",
    d(USER, "Today",
      d("code", "Today 7:12 PM",
        d("summer-site", "Today 7:12 PM", d(".github", "11/2/2026", d("workflows", "11/2/2026")), d("public", "Yesterday", d("img", "Yesterday")), d("src", "Today 7:12 PM", d("pages", "Today 7:12 PM"), d("scripts", "12/9/2026"), d("styles", "12/9/2026")), d("tests", "Today 6:58 PM")),
        d("fares-sheet", "Yesterday 4:40 PM", d("data", "Yesterday"), d("scripts", "12/8/2026")),
        d("timetable-api", "12/9/2026", d("src", "12/9/2026"), d("tests", "12/9/2026")),
        d("ferry-app", "11/21/2026", d("android", "11/21/2026"), d("ios", "11/21/2026"), d("src", "11/21/2026")),
        d("dotfiles", "10/30/2026"),
        d("old", "8/2/2026", d("blog-2023", "1/14/2024"), d("portfolio", "3/2/2025")),
      ),
      d("Desktop", "Today 9:03 AM", d("Screenshots to sort", "Today 9:03 AM")),
      d("Documents", "12/10/2026", d("Invoices", "12/10/2026"), d("Notes", "12/7/2026"), d("Taxes 2026", "11/12/2026")),
      d("Downloads", "Today 5:47 PM", d("fonts", "12/1/2026"), d("summer-site-assets", "Today 5:47 PM")),
      d("Music", "9/9/2026"),
      d("OneDrive", "Yesterday", d("Photos", "Yesterday"), d("Shared", "11/4/2026")),
      d("Pictures", "12/6/2026", d("Holidays", "8/30/2026"), d("Screenshots", "12/6/2026")),
      d("Videos", "7/18/2026"),
    ),
    d("Public", "6/4/2026", d("Documents", "6/4/2026")),
  ),
  d("Windows", "12/2/2026", d("System32", "12/2/2026"), d("Temp", "Today")),
);
const D = d("D:", "",
  d("Backups", "12/1/2026", d("2026-11", "12/1/2026"), d("2026-10", "11/1/2026")),
  d("Photos", "10/3/2026", d("2025", "1/2/2026"), d("2026", "10/3/2026")),
  d("Projects", "12/4/2026", d("client-site", "12/4/2026", d("src", "12/4/2026"), d("design", "11/28/2026")), d("game-jam-2025", "4/27/2025")),
);
const DRIVES: Array<{ dir: Dir; label: string }> = [
  { dir: C, label: "Local Disk (C:)" },
  { dir: D, label: "Data (D:)" },
];
const PLACES: Array<{ label: string; path: string; icon: IconName }> = [
  { label: USER, path: HOME, icon: "home" },
  { label: "code", path: `${HOME}\\code`, icon: "folder" },
  { label: "Desktop", path: `${HOME}\\Desktop`, icon: "folder" },
  { label: "Documents", path: `${HOME}\\Documents`, icon: "folder" },
  { label: "Downloads", path: `${HOME}\\Downloads`, icon: "folder" },
];

/** A path as its parts: "C:\Users\alex" → ["C:", "Users", "alex"]. */
const partsOf = (path: string): string[] =>
  path
    .trim()
    .replace(/\//g, "\\")
    .replace(/^~(?=\\|$)/, HOME)
    .replace(/^%USERPROFILE%/i, HOME)
    .split("\\")
    .filter(Boolean);
const join = (parts: readonly string[]): string => (parts.length === 1 ? `${parts[0]}\\` : parts.join("\\"));
/** The folder at a path, matched as Windows does (any case), or null. */
function find(parts: readonly string[]): { dir: Dir; parts: string[] } | null {
  const drive = DRIVES.find((x) => x.dir.name.toLowerCase() === parts[0]?.toLowerCase());
  if (!drive) return null;
  let dir = drive.dir;
  const real = [dir.name];
  for (const p of parts.slice(1)) {
    const k = dir.kids?.find((x) => x.name.toLowerCase() === p.toLowerCase());
    if (!k) return null;
    dir = k;
    real.push(k.name);
  }
  return { dir, parts: real };
}
const leaf = (path: string): string => partsOf(path).slice(-1)[0] ?? path;

// ── Recent folders, newest first (shared by every picker) ──
const RECENT: Array<{ path: string; when: string }> = [
  { path: `${HOME}\\code\\summer-site`, when: "Now" },
  { path: `${HOME}\\code\\fares-sheet`, when: "Yesterday" },
  { path: `${HOME}\\code\\timetable-api`, when: "3 days ago" },
  { path: "D:\\Projects\\client-site", when: "Last week" },
];
/** The full path of a folder known by its name (a conversation keeps the name). */
export function pathOf(name: string): string {
  return RECENT.find((r) => leaf(r.path) === name)?.path ?? `${HOME}\\code\\${name}`;
}
/** The newest recent folder's name (a new chat starts there). */
export function latestFolder(): string {
  return leaf(RECENT[0].path);
}
function remember(path: string): void {
  const i = RECENT.findIndex((r) => r.path.toLowerCase() === path.toLowerCase());
  if (i >= 0) RECENT.splice(i, 1);
  RECENT.unshift({ path, when: "Now" });
  for (const r of RECENT.slice(1)) if (r.when === "Now") r.when = "Today";
  RECENT.length = Math.min(RECENT.length, 6);
}
const tildeOf = (path: string): string => (path.startsWith(HOME) ? `~${path.slice(HOME.length)}` : path);

// ── The browser ──

export interface FolderSheet {
  readonly el: HTMLElement;
  /** Opens at `start` (a path); `pick` gets the chosen folder's path. */
  open(start: string, pick: (path: string) => void, onClose?: () => void): void;
  close(): void;
  isOpen(): boolean;
}

export function buildFolderSheet(): FolderSheet {
  let at: string[] = partsOf(HOME);
  let sel = -1;
  let shown: Dir[] = [];
  let onPick: (path: string) => void = () => {};
  let onClose: () => void = () => {};
  const back: string[][] = [];

  const crumbs = h("div", { class: "fb-crumbs", role: "navigation", "aria-label": "Where you are" });
  const filter = h("input", { class: "s-search m13", type: "text", placeholder: "Filter", spellcheck: "false", autocomplete: "off", "aria-label": "Filter the folders here" });
  const list = h("div", { class: "fb-list", role: "listbox", "aria-label": "Folders", tabindex: "0" });
  const note = h("div", { class: "fb-note r12 c2" });
  const pathIn = h("input", { class: "fb-path mono12", type: "text", spellcheck: "false", autocomplete: "off", "aria-label": "Folder path: type or paste one, then Enter" });
  const pathErr = h("span", { class: "fb-err m11" });
  const backBtn = iconButton("left", "Back", () => {
    const p = back.pop();
    if (p) go(p, false);
  }, "ib sq sm");
  const upBtn = iconButton("up", "Up one folder", () => at.length > 1 && go(at.slice(0, -1)), "ib sq sm");
  const select = h("button", { class: "btn sq fb-pri", type: "button" }, "Select folder");
  const cancel = h("button", { class: "btn sq", type: "button" }, "Cancel");
  const side = h("div", { class: "fb-side" });

  const sideBtn = (label: string, path: string, ic: IconName): HTMLButtonElement => {
    const b = h("button", { class: "fb-place m12", type: "button", "data-path": path }, icon(ic, 14), h("span", {}, label));
    b.addEventListener("click", () => go(partsOf(path)));
    return b;
  };
  side.append(
    h("span", { class: "fb-side-l m11 c2" }, "Places"),
    ...PLACES.map((p) => sideBtn(p.label, p.path, p.icon)),
    h("span", { class: "fb-side-l m11 c2" }, "This PC"),
    ...DRIVES.map((x) => sideBtn(x.label, `${x.dir.name}\\`, "drive")),
  );

  const sheet = glass(
    h(
      "div",
      { class: "glass fb-sheet", role: "dialog", "aria-modal": "true", "aria-label": "Choose a folder" },
      h("div", { class: "fb-hd" }, icon("folder"), h("div", { class: "fb-ht" }, h("span", { class: "sb14 c1" }, "Choose a folder"), h("span", { class: "r12 c2" }, "Claude Code reads, edits and runs commands in the folder you pick.")), iconButton("x", "Cancel (Esc)", () => close(), "ib sq sm")),
      h("div", { class: "fb-bar" }, backBtn, upBtn, crumbs, h("label", { class: "s-find fb-find" }, icon("search", 14), filter)),
      h("div", { class: "fb-mid" }, side, h("div", { class: "fb-main" }, list, note)),
      h("div", { class: "fb-foot" }, h("label", { class: "fb-pathbox" }, h("span", { class: "m11 c2" }, "Folder"), pathIn), pathErr, h("i", { style: "flex:1" }), cancel, select),
    ),
  );
  const el = h("div", { class: "fb-scrim" }, sheet);

  function go(parts: string[], push = true): void {
    const f = find(parts);
    if (!f) return;
    if (push && join(f.parts) !== join(at)) back.push(at);
    at = f.parts;
    filter.value = "";
    sel = -1;
    pathErr.textContent = "";
    draw();
  }
  function draw(): void {
    const f = find(at)!;
    crumbs.replaceChildren(
      ...at.flatMap((p, i) => {
        const b = h("button", { class: `fb-crumb m12${i === at.length - 1 ? " on" : ""}`, type: "button" }, i === 0 ? `${p}\\` : p);
        b.addEventListener("click", () => go(at.slice(0, i + 1)));
        return i ? [icon("chevron", 12), b] : [b];
      }),
    );
    const q = filter.value.trim().toLowerCase();
    shown = (f.dir.kids ?? []).filter((k) => !q || k.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    list.replaceChildren(
      ...shown.map((k, i) => {
        const r = h("div", { class: `fb-row${i === sel ? " sel" : ""}`, role: "option", "aria-selected": String(i === sel), id: `fb-${i}` }, icon("folder", 15), h("span", { class: "m13 c1 fb-n" }, k.name), h("span", { class: "m11 c2 fb-m" }, k.mod));
        r.addEventListener("click", () => {
          sel = i;
          paint();
        });
        r.addEventListener("dblclick", () => go([...at, k.name]));
        return r;
      }),
    );
    note.textContent = shown.length ? "" : q ? `No folder here matches “${filter.value.trim()}”.` : "No folders in here. Select it, or go up.";
    note.hidden = Boolean(shown.length);
    for (const b of side.querySelectorAll<HTMLElement>(".fb-place")) b.classList.toggle("on", join(partsOf(b.dataset.path!)).toLowerCase() === join(at).toLowerCase());
    backBtn.disabled = !back.length;
    upBtn.disabled = at.length <= 1;
    paint();
  }
  /** What Select takes: the folder picked in the list, else the one open. */
  const target = (): string[] => (sel >= 0 && shown[sel] ? [...at, shown[sel].name] : at);
  function paint(): void {
    [...list.children].forEach((r, i) => {
      r.classList.toggle("sel", i === sel);
      r.setAttribute("aria-selected", String(i === sel));
    });
    if (sel >= 0) list.setAttribute("aria-activedescendant", `fb-${sel}`);
    else list.removeAttribute("aria-activedescendant");
    if (document.activeElement !== pathIn) pathIn.value = join(target());
    select.textContent = sel >= 0 ? `Select “${shown[sel].name}”` : "Select this folder";
    setTip(select, `Use ${join(target())}`);
    (list.children[sel] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
  }
  function choose(): void {
    const path = join(target());
    remember(path);
    const fn = onPick;
    close();
    fn(path);
  }
  function close(): void {
    if (!el.classList.contains("on")) return;
    el.classList.remove("on");
    onClose();
  }

  filter.addEventListener("input", () => {
    sel = -1;
    draw();
  });
  // The path field: type or paste a path, Enter goes there (Enter again selects it).
  pathIn.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    const f = find(partsOf(pathIn.value));
    if (!f) {
      pathErr.textContent = "No such folder";
      return;
    }
    if (join(f.parts) === join(target())) return choose();
    go(f.parts);
    pathIn.value = join(at);
  });
  pathIn.addEventListener("input", () => (pathErr.textContent = ""));
  pathIn.addEventListener("blur", () => paint());
  list.addEventListener("keydown", (e) => {
    const k = e.key;
    if (k === "ArrowDown") sel = Math.min(shown.length - 1, sel + 1);
    else if (k === "ArrowUp") sel = Math.max(0, sel - 1);
    else if (k === "Home") sel = 0;
    else if (k === "End") sel = shown.length - 1;
    else if (k === "Enter" && sel >= 0) return void (e.preventDefault(), e.stopPropagation(), go([...at, shown[sel].name]));
    else if (k === "Backspace" && at.length > 1) go(at.slice(0, -1));
    else return;
    e.preventDefault();
    e.stopPropagation();
    paint();
  });
  sheet.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (filter.value && document.activeElement === filter) {
        filter.value = "";
        draw();
      } else close();
    }
  });
  select.addEventListener("click", choose);
  cancel.addEventListener("click", () => close());
  el.addEventListener("pointerdown", (e) => {
    if (e.target === el) close();
  });

  return {
    el,
    open(start, pick, closed) {
      onPick = pick;
      onClose = closed ?? (() => {});
      back.length = 0;
      const f = find(partsOf(start));
      // Open at the folder above the current one, with it picked.
      const parts = f ? f.parts : partsOf(HOME);
      at = parts.length > 1 && f ? parts.slice(0, -1) : parts;
      filter.value = "";
      sel = -1;
      draw();
      sel = f && parts.length > 1 ? shown.findIndex((k) => k.name === parts[parts.length - 1]) : -1;
      paint();
      el.classList.add("on");
      window.setTimeout(() => list.focus({ preventScroll: true }), 0);
    },
    close,
    isOpen: () => el.classList.contains("on"),
  };
}

// ── The dropdown ──

export interface FolderField {
  readonly el: HTMLElement;
  /** Redraws the button from the value. */
  sync(): void;
  isOpen(): boolean;
  close(focusBack?: boolean): void;
}

/**
 * A folder's dropdown: the button says the folder (its path in the tooltip);
 * the list has the recent folders with their paths, newest first, then
 * "None: chat only" (`none`), then "Choose a folder…" (`browse`).
 */
export function folderField(o: { get(): string | null; set(name: string | null): void; browse(): void; none?: string; opened?(): void }): FolderField {
  const val = h("span", { class: "m12 c1 fd-v" });
  const btn = h("button", { class: "fd-btn", type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" }, icon("folder", 14), val, icon("down", 14));
  const list = h("div", { class: "fd-list", role: "listbox", tabindex: "-1", "aria-label": "Folder" });
  const el = h("div", { class: "fd" }, btn, list);
  let sel = 0;
  type Opt = { el: HTMLElement; run(): void };
  let opts: Opt[] = [];

  function sync(): void {
    const v = o.get();
    val.textContent = v ?? (o.none ?? "No folder");
    setTip(btn, v ? `Folder: ${pathOf(v)}` : "No folder: chat only");
  }
  function draw(): void {
    const v = o.get();
    const row = (ic: IconName, name: string, path: string | null, when: string | null, on: boolean, run: () => void): Opt => {
      const r = h(
        "div",
        { class: `fd-o${on ? " on" : ""}`, role: "option", "aria-selected": "false" },
        h("i", { class: "fd-ck" }, on ? icon("check", 13) : null),
        icon(ic, 14),
        h("span", { class: "fd-t" }, h("span", { class: "m13 c1" }, name), path ? h("span", { class: "mono11 c2 fd-path" }, path) : null),
        when ? h("span", { class: "m11 c2 fd-when" }, when) : null,
      );
      return { el: r, run };
    };
    opts = [
      ...RECENT.map((r) => row("folder", leaf(r.path), tildeOf(r.path), r.when, v !== null && pathOf(v).toLowerCase() === r.path.toLowerCase(), () => o.set(leaf(r.path)))),
      ...(o.none ? [row("chat", o.none, null, null, v === null, () => o.set(null))] : []),
      row("folderPlus", "Choose a folder…", null, null, false, () => o.browse()),
    ];
    const head = h("div", { class: "fd-l m11 c2" }, "Recent folders");
    list.replaceChildren(head, ...opts.slice(0, RECENT.length).map((x) => x.el), h("i", { class: "fd-sep" }), ...opts.slice(RECENT.length).map((x) => x.el));
    opts.forEach((x, i) => {
      x.el.id = `fd-${i}`;
      x.el.addEventListener("pointermove", () => {
        if (sel !== i) {
          sel = i;
          paint();
        }
      });
      x.el.addEventListener("click", () => pick(i));
    });
  }
  function paint(): void {
    opts.forEach((x, i) => {
      x.el.classList.toggle("sel", i === sel);
      x.el.setAttribute("aria-selected", String(i === sel));
    });
    list.setAttribute("aria-activedescendant", `fd-${sel}`);
  }
  function pick(i: number): void {
    const x = opts[i];
    close(true);
    x.run();
    sync();
  }
  function open(): void {
    o.opened?.();
    draw();
    sel = Math.max(0, opts.findIndex((x) => x.el.classList.contains("on")));
    paint();
    el.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
    list.focus({ preventScroll: true });
    document.addEventListener("pointerdown", outside, true);
  }
  function close(focusBack = false): void {
    if (!el.classList.contains("open")) return;
    el.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (focusBack) btn.focus({ preventScroll: true });
  }
  const outside = (e: PointerEvent): void => {
    if (!el.contains(e.target as Node)) close();
  };
  btn.addEventListener("click", () => (el.classList.contains("open") ? close() : open()));
  btn.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      open();
    }
  });
  list.addEventListener("keydown", (e) => {
    const k = e.key;
    if (k === "ArrowDown") sel = (sel + 1) % opts.length;
    else if (k === "ArrowUp") sel = (sel - 1 + opts.length) % opts.length;
    else if (k === "Home") sel = 0;
    else if (k === "End") sel = opts.length - 1;
    else if (k === "Enter" || k === " ") return void (e.preventDefault(), e.stopPropagation(), pick(sel));
    else if (k === "Escape" || k === "Tab") close(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
    paint();
  });
  sync();
  return { el, sync, isOpen: () => el.classList.contains("open"), close };
}
