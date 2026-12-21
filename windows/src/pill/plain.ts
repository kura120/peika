// The Flow pill of the Plain theme (pill/main.ts picks it): the same window
// (pill.html, src-tauri/src/flow/pill.rs) and the same events as Classic, with
// the plain card (shell/pill-card.ts) in it. `flow-pill` says what to show, the
// speech service's `dictation` events give the level of the voice, and Cancel
// and Paste go to the same commands. The window takes no focus: the words go to
// the window the user is typing in, so the card's buttons never take the
// keyboard (the card stops the pointer-down).
//
// At rest nothing runs here: the card has no frame loop and its only timers are
// the bars' settling, which stop when the card is hidden.

import "../shell/tokens.css";
import "../shell/font.css";
import "../shell/glass-tokens.css";
import "../shell/bar-rest.css";
import "../shell/controls.css";
import "../shell/pill-card.css";
import "./plain.css";

import { Bridge, IS_TAURI, onEvent } from "../core/bridge";
import type { FlowPillState } from "../core/flow";
import type { Settings } from "../core/state";
import { applyDocumentLanguage, loadLanguage, resolveLanguage, setLanguage, systemLanguages, type Language } from "../i18n/i18n";
import { drawPillCard, type PillCard, type PillView } from "../shell/pill-card";
import { loadWords, wordsLoaded } from "../shell/words";

interface Heard {
  id: number;
  phase: string;
  level: number;
}

const HIDDEN: FlowPillState = { state: "hidden", id: 0, message: "", detail: "" };

const viewOf = (s: FlowPillState): PillView => ({ state: s.state, message: s.message, detail: s.detail });

export class PlainPill {
  private card: PillCard;
  private state: FlowPillState = HIDDEN;
  private locale: Language;

  constructor(
    private root: HTMLElement,
    language: string,
  ) {
    this.locale = resolveLanguage(language, systemLanguages());
    setLanguage(this.locale);
    applyDocumentLanguage();
    this.card = this.draw();
    this.read(this.locale);
    document.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private draw(): PillCard {
    const card = drawPillCard(
      { onCancel: () => void Bridge.flowPillCancel(), onPaste: () => void Bridge.flowPillFinish() },
      { locale: this.locale, dog: true },
    );
    this.root.classList.add("pk-look");
    this.root.dataset["look"] = "glass";
    this.root.replaceChildren(card.node);
    return card;
  }

  async start(): Promise<void> {
    // Listening before asking: nothing sent in between is lost.
    await onEvent<FlowPillState>("flow-pill", (s) => this.apply(s));
    await onEvent<Heard>("dictation", (e) => this.heard(e));
    await onEvent<Settings>("settings-changed", (s) => this.changed(s));
    // A failed ask must not leave a half-started pill behind the old one.
    const now = await Bridge.flowPillState().catch(() => null);
    if (now) this.apply(now);
  }

  apply(next: FlowPillState): void {
    this.state = next;
    this.card.show(viewOf(next));
  }

  heard(e: Heard): void {
    if (this.state.state === "hidden" || e.id !== this.state.id) return;
    if (e.phase === "level") this.card.level(e.level);
  }

  private changed(s: Settings): void {
    const locale = resolveLanguage(s.language, systemLanguages());
    if (locale !== this.locale) {
      this.locale = locale;
      setLanguage(locale);
      this.card.dispose();
      this.card = this.draw();
      this.card.show(viewOf(this.state));
      this.read(locale);
    }
  }

  /** A language read only now: the card again in it once its words are there. */
  private read(locale: Language): void {
    if (wordsLoaded(locale)) return;
    void Promise.all([loadLanguage(locale), loadWords(locale)]).then(() => {
      if (this.locale !== locale) return;
      this.card.dispose();
      this.card = this.draw();
      this.card.show(viewOf(this.state));
    });
  }
}

/** Draws the Plain pill into the page's root and listens for the app. */
export async function start(root: HTMLElement, language: string): Promise<void> {
  const pill = new PlainPill(root, language);
  await pill.start();
  // In a plain browser (npm run dev, /pill.html?theme=plain&state=listening)
  // there is no app: the state comes from the address, with a made-up voice.
  if (!IS_TAURI) {
    const params = new URLSearchParams(location.search);
    const state = (params.get("state") ?? "listening") as FlowPillState["state"];
    pill.apply({ state, id: 1, message: params.get("message") ?? "", detail: params.get("detail") ?? "" });
    if (state === "listening" || state === "locked") {
      window.setInterval(() => {
        const level = (Math.sin(performance.now() / 260) * 0.5 + 0.5) * (0.4 + Math.random() * 0.6);
        pill.heard({ id: 1, phase: "level", level });
      }, 66);
    }
  }
}
