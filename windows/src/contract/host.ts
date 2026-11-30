// The one thing a theme is given. It reaches nothing else.

import type { Ask, AskResult } from "./asks";
import type { FindResult } from "./island-more";
import type { ThemeStreams } from "./stream";
import type { Snapshot } from "./types";
import type { CONTRACT_VERSION } from "./version";

export interface ThemeHost {
  readonly version: typeof CONTRACT_VERSION;
  /** What the theme is told now. */
  snapshot(): Snapshot;
  /** Calls the listener with the parts that changed. Returns the function that stops listening: whoever subscribes owns it. */
  subscribe(listener: (change: Partial<Snapshot>) => void): () => void;
  ask(ask: Ask): Promise<AskResult>;
  /**
   * Read only. Looks among the apps, files and commands the user may reach, on
   * this computer only; nothing is sent anywhere, stored or logged, and the
   * text is never given to a model. At most `MAX_FOUND` results; the query is
   * cut at `MAX_QUERY`; faster than `MAX_FIND_PER_SECOND` calls is refused.
   * Ids last until the next `find`: a theme never keeps them.
   */
  find(query: string): Promise<FindResult>;
  /** Streams are not state: never in `snapshot()` or `subscribe`. */
  readonly streams: ThemeStreams;
}
