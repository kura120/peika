// The real port: Peika's own commands and events, through the page's bridge.
// Both commands refuse a window that is not a shell, and say so by giving null.

import { Bridge, onEvent, type BootInfo } from "../core/bridge";
import type { HostPort, SettingsChange } from "./port";

type Settings = BootInfo["settings"];

const readSettings = async (): Promise<Settings | null> => (await Bridge.boot())?.settings ?? null;

/** The settings with a change in them, nothing else touched. */
export const withChange = (settings: Settings, change: SettingsChange): Settings => ({
  ...settings,
  ...(change.plain ? { plain: { ...settings.plain, ...change.plain, bar: { ...settings.plain.bar, ...change.plain.bar } } } : {}),
  ...(change.voiceOff ? { voice: { ...settings.voice, enabled: false } } : {}),
});

export const realPort = (): HostPort => ({
  sessions: () => Bridge.kernelSessions(),
  requests: () => Bridge.kernelRequests(),
  settings: {
    read: readSettings,
    // Read again just before: Peika's window may have changed another setting since.
    save: async (change) => {
      const now = await readSettings();
      if (now !== null) await Bridge.saveSettings(withChange(now, change));
    },
  },
  follow: async (event, handler) => {
    const off: () => unknown = await onEvent<unknown>(event, handler);
    return () => {
      try {
        // Stopping is async in Tauri; a failure to stop is not worth a crash.
        void Promise.resolve(off()).catch(() => {});
      } catch {
        // Already stopped.
      }
    };
  },
});
