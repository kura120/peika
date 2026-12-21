// Which start the island's page loads: Classic (the island and the cloud) or
// Plain (Peika glass). One of them only, so the page holds the code of the
// theme in use and nothing of the other. If Plain cannot start, the page
// clears itself, tells Rust once, and loads Classic for this run.

export interface BootTheme {
  readonly theme?: string;
  readonly breakTheme?: boolean;
}

export interface StartParts<Boot extends BootTheme> {
  /** This run's boot info; null when the app did not answer (then Classic). */
  boot(): Promise<Boot | null>;
  classic(): Promise<{ start(): Promise<void> }>;
  plain(): Promise<{ start(boot: Boot): Promise<void> }>;
  /** Takes away what a failed Plain start left in the page. */
  clear(): void;
  /** Tells Rust the Plain start failed (theme_failed). */
  failed(): Promise<unknown>;
}

export async function chooseStart<Boot extends BootTheme>(parts: StartParts<Boot>): Promise<"classic" | "plain"> {
  const boot = await parts.boot().catch(() => null);
  if (boot?.theme === "plain") {
    try {
      const plain = await parts.plain();
      await plain.start(boot);
      return "plain";
    } catch (err) {
      console.error("[peika] the plain theme did not start; Classic for this run", err);
      parts.clear();
      void parts.failed().catch(() => undefined);
    }
  }
  const classic = await parts.classic();
  await classic.start();
  return "classic";
}
