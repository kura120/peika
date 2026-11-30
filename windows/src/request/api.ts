// The request page's own way to Rust, and its only one: five commands, which
// answer this window and no other, and one event, which carries nothing.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface Words {
  readonly allow: string;
  readonly deny: string;
  readonly always: string;
  readonly alwaysAllow: string;
  readonly position: string;
  readonly cut: string;
  readonly hidden: string;
  readonly more: string;
  readonly announce: string;
  readonly send: string;
  readonly chooseOne: string;
  readonly chooseMany: string;
}

export interface Changes {
  readonly path: string;
  readonly added: number;
  readonly removed: number;
  readonly isNew: boolean;
  readonly cut: boolean;
  readonly lines: readonly { readonly kind: "added" | "removed"; readonly text: string }[];
}

export interface Question {
  readonly text: string;
  readonly multi: boolean;
  readonly options: readonly { readonly label: string; readonly description: string }[];
}

export interface Head {
  readonly id: string;
  readonly kind: "permission" | "question";
  readonly title: string;
  readonly folder: string;
  readonly path: string;
  readonly tool: string;
  readonly what: { readonly text: string; readonly cut: boolean };
  readonly changes: Changes | null;
  readonly always: string | null;
  readonly questions: readonly Question[];
}

export interface Pull {
  readonly version: 1;
  readonly revision: number;
  readonly placement: number;
  readonly language: string;
  readonly dir: "ltr" | "rtl";
  readonly words: Words;
  readonly total: number;
  readonly head: Head | null;
}

export interface Picked {
  readonly question: string;
  readonly picked: readonly string[];
}

export type Answer =
  | { readonly kind: "allow" | "deny" | "always" }
  | { readonly kind: "answers"; readonly answers: readonly Picked[] };

export interface Api {
  ready(): Promise<void>;
  pull(): Promise<Pull>;
  fit(height: number): Promise<void>;
  answer(id: string, answer: Answer): Promise<void>;
  giveBack(): Promise<void>;
  /** Calls `run` at each nudge. What an event carries is not looked at. */
  onNudge(run: () => void): Promise<void>;
}

/** Whether the page runs in Peika's window. */
export const inPeika = (): boolean => "__TAURI_INTERNALS__" in globalThis;

export const api: Api = {
  ready: () => invoke("request_window_ready"),
  pull: () => invoke<Pull>("request_window_pull"),
  fit: (height) => invoke("request_window_fit", { height }),
  answer: (id, answer) => invoke("request_window_answer", { id, answer }),
  giveBack: () => invoke("request_window_give_back"),
  onNudge: async (run) => {
    await listen("request-window-nudge", () => run(), { target: "request" });
  },
};
