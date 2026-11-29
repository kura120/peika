// English strings of the capture card. They are the keys of words.json, where
// the other languages are (see words.ts).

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
