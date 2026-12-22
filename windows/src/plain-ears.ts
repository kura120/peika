// The Plain theme's source of who has the microphone: the voice's status
// (Rust's `voice-status`) and dictation's events. It opens nothing.

import { Bridge, onEvent, type DictationEvent, type VoiceStatus } from "./core/bridge";
import { t } from "./i18n/i18n";

export interface EarsSource {
  readonly on: <T>(name: string, handler: (payload: T) => void) => Promise<() => unknown>;
  readonly status: () => Promise<VoiceStatus | null | undefined>;
}

export function plainEars(source: EarsSource = { on: onEvent, status: () => Bridge.voiceStatus() }) {
  let status: VoiceStatus | null = null;
  const dictations = new Set<number>();
  const facts = () => ({ mic: status === null ? null : status === "listening" ? ("open" as const) : ("closed" as const), dictating: dictations.size > 0 });

  // The host's EarsPort (host/port.ts), checked where boot-plain.ts hands it over.
  const port = {
    now: facts,
    follow(handler: () => void) {
      let gone = false;
      const offs: (() => unknown)[] = [];
      let was = JSON.stringify(facts());
      const tell = (): void => {
        const next = JSON.stringify(facts());
        if (gone || next === was) return;
        was = next;
        handler();
      };
      const keep = (off: () => unknown): void => {
        if (gone) void off();
        else offs.push(off);
      };
      void (async () => {
        let heard = false;
        keep(
          await source.on<VoiceStatus>("voice-status", (next) => {
            heard = true;
            status = next;
            tell();
          }),
        );
        keep(
          await source.on<DictationEvent>("dictation", (said) => {
            if (said.phase === "level" || said.phase === "partial") dictations.add(said.id);
            else dictations.delete(said.id);
            tell();
          }),
        );
        const now = await source.status();
        // An event that came meanwhile is newer.
        if (!heard) status = now ?? null;
        tell();
      })().catch(() => undefined);
      return () => {
        gone = true;
        for (const off of offs.splice(0)) void off();
      };
    },
    words: () => ({
      listening: t("Listening to the microphone"),
      dictating: t("Dictation: writing down what you say"),
      voiceStop: t("Turn the voice off to stop this."),
      dictationStop: t("This is dictation. Finish or cancel it on its pill."),
      alreadyOff: t("The voice is already off."),
    }),
  };
  return { port };
}
