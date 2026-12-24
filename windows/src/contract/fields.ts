// Settings the host describes itself: its own rows, drawn by the theme as it
// draws the others and grouped in cards under one section of Settings. They
// carry the app's settings the fixed table of settings-spec.ts does not have:
// keys, models, servers, the agents' hooks, the voice, Flow, the shortcuts.
// Every word in them is already in the user's language: the host translates.
//
// A row only asks: `set-field` for a value, `set-secret` for a key (sent once,
// never shown again), `field-action` for a button. A button that would write
// to a file outside Koro (an agent's settings) does not write: it puts a
// `review` in prefs, the change line by line, and only the user's click on
// its button (`field-action` with `confirm`) writes it. Plain Node, no DOM.

/** Where a group goes in Settings. */
export const FIELD_SECTIONS = ["general", "agents", "chat", "voice", "dictation", "notifications", "integrations", "hotkeys", "about"] as const;
export type FieldSection = (typeof FIELD_SECTIONS)[number];

export interface FieldOption {
  readonly id: string;
  readonly name: string;
}

interface Base {
  /** Stable: the asks name the row by it. */
  readonly id: string;
  readonly label: string;
  readonly line?: string;
  /** Why it cannot be changed now; the row shows it and its control is off. */
  readonly off?: string;
}

export type Field =
  | (Base & { readonly kind: "switch"; readonly value: boolean })
  | (Base & { readonly kind: "choice"; readonly value: string; readonly options: readonly FieldOption[] })
  /** Saved on Enter or when the box is left. */
  | (Base & { readonly kind: "text"; readonly value: string; readonly placeholder?: string })
  /** A key: whether one is kept, never what it is. */
  | (Base & { readonly kind: "secret"; readonly stored: boolean; readonly placeholder?: string })
  | (Base & { readonly kind: "number"; readonly value: number; readonly min: number; readonly max: number; readonly step: number; readonly unit?: string })
  /** A key combination, "" for none. */
  | (Base & { readonly kind: "keys"; readonly value: string })
  | (Base & { readonly kind: "action"; readonly button: string; readonly tone?: "pri" | "danger" })
  /** Words only: a state, a path, a warning. */
  | (Base & { readonly kind: "note"; readonly tone?: "ok" | "warn" | "err" })
  /** Rows of one or two words each (a word list, replacements), added and removed one at a time. */
  | (Base & {
      readonly kind: "list";
      readonly items: readonly (readonly string[])[];
      readonly columns: 1 | 2;
      readonly placeholders: readonly string[];
      /** The second word is one of these (its id is kept, its name shown). */
      readonly second?: readonly FieldOption[];
    });

export type FieldKind = Field["kind"];

export interface FieldGroup {
  readonly id: string;
  readonly section: FieldSection;
  readonly title?: string;
  readonly line?: string;
  readonly fields: readonly Field[];
}

/** A change to a file outside Koro, waiting for the user's click. */
export interface FieldReview {
  /** The action that asked for it; confirming sends it again with `confirm`. */
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly lines: readonly { readonly sign: "+" | "-" | " "; readonly text: string }[];
  /** Where the file is backed up first, or "" when there is none yet. */
  readonly backup: string;
  readonly button: string;
  readonly danger: boolean;
}

/** What the last action or change said, under its row. */
export interface FieldNote {
  readonly id: string;
  readonly text: string;
  readonly tone: "ok" | "warn" | "err";
}

export type FieldListValue = readonly (readonly string[])[];

const MAX_GROUPS = 40;
const MAX_FIELDS = 40;
const MAX_OPTIONS = 60;
const MAX_ITEMS = 500;
const MAX_LINES = 400;
const ID = /^[\w.:@-]{1,80}$/;
export const MAX_FIELD_TEXT = 2000;
export const MAX_SECRET = 4000;

type Rec = Readonly<Record<string, unknown>>;
const rec = (value: unknown): Rec | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null);
const words = (value: unknown, max = 600): string | null => (typeof value === "string" && value.length <= max ? value : null);
export const isFieldId = (value: unknown): value is string => typeof value === "string" && ID.test(value);
const isNum = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const readBase = (box: Rec): Base | null => {
  const id = box["id"];
  const label = words(box["label"], 200);
  if (!isFieldId(id) || label === null) return null;
  const line = words(box["line"]);
  const off = words(box["off"], 300);
  return { id, label, ...(line !== null && line !== "" ? { line } : {}), ...(off !== null && off !== "" ? { off } : {}) };
};

const readOptions = (value: unknown): FieldOption[] =>
  (Array.isArray(value) ? value.slice(0, MAX_OPTIONS) : []).flatMap((one) => {
    const box = rec(one);
    const id = box?.["id"];
    const name = words(box?.["name"], 200);
    return typeof id === "string" && id.length <= 200 && name !== null ? [{ id, name }] : [];
  });

export const readField = (value: unknown): Field | null => {
  const box = rec(value);
  if (box === null) return null;
  const base = readBase(box);
  if (base === null) return null;
  const v = box["value"];
  switch (box["kind"]) {
    case "switch":
      return typeof v === "boolean" ? { ...base, kind: "switch", value: v } : null;
    case "choice": {
      const options = readOptions(box["options"]);
      return typeof v === "string" && options.length > 0 ? { ...base, kind: "choice", value: v, options } : null;
    }
    case "text": {
      const placeholder = words(box["placeholder"], 200);
      return typeof v === "string" && v.length <= MAX_FIELD_TEXT ? { ...base, kind: "text", value: v, ...(placeholder ? { placeholder } : {}) } : null;
    }
    case "secret": {
      const placeholder = words(box["placeholder"], 200);
      return typeof box["stored"] === "boolean" ? { ...base, kind: "secret", stored: box["stored"], ...(placeholder ? { placeholder } : {}) } : null;
    }
    case "number": {
      const [min, max, step] = [box["min"], box["max"], box["step"]];
      const unit = words(box["unit"], 20);
      return isNum(v) && isNum(min) && isNum(max) && isNum(step) && step > 0 && min <= max
        ? { ...base, kind: "number", value: v, min, max, step, ...(unit ? { unit } : {}) }
        : null;
    }
    case "keys":
      return typeof v === "string" && v.length <= 60 ? { ...base, kind: "keys", value: v } : null;
    case "action": {
      const button = words(box["button"], 80);
      const tone = box["tone"] === "pri" || box["tone"] === "danger" ? box["tone"] : undefined;
      return button ? { ...base, kind: "action", button, ...(tone ? { tone } : {}) } : null;
    }
    case "note": {
      const tone = box["tone"] === "ok" || box["tone"] === "warn" || box["tone"] === "err" ? box["tone"] : undefined;
      return { ...base, kind: "note", ...(tone ? { tone } : {}) };
    }
    case "list": {
      const columns = box["columns"] === 2 ? 2 : box["columns"] === 1 ? 1 : null;
      const items = readList(v ?? box["items"], columns ?? 1);
      const placeholders = (Array.isArray(box["placeholders"]) ? box["placeholders"] : []).slice(0, 2).flatMap((p) => (typeof p === "string" && p.length <= 200 ? [p] : []));
      const second = readOptions(box["second"]);
      return columns !== null && items !== null ? { ...base, kind: "list", items, columns, placeholders, ...(columns === 2 && second.length > 0 ? { second } : {}) } : null;
    }
    default:
      return null;
  }
};

/** A list's rows: each `columns` strings, none empty. */
export const readList = (value: unknown, columns: 1 | 2): FieldListValue | null => {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return null;
  const out: string[][] = [];
  for (const one of value) {
    if (!Array.isArray(one) || one.length !== columns || !one.every((w) => typeof w === "string" && w.length > 0 && w.length <= MAX_FIELD_TEXT)) return null;
    out.push([...(one as string[])]);
  }
  return out;
};

export const readGroups = (value: unknown): FieldGroup[] | null => {
  if (!Array.isArray(value)) return null;
  const out: FieldGroup[] = [];
  const seen = new Set<string>();
  for (const one of value.slice(0, MAX_GROUPS)) {
    const box = rec(one);
    const id = box?.["id"];
    const section = box?.["section"];
    if (box === null || !isFieldId(id) || !(FIELD_SECTIONS as readonly unknown[]).includes(section)) continue;
    const fields = (Array.isArray(box["fields"]) ? box["fields"].slice(0, MAX_FIELDS) : []).flatMap((f) => {
      const field = readField(f);
      if (field === null || seen.has(field.id)) return [];
      seen.add(field.id);
      return [field];
    });
    const title = words(box["title"], 200);
    const line = words(box["line"]);
    out.push({ id, section: section as FieldSection, ...(title ? { title } : {}), ...(line ? { line } : {}), fields });
  }
  return out;
};

export const readReview = (value: unknown): FieldReview | null => {
  const box = rec(value);
  if (box === null) return null;
  const id = box["id"];
  const title = words(box["title"], 200);
  const text = words(box["text"]);
  const backup = words(box["backup"], 600);
  const button = words(box["button"], 80);
  if (!isFieldId(id) || title === null || text === null || backup === null || !button || typeof box["danger"] !== "boolean") return null;
  const lines = (Array.isArray(box["lines"]) ? box["lines"].slice(0, MAX_LINES) : []).flatMap((l) => {
    const one = rec(l);
    const sign = one?.["sign"];
    const t = words(one?.["text"], MAX_FIELD_TEXT);
    return (sign === "+" || sign === "-" || sign === " ") && t !== null ? [{ sign, text: t } as const] : [];
  });
  return { id, title, text, lines, backup, button, danger: box["danger"] };
};

export const readFieldNote = (value: unknown): FieldNote | null => {
  const box = rec(value);
  const id = box?.["id"];
  const text = words(box?.["text"]);
  const tone = box?.["tone"];
  return isFieldId(id) && text !== null && (tone === "ok" || tone === "warn" || tone === "err") ? { id, text, tone } : null;
};

/** A value `set-field` may carry: a switch, a choice or a text, a number, a combination, or a list's rows. */
export const readFieldValue = (value: unknown): boolean | number | string | FieldListValue | null => {
  if (typeof value === "boolean" || isNum(value)) return value;
  if (typeof value === "string") return value.length <= MAX_FIELD_TEXT ? value : null;
  return readList(value, Array.isArray(value) && Array.isArray(value[0]) && value[0].length === 2 ? 2 : 1);
};
