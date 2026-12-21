// Voice, on its own: the abilities and their registry, the turns that work out
// what a sentence means (voice/turn.ts), and the life of a command from the
// wake phrase to its result. It draws nothing and knows no theme: what it
// needs of the page comes through three small ports (voice/ports.ts). Rust's
// reports reach it through voice/listen.ts.

import { Bridge } from "../core/bridge";
import type { WebResult } from "../capabilities/host";
import type { Registry, ScreenContext } from "../core/capabilities/types";
import { State } from "../core/state";
import { t } from "../i18n/i18n";
import { createAppRegistry } from "./app";
import { keyAnswer, keysFor } from "./asking";
import {
  RESULT_SHOWN_MS, SPEECH_WAITED_MS, VOICE_PATIENCE_MS, createTurns, sayResult, stopSpeaking, wakeBlocked, willSpeak,
  type VoiceHost,
} from "./listen";
import type { Place, TurnPorts, VoiceNow, VoicePorts } from "./ports";
import { firstSentence, type Answer, type Ask, type VoiceResult } from "./result";
import type { Heard, VoiceTurns } from "./turn";

/** How long a question waits for its answer before it is dropped. */
export const ASK_WAITS_MS = 45_000;

export class VoiceRuntime implements VoiceHost {
  /**
   * Everything Peika lets its assistant see and do (voice/app.ts): made once,
   * and the only way anything it asks for runs.
   */
  readonly registry: Registry;
  /** What a sentence means and what is done for it, in three tiers (voice/turn.ts). */
  private readonly turns: VoiceTurns;
  private readonly ports: VoicePorts;

  /** What is heard and worked out now, as the page was last told. */
  private now: VoiceNow = { text: "", question: "" };
  /** Another command may follow without the wake phrase. */
  private followed = false;
  /** Closes voice's view once its result has been read. */
  private endTimer: number | null = null;
  /** The embedding model the capabilities were last ranked with. */
  private rankedWith = "";
  /** Counts the sentences being understood: an answer that comes for an earlier one is dropped. */
  private turn = 0;
  /** A turn is being worked out: what it asks to show waits for its end. */
  private busy = false;
  /** The view a turn asked for, shown when it ends. */
  private next: { view: Place; after?: () => void } | null = null;
  /** Where the page was when it started listening. */
  private from: { view: Place; open: boolean } | null = null;
  /** The web search a turn made, for its card. */
  private web: { query: string; results: readonly WebResult[] } | null = null;
  /** The listening view came back for a voice in the follow-up time, and its sentence is still to come. */
  private heardFollow = false;
  private askTimer: number | null = null;
  /** Arms or stops the wait for the turn's answer (`understand`). */
  private patience: { pause(): void; resume(ms?: number): void } | null = null;

  constructor(ports: VoicePorts) {
    this.ports = ports;
    const turn: TurnPorts = {
      place: () => this.place(),
      goTo: (view, after) => this.goTo(view, after),
      webSearched: (query, results) => {
        // Kept for the card of the turn that searched; a search nobody asked out loud has its own card.
        if (this.busy) this.web = { query, results };
      },
    };
    this.registry = createAppRegistry(ports, turn, () => this.screen());
    this.turns = createTurns(this.registry);
    // A question from a turn goes up in the listening view, and comes down when answered.
    this.turns.onAsk = (ask) => this.asked(ask);
  }

  private say(now: VoiceNow) {
    this.now = now;
    this.ports.tell.now(now);
  }

  /** The listening face is drawn, for a command that goes on. */
  private get onScreen(): boolean {
    return this.ports.show.listening() && this.ports.show.face() === "listening";
  }

  // ── What Rust reports (voice/listen.ts) ─────────────────────────────────────

  /** The wake phrase, or the "Talk to Peika" shortcut. */
  voiceWoke() {
    const { show, tell } = this.ports;
    if (wakeBlocked(this.ports.ask.paused())) {
      void Bridge.voiceCancel();
      return;
    }
    this.clearEnd();
    // A question is on screen and Peika listens for its answer: the turn that asked goes on.
    if (this.now.ask && this.onScreen) {
      stopSpeaking();
      this.say({ ...this.now, text: "" });
      tell.ears(true);
      tell.draw();
      return;
    }
    // Whatever was still being worked out is no longer waited for.
    this.turn += 1;
    // The embedding model gets ready while the sentence is said.
    this.turns.warm();
    // Spoken to: he stops talking and listens.
    stopSpeaking();
    this.say({ text: "", question: "" });
    tell.words(false);
    if (show.listening()) {
      // Said again over a result: the card gives way (VoiceWakeFilter).
      if (show.face() !== "listening") show.listen();
      tell.ears(true);
    } else {
      // What was on screen, for "this" and "that one": a card that waits stays where it is, under the listening view.
      const { view, open } = show.place();
      this.from = { view: open ? view : show.resume(), open };
      show.wake();
    }
    tell.draw();
  }

  /** Words so far, or the whole sentence (`final`), which is then acted on. */
  voiceHeard(text: string, final: boolean, sure?: readonly number[]) {
    if (!this.onScreen) return;
    this.say({ ...this.now, text });
    this.ports.tell.words(text !== "");
    this.ports.tell.draw();
    if (!final) return;
    // The answer to a question on screen is not a new turn: the one that asked goes on.
    if (this.now.ask) void this.askHeard(text);
    else void this.understand(text, { wake: true, sure });
  }

  /** Something was heard and it was not words. */
  voiceMissed() {
    if (!this.onScreen) return;
    // The question on screen is still there, and still listened for.
    if (this.now.ask) return void Bridge.voiceTalk();
    this.result({ outcome: "failure", message: t("Command not recognised") });
  }

  /**
   * After a command, another may follow without the wake phrase: the view
   * closes as usual, and Peika keeps his listening look until that time is over.
   */
  voiceFollowing(on: boolean) {
    const { show, tell } = this.ports;
    this.followed = on;
    tell.following(on);
    if (on) {
      tell.ears(true);
      show.peek();
    } else if (!show.listening()) {
      tell.ears(false);
    } else if (this.heardFollow && !this.busy && show.face() === "listening" && !this.now.text) {
      // The listening view came back for a voice that was no sentence after all: it closes again.
      show.close();
    }
    this.heardFollow = false;
    tell.draw();
  }

  /**
   * A voice started in the follow-up time: the listening view comes back at
   * once, so it is plain that Peika hears and is writing it down — not only
   * once the sentence is in and the model has answered.
   */
  voiceHearing() {
    if (wakeBlocked(this.ports.ask.paused()) || this.busy) return;
    if (this.onScreen) return;
    this.voiceWoke();
    this.heardFollow = this.ports.show.listening();
  }

  /**
   * A sentence said in that time. Typing, a cough or a word to someone else is
   * cut out as a sentence too: whether it was for Peika is decided on this
   * computer (voice/rank.ts `directed`), and nothing shows unless it was.
   */
  voiceAgain(said: string, sure?: readonly number[]) {
    if (wakeBlocked(this.ports.ask.paused())) return;
    // The wake phrase was said meanwhile: that sentence is the one being heard —
    // unless the listening view only came back for this very sentence (`voiceHearing`).
    if (this.ports.show.listening() && !this.heardFollow) return;
    this.heardFollow = false;
    void this.understand(said, { wake: false, sure });
  }

  /** Nothing was said: back to where the page was. */
  voiceCancelled() {
    // A question on screen waits on: it is answered by a click or a key as well, and listened for again.
    if (this.now.ask && this.onScreen) return void Bridge.voiceTalk();
    this.ports.show.close();
  }

  /** How loud the microphone hears, 0…1. */
  voiceLevel(level: number) {
    this.ports.tell.level(Math.max(0, Math.min(1, level || 0)));
  }

  /** A cloud model asked for a capability through its endpoint (voice/turn.ts `cloudCall`). */
  voiceCapabilityCall(name: string, args: unknown): Promise<string> {
    return this.turns.cloudCall(name, args);
  }

  /** Ctrl+Shift+number, or Ctrl+Shift+Enter for the text field. */
  voiceAskKey(key: string) {
    const { ask } = this.now;
    if (!ask) return;
    const answer = keyAnswer(ask, key, this.now.draft ?? "");
    if (answer) this.answer(answer);
  }

  /** Peika started saying the answer (`ms` long), or finished: the card stays for it, then a moment more. */
  voiceSpoken(ms: number | null) {
    if (!this.ports.show.listening() || this.ports.show.face() !== "result") return;
    this.endsIn(ms == null ? 600 : ms + 600);
  }

  // ── What the page reports ───────────────────────────────────────────────────

  /** The answer to the question on screen, by a click or a key. */
  answer(answer: Answer) {
    this.turns.answer(answer);
  }

  /** What the question's field holds now. Nothing is drawn: the field has it. */
  draft(value: string) {
    this.say({ ...this.now, draft: value });
  }

  /** The page is no longer on voice's view, however that happened. */
  left() {
    this.clearEnd();
    // A question nobody can see any more is dropped, and its keys let go of.
    this.turns.answer({ kind: "dropped" });
    if (!this.followed) this.ports.tell.ears(false);
    // Rust stops waiting for a command; it has nothing to stop when it ended this itself.
    void Bridge.voiceCancel();
  }

  /** The settings were read, or changed. */
  settingsChanged() {
    const { enabled, brain, embedModel } = State.settings.voice;
    // Voice turned off: what was said is not kept for when it comes back on.
    if (!enabled) this.turns.forget();
    // Another embedding model: the capabilities are ranked again, with it.
    const model = `${brain}\n${embedModel}`;
    if (model === this.rankedWith) return;
    this.rankedWith = model;
    this.turns.resync();
  }

  // ── What the abilities need of the turn (voice/app.ts) ──────────────────────

  /** The view under voice's own, or the one a turn has just asked for, and whether the page is open on it. */
  private place(): { view: Place; open: boolean } {
    if (this.next) return { view: this.next.view, open: true };
    if (this.ports.show.listening() && this.from) return this.from;
    return this.ports.show.place();
  }

  /** Opens the page on a view: when the turn that asked ends, or at once when none runs. */
  private goTo(view: Place, after?: () => void) {
    if (this.busy) {
      this.next = { view, after };
      return;
    }
    this.ports.show.view(view);
    after?.();
  }

  /** What the view under voice's own shows, as it says itself. */
  private screen(): ScreenContext | null {
    return this.ports.show.screen(this.place().view);
  }

  // ── A question on screen (voice/result.ts `Ask`) ────────────────────────────

  /** A turn put a question up (`ask`), or it was answered or dropped (null). */
  private asked(ask: Ask | null) {
    const { tell } = this.ports;
    if (this.askTimer != null) window.clearTimeout(this.askTimer);
    this.askTimer = null;
    const keys = keysFor(ask);
    void Bridge.voiceAskKeys(keys.numbers, keys.enter);
    if (!ask) {
      // Answered: the turn goes on, and is waited for again.
      const asked = this.now.ask != null;
      this.say({ ...this.now, ask: null, draft: "", question: "", text: "", thinking: asked });
      this.patience?.resume();
      tell.asked(false);
      return;
    }
    if (!this.onScreen) {
      // Nobody is looking at a listening page: the question is for nobody.
      this.turns.answer({ kind: "dropped" });
      return;
    }
    this.patience?.pause();
    this.say({ text: "", question: ask.question, thinking: false, ask, draft: ask.kind === "text" ? (ask.value ?? "") : "" });
    tell.words(false);
    sayResult({ outcome: "success", message: ask.question });
    // Listened for without the wake phrase; a click or its key answers as well.
    void Bridge.voiceTalk();
    this.askTimer = window.setTimeout(() => this.answer({ kind: "dropped" }), ASK_WAITS_MS);
    tell.asked(true);
  }

  /**
   * What was said while a question is on screen: words for its field, taken
   * as they are, or — for a choice or a yes/no — whatever the local model
   * reads of it (voice/turn.ts `answerSaid`). Never a guard's click.
   */
  private async askHeard(said: string) {
    const { ask } = this.now;
    const heard = await this.turns.answerSaid(said, this.now.draft ?? "");
    // Answered, by this or by a click meanwhile: the question is gone.
    if (heard.is === "answer" || this.now.ask !== ask) return;
    this.say({ ...this.now, text: "", ...(heard.is === "draft" ? { draft: heard.value } : {}) });
    this.ports.tell.draw();
    // Still asked: still listened for.
    void Bridge.voiceTalk();
  }

  // ── A sentence ──────────────────────────────────────────────────────────────

  /**
   * One sentence through the three tiers (voice/turn.ts). Whatever has to be
   * waited for shows "Thinking…" at once, and is waited for a few seconds at
   * most: then the card says so, and whatever answer comes later is for
   * nobody. A sentence said without the wake phrase shows nothing until it is
   * taken as said to Peika.
   */
  private async understand(said: string, heard: { wake: boolean; sure?: readonly number[] } = { wake: true }) {
    const { show, tell } = this.ports;
    let turn = heard.wake ? ++this.turn : -1;
    const here = () => turn === this.turn && this.onScreen;
    let late = false;
    let patience: number | null = null;
    // Waited for a few seconds — but not while a question is on screen: that wait is the user's.
    const wait = {
      pause: () => {
        if (patience != null) window.clearTimeout(patience);
        patience = null;
      },
      resume: (ms = VOICE_PATIENCE_MS) => {
        wait.pause();
        patience = window.setTimeout(() => {
          if (!here()) return;
          late = true;
          this.say({ ...this.now, thinking: false });
          this.result({ outcome: "failure", message: t("That took too long. Say it again.") });
        }, ms);
      },
    };
    const taken = () => {
      if (!heard.wake) {
        // Without the wake phrase: the page opens on it now, and another sentence may follow.
        void Bridge.voiceFollowed();
        this.voiceWoke();
        if (!show.listening()) return;
        turn = this.turn;
        this.say({ ...this.now, text: said });
      }
      this.busy = true;
      this.next = null;
      this.web = null;
      this.patience = wait;
      wait.resume();
    };
    /** The longest wait a step asked for: once the cloud model works, every step after it is waited for as long. */
    let longest = VOICE_PATIENCE_MS;
    const showing = (line: string | undefined, ms?: number) => {
      if (!here()) return;
      // Each step is waited for in its own right — and a cloud turn is not cut short by a capability it runs.
      longest = Math.max(longest, ms ?? 0);
      wait.resume(longest);
      if (this.now.thinking && this.now.working === line) return;
      this.say({ ...this.now, thinking: true, working: line });
      tell.draw();
    };
    let came: Heard | null = null;
    try {
      came = await this.turns.hear(said, { wake: heard.wake, sure: heard.sure, taken, waiting: showing, working: showing, wanted: () => !late && here() });
    } finally {
      wait.pause();
      if (this.patience === wait) this.patience = null;
      if (turn === this.turn) this.busy = false;
    }
    const { next, web } = this;
    if (turn === this.turn) {
      this.next = null;
      this.web = null;
    }
    // Not for Peika, or the page moved on meanwhile: the answer is for nobody.
    if (!came?.taken || late || !here()) return;
    this.say({ ...this.now, thinking: false });
    const result = came.result;
    // Said in place of an answer, and a request of its own: heard now, as one.
    if (came.next) {
      this.say({ ...this.now, text: came.next });
      tell.draw();
      return void this.understand(came.next);
    }
    // A view was asked for: it comes up now, in place of the result card.
    if (next && result?.outcome !== "failure") {
      if (result) sayResult(result);
      show.view(next.view);
      next.after?.();
      return;
    }
    // A web search that was read: its card, with where the answer comes from.
    if (web && web.results.length && result?.outcome === "success") {
      sayResult({ outcome: "success", message: firstSentence(result.message) });
      show.webAnswer(web.query, web.results, result.message);
      return;
    }
    if (result) return this.result(result);
    // Asked for nothing: the view closes, and nothing more is listened for.
    if (came.rest) void Bridge.voiceRest();
    show.close();
  }

  private result(result: VoiceResult) {
    sayResult(result);
    if (!this.followed) this.ports.tell.ears(false);
    this.ports.show.result(result);
    // Read at about fifteen characters a second, and never under two seconds. When Peika says it out
    // loud the card stays until he has finished (`voiceSpoken`): what is on screen is what is being said.
    const reading = Math.max(RESULT_SHOWN_MS, Math.min(12_000, result.message.length * 65));
    this.endsIn(willSpeak(result) ? Math.max(reading, SPEECH_WAITED_MS) : reading);
  }

  private endsIn(ms: number) {
    this.clearEnd();
    this.endTimer = window.setTimeout(() => {
      this.endTimer = null;
      this.ports.show.close();
    }, ms);
  }

  private clearEnd() {
    if (this.endTimer != null) window.clearTimeout(this.endTimer);
    this.endTimer = null;
  }

  // ── The browser preview (boot-classic.ts) ───────────────────────────────────

  /** `peikaAsk`: a question with no turn behind it. */
  previewAsk(ask: Ask) {
    this.voiceWoke();
    void this.turns.askUser(ask).then((answer) => {
      console.log("[peika] answered", answer);
      // Another question asked over this one dropped it: that one is on screen now.
      if (this.ports.show.listening() && !this.turns.asked) this.ports.show.close();
    });
  }

  /** `peikaWorking`: the gray card with a line, or back to listening. */
  previewWorking(line: string | null) {
    if (!this.ports.show.listening()) this.voiceWoke();
    this.say({ ...this.now, thinking: line != null, working: line ?? undefined });
    this.ports.tell.draw();
  }
}
