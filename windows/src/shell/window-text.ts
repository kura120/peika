// The words of the Peika window and its pages, in English. Plain words only;
// a later change makes the other languages. Each page adds its own block.

export const WINDOW_TEXT = {
  name: "Peika",
  pages: "Pages",
  groups: {
    ai: "AI models",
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
} as const;
