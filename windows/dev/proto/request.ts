// The request window (10:609), round 10: what an agent wants, said plainly,
// and the four answers to a permission — Allow once, Allow always for this
// (its scope shown), Deny, Deny with a note to the agent — or, for a question
// (Codex asks), the question and its answers.
//
// Nothing is ever allowed without a click on Allow: the window opens with the
// focus on itself (not on a button), Enter does nothing until you have tabbed
// to a button, and Esc only closes it ("Later": the request keeps waiting).
// The head, the agent row, the title, the command box, "Why, in its words"
// and the foot are the file's (10:609); the risk chip, "What it will do", the
// diff, the scope and the note are beyond it.

import { h, t } from "./dom";
import { Orb } from "./orb";
import * as I from "./icons";
import { setTip, iconButton } from "./tip";
import { agentMark, agentLook, type AgentName } from "./agents";

/** What a request may do, from least to most: legible, never alarming. */
export type Risk = "read" | "edit" | "run" | "net" | "ask";
export const RISK: Record<Risk, { label: string; icon: I.IconName; tip: string }> = {
  read: { label: "Reads only", icon: "eye", tip: "It looks at files; nothing is changed" },
  edit: { label: "Changes files", icon: "pencil", tip: "It writes to files in this project" },
  run: { label: "Runs a command", icon: "terminal", tip: "A program runs on this computer" },
  net: { label: "Uses the network", icon: "globe", tip: "It reaches a site on the internet" },
  ask: { label: "A question", icon: "ask", tip: "Nothing runs: it only wants an answer" },
};

export type DiffLine = readonly [" " | "+" | "-", number, string];
export type Tool =
  | { type: "bash"; cmd: string; cwd: string }
  | { type: "edit"; file: string; diff: readonly DiffLine[] }
  | { type: "fetch"; url: string; method: string };

export interface Ask {
  id: string;
  agent: AgentName;
  /** The session (Home's row) and its project folder. */
  session: string;
  project: string;
  kind: "permission" | "question";
  /** The needs-you bar: its title and the line under it. */
  bar: string;
  barWhere: string;
  barMono?: boolean;
  /** The window's title. */
  title: string;
  risk: Risk;
  tool?: Tool;
  /** Files and folders it touches (beyond the tool's own). */
  paths?: readonly string[];
  /** What it will do, in plain words (Peika's, not the agent's). */
  plain: string;
  /** Why, in the agent's words. */
  why?: string;
  /** What "Allow always" covers. */
  scope?: string;
  /** A question's answers (and whether one may be typed). */
  choices?: readonly string[];
  free?: boolean;
  /** For the confirmation: what it does, short ("run npm test"). */
  verb?: string;
}

export type Outcome =
  | { kind: "allow" | "always" | "deny" | "decide"; ask: Ask }
  | { kind: "note"; ask: Ask; note: string }
  | { kind: "answer"; ask: Ask; answer: string };

export interface RequestHooks {
  /** Closed without an answer: it keeps waiting (Esc, ×, Not now). */
  later(): void;
  /** An answer was clicked. The window plays its fold; main.ts does the rest. */
  decide(o: Outcome): void;
  /** ‹ › in the window's queue. */
  step(by: number): void;
}

export interface RequestWindow {
  readonly el: HTMLElement;
  readonly note: HTMLElement;
  readonly orb: Orb;
  /** Draws `ask`, the `i`-th of `n` waiting. */
  show(ask: Ask, i: number, n: number): void;
  /** The window's height as drawn (for the scrim note under it). */
  height(): number;
  /** Puts the focus on the window itself (never on Allow). */
  focus(): void;
  /** Whether an answer is on its way (the fold plays). */
  busy(): boolean;
  reset(): void;
}

const CENTRE = 363; // the file's window: top 170, 386 tall

export function buildRequest(hooks: RequestHooks): RequestWindow {
  const orb = new Orb({ max: 18, margin: 30 });
  orb.el.style.cssText += ";position:absolute;left:0;top:0;pointer-events:none";

  const later = iconButton("x", "Later (Esc): close, it keeps waiting", () => hooks.later(), "ib ghost rq-x");
  const qPrev = iconButton("left", "The one before (←)", () => hooks.step(-1), "ib ghost rq-q");
  const qNext = iconButton("right", "The next one (→)", () => hooks.step(1), "ib ghost rq-q");
  const qText = h("span", { class: "m11 c2 num" }, "");
  const queue = h("div", { class: "rq-queue", hidden: true }, qPrev, qText, qNext);
  const head = h(
    "div",
    { class: "head" },
    t("sb13 c1", "Peika", 44, 14),
    h("div", { class: "rq-trust" }, queue, h("span", { class: "rq-lock" }, I.lock(), h("span", { class: "m11 c2" }, "Only Peika draws this window")), later),
  );

  // Who asks: the agent's mark, its name, where, and how much it may do.
  const markBox = h("span", { class: "rq-mark" });
  const who = h("span", { class: "sb14 c1" }, "");
  const where = h("span", { class: "r12 c2" }, "");
  const riskIc = h("span", { class: "rq-risk-ic" });
  const riskText = h("span", { class: "sb12" }, "");
  const risk = h("span", { class: "rq-risk", tabindex: "0", role: "note" }, riskIc, riskText);
  const whoRow = h("div", { class: "rq-who" }, markBox, h("div", { class: "rq-who-t" }, who, where), risk);
  const title = h("div", { class: "b24 c1 rq-title" }, "");

  // The tool: a command, a file's change, a page.
  const tool = h("div", { class: "rq-tool stroke" });
  const paths = h("div", { class: "rq-paths" });
  const plainText = h("span", { class: "r14 c1" }, "");
  const plain = h("div", { class: "rq-sec" }, h("span", { class: "sb12 c2" }, "What it will do"), plainText);
  const whyText = h("span", { class: "r14 c1" }, "");
  const whyLabel = h("span", { class: "sb12 c2" }, "Why, in its words");
  const why = h("div", { class: "rq-sec" }, whyLabel, whyText);

  // A question: its answers, or your own words.
  const choiceRow = h("div", { class: "rq-choices" });
  const answerIn = h("input", { class: "rq-input m14", type: "text", spellcheck: "false", autocomplete: "off", placeholder: "Or type your own answer" });
  const answerBox = h("div", { class: "rq-answer" }, choiceRow, answerIn);
  let picked = "";

  // Deny with a note: a line for the agent, under the body.
  const noteIn = h("input", { class: "rq-input m14", type: "text", spellcheck: "false", autocomplete: "off" });
  const noteSend = h("button", { class: "rbtn deny sm", type: "button" }, "Deny and send");
  const noteRow = h("div", { class: "rq-note" }, h("span", { class: "sb12 c2" }, ""), h("div", { class: "rq-note-in" }, noteIn, noteSend));
  const noteLabel = noteRow.firstChild as HTMLElement;

  const body = h("div", { class: "rq-body" }, whoRow, title, tool, paths, plain, why, answerBox, noteRow);

  // The foot: a permission's four answers, or a question's.
  const deny = h("button", { class: "rbtn deny", type: "button" }, "Deny");
  const noteBtn = iconButton("chat", "Deny with a note to the agent", () => toggleNote(), "rbtn deny ico");
  const alwaysSub = h("span", { class: "m11 rq-scope" }, "");
  const always = h("button", { class: "rbtn always two", type: "button" }, h("span", {}, "Allow always"), alwaysSub);
  const allow = h("button", { class: "rbtn allow", type: "button" }, h("span", {}, "Allow once"), h("span", { class: "kbd sm sb10" }, "Enter"));
  const notNow = h("button", { class: "rbtn ghost", type: "button" }, "Not now");
  const decideBtn = h("button", { class: "rbtn always", type: "button" }, "Let it choose");
  const send = h("button", { class: "rbtn allow", type: "button" }, h("span", {}, "Send answer"), h("span", { class: "kbd sm sb10" }, "Enter"));
  const permFoot = h("div", { class: "rq-acts" }, h("div", { class: "rq-pair" }, deny, noteBtn), h("i", { class: "rq-gap" }), always, allow);
  const askFoot = h("div", { class: "rq-acts" }, notNow, h("i", { class: "rq-gap" }), decideBtn, send);
  const foot = h("div", { class: "foot" }, permFoot, askFoot);

  const el = h("div", { id: "req", class: "stroke", role: "dialog", tabindex: "-1" }, head, orb.el, body, foot);
  const note = t("m12", "Peika never presses Allow for you. Voice and the bar can only bring this window up.", 0, 0);
  note.id = "reqNote";

  let cur: Ask | null = null;
  let busy = false;

  /** A choice made: the button says so, then the window folds (main.ts). */
  const choose = (b: HTMLButtonElement, label: string, o: Outcome): void => {
    if (busy || !cur) return;
    busy = true;
    el.classList.add("deciding");
    b.classList.add("chosen");
    const first = b.firstElementChild ?? b;
    if (first.firstChild) first.firstChild.textContent = label;
    else first.textContent = label;
    hooks.decide(o);
  };
  deny.addEventListener("click", () => cur && choose(deny, "Denied", { kind: "deny", ask: cur }));
  always.addEventListener("click", () => cur && choose(always, "Always allowed", { kind: "always", ask: cur }));
  allow.addEventListener("click", () => cur && choose(allow, "Allowed", { kind: "allow", ask: cur }));
  notNow.addEventListener("click", () => hooks.later());
  decideBtn.addEventListener("click", () => cur && choose(decideBtn, "Left to it", { kind: "decide", ask: cur }));
  const sendAnswer = (): void => {
    const a = answerIn.value.trim() || picked;
    if (!a || !cur) return;
    choose(send, "Sent", { kind: "answer", ask: cur, answer: a });
  };
  send.addEventListener("click", sendAnswer);
  const sendNote = (): void => {
    if (!cur) return;
    const n = noteIn.value.trim();
    choose(noteSend, "Sent", n ? { kind: "note", ask: cur, note: n } : { kind: "deny", ask: cur });
  };
  noteSend.addEventListener("click", sendNote);

  function toggleNote(open = !el.classList.contains("noting")): void {
    el.classList.toggle("noting", open);
    noteBtn.classList.toggle("on", open);
    setTip(noteBtn, open ? "Deny without a note" : "Deny with a note to the agent");
    if (open) noteIn.focus();
    else {
      noteIn.value = "";
      syncNote();
    }
    place();
  }
  const syncNote = (): void => {
    noteSend.textContent = noteIn.value.trim() ? "Deny and send" : "Deny";
  };
  noteIn.addEventListener("input", syncNote);
  // The fields: typing stays here. Enter in the note sends it (a no, never a
  // yes); Enter in the answer sends the answer you typed; Esc leaves the field.
  for (const f of [noteIn, answerIn]) {
    f.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        if (f === noteIn) sendNote();
        else sendAnswer();
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (f === noteIn) {
          toggleNote(false);
          noteBtn.focus();
        } else {
          f.value = "";
          syncSend();
          el.focus();
        }
      }
    });
  }
  const syncSend = (): void => {
    const has = Boolean(answerIn.value.trim() || picked);
    send.disabled = !has;
    for (const c of choiceRow.children) c.classList.toggle("picked", !answerIn.value.trim() && (c as HTMLElement).dataset.v === picked);
  };
  answerIn.addEventListener("input", syncSend);

  function drawTool(a: Ask): void {
    tool.replaceChildren();
    const tl = a.tool;
    tool.hidden = !tl;
    tool.className = `rq-tool stroke${tl ? ` t-${tl.type}` : ""}`;
    if (!tl) return;
    if (tl.type === "bash") {
      tool.append(
        h("div", { class: "rq-cmd" }, h("span", { class: "mono14", style: "color:#5eead4" }, "$"), h("span", { class: "mono14 c1" }, tl.cmd)),
        h("div", { class: "mono12 c2" }, `in ${tl.cwd}`),
      );
    } else if (tl.type === "fetch") {
      tool.append(
        h("div", { class: "rq-cmd" }, h("span", { class: "rq-tic" }, I.icon("globe", 14)), h("span", { class: "mono14 c1 rq-url" }, tl.url)),
        h("div", { class: "mono12 c2" }, `${tl.method} · reads the page, sends nothing of yours`),
      );
    } else {
      const add = tl.diff.filter((d) => d[0] === "+").length;
      const del = tl.diff.filter((d) => d[0] === "-").length;
      tool.append(
        h(
          "div",
          { class: "rq-file" },
          h("span", { class: "rq-tic" }, I.icon("pencil", 14)),
          h("span", { class: "mono12 c1" }, tl.file),
          h("i", { style: "flex:1" }),
          h("span", { class: "mono12 add" }, `+${add}`),
          h("span", { class: "mono12 del" }, `−${del}`),
        ),
        h(
          "div",
          { class: "rq-diff" },
          ...tl.diff.map(([k, n, text]) =>
            h("div", { class: `dl ${k === "+" ? "add" : k === "-" ? "del" : ""}` }, h("span", { class: "ln mono12" }, String(n)), h("span", { class: "sg mono12" }, k === " " ? "" : k === "-" ? "−" : "+"), h("span", { class: "mono12" }, text)),
          ),
        ),
      );
    }
  }

  /** Centred where the file's window is, as tall as it needs; the note under it. */
  function place(): void {
    const hh = el.offsetHeight || 386;
    const top = Math.max(84, Math.round(CENTRE - hh / 2));
    el.style.top = `${top}px`;
    note.style.top = `${top + hh + 61}px`;
  }

  return {
    el,
    note,
    orb,
    show(a, i, n) {
      cur = a;
      busy = false;
      el.classList.remove("deciding", "noting");
      noteBtn.classList.remove("on");
      for (const b of el.querySelectorAll(".chosen")) b.classList.remove("chosen");
      (deny.firstChild as Text).textContent = "Deny";
      (always.firstElementChild as HTMLElement).textContent = "Allow always";
      (allow.firstElementChild as HTMLElement).textContent = "Allow once";
      (send.firstElementChild as HTMLElement).textContent = "Send answer";
      decideBtn.textContent = `Let ${a.agent} choose`;
      noteIn.value = "";
      syncNote();
      const q = a.kind === "question";
      el.classList.toggle("q", q);
      el.setAttribute("aria-label", a.title);
      markBox.replaceChildren(agentMark(a.agent, 30));
      who.textContent = a.agent;
      where.textContent = `in ${a.project} · ${a.session} · just now`;
      const r = RISK[a.risk];
      risk.className = `rq-risk r-${a.risk}`;
      riskIc.replaceChildren(I.icon(r.icon, 14));
      riskText.textContent = r.label;
      setTip(risk, r.tip);
      title.textContent = a.title;
      drawTool(a);
      paths.replaceChildren(...(a.paths ?? []).map((p) => h("span", { class: "rq-path mono12" }, p)));
      paths.hidden = !a.paths?.length;
      if (a.paths?.length) paths.prepend(h("span", { class: "sb12 c2" }, "Touches"));
      plainText.textContent = a.plain;
      plain.hidden = !a.plain;
      whyLabel.textContent = q ? "Why it asks" : "Why, in its words";
      whyText.textContent = a.why ? `“${a.why}”` : "";
      why.hidden = !a.why;
      // The scope of "always", in its own small line on the button.
      alwaysSub.textContent = a.scope ?? "";
      setTip(always, a.scope ? `Allow from now on: ${a.scope}` : "Allow from now on");
      setTip(allow, `Allow this once${a.verb ? `: ${a.verb}` : ""}`);
      setTip(deny, `Deny: ${a.agent} won’t ${a.verb ?? "do it"}`);
      noteLabel.textContent = `A note to ${a.agent}, with the no`;
      noteIn.placeholder = `e.g. “Run only the timetable tests”`;
      // A question.
      picked = "";
      answerIn.value = "";
      choiceRow.replaceChildren(
        ...(a.choices ?? []).map((c) => {
          const b = h("button", { class: "choice rim", type: "button" }, c);
          b.dataset.v = c;
          b.addEventListener("click", () => {
            picked = picked === c ? "" : c;
            answerIn.value = "";
            syncSend();
          });
          return b;
        }),
      );
      answerIn.hidden = !a.free;
      syncSend();
      // The queue.
      queue.hidden = n < 2;
      qText.textContent = `${i + 1} of ${n}`;
      // The look follows the agent: its colour tints the window's top light.
      el.style.setProperty("--agent", agentLook(a.agent).color);
      place();
    },
    height: () => el.offsetHeight,
    focus() {
      el.focus({ preventScroll: true });
    },
    busy: () => busy,
    reset() {
      busy = false;
      el.classList.remove("deciding");
    },
  };
}
