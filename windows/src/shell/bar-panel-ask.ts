// Ask, find or do: one field that finds, runs and asks, and says where a
// question goes before it is sent. Nothing leaves by itself:
//  - typing only looks (`host.find`, local and read only, after 150 ms without
//    a key, one call at a time, a late reply for an old query is dropped);
//  - a result runs only when the user presses it, or presses Enter on a row
//    they moved to with the arrows (`run-result`, once). Enter with no active
//    row, or typing, or time, never runs one;
//  - a result that needs a click, or an answer that says so, shows only
//    "Confirm in Peika's window";
//  - Enter with no active row sends the words to Peika (`send-words`, once);
//    the field is cleared only when the host says ok, and keeps the text on a
//    refusal. The reply comes back in the snapshot and is shown as text.

import type { Found, Label, Snapshot } from "../contract/index";
import { MAX_FOUND, MAX_QUERY, MAX_SENT_WORDS } from "../contract/index";
import { actionWith, fillNodes, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { moveActive } from "./bar-model";

const WORDS = "ask-words";
const KEEP = "keep-here";
const runKey = (id: string): string => `run:${id}`;
export const FIND_DELAY_MS = 150;
let asks = 0;

export function buildAsk(ctx: PanelContext): PanelView {
  const words = ctx.words.asking;
  const memory = ctx.memory;
  asks += 1;
  const listId = `pk-bar-ask-list-${asks}`;
  const body = h("div", "pk-bar-ask-body");

  const input = h("input", "pk-bar-ask-input");
  input.type = "text";
  input.value = "";
  input.maxLength = MAX_SENT_WORDS;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", ctx.words.ask);
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", listId);
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("spellcheck", "false");
  const field = h("div", "pk-bar-ask-field", input);

  let results: readonly Found[] = [];
  let active = -1;
  /** A look has answered for the current query. */
  let looked = false;
  let failure: Label | null = null;
  let seq = 0;
  let inFlight = false;
  let queued = false;
  let cancelTimer: (() => void) | null = null;

  const optionId = (index: number): string => `${listId}-${index}`;

  // ------------------------------------------------------------- finding
  const lookNow = (): void => {
    cancelTimer = null;
    if (inFlight) {
      queued = true;
      return;
    }
    const query = input.value.slice(0, MAX_QUERY);
    if (query.trim() === "") return;
    inFlight = true;
    const mine = seq;
    const done = (): void => {
      inFlight = false;
      if (queued && !ctx.own.disposed) {
        queued = false;
        lookNow();
      }
    };
    ctx.find(query).then(
      (reply) => {
        done();
        if (mine !== seq || ctx.own.disposed) return;
        looked = true;
        if (reply.ok) {
          results = reply.items.slice(0, MAX_FOUND);
          failure = null;
          for (const key of [...memory.proposed.keys()]) if (key.startsWith("run:")) memory.proposed.delete(key);
        } else {
          results = [];
          failure = reply.reason;
        }
        active = -1;
        render();
      },
      () => {
        done();
      },
    );
  };

  ctx.own.listen(input, "input", () => {
    seq += 1;
    cancelTimer?.();
    cancelTimer = null;
    looked = false;
    failure = null;
    results = [];
    active = -1;
    memory.failed.delete(WORDS);
    if (input.value.trim() !== "") cancelTimer = ctx.own.timeout(lookNow, FIND_DELAY_MS);
    render();
  });

  // ---------------------------------------------------------------- doing
  const runResult = (found: Found): void => {
    const key = runKey(found.id);
    send(ctx, key, { type: "run-result", id: found.id }, render, (result) => {
      if (found.needsClick || result.waitingForClick === true) memory.proposed.set(key, []);
    });
  };

  const ask = (): void => {
    const text = input.value.trim();
    if (text === "" || memory.pending.has(WORDS)) return;
    send(ctx, WORDS, { type: "send-words", text, to: { kind: "peika" } }, render, () => {
      input.value = "";
      seq += 1;
      results = [];
      looked = false;
      active = -1;
    });
  };

  ctx.own.listen(input, "keydown", (event) => {
    const e = event as KeyboardEvent;
    // Enter that ends a word being composed (Chinese, Japanese, Korean) is not the user sending it.
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = moveActive(e.key, active, results.length);
      render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = active >= 0 ? results[active] : undefined;
      if (chosen) runResult(chosen);
      else ask();
    }
  });

  // -------------------------------------------------------------- drawing
  const where = (snap: Snapshot, reg: <T extends HTMLElement>(key: string, node: T) => T): HTMLElement => {
    const line = snap.line;
    const box = h("div", "pk-bar-where");
    if (line.feed.state === "unavailable") {
      box.append(labelNode(line.feed.words, "pk-bar-muted"), h("p", "pk-bar-muted", words.unknownLine));
      return box;
    }
    if (line.answerer) {
      const place = line.answerer.place === "unknown" ? null : ctx.words.who.places[line.answerer.place];
      const head = h("p", "pk-bar-goes", ...fillNodes(words.goesTo, { name: labelNode(line.answerer.name, "pk-bar-strong") }));
      if (place) head.append(" ", h("span", "pk-bar-muted", place));
      box.append(head);
    }
    const chips = h("div", "pk-bar-chips");
    for (const one of line.goesWith) {
      if (one.kind === "screen-view") chips.append(h("span", "pk-bar-chip", words.screen));
      else if (one.kind === "picture") chips.append(h("span", "pk-bar-chip", words.picture));
      else if (one.kind === "shelf-item" && one.name) chips.append(h("span", "pk-bar-chip", ...fillNodes(words.shelfItem, { name: labelNode(one.name) })));
    }
    if (chips.children.length > 0) box.append(chips);
    else box.append(h("p", "pk-bar-muted", words.wordsOnly));
    if (line.answerer?.place === "online" && line.keepHere.ok) {
      box.append(
        reg(
          "keep",
          actionWith([words.keepHere], {
            disabled: memory.pending.has(KEEP),
            onClick: () =>
              send(ctx, KEEP, { type: "keep-here" }, render, (result) => {
                if (result.waitingForClick === true) memory.proposed.set(KEEP, []);
              }),
          }),
        ),
      );
      if (memory.proposed.has(KEEP)) box.append(h("p", "pk-bar-status", ctx.words.running.confirm));
      else if (memory.failed.has(KEEP)) box.append(h("p", "pk-bar-status", ctx.words.failed));
    }
    return box;
  };

  const option = (found: Found, index: number): HTMLElement => {
    const key = runKey(found.id);
    const node = h("div", "pk-bar-option");
    node.id = optionId(index);
    node.setAttribute("role", "option");
    node.setAttribute("aria-selected", String(index === active));
    if (index === active) node.classList.add("is-active");
    if (memory.pending.has(key)) node.setAttribute("aria-disabled", "true");
    const kind = found.kind === "unknown" ? null : words.kinds[found.kind];
    const top = h("span", "pk-bar-option-top");
    if (kind) top.append(h("span", "pk-bar-kind", kind));
    top.append(labelNode(found.name, "pk-bar-strong pk-bar-ellipsis-wide"));
    const copy = h("span", "pk-bar-copy", top);
    if (found.place) copy.append(labelNode(found.place, "pk-bar-muted"));
    if (found.needsClick) copy.append(h("span", "pk-bar-muted", words.click));
    node.append(copy);
    node.addEventListener("pointerdown", (event) => event.preventDefault());
    node.addEventListener("click", () => runResult(found));
    return node;
  };

  let wasPending = false;
  const lower = h("div", "pk-bar-ask-lower");
  body.append(field, lower);
  const render = keyedRender(
    lower,
    (reg) => {
      const snap = ctx.snapshot();
      const pending = memory.pending.has(WORDS);
      input.disabled = pending;
      input.setAttribute("aria-expanded", String(results.length > 0));
      if (active >= 0 && results[active]) input.setAttribute("aria-activedescendant", optionId(active));
      else input.removeAttribute("aria-activedescendant");
      const out: (Node | string)[] = [];

      const list = h("div", "pk-bar-options");
      list.id = listId;
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", ctx.words.ask);
      results.forEach((found, index) => list.append(option(found, index)));
      if (results.length > 0) out.push(list);
      else if (looked && failure === null && input.value.trim() !== "") out.push(h("p", "pk-bar-muted", words.none));
      if (failure) out.push(labelNode(failure, "pk-bar-muted"));
      if ([...memory.proposed.keys()].some((key) => key.startsWith("run:"))) {
        const status = h("p", "pk-bar-status", ctx.words.running.confirm);
        status.setAttribute("role", "status");
        out.push(status);
      } else if (results.some((found) => memory.failed.has(runKey(found.id)))) {
        out.push(h("p", "pk-bar-status", ctx.words.failed));
      }
      if (memory.failed.has(WORDS)) {
        const status = h("p", "pk-bar-status", ctx.words.failed);
        status.setAttribute("role", "status");
        out.push(status);
      }

      out.push(where(snap, reg));

      if (snap.answer) {
        out.push(
          h(
            "div",
            "pk-bar-answer",
            h("h3", "pk-bar-answer-head", words.answer),
            h("bdi", "pk-bar-muted pk-bar-asked", snap.answer.question),
            h("bdi", "pk-bar-answer-text", snap.answer.text),
          ),
        );
      }
      // The field is outside the rebuilt part and was disabled while the ask was pending: it takes the focus back.
      if (wasPending && !pending && (document.activeElement === null || document.activeElement === document.body)) input.focus();
      wasPending = pending;
      return out;
    },
    () => input.focus(),
  );
  render();
  return {
    node: body,
    refresh: render,
    hasData: () => true,
    formOpen: () => false,
    closeForm() {},
    focus: () => input.focus(),
  };
}

export const ASK: PanelDef = { title: (words) => words.ask, build: buildAsk, bare: true };
