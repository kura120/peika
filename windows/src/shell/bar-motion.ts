// Peika's own motion setting, resolved in one place. The system's
// "reduce motion" and the setting the quick controls show (`follow`, `full`,
// `reduced`) become one attribute on the theme: `data-motion="full"` or
// `data-motion="reduced"`. The CSS and the voice's canvas read that attribute
// and never ask the system by themselves. `unknown` is the same as `follow`,
// never `full` and never `reduced`. No timer: a change of the system's
// preference or of the snapshot is what writes it.

import type { QuickState, Snapshot } from "../contract/index";
import type { Disposer } from "./dispose";

export type MotionResult = "full" | "reduced";
export type MotionSystem = "reduce" | "no-preference";

/** The whole table: follow and unknown give what the system says, full and reduced give themselves. */
export function resolveMotion(system: MotionSystem, setting: QuickState["motion"]): MotionResult {
  if (setting === "full") return "full";
  if (setting === "reduced") return "reduced";
  return system === "reduce" ? "reduced" : "full";
}

const QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Writes `data-motion` on every root, now and each time the system's
 * preference or the snapshot's `quick.motion` changes. Writes and calls
 * `onChange` only when the value is not the one already there. The returned
 * function reads the snapshot again; call it on each new snapshot.
 */
export function watchMotion(own: Disposer, roots: readonly HTMLElement[], snap: () => Snapshot, onChange?: () => void): () => void {
  const list = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : null;
  const apply = (): void => {
    if (own.disposed) return;
    const next = resolveMotion(list !== null && list.matches ? "reduce" : "no-preference", snap().quick.motion);
    let changed = false;
    for (const root of roots) {
      if (root.dataset["motion"] === next) continue;
      root.dataset["motion"] = next;
      changed = true;
    }
    if (changed) onChange?.();
  };
  if (list !== null) own.listen(list, "change", apply);
  apply();
  return apply;
}
