// One language's strings, cut from the shared tables when imported
// (scripts/locale-tables.mjs; Vite's plugin in vite.config.ts, the tests'
// hook in tests/setup.mjs). Keyed by the English text.
declare module "virtual:peika-locale/*" {
  const table: Readonly<Record<string, string | Partial<Record<Intl.LDMLPluralRule, string>>>>;
  export default table;
}
