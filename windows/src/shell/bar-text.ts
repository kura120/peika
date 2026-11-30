// The words of the bar and its four panels, in English. They are the keys of
// words.json, where the other languages are. The group and level names are the
// Peika window's own, taken by reference so the two never say it differently.

import { WINDOW_TEXT } from "./window-text";

export const BAR_TEXT = {
  name: "Peika",
  more: "More",
  failed: "Peika could not do that.",
  close: "Close",
  stop: "Stop",
  needsYou: "Needs you",
  working: "Working",
  dot: {
    open: "Open the bar",
    openNeed: "Open the bar. Something needs you",
    home: "Open Home",
    homeNeed: "Open Home. Something needs you",
  },
  ask: "Ask, find or do",
  who: {
    title: "Who's here",
    label: "Who's here: {name} answers",
    nobody: "Nobody answers",
    now: "Answering now",
    places: { "this-computer": "On this computer", online: "Online" },
    states: { ready: "Ready", answering: "Answering", working: "Working", "needs-you": "Needs you", off: "Off" },
    mayDo: "What it may do",
    groups: WINDOW_TEXT.permissions.groups,
    levels: WINDOW_TEXT.permissions.levels,
  },
  running: {
    title: "What's running",
    item: "Running",
    label: "Running: {count}",
    labelNeed: "Running: {count}. Needs you",
    needOnly: "Running. Needs you",
    empty: "Nothing is running.",
    stopping: "Stopping…",
    paused: "Paused",
    stopAll: "Stop everything",
    questions: "Questions",
    asks: "{name} asks",
    confirm: "Confirm in Peika's window",
    suggest: "Suggest",
  },
  lights: {
    title: "What they can touch",
    names: { see: "Seeing", hear: "Hearing", act: "Acting" },
    states: { "in-use": "In use", idle: "Not in use", "off-by-you": "Turned off by you", unknown: "Not available" },
    label: "{light}: {state}",
    since: "since {time}",
    turnOff: "Turn off",
    turnOn: "Turn on",
  },
  yours: {
    title: "Your bar",
    note: "Choose what the bar shows.",
    locked: "Always shown",
    modes: { always: "Always", "when-in-use": "When in use", never: "Never" },
    parts: {
      music: "Music",
      timers: "Timers",
      usage: "Plan used",
      today: "Today",
      happened: "What happened",
      shelf: "Shelf",
      quick: "Quick controls",
    },
  },
} as const;
