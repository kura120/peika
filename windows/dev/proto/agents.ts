// The agents' colours and marks (round 10): one table for every place that
// shows an agent — the request window, Home's session dots, the suggestions,
// Thinking's "Sending to", Settings → Agents, the notification cards. A
// session's dot is its agent's colour, so a dot always says who runs it.

import { h } from "./dom";

export type AgentName = "Claude Code" | "Codex" | "Gemini CLI" | "Antigravity";

export interface AgentLook {
  /** The letter on the mark. */
  mark: string;
  /** The mark's fill, and the session dots. */
  color: string;
  /** The letter's colour on the mark. */
  ink: string;
}

export const AGENTS: Record<AgentName, AgentLook> = {
  // Claude's terracotta, as the request window's mark in the file (10:609).
  "Claude Code": { mark: "C", color: "#d97757", ink: "#fff" },
  // Codex: OpenAI's own black and white, as a light mark with a dark letter.
  Codex: { mark: "X", color: "#e4e6ee", ink: "#14151f" },
  "Gemini CLI": { mark: "G", color: "#4f7cff", ink: "#fff" },
  Antigravity: { mark: "A", color: "#f472b6", ink: "#fff" },
};

/** The look of an agent by name; anything else (Peika) gets Peika's violet. */
export function agentLook(name: string): AgentLook {
  return (AGENTS as Record<string, AgentLook>)[name] ?? { mark: "P", color: "#8b7cff", ink: "#fff" };
}

/** An agent's mark: a rounded square with its letter. `size` in px; the corner and type scale with it. */
export function agentMark(name: string, size = 30, cls = ""): HTMLElement {
  const a = agentLook(name);
  const r = Math.round(size * 0.3);
  const fs = Math.round(size * 0.47);
  return h(
    "i",
    {
      class: `amk ${cls}`.trim(),
      style: `width:${size}px;height:${size}px;border-radius:${r}px;background:${a.color};color:${a.ink};font-size:${fs}px;line-height:${size}px`,
      "aria-hidden": "true",
    },
    a.mark,
  );
}
