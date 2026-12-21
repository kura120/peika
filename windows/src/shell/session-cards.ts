// What a session is, does and touched: the three cards at the side of a
// session's detail and of Chats. Its agent, folder, branch and model, with Open
// in terminal and Stop when they can be done; its last steps, newest first; the
// files it changed, with Review changes and the sheet that lists them all.
// They show what the host says and ask for nothing on their own.

import type { Label, SessionDetail, ThemeHost } from "../contract/index";
import { agentMarkOf } from "./agent-mark";
import { h, send, type BarWords, type Memory } from "./bar-dom";
import { diffView, edgeFade, editPill, toolIcon, touchedOf, type ConvoDeps } from "./convo";
import { convoIcon } from "./convo-icons";
import { fill } from "./locale";
import { card, pbutton, pibutton } from "./page";
import { setTip } from "./tip";

export interface SessionCardsDeps extends ConvoDeps {
  readonly memory: Memory;
  readonly ask: ThemeHost["ask"];
}

/** What the cards show, read each time they are drawn. */
export interface SessionView {
  detail(): SessionDetail | undefined;
  agent(): string;
  /** What is known without a detail. */
  known(): { readonly folder: Label | null; readonly branch: Label | null; readonly model: Label | null };
  /** The running session to bring forward, or null. */
  session(): string | null;
  /** The detail is on its way: the cards keep their places. */
  reading(): boolean;
  /** What the activity says when there is no detail. */
  nothing(): string;
  stop(): { readonly tip: string; readonly pending: boolean; run(): void } | null;
}

export interface SessionCards {
  /** The cards, in their order. */
  readonly els: readonly HTMLElement[];
  /** The changes, for the card it lies over. */
  readonly sheet: HTMLElement;
  draw(): void;
  /** Another session is shown: the sheet and the note go. */
  reset(): void;
  /** Esc: closes the sheet if it is open (true), else nothing (false). */
  back(): boolean;
}

const span = (cls: string, value: string): HTMLSpanElement => h("span", cls, value);

export const minutesOf = (m: number, w: BarWords["chats"]["detail"]): string => (m < 60 ? fill(w.mins, { n: m }) : fill(w.hoursMins, { h: Math.floor(m / 60), m: m % 60 }));
export const isBusy = (d: SessionDetail | undefined): boolean => d?.parts.some((p) => (p.kind === "agent" && p.streaming) || (p.kind === "tool" && p.live)) ?? false;

export function buildSessionCards(deps: SessionCardsDeps, v: SessionView): SessionCards {
  const { own, words } = deps;
  const w = words.chats.detail;
  let sheetOpen = false;

  // ── about ──
  const kv = (label: string, val: HTMLElement): HTMLElement => h("div", "pk-d-kv", h("span", "pk-d-k pk-m12 pk-c2", label), val);
  const agentV = h("span", "pk-m12 pk-c1 pk-d-v pk-d-agent");
  const folderV = h("bdi", "pk-mono12 pk-c1 pk-d-v");
  const branchV = h("bdi", "pk-mono12 pk-c1 pk-d-v");
  const modelV = h("bdi", "pk-m12 pk-c1 pk-d-v");
  const kvs = h("div", "pk-d-kvs");
  const termNote = span("pk-r12 pk-c2 pk-d-note", "");
  const termBtn = pbutton("pk-d-act", () => openTerminal(), own, convoIcon("agents"), span("", w.openTerminal));
  setTip(termBtn, w.openTerminalTip, false);
  const stopBtn = pbutton("pk-d-act pk-pb-red", () => v.stop()?.run(), own, convoIcon("stop"), span("", w.stop));
  const acts = h("div", "pk-d-acts", termBtn, stopBtn);
  const about = card("pk-d-about", h("div", "pk-pc-hd", span("pk-b13 pk-c1", w.label)), kvs, acts, termNote);

  // ── activity ──
  const actList = h("div", "pk-d-feed");
  const actScroll = h("div", "pk-d-feed-sc", actList);
  const fadeAct = edgeFade(own, actScroll, actList, 22);
  const liveTag = span("pk-m11 pk-d-live", w.live);
  const activity = card("pk-d-activity", h("div", "pk-pc-hd", span("pk-b13 pk-c1", w.activity), liveTag), actScroll);

  // ── files ──
  const fileCount = span("pk-sb12 pk-c2", "");
  const pills = h("div", "pk-d-pills");
  const reviewBtn = pbutton("pk-d-review", () => openSheet(), own, convoIcon("diff"), span("", w.review));
  setTip(reviewBtn, w.reviewTip, false);
  const files = card("pk-d-files", h("div", "pk-pc-hd", span("pk-b13 pk-c1", w.files), fileCount), pills, reviewBtn);

  // ── the changes sheet ──
  const sheetList = h("div", "pk-d-sheet-list");
  const sheetSc = h("div", "pk-d-sheet-sc", sheetList);
  edgeFade(own, sheetSc, sheetList);
  const sheetTitle = span("pk-sb14 pk-c1", "");
  const sheetSub = span("pk-m12 pk-c2", "");
  const sheetClose = pibutton(own, "x", w.closeChanges, "pk-pib-sq pk-pib-sm", () => closeSheet());
  const sheet = h("div", "pk-pc pk-d-sheet", h("span", "pk-pc-sh"), h("span", "pk-pc-fill"), h("div", "pk-d-sheet-hd", convoIcon("diff"), h("div", "pk-d-sheet-t", sheetTitle, sheetSub), sheetClose), sheetSc);
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-label", w.changes);

  function openTerminal(): void {
    const id = v.session();
    if (id === null) return;
    const key = `detail:term:${id}`;
    send({ memory: deps.memory, ask: deps.ask, own }, key, { type: "open-session", id }, () => {
      termNote.textContent = deps.memory.failed.has(key) ? words.failed : "";
    });
  }

  function drawAbout(): void {
    const d = v.detail();
    const known = v.known();
    const at = { folder: d?.folder ?? known.folder, branch: d?.branch ?? known.branch, model: d?.model ?? known.model };
    const name = v.agent();
    agentV.replaceChildren(agentMarkOf(name, 16), name);
    const set = (el: HTMLElement, value: Label | null): void => void (el.textContent = value?.text ?? "");
    set(folderV, at.folder);
    set(branchV, at.branch);
    set(modelV, at.model);
    kvs.replaceChildren(
      kv(w.agent, agentV),
      ...(at.folder ? [kv(w.folder, folderV)] : []),
      ...(at.branch ? [kv(w.branch, branchV)] : []),
      ...(at.model ? [kv(w.model, modelV)] : []),
    );
    termBtn.hidden = v.session() === null;
    const stop = v.stop();
    stopBtn.hidden = stop === null;
    if (stop) {
      stopBtn.disabled = stop.pending;
      setTip(stopBtn, stop.tip, false);
    }
    acts.hidden = termBtn.hidden && stopBtn.hidden;
    liveTag.classList.toggle("on", isBusy(d));
  }
  function drawFeed(): void {
    const d = v.detail();
    if (d === undefined) {
      actList.replaceChildren(span("pk-r12 pk-c2 pk-d-pad", v.nothing()));
      fadeAct();
      return;
    }
    const byId = new Map(d.parts.flatMap((p) => (p.kind === "tool" ? [[p.id, p] as const] : [])));
    const steps = [...d.steps].reverse();
    actList.replaceChildren(
      ...steps.map((step) => {
        const part = byId.get(step.id);
        const more = Boolean(part && (part.output || part.edits.length));
        const live = step.state === "working";
        const line = h(
          more ? "button" : "div",
          "pk-d-step",
          h("i", `pk-tr-ic${live ? " live" : ""}`, toolIcon(part?.tool ?? "other")),
          h("span", "pk-d-step-t", h("bdi", "pk-m12 pk-c1 pk-d-step-l", step.label.text), live ? span("pk-m11 pk-c2 pk-work", words.chats.convo.working) : part?.result ? span(`pk-m11 ${part.ok ? "pk-c2" : "pk-bad"}`, part.result.text) : ""),
          span("pk-m11 pk-c2 pk-num pk-d-step-at", live || !part ? w.now : Math.round((deps.now() - part.at) / 60000) < 1 ? w.now : minutesOf(Math.round((deps.now() - part.at) / 60000), w)),
        );
        const wrap = h("div", "pk-d-stepw", line);
        if (more && part) {
          (line as HTMLButtonElement).type = "button";
          line.setAttribute("aria-expanded", "false");
          own.listen(line, "click", () => {
            const open = wrap.classList.toggle("open");
            line.setAttribute("aria-expanded", String(open));
            if (open) {
              const body = h("div", "pk-d-step-body");
              for (const e of part.edits) body.append(h("div", "pk-d-mini-hd pk-mono12 pk-c2", e.file.text), diffView(e, words.chats.convo));
              if (part.output && !part.edits.length) body.append(h("pre", "pk-tr-out", part.output.text));
              wrap.append(body);
            } else wrap.querySelector(".pk-d-step-body")?.remove();
          });
        }
        return wrap;
      }),
    );
    fadeAct();
  }
  function drawFiles(): void {
    const d = v.detail();
    const list = d ? (d.touched.length ? d.touched : touchedOf(d.parts)) : [];
    fileCount.textContent = d ? String(list.length) : "";
    pills.replaceChildren(...list.map((e) => editPill(deps, e, () => openSheet(e.file.text))));
    if (d && !list.length) pills.append(span("pk-r12 pk-c2", w.noFiles));
    // Review changes is there only when the host lists every change file by file.
    reviewBtn.hidden = !(d?.review.ok ?? false);
    reviewBtn.disabled = list.length === 0;
    files.hidden = d === undefined && !v.reading();
  }

  function openSheet(path?: string): void {
    const d = v.detail();
    const list = d ? (d.touched.length ? d.touched : touchedOf(d.parts)) : [];
    if (list.length === 0) return;
    const add = list.reduce((n, e) => n + e.add, 0);
    const del = list.reduce((n, e) => n + e.del, 0);
    sheetTitle.textContent = d?.branch ? fill(w.changesOn, { branch: d.branch.text }) : w.changes;
    sheetSub.textContent = fill(list.length === 1 ? w.changesCountOne : w.changesCount, { n: list.length, add, del });
    sheetList.replaceChildren(
      ...list.map((e) => {
        const fileEl = h(
          "div",
          "pk-d-file",
          h("div", "pk-d-file-hd", convoIcon("file", 14), span("pk-mono12 pk-c1", e.file.text), ...(e.isNew ? [span("pk-ep-new pk-sb10", words.chats.convo.isNew)] : []), h("i", "pk-grow"), span("pk-ep-add pk-m11 pk-num", `+${e.add}`), span("pk-ep-del pk-m11 pk-num", `−${e.del}`)),
          diffView(e, words.chats.convo),
        );
        fileEl.dataset["file"] = e.file.text;
        return fileEl;
      }),
    );
    sheetOpen = true;
    sheet.classList.add("on");
    sheetSc.scrollTop = 0;
    if (path) [...sheetList.querySelectorAll<HTMLElement>(".pk-d-file")].find((n) => n.dataset["file"] === path)?.scrollIntoView?.({ block: "start" });
    sheetClose.focus({ preventScroll: true });
  }
  function closeSheet(): void {
    sheetOpen = false;
    sheet.classList.remove("on");
  }

  return {
    els: [about, activity, files],
    sheet,
    draw() {
      drawAbout();
      drawFeed();
      drawFiles();
      if (sheetOpen && !v.detail()) closeSheet();
    },
    reset() {
      closeSheet();
      termNote.textContent = "";
    },
    back() {
      if (!sheetOpen) return false;
      closeSheet();
      reviewBtn.focus({ preventScroll: true });
      return true;
    },
  };
}
