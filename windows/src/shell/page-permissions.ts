// The Permissions page: for each model, one row per group with Allow, Ask and
// Never. The page never sets a level itself: a click asks Koro, Koro asks
// the user for a click in its own window, and the selected button follows the
// snapshot. The four always-your-click actions are not here, so no control can
// set them to Allow.

import type { PermissionGroup, PermissionLevel, Snapshot, ThemeHost } from "../contract/index";
import { createAskTracker, focusAfterRebuild } from "./ask-state";
import { data } from "./closed";
import { h } from "./dom";
import type { Disposer } from "./dispose";
import type { PageView, WindowPage } from "./window";
import type { Words } from "./words";
import { WINDOW_TEXT } from "./window-text";

/** The English words: the page names itself with them, the window translates the name. */
const ENGLISH = WINDOW_TEXT.permissions;

/** The fixed order of the rows. */
const GROUPS: readonly PermissionGroup[] = ["see-screen", "type-and-click", "read-memory", "your-folders"];
const LEVELS: readonly PermissionLevel[] = ["allow", "ask", "never"];

function mount(parent: HTMLElement, host: ThemeHost, own: Disposer, words: Words["window"]): PageView {
  const T = words.permissions;
  const keyed = new Map<string, HTMLElement>();
  const root = h("div", "pk-win-perms");
  parent.append(h("p", "pk-win-note pk-win-note-top", T.always), root);

  const levelOf = (modelId: string, group: PermissionGroup): PermissionLevel | null =>
    host.snapshot().permissions.find((row) => row.modelId === modelId && row.group === group)?.level ?? null;

  const tracker = createAskTracker<PermissionLevel | null>((request) => host.ask(request), own, T.failed, (focusKey) => draw(focusKey));
  const ask = (modelId: string, group: PermissionGroup, level: PermissionLevel): void => {
    const key = `${modelId}:${group}`;
    tracker.start(key, levelOf(modelId, group), { type: "set-permission", modelId, group, level }, `${key}:${level}`);
  };

  function row(modelId: string, modelName: string, group: PermissionGroup): HTMLElement {
    const key = `${modelId}:${group}`;
    const state = tracker.get(key);
    const current = levelOf(modelId, group);
    const node = h("div", "pk-win-perm");
    const label = h("span", "pk-win-perm-label", T.groups[group]);
    const choices = h("div", "pk-win-seg");
    choices.setAttribute("role", "radiogroup");
    choices.setAttribute("aria-label", `${modelName}: ${T.groups[group]}`);
    for (const level of LEVELS) {
      const choice = h("button", "pk-win-seg-btn", T.levels[level]);
      choice.type = "button";
      choice.setAttribute("role", "radio");
      choice.setAttribute("aria-checked", String(current === level));
      choice.disabled = state?.kind === "pending";
      choice.addEventListener("click", () => ask(modelId, group, level));
      keyed.set(`${key}:${level}`, choice);
      choices.append(choice);
    }
    node.append(label, choices);
    if (state?.kind === "waiting") node.append(h("span", "pk-win-perm-note", T.waiting));
    else if (state?.kind === "failed") node.append(data("span", "pk-win-perm-note pk-win-perm-error", state.reason));
    else if (current === null) node.append(h("span", "pk-win-perm-note", T.firstTime));
    return node;
  }

  /** Rebuilds the page; focus goes back as `focusAfterRebuild` says. */
  function draw(focusKey?: string): void {
    const key = focusAfterRebuild(keyed, focusKey);
    keyed.clear();
    const models = host.snapshot().models;
    if (models.length === 0) {
      root.replaceChildren(h("p", "pk-win-empty", T.none));
      return;
    }
    root.replaceChildren(
      ...models.map((model) => {
        const block = h("section", "pk-win-block");
        block.append(data("h2", "pk-win-block-title", model.name), ...GROUPS.map((group) => row(model.id, model.name, group)));
        return block;
      }),
    );
    if (key) keyed.get(key)?.focus();
  }
  draw();

  return {
    update(change: Partial<Snapshot>): void {
      // A note ends for the rows whose level is not the one it was asked from.
      if (change.permissions !== undefined) {
        tracker.settle((key) => {
          const at = key.lastIndexOf(":");
          return levelOf(key.slice(0, at), key.slice(at + 1) as PermissionGroup);
        });
      }
      if (change.models !== undefined || change.permissions !== undefined) draw();
    },
  };
}

export const permissionsPage: WindowPage = { id: "permissions", label: ENGLISH.label, group: "ai", mount };
