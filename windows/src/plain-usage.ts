// The Plain theme's source of plan use: Claude's numbers as Rust keeps them or as
// `/usage` prints them, Codex's answer, each read by core/plan.ts, and the moment
// Home opens.

import { Bridge, onEvent } from "./core/bridge";
import { parseClaudePlan, parseClaudeUsageText, parseCodexPlan, type PlanUsage } from "./core/plan";
import { t } from "./i18n/i18n";

/** What Rust kept, `{ rateLimits, updatedAt }`, as numbers; null when it is not that. */
export function claudeNumbers(saved: unknown): PlanUsage | null {
  if (saved === null || typeof saved !== "object") return null;
  const { rateLimits, updatedAt } = saved as { rateLimits?: unknown; updatedAt?: unknown };
  // Read as of when they arrived: that is what their reset times were checked against.
  return typeof updatedAt === "number" ? parseClaudePlan(rateLimits, updatedAt) : null;
}

/** What Rust got from `/usage`: null when it did not ask, anything without the numbers is a failure. */
export const askedNumbers = (text: string | null, now = Date.now()): ReturnType<typeof parseClaudeUsageText> | "failed" | null =>
  text === null ? null : (parseClaudeUsageText(text, now) ?? "failed");

export const codexNumbers = (result: unknown, now = Date.now()): PlanUsage | null => parseCodexPlan(result, now);

export function plainUsage() {
  let opened = (): void => {};
  return {
    /** The bar says Home opened. */
    homeOpened: (): void => opened(),
    port: {
      claude: async (): Promise<PlanUsage | null> => claudeNumbers(await Bridge.claudePlanUsage()),
      follow: async (handler: (numbers: PlanUsage | null) => void) => {
        const off = await onEvent<unknown>("plan-usage", (saved) => handler(claudeNumbers(saved)));
        return (): void => void off();
      },
      claudeAsk: async () => askedNumbers(await Bridge.claudeUsageAsk()),
      codex: async (): Promise<PlanUsage | null> => codexNumbers(await Bridge.codexPlanUsage()),
      opened: (handler: () => void) => {
        opened = handler;
        return (): void => {
          opened = () => {};
        };
      },
      words: () => ({
        off: t("Turn on plan use in Settings, under Agents."),
        claude: t("Koro has not read your Claude plan usage yet."),
        claudeFailed: t("Koro could not read your plan usage. Check that Claude Code is installed and signed in."),
        codex: t("Codex has not said how much of its plan is used."),
      }),
    },
  };
}
