// The words of the Peika window and its pages, in English. They are the keys of
// words.json, where the other languages are. Plain words only; each page adds
// its own block.

export const WINDOW_TEXT = {
  name: "Peika",
  pages: "Pages",
  groups: {
    ai: "AI models",
    addons: "Add-ons",
    activity: "Activity",
  },
  models: {
    label: "Models",
    none: "No models yet.",
    note: "Each model has its own permissions. A new model starts with none.",
    list: "Your models",
  },
  permissions: {
    label: "Permissions",
    always: "Always your click: sending, approving an agent's request, paying, and deleting for good. These can't be set to Allow.",
    none: "No models yet.",
    groups: {
      "see-screen": "See the screen",
      "type-and-click": "Type and click",
      "read-memory": "Read memory",
      "your-folders": "Your folders",
    },
    levels: { allow: "Allow", ask: "Ask", never: "Never" },
    firstTime: "Asks the first time.",
    waiting: "Waiting for your click in Peika's window.",
    failed: "Peika could not do that.",
  },
  drivers: {
    label: "Drivers",
    none: "No drivers yet.",
    kinds: { model: "Model", agent: "Agent", service: "Service" },
    origins: { "built-in": "Built in", verified: "Verified", "added-by-you": "Added by you" },
    states: { running: "Running", stopped: "Stopped", failed: "Failed" },
    needs: "What it needs",
    adds: "What it adds",
    nothing: "Nothing.",
    waiting: "Waiting for your click in Peika's window.",
    failed: "Peika could not do that.",
  },
  history: {
    label: "History",
    none: "Nothing has been done yet.",
    list: "What has been done",
    who: { model: "A model", driver: "A driver", theme: "A theme" },
    undo: "Undo",
    forget: "Forget",
    waiting: "Waiting for your click in Peika's window.",
    failed: "Peika could not do that.",
  },
} as const;
