// The Flow pill's window (pill.html, src-tauri/src/flow/pill.rs): the plain
// card (plain.ts), in the language of the settings at start. The window, its
// size, the events and the rule that it takes no focus are Rust's.

import { Bridge, IS_TAURI, type BootInfo } from "../core/bridge";
import { start } from "./plain";

async function main(): Promise<void> {
  const root = document.getElementById("pill");
  if (!root) return;
  const boot: BootInfo | null = IS_TAURI ? await Bridge.boot().catch(() => null) : null;
  await start(root, boot?.settings.language ?? "");
}

void main();
