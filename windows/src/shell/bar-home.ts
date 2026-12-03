// Home: the large view of the new island. A centre plate hanging from the top
// edge (the big dot, one sentence, the ask field, who can see, hear and act,
// and a foot) and two wings that hold the day (bar-home-wings.ts). Every part
// is the bar's own: the ask field is the ask panel's view, the sections are the
// panels' views. Home never answers a question, never approves a request and
// sends nothing by itself: a press is one ask, and what needs a click in
// Peika's window only says "Confirm in Peika's window".

import type { LightId, Point, Rect, Snapshot } from "../contract/index";
import { actionWith, fillNodes, h, keyedRender, labelNode, send, type BarWords, type Memory, type PanelContext } from "./bar-dom";
import { snapshotSwitch } from "./bar-controls";
import { homeDot, homeLayout, homeSentence, nextMode, type HomeLayout, type Screen } from "./bar-home-model";
import { createWings } from "./bar-home-wings";
import { addLayers, type Pass } from "./bar-moments-play";
import { needsYou } from "./bar-model";
import { buildAsk } from "./bar-panel-ask";
import { buildLights } from "./bar-panel-lights";
import { questionChoices } from "./bar-panel-running";
import type { Disposer } from "./dispose";
import { placeEngraving } from "./enamel-engraving";
import { key as keyCap, lamp, light as lightBlock } from "./enamel-parts";
import { fill, type Locale } from "./locale";

export const HOME_CHOICES = 4;
const LIGHTS = ["see", "hear", "act"] as const;

export interface HomeDeps {
  /** Home's disposer, a child of the bar's: everything Home starts is released with it. */
  readonly own: Disposer;
  readonly snapshot: () => Snapshot;
  readonly words: BarWords;
  readonly locale: Locale;
  readonly rtl: boolean;
  readonly memory: Memory;
  readonly uid: number;
  /** The size of the theme's window. */
  readonly screen: () => Screen;
  /** The theme's window, for coordinates. */
  readonly origin: () => { readonly left: number; readonly top: number };
  readonly makeCtx: (own: Disposer, arg: LightId | null) => PanelContext;
  /** The optional Talk button. Without it there is no button. */
  readonly onTalk?: (() => void) | undefined;
  /** The big dot: back to the bar. */
  readonly close: () => void;
  /** A section or the sill opened or closed: the press areas may have changed. */
  readonly changed: () => void;
}

export interface HomeView {
  readonly node: HTMLElement;
  readonly dot: HTMLButtonElement;
  readonly voiceSlot: HTMLElement;
  /** The glow layer of the centre plate, for a request's edge light. */
  readonly glow: HTMLElement;
  /** The light that passes over the centre and then each wing. */
  passes(): Pass[];
  /** The voice fills the slot (the sentence makes room), and is open (the wings step back). */
  setVoice(shown: boolean, open: boolean): void;
  /** The snapshot changed. */
  refresh(): void;
  /** The screen or the request window changed. */
  layout(): void;
  /** The plates that are there, in the theme's coordinates. */
  rects(): Rect[];
  dotPoint(): Point;
  formOpen(): boolean;
  closeForm(): void;
  focusField(): void;
  layoutNow(): HomeLayout;
}

export function buildHome(deps: HomeDeps): HomeView {
  const { words, memory, own } = deps;
  const snap = (): Snapshot => deps.snapshot();

  const stage = h("div", "pk-home-stage");
  const dim = h("div", "pk-home-dim");
  dim.setAttribute("aria-hidden", "true");
  const frame = h("div", "pk-home");
  stage.append(dim, frame);

  const centre = h("section", "pk-plate pk-home-centre");
  centre.setAttribute("role", "region");
  centre.setAttribute("aria-label", words.home.home);
  const dot = h("button", "pk-home-dot");
  dot.type = "button";
  dot.setAttribute("aria-label", words.home.closeHome);
  const sayBox = h("div", "pk-home-say");
  const voice = h("div", "pk-home-voice");
  const askRow = h("div", "pk-home-ask");
  const sill = h("div", "pk-home-sill");
  const sillView = h("div", "pk-home-sill-view");
  const foot = h("div", "pk-home-foot");
  centre.append(dot, sayBox, voice, askRow, sill, sillView, foot);
  const layers = addLayers(centre, true);

  const ctx = deps.makeCtx(own.child(), null);

  // ---------------------------------------------------------- the big dot
  let lampKind = "";
  const setLamp = (): void => {
    const s = snap();
    const need = (s.requestRoom.feed.state === "live" && s.requestRoom.count > 0) || needsYou(s);
    const kind = need ? "need" : "lit";
    if (kind === lampKind) return;
    lampKind = kind;
    dot.replaceChildren(lamp(kind));
    dot.dataset["need"] = String(need);
  };
  own.listen(dot, "click", () => deps.close());

  // ------------------------------------------------------- the sentence
  const renderSay = keyedRender(
    sayBox,
    (reg) => {
      const s = homeSentence(snap());
      const line = h("p", "pk-home-sentence");
      const out: (Node | string)[] = [line];
      switch (s.kind) {
        case "request":
          line.append(words.home.request);
          break;
        case "question": {
          line.append(...fillNodes(words.home.question, { name: labelNode(s.question.from.name) }));
          out.push(labelNode(s.question.text, "pk-bar-strong pk-home-qtext"));
          if (s.question.choices.length > 0 && !s.question.multi) out.push(questionChoices(ctx, s.question, reg, () => renderSay(), HOME_CHOICES));
          break;
        }
        case "needs":
          line.append(...fillNodes(words.home.needs, { name: labelNode(s.job.title) }));
          break;
        case "running":
          line.append(fill(words.home.running, { count: s.count }));
          break;
        case "quiet":
          line.append(words.home.quiet);
          break;
        case "unknown":
          line.classList.add("pk-home-unknown");
          line.append(labelNode(s.words, "pk-bar-muted"));
          break;
      }
      return out;
    },
    () => dot.focus(),
  );

  // -------------------------------------------------------- the ask field
  const askView = buildAsk(deps.makeCtx(own.child(), null));
  askRow.append(askView.node);
  const askInput = askView.node.querySelectorAll<HTMLInputElement>(".pk-bar-ask-input")[0];
  askInput?.setAttribute("placeholder", words.ask);
  if (deps.onTalk) {
    const talk = actionWith([words.home.talk], { onClick: () => deps.onTalk?.() });
    talk.classList.add("pk-home-talk");
    askRow.append(talk);
  }

  // ------------------------------------------------------------ the sill
  let openLight: LightId | null = null;
  let lightHeld: { readonly own: Disposer; readonly view: ReturnType<typeof buildLights> } | null = null;
  const sillId = `pk-home-${deps.uid}-light`;
  const closeLight = (): void => {
    lightHeld?.own.dispose();
    lightHeld = null;
    sillView.replaceChildren();
    sillView.removeAttribute("id");
  };
  const showLight = (): void => {
    closeLight();
    if (openLight === null) return;
    const child = own.child();
    const view = buildLights(deps.makeCtx(child, openLight));
    lightHeld = { own: child, view };
    sillView.id = sillId;
    sillView.replaceChildren(view.node);
  };
  const renderSill = keyedRender(
    sill,
    () => {
      const lights = snap().lights;
      if (lights.feed.state === "unavailable") return [labelNode(lights.feed.words, "pk-bar-muted")];
      const out: HTMLElement[] = [];
      for (const id of LIGHTS) {
        const one = lights.lights.find((it) => it.id === id);
        const on = one?.state === "in-use";
        const name = words.lights.names[id];
        const cell = h("button", "pk-home-cell");
        cell.type = "button";
        const who = one?.feed.state === "unavailable" ? labelNode(one.feed.words, "pk-bar-muted") : on && one?.uses[0] ? labelNode(one.uses[0].who.name, "pk-bar-muted") : h("span", "pk-bar-muted", one?.state === "unknown" ? words.lights.states.unknown : words.home.nobody);
        cell.append(lightBlock(id, on, name), h("span", "pk-home-cell-text", h("span", "pk-bar-strong", name), who));
        cell.setAttribute("aria-expanded", String(openLight === id));
        if (openLight === id) cell.setAttribute("aria-controls", sillId);
        cell.addEventListener("click", () => {
          openLight = openLight === id ? null : id;
          showLight();
          renderSill();
          deps.changed();
        });
        out.push(cell);
      }
      return out;
    },
    () => dot.focus(),
  );

  // ------------------------------------------------------------ the foot
  let seen: { quiet: boolean; mode: string } | null = null;
  const renderFoot = keyedRender(
    foot,
    (reg) => {
      const quick = snap().quick;
      const out: (Node | string)[] = [];
      const [cap, ...rest] = words.home.escCloses.split(" ");
      out.push(h("span", "pk-home-esc", keyCap(cap ?? "Esc"), h("span", "pk-bar-muted", rest.join(" "))));
      if (quick.feed.state === "unavailable") {
        out.push(labelNode(quick.feed.words, "pk-bar-muted"));
      } else {
        if (seen !== null && seen.quiet !== quick.quiet) memory.proposed.delete("quick:quiet");
        if (seen !== null && seen.mode !== quick.mode) memory.proposed.delete("quick:mode");
        seen = { quiet: quick.quiet, mode: quick.mode };
        const waits = (key: string, result: { readonly waitingForClick?: boolean }): void => {
          if (result.waitingForClick === true) memory.proposed.set(key, []);
        };
        out.push(
          h(
            "span",
            "pk-home-quiet",
            h("span", "pk-bar-strong", words.quick.quiet),
            reg("quiet", snapshotSwitch(words.quick.quiet, { on: quick.quiet, busy: memory.pending.has("quick:quiet"), onPress: () => send(ctx, "quick:quiet", { type: "set-quiet", on: !quick.quiet }, renderFoot, (r) => waits("quick:quiet", r)) })),
          ),
        );
        const next = nextMode(quick.mode === "light" || quick.mode === "dark" ? quick.mode : "follow");
        const nextWords = next === "follow" ? words.quick.follow : next === "light" ? words.quick.light : words.quick.dark;
        const look = reg(
          "look",
          actionWith([h("span", "pk-bar-muted", words.quick.look), h("span", "pk-bar-strong", nextWords)], {
            disabled: memory.pending.has("quick:mode"),
            onClick: () => send(ctx, "quick:mode", { type: "set-mode", mode: next }, renderFoot, (r) => waits("quick:mode", r)),
          }),
        );
        look.setAttribute("aria-label", `${words.quick.look}: ${nextWords}`);
        out.push(look);
      }
      out.push(reg("settings", actionWith([ctx.words.settings], { disabled: memory.pending.has("quick:settings"), onClick: () => send(ctx, "quick:settings", { type: "open-settings" }, renderFoot) })));
      const waiting = memory.proposed.has("quick:quiet") || memory.proposed.has("quick:mode");
      const failed = ["quick:quiet", "quick:mode", "quick:settings"].some((key) => memory.failed.has(key));
      if (waiting || failed) {
        const status = h("p", "pk-bar-status pk-home-status", waiting ? ctx.words.running.confirm : ctx.words.failed);
        status.setAttribute("role", "status");
        out.push(status);
      }
      return out;
    },
    () => dot.focus(),
  );

  // ------------------------------------------------ the wings and the place
  const wings = createWings({ own, snapshot: snap, words, uid: deps.uid, makeCtx: deps.makeCtx, changed: deps.changed });
  let current: HomeLayout = homeLayout(deps.screen(), snap().requestRoom, deps.rtl);
  let shownWings = "";
  const placeEngravings = placeEngraving(stage, dot, own);

  const px = (value: number): string => `${Math.round(value)}px`;
  const put = (node: HTMLElement, rect: Rect, wide: boolean): void => {
    node.style.left = wide ? px(rect.x) : "";
    node.style.top = wide ? px(rect.y) : "";
    node.style.width = wide ? px(rect.width) : "";
    node.style.maxHeight = wide ? px(rect.height) : "";
  };
  const layout = (): void => {
    current = homeLayout(deps.screen(), snap().requestRoom, deps.rtl);
    const wide = current.mode === "wide";
    stage.dataset["mode"] = current.mode;
    stage.dataset["shifted"] = String(current.shifted);
    frame.style.left = wide ? "" : px(current.centre.x);
    frame.style.top = wide ? "" : px(current.top);
    frame.style.width = wide ? "" : px(current.centre.width);
    frame.style.maxHeight = wide ? "" : px(current.scrollHeight);
    put(centre, current.centre, wide);
    const nodes = wings.nodes;
    const present = [nodes.first, nodes.second].filter((one): one is HTMLElement => one !== null);
    const signature = [nodes.first !== null, nodes.second !== null].join();
    if (signature !== shownWings) {
      shownWings = signature;
      frame.replaceChildren(centre, ...present);
    }
    if (nodes.first) put(nodes.first, current.wings[0], wide);
    if (nodes.second) put(nodes.second, current.wings[1], wide);
    placeEngravings();
  };

  const refresh = (): void => {
    setLamp();
    renderSay();
    askView.refresh();
    renderSill();
    lightHeld?.view.refresh();
    renderFoot();
    wings.refresh();
    layout();
  };

  setLamp();
  renderSay();
  renderSill();
  renderFoot();
  layout();

  return {
    node: stage,
    dot,
    voiceSlot: voice,
    glow: layers.glow,
    passes() {
      const out: Pass[] = [];
      if (layers.shine && layers.band) out.push({ shine: layers.shine, band: layers.band, delay: 60, duration: 1100 });
      return [...out, ...wings.passes()];
    },
    setVoice(shown, open) {
      frame.classList.toggle("has-voice", shown);
      frame.classList.toggle("is-voice-open", open);
    },
    refresh,
    layout,
    rects() {
      const origin = deps.origin();
      const out: Rect[] = [];
      for (const node of [centre, wings.nodes.first, wings.nodes.second]) {
        if (!node) continue;
        const r = node.getBoundingClientRect();
        out.push({ x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height });
      }
      return out;
    },
    dotPoint: () => homeDot(current),
    // A draft in the ask field is a form: Esc clears it (and its results) before Home goes back.
    formOpen: () => (askInput?.value ?? "") !== "" || wings.formOpen(),
    closeForm() {
      if (askInput && askInput.value !== "") {
        askInput.value = "";
        askInput.dispatchEvent(new Event("input", { bubbles: true }));
        askInput.focus();
      } else wings.closeForm();
    },
    focusField: () => askView.focus?.(),
    layoutNow: () => current,
  };
}
