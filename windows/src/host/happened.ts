// What happened: the session history (recap.rs) as rows for the card, newest
// first. It holds counts, an agent and a folder's name, never a command, a path
// or a prompt. Read at the start, on each change and when Home opens.

import { live, MAX_HAPPENED, MAX_LINE, outside, ours, unavailable, type Happened, type HappenedState, type Label } from "../contract/index";
import { deepFreeze } from "./freeze";
import type { HappenedFacts, HappenedPort, HappenedWords } from "./port";

export interface HostHappened {
  state(): HappenedState;
  dispose(): void;
}

/** The card shows a clock time, so only the last day. */
const WINDOW_MS = 86_400_000;

/** `{name}` blanks filled in one pass: what goes in is never read again. */
const fill = (words: string, values: Record<string, string>): string => words.replace(/\{(\w+)\}/g, (blank, name: string) => values[name] ?? blank);

export function happenedItems(facts: HappenedFacts, now: number, words: HappenedWords, agentName: (id: string) => string | null): Happened[] {
  const undo = { state: "none" as const, reason: ours(words.undo) };
  const name = (agent: string): string => agentName(agent) ?? words.agent;
  const rows: Happened[] = [];
  const add = (id: string, at: number, who: Happened["who"], text: Label): void => {
    if (at > now - WINDOW_MS) rows.push({ id, at, who, text: { ...text, text: text.text.slice(0, MAX_LINE) }, undo });
  };
  facts.turns.forEach((turn, i) => {
    const project = facts.prefs.hideProjects ? "" : turn.project;
    const details = [
      ...(turn.filesChanged > 0 ? [fill(words.files, { n: String(turn.filesChanged) })] : []),
      ...(turn.commandsRun > 0 ? [fill(words.commands, { n: String(turn.commandsRun) })] : []),
    ].join(", ");
    const sentence = project === "" ? (details === "" ? words.done : words.doneDetails) : details === "" ? words.doneIn : words.doneInDetails;
    const said = fill(sentence, { agent: name(turn.agent), project, details });
    add(`turn-${turn.end}-${i}`, turn.end * 1000, { kind: "agent", id: turn.agent, name: ours(name(turn.agent)) }, project === "" ? ours(said) : outside(said));
  });
  facts.decisions.forEach((one, i) => {
    const said = fill(one.decision === "allow" ? words.approved : words.denied, { agent: name(one.agent) });
    add(`choice-${one.date}-${i}`, one.date * 1000, { kind: "you", id: null, name: ours(words.you) }, ours(said));
  });
  return rows.sort((a, b) => b.at - a.at).slice(0, MAX_HAPPENED);
}

export function hostHappened(port: HappenedPort, now: () => number, tell: (happened: HappenedState) => void): HostHappened {
  /** The history as last read; null when it could not be. */
  let facts: HappenedFacts | null = null;
  let disposed = false;
  let stop: (() => void) | null = null;
  /** Each read; only the last one's answer is taken. */
  let round = 0;
  let told = "";

  const state = (): HappenedState => {
    const words = port.words();
    if (facts === null) return deepFreeze({ feed: unavailable(words.unread), items: [] });
    if (!facts.prefs.enabled) return deepFreeze({ feed: unavailable(words.off), items: [] });
    return deepFreeze({ feed: live, items: happenedItems(facts, now(), words, port.agentName) });
  };
  told = JSON.stringify(state());

  const read = (): void => {
    const mine = ++round;
    void port
      .read(Math.floor((now() - 2 * WINDOW_MS) / 1000))
      .catch(() => null)
      .then((value) => {
        if (disposed || mine !== round) return;
        facts = value;
        const next = state();
        const key = JSON.stringify(next);
        if (key === told) return;
        told = key;
        tell(next);
      });
  };

  void port.follow(() => {
    if (!disposed) read();
  }).then(
    (off) => {
      if (disposed) return off();
      stop = off;
      // Read after listening, so nothing between the two is missed.
      read();
    },
    () => read(),
  );
  const stopOpened = port.opened(() => {
    if (!disposed) read();
  });

  return {
    state,
    dispose() {
      disposed = true;
      stop?.();
      stopOpened();
    },
  };
}
