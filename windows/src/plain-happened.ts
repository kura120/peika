// The Plain theme's source of what happened: the session history Rust keeps,
// its change event, the agents' names and the card's sentences.

import { Bridge, onEvent } from "./core/bridge";
import { PILL_CATALOG, sessionSubtitle } from "./core/pills";
import { t } from "./i18n/i18n";

/** The name a session goes by: "Claude Code" rather than its pill's "VS Code". Null for one this build does not know. */
function agentName(id: string): string | null {
  const pill = PILL_CATALOG.find((p) => p.id === id);
  if (pill === undefined) return null;
  const subtitle = sessionSubtitle(id);
  return subtitle === "Agent" ? pill.name : subtitle;
}

export function plainHappened() {
  let opened = (): void => {};
  return {
    /** The bar says Home opened. */
    homeOpened: (): void => opened(),
    port: {
      read: async (since: number) => (await Bridge.recapHistory(since)) ?? null,
      follow: async (handler: () => void) => {
        const off = await onEvent<unknown>("recap-changed", () => handler());
        return (): void => void off();
      },
      opened: (handler: () => void) => {
        opened = handler;
        return (): void => {
          opened = () => {};
        };
      },
      agentName,
      words: () => ({
        off: t("Session history is off. Turn it on in Settings, under Agents."),
        unread: t("Koro cannot list what happened yet."),
        done: t("{agent} finished work."),
        doneIn: t("{agent} finished work in {project}."),
        doneDetails: t("{agent} finished work ({details})."),
        doneInDetails: t("{agent} finished work in {project} ({details})."),
        files: t("files changed: {n}"),
        commands: t("commands run: {n}"),
        approved: t("You approved a request from {agent}."),
        denied: t("You denied a request from {agent}."),
        agent: t("An agent"),
        you: t("You"),
        undo: t("Koro cannot undo this from here."),
      }),
    },
  };
}
