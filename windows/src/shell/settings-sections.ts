// What each section of Settings holds, drawn from the snapshot. A row is shown
// only when Koro can really keep what it sets: a preference the host leaves
// out, or an area that is not fed, takes its rows away, and a section left
// with none says so in one plain line. Nothing here changes a thing by itself:
// every control only asks.

import { LANGUAGES, SETTINGS, type SettingKey, type PrefLists, HOTKEY_DEFAULTS, HOTKEY_FIXED, HOTKEY_IDS, NEEDS_SOUNDS, NOTE_SOURCES, QUIET_HOURS, SIZE_DEFAULT, SIZE_MAX, SIZE_MIN, SIZE_STEP, SHRINK_CHOICES, FOLD_DEFAULT, FOLD_MAX, FOLD_MIN, type HotkeyId, type NeedsSound, type NoteSource, type QuietHours, type Ask, type Snapshot } from "../contract/index";
import { h, keyedRender, send } from "./bar-dom";
import { fill } from "./locale";
import { CAPS, capList } from "./caps";
import { cue } from "./cues";
import { restIcon, type RestIcon } from "./rest-icons";
import { buttonOf, choiceOf, dropdownOf, fixedOf, keycaps, lineOf, rowOf, sliderOf, switchOf, press, type Kit, type Options } from "./settings-rows";
import { FIXED_KEYS, hotkeysNow, keysOf, modsOf, ownerOf, recordKey, say } from "./settings-hotkeys";
import { SECTIONS, type SectionId } from "./settings-model";
import { capState } from "./caps";
import { setTip } from "./tip";
import { fieldRow, groupsOf, reviewOf, shapeOf, type FieldWords } from "./settings-fields";
import type { Words } from "./words";

export interface RowRec {
  readonly el: HTMLElement;
  readonly section: SectionId;
  /** What the row can be found by. */
  text: string;
  /** The snapshot cannot feed it: it is left out. */
  gone: boolean;
  readonly avail?: ((snap: Snapshot) => boolean) | undefined;
}

export interface CardRec {
  readonly el: HTMLElement;
  readonly rows: RowRec[];
}

export interface SectionRec {
  readonly id: SectionId;
  readonly label: string;
  readonly icon: RestIcon;
  readonly body: HTMLElement;
  readonly nav: HTMLButtonElement;
  readonly count: HTMLElement;
  readonly cards: CardRec[];
  /** The one plain line a section with nothing to show says. */
  readonly notice: HTMLElement;
}

export interface Sections {
  readonly list: SectionRec[];
  readonly rows: RowRec[];
  /** Stops a recording of a hotkey, if one is on. */
  stopRecording(): void;
  recording(): boolean;
}

const ICONS: Readonly<Record<SectionId, RestIcon>> = { general: "general", appearance: "look", agents: "agents", chat: "chat", voice: "voice", dictation: "sparkle", permissions: "shield", notifications: "bell", integrations: "plug", hotkeys: "keyboard", about: "info" };

/** Words that come as a label and a line, as pairs (the words type widens them to lists). */
type Pairs<T> = { readonly [K in keyof T]: T[K] extends readonly string[] ? readonly [string, string] : T[K] extends object ? Pairs<T[K]> : T[K] };

const asPairs = <T,>(words: T): Pairs<T> => words as never;

const AGENT_NAMES = [
  { key: "claude", name: "Claude Code" },
  { key: "codex", name: "Codex" },
  { key: "gemini", name: "Gemini CLI" },
  { key: "antigravity", name: "Antigravity" },
] as const;

const prefs = (snap: Snapshot): Snapshot["prefs"] | null => (snap.prefs.feed.state === "live" ? snap.prefs : null);
const quick = (snap: Snapshot): Snapshot["quick"] | null => (snap.quick.feed.state === "live" ? snap.quick : null);

export function buildSections(kit: Kit, win: Words["window"], locale: string, openSettingsWindow: () => void, go: (id: SectionId) => void): Sections {
  const t = kit.words.set;
  const list: SectionRec[] = [];
  const rows: RowRec[] = [];
  let cur!: SectionRec;
  let curCard: CardRec | null = null;

  const unit = (u: string, v: number): string => new Intl.NumberFormat(locale, { style: "unit", unit: u, unitDisplay: "narrow", maximumFractionDigits: 1 }).format(v);
  const percent = (v: number): string => new Intl.NumberFormat(locale, { style: "percent" }).format(v / 100);

  /** Registers a row for search and for what the snapshot can feed. */
  function reg(el: HTMLElement, text: string, avail?: (snap: Snapshot) => boolean): HTMLElement {
    if (avail !== undefined) el.querySelector(".pk-set-txt")?.append(h("span", "pk-set-na", t.na));
    const rec: RowRec = { el, section: cur.id, text: text.toLowerCase(), gone: false, avail };
    rows.push(rec);
    curCard?.rows.push(rec);
    return el;
  }
  function row(label: string, line: string, controls: Array<Node | null>, more = "", avail?: (snap: Snapshot) => boolean): HTMLElement {
    return reg(rowOf(label, line, ...controls), `${label} ${line} ${more}`, avail);
  }
  function card(title: string | null, build: () => Array<Node | null>): HTMLElement {
    const el = h("div", "pk-hc pk-hc-reveal pk-set-card", h("span", "pk-hc-sh"), h("span", "pk-hc-fill"));
    for (const layer of [el.children[0], el.children[1]]) layer?.setAttribute("aria-hidden", "true");
    const rec: CardRec = { el, rows: [] };
    cur.cards.push(rec);
    curCard = rec;
    if (title !== null) el.append(h("div", "pk-set-hd", h("span", "pk-set-hd-t", title)));
    for (const one of build()) if (one !== null) el.append(one);
    curCard = null;
    return el;
  }
  function section(id: SectionId, build: () => HTMLElement[]): void {
    const label = t.sections[id];
    const count = h("span", "pk-set-nav-n");
    const nav = h("button", "pk-set-nav", restIcon(ICONS[id]), h("span", "pk-set-nav-l", label), count);
    nav.type = "button";
    nav.dataset["section"] = id;
    nav.setAttribute("role", "tab");
    nav.setAttribute("aria-controls", `pk-set-${id}`);
    const body = h("div", "pk-set-sec");
    body.id = `pk-set-${id}`;
    body.setAttribute("role", "tabpanel");
    body.setAttribute("aria-label", label);
    const notice = h("p", "pk-set-notice");
    const rec: SectionRec = { id, label, icon: ICONS[id], body, nav, count, cards: [], notice };
    list.push(rec);
    cur = rec;
    body.append(h("div", "pk-set-sec-hd pk-hc-reveal", h("div", "pk-set-sec-t", label), h("div", "pk-set-sec-b", t.blurbs[id])), ...build(), hostCards(), notice);
  }
  // ---- The settings of settings-spec.ts: a row for each, off (and saying so) where this Koro cannot keep it.
  const more = asPairs(t.more);
  const lists = (): PrefLists | undefined => kit.snap().prefs.lists;
  const kept = (key: SettingKey) => (s: Snapshot): boolean => prefs(s)?.settings?.[key] !== undefined;
  const setAsk = (key: SettingKey, value: boolean | number | string): Ask => ({ type: "set-pref", pref: "setting", key, value });
  const flag = (key: SettingKey, label: string): HTMLButtonElement => switchOf(kit, label, (s) => (prefs(s)?.settings?.[key] ?? SETTINGS[key].def) === true, (on) => setAsk(key, on), `set:${key}`);
  const text = (key: SettingKey, s: Snapshot): string => String(prefs(s)?.settings?.[key] ?? SETTINGS[key].def);
  const pick = (key: SettingKey, label: string, options: Options<string>, width?: number): HTMLButtonElement => dropdownOf(kit, label, options, (s) => text(key, s), (v) => setAsk(key, v), `set:${key}`, width);
  const choose = (key: SettingKey, label: string, options: Options<string>): HTMLElement => choiceOf(kit, label, options, (s) => text(key, s), (v) => setAsk(key, v), `set:${key}`);
  const slide = (key: SettingKey, label: string, min: number, max: number, step: number, format: (value: number) => string): HTMLElement =>
    sliderOf(kit, label, min, max, step, (s) => Number(prefs(s)?.settings?.[key] ?? SETTINGS[key].def), (v) => setAsk(key, v), `set:${key}`, format);
  /** A control with nothing to ask: drawn as the prototype draws it, always off, saying so. */
  const never = (label: string, cls = ""): HTMLButtonElement => buttonOf(kit, label, () => undefined, cls);
  const named = (items: readonly { id: string; name: string }[] | undefined, fallback: string): Options<string> => (items !== undefined && items.length > 0 ? items.map((one): readonly [string, string] => [one.id, one.name]) : [[fallback, fallback]]);


  // ---- The host's own rows (contract/fields.ts): cards built again only when what they hold changes.
  const fieldWords: FieldWords = { ...t.fields, press: t.keys.press, notSet: t.keys.notSet };
  function hostCards(): HTMLElement {
    const sec = cur;
    const box = h("div", "pk-set-host");
    let shape = "";
    let mine: { card: CardRec; rows: RowRec[] }[] = [];
    kit.sync((s) => {
      const now = shapeOf(s, sec.id);
      if (now === shape) return;
      shape = now;
      for (const old of mine) {
        sec.cards.splice(sec.cards.indexOf(old.card), 1);
        for (const r of old.rows) rows.splice(rows.indexOf(r), 1);
      }
      mine = [];
      const review = s.prefs.review;
      const note = s.prefs.fieldNote;
      box.replaceChildren(
        ...groupsOf(s, sec.id).map((group) => {
          const el = h("div", "pk-hc pk-hc-reveal pk-set-card", h("span", "pk-hc-sh"), h("span", "pk-hc-fill"));
          for (const layer of [el.children[0], el.children[1]]) layer?.setAttribute("aria-hidden", "true");
          if (group.title !== undefined) el.append(h("div", "pk-set-hd", h("span", "pk-set-hd-t", group.title)));
          if (group.line !== undefined) el.append(h("div", "pk-set-sub pk-set-card-line", group.line));
          const card: CardRec = { el, rows: [] };
          for (const field of group.fields) {
            const row = fieldRow(kit, field, fieldWords);
            const rec: RowRec = { el: row, section: sec.id, text: `${field.label} ${field.line ?? ""} ${group.title ?? ""}`.toLowerCase(), gone: false, avail: undefined };
            rows.push(rec);
            card.rows.push(rec);
            el.append(row);
            if (note !== undefined && note.id === field.id) {
              const n = h("div", "pk-set-hk-note", h("span", "pk-set-hk-note-t", note.text));
              n.dataset["kind"] = note.tone;
              el.append(n);
            }
            if (review !== undefined && review.id === field.id) el.append(reviewOf(kit, review, fieldWords));
          }
          sec.cards.push(card);
          mine.push({ card, rows: card.rows });
          return el;
        }),
      );
    });
    return box;
  }

  // ------------------------------------------------------------ General
  const AUTONYM = (code: string): string => new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
  const clockAt = (hour12: boolean): string => new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", hour12 }).format(new Date(2000, 0, 1, 19, 42));
  section("general", () => [
    card(more.start, () => [
      row(more.launch[0], more.launch[1], [flag("launch", more.launch[0])], "launch start windows startup login", kept("launch")),
      row(more.screen[0], more.screen[1], [pick("screen", more.screen[0], named(lists()?.screens, "pointer"), 240)], "monitor display where", kept("screen")),
      row(more.fullscreen[0], more.fullscreen[1], [flag("fullscreen", more.fullscreen[0])], "games slides full screen presentation", kept("fullscreen")),
    ]),
    card(more.langTime, () => [
      row(more.language[0], more.language[1], [pick("language", more.language[0], LANGUAGES.map((code): readonly [string, string] => [code, AUTONYM(code)]), 200)], "language translate locale", kept("language")),
      row(more.clock[0], more.clock[1], [choose("clock", more.clock[0], [["12", clockAt(true)], ["24", clockAt(false)]])], "time 24 hour 12 hour clock", kept("clock")),
    ]),
    card(t.general.done, () => [
      row(
        t.general.fold,
        t.general.foldLine,
        [sliderOf(kit, t.general.fold, FOLD_MIN, FOLD_MAX, 1, (s) => prefs(s)?.foldAfter ?? FOLD_DEFAULT, (v) => ({ type: "set-pref", pref: "foldAfter", value: v }), "set:fold", (v) => unit("second", v))],
        "answer done folds seconds",
        (s) => prefs(s) !== null,
      ),
    ]),
  ]);

  // --------------------------------------------------------- Appearance
  const shrinkOptions: Options<string> = SHRINK_CHOICES.map((n): readonly [string, string] => [String(n), n === 0 ? kit.words.yours.modes.never : n < 60 ? unit("second", n) : unit("minute", n / 60)]);
  section("appearance", () => [
    card(t.look.card, () => [
      row(
        kit.words.quick.look,
        t.look.looks,
        [
          choiceOf(kit, kit.words.quick.look, kit.snap().quick.looks.map((one): readonly [string, string] => [one.id, one.name.text]), (s) => quick(s)?.look ?? null, (id) => ({ type: "set-look", id }), "set:look"),
        ],
        "appearance theme glass frosted blur style",
        (s) => quick(s) !== null && s.quick.looks.length > 0,
      ),
      row(
        kit.words.quick.mode,
        t.look.modeLine,
        [
          choiceOf(
            kit,
            kit.words.quick.mode,
            [["follow", kit.words.quick.follow], ["light", kit.words.quick.light], ["dark", kit.words.quick.dark]],
            (s) => (s.quick.mode === "light" || s.quick.mode === "dark" ? s.quick.mode : "follow"),
            (mode) => ({ type: "set-mode", mode }),
            "set:mode",
          ),
        ],
        "appearance theme dark light mode",
        (s) => quick(s) !== null,
      ),
      row(
        kit.words.quick.motion,
        t.look.motionLine,
        [
          choiceOf(
            kit,
            kit.words.quick.motion,
            [["follow", kit.words.quick.follow], ["full", kit.words.quick.full], ["reduced", kit.words.quick.reduced]],
            (s) => (s.quick.motion === "full" || s.quick.motion === "reduced" ? s.quick.motion : "follow"),
            (motion) => ({ type: "set-motion", motion }),
            "set:motion",
          ),
        ],
        "appearance animation reduce",
        (s) => quick(s) !== null,
      ),
    ]),
    card(t.look.size, () => [
      row(
        t.look.sizeName,
        t.look.sizeLine,
        [sliderOf(kit, t.look.sizeName, SIZE_MIN, SIZE_MAX, SIZE_STEP, (s) => prefs(s)?.size ?? SIZE_DEFAULT, (v) => ({ type: "set-pref", pref: "size", value: v }), "set:size", percent)],
        "scale zoom bigger smaller appearance",
        (s) => prefs(s)?.size !== undefined,
      ),
      row(
        t.look.chip,
        t.look.chipLine,
        [
          choiceOf(
            kit,
            t.look.chip,
            [["always", kit.words.yours.modes.always], ["busy", t.look.busy], ["never", kit.words.yours.modes.never]],
            (s) => (s.prefs.statusChip === "unknown" ? null : s.prefs.statusChip),
            (value) => ({ type: "set-pref", pref: "statusChip", value }),
            "set:chip",
          ),
        ],
        "chip pill appearance",
        (s) => prefs(s) !== null,
      ),
      row(
        t.look.shrink,
        t.look.shrinkLine,
        [choiceOf(kit, t.look.shrink, shrinkOptions, (s) => (prefs(s) === null ? null : String(s.prefs.shrinkAfter)), (v) => ({ type: "set-pref", pref: "shrinkAfter", value: Number(v) }), "set:shrink")],
        "small form dot minimise minimize idle appearance",
        (s) => prefs(s) !== null,
      ),
    ]),
  ]);

  // ----------------------------------------- Agents, Voice: not available
  section("agents", () => {
    const base = more.agent;
    const given = lists()?.agents;
    const found = given !== undefined && given.length > 0 ? given : AGENT_NAMES.map((one) => ({ ...one, file: "", hook: false }));
    const cards = found.map((a) => {
      const sub = h("span", "pk-set-sub");
      const chip = h("span", "pk-set-stat", h("i"), h("span"));
      const headRow = (): HTMLElement => {
        // Only an agent the app lists: the names alone are the design's, with nothing behind them.
        const head = reg(rowOf(a.name, "", chip), `${a.name} agent hook connect`, (s) => prefs(s)?.lists?.agents.some((x) => x.key === a.key) === true);
        head.classList.add("pk-set-agent");
        head.prepend(h("i", "pk-set-well", restIcon("agents")));
        head.querySelector(".pk-set-txt")?.append(sub);
        return head;
      };
      kit.sync((s) => {
        const on = (prefs(s)?.lists?.agents.find((x) => x.key === a.key)?.hook ?? a.hook) === true;
        chip.dataset["on"] = String(on);
        const word = chip.lastElementChild;
        if (word) word.textContent = on ? base.on : base.off;
        sub.textContent = on ? base.hookOn : base.hookOff;
      });
      const linkedOnly = (el: HTMLElement, who: { key: string; hook: boolean }, when: "linked" | "unlinked"): HTMLElement => {
        kit.sync((s) => {
          const on = (prefs(s)?.lists?.agents.find((x) => x.key === who.key)?.hook ?? who.hook) === true;
          el.dataset["when"] = String(on === (when === "linked"));
        });
        return el;
      };
      return card(null, () => [
        headRow(),
        row(base.show[0], base.show[1], [flag(`agent.${a.key}.show`, base.show[0])], `${a.name} sessions status chip home`, kept(`agent.${a.key}.show`)),
        row(base.ask[0], base.ask[1], [flag(`agent.${a.key}.ask`, base.ask[0])], `${a.name} requests allow permission`, kept(`agent.${a.key}.ask`)),
        linkedOnly(row(base.hook[0], fill(base.hook[1], { file: a.file === "" ? "…" : a.file }), [never(base.check)], `${a.name} hook check`, () => false), a, "linked"),
        linkedOnly(row(base.offLine, "", [never(base.connect, "pri")], `${a.name} connect`, () => false), a, "unlinked"),
      ]);
    });
    return [
      ...cards,
      card(base.every, () => [
        row(base.idle[0], base.idle[1], [flag("idle", base.idle[0])], "idle nothing to do sessions chip", kept("idle")),
        row(base.look[0], base.look[1], [never(base.lookNow)], "find discover scan agents", () => false),
      ]),
    ];
  });

  section("chat", () => []);

  section("voice", () => {
    const base = more.voice;
    const talkKeys = h("span", "pk-set-hk-keys");
    kit.sync((s) => talkKeys.replaceChildren(...(hotkeysNow(prefs(s)?.hotkeys, HOTKEY_DEFAULTS).talk === "" ? [h("span", "pk-set-none-t", t.keys.notSet)] : keycaps(keysOf(hotkeysNow(prefs(s)?.hotkeys, HOTKEY_DEFAULTS).talk)))));
    const number = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return [
      card(base.hey, () => [
        row(
          base.greet[0],
          base.greet[1],
          [switchOf(kit, base.greet[0], (s) => capState(s, "hear").kind === "on", (on) => ({ type: "set-light", light: "hear", on }), "set:greet")],
          "hey wake word listen voice",
          (s) => capState(s, "hear").kind !== "unavailable",
        ),
        row(base.sens[0], base.sens[1], [slide("sensitivity", base.sens[0], 1, 10, 1, (v) => (v <= 3 ? base.low : v <= 7 ? base.balanced : base.high))], "microphone hear", kept("sensitivity")),
        row(base.tryIt[0], base.tryIt[1], [never(base.tryIt[0])], "test hey", () => false),
      ]),
      card(base.mic, () => [
        row(base.mic, "", [pick("mic", base.mic, named(lists()?.mics, "default"), 240)], "input microphone", kept("mic")),
        row(base.talk[0], base.talk[1], [talkKeys, buttonOf(kit, base.change, () => go("hotkeys"))], "talk hotkey shortcut"),
      ]),
      card(base.own, () => [
        row(base.speak[0], base.speak[1], [flag("speak", base.speak[0])], "speak aloud read answers", kept("speak")),
        row(base.voice, "", [pick("voiceName", base.voice, named(lists()?.voices, "ava"), 180), never(t.notify.hear)], "voice speaker", kept("voiceName")),
        row(base.speed, "", [slide("speed", base.speed, 8, 15, 1, (v) => `${number.format(v / 10)}×`)], "speed rate faster slower", kept("speed")),
      ]),
    ];
  });

  section("dictation", () => []);

  // -------------------------------------------------------- Permissions
  const capsNode = capList(kit.own, (r) => kit.ask(r), kit.words.rest.caps);
  kit.sync((s) => capsNode.sync(s));
  const modelsBox = h("div", "pk-set-models");
  const asked = new Map<string, string>();
  const levels = ["allow", "ask", "never"] as const;
  const groups = ["see-screen", "type-and-click", "read-memory", "your-folders"] as const;
  let modelsKey = "";
  const drawModels = keyedRender(
    modelsBox,
    (reg2) => {
      const snap = kit.snap();
      if (snap.models.length === 0) return [h("p", "pk-set-none", win.permissions.none)];
      const out: Node[] = [];
      for (const model of snap.models) {
        out.push(h("div", "pk-set-hd pk-set-model", h("bdi", "pk-set-hd-t", model.name)));
        for (const group of groups) {
          const id = `${model.id}:${group}`;
          const current = snap.permissions.find((p) => p.modelId === model.id && p.group === group)?.level ?? null;
          const seg = h("div", "pk-set-seg");
          seg.setAttribute("role", "radiogroup");
          seg.setAttribute("aria-label", `${model.name}: ${win.permissions.groups[group]}`);
          for (const level of levels) {
            const b = h("button", "pk-set-seg-o", win.permissions.levels[level]);
            b.type = "button";
            b.setAttribute("role", "radio");
            b.dataset["on"] = String(current === level);
            b.setAttribute("aria-checked", String(current === level));
            kit.own.listen(b, "click", () =>
              send({ memory: kit.memory, ask: (r) => kit.ask(r), own: kit.own }, `perm:${id}`, { type: "set-permission", modelId: model.id, group, level }, kit.again, (result) => {
                if (result.waitingForClick === true) asked.set(id, level);
              }),
            );
            seg.append(reg2(`${id}:${level}`, b));
          }
          const note = asked.get(id) !== undefined && asked.get(id) !== current ? win.permissions.waiting : current === null ? win.permissions.firstTime : "";
          const r = rowOf(win.permissions.groups[group], note, seg);
          out.push(r);
        }
      }
      return out;
    },
    () => undefined,
  );
  section("permissions", () => [
    card(null, () => [
      reg(h("div", "pk-set-caps", capsNode.node), `${CAPS.map((c) => kit.words.rest.caps[c.id === "see" ? "see" : c.id === "hear" ? "hear" : "act"].name).join(" ")} screen voice control capabilities see hear act`),
      row(t.perms.fixedPasswords, t.perms.fixedPasswordsLine, [fixedOf(t.perms.never, t.perms.neverTip)]),
      row(t.perms.fixedRequests, t.perms.fixedRequestsLine, [fixedOf(t.perms.yourClick, t.perms.yourClickTip)]),
    ]),
    card(null, () => [
      row(more.look.what, "", [choose("sees", more.look.what, [["claude", more.look.claude], ["agents", more.look.agents], ["all", more.look.all]])], "look screen window see", kept("sees")),
      row(more.look.click[0], more.look.click[1], [flag("askClick", more.look.click[0])], "click ask before control", kept("askClick")),
    ]),
    card(t.perms.models, () => {
      const box = reg(modelsBox, `${t.perms.models} models allow ask never see screen type click memory folders`);
      kit.sync((s) => {
        for (const [id, level] of [...asked]) {
          const [model, group] = [id.slice(0, id.lastIndexOf(":")), id.slice(id.lastIndexOf(":") + 1)];
          if (s.permissions.find((p) => p.modelId === model && p.group === group)?.level === level) asked.delete(id);
        }
        const key = JSON.stringify([s.models.map((m) => [m.id, m.name]), s.permissions.map((p) => [p.modelId, p.group, p.level]), [...asked]]);
        if (key === modelsKey) return;
        modelsKey = key;
        drawModels();
      });
      return [box];
    }),
  ]);

  // ------------------------------------------------------ Notifications
  const needsOptions: Options<string> = NEEDS_SOUNDS.map((id): readonly [string, string] => [id, t.notify.soundNames[id]]);
  const hoursOptions: Options<string> = QUIET_HOURS.map((id): readonly [string, string] => [id, id === "off" ? t.off : id === "22" ? t.notify.night1 : id === "23" ? t.notify.night2 : t.notify.weekends]);
  section("notifications", () => [
    card(kit.words.quick.quiet, () => [
      row(
        kit.words.quick.quiet,
        t.notify.quietLine,
        [switchOf(kit, kit.words.quick.quiet, (s) => s.quick.quiet, (on) => ({ type: "set-quiet", on }), "set:quiet")],
        "quiet silent dot",
        (s) => quick(s) !== null,
      ),
      row(more.quiet.video[0], more.quiet.video[1], [flag("autoVideo", more.quiet.video[0])], "quiet video full screen automatic", kept("autoVideo")),
      row(more.quiet.share[0], more.quiet.share[1], [flag("autoShare", more.quiet.share[0])], "quiet share screen call automatic", kept("autoShare")),
      row(
        t.notify.hours,
        "",
        [dropdownOf(kit, t.notify.hours, hoursOptions, (s) => prefs(s)?.quietHours ?? null, (v) => ({ type: "set-pref", pref: "quietHours", value: v as QuietHours }), "set:hours", 180)],
        "quiet night weekend schedule",
        (s) => prefs(s)?.quietHours !== undefined,
      ),
    ]),
    card(t.notify.cards, () => [
      ...NOTE_SOURCES.map((source: NoteSource) => {
        const [label = "", line = ""] = t.notify.kinds[source];
        return row(label, line, [switchOf(kit, label, (s) => prefs(s)?.notify?.[source] !== false, (on) => ({ type: "set-pref", pref: "notify", source, value: on }), `set:notify:${source}`)], "notification card toast alert", (s) => prefs(s)?.notify !== undefined);
      }),
      row(t.notify.requests, t.notify.requestsLine, [fixedOf(t.notify.alwaysBar, t.notify.alwaysBarTip)]),
    ]),
    card(t.notify.sounds, () => [
      row(t.notify.ui, t.notify.uiLine, [switchOf(kit, t.notify.ui, (s) => prefs(s)?.sounds?.ui ?? true, (value) => ({ type: "set-pref", pref: "soundsUi", value }), "set:ui")], "audio sfx mute sound", (s) => prefs(s)?.sounds !== undefined),
      row(
        t.notify.volume,
        t.notify.volumeLine,
        [sliderOf(kit, t.notify.volume, 0, 100, 5, (s) => prefs(s)?.sounds?.volume ?? 60, (v) => ({ type: "set-pref", pref: "volume", value: v }), "set:volume", percent, () => cue("note"))],
        "loud quiet audio sound",
        (s) => prefs(s)?.sounds !== undefined,
      ),
    ]),
    card(t.notify.needs, () => {
      const hear = buttonOf(kit, t.notify.hear, () => cue("needs"));
      setTip(hear, t.notify.hearTip);
      return [
        row(
          t.notify.sound,
          t.notify.soundLine,
          [dropdownOf(kit, t.notify.sound, needsOptions, (s) => prefs(s)?.sounds?.needs ?? null, (v) => ({ type: "set-pref", pref: "needsSound", value: v as NeedsSound }), "set:needs", 180), hear],
          "audio sound request agent",
          (s) => prefs(s)?.sounds !== undefined,
        ),
        row(t.notify.even, t.notify.evenLine, [switchOf(kit, t.notify.evenLabel, (s) => prefs(s)?.evenInQuiet ?? true, (value) => ({ type: "set-pref", pref: "evenInQuiet", value }), "set:even")], "quiet amber dot request", (s) => prefs(s)?.evenInQuiet !== undefined),
      ];
    }),
    card(null, () => [
      row(more.quiet.centre[0], more.quiet.centre[1], [flag("winNotify", more.quiet.centre[0])], "windows notification centre hidden", kept("winNotify")),
      row(more.quiet.badge[0], more.quiet.badge[1], [flag("badge", more.quiet.badge[0])], "taskbar icon badge count", kept("badge")),
    ]),
  ]);

  section("integrations", () => {
    const base = more.integ;
    const shelf = h("span", "pk-set-sub");
    kit.sync((s) => (shelf.textContent = s.shelf.items.length === 0 ? base.empty : fill(base.waiting, { n: s.shelf.items.length })));
    const shelfRow = (): HTMLElement => {
      const el = reg(rowOf(base.shelf, ""), "shelf files dropped");
      el.querySelector(".pk-set-txt")?.append(shelf);
      return el;
    };
    const mailRow = (): HTMLElement => reg(rowOf(base.mail, base.mailOff, never(more.agent.connect, "pri")), "mail email connect outlook gmail", () => false);
    const keep: Options<string> = [["1", base.day1], ["7", base.day7], ["30", base.day30], ["ever", base.ever]];
    const sounds: Options<string> = [["bell", base.bell], ["chime", t.notify.soundNames.chime], ["knock", t.notify.soundNames.knock]];
    return [
      card(null, () => [
        row(base.music[0], base.music[1], [flag("music", base.music[0])], "music player media", kept("music")),
        row(base.musicHome, "", [flag("musicHome", base.musicHome)], "player home", kept("musicHome")),
      ]),
      card(null, () => [
        row(base.timers[0], base.timers[1], [flag("timers", base.timers[0])], "timer countdown", kept("timers")),
        row(base.timerSound, "", [pick("timerSound", base.timerSound, sounds, 180)], "timer sound bell", kept("timerSound")),
        row(base.say[0], base.say[1], [flag("timerSay", base.say[0])], "timer say aloud speak", kept("timerSay")),
      ]),
      card(null, () => [
        shelfRow(),
        row(base.keep, "", [pick("keep", base.keep, keep, 180)], "shelf keep files days", kept("keep")),
      ]),
      card(null, () => [mailRow()]),
    ];
  });

  // ------------------------------------------------------------ Hotkeys
  interface Ctl {
    readonly id: HotkeyId;
    readonly button: HTMLButtonElement;
    render(snap: Snapshot): void;
    note(text: string, kind: "warn" | "err" | "ok" | "", acts?: HTMLElement[]): void;
    live(mods: readonly string[]): void;
  }
  const ctls: Ctl[] = [];
  let rec: Ctl | null = null;
  let offKeys: Array<() => void> = [];
  const haveNow = (snap: Snapshot): Record<HotkeyId, string> => hotkeysNow(snap.prefs.hotkeys, HOTKEY_DEFAULTS);
  const setKey = (id: HotkeyId, combo: string): Promise<boolean> =>
    kit.ask({ type: "set-hotkey", id, combo }).then(
      (r) => (r.ok ? true : (rec?.note(`${say(combo)}: ${r.reason}`, "err"), false)),
      () => false,
    );
  function stopRec(keepNote = false): void {
    if (rec === null) return;
    const ctl = rec;
    rec = null;
    for (const off of offKeys) off();
    offKeys = [];
    if (!keepNote) ctl.note("", "");
    ctl.render(kit.snap());
  }
  const keyFor = (event: Event): void => {
    const e = event as KeyboardEvent;
    const ctl = rec;
    if (ctl === null) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const got = recordKey(e);
    if (got.kind === "stop") return stopRec();
    if (got.kind === "remove") {
      stopRec();
      void setKey(ctl.id, "").then((ok) => ok && ctl.note(t.keys.removed, "ok"));
      return;
    }
    if (got.kind === "wait") return ctl.live(got.mods);
    if (got.kind === "refuse") {
      ctl.live([]);
      ctl.note(`${say(got.combo)}: ${t.keys.refused[got.why].replace("{key}", got.combo)}`, "err");
      return;
    }
    const combo = got.combo;
    const other = ownerOf(combo, haveNow(kit.snap()), ctl.id);
    stopRec(true);
    if (other !== null) {
      const otherName = t.keys.names[other][0] ?? "";
      const use = buttonOf(
        kit,
        t.keys.useHere,
        () => void setKey(other, "").then((ok) => ok && setKey(ctl.id, combo)).then((ok) => ok && (ctl.note(t.keys.moved.replace("{keys}", say(combo)).replace("{name}", otherName), "ok"), ctl.button.focus())),
        "pri sm",
      );
      const keep = buttonOf(kit, t.keys.keepThere, () => (ctl.note("", ""), ctl.button.focus()), "sm");
      ctl.note(t.keys.taken.replace("{keys}", say(combo)).replace("{name}", otherName), "warn", [use, keep]);
      use.focus();
      return;
    }
    void setKey(ctl.id, combo).then((ok) => ok && ctl.note(t.keys.saved.replace("{keys}", say(combo)), "ok"));
  };
  const upFor = (event: Event): void => {
    if (rec === null) return;
    event.stopImmediatePropagation();
    const e = event as KeyboardEvent;
    rec.live(modsOf(e).filter((m) => m !== e.key.replace("Control", "Ctrl")));
  };
  const outsideFor = (event: Event): void => {
    if (rec !== null && !rec.button.contains(event.target as Node)) stopRec();
  };
  function startRec(ctl: Ctl): void {
    stopRec();
    kit.hideTip();
    rec = ctl;
    ctl.note(t.keys.pressNote, "");
    ctl.render(kit.snap());
    ctl.live([]);
    offKeys = [kit.own.listen(window, "keydown", keyFor, true), kit.own.listen(window, "keyup", upFor, true), kit.own.listen(document, "pointerdown", outsideFor, true)];
  }
  function hotkeyRows(id: HotkeyId): HTMLElement[] {
    const [label = "", hint = ""] = t.keys.names[id];
    const caps = h("span", "pk-set-hk-keys");
    const button = h("button", "pk-set-hk", caps);
    button.type = "button";
    const reset = h("button", "pk-set-ib", restIcon("undo", 14));
    reset.type = "button";
    const clear = h("button", "pk-set-ib", restIcon("x", 14));
    clear.type = "button";
    setTip(clear, t.keys.remove);
    const note = h("div", "pk-set-hk-note");
    const ctl: Ctl = {
      id,
      button,
      render(snap) {
        const c = haveNow(snap)[id];
        const recording = rec?.id === id;
        button.dataset["rec"] = String(recording);
        if (!recording) caps.replaceChildren(...(c !== "" ? keycaps(keysOf(c)) : [h("span", "pk-set-none-t", t.keys.notSet)]));
        button.setAttribute("aria-label", recording ? t.keys.recording.replace("{label}", label) : c !== "" ? t.keys.is.replace("{label}", label).replace("{keys}", say(c)) : t.keys.isNone.replace("{label}", label));
        const isDef = c === HOTKEY_DEFAULTS[id];
        reset.dataset["hide"] = String(isDef);
        reset.tabIndex = isDef ? -1 : 0;
        const def = HOTKEY_DEFAULTS[id];
        setTip(reset, def === "" ? t.keys.backNone : t.keys.backTo.replace("{keys}", say(def)));
        clear.dataset["hide"] = String(c === "");
        clear.tabIndex = c === "" ? -1 : 0;
      },
      note(text, kind, acts = []) {
        note.dataset["kind"] = kind;
        note.replaceChildren(...(text === "" ? [] : [h("span", "pk-set-hk-note-t", text), ...acts]));
      },
      live(mods) {
        caps.replaceChildren(...keycaps(mods), h("span", "pk-set-rec-t", mods.length > 0 ? "…" : t.keys.press));
      },
    };
    kit.own.listen(button, "click", () => (rec?.id === id ? stopRec() : startRec(ctl)));
    kit.own.listen(reset, "click", () => void setKey(id, HOTKEY_DEFAULTS[id]).then(() => (ctl.note("", ""), button.focus())));
    kit.own.listen(clear, "click", () => void setKey(id, "").then(() => (ctl.note("", ""), button.focus())));
    ctls.push(ctl);
    kit.sync((s) => ctl.render(s));
    const r = row(label, hint, [button, reset, clear], "shortcut key keyboard", (s) => s.prefs.hotkeys !== undefined && prefs(s) !== null);
    r.classList.add("pk-set-hk-row");
    const n = reg(note, "");
    return [r, n];
  }
  const fixedRow = (keys: readonly string[], label: string, line: string, tip: string): HTMLElement => {
    const lock = h("span", "pk-set-hk-lock", restIcon("lock", 14));
    lock.tabIndex = 0;
    setTip(lock, tip);
    return row(label, line, [h("span", "pk-set-hk pk-set-hk-ro", h("span", "pk-set-hk-keys", ...keycaps(keys))), h("i", "pk-set-hk-gap"), lock], "shortcut key keyboard");
  };
  section("hotkeys", () => {
    const resetAll = buttonOf(kit, t.keys.resetAll, () => {
      stopRec();
      for (const id of HOTKEY_IDS) if (haveNow(kit.snap())[id] !== HOTKEY_DEFAULTS[id]) void setKey(id, HOTKEY_DEFAULTS[id]);
      for (const c of ctls) c.note("", "");
    }, "sm");
    // Nothing to reset while the host keeps none of these: the app's own shortcuts have their own rows.
    kit.sync((s) => (resetAll.hidden = s.prefs.hotkeys === undefined || prefs(s) === null));
    return [
      card(null, () => [
        h("div", "pk-set-hd", h("span", "pk-set-hd-t", t.keys.shortcuts), resetAll),
        fixedRow(FIXED_KEYS, t.keys.fixedCaret, t.keys.fixedCaretLine, t.keys.fixedCaretTip),
        ...HOTKEY_IDS.flatMap((id) => hotkeyRows(id)),
      ]),
      card(t.keys.onScreen, () => [
        fixedRow(["Esc"], t.keys.esc, t.keys.escLine, t.keys.fixedTip),
        fixedRow(["Enter"], t.keys.enter, t.keys.enterLine, t.keys.fixedTip),
        fixedRow(["←", "→"], t.keys.arrows, t.keys.arrowsLine, t.keys.fixedTip),
      ]),
    ];
  });
  void HOTKEY_FIXED;

  // -------------------------------------------------------------- About
  section("about", () => [
    card(t.about.privacy, () => [
      row(t.about.telemetry, t.about.telemetryLine, [fixedOf(t.about.none, t.about.telemetryTip)]),
      row(t.about.network, t.about.networkLine, [fixedOf(t.about.yours, t.about.networkTip)]),
      row(t.about.secrets, t.about.secretsLine, [fixedOf(t.about.safe, t.about.secretsTip)]),
    ]),
    card(null, () => [row(t.about.window, t.about.windowLine, [buttonOf(kit, t.about.open, openSettingsWindow)], "version update log")]),
  ]);

  void SECTIONS;
  void lineOf;
  void press;
  return { list, rows, stopRecording: () => stopRec(), recording: () => rec !== null };
}
