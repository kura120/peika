// Development pages only: which of the ten languages the theme is drawn in.
// `?lang=<code>` picks it; the picker changes the address and loads the page
// again, so every mount starts fresh in the new language. The pages' own
// captions stay English.

import { LOCALE_NAMES, localeOf, type Locale } from "../src/shell/locale";

/** The language in the address, English without one. */
export function pickedLocale(): Locale {
  return localeOf(new URLSearchParams(location.search).get("lang") ?? undefined);
}

/** A `<select>` of the ten languages, each in its own script. */
export function languagePicker(): HTMLElement {
  const label = document.createElement("label");
  label.className = "lang-picker";
  const text = document.createElement("span");
  text.textContent = "Language";
  const select = document.createElement("select");
  const current = pickedLocale();
  for (const { code, name } of LOCALE_NAMES) {
    const option = document.createElement("option");
    option.value = code;
    option.textContent = name;
    option.selected = code === current;
    select.append(option);
  }
  select.addEventListener("change", () => {
    const next = new URL(location.href);
    next.searchParams.set("lang", select.value);
    location.assign(next.toString());
  });
  label.append(text, select);
  return label;
}
