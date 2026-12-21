// The Plain theme's side of voice (voice/ports.ts): the runtime runs in this
// page as in Classic's, and what it shows, asks and tells goes to the host
// (host/port.ts `VoicePort`), which the theme draws. What voice opens is the
// bar's own: Home, Chats, the user's windows.
//
// The microphone is Rust's. Talk is the user's click or key, and asks Rust to
// listen only when the voice is on and works; else it opens Peika's window on
// Voice. A request is answered in its own window: voice reads it out from here,
// and neither allows nor declines it. Nothing is timed but the few seconds a
// "nothing heard" stays.

import type { ThemeHost } from "./contract/index";
import { Bridge, onEvent, type VoiceStatus } from "./core/bridge";
import { SPOTIFY_ID, Spotify, type SpotifyState } from "./core/spotify";
import { State, type Settings } from "./core/state";
import type { VoicePort, VoiceReport } from "./host/index";
import { t } from "./i18n/i18n";
import type { BarHandle } from "./shell/bar";
import type { ChatsOpts } from "./shell/chats";
import { registerVoiceHandlers, stopSpeaking } from "./voice/listen";
import type { AskPorts, ShowPorts, TellPorts, VoiceNow } from "./voice/ports";
import type { Ask, Answer } from "./voice/result";
import { VoiceRuntime } from "./voice/runtime";

/** How long "nothing heard" stays when nobody tries again. */
export const MISS_MS = 6000;

export interface PlainVoiceDeps {
  readonly host: () => ThemeHost;
  readonly bar: () => BarHandle | null;
  readonly paused: { on: boolean };
  readonly setPaused: (on: boolean) => Promise<void>;
  /** Peika's own window, on Voice. */
  readonly openSettings: () => void;
}

export interface PlainVoice {
  readonly port: VoicePort;
  /** Starts to follow Rust. Once, when the page is up: there is no way back but a new page. */
  start(settings: Settings): Promise<void>;
  settingsChanged(settings: Settings): void;
  /** Talk: the user's own click or key. */
  talk(): void;
  dispose(): void;
}

/** The runtime, and what only this side needs to know of Rust's reports. */
class PlainRuntime extends VoiceRuntime {
  /** What was heard last was no words. */
  missed = false;
  onSpoken: (on: boolean) => void = () => undefined;
  onSaying: (level: number) => void = () => undefined;
  onFinal: (text: string) => void = () => undefined;

  override voiceHeard(text: string, final: boolean, sure?: readonly number[]): void {
    if (final) this.onFinal(text);
    super.voiceHeard(text, final, sure);
  }
  override voiceMissed(): undefined {
    this.missed = true;
    super.voiceMissed();
    this.missed = false;
  }
  override voiceSpoken(ms: number | null): void {
    super.voiceSpoken(ms);
    this.onSpoken(ms !== null);
  }
  voiceSaying(level: number): void {
    this.onSaying(level);
  }
}

const WHY: Readonly<Partial<Record<VoiceStatus, string>>> = {
  off: "The voice is off.",
  paused: "The microphone is closed while Peika is paused, the screen is locked or the battery saver is on.",
  noRecogniser: "Windows has no English speech recogniser here.",
  microphone: "There is no microphone, or Windows does not let Peika use it.",
  noEngine: "The speech engine is not installed.",
  unsupported: "The voice does not work on this system yet.",
  error: "The voice did not work.",
  failed: "The voice stopped and could not be started again.",
};

type Turn = { id: string; said: string; steps: { id: string; label: string; state: "working" | "done" | "failed" }[]; answer: string | null };

export function plainVoice(deps: PlainVoiceDeps): PlainVoice {
  let runtime: PlainRuntime | null = null;
  let status: VoiceStatus | null = null;
  let face: "listening" | "result" | null = null;
  let now: VoiceNow = { text: "", question: "" };
  let final = "";
  let turn: Turn | null = null;
  let turns = 0;
  let question: { readonly ask: Ask; readonly id: string; readonly at: number } | null = null;
  let questions = 0;
  let heard: string | null = null;
  let speaking = false;
  let gone = false;
  let missTimer: ReturnType<typeof setTimeout> | null = null;
  /** What Chats opens on when the turn ends; `draft` is a message voice wrote, unsent. */
  let chats: ChatsOpts | null = null;
  const followers = new Set<() => void>();
  const levels = new Set<(level: number, who: "you" | "peika") => void>();
  const stops: (() => unknown)[] = [];

  const snap = () => deps.host().snapshot();
  const ask = (request: Parameters<ThemeHost["ask"]>[0]): void => void deps.host().ask(request).catch(() => undefined);

  // ------------------------------------------------------------- the report
  const idle = (): VoiceReport["state"] => (status === null || status === "off" ? "stopped" : status === "paused" ? "muted" : status === "listening" || status === "shortcut" ? "ready" : "error");
  const answers = (of: Ask): { label: string; hint: string }[] =>
    of.kind === "choice" ? of.options.map((one) => ({ label: one.label, hint: one.hint ?? "" })) : of.kind === "yes_no" ? [{ label: of.yes || t("Yes"), hint: "" }, { label: of.no || t("No"), hint: "" }] : [];
  const report = (): VoiceReport => {
    const state = face === "listening" ? (now.thinking && question === null ? "thinking" : "listening") : speaking ? "speaking" : idle();
    const text = question?.ask.kind === "text" ? now.text || (now.draft ?? "") : now.text;
    return {
      state,
      reason: face === null && !speaking && state !== "ready" ? (WHY[status ?? "off"] ?? null) : null,
      words: face === "listening" && text !== "" ? { text, final: now.thinking === true || text === final } : null,
      heard,
      question: question === null ? null : { id: question.id, text: question.ask.question, choices: answers(question.ask), freeText: question.ask.kind === "text", at: question.at },
      turn: turn === null ? null : { ...turn, steps: turn.steps.map((step) => ({ ...step })) },
    };
  };
  const publish = (): void => {
    for (const follower of [...followers]) follower();
  };
  const forgetMiss = (): void => {
    if (missTimer !== null) clearTimeout(missTimer);
    missTimer = null;
    heard = null;
  };

  // --------------------------------------------------------------- the turn
  const begin = (said: string): Turn => (turn = { id: `voice-${++turns}`, said, steps: [], answer: null });
  const lastStep = (state: "done" | "failed"): void => {
    const last = turn?.steps.at(-1);
    if (last?.state === "working") last.state = state;
  };
  const step = (label: string): void => {
    if (turn === null || turn.steps.at(-1)?.label === label) return;
    lastStep("done");
    turn.steps.push({ id: `s${turn.steps.length + 1}`, label, state: "working" });
  };
  const finish = (message: string, failed: boolean): void => {
    const text = message.trim();
    if (text === "") {
      turn = null;
      return;
    }
    const over = turn ?? begin(now.text);
    lastStep(failed ? "failed" : "done");
    if (failed && !over.steps.some((one) => one.state === "failed")) over.steps.push({ id: `s${over.steps.length + 1}`, label: text, state: "failed" });
    over.answer = text;
  };
  /** Voice's view is left: what was not answered is not shown any more. */
  const leave = (): void => {
    if (face === null) return;
    face = null;
    question = null;
    chats = null;
    if (turn !== null && turn.answer === null) turn = null;
    runtime?.left();
    publish();
  };

  const hush = (): void => {
    if (!speaking) return;
    stopSpeaking();
    speaking = false;
    publish();
  };

  // --------------------------------------------------------------- the ports
  const show: ShowPorts = {
    listening: () => face !== null,
    face: () => face,
    wake() {
      forgetMiss();
      speaking = false;
      turn = null;
      face = "listening";
    },
    listen() {
      forgetMiss();
      speaking = false;
      turn = null;
      face = "listening";
    },
    result(result) {
      face = "result";
      question = null;
      if (runtime?.missed) {
        turn = null;
        heard = result.message;
        missTimer = setTimeout(() => {
          forgetMiss();
          publish();
        }, MISS_MS);
      } else finish(result.message, result.outcome === "failure");
      publish();
    },
    close: leave,
    // The bar is always there; hidden for an hour, voice's box still comes up.
    peek: () => undefined,
    place: () => {
      const view = deps.bar()?.at() ?? "rest";
      return { view, open: view !== "rest" };
    },
    resume: () => "home",
    // The wardrobe and the weekly recap are Classic's.
    placeOf: (name) => (name === "chat" ? "chats" : name === "overview" ? "home" : null),
    nameOf: (place) => (place === "chats" ? "chat" : place === "home" || place === "rest" ? "overview" : place),
    free: () => !deps.paused.on,
    view(place) {
      const wanted = chats;
      leave();
      const bar = deps.bar();
      if (place === "home") bar?.openHome();
      else if (place === "chats") bar?.openChats(wanted ?? {});
      // "request": its own window is on screen already.
    },
    waiting: () => (snap().requests.length > 0 ? "request" : null),
    webAnswer(_query, results, text) {
      const sources = results.filter((one) => /^https?:\/\//i.test(one.url)).slice(0, 4);
      finish(`${text}${sources.map((one) => `\n- [${one.title.replace(/[[\]\n]/g, " ").trim() || one.url}](${one.url})`).join("").replace(/^\n/, "\n\n")}`, false);
      leave();
    },
    screen: (place) => ({ view: show.nameOf(place), subjects: [] }),
  };

  const busyChat = () => snap().chats.items.find((one) => one.busy);
  const draft = (): string => chats?.fresh?.draft ?? (chats === null ? (deps.bar()?.draft.read()?.text ?? "") : "");
  const asks: AskPorts = {
    sessions: () => snap().sessions.map((one) => ({ id: one.id, name: one.title || one.agent.name, state: one.state, doing: (one.detail ?? "").slice(0, 120) })),
    openSession(id) {
      if (!snap().sessions.some((one) => one.id === id)) return false;
      ask({ type: "open-session", id });
      return true;
    },
    sessionOutput(id, lines) {
      const steps = snap().details.items.find((one) => one.sessionId === id)?.steps.map((one) => one.label.text) ?? [];
      const doing = snap().sessions.find((one) => one.id === id)?.detail;
      return [...steps, ...(doing === undefined ? [] : [doing])].slice(-Math.max(1, lines));
    },
    // Services are not in this theme yet.
    services: () => [],
    serviceInfo: () => [],
    permission() {
      const one = snap().requests.find((request) => request.risk !== "ask");
      return one === undefined ? null : { agent: one.from, request: one.summary };
    },
    agentQuestion: () => null,
    declinePermission: () => false,
    answerAgentQuestion: () => false,
    paused: () => deps.paused.on,
    chat: () => ({ busy: busyChat() !== undefined, draft: draft(), conversationId: chats?.chat ?? null, messages: 0 }),
    prefillChat(message) {
      chats = { fresh: { draft: message } };
      return true;
    },
    sendChat() {
      const text = draft().trim();
      if (text === "" || busyChat() !== undefined) return false;
      const written = chats === null ? (deps.bar()?.draft.read() ?? null) : null;
      // Rust shows the words and waits for the user's click (kernel/chat_host.rs).
      const sending = deps.host().ask(written === null ? { type: "send-words", text, to: { kind: "peika" } } : { type: "send-chat", id: written.chat, text });
      chats = null;
      // One that did not go stays in its box.
      void sending.then(
        (result) => {
          const bar = deps.bar();
          if (result.ok && written !== null && bar?.draft.read()?.text === written.text) bar.draft.clear();
        },
        () => undefined,
      );
      return true;
    },
    stopChat() {
      const one = busyChat();
      if (one === undefined) return false;
      ask({ type: "stop-chat", id: one.id });
      return true;
    },
    newChat() {
      chats = { fresh: {} };
      return true;
    },
    async openChat(id) {
      if (!snap().chats.items.some((one) => one.id === id)) return false;
      chats = { chat: id };
      return true;
    },
    desktop: () => ({ supported: false, controller: { phase: "away", flyOutOrHome: async () => undefined, flyHome: async () => undefined } }),
  };

  const tell: TellPorts = {
    now(voice) {
      now = voice;
      if (!voice.thinking) return;
      if (turn === null || turn.answer !== null || (voice.text !== "" && voice.text !== turn.said)) begin(voice.text);
      step(voice.working ?? t("Thinking…"));
    },
    draw: publish,
    following: () => undefined,
    ears: () => undefined,
    words: () => undefined,
    level(level) {
      for (const listener of [...levels]) listener(level, "you");
    },
    asked(up) {
      question = up && now.ask ? { ask: now.ask, id: `voice-q-${++questions}`, at: Date.now() } : null;
      publish();
    },
    // Saved through Rust, which tells every window: the host follows that.
    settingsChanged: () => runtime?.settingsChanged(),
    paused: (on) => void deps.setPaused(on),
    outfit: () => undefined,
  };

  const statusIs = (next: VoiceStatus | null): void => {
    if (next === null || next === status) return;
    status = next;
    publish();
  };
  const take = (settings: Settings): void => {
    State.settings = { ...State.settings, ...settings };
    State.loadIntegrationTasks();
  };
  const answerOf = (given: { readonly at: number } | { readonly text: string }): Answer | null => {
    const asked = question?.ask;
    if (asked === undefined) return null;
    if ("text" in given) {
      if (asked.kind !== "text") return null;
      // A long one is shown from its end (host/voice.ts): the whole of it is the answer.
      const whole = (now.text || (now.draft ?? "")).trim();
      return { kind: "text", value: given.text.startsWith("…") && whole.endsWith(given.text.slice(1)) ? whole : given.text };
    }
    if (asked.kind === "yes_no") return { kind: "yes_no", yes: given.at === 0 };
    const option = asked.kind === "choice" ? asked.options[given.at] : undefined;
    return option === undefined ? null : { kind: "choice", id: option.id };
  };

  return {
    port: {
      now: report,
      follow(handler) {
        followers.add(handler);
        return () => followers.delete(handler);
      },
      level(handler) {
        levels.add(handler);
        return () => levels.delete(handler);
      },
      stop() {
        hush();
        leave();
      },
      hush,
      answer(given) {
        const answer = answerOf(given);
        if (answer !== null) runtime?.answer(answer);
      },
    },
    async start(settings) {
      if (runtime !== null) return;
      take(settings);
      runtime = new PlainRuntime({ show, ask: asks, tell });
      runtime.onFinal = (text) => {
        final = text;
      };
      runtime.onSpoken = (on) => {
        if (speaking === on) return;
        speaking = on;
        publish();
      };
      runtime.onSaying = (level) => {
        for (const listener of [...levels]) listener(level, "peika");
      };
      stops.push(
        await onEvent<VoiceStatus>("voice-status", statusIs),
        await onEvent<SpotifyState>("spotify", (state) => {
          Spotify.state = state;
        }),
      );
      statusIs(await Bridge.voiceStatus());
      if (State.settings.activeIntegrations.includes(SPOTIFY_ID)) {
        const state = await Bridge.spotifyRefresh();
        if (state) Spotify.state = state;
      }
      // Last: from here the voice's events are this page's, and there is no giving them back (a start that failed goes to Classic).
      if (gone) return;
      registerVoiceHandlers(runtime);
      runtime.settingsChanged();
    },
    settingsChanged(settings) {
      take(settings);
      runtime?.settingsChanged();
    },
    talk() {
      if (status === "listening" || status === "shortcut") void Bridge.voiceTalk();
      else deps.openSettings();
    },
    dispose() {
      gone = true;
      // What runs is dropped, and Rust is told nobody waits for it.
      leave();
      if (missTimer !== null) clearTimeout(missTimer);
      missTimer = null;
      for (const stop of stops.splice(0)) void Promise.resolve(stop()).catch(() => undefined);
      followers.clear();
      levels.clear();
    },
  };
}
