// The real port: Peika's own commands and events, through the page's bridge.
// Both commands refuse a window that is not a shell, and say so by giving null.

import { Bridge, onEvent } from "../core/bridge";
import type { HostPort } from "./port";

export const realPort = (): HostPort => ({
  sessions: () => Bridge.kernelSessions(),
  requests: () => Bridge.kernelRequests(),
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
