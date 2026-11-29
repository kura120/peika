// Dev harness: the plain theme's island in its three states, light and dark,
// drawn from the contract's stand-in. Not part of the app bundle; nothing in
// the app imports it. `?state=closed|request|open` picks the starting state.

import "../src/shell/tokens.css";
import "../src/shell/controls.css";
import "../src/shell/island.css";
import { createStandIn, type SessionRow, type StandIn } from "../src/contract/index";
import { button, switchControl } from "../src/shell/controls";
import { sizedDot } from "../src/shell/closed";
import { mountIsland } from "../src/shell/island";
import { languagePicker, pickedLocale } from "./lang";
import { ISLAND_PREVIEW_TEXT as T, TEXT } from "../src/shell/text";

type View = "closed" | "request" | "open";
const VIEWS: View[] = ["closed", "request", "open"];
const SESSION_STATES: SessionRow["state"][] = ["working", "needs-you", "done", "failed", "idle"];
const AGENTS = [
  { id: "claude-code", name: "Claude Code", color: "#D97757" },
  { id: "gemini-cli", name: "Gemini CLI", color: "#4F8DF7" },
  { id: "codex", name: "Codex", color: "#14B8A6" },
];

function div(className?: string, ...children: (Node | string)[]): HTMLDivElement {
  const node = document.createElement("div");
  if (className) node.className = className;
  node.append(...children);
  return node;
}

/** Stands for Peika's own request window. It is drawn here and never by the theme. */
function standInCard(standIn: StandIn): HTMLElement | null {
  const request = standIn.snapshot().requests[0];
  if (!request) return null;
  const session = standIn.snapshot().sessions.find((row) => row.id === request.sessionId);
  const resolve = () => standIn.controls.resolveRequest(request.id);

  const caption = document.createElement("figcaption");
  caption.textContent = T.standInCaption;
  const head = div("head", sizedDot("needsYou"), `${session?.title ?? request.from} · ${request.summary}`);
  const command = div("cmd pk-mono", T.command);
  const deny = button(TEXT.deny, { onClick: resolve });
  const always = button(TEXT.always, { kind: "quiet", onClick: resolve });
  const allow = button(TEXT.allow, { kind: "primary", onClick: resolve });
  deny.classList.add("grow");
  allow.classList.add("grow");
  const card = div("card", head, div("body", command, div("answers", deny, always, allow)));
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", T.standInTitle);

  const figure = document.createElement("figure");
  figure.className = "standin";
  figure.style.margin = "24px 0 0";
  figure.append(caption, card);
  return figure;
}

function panel(theme: "light" | "dark", first: View): HTMLElement {
  const node = div("panel pk-text");
  node.dataset.theme = theme;
  const title = document.createElement("h1");
  title.textContent = theme === "light" ? TEXT.light : TEXT.dark;

  const desk = div("desk");
  const islandRoot = div("island-root");
  const cardHost = div();
  desk.append(islandRoot, cardHost);

  let view: View = first;
  let sharing = false;
  let standIn: StandIn = createStandIn();
  let release: (() => void)[] = [];

  const switches = new Map<View, HTMLButtonElement>();

  /** Starts again from fresh sample data: the stand-in cannot add a request back. */
  const show = (next: View): void => {
    for (const fn of release) fn();
    release = [];
    view = next;
    standIn = createStandIn();
    if (view === "closed") standIn.controls.resolveRequest("r-1");
    const sharedChip = sharing ? TEXT.seesFile : undefined;
    release.push(mountIsland(islandRoot, standIn, { open: view === "open", sharing: sharedChip, locale }));

    const drawCard = () => {
      const card = standInCard(standIn);
      cardHost.replaceChildren(...(card ? [card] : []));
    };
    drawCard();
    // The card follows the stand-in's requests; this page owns the subscription.
    release.push(standIn.subscribe((change) => change.requests && drawCard()));
    for (const [name, control] of switches) control.setAttribute("aria-pressed", String(name === view));
  };

  const group = div("group");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", T.stateLabel);
  VIEWS.forEach((name, i) => {
    const control = button(T.states[i] ?? name, { onClick: () => show(name) });
    switches.set(name, control);
    group.append(control);
  });

  const controls = div("group");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", T.controlsLabel);
  let added = 0;
  controls.append(
    button(T.addSession, {
      onClick: () => {
        const agent = AGENTS[added % AGENTS.length]!;
        added += 1;
        standIn.controls.addSession({ id: `s-new-${added}`, title: `task ${added}`, agent, state: "working", detail: "Starting" });
      },
    }),
    button(T.cycleState, {
      onClick: () => {
        const rows = standIn.snapshot().sessions;
        const row = rows[rows.length - 1];
        if (!row) return;
        const next = SESSION_STATES[(SESSION_STATES.indexOf(row.state) + 1) % SESSION_STATES.length]!;
        standIn.controls.setSessionState(row.id, next);
      },
    }),
    button(T.resolve, {
      onClick: () => {
        const request = standIn.snapshot().requests[0];
        if (request) standIn.controls.resolveRequest(request.id);
      },
    }),
  );

  const toggle = document.createElement("label");
  toggle.className = "toggle";
  const toggleText = document.createElement("span");
  toggleText.textContent = T.sharing;
  toggle.append(
    switchControl(T.sharing, false, {
      onChange: (on) => {
        sharing = on;
        show(view);
      },
    }),
    toggleText,
  );

  const bar = div("bar", group, controls, toggle);
  node.append(title, bar, desk);
  show(first);
  return node;
}

const locale = pickedLocale();
document.getElementById("tools")!.append(languagePicker());
const asked = new URLSearchParams(location.search).get("state");
const start: View = VIEWS.find((name) => name === asked) ?? "request";
document.getElementById("panels")!.append(panel("light", start), panel("dark", start));
