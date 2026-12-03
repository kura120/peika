// What's running: the jobs, each with its own Stop, one "Stop everything", and
// the questions agents ask. A question can only be answered here by proposing
// a choice: the user's click in Peika's own window decides, so the panel says
// "Confirm in Peika's window" and never that anything was sent or done.

import type { AgentQuestion, Job } from "../contract/index";
import { MAX_CHOICE_LABEL } from "../contract/index";
import { actionWith, fillNodes, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { rosetteFor } from "./bar-model";
import { display } from "./enamel-parts";
import { rosette } from "./enamel-rosette";

const qKey = (id: string): string => `q:${id}`;

/**
 * Proposes an answer to a question: one `answer-question` through `send`. The
 * host holds it for the user's click in Peika's window, so the proposal is only
 * remembered, never shown as answered.
 */
export function proposeAnswer(ctx: PanelContext, question: AgentQuestion, choiceIds: readonly string[], render: () => void, text?: string): void {
  const key = qKey(question.id);
  const memory = ctx.memory;
  if (memory.proposed.has(key) || (choiceIds.length === 0 && (text === undefined || text === ""))) return;
  send(ctx, key, { type: "answer-question", id: question.id, choiceIds, ...(text === undefined ? {} : { text }) }, render, () => {
    memory.proposed.set(key, choiceIds);
  });
}

/** The choices of a one-answer question, at most `max`, each a proposal; and the words "Confirm in Peika's window" once one is made. */
export function questionChoices(ctx: PanelContext, question: AgentQuestion, reg: <T extends HTMLElement>(key: string, node: T) => T, render: () => void, max: number): HTMLElement {
  const key = qKey(question.id);
  const proposal = ctx.memory.proposed.get(key);
  const locked = proposal !== undefined || ctx.memory.pending.has(key) || !question.answerHere.ok;
  const box = h("div", "pk-bar-q-choices");
  const choices = h("div", "pk-bar-choices");
  for (const choice of question.choices.slice(0, max)) {
    const button = reg(`${key}:${choice.id}`, actionWith([labelNode(choice.label)], { disabled: locked, onClick: () => proposeAnswer(ctx, question, [choice.id], render) }));
    button.setAttribute("aria-pressed", String(proposal?.includes(choice.id) === true));
    choices.append(button);
  }
  box.append(choices);
  if (!question.answerHere.ok) box.append(labelNode(question.answerHere.reason, "pk-bar-muted"));
  const reply = proposal !== undefined ? h("p", "pk-bar-status", ctx.words.running.confirm) : ctx.memory.failed.has(key) ? h("p", "pk-bar-status", ctx.words.failed) : null;
  if (reply) {
    reply.setAttribute("role", "status");
    box.append(reply);
  }
  return box;
}

export function buildRunning(ctx: PanelContext): PanelView {
  const words = ctx.words.running;
  const memory = ctx.memory;
  const body = h("div", "pk-bar-running");
  /** What is typed or ticked in a question, kept while the body is rebuilt. */
  const typed = new Map<string, string>();
  const ticked = new Map<string, Set<string>>();
  /** One field per question, kept so the caret survives a rebuild. */
  const fields = new Map<string, HTMLInputElement>();
  const suggests = new Map<string, HTMLButtonElement>();
  body.setAttribute("tabindex", "-1");

  const render = keyedRender(
    body,
    (reg) => {
      const snap = ctx.snapshot();
      const out: (Node | string)[] = [];
      const reply = (key: string): Node | null =>
        memory.proposed.has(key)
          ? h("p", "pk-bar-status", words.confirm)
          : memory.failed.has(key)
            ? h("p", "pk-bar-status", ctx.words.failed)
            : null;

      // ------------------------------------------------------------ jobs
      if (snap.jobs.feed.state === "unavailable") {
        out.push(labelNode(snap.jobs.feed.words, "pk-bar-muted"));
      } else {
        for (const job of snap.jobs.jobs) out.push(jobRow(job, reg));
        if (snap.jobs.jobs.length > 0) {
          const key = "stop-everything";
          const all = snap.jobs.stopEverything;
          const foot = h("div", "pk-bar-foot");
          foot.append(
            reg(
              key,
              actionWith([words.stopAll], {
                disabled: !all.ok || memory.pending.has(key),
                ...(all.ok ? {} : { title: all.reason.text }),
                onClick: () => send(ctx, key, { type: "stop-everything" }, render),
              }),
            ),
          );
          const fail = reply(key);
          if (fail) foot.append(fail);
          out.push(foot);
        } else if (snap.questions.questions.length === 0) {
          out.push(h("p", "pk-bar-muted", words.empty));
        }
      }

      // ------------------------------------------------------- questions
      const asked = snap.questions.questions;
      for (const id of [...fields.keys()]) {
        if (asked.some((one) => one.id === id)) continue;
        fields.delete(id);
        typed.delete(id);
        ticked.delete(id);
      }
      for (const id of [...memory.proposed.keys()]) {
        if (id.startsWith("q:") && !asked.some((one) => qKey(one.id) === id)) memory.proposed.delete(id);
      }
      if (snap.questions.feed.state === "unavailable") {
        out.push(h("div", "pk-bar-section", display("h3", words.questions, "group"), labelNode(snap.questions.feed.words, "pk-bar-muted")));
      } else if (asked.length > 0) {
        const section = h("div", "pk-bar-section", display("h3", words.questions, "group"));
        for (const question of asked) section.append(questionCard(question, reg));
        out.push(section);
      }
      return out;
    },
    () => body.focus(),
  );

  function jobRow(job: Job, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement {
    const key = `stop:${job.id}`;
    const lead = rosette(rosetteFor(job.owner?.id));
    const copy = h("span", "pk-bar-copy", labelNode(job.title, "pk-bar-strong"), labelNode(job.doing, "pk-bar-muted"));
    const row = h("div", "pk-bar-row", lead, copy);
    row.dataset["momentId"] = job.id;
    if (job.needsYou) row.append(h("span", "pk-bar-tag", h("span", "pk-bar-need"), ctx.words.needsYou));
    if (job.state === "paused") row.append(h("span", "pk-bar-tag", words.paused));
    if (job.state === "stopping") {
      row.append(h("span", "pk-bar-tag", words.stopping));
    } else {
      row.append(
        reg(
          key,
          actionWith([ctx.words.stop], {
            disabled: !job.stop.ok || memory.pending.has(key),
            ...(job.stop.ok ? {} : { title: job.stop.reason.text }),
            onClick: () => send(ctx, key, { type: "stop-job", id: job.id }, render),
          }),
        ),
      );
    }
    if (memory.failed.has(key)) row.append(h("p", "pk-bar-status", ctx.words.failed));
    return row;
  }

  function questionCard(question: AgentQuestion, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement {
    const key = qKey(question.id);
    const proposal = memory.proposed.get(key);
    const waiting = memory.pending.has(key);
    const locked = proposal !== undefined || waiting || !question.answerHere.ok;
    const card = h("div", "pk-bar-q");
    card.append(
      h("p", "pk-bar-muted", ...fillNodes(words.asks, { name: labelNode(question.from.name) })),
      labelNode(question.text, "pk-bar-strong pk-bar-qtext"),
    );
    if (!question.answerHere.ok) card.append(labelNode(question.answerHere.reason, "pk-bar-muted"));

    if (question.multi) {
      const set = ticked.get(question.id) ?? new Set<string>();
      ticked.set(question.id, set);
      for (const choice of question.choices) {
        const box = h("input", "pk-bar-check");
        box.type = "checkbox";
        box.checked = proposal ? proposal.includes(choice.id) : set.has(choice.id);
        box.disabled = locked;
        box.addEventListener("change", () => {
          if (box.checked) set.add(choice.id);
          else set.delete(choice.id);
          render();
        });
        card.append(h("label", "pk-bar-choice", reg(`${key}:${choice.id}`, box), labelNode(choice.label)));
        if (choice.note) card.append(labelNode(choice.note, "pk-bar-muted pk-bar-note"));
      }
      card.append(
        reg(
          `${key}:suggest`,
          actionWith([words.suggest], {
            disabled: locked || set.size === 0,
            onClick: () => propose(question, [...set]),
          }),
        ),
      );
    } else {
      const choices = h("div", "pk-bar-choices");
      for (const choice of question.choices) {
        const chosen = proposal?.includes(choice.id) === true;
        const button = reg(
          `${key}:${choice.id}`,
          actionWith([labelNode(choice.label)], { disabled: locked, onClick: () => propose(question, [choice.id]) }),
        );
        button.setAttribute("aria-pressed", String(chosen));
        choices.append(button);
      }
      if (question.choices.length > 0) card.append(choices);
    }

    if (question.freeText) {
      let field = fields.get(question.id);
      if (!field) {
        const made = h("input", "pk-bar-field");
        made.type = "text";
        made.maxLength = MAX_CHOICE_LABEL;
        made.addEventListener("input", () => {
          typed.set(question.id, made.value);
          const button = suggests.get(question.id);
          if (button) button.disabled = made.disabled || made.value.trim() === "";
        });
        fields.set(question.id, made);
        field = made;
      }
      field.value = typed.get(question.id) ?? "";
      field.disabled = locked;
      const text = field;
      const suggest = actionWith([words.suggest], {
        disabled: locked || field.value.trim() === "",
        onClick: () => propose(question, [], text.value.trim()),
      });
      suggests.set(question.id, suggest);
      card.append(h("div", "pk-bar-form", reg(`${key}:text`, field), reg(`${key}:send`, suggest)));
    }
    const reply = proposal !== undefined ? h("p", "pk-bar-status", words.confirm) : memory.failed.has(key) ? h("p", "pk-bar-status", ctx.words.failed) : null;
    if (reply) {
      reply.setAttribute("role", "status");
      card.append(reply);
    }
    return card;
  }

  function propose(question: AgentQuestion, choiceIds: readonly string[], text?: string): void {
    proposeAnswer(ctx, question, choiceIds, render, text);
  }

  render();
  return {
    node: body,
    refresh: render,
    hasData() {
      const snap = ctx.snapshot();
      return snap.jobs.feed.state === "unavailable" || snap.jobs.jobs.length > 0 || snap.questions.questions.length > 0;
    },
    formOpen: () => [...typed.values()].some((value) => value !== ""),
    closeForm() {
      typed.clear();
      render();
      for (const field of fields.values()) if (!field.disabled) field.blur();
      body.focus();
    },
  };
}

export const RUNNING: PanelDef = { title: (words) => words.running.title, build: buildRunning };
