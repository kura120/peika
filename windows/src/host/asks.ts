// What a theme may ask. The list is closed: one `switch` over the contract's
// asks, and a type that is added there does not build until it is here.
// Every ask comes back as a value, in plain words, and none throws. Nothing in
// this file answers a request or a question: those are answered in Koro's own
// window, and the contract has no ask that could.

import { readAsk, type Ask, type AskResult } from "../contract/index";

const refuse = (reason: string): AskResult => ({ ok: false, reason });

const NOT_YET = "Koro cannot do this from here yet.";
const WINDOW = "Answer this in Koro's own window.";

export const answerAsk = (value: unknown): AskResult => {
  let ask: Ask | null;
  try {
    ask = readAsk(value);
  } catch {
    ask = null;
  }
  if (ask === null) return refuse("Koro did not understand this.");
  return refusalFor(ask);
};

const refusalFor = (ask: Ask): AskResult => {
  switch (ask.type) {
    // Done by the page's window drive (drive.ts); without one, they say so.
    case "show":
    case "hide":
    case "open-settings":
      return refuse("Not built yet: the window is not driven from here.");
    case "answer-question":
    case "show-request":
      return refuse(WINDOW);
    case "resize":
    case "set-press-areas":
    case "set-dot-places":
      return refuse("The window is not driven from here yet.");
    case "send-words":
    case "go-on":
    case "choose-answerer":
    case "keep-here":
    case "run-result":
      return refuse("Asking Koro from here is not built yet.");
    case "open-session":
    case "set-permission":
    case "set-driver":
    case "clear-marks":
    case "undo":
    case "forget":
    case "stop-use":
    case "set-light":
    case "stop-job":
    case "pause-job":
    case "stop-everything":
      return refuse(NOT_YET);
    case "shelf-take-drop":
    case "shelf-remove":
    case "shelf-send":
    case "shelf-drag-out":
    case "shelf-open":
    case "shelf-undo-remove":
    case "capture-paste":
    case "capture-copy":
    case "capture-ask":
    case "capture-draw":
    case "capture-close":
      return refuse("Dropping a file works in the app.");
    case "music-control":
      return refuse("Music is not here yet.");
    case "start-timer":
    case "stop-timer":
      return refuse("Timers are not here yet.");
    case "card-action":
      return refuse(NOT_YET);
    case "voice-interrupt":
    case "voice-stop":
    case "voice-mute":
    case "voice-send":
    case "set-voice":
      return refuse("The voice is not here yet.");
    case "stop-turn":
      return refuse("Asking Koro from here is not built yet.");
    case "set-quiet":
    case "set-look":
    case "set-mode":
    case "set-motion":
    case "set-bar-choice":
    case "set-pref":
    case "set-hotkey":
    case "set-field":
    case "set-secret":
    case "field-action":
      return refuse("This setting is not changed from here yet.");
    case "hide-for":
      return refuse("The window is not driven from here yet.");
    case "open-chat":
    case "leave-chats":
    case "list-models":
    case "delete-chat":
    case "open-pull":
    case "new-chat":
    case "send-chat":
    case "choose-chat-model":
    case "choose-folder":
    case "stop-chat":
      return refuse("Chats are not here yet.");
    default:
      return assertClosed(ask);
  }
};

const assertClosed = (ask: never): AskResult => {
  void ask;
  return refuse(NOT_YET);
};
