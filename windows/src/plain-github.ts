// The Plain theme's source for Home's Today card: what the GitHub integration
// last read (Rust's `github_today`), its updates, and the card's words. It
// holds no token and calls GitHub only through the integration's own refresh.

import { Bridge, onEvent } from "./core/bridge";
import { t } from "./i18n/i18n";

export function plainGithub() {
  let opened = (): void => {};
  return {
    /** The bar says Home opened. */
    homeOpened: (): void => opened(),
    // The host's GithubPort (host/port.ts), checked where boot-plain.ts hands it over.
    port: {
      read: async () => (await Bridge.githubToday()) ?? null,
      follow: async (handler: (failed: boolean) => void) => {
        const off = await onEvent<{ id?: unknown; error?: unknown }>("integration", (update) => {
          if (update?.id === "integration_github") handler(typeof update.error === "string");
        });
        return (): void => void off();
      },
      opened: (handler: () => void) => {
        opened = handler;
        return (): void => {
          opened = () => {};
        };
      },
      refresh: () => void Bridge.githubRefresh("pulse"),
      open: async (url: string) => void (await Bridge.openUrl(url)),
      words: () => ({
        review: t("{repo} · review requested"),
        failed: t("{repo} · checks failed"),
        running: t("{repo} · checks running"),
        open: t("Open"),
        off: t("GitHub is off. Turn it on in Settings, under Integrations."),
        disconnected: t("GitHub is not connected. Add a token in Settings, under Integrations."),
        unread: t("Koro could not read GitHub. Check the token in Settings, under Integrations."),
        waiting: t("Koro has not heard from GitHub yet."),
      }),
    },
  };
}
