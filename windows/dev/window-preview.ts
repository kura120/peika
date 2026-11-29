// Dev harness: the Peika window of the plain theme, light and dark, drawn from
// a host of this page's own. It has the shape of ThemeHost and starts from the
// stand-in's sample data, which it can change and then announce, as Peika
// would after the user's click. Not part of the app bundle.
// `?size=640x480` picks the window's size (default 760x560); `?page=<id>` the first page.

import "../src/shell/tokens.css";
import "../src/shell/controls.css";
import "../src/shell/window.css";
import {
  CONTRACT_VERSION,
  createStandIn,
  type Ask,
  type AskResult,
  type DriverRow,
  type HistoryEntry,
  type ModelRow,
  type PermissionRow,
  type Snapshot,
  type ThemeHost,
} from "../src/contract/index";
import { button } from "../src/shell/controls";
import { mountWindow } from "../src/shell/window";
import { languagePicker, pickedLocale } from "./lang";

interface PreviewHost extends ThemeHost {
  addModel(model: ModelRow): void;
  setPermission(row: PermissionRow): void;
  setDriver(id: string, patch: Partial<DriverRow>): void;
  addHistory(entry: HistoryEntry): void;
  removeHistory(id: string): void;
  failNextAsk(reason: string): void;
}

/** A host whose snapshot this page can change. `ask` applies nothing by itself. */
function createPreviewHost(): PreviewHost {
  let state: Snapshot = { ...createStandIn().snapshot() };
  const listeners = new Set<(change: Partial<Snapshot>) => void>();
  let failure: string | null = null;

  const change = (part: Partial<Snapshot>): void => {
    state = { ...state, ...part };
    for (const listener of [...listeners]) listener(part);
  };

  return {
    version: CONTRACT_VERSION,
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async ask(ask: Ask): Promise<AskResult> {
      if (failure !== null) {
        const reason = failure;
        failure = null;
        return { ok: false, reason };
      }
      if (ask.type === "set-permission" || ask.type === "set-driver" || ask.type === "undo" || ask.type === "forget") {
        // `?ask=pending` never answers and `?ask=failed` refuses, so those states can be looked at.
        if (params.get("ask") === "pending") return new Promise<AskResult>(() => {});
        if (params.get("ask") === "failed") return { ok: false, reason: "Peika could not do that." };
        return ask.type === "undo" || ask.type === "forget" ? { ok: true } : { ok: true, waitingForClick: true };
      }
      return { ok: true };
    },
    addModel: (model) => change({ models: [...state.models, model] }),
    setPermission(row) {
      const rest = state.permissions.filter((p) => !(p.modelId === row.modelId && p.group === row.group));
      change({ permissions: [...rest, row] });
    },
    setDriver: (id, patch) => change({ drivers: state.drivers.map((d) => (d.id === id ? { ...d, ...patch } : d)) }),
    addHistory: (entry) => change({ history: [...state.history, entry] }),
    removeHistory: (id) => change({ history: state.history.filter((h) => h.id !== id) }),
    failNextAsk(reason) {
      failure = reason;
    },
  };
}

const params = new URLSearchParams(location.search);
const size = /^(\d{3,4})x(\d{3,4})$/.exec(params.get("size") ?? "") ?? [];
const WIDTH = Number(size[1] ?? 760);
const HEIGHT = Number(size[2] ?? 560);
const locale = pickedLocale();
const FIRST = new URLSearchParams(location.search).get("page") ?? undefined;

const MODEL_COLORS = ["#EC4899", "#10B981", "#3B82F6", "#EF4444"];

function panel(theme: "light" | "dark"): HTMLElement {
  const host = createPreviewHost();
  // `?long=1` adds a driver with a very long name and long lists, to look at wrapping.
  if (params.get("long") === "1") {
    host.setDriver("d-voice", {
      name: "A driver with a name that is much too long to fit on one line of the card",
      needs: Array.from({ length: 24 }, (_, i) => `Needs thing number ${i + 1}, said in a fairly long sentence so that it wraps.`),
      adds: Array.from({ length: 3 }, (_, i) => `Adds an unbrokenWordThatIsVeryLongAndHasNoSpacesAtAll${i + 1}Indeed.`),
    });
  }
  if (params.get("empty") === "1") host.removeHistory("h-1"), host.removeHistory("h-2");
  if (params.get("long") === "1") {
    host.addHistory({ id: "h-long", at: 1_700_000_120_000, who: { kind: "theme", id: "t" }, what: "internal-ability-name", result: "Changed the look of the island and then did a great many other things that make this sentence far too long for one line, so it has to wrap.", undoable: true });
    host.addHistory({ id: "h-long2", at: 1_700_000_180_000, who: { kind: "model", id: "m-chat" }, what: "x", result: "Averyveryverylongwordwithnospacesatalltomakesurethatitwrapsinsidetherowandnevermakesapagescroll", undoable: false });
  }
  const node = document.createElement("section");
  node.className = "panel pk-text";
  node.dataset.theme = theme;

  const title = document.createElement("h2");
  title.textContent = `${theme === "light" ? "Light" : "Dark"} · ${WIDTH} by ${HEIGHT}`;

  let added = 0;
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Simulate the user's click");
  bar.append(
    button("Add a model", {
      onClick: () => {
        added += 1;
        host.addModel({ id: `m-new-${added}`, name: `New model ${added}`, color: MODEL_COLORS[added % MODEL_COLORS.length]!, job: "Added from this page" });
      },
    }),
    button("Simulate the user's click", {
      onClick: () => {
        const order = ["allow", "ask", "never"] as const;
        const now = host.snapshot().permissions.find((p) => p.modelId === "m-chat" && p.group === "type-and-click")?.level;
        host.setPermission({ modelId: "m-chat", group: "type-and-click", level: order[(order.indexOf(now ?? "never") + 1) % 3]! });
      },
    }),
    button("Turn a driver on", {
      onClick: () => {
        const off = host.snapshot().drivers.find((d) => !d.on);
        if (off) host.setDriver(off.id, { on: true, state: "running" });
      },
    }),
    button("Add a history entry", {
      onClick: () => {
        added += 1;
        host.addHistory({ id: `h-new-${added}`, at: Date.now(), who: { kind: "driver", id: "d-notes" }, what: "show", result: `Did thing ${added}`, undoable: added % 2 === 1 });
      },
    }),
    button("Forget the oldest entry", {
      onClick: () => {
        const oldest = host.snapshot().history[0];
        if (oldest) host.removeHistory(oldest.id);
      },
    }),
    button("Fail the next ask", { onClick: () => host.failNextAsk("Peika could not do that.") }),
  );

  const frame = document.createElement("div");
  frame.className = "frame";
  frame.style.width = `${WIDTH}px`;
  frame.style.height = `${HEIGHT}px`;
  mountWindow(frame, host, { page: FIRST, locale });
  // `?click=Never` presses that level on the first row that has it, to show what follows a click.
  const click = params.get("click");
  if (click === "switch") frame.querySelector<HTMLElement>(".pk-switch")?.click();
  else if (click) [...frame.querySelectorAll<HTMLElement>(".pk-win-seg-btn, .pk-btn")].find((b) => b.textContent === click)?.click();

  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "Peika's real window is not drawn here: this page stands in for the user's click.";
  node.append(title, bar, frame, note);
  return node;
}

document.getElementById("tools")!.append(languagePicker());
document.getElementById("panels")!.append(panel("light"), panel("dark"));
