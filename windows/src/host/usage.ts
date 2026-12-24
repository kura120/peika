// Plan use: how much of the Claude and Codex plans is used, each while its switch
// in Settings is on. Both are asked through their own CLI (plan_usage.rs,
// codex_plan.rs) only when Home opens, never on a timer, at most once at a time:
// Claude not again within five minutes, Codex within one. Claude's numbers also
// come from Claude Code's status line, kept by Rust, and are followed; the newer
// of the two wins.

import { MAX_NAME, live, ours, unavailable, type UsageMeter, type UsageState } from "../contract/index";
import { deepFreeze } from "./freeze";
import type { PlanNumbers, PlanWords, PlanWindowNumbers, UsagePort } from "./port";

export interface HostUsage {
  state(): UsageState;
  settingsChanged(settings: unknown): void;
  dispose(): void;
}

/** How long a Codex answer stays good before it is asked again. */
const CODEX_STALE_MS = 60_000;
/** The same for Claude's. */
const CLAUDE_STALE_MS = 5 * 60_000;
const ENGLISH: PlanWords = {
  off: "Turn on plan use in Settings, under Agents.",
  claude: "Koro has not read your Claude plan usage yet.",
  claudeFailed: "Koro could not read your plan usage. Check that Claude Code is installed and signed in.",
  codex: "Codex has not said how much of its plan is used.",
};

/** A plan's meters; a window whose reset time has passed reads 0. */
export function metersOf(id: string, name: string, numbers: PlanNumbers | null, now: number): UsageMeter[] {
  const meter = (window: "five-hours" | "week", words: string, one: PlanWindowNumbers | undefined): UsageMeter[] => {
    if (one === undefined) return [];
    const over = one.resetsAt !== null && one.resetsAt <= now;
    return [
      {
        id: `${id}-${window}`,
        label: ours(`${name}, ${words}`.slice(0, MAX_NAME)),
        of: { id, name: ours(name) },
        window,
        usedPercent: over ? 0 : Math.round(Math.max(0, Math.min(100, one.usedPct))),
        resetsAt: over ? null : one.resetsAt,
      },
    ];
  };
  return [...meter("five-hours", "five hours", numbers?.fiveHour), ...meter("week", "week", numbers?.sevenDay)];
}

const switches = (settings: unknown): { claude: boolean; codex: boolean } => {
  const box = settings !== null && typeof settings === "object" ? (settings as { showPlanInNotch?: unknown; showCodexPlanInNotch?: unknown }) : {};
  return { claude: box.showPlanInNotch === true, codex: box.showCodexPlanInNotch === true };
};

export function hostUsage(port: UsagePort, now: () => number, tell: (usage: UsageState) => void): HostUsage {
  let on = { claude: false, codex: false };
  let claude: PlanNumbers | null = null;
  let codex: PlanNumbers | null = null;
  /** When Codex was last asked; and whether an answer is still to come. */
  let asked: number | null = null;
  let asking = false;
  /** The same for Claude, and whether its last answer was a failure. */
  let claudeAsked: number | null = null;
  let claudeAsking = false;
  let claudeFailed = false;
  /** Count each time a switch is turned, so a late answer from before is dropped. */
  let claudeRound = 0;
  let codexRound = 0;
  let stopClaude: (() => void) | null = null;
  let disposed = false;
  let told = "";

  const state = (): UsageState => {
    const at = now();
    const meters = [...(on.claude ? metersOf("claude", "Claude", claude, at) : []), ...(on.codex ? metersOf("codex", "Codex", codex, at) : [])];
    if (meters.length > 0) return deepFreeze({ feed: live, meters });
    const say = port.words?.() ?? ENGLISH;
    const why = on.claude ? (claudeFailed ? say.claudeFailed : say.claude) : on.codex ? say.codex : say.off;
    return deepFreeze({ feed: unavailable(why), meters: [] });
  };
  told = JSON.stringify(state());

  const retell = (): void => {
    if (disposed) return;
    const next = state();
    const key = JSON.stringify(next);
    if (key === told) return;
    told = key;
    tell(next);
  };

  const newer = (value: PlanNumbers): void => {
    if ((value.updatedAt ?? 0) >= (claude?.updatedAt ?? 0)) claude = value;
  };

  const followClaude = (): void => {
    const mine = ++claudeRound;
    let heard = false;
    const take = (value: PlanNumbers | null): void => {
      if (mine !== claudeRound || disposed || value === null) return;
      newer(value);
      retell();
    };
    void port
      .follow((value) => {
        heard = true;
        take(value);
      })
      .then(
        (stop) => {
          if (mine !== claudeRound || disposed) return stop();
          stopClaude = stop;
          // Read after listening, so nothing between the two is missed; an event is newer than it.
          void port.claude().then(
            (value) => {
              if (!heard) take(value);
            },
            () => undefined,
          );
        },
        () => undefined,
      );
  };

  const leaveClaude = (): void => {
    claudeRound++;
    stopClaude?.();
    stopClaude = null;
  };

  const askClaude = (): void => {
    const at = now();
    if (!on.claude || claudeAsking || (claudeAsked !== null && at - claudeAsked < CLAUDE_STALE_MS)) return;
    claudeAsking = true;
    claudeAsked = at;
    const mine = claudeRound;
    void port
      .claudeAsk()
      .catch(() => "failed" as const)
      .then((value) => {
        claudeAsking = false;
        if (mine !== claudeRound || disposed) return;
        // Not asked: the next opening may try again.
        if (value === null) claudeAsked = null;
        claudeFailed = value === "failed";
        // No answer keeps the last numbers.
        if (value !== null && value !== "failed") newer(value);
        retell();
      });
  };

  const askCodex = (): void => {
    const at = now();
    if (!on.codex || asking || (asked !== null && at - asked < CODEX_STALE_MS)) return;
    asking = true;
    asked = at;
    const mine = codexRound;
    void port
      .codex()
      .catch(() => null)
      .then((value) => {
        asking = false;
        if (mine !== codexRound || disposed) return;
        // No answer keeps the last numbers.
        codex = value ?? codex;
        retell();
      });
  };

  const stopOpened = port.opened(() => {
    if (disposed) return;
    // A window may have reset since it was last told.
    retell();
    askClaude();
    askCodex();
  });

  return {
    state,
    settingsChanged(settings) {
      if (disposed) return;
      const next = switches(settings);
      if (next.claude !== on.claude) {
        claudeAsked = null;
        claudeFailed = false;
        if (next.claude) followClaude();
        else leaveClaude();
      }
      if (next.codex !== on.codex) {
        codexRound++;
        codex = null;
        asked = null;
      }
      on = next;
      retell();
    },
    dispose() {
      disposed = true;
      leaveClaude();
      stopOpened();
    },
  };
}
