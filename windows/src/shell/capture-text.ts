// English strings of the capture card. Real strings and their translations
// live in src/i18n and are not touched here.

export const CAPTURE_TEXT = {
  paste: "Paste",
  copy: "Copy",
  ask: "Ask",
  draw: "Draw on it",
  close: "Close",
  copied: "Copied",
  pictureLabel: "Screen picture",
  size: (width: number, height: number): string => `${width} × ${height}`,
} as const;
