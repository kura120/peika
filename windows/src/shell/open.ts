// State 3 of the island: open. Everything shown comes from the snapshot; the
// only local state is what the user is doing right now (which row is picked,
// what is typed, whether a send is under way). Parts are rebuilt when their
// data changes; the line is built once so typing is never interrupted.

import type { Ask, SessionRow, Snapshot, ThemeHost } from "../contract/index";
import { smallDot, button, iconButton } from "./controls";
import { bdi, data, el, filled, islandDotState, safeColor, sizedDot } from "./closed";
import { ICONS } from "./icons";
import type { Words } from "./words";

export interface OpenOptions {
  /** Development only: what the user is sharing, such as "Sees VS Code · views.ts". No data says so yet. */
  sharing?: string;
  /** Called when the user closes the island from inside it. */
  onClose(): void;
  /** The words of the island in the language being drawn. */
  words: Words["island"];
}

export interface OpenView {
  readonly node: HTMLElement;
  update(change: Partial<Snapshot>): void;
  focusLine(): void;
  dispose(): void;
}

/** Whoever needs the user first, then the order the host gave. */
export function orderSessions(sessions: readonly SessionRow[]): SessionRow[] {
  return [...sessions.filter((row) => row.state === "needs-you"), ...sessions.filter((row) => row.state !== "needs-you")];
}

export function createOpen(host: ThemeHost, options: OpenOptions): OpenView {
  const words = options.words;
  let snap = host.snapshot();
  let alive = true;
  let selectedId: string | null = null;
  let target: string | null = null;
  let pending = false;
  let error = "";
  let hiddenAnswer: string | null = null;
  /** Buttons built in the last pass, by key, so focus can come back after a rebuild. */
  let keyed = new Map<string, HTMLElement>();

  const node = el("section", "pk-open");
  node.setAttribute("aria-label", words.name);
  const bar = el("div", "pk-open-bar");
  const body = el("div", "pk-open-body");
  const list = el("div", "pk-open-list");
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", words.sessionsLabel);
  const detail = el("div", "pk-open-detail");
  const strip = el("div");
  const lineWrap = el("div", "pk-open-linewrap");
  body.append(list, detail);
  node.append(bar, body, strip, lineWrap);

  /** Runs an ask that has nothing to show but a failure. */
  const act = (ask: Ask): void => {
    host.ask(ask).then(
      (result) => {
        if (!alive || result.ok) return;
        error = result.reason;
        drawLine();
      },
      () => {
        if (!alive) return;
        error = words.failedAsk;
        drawLine();
      },
    );
  };

  const selected = (): SessionRow | null => {
    const rows = orderSessions(snap.sessions);
    return rows.find((row) => row.id === selectedId) ?? rows[0] ?? null;
  };

  /** Rebuilds one part and puts focus back on the control that had it. */
  const rebuild = (name: string, region: HTMLElement, build: () => (Node | string)[]): void => {
    const active = (document as { activeElement?: Element | null }).activeElement ?? null;
    let key: string | null = null;
    if (active) for (const [k, v] of keyed) if (v === active) key = k;
    for (const k of [...keyed.keys()]) if (k.startsWith(`${name}:`)) keyed.delete(k);
    region.replaceChildren(...build());
    if (key) keyed.get(key)?.focus();
  };
  const remember = <T extends HTMLElement>(name: string, id: string, control: T): T => {
    keyed.set(`${name}:${id}`, control);
    return control;
  };

  // 1. Top bar
  const drawBar = (): void => {
    rebuild("bar", bar, () => {
      const recap = el("button", "pk-open-recap");
      recap.type = "button";
      recap.addEventListener("click", options.onClose);
      // A plain space follows the label and each separator, so the line breaks and reads the same in either direction.
      recap.append(el("span", "pk-open-recap-lead", words.whileOut), " ");
      const items = snap.waiting.filter((item) => item.kind !== "watch");
      if (items.length === 0) {
        recap.replaceChildren(el("span", "pk-open-recap-lead", words.nothingWaiting));
      }
      items.forEach((item, i) => {
        if (i > 0) recap.append(el("span", "pk-open-recap-lead", words.listSeparator), " ");
        recap.append(data("span", item.kind === "needs-you" ? "pk-open-recap-needs" : "pk-open-recap-done", item.text));
      });
      const gear = iconButton("gear", words.settings, { onClick: () => act({ type: "open-settings" }) });
      return [sizedDot(islandDotState(snap)), remember("bar", "recap", recap), el("span", "pk-spacer"), remember("bar", "gear", gear)];
    });
  };

  // 2a. The list
  const statusOf = (row: SessionRow): HTMLElement | null => {
    switch (row.state) {
      case "needs-you":
        return el("span", "pk-open-status pk-open-status-needs", words.needsYou);
      case "done": {
        const status = el("span", "pk-open-status pk-open-status-muted");
        status.append(ICONS.ok(), words.done);
        return status;
      }
      case "working":
        return el("span", "pk-open-status pk-open-status-muted", words.working);
      case "failed":
        return el("span", "pk-open-status pk-open-status-failed", words.failed);
      default:
        return null;
    }
  };

  const drawList = (): void => {
    rebuild("list", list, () => {
      const parts: HTMLElement[] = [];
      const current = selected();
      for (const row of orderSessions(snap.sessions)) {
        const item = el("button", row.id === current?.id ? "pk-open-row is-selected" : "pk-open-row");
        item.type = "button";
        item.setAttribute("aria-pressed", String(row.id === current?.id));
        const mark = smallDot("row");
        mark.style.background = safeColor(row.agent.color);
        const text = el("span", "pk-open-row-text");
        text.append(data("span", "pk-open-row-title", row.title), data("span", "pk-open-row-agent", row.agent.name));
        item.append(mark, text);
        const status = statusOf(row);
        if (status) item.append(status);
        item.addEventListener("click", () => {
          selectedId = row.id;
          hiddenAnswer = snap.answer?.id ?? hiddenAnswer;
          drawList();
          drawDetail();
        });
        parts.push(remember("list", `row-${row.id}`, item));
      }
      const watching = snap.waiting.filter((item) => item.kind === "watch");
      if (watching.length > 0) {
        parts.push(el("div", "pk-open-rule"));
        for (const item of watching) {
          const row = el("div", "pk-open-watch");
          const eye = ICONS.eye();
          const text = el("span", "pk-open-row-text");
          text.append(data("span", "pk-open-watch-title", item.text));
          if (item.detail) text.append(data("span", "pk-open-row-agent", item.detail));
          row.append(eye, text);
          parts.push(row);
        }
      }
      return parts;
    });
  };

  // 2b. The detail, or the answer in its place
  const drawDetail = (): void => {
    rebuild("detail", detail, () => {
      const answer = snap.answer;
      if (answer && answer.id !== hiddenAnswer) {
        detail.className = "pk-open-detail pk-open-answer";
        const label = data("p", "pk-open-question", answer.question);
        label.setAttribute("aria-label", words.answerLabel);
        const actions = el("div", "pk-open-actions");
        actions.append(
          button(words.showMe, { kind: "primary", disabled: true }),
          button(words.pin, { disabled: true }),
          button(words.haveItFixed, { kind: "quiet", disabled: true }),
        );
        return [label, data("p", "pk-open-sentence", answer.text), actions];
      }
      detail.className = "pk-open-detail";
      const row = selected();
      if (!row) return [el("p", "pk-open-sentence pk-open-muted", words.noSessions)];
      const actions = el("div", "pk-open-actions");
      const open = button(words.open, { kind: "primary", onClick: () => act({ type: "open-session", id: row.id }) });
      open.append(ICONS.out());
      const tell = button(words.tellIt, {
        kind: "quiet",
        onClick: () => {
          target = row.id;
          drawLine();
          input.focus();
        },
      });
      actions.append(
        remember("detail", "open", open),
        button(words.terminal, { disabled: true }),
        remember("detail", "tell", tell),
      );
      return [row.detail ? data("p", "pk-open-sentence", row.detail) : el("p", "pk-open-sentence", words.noDetail), actions];
    });
  };

  // 3. Bottom strip: what is being watched and wants a look
  const drawStrip = (): void => {
    const items = snap.waiting.filter((item) => item.kind === "watch" && item.attention);
    if (items.length === 0) {
      strip.className = "";
      strip.replaceChildren();
      return;
    }
    strip.className = "pk-open-strip";
    strip.replaceChildren(
      ...items.map((item) => {
        // No ask opens a watched thing yet, so these stay disabled.
        const watch = button("", { kind: "quiet", disabled: true });
        watch.replaceChildren(bdi(item.text));
        watch.className = "pk-btn pk-btn-quiet pk-open-stripbtn";
        return watch;
      }),
    );
  };

  // 4. The line
  const form = el("form", "pk-open-line");
  const chipSlot = el("span", "pk-open-chipslot");
  const inputId = `pk-line-${Math.random().toString(36).slice(2, 8)}`;
  const label = el("label", "pk-hidden", words.askLabel);
  label.htmlFor = inputId;
  const input = el("input", "pk-open-input");
  input.id = inputId;
  input.type = "text";
  input.placeholder = words.placeholder;
  input.autocomplete = "off";
  const mic = iconButton("mic", words.mic, { disabled: true });
  const send = el("button", "pk-send");
  send.type = "submit";
  send.setAttribute("aria-label", words.send);
  send.append(ICONS.send());
  const errorSlot = el("div");
  form.append(chipSlot, label, input, mic, send);
  lineWrap.append(form, errorSlot);

  function drawLine(): void {
    send.disabled = pending;
    const row = target ? snap.sessions.find((r) => r.id === target) ?? null : null;
    if (target && !row) target = null;
    if (row) {
      const tag = el("span", "pk-chip pk-chip-to");
      tag.style.setProperty("--agent", safeColor(row.agent.color));
      const mark = smallDot("row");
      mark.style.background = safeColor(row.agent.color);
      const remove = el("button", "pk-chip-x");
      remove.type = "button";
      remove.setAttribute("aria-label", words.removeTarget);
      remove.append(ICONS.x());
      remove.addEventListener("click", () => {
        target = null;
        drawLine();
        input.focus();
      });
      const to = el("span");
      to.append(...filled(words.toTarget, { title: row.title, agent: row.agent.name }));
      tag.append(mark, to, remove);
      chipSlot.replaceChildren(tag);
    } else if (options.sharing) {
      chipSlot.replaceChildren(data("span", "pk-chip", options.sharing));
    } else {
      chipSlot.replaceChildren();
    }
    if (error) {
      errorSlot.className = "pk-open-error";
      errorSlot.setAttribute("role", "alert");
      errorSlot.replaceChildren(bdi(error));
    } else {
      errorSlot.className = "";
      errorSlot.removeAttribute("role");
      errorSlot.textContent = "";
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (text === "" || pending) return;
    pending = true;
    error = "";
    drawLine();
    const to = target ? ({ kind: "session", id: target } as const) : ({ kind: "peika" } as const);
    host.ask({ type: "send-words", text, to }).then(
      (result) => {
        if (!alive) return;
        pending = false;
        if (result.ok) {
          input.value = "";
          target = null;
        } else {
          error = result.reason;
        }
        drawLine();
      },
      () => {
        if (!alive) return;
        pending = false;
        error = words.failedAsk;
        drawLine();
      },
    );
  });

  const drawAll = (): void => {
    drawBar();
    drawList();
    drawDetail();
    drawStrip();
    drawLine();
  };
  drawAll();

  return {
    node,
    update(change) {
      snap = host.snapshot();
      if ("sessions" in change || "waiting" in change) {
        drawBar();
        drawList();
      }
      if ("sessions" in change || "answer" in change) drawDetail();
      if ("waiting" in change) drawStrip();
      if ("sessions" in change) drawLine();
    },
    focusLine: () => input.focus(),
    dispose() {
      alive = false;
      keyed = new Map();
      node.remove();
    },
  };
}
