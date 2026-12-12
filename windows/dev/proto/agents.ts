// The agents' colours and marks (round 10): one table for every place that
// shows an agent — the request window, Home's session dots, the suggestions,
// Thinking's "Sending to", Settings → Agents, the notification cards, Chats
// and a session's detail. A session's dot is its agent's colour, so a dot
// always says who runs it.
//
// Round 12: the marks are the products' own logos, drawn inline from path
// data (no files, no dependency), each on a small tile in its brand's colour.
// Logo paths from Simple Icons (simpleicons.org, CC0 1.0). The logos are
// trademarks of their owners (Anthropic, OpenAI, Google) and are used here
// only to identify each product. Antigravity is not in Simple Icons: it gets
// a small drawn arch. Peika's own mark is its orb.

import { h } from "./dom";

export type AgentName = "Claude Code" | "Codex" | "Gemini CLI" | "Antigravity";

export interface AgentLook {
  /** The session dots, and the agent's colour elsewhere (the request window's rim). */
  color: string;
  /** Which logo its mark draws. */
  logo: Logo;
  /** The mark's tile. */
  tile: string;
  /** The logo's colour on the tile (a gradient or four colours for some). */
  ink: string;
}

type Logo = "claude" | "openai" | "gemini" | "google" | "anthropic" | "antigravity" | "peika";

// ── Paths (24 × 24), Simple Icons, CC0 ──
const PATHS: Partial<Record<Logo, string>> = {
  claude:
    "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z",
  openai:
    "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z",
  gemini:
    "M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81",
  google:
    "M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z",
  anthropic:
    "M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z",
};

/** The dark tile most logos sit on: the glass, a little lifted. */
const DARK = "#20212f";

export const AGENTS: Record<AgentName, AgentLook> = {
  // Claude's terracotta, as the request window's mark in the file (10:609).
  "Claude Code": { color: "#d97757", logo: "claude", tile: DARK, ink: "#d97757" },
  // Codex: OpenAI's own white on black.
  Codex: { color: "#e4e6ee", logo: "openai", tile: "#0f1016", ink: "#fff" },
  "Gemini CLI": { color: "#4f7cff", logo: "gemini", tile: DARK, ink: "gemini" },
  Antigravity: { color: "#f472b6", logo: "antigravity", tile: DARK, ink: "#f472b6" },
};

/**
 * The chat providers (round 11, Chats' model picker), as the real app's
 * providers (src/core/providers.ts) colour them. Peika is a model on this
 * computer. Claude Code is both an agent and a provider: one look.
 */
export type ProviderName = "Peika" | "Claude Code" | "Anthropic" | "OpenAI" | "Google";
const PROVIDERS: Record<Exclude<ProviderName, "Claude Code">, AgentLook> = {
  Peika: { color: "#8b7cff", logo: "peika", tile: "transparent", ink: "" },
  Anthropic: { color: "#cc785c", logo: "anthropic", tile: "#cc785c", ink: "#f0eee6" },
  OpenAI: { color: "#10a37f", logo: "openai", tile: "#0f1016", ink: "#fff" },
  Google: { color: "#4285f4", logo: "google", tile: DARK, ink: "four" },
};

/** The look of an agent or a provider by name; anything else (Peika) gets Peika's violet. */
export function agentLook(name: string): AgentLook {
  return (AGENTS as Record<string, AgentLook>)[name] ?? (PROVIDERS as Record<string, AgentLook>)[name] ?? PROVIDERS.Peika;
}

const NS = "http://www.w3.org/2000/svg";
let uid = 0;
function el(tag: string, attrs: Record<string, string | number>, ...kids: Element[]): Element {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  e.append(...kids);
  return e;
}
const stops = (...s: Array<[number, string]>): Element[] => s.map(([o, c]) => el("stop", { offset: o, "stop-color": c }));

/** The logo as an SVG of `px` px, in its colours. */
function logoSvg(look: AgentLook, px: number): SVGSVGElement {
  const id = `amk${++uid}`;
  const root = el("svg", { width: px, height: px, viewBox: "0 0 24 24", "aria-hidden": "true", class: "amk-logo" }) as SVGSVGElement;
  const d = PATHS[look.logo];
  if (look.logo === "gemini" && d) {
    // Gemini's sparkle: blue into violet into a touch of rose, as the brand's.
    root.append(el("defs", {}, el("linearGradient", { id, x1: 0, y1: 24, x2: 24, y2: 0, gradientUnits: "userSpaceOnUse" }, ...stops([0, "#3d8bff"], [0.55, "#9b72f2"], [1, "#d96bb0"]))), el("path", { d, fill: `url(#${id})` }));
  } else if (look.logo === "google" && d) {
    // Google's G in its four colours: the one path clips four wedges.
    root.append(
      el("defs", {}, el("clipPath", { id }, el("path", { d }))),
      el(
        "g",
        { "clip-path": `url(#${id})` },
        el("polygon", { points: "12,12 0,7 0,-1 24,-1 24,3", fill: "#ea4335" }),
        el("polygon", { points: "12,12 0,7 0,17", fill: "#fbbc05" }),
        el("polygon", { points: "12,12 0,17 0,25 24,25 24,19", fill: "#34a853" }),
        el("polygon", { points: "12,12 24,19 24,3", fill: "#4285f4" }),
        el("rect", { x: 12, y: 10.5, width: 12, height: 4, fill: "#4285f4" }),
      ),
    );
  } else if (look.logo === "antigravity") {
    // Antigravity (not in Simple Icons): a small arch that lifts off its base.
    root.append(
      el("defs", {}, el("linearGradient", { id, x1: 4, y1: 20, x2: 20, y2: 4, gradientUnits: "userSpaceOnUse" }, ...stops([0, "#f472b6"], [1, "#a78bfa"]))),
      el("path", { d: "M5 19.5V13a7 7 0 0 1 14 0v6.5", fill: "none", stroke: `url(#${id})`, "stroke-width": 3.4, "stroke-linecap": "round" }),
      el("circle", { cx: 12, cy: 18.5, r: 2.1, fill: "#f472b6" }),
    );
  } else if (look.logo === "peika") {
    // Peika: its orb, the bar's colours in a sphere with a soft light on top.
    root.append(
      el(
        "defs",
        {},
        el("linearGradient", { id, x1: 3, y1: 4, x2: 21, y2: 21, gradientUnits: "userSpaceOnUse" }, ...stops([0, "#a78bfa"], [0.5, "#5eead4"], [1, "#fdba8c"])),
        el("radialGradient", { id: `${id}h`, cx: 9, cy: 7.5, r: 9, gradientUnits: "userSpaceOnUse" }, el("stop", { offset: 0, "stop-color": "#fff", "stop-opacity": 0.75 }), el("stop", { offset: 1, "stop-color": "#fff", "stop-opacity": 0 })),
      ),
      el("circle", { cx: 12, cy: 12, r: 11, fill: `url(#${id})` }),
      el("circle", { cx: 12, cy: 12, r: 11, fill: `url(#${id}h)` }),
    );
  } else if (d) root.append(el("path", { d, fill: look.ink }));
  return root;
}

/** An agent's mark: a rounded tile with its logo. `size` in px; the corner and logo scale with it. */
export function agentMark(name: string, size = 30, cls = ""): HTMLElement {
  const a = agentLook(name);
  const r = Math.round(size * 0.3);
  // The orb fills its tile; logos keep a margin (Anthropic's wide A a little less).
  const px = a.logo === "peika" ? size : Math.round(size * (a.logo === "anthropic" ? 0.62 : a.logo === "openai" || a.logo === "claude" ? 0.6 : 0.58));
  const tile = h("i", {
    class: `amk amk-${a.logo} ${cls}`.trim(),
    style: `width:${size}px;height:${size}px;border-radius:${a.logo === "peika" ? "50%" : `${r}px`};background:${a.tile}`,
    "aria-hidden": "true",
  });
  tile.append(logoSvg(a, px));
  return tile;
}
