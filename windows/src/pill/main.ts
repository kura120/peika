// The Flow pill's window (pill.html, src-tauri/src/flow/pill.rs). It reads the
// theme once, at start, from the same boot info the island's page reads
// (`theme`: the setting, unless Plain failed in this run), and loads one pill
// only: the plain card (plain.ts) or the old one (classic.ts, the cloud). The
// code of the theme not chosen is not loaded. If the plain pill cannot start,
// the old one takes its place; the window, its size, the events and the rule
// that it takes no focus are the same in both.

import { Bridge, IS_TAURI, onEvent, type BootInfo } from "../core/bridge";
import type { FlowPillState } from "../core/flow";
import type { Settings } from "../core/state";

/** In a plain browser there is no app: `?theme=plain` in the address picks the plain pill for a look. */
function previewTheme(): "classic" | "plain" {
  return new URLSearchParams(location.search).get("theme") === "plain" ? "plain" : "classic";
}

/**
 * Another theme in the settings loads this page again, once the pill is hidden
 * (never while it is on screen). The baseline is the setting at start, so a run
 * where Plain failed and Classic was drawn does not reload for nothing.
 */
async function watchTheme(boot: BootInfo | null): Promise<void> {
  if (!IS_TAURI || !boot) return;
  const atStart = boot.settings.theme;
  let hidden = true;
  let changed = false;
  const check = (): void => {
    if (changed && hidden) location.reload();
  };
  await onEvent<FlowPillState>("flow-pill", (s) => {
    hidden = s.state === "hidden";
    check();
  });
  await onEvent<Settings>("settings-changed", (s) => {
    changed = s.theme !== atStart;
    check();
  });
}

async function main(): Promise<void> {
  const root = document.getElementById("pill");
  if (!root) return;
  const boot: BootInfo | null = IS_TAURI ? await Bridge.boot().catch(() => null) : null;
  const theme = IS_TAURI ? (boot?.theme ?? "classic") : previewTheme();
  if (theme === "plain") {
    try {
      const plain = await import("./plain");
      await plain.start(root, boot?.settings.language ?? "");
      await watchTheme(boot);
      return;
    } catch (err) {
      console.error("[peika] the plain pill did not start; the old one for this run", err);
      root.replaceChildren();
    }
  }
  (await import("./classic")).start(root);
  await watchTheme(boot);
}

void main();
