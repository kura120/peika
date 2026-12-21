// The host's own rows of Settings (contract/fields.ts), drawn with the same
// controls as the rest. A control reads its value from the snapshot by the
// row's id, so the cards are only built again when what they hold changes
// (a row comes or goes, a key is saved), never on a value: a box being typed
// in keeps its words. Every control only asks.

import type { Ask, Field, FieldGroup, FieldReview, Snapshot } from "../contract/index";
import { h } from "./bar-dom";
import { restIcon } from "./rest-icons";
import { buttonOf, dropdownOf, keycaps, press, rowOf, sliderOf, switchOf, type Kit } from "./settings-rows";
import { comboOf, isBare, keysOf, modsOf } from "./settings-hotkeys";

export interface FieldWords {
  readonly save: string;
  readonly remove: string;
  readonly stored: string;
  readonly add: string;
  readonly cancel: string;
  readonly backup: string;
  readonly noBackup: string;
  readonly press: string;
  readonly notSet: string;
}

const live = (snap: Snapshot): Snapshot["prefs"] | null => (snap.prefs.feed.state === "live" ? snap.prefs : null);

/** Every host group of one section. */
export const groupsOf = (snap: Snapshot, section: string): readonly FieldGroup[] => (live(snap)?.groups ?? []).filter((g) => g.section === section);

/** A row by its id, as the snapshot has it now. */
export function fieldOf(snap: Snapshot, id: string): Field | undefined {
  for (const group of live(snap)?.groups ?? []) for (const field of group.fields) if (field.id === id) return field;
  return undefined;
}

/** What the cards of a section are built from: everything but the values the controls follow. */
export function shapeOf(snap: Snapshot, section: string): string {
  const prefs = live(snap);
  const groups = groupsOf(snap, section);
  const ids = new Set(groups.flatMap((g) => g.fields.map((f) => f.id)));
  const review = prefs?.review !== undefined && ids.has(prefs.review.id) ? prefs.review : null;
  const note = prefs?.fieldNote !== undefined && ids.has(prefs.fieldNote.id) ? prefs.fieldNote : null;
  return JSON.stringify([groups.map((g) => ({ ...g, fields: g.fields.map(({ ...f }) => ("value" in f ? { ...f, value: undefined } : "items" in f ? { ...f, items: undefined } : f)) })), review, note]);
}

const setField = (id: string, value: boolean | number | string | readonly (readonly string[])[]): Ask => ({ type: "set-field", id, value });

/** The controls of one row; null for a row of words only. */
export function controlsOf(kit: Kit, field: Field, words: FieldWords): Array<Node | null> {
  const key = `field:${field.id}`;
  const now = (snap: Snapshot): Field | undefined => fieldOf(snap, field.id);
  switch (field.kind) {
    case "switch":
      return [switchOf(kit, field.label, (s) => { const f = now(s); return f?.kind === "switch" && f.value; }, (on) => setField(field.id, on), key)];
    case "choice":
      return [
        dropdownOf(kit, field.label, field.options.map((o): readonly [string, string] => [o.id, o.name]), (s) => { const f = now(s); return f?.kind === "choice" ? f.value : null; }, (v) => setField(field.id, v), key, 240),
      ];
    case "number": {
      const fmt = new Intl.NumberFormat(kit.locale, { maximumFractionDigits: 2 });
      return [
        sliderOf(kit, field.label, field.min, field.max, field.step, (s) => { const f = now(s); return f?.kind === "number" ? f.value : null; }, (v) => setField(field.id, v), key, (v) => (field.unit === undefined ? fmt.format(v) : `${fmt.format(v)} ${field.unit}`)),
      ];
    }
    case "text":
      return [textBox(kit, field, now, key)];
    case "secret":
      return secretBox(kit, field, words, key);
    case "keys":
      return [keysBox(kit, field, now, words, key)];
    case "action":
      return [buttonOf(kit, field.button, () => press(kit, key, { type: "field-action", id: field.id }), field.tone ?? "")];
    case "note":
      return [];
    case "list":
      return [];
  }
}

function textBox(kit: Kit, field: Field & { kind: "text" }, now: (s: Snapshot) => Field | undefined, key: string): HTMLElement {
  const input = h("input", "pk-set-in");
  input.type = "text";
  input.spellcheck = false;
  input.autocomplete = "off";
  input.placeholder = field.placeholder ?? "";
  input.setAttribute("aria-label", field.label);
  const current = (): string => { const f = now(kit.snap()); return f?.kind === "text" ? f.value : ""; };
  const commit = (): void => {
    if (input.value !== current()) press(kit, key, setField(field.id, input.value));
  };
  kit.own.listen(input, "change", commit);
  kit.own.listen(input, "keydown", (event) => {
    const e = event as KeyboardEvent;
    e.stopPropagation();
    if (e.key === "Enter") commit();
    if (e.key === "Escape") input.value = current();
  });
  kit.sync((s) => {
    const f = now(s);
    if (f?.kind === "text" && document.activeElement !== input) input.value = f.value;
  });
  return input;
}

function secretBox(kit: Kit, field: Field & { kind: "secret" }, words: FieldWords, key: string): Array<Node | null> {
  const input = h("input", "pk-set-in");
  input.type = "password";
  input.spellcheck = false;
  input.autocomplete = "off";
  input.placeholder = field.stored ? `••••••••  ${words.stored}` : field.placeholder ?? "";
  input.setAttribute("aria-label", field.label);
  const save = (): void => {
    const value = input.value.trim();
    if (value === "") return;
    input.value = "";
    press(kit, key, { type: "set-secret", id: field.id, value });
  };
  kit.own.listen(input, "keydown", (event) => {
    const e = event as KeyboardEvent;
    e.stopPropagation();
    if (e.key === "Enter") save();
  });
  const saveButton = buttonOf(kit, words.save, save, "pri");
  const remove = field.stored ? buttonOf(kit, words.remove, () => press(kit, key, { type: "set-secret", id: field.id, value: "" }), "danger") : null;
  return [input, saveButton, remove];
}

function keysBox(kit: Kit, field: Field & { kind: "keys" }, now: (s: Snapshot) => Field | undefined, words: FieldWords, key: string): HTMLElement {
  const caps = h("span", "pk-set-hk-keys");
  const button = h("button", "pk-set-hk", caps);
  button.type = "button";
  let offs: Array<() => void> = [];
  const draw = (snap: Snapshot): void => {
    if (offs.length > 0) return;
    const f = now(snap);
    const combo = f?.kind === "keys" ? f.value : "";
    caps.replaceChildren(...(combo === "" ? [h("span", "pk-set-none-t", words.notSet)] : keycaps(keysOf(combo))));
    button.dataset["rec"] = "false";
    button.setAttribute("aria-label", `${field.label}: ${combo === "" ? words.notSet : keysOf(combo).join(" ")}`);
  };
  const stop = (): void => {
    for (const off of offs) off();
    offs = [];
    draw(kit.snap());
  };
  const onKey = (event: Event): void => {
    const e = event as KeyboardEvent;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (isBare(e) && (e.key === "Escape" || e.key === "Tab")) return stop();
    if (isBare(e) && (e.key === "Backspace" || e.key === "Delete")) {
      stop();
      press(kit, key, setField(field.id, ""));
      return;
    }
    const combo = comboOf(e);
    if (combo === null) {
      caps.replaceChildren(...keycaps(modsOf(e)), h("span", "pk-set-rec-t", "…"));
      return;
    }
    stop();
    press(kit, key, setField(field.id, combo));
  };
  const outside = (event: Event): void => {
    if (!button.contains(event.target as Node)) stop();
  };
  kit.own.listen(button, "click", () => {
    if (offs.length > 0) return stop();
    kit.hideTip();
    offs = [kit.own.listen(window, "keydown", onKey, true), kit.own.listen(document, "pointerdown", outside, true)];
    button.dataset["rec"] = "true";
    caps.replaceChildren(h("span", "pk-set-rec-t", words.press));
  });
  kit.sync(draw);
  return button;
}

/** A list's rows, each with its remove button, and the boxes to add one. */
export function listBox(kit: Kit, field: Field & { kind: "list" }, words: FieldWords): HTMLElement {
  const key = `field:${field.id}`;
  const rows = h("div", "pk-set-list");
  const items = (): readonly (readonly string[])[] => { const f = fieldOf(kit.snap(), field.id); return f?.kind === "list" ? f.items : []; };
  const inputs = Array.from({ length: field.second === undefined ? field.columns : 1 }, (_, i) => {
    const input = h("input", "pk-set-in");
    input.type = "text";
    input.spellcheck = false;
    input.autocomplete = "off";
    input.placeholder = field.placeholders[i] ?? "";
    input.setAttribute("aria-label", `${field.label} ${input.placeholder}`.trim());
    return input;
  });
  // A second word picked from a list: a small choice in place of its box.
  let picked = field.second?.[0]?.id ?? "";
  const pick = field.second === undefined ? null : dropdownLocal(kit, field.label, field.second, () => picked, (v) => (picked = v));
  const add = (): void => {
    const words2 = pick === null ? inputs.map((one) => one.value.trim()) : [inputs[0]?.value.trim() ?? "", picked];
    if (words2.some((w) => w === "")) return;
    for (const one of inputs) one.value = "";
    press(kit, key, setField(field.id, [...items(), words2]));
    inputs[0]?.focus();
  };
  for (const input of inputs) {
    kit.own.listen(input, "keydown", (event) => {
      const e = event as KeyboardEvent;
      e.stopPropagation();
      if (e.key === "Enter") add();
    });
  }
  const adder = h("div", "pk-set-list-add", ...inputs, ...(pick === null ? [] : [pick]), buttonOf(kit, words.add, add, "sm"));
  let shown = "";
  kit.sync((s) => {
    const f = fieldOf(s, field.id);
    const list = f?.kind === "list" ? f.items : [];
    const now = JSON.stringify(list);
    if (now === shown) return;
    shown = now;
    rows.replaceChildren(
      ...list.map((item, i) => {
        const x = h("button", "pk-set-ib", restIcon("x", 14));
        x.type = "button";
        x.setAttribute("aria-label", `${words.remove}: ${item.join(" → ")}`);
        kit.own.listen(x, "click", () => press(kit, key, setField(field.id, items().filter((_, j) => j !== i))));
        const shown = item.map((w, j) => (j === 1 ? field.second?.find((o) => o.id === w)?.name ?? w : w));
        return h("div", "pk-set-list-r", ...shown.map((w, j) => h("span", j === 0 ? "pk-set-list-w" : "pk-set-list-w pk-set-list-to", w)), x);
      }),
    );
  });
  const box = h("div", "pk-set-list-box", rows, adder);
  return box;
}

/** A choice kept here, not asked of the host: the second word of a list row being added. */
function dropdownLocal(kit: Kit, label: string, options: readonly { readonly id: string; readonly name: string }[], get: () => string, set: (value: string) => void): HTMLButtonElement {
  const value = h("span", "pk-set-dd-v");
  const node = h("button", "pk-set-dd", value, restIcon("down"));
  node.type = "button";
  node.setAttribute("aria-haspopup", "listbox");
  node.style.setProperty("--w", "160px");
  const draw = (): void => {
    const text = options.find((o) => o.id === get())?.name ?? "";
    value.textContent = text;
    node.setAttribute("aria-label", `${label}: ${text}`);
  };
  kit.own.listen(node, "click", () =>
    kit.pop.toggle(node, options.map((o): readonly [string, string] => [o.id, o.name]), get(), (v) => {
      set(v);
      draw();
    }),
  );
  draw();
  return node;
}

/** The change waiting for the user's click: what it says, the lines, the backup, and the two buttons. */
export function reviewOf(kit: Kit, review: FieldReview, words: FieldWords): HTMLElement {
  const lines = h(
    "div",
    "pk-set-diff",
    ...review.lines.map((line) => {
      const el = h("div", "pk-set-diff-l", `${line.sign} ${line.text}`);
      el.dataset["sign"] = line.sign === "+" ? "add" : line.sign === "-" ? "del" : "ctx";
      return el;
    }),
  );
  const confirm = buttonOf(kit, review.button, () => press(kit, `review:${review.id}`, { type: "field-action", id: review.id, confirm: true }), review.danger ? "danger" : "pri");
  const cancel = buttonOf(kit, words.cancel, () => press(kit, `review:${review.id}:x`, { type: "field-action", id: review.id, cancel: true }));
  const box = h(
    "div",
    "pk-set-review",
    h("div", "pk-set-review-t", review.title),
    h("div", "pk-set-sub", review.text),
    lines,
    h("div", "pk-set-sub pk-set-path", review.backup === "" ? words.noBackup : words.backup.replace("{path}", review.backup)),
    h("div", "pk-set-review-b", confirm, cancel),
  );
  return box;
}

/** A row of the host's: its words, its line (or why it is off), and its controls. */
export function fieldRow(kit: Kit, field: Field, words: FieldWords): HTMLElement {
  const line = field.off ?? field.line ?? "";
  const row = rowOf(field.label, line, ...(field.kind === "list" ? [] : controlsOf(kit, field, words)));
  if (field.kind === "note") {
    row.classList.add("pk-set-note-row");
    if (field.tone !== undefined) row.dataset["tone"] = field.tone;
  }
  if (field.off !== undefined) {
    row.dataset["off"] = "true";
    row.querySelector(".pk-set-ctl")?.setAttribute("inert", "");
  }
  if (field.kind === "list") {
    row.classList.add("pk-set-list-row");
    row.append(listBox(kit, field, words));
  }
  return row;
}
