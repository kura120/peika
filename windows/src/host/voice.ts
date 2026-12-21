// What voice does, as a theme draws it: the areas `voice` and `questions`, its
// turn, and the microphone's level, from the page's voice (port.ts
// `VoicePort`); and the asks about them. Nothing here opens the microphone:
// the asks only stop what runs, hush Peika, or answer voice's own question.
// Nothing is timed.

import {
  MAX_ANSWER,
  MAX_CHOICES,
  MAX_LEVEL_PER_SECOND,
  MAX_LINE,
  MAX_NAME,
  MAX_REASON,
  MAX_SAID,
  MAX_STEPS,
  createRateLimit,
  live,
  no,
  ours,
  outside,
  unavailable,
  yes,
  type Ask,
  type AskResult,
  type LevelSample,
  type Snapshot,
  type TurnState,
} from "../contract/index";
import type { VoicePort, VoiceReport } from "./port";

export interface VoiceAreas extends Pick<Snapshot, "voice" | "questions"> {
  /** Null while voice has none. */
  readonly turn: TurnState | null;
}

const NOTHING_OPEN = "Nothing is open to stop.";
const NO_MUTE = "Turn the voice off instead.";
const OPEN: readonly VoiceReport["state"][] = ["listening", "thinking", "speaking"];

/** Cut to `max` units with a "…" where it is cut, never inside a surrogate pair. */
const start = (text: string, max: number): string => {
  const line = text.trim();
  if (line.length <= max) return line;
  const unit = line.charCodeAt(max - 2);
  return `${line.slice(0, unit >= 0xd800 && unit <= 0xdbff ? max - 2 : max - 1)}…`;
};
/** The same, keeping the end. */
const end = (text: string, max: number): string => {
  const line = text.trim();
  if (line.length <= max) return line;
  const tail = line.slice(-(max - 1));
  const unit = tail.charCodeAt(0);
  return `…${unit >= 0xdc00 && unit <= 0xdfff ? tail.slice(1) : tail}`;
};

const choiceId = (at: number): string => `c${at + 1}`;

function turnOf(turn: NonNullable<VoiceReport["turn"]>): TurnState {
  const text = turn.answer;
  const long = text !== null && (text.length > MAX_LINE || text.includes("\n"));
  return {
    feed: live,
    id: turn.id,
    said: { text: outside(end(turn.said, MAX_SAID)), by: "voice" },
    steps: turn.steps.slice(-MAX_STEPS).map((step) => ({ id: step.id, label: ours(start(step.label, MAX_LINE)), state: step.state })),
    goesTo: { kind: "here" },
    // A short answer is the line itself; a longer one stands under it.
    answer: text === null ? null : { line: ours(long ? "Peika" : start(text, MAX_LINE)), text: outside(start(text, MAX_ANSWER)), undo: null, timerId: null },
    stop: text === null ? yes : no("It is done."),
  };
}

/** The areas of one report. */
export function voiceAreas(now: VoiceReport): VoiceAreas {
  const open = OPEN.includes(now.state);
  const { question, words } = now;
  return {
    voice: {
      feed: live,
      state: now.state,
      open,
      words: words === null || words.text.trim() === "" ? null : { text: outside(end(words.text, MAX_SAID)), by: "you", final: words.final },
      reason: now.reason === null ? null : ours(start(now.reason, MAX_REASON)),
      // Rust ends a sentence itself: no pause runs that could be cut short.
      sending: null,
      heard: now.heard === null ? null : ours(start(now.heard, MAX_REASON)),
      interrupt: now.state === "speaking" || now.state === "thinking" ? yes : no("Nothing is being said."),
      stop: open ? yes : no(NOTHING_OPEN),
      mute: no(NO_MUTE),
    },
    questions:
      question === null
        ? { feed: unavailable("Shown in their own window."), questions: [] }
        : {
            feed: live,
            questions: [
              {
                id: question.id,
                from: { kind: "peika", id: null, name: ours("Peika") },
                sessionId: null,
                jobId: null,
                text: outside(start(question.text, MAX_LINE)),
                choices: question.choices.slice(0, MAX_CHOICES).map((one, at) => ({ id: choiceId(at), label: outside(start(one.label, MAX_NAME)), note: one.hint === "" ? null : outside(start(one.hint, MAX_LINE)) })),
                multi: false,
                freeText: question.freeText,
                at: question.at,
                answerHere: yes,
              },
            ],
          },
    turn: now.turn === null ? null : turnOf(now.turn),
  };
}

/**
 * Two things are asked at once at times: by voice, and typed. The one on show
 * is voice's while it runs, else the newer; an answer that another turn came
 * over is not brought back.
 */
export function turnsOf(): { voice(turn: TurnState | null): void; typed(turn: TurnState): void; now(): TurnState | null } {
  let voice: TurnState | null = null;
  let typed: TurnState | null = null;
  /** The answered turn of voice that a typed one came over: told of again, it is still over. */
  let over: string | null = null;
  return {
    voice(turn) {
      if (turn !== null && turn.id === over) return;
      if (turn !== null && typed !== null && typed.answer !== null) typed = { ...typed, id: null, said: null, steps: [], goesTo: null, answer: null };
      voice = turn;
    },
    typed(turn) {
      typed = turn;
      if (turn.id !== null && voice !== null && voice.answer !== null) {
        over = voice.id;
        voice = null;
      }
    },
    now: () => voice ?? typed,
  };
}

export interface HostVoice {
  areas(): VoiceAreas;
  /** An ask about voice, done; null when it is not one. */
  ask(ask: Ask): AskResult | null;
  level(listener: (sample: LevelSample) => void): () => void;
  dispose(): void;
}

export function hostVoice(port: VoicePort, now: () => number, tell: (areas: VoiceAreas) => void): HostVoice {
  let report = port.now();
  let areas = voiceAreas(report);
  const listeners = new Set<(sample: LevelSample) => void>();
  let unlevel: (() => void) | null = null;
  const allowed = createRateLimit(MAX_LEVEL_PER_SECOND, now);

  const send = (level: number, who: "you" | "peika"): void => {
    const sample: LevelSample = { level: Math.round(Math.max(0, Math.min(1, level || 0)) * 100) / 100, who };
    for (const listener of [...listeners]) {
      try {
        listener(sample);
      } catch {
        // A theme's own mistake is not the host's.
      }
    }
  };
  const unfollow = port.follow(() => {
    const was = report.state;
    report = port.now();
    areas = voiceAreas(report);
    // It no longer listens, or speaks: one last zero, so that nothing stays up.
    if (was === "listening" && report.state !== "listening") send(0, "you");
    if (was === "speaking" && report.state !== "speaking") send(0, "peika");
    tell(areas);
  });

  const refuse = (reason: string): AskResult => ({ ok: false, reason });
  const OK: AskResult = { ok: true };
  return {
    areas: () => areas,
    ask(ask) {
      switch (ask.type) {
        case "voice-stop":
          if (!areas.voice.open) return refuse(NOTHING_OPEN);
          port.stop();
          return OK;
        case "voice-interrupt":
          if (report.state === "speaking") port.hush();
          else if (report.state === "thinking") port.stop();
          else return refuse("Nothing is being said.");
          return OK;
        case "stop-turn":
          // A typed one is the chat's (chat.ts).
          if (areas.turn === null || areas.turn.answer !== null) return null;
          port.stop();
          return OK;
        case "voice-send":
          return refuse("Nothing is waiting to be sent.");
        case "voice-mute":
          return refuse(NO_MUTE);
        case "answer-question": {
          const question = areas.questions.questions.find((one) => one.id === ask.id);
          if (question === undefined) return null;
          if (question.freeText) {
            const text = (ask.text ?? "").trim();
            if (text === "" || ask.choiceIds.length > 0) return refuse("This question takes words.");
            port.answer({ text });
            return OK;
          }
          const at = question.choices.findIndex((one) => one.id === ask.choiceIds[0]);
          if (at < 0 || ask.choiceIds.length !== 1 || ask.text !== undefined) return refuse("Choose one of the answers.");
          port.answer({ at });
          return OK;
        }
        default:
          return null;
      }
    },
    level(listener) {
      listeners.add(listener);
      // Followed only while someone listens; sent only while the voice does.
      unlevel ??= port.level((level, who) => {
        if (report.state === (who === "peika" ? "speaking" : "listening") && allowed()) send(level, who);
      });
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        unlevel?.();
        unlevel = null;
      };
    },
    dispose() {
      unfollow();
      unlevel?.();
      unlevel = null;
      listeners.clear();
    },
  };
}
