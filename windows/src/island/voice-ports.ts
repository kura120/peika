// Classic's side of voice (voice/ports.ts): what voice shows, asks and tells,
// on the island and its views. The island gives its own few moves
// (`IslandMoves`); the rest is read from its state and its chat.

import type { ScreenContext } from "../core/capabilities/types";
import { Bridge } from "../core/bridge";
import { lastTextStep } from "../core/diff";
import type { IslandViewName } from "../core/layout";
import { pillDefinition } from "../core/pills";
import { State } from "../core/state";
import type { OutfitSelection } from "../peika/wardrobe";
import { ChatControls } from "../views/chat";
import { showWebAnswer } from "../views/voice-cards";
import type { AskPorts, VoicePorts } from "../voice/ports";
import type { VoiceResult } from "../voice/result";

const CLAUDE_DESKTOP_ID = "agent_claude-desktop";

/** The island's views an ability may ask for, by the name `show_view` takes (capabilities/views.ts). */
const VIEW_OF: Readonly<Record<string, IslandViewName>> = { chat: "prompt", wardrobe: "wardrobe", recap: "recap" };

const pillName = (id: string) => pillDefinition(id)?.name ?? id;

/** What only the island itself can do. */
export interface IslandMoves {
  /** It is in its listening state, whichever of voice's two views is up. */
  listening(): boolean;
  wake(): void;
  finished(): void;
  setView(view: IslandViewName): void;
  /** Opens on a view, from any state. */
  alert(view: IslandViewName): void;
  /** The compact island, without its sound, if it is hidden. */
  peek(): void;
  /** What a view says it shows (island/screen.ts). */
  screen(view: IslandViewName): Partial<ScreenContext> | undefined;
  /** Peika's face for a result. */
  resultFace(result: VoiceResult): void;
  ears(on: boolean): void;
  words(some: boolean): void;
  level(level: number): void;
  /** The listening view grew for a question, or shrank back. */
  asked(up: boolean): void;
  desktop: AskPorts["desktop"];
  declineWaiting(): Promise<boolean> | boolean;
  answerWaiting(answers: Record<string, string | string[]>): Promise<boolean> | boolean;
  prefillChat(message: string): boolean;
  wearOutfit(selection: OutfitSelection): void;
  settingsChanged(): void;
  setPaused(paused: boolean): void;
}

export function islandVoicePorts(island: IslandMoves): VoicePorts {
  // Every place handed to voice is one of the island's views, and comes back as it was.
  const own = (place: string) => place as IslandViewName;
  return {
    show: {
      listening: () => island.listening(),
      face: () => (State.view === "listening" ? "listening" : State.view === "voiceResult" ? "result" : null),
      wake: () => island.wake(),
      listen: () => island.setView("listening"),
      result(result) {
        State.voiceResult = result;
        island.resultFace(result);
        island.setView("voiceResult");
      },
      close: () => island.finished(),
      peek: () => island.peek(),

      place: () => ({ view: State.view, open: State.mode === "expanded" }),
      resume: () => State.resumeView(),
      placeOf: (name) => VIEW_OF[name] ?? State.defaultView(),
      nameOf: (place) => Object.entries(VIEW_OF).find(([, view]) => view === place)?.[0] ?? (place === "empty" ? "overview" : place),
      free: () => !State.paused && !State.pendingApproval,
      view: (place) => island.alert(own(place)),
      waiting() {
        const pending = State.pendingApproval;
        if (!pending) return null;
        State.setFocus(pending.pillId);
        return pending.questions ? "question" : "approval";
      },
      webAnswer(query, results, text) {
        island.alert("webAnswer");
        showWebAnswer(query, results, text);
      },
      screen: (place) => ({ view: place, subjects: [], ...island.screen(own(place)) }),
    },

    ask: {
      sessions: () =>
        State.tasks
          .filter((task) => !task.isIntegration && (task.state !== "idle" || task.steps.length > 0))
          .map((task) => ({
            id: task.id,
            name: pillName(task.id),
            state: task.state,
            doing: (task.finalLine || lastTextStep(task.steps) || "").slice(0, 120),
          })),
      openSession(id) {
        const task = State.tasks.find((x) => x.id === id);
        if (!task) return false;
        State.setFocus(id);
        if (id === CLAUDE_DESKTOP_ID) void Bridge.openClaudeDesktop();
        else void Bridge.openSession(task.sessionId ?? null, task.sessionCwd ?? null);
        return true;
      },
      sessionOutput(id, lines) {
        const task = State.tasks.find((x) => x.id === id);
        if (!task) return [];
        const steps = task.steps.filter((step) => lastTextStep([step]) !== undefined);
        return [...steps, ...(task.finalLine ? [task.finalLine] : [])].slice(-Math.max(1, lines));
      },
      services: () =>
        State.tasks
          .filter((task) => task.isIntegration && pillDefinition(task.id)?.category === "service")
          .map((task) => ({ id: task.id, name: pillName(task.id), line: (lastTextStep(task.steps) ?? "").slice(0, 160) })),
      serviceInfo(id) {
        const task = State.tasks.find((x) => x.id === id);
        if (!task) return [];
        return [task.finalLine, ...task.steps.slice(-5)]
          .filter((line): line is string => typeof line === "string" && line.trim() !== "" && lastTextStep([line]) !== undefined)
          .map((line) => line.slice(0, 160));
      },
      permission() {
        const pending = State.pendingApproval;
        if (!pending || pending.questions) return null;
        return { agent: pillName(pending.pillId), request: `${pending.tool}: ${pending.command}` };
      },
      agentQuestion() {
        const pending = State.pendingApproval;
        if (!pending?.questions) return null;
        return { agent: pillName(pending.pillId), questions: pending.questions };
      },
      declinePermission: () => island.declineWaiting(),
      answerAgentQuestion: (answers) => island.answerWaiting(answers),
      paused: () => State.paused,
      chat: () => ({
        busy: ChatControls.busy(),
        draft: ChatControls.draft(),
        conversationId: State.conversationId,
        messages: State.chatHistory.length,
      }),
      prefillChat: (message) => island.prefillChat(message),
      sendChat: () => ChatControls.send(),
      stopChat: () => ChatControls.stop(),
      newChat: () => ChatControls.startNew(),
      openChat: (id) => ChatControls.open(id),
      desktop: () => island.desktop(),
    },

    tell: {
      now(voice) {
        State.voice = voice;
      },
      draw: () => State.notify(),
      following(on) {
        State.voiceFollowing = on;
      },
      ears: (on) => island.ears(on),
      words: (some) => island.words(some),
      level: (level) => island.level(level),
      asked: (up) => island.asked(up),
      settingsChanged: () => island.settingsChanged(),
      paused: (on) => island.setPaused(on),
      outfit: (selection) => island.wearOutfit(selection),
    },
  };
}
