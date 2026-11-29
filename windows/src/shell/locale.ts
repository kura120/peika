// The ten languages of the theme. The shell may import only the contract and
// itself, so it keeps its own copy of the app's list; tests/shell-words.test.mjs
// makes the copies equal.

export const LOCALES = ["en", "zh-Hans", "hi", "es", "ar", "fr", "bn", "pt-BR", "ru", "id"] as const;
export type Locale = (typeof LOCALES)[number];

/** Each language in its own script, as the app's picker shows them. */
export const LOCALE_NAMES: readonly { code: Locale; name: string }[] = [
  { code: "en", name: "English" },
  { code: "zh-Hans", name: "简体中文" },
  { code: "hi", name: "हिन्दी" },
  { code: "es", name: "Español" },
  { code: "ar", name: "العربية" },
  { code: "fr", name: "Français" },
  { code: "bn", name: "বাংলা" },
  { code: "pt-BR", name: "Português (Brasil)" },
  { code: "ru", name: "Русский" },
  { code: "id", name: "Bahasa Indonesia" },
];

/**
 * The language to draw for a language tag. An exact code wins; "pt" and
 * "pt-PT" read as Brazilian Portuguese, "zh", "zh-CN" and "zh-SG" as
 * Simplified Chinese; Traditional Chinese, unknown tags and no tag are English.
 */
export function localeOf(tag?: string): Locale {
  const exact = LOCALES.find((code) => code === tag);
  if (exact) return exact;
  const lower = String(tag ?? "").replace(/_/g, "-").toLowerCase();
  if (!lower) return "en";
  const base = lower.split("-")[0];
  if (base === "zh") return /^zh-(hant|tw|hk|mo)\b/.test(lower) ? "en" : "zh-Hans";
  if (base === "pt") return "pt-BR";
  return LOCALES.find((code) => code.toLowerCase() === base) ?? "en";
}

/** The reading direction of a language. */
export const dirOf = (locale: Locale): "ltr" | "rtl" => (locale === "ar" ? "rtl" : "ltr");

/** Replaces `{name}`; an unknown placeholder is left as it is. */
export function fill(text: string, vars: Readonly<Record<string, string | number>> = {}): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(vars, name) ? String(vars[name]) : whole));
}
