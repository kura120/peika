// The Flow pill's window (pill.html, src-tauri/src/flow/pill.rs). It reads the
// theme once, at start, from the same boot info the island's page reads
// (`theme`: the setting, unless Plain failed in this run), and loads one pill
// only: the plain card (plain.ts) or the old one (classic.ts, the cloud). The
// code of the theme not chosen is not loaded. If the plain pill cannot start,
// the old one takes its place; the window, its size, the events and the rule
// that it takes no focus are the same in both.

import { Bridge, IS_TAURI, type BootInfo } from "../core/bridge";

/** In a plain browser there is no app: `?theme=plain` in the address picks the plain pill for a look. */
function previewTheme(): "classic" | "plain" {
  return new URLSearchParams(location.search).get("theme") === "plain" ? "plain" : "classic";
}

async function main(): Promise<void> {
  const root = document.getElementById("pill");
  if (!root) return;
  const boot: BootInfo | null = IS_TAURI ? await Bridge.boot().catch(() => null) : null;
  const theme = IS_TAURI ? (boot?.theme ?? "classic") : previewTheme();
  if (theme === "plain") {
    try {
      const plain = await import("./plain");
      await plain.start(root, boot?.settings.language ?? "", boot?.settings.theme ?? "plain");
      return;
    } catch (err) {
      console.error("[peika] the plain pill did not start; the old one for this run", err);
      root.replaceChildren();
    }
  }
  (await import("./classic")).start(root);
}

void main();
