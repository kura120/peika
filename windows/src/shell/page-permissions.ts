// The Permissions page: for each model, one row per group with Allow, Ask and
// Never. The page never sets a level itself: a click asks Peika, Peika asks
// the user for a click in its own window, and the selected button follows the
// snapshot. The four always-your-click actions are not here, so no control can
// set them to Allow.

import type { PermissionGroup, PermissionLevel, Snapshot, ThemeHost } from "../contract/index";
import { el } from "./closed";
import type { Disposer } from "./dispose";
import type { PageView, WindowPage } from "./window";
import { WINDOW_TEXT } from "./window-text";

const T = WINDOW_TEXT.permissions;

/** The fixed order of the rows. */
const GROUPS: readonly PermissionGroup[] = ["see-screen", "type-and-click", "read-memory", "your-folders"];
const LEVELS: readonly PermissionLevel[] = ["allow", "ask", "never"];

/** How long "Waiting for your click" stays if the snapshot does not change. */
export const WAITING_MS = 60_000;

type RowState = { kind: "pending" } | { kind: "waiting"; from: PermissionLevel | null } | { kind: "failed"; reason: string };

function mount(parent: HTMLElement, host: ThemeHost, own: Disposer): PageView {
  const states = new Map<string, RowState>();
  const timers = new Map<string, () => void>();
  const keyed = new Map<string, HTMLElement>();
  const root = el("div", "pk-win-perms");
  parent.append(el("p", "pk-win-note pk-win-note-top", T.always), root);

  const forget = (key: string): void => {
    states.delete(key);
    timers.get(key)?.();
    timers.delete(key);
  };

  const levelOf = (modelId: string, group: PermissionGroup): PermissionLevel | null =>
    host.snapshot().permissions.find((row) => row.modelId === modelId && row.group === group)?.level ?? null;

  const ask = (modelId: string, group: PermissionGroup, level: PermissionLevel): void => {
    const key = `${modelId}:${group}`;
    if (states.get(key)?.kind === "pending") return;
    forget(key);
    const from = levelOf(modelId, group);
    states.set(key, { kind: "pending" });
    draw(`${key}:${level}`);
    const done = (next: RowState | null): void => {
      if (own.disposed) return;
      forget(key);
      if (next) states.set(key, next);
      if (next?.kind === "waiting") timers.set(key, own.timeout(() => { timers.delete(key); states.delete(key); draw(); }, WAITING_MS));
      draw(`${key}:${level}`);
    };
    host.ask({ type: "set-permission", modelId, group, level }).then(
      (result) => done(!result.ok ? { kind: "failed", reason: result.reason } : result.waitingForClick ? { kind: "waiting", from } : null),
      () => done({ kind: "failed", reason: T.failed }),
    );
  };

  function row(modelId: string, modelName: string, group: PermissionGroup): HTMLElement {
    const key = `${modelId}:${group}`;
    const state = states.get(key);
    const current = levelOf(modelId, group);
    const node = el("div", "pk-win-perm");
    const label = el("span", "pk-win-perm-label", T.groups[group]);
    const choices = el("div", "pk-win-seg");
    choices.setAttribute("role", "radiogroup");
    choices.setAttribute("aria-label", `${modelName}: ${T.groups[group]}`);
    for (const level of LEVELS) {
      const choice = el("button", "pk-win-seg-btn", T.levels[level]);
      choice.type = "button";
      choice.setAttribute("role", "radio");
      choice.setAttribute("aria-checked", String(current === level));
      choice.disabled = state?.kind === "pending";
      choice.addEventListener("click", () => ask(modelId, group, level));
      keyed.set(`${key}:${level}`, choice);
      choices.append(choice);
    }
    node.append(label, choices);
    if (state?.kind === "waiting") node.append(el("span", "pk-win-perm-note", T.waiting));
    else if (state?.kind === "failed") node.append(el("span", "pk-win-perm-note pk-win-perm-error", state.reason));
    else if (current === null) node.append(el("span", "pk-win-perm-note", T.firstTime));
    return node;
  }

  /**
   * Rebuilds the page. Focus goes back to the control that had it; to the clicked
   * button (`focusKey`) only if focus is on nothing, or in that row, so a user who
   * moved on is left where they are.
   */
  function draw(focusKey?: string): void {
    const active = (document as { activeElement?: Element | null }).activeElement ?? null;
    let had: string | null = null;
    if (active) for (const [k, v] of keyed) if (v === active) had = k;
    const rowKey = focusKey?.slice(0, focusKey.lastIndexOf(":"));
    let key: string | null = null;
    if (had) key = rowKey && had.startsWith(`${rowKey}:`) ? (focusKey ?? had) : had;
    else if (focusKey && (!active || active === document.body)) key = focusKey;
    keyed.clear();
    const models = host.snapshot().models;
    if (models.length === 0) {
      root.replaceChildren(el("p", "pk-win-empty", T.none));
      return;
    }
    root.replaceChildren(
      ...models.map((model) => {
        const block = el("section", "pk-win-block");
        block.append(el("h2", "pk-win-block-title", model.name), ...GROUPS.map((group) => row(model.id, model.name, group)));
        return block;
      }),
    );
    if (key) keyed.get(key)?.focus();
  }
  draw();

  return {
    update(change: Partial<Snapshot>): void {
      if (change.permissions !== undefined) {
        // A note ends for the rows whose level is not the one it was asked from.
        for (const [key, state] of [...states]) {
          if (state.kind !== "waiting") continue;
          const at = key.lastIndexOf(":");
          if (levelOf(key.slice(0, at), key.slice(at + 1) as PermissionGroup) !== state.from) forget(key);
        }
      }
      if (change.models !== undefined || change.permissions !== undefined) draw();
    },
  };
}

export const permissionsPage: WindowPage = { id: "permissions", label: T.label, group: "ai", mount };
