// The Plain theme in the island's window: Koro glass (src/shell/) over the
// real host (src/host/), which reads Koro's tables of sessions and requests.
// Loaded by main.ts when this run's theme is Plain. Requests are answered in
// Koro's own request window, never here: this page never says island_ready,
// so a request that window cannot hold goes to the agent's own prompt.
//
// What it does for the window: the theme's press areas become where the
// window takes the mouse (the rest is click-through); the window has the
// keyboard while the bar or Home is open; the tray's Open and Pause, and a
// change of screen, reach it. A request, and a session that finishes or fails,
// sound (plain-sounds.ts). When the first snapshot is drawn it tells Rust
// (theme_ready); a start that throws is caught by main.ts, which shows Try again.

import "./shell/font.css";
import "./shell/glass-tokens.css";
import "./shell/glass-blocks.css";
import "./shell/rim.css";
import "./shell/card.css";
import "./shell/bar.css";
import "./shell/bar-home.css";
import "./shell/home-open.css";
import "./shell/settings.css";
import "./shell/bar-rest.css";
import "./shell/bar-voice.css";
import "./shell/moments.css";
import "./shell/bar-needs.css";
import "./shell/bar-frame.css";
import "./shell/notes.css";
import "./shell/pages.css";
import "./shell/convo.css";
import "./boot-plain.css";
import { Bridge, onEvent, type BootInfo } from "./core/bridge";
import { Sound } from "./core/sound";
import type { Settings } from "./core/state";
import { createHost, realPort } from "./host/index";
import { createPlainSettings } from "./plain-settings";
import { plainSounds, soundPlayer } from "./plain-sounds";
import { plainUsage } from "./plain-usage";
import { plainHappened } from "./plain-happened";
import { plainEars } from "./plain-ears";
import { plainGithub } from "./plain-github";
import { plainVoice } from "./plain-voice";
import { plainWindow } from "./plain-window";
import { handCamera } from "./hand/camera";
import { loadLanguage, resolveLanguage, setLanguage, systemLanguages } from "./i18n/i18n";
import { mountBar, type BarHandle } from "./shell/bar";
import { loadWords } from "./shell/words";

/** After the next frame is painted, or at once where there are no frames. */
const painted = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof requestAnimationFrame !== "function") {
      resolve();
      return;
    }
    requestAnimationFrame(() => resolve());
  });

export async function start(boot: BootInfo): Promise<void> {
  if (boot.breakTheme) throw new Error("PEIKA_BREAK_THEME=1: the plain theme fails on purpose");
  const root = document.getElementById("root");
  if (!root) throw new Error("the island's page has no root");
  document.documentElement.classList.add("plain");
  const languages = systemLanguages();
  const locale = resolveLanguage(boot.settings.language, languages);
  // Only the language shown is read, the app's (i18n/) and the theme's (shell/words), before the first draw.
  await Promise.all([loadLanguage(locale), loadWords(locale)]);
  // What voice says is in the app's own words (i18n/), as in Classic.
  setLanguage(locale);
  // Rust shows the tray and its errors in the same language as the webview.
  void Bridge.setSystemLanguages(languages);

  const paused = { on: (await Bridge.isPaused()) === true };
  let handle: BarHandle | null = null;
  const drive = plainWindow(
    root,
    paused,
    (on) => handle?.setAway(on),
    (section) => {
      if (handle === null) return false;
      handle.settings.open(section);
      return true;
    },
  );
  /** Pause is Rust's switch: paused, the island hides. */
  const setPaused = async (on: boolean): Promise<void> => {
    paused.on = on;
    handle?.setAway(on);
    await Bridge.setPaused(on);
    await Bridge.setCollapsed(on);
  };
  const voice = plainVoice({ host: () => host, bar: () => handle, paused, setPaused, openSettings: (section = "voice") => void drive.openSettings(section) });
  const usage = plainUsage();
  const happened = plainHappened();
  const github = plainGithub();
  const host = createHost({ ...realPort(), usage: usage.port, happened: happened.port, voice: voice.port, ears: plainEars().port, github: github.port, sound: (name) => Sound.play(name) }, { window: drive, locale, fields: createPlainSettings() });
  const stops: (() => unknown)[] = [];
  /** The settings as last saved, for the shortcut that mutes. */
  let last: Settings | null = null;
  const dispose = (): void => {
    for (const stop of stops.splice(0)) void Promise.resolve(stop()).catch(() => undefined);
    voice.dispose();
    handle?.dispose();
    handle = null;
    host.dispose();
    drive.dispose();
  };
  try {
    handle = mountBar(root, host, { locale, startup: true, camera: handCamera(), onHome: () => (usage.homeOpened(), happened.homeOpened(), github.homeOpened()), onChats: () => handle?.openChats(), onTalk: () => voice.talk(), holdEsc: async (on) => (await Bridge.voiceAnswerEsc(on)) === true });
    handle.setAway(paused.on);

    stops.push(
      await onEvent<string>("tray", (what) => {
        if (what === "open") void setPaused(false);
        else if (what === "pause") void setPaused(!paused.on);
        else if (what === "settings") void drive.openSettings("general");
      }),
      // The global shortcuts Rust hands to the page (shortcuts.rs `dispatch`); the others do nothing here.
      await onEvent<string>("shortcut", (action) => {
        if (action === "muteToggle") {
          if (last !== null) void Bridge.saveSettings({ ...last, soundEnabled: !last.soundEnabled });
          return;
        }
        if (action !== "toggleIsland" && action !== "openChat" && action !== "goToAlert") return;
        void setPaused(false).then(() => {
          if (action === "openChat") handle?.openChats();
          else if (handle?.at() === "rest" || action === "goToAlert") handle?.openHome();
        });
      }),
      // Esc, pressed in another program while an answer is on screen.
      await onEvent<null>("voice-answer-esc", () => handle?.closeAnswer()),
      await onEvent<null>("screen-changed", () => void Bridge.reposition()),
    );

    await host.ready();
    // Light or dark as the quick controls say, on the page's root; Koro glass is dark whatever it says.
    const mode = (): void => {
      const now = host.snapshot().quick.mode;
      if (now === "dark" || now === "light") document.documentElement.dataset["theme"] = now;
      else delete document.documentElement.dataset["theme"];
    };
    mode();
    let quietWhenBusy = true;
    const heed = (settings: Settings): void => {
      last = settings;
      voice.settingsChanged(settings);
      Sound.setEnabled(settings.soundEnabled);
      Sound.setVolume(settings.soundVolume);
      quietWhenBusy = settings.quietWhenBusy;
      // Another language: the page is drawn again in it (its words are read at start).
      if (resolveLanguage(settings.language, systemLanguages()) !== locale) location.reload();
    };
    heed(boot.settings);
    const player = soundPlayer();
    stops.push(
      host.subscribe(mode),
      plainSounds(host, { now: () => ({ paused: paused.on, quietWhenBusy }), busy: () => Bridge.userBusy(), play: (name) => player.play(name) }),
      () => player.dispose(),
      await onEvent<Settings>("settings-changed", heed),
      await onEvent<null>("sounds-changed", () => player.reload()),
    );
    await Bridge.setCollapsed(paused.on);
    await voice.start(boot.settings);
  } catch (err) {
    dispose();
    throw err;
  }
  window.addEventListener("pagehide", dispose, { once: true });
  await painted();
  void Bridge.themeReady();
}
