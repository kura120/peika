// The real `ThemeHost`. It keeps one frozen `Snapshot`, reads the two tables of
// the kernel and the settings once, then follows their events; it never polls. A table whose
// revision is not above the last one seen is ignored. What it tells
// `subscribe` is at most `MAX_CHANGES_PER_SECOND` times a second; the one timer
// it may hold exists only while a change waits for its turn, and `dispose`
// stops it, and every listener, for good.

import {
  CONTRACT_VERSION,
  MAX_CHANGES_PER_SECOND,
  createRateLimit,
  ours,
  readAsk,
  readCursor,
  type CursorSample,
  type AskResult,
  type RequestInfo,
  type SessionRow,
  type Snapshot,
  type ThemeHost,
  type WaitingItem,
} from "../contract/index";
import { unfedAreas } from "./areas";
import { answerAsk } from "./asks";
import { hostChat, type ChatAreas, type HostChat } from "./chat";
import { driveAsk, type WindowDrive } from "./drive";
import { deepFreeze } from "./freeze";
import { holds, settingsAreas, settingsChange, type SettingsAreas, type SettingsExtras } from "./settings";
import type { FieldsSource, HostPort, SettingsChange } from "./port";
import { hostMusic } from "./music";
import { hostShelf } from "./shelf";
import { hostTimers } from "./timers";
import { hostUsage } from "./usage";
import { hostHappened } from "./happened";
import { hostLights, type HostLights } from "./lights";
import { hostToday } from "./today";
import { hostVoice, turnsOf, type VoiceAreas } from "./voice";
import { readRequests, readSessions, revisionOf, tableOf } from "./rows";
import { nextWaiting } from "./waiting";

export interface HostOptions {
  /** The clock, in ms since 1970, for the rate limit; the real one without it. */
  readonly now?: () => number;
  /** What drives the theme's own window (show, hide, Koro's window, the geometry); without it those asks are refused. */
  readonly window?: WindowDrive;
  /** The language on show, for a file that says "the system's". */
  readonly locale?: string;
  /** The app's own rows of Settings. */
  readonly fields?: FieldsSource;
}

export interface PeikaHost extends ThemeHost {
  /** Resolves when the first reading is in, or the app did not answer. Never rejects. */
  ready(): Promise<void>;
  /** Stops following and stops the timer. Safe to call twice. */
  dispose(): void;
}

type Listener = (change: Partial<Snapshot>) => void;

const NOOP = (): void => {};

export function createHost(port: HostPort, options: HostOptions = {}): PeikaHost {
  const now = options.now ?? Date.now;
  const allowed = createRateLimit(MAX_CHANGES_PER_SECOND, now);
  const gap = Math.ceil(1000 / MAX_CHANGES_PER_SECOND);
  const unfed = unfedAreas();

  let sessions: readonly SessionRow[] = deepFreeze([]);
  let requests: readonly RequestInfo[] = deepFreeze([]);
  let waiting: readonly WaitingItem[] = deepFreeze([]);
  /** The table as first and last read; null until a table has come. */
  let known: readonly SessionRow[] | null = null;
  const seen = { sessions: Number.NEGATIVE_INFINITY, requests: Number.NEGATIVE_INFINITY };

  /** The areas the settings feed; none until they are read. */
  let kept: Partial<SettingsAreas> = {};

  /** The areas the chat feeds; none without its port. */
  let talk: Partial<ChatAreas> = {};

  /** Voice's areas, without its port none; and the turn on show, voice's or a typed one. */
  let heard: Partial<Pick<VoiceAreas, "voice" | "questions">> = {};
  const turns = turnsOf();

  /** The shelf, without its port the unfed one. */
  let shelfNow: Snapshot["shelf"] = unfed.shelf;
  /** Music, without its port the unfed one; and the timers, which need none. */
  let musicNow: Snapshot["music"] = unfed.music;
  let timersNow: Snapshot["timers"] = unfed.timers;
  /** Plan use, without its port the unfed one. */
  let usageNow: Snapshot["usage"] = unfed.usage;
  /** The same for what happened. */
  let happenedNow: Snapshot["happened"] = unfed.happened;
  /** And today. */
  let todayNow: Snapshot["today"] = unfed.today;
  /** And the lights. */
  let lightsNow: Snapshot["lights"] = unfed.lights;

  const build = (): Snapshot => deepFreeze({ version: CONTRACT_VERSION, sessions, requests, waiting, ...unfed, ...kept, ...talk, ...heard, shelf: shelfNow, music: musicNow, timers: timersNow, usage: usageNow, happened: happenedNow, lights: lightsNow, today: todayNow, turn: turns.now() ?? unfed.turn });
  let snap = build();

  /** The settings as last read, and until when Koro is hidden (kept here only: a restart shows it). */
  let settings: unknown = null;
  let settingsKey = "";
  let hiddenUntil: number | null = null;
  /** What Settings needs beside the file: the language on show and the screens (read once). */
  let extras: SettingsExtras = options.locale === undefined ? {} : { locale: options.locale };
  let unhide: ReturnType<typeof setTimeout> | null = null;

  const listeners = new Set<Listener>();
  let pending: { -readonly [K in keyof Snapshot]?: Snapshot[K] } = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const unfollow: (() => void)[] = [];

  const flush = (): void => {
    const change = deepFreeze({ ...pending }) as Partial<Snapshot>;
    pending = {};
    for (const listener of [...listeners]) {
      try {
        listener(change);
      } catch {
        // A theme's own mistake is not the host's; the others still hear.
      }
    }
  };

  const wait = (): void => {
    timer = setTimeout(() => {
      timer = null;
      if (disposed || Object.keys(pending).length === 0) return;
      if (allowed()) flush();
      else wait();
    }, gap);
  };

  const changed = (): void => {
    if (disposed || timer !== null || Object.keys(pending).length === 0) return;
    // Nobody listens: `snapshot()` is current, and nothing is held back or timed.
    if (listeners.size === 0) {
      pending = {};
      return;
    }
    if (allowed()) flush();
    else wait();
  };

  const sameIds = (left: readonly WaitingItem[], right: readonly WaitingItem[]): boolean =>
    left.length === right.length && left.every((one, at) => one.id === right[at]?.id);

  const take = (kind: "sessions" | "requests", payload: unknown): void => {
    if (disposed) return;
    const revision = revisionOf(payload);
    if (revision === null || revision <= seen[kind]) return;
    const list = tableOf(payload, kind);
    if (!Array.isArray(list)) return;
    seen[kind] = revision;
    if (kind === "sessions") {
      const rows = deepFreeze(readSessions(list));
      const next = deepFreeze([...nextWaiting(known, rows, waiting)]);
      known = rows;
      sessions = rows;
      pending.sessions = rows;
      if (!sameIds(waiting, next)) {
        waiting = next;
        pending.waiting = next;
        // A session that ended may be a conversation to go on with.
        void chat?.relist();
      }
      chat?.sessionsChanged();
    } else {
      requests = deepFreeze(readRequests(list));
      pending.requests = requests;
    }
    snap = build();
    changed();
  };

  /** The three areas again, told only where they changed. */
  const refeed = (): void => {
    const areas = settingsAreas(settings, hiddenUntil, extras);
    const own = options.fields !== undefined && settings !== null ? options.fields.areas(settings) : null;
    const next = deepFreeze(own === null ? areas : { ...areas, prefs: { ...areas.prefs, ...own } });
    const key = JSON.stringify(next);
    if (settings !== null) lights?.voiceIs(next.quick.voiceOn);
    if (key === settingsKey) return;
    settingsKey = key;
    for (const name of ["quick", "bar", "prefs"] as const) {
      if (kept[name] === undefined || JSON.stringify(kept[name]) !== JSON.stringify(next[name])) Object.assign(pending, { [name]: next[name] });
    }
    kept = next;
    snap = build();
    changed();
  };

  const takeSettings = (payload: unknown): void => {
    if (disposed || payload === null || typeof payload !== "object") return;
    settings = payload;
    music?.settingsChanged(payload);
    usage?.settingsChanged(payload);
    today?.settingsChanged(payload);
    refeed();
    chat?.settingsChanged();
  };

  /** Set once below; the settings are read after. */
  let lights: HostLights | null = null;

  /** One change of the settings at a time: each is saved over what the one before left. */
  let saving: Promise<unknown> = Promise.resolve();
  const FAILED: AskResult = { ok: false, reason: "Koro could not save this just now." };

  const hideFor = (minutes: number): AskResult => {
    if (unhide !== null) clearTimeout(unhide);
    unhide = null;
    hiddenUntil = minutes === 0 ? null : now() + minutes * 60_000;
    // The one timer of a hidden Koro: it ends the hour.
    if (hiddenUntil !== null) {
      unhide = setTimeout(() => {
        unhide = null;
        hiddenUntil = null;
        refeed();
      }, minutes * 60_000);
    }
    refeed();
    return { ok: true };
  };

  /** An ask about a setting, done here; null when it is not one, or when the settings are not fed. */
  const settingAsk = async (value: unknown): Promise<AskResult | null> => {
    const keeper = port.settings;
    if (disposed || keeper === undefined || kept.quick === undefined) return null;
    const ask = readAsk(value);
    if (ask === null) return null;
    if (ask.type === "hide-for") return hideFor(ask.minutes);
    if (ask.type === "set-field" || ask.type === "set-secret" || ask.type === "field-action") {
      const done = options.fields?.ask(ask, settings, save) ?? null;
      return done ?? { ok: false, reason: "Koro cannot change this here." };
    }
    // The Voice light's switch is the voice switch; See and Control have none yet.
    const asked = ask.type === "set-light" && ask.light === "hear" ? ({ type: "set-voice", on: ask.on } as const) : ask;
    let change = settingsChange(asked);
    if (asked.type === "set-voice") {
      if (asked.on) {
        if (kept.quick.voiceOn) return { ok: true };
        // The microphone is given by the user's own click, on a toast Rust draws: no other road turns it on.
        if (port.confirm === undefined) return { ok: false, reason: "Koro cannot ask for the microphone here." };
        const title = "Turn on the microphone?";
        const what = "Koro listens for \u201cHey Koro\u201d and for the Talk to Koro shortcut. Windows shows a microphone in the taskbar while he listens.";
        void port
          .confirm(title, what, "Turn on")
          .then((yes) => (yes ? save({ voiceOn: true }) : undefined))
          .catch(() => undefined);
        return { ok: true, waitingForClick: true };
      }
      // What is being heard or said ends now, not when the save is done.
      port.voice?.stop();
      change = { voiceOff: true };
    }
    if (change === null) return null;
    if ("reason" in change) return { ok: false, reason: change.reason };
    return save(change);
  };

  /** Saves a change after the ones before it, and reads it back. */
  const save = (saved: SettingsChange): Promise<AskResult> => {
    const keeper = port.settings;
    if (keeper === undefined) return Promise.resolve(FAILED);
    const done = saving.then(async (): Promise<AskResult> => {
      await keeper.save(saved);
      // Read back: what the theme shows is what was kept.
      const after = await keeper.read();
      if (after === null || !holds(after, saved)) return FAILED;
      takeSettings(after);
      return { ok: true };
    });
    saving = done.catch(() => undefined);
    return done;
  };

  const shelf = port.shelf
    ? hostShelf(
        port.shelf,
        now,
        (next) => {
          if (disposed) return;
          shelfNow = next;
          pending.shelf = next;
          snap = build();
          changed();
        },
        // In Quiet a screenshot is not kept.
        () => kept.quick?.quiet === true,
      )
    : null;
  if (shelf !== null) {
    shelfNow = shelf.state();
    snap = build();
  }

  const music = port.music
    ? hostMusic(port.music, (next) => {
        if (disposed) return;
        musicNow = next;
        pending.music = next;
        snap = build();
        changed();
      })
    : null;
  if (music !== null) {
    musicNow = music.state();
    snap = build();
  }

  const usage = port.usage
    ? hostUsage(port.usage, now, (next) => {
        if (disposed) return;
        usageNow = next;
        pending.usage = next;
        snap = build();
        changed();
      })
    : null;
  if (usage !== null) {
    usageNow = usage.state();
    snap = build();
  }

  const happened = port.happened
    ? hostHappened(port.happened, now, (next) => {
        if (disposed) return;
        happenedNow = next;
        pending.happened = next;
        snap = build();
        changed();
      })
    : null;
  if (happened !== null) {
    happenedNow = happened.state();
    snap = build();
  }

  lights = port.ears
    ? hostLights(port.ears, now, (next) => {
        if (disposed) return;
        lightsNow = next;
        pending.lights = next;
        snap = build();
        changed();
      })
    : null;

  const today = port.github
    ? hostToday(port.github, (next) => {
        if (disposed) return;
        todayNow = next;
        pending.today = next;
        snap = build();
        changed();
      })
    : null;

  // When a timer ends the theme says so (a note, Koro asks for attention); the host gives the sound.
  const timers = hostTimers(
    now,
    (next) => {
      if (disposed) return;
      timersNow = next;
      pending.timers = next;
      snap = build();
      changed();
    },
    () => {
      if (kept.quick?.quiet !== true) port.sound?.("finish");
    },
  );
  timersNow = timers.state();
  snap = build();

  const chat: HostChat | null = port.chat
    ? hostChat({
        held: () => shelf?.held() ?? null,
        sentHeld: () => shelf?.sent(),
        port: port.chat,
        settings: () => settings,
        sessions: () => sessions,
        now,
        choose: async (choice) => (await save({ chat: choice })).ok,
        chooseClaude: async (claude) => (await save({ claude })).ok,
        tell: (areas) => {
          if (disposed) return;
          const change = deepFreeze({ ...areas });
          talk = { ...talk, ...change };
          Object.assign(pending, change);
          if (change.turn !== undefined) {
            turns.typed(change.turn);
            pending.turn = turns.now() ?? change.turn;
          }
          snap = build();
          changed();
        },
      })
    : null;
  if (chat !== null) {
    talk = deepFreeze({ ...chat.areas() });
    if (talk.turn !== undefined) turns.typed(talk.turn);
    snap = build();
  }

  const voice = port.voice
    ? hostVoice(port.voice, now, (areas) => {
        if (disposed) return;
        const was = snap;
        heard = deepFreeze({ voice: areas.voice, questions: areas.questions });
        turns.voice(areas.turn);
        snap = build();
        for (const name of ["voice", "questions", "turn"] as const) {
          if (JSON.stringify(was[name]) !== JSON.stringify(snap[name])) Object.assign(pending, { [name]: snap[name] });
        }
        changed();
      })
    : null;
  if (voice !== null) {
    const first = voice.areas();
    heard = deepFreeze({ voice: first.voice, questions: first.questions });
    turns.voice(first.turn);
    snap = build();
  }

  const voiceAsk = (value: unknown): AskResult | null => {
    if (voice === null || disposed) return null;
    try {
      const ask = readAsk(value);
      return ask === null ? null : voice.ask(ask);
    } catch {
      return null;
    }
  };

  // The cursor near the theme, followed only while a listener wants it.
  const cursorListeners = new Set<(sample: CursorSample) => void>();
  let stopCursor: (() => void) | null = null;
  let cursorAsked = false;
  const followCursor = (listener: (sample: CursorSample) => void): (() => void) => {
    if (port.cursor === undefined || disposed || typeof listener !== "function") return NOOP;
    cursorListeners.add(listener);
    if (!cursorAsked) {
      cursorAsked = true;
      void port.cursor((value) => {
        const sample = readCursor(value);
        for (const one of [...cursorListeners]) one(sample);
      }).then(
        (stop) => {
          if (disposed || cursorListeners.size === 0) {
            cursorAsked = false;
            stop();
          } else stopCursor = stop;
        },
        () => {
          cursorAsked = false;
        },
      );
    }
    return () => {
      cursorListeners.delete(listener);
      if (cursorListeners.size > 0 || stopCursor === null) return;
      const stop = stopCursor;
      stopCursor = null;
      cursorAsked = false;
      stop();
    };
  };

  const shelfAsk = async (value: unknown): Promise<AskResult | null> => {
    if (disposed) return null;
    const ask = readAsk(value);
    if (ask === null) return null;
    if (ask.type === "card-action") {
      const opened = today?.open(ask.id) ?? null;
      if (opened !== null) return opened;
    }
    const timed = timers.ask(ask);
    if (timed !== null) return timed;
    const played = music === null ? null : await music.ask(ask);
    if (played !== null) return played;
    return shelf === null ? null : shelf.ask(ask);
  };

  const chatAsk = async (value: unknown): Promise<AskResult | null> => {
    if (chat === null || disposed) return null;
    const ask = readAsk(value);
    return ask === null ? null : chat.ask(ask);
  };

  const follow = async (event: "kernel-sessions" | "kernel-requests" | "settings-changed"): Promise<void> => {
    try {
      const stop = await port.follow(event, (payload) => (event === "settings-changed" ? takeSettings(payload) : take(event === "kernel-sessions" ? "sessions" : "requests", payload)));
      if (disposed) stop();
      else unfollow.push(stop);
    } catch {
      // Nothing to follow: the table stays as it is.
    }
  };

  const read = async (): Promise<void> => {
    const [fromSessions, fromRequests, fromSettings] = await Promise.all([
      port.sessions().catch(() => null),
      port.requests().catch(() => null),
      port.settings?.read().catch(() => null) ?? null,
    ]);
    // An event that came while this was read is newer than it.
    if (settings === null) takeSettings(fromSettings);
    take("sessions", fromSessions);
    take("requests", fromRequests);
    // Not waited for: it reads files, and the bar need not wait to be drawn.
    void chat?.relist();
  };

  // Listen first, then read, so nothing between the two is missed; the revision sorts out the order.
  // The app's own rows change with what is beside the file too (a key kept, a hook written).
  const stopFields = options.fields?.follow(() => {
    if (!disposed && settings !== null) refeed();
  }) ?? (() => undefined);

  // The screens, once: Settings lists them by name.
  if (port.monitors !== undefined) {
    void port.monitors().then(
      (list) => {
        if (disposed || !Array.isArray(list)) return;
        const screens = list.flatMap((one: unknown) => {
          const m = one !== null && typeof one === "object" ? (one as { key?: unknown; label?: unknown }) : {};
          return typeof m.key === "string" && typeof m.label === "string" && m.key !== "" ? [{ id: m.key, name: m.label }] : [];
        });
        extras = { ...extras, screens };
        if (settings !== null) refeed();
      },
      () => undefined,
    );
  }

  const started = Promise.all([follow("kernel-sessions"), follow("kernel-requests"), ...(port.settings ? [follow("settings-changed")] : [])]).then(read).then(
    () => {},
    () => {},
  );

  return {
    version: CONTRACT_VERSION,
    snapshot: () => snap,
    subscribe(listener) {
      if (typeof listener !== "function" || disposed) return NOOP;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ask: async (ask) => {
      const drive = options.window;
      const driven = drive && !disposed ? await driveAsk(drive, ask) : null;
      if (driven !== null) return driven;
      return voiceAsk(ask) ?? (await shelfAsk(ask).catch((): AskResult => ({ ok: false, reason: "Koro could not do this just now." }))) ?? (await chatAsk(ask).catch((): AskResult => ({ ok: false, reason: "Koro could not do this just now." }))) ?? (await settingAsk(ask).catch(() => FAILED)) ?? answerAsk(ask);
    },
    find: async () => ({ ok: false, reason: ours("Searching is not built yet.") }),
    streams: { voiceLevel: (listener) => (voice === null || disposed || typeof listener !== "function" ? NOOP : voice.level(listener)), cursor: followCursor },
    ready: () => started,
    dispose() {
      if (disposed) return;
      disposed = true;
      cursorListeners.clear();
      stopCursor?.();
      stopCursor = null;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (unhide !== null) clearTimeout(unhide);
      unhide = null;
      stopFields();
      chat?.dispose();
      voice?.dispose();
      shelf?.dispose();
      music?.dispose();
      usage?.dispose();
      happened?.dispose();
      lights?.dispose();
      today?.dispose();
      timers.dispose();
      pending = {};
      listeners.clear();
      for (const stop of unfollow.splice(0)) {
        try {
          stop();
        } catch {
          // Already gone.
        }
      }
    },
  };
}
