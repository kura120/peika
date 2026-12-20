// A question voice asks while it listens: what it asks, its answers as
// numbered rows (the numbers are the keys Peika holds while it waits:
// Ctrl+Shift+1 and on), or the words said for one that takes words, with
// Confirm. A press proposes the answer (`answer-question`); nothing here
// answers on its own, and no answer is chosen for the user.

import type { AgentQuestion, Snapshot, ThemeHost } from "../contract/index";
import { h, labelNode, type BarWords } from "./bar-dom";
import { voiceQuestion } from "./bar-voice-model";
import type { Disposer } from "./dispose";

export interface QuestionDeps {
  readonly own: Disposer;
  readonly words: BarWords;
  readonly ask: ThemeHost["ask"];
  readonly cancel: () => void;
}

export interface QuestionView {
  readonly node: HTMLElement;
  show(snap: Snapshot): void;
  /** The box's height for what is on show. */
  height(): number;
  /** The pane left: the next question starts anew. */
  leave(): void;
}

/** Where the answers start, the height of one, and the room under them (bar-voice.css). */
const TOP = 90;
const ROW = 44;
const FOOT = 52;
const WORDS = 64;

export function buildQuestion(deps: QuestionDeps): QuestionView {
  const { own, words } = deps;
  const v = words.voice;
  const title = h("div", "pk-q-title");
  title.setAttribute("aria-live", "assertive");
  const rows = h("div", "pk-q-rows");
  const heard = h("div", "pk-q-words");
  const hint = h("span", "pk-lfoot-hint");
  const confirm = h("button", "pk-ask-btn pk-lbtn pk-q-confirm", v.confirm, h("kbd", "pk-kbd pk-kbd-sm", "Ctrl Shift Enter"));
  confirm.type = "button";
  const cancel = h("button", "pk-ask-btn pk-q-cancel", v.cancel);
  cancel.type = "button";
  const foot = h("div", "pk-q-foot", hint, h("i", "pk-grow"), cancel, confirm);
  const node = h("div", "pk-ask-pane pk-q", title, rows, heard, foot);
  node.dataset["pane"] = "question";

  let on: AgentQuestion | null = null;
  let said = "";
  let sent = false;
  /** The listeners of the rows on show. */
  let rowsOwn: Disposer | null = null;
  const answer = (choiceIds: readonly string[], text?: string): void => {
    // One answer to a question, whatever is pressed twice.
    if (on === null || sent) return;
    const id = on.id;
    sent = true;
    const again = (): void => {
      if (on?.id === id) sent = false;
    };
    deps.ask({ type: "answer-question", id, choiceIds: [...choiceIds], ...(text === undefined ? {} : { text }) }).then((result) => {
      if (!result.ok) again();
    }, again);
  };
  own.listen(confirm, "click", () => {
    if (said !== "") answer([], said);
  });
  own.listen(cancel, "click", () => deps.cancel());

  return {
    node,
    show(snap) {
      const question = voiceQuestion(snap);
      if (question === null) return;
      if (on?.id !== question.id) {
        sent = false;
        rowsOwn?.dispose();
        const child = (rowsOwn = own.child());
        title.replaceChildren(labelNode(question.text));
        rows.replaceChildren(
          ...question.choices.map((one, at) => {
            const row = h("button", "pk-q-row", h("span", "pk-q-n", String(at + 1)), h("span", "pk-q-label", labelNode(one.label)), ...(one.note === null ? [] : [h("span", "pk-q-note", labelNode(one.note))]), h("i", "pk-grow"), h("kbd", "pk-kbd pk-kbd-sm", `Ctrl Shift ${at + 1}`));
            row.type = "button";
            child.listen(row, "click", () => answer([one.id]));
            return row;
          }),
        );
        rows.hidden = question.freeText;
        heard.hidden = !question.freeText;
        confirm.hidden = !question.freeText;
        hint.textContent = question.freeText ? v.sayWords : v.sayAnswer;
      }
      on = question;
      if (!question.freeText) return;
      said = snap.voice.words?.text.text ?? "";
      heard.textContent = said;
      confirm.disabled = said === "";
    },
    height: () => TOP + (on === null ? 0 : on.freeText ? WORDS : on.choices.length * ROW) + FOOT,
    leave() {
      on = null;
      said = "";
      sent = false;
    },
  };
}
