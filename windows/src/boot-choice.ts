// The island's page start: the Plain theme (Koro glass), the only one. If it
// cannot start, the page clears what it left, tells Rust once, and shows one
// line with Try again (a reload), never a half-drawn bar. The original island
// that used to stand in is gone; it is at the tag `classic-last`.

export interface BootTheme {
  readonly theme?: string;
  readonly breakTheme?: boolean;
}

export interface StartParts<Boot extends BootTheme> {
  /** This run's boot info; null when the app did not answer. */
  boot(): Promise<Boot | null>;
  plain(): Promise<{ start(boot: Boot): Promise<void> }>;
  /** Takes away what a failed start left in the page. */
  clear(): void;
  /** Tells Rust the start failed (theme_failed). */
  failed(): Promise<unknown>;
  /** Shows that Koro could not start, with a way to try again. */
  showFailed(): void;
}

export async function chooseStart<Boot extends BootTheme>(parts: StartParts<Boot>): Promise<"plain" | "failed"> {
  try {
    const boot = await parts.boot().catch(() => null);
    if (boot === null) throw new Error("the app did not answer the boot");
    const plain = await parts.plain();
    await plain.start(boot);
    return "plain";
  } catch (err) {
    console.error("[peika] Koro could not start", err);
    parts.clear();
    void parts.failed().catch(() => undefined);
    parts.showFailed();
    return "failed";
  }
}
