// Flow dictation: hold a key anywhere, speak, let go, and the words are pasted
// where the cursor is. Windows only for now.
//
// - logic.rs: the key's states (hold, two taps for hands-free, Esc), pure.
// - os_windows.rs: the low-level keyboard hook, the Ctrl+V, the window in front.
// - paste.rs: the clipboard, the paste, and what is put back.
// - text.rs: the user's snippets, replacements and dictionary, pure.
// - style.rs: how the words are written in the app in front, pure.
// - pill.rs: the small window that shows it listening.
// - this file: the controller that joins them to the speech service
//   (speech/dictate.rs), and the commands the pill calls. The controller and
//   the hook's thread are one part of the supervisor (supervisor.rs): they end
//   together and start again together.
//
// The rules:
// - Off by default. The hook is installed, and the pill made, only while Flow
//   is on; switching it off removes both.
// - The hook sees every key press on the computer, as any program that listens
//   for a hotkey does. It keeps nothing: it reports the chosen key's down and
//   up, and "another key" or Esc without saying which, only while a dictation
//   is under way. It never swallows a key. Nothing is logged but that a
//   dictation happened.
// - Nothing is recorded. The microphone opens on the key press (so the first
//   word is not lost) and closes when the dictation ends; the audio lives in
//   memory only until it is written down (speech/dictate.rs).
// - 0 % CPU at rest: the hook's thread sleeps in GetMessageW, the controller
//   waits on a channel, and the pill is parked and not drawing.
// - Never blocks anything: the hook hands each event to the controller's
//   thread and returns.

#![cfg_attr(not(windows), allow(dead_code))]

mod cleanup;
mod logic;
mod paste;
mod pill;
pub mod store;
mod style;
mod text;

#[cfg(windows)]
mod os_windows;
#[cfg(windows)]
use os_windows as os;

/// Where there is no keyboard hook yet, Flow stays off.
#[cfg(not(windows))]
mod os {
    use std::time::Instant;

    use super::logic::FlowKey;
    use super::KeyEvent;

    pub type Sink = Box<dyn Fn(KeyEvent, Instant) + Send + Sync>;
    pub struct KeyListener;

    pub fn listen(_key: FlowKey, _sink: Sink) -> Result<KeyListener, String> {
        Err("Flow is not on this system yet.".into())
    }
    pub fn set_key(_key: FlowKey) {}
    pub fn set_active(_active: bool) {}
    pub fn front_window() -> Option<isize> {
        None
    }
    pub fn app_of(_window: isize) -> Option<String> {
        None
    }
}

use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::{AppHandle, Listener, Manager};

use crate::lock::MutexExt;
use crate::settings::Settings;
use crate::speech::{dictate, engine};
use crate::supervisor::{self, How, NotStarted, Part, Point, Reason, Run};
use logic::{Action, FlowKey, KeyLogic};

/// What the keyboard hook reports.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyEvent {
    /// The chosen key went down (also its auto-repeat).
    Down,
    Up,
    /// Esc, while a dictation is under way.
    Escape,
    /// Some other key, while a dictation is under way.
    Other,
    /// The hook is gone.
    Lost,
}

/// How long a key is held before the pill comes up: a right-hand Ctrl+C is not
/// worth a flash on the screen (the microphone opens at once all the same).
const PILL_DELAY: Duration = Duration::from_millis(150);
/// A little past the double-tap window, so the timer is never early.
const SLACK: Duration = Duration::from_millis(5);

/// What the controller's thread is told.
enum Msg {
    Key(KeyEvent, Instant),
    /// A `dictation` event of the speech service.
    Said { id: u64, phase: String, text: String },
    /// The pill's ✓ and ✕.
    PillFinish,
    PillCancel,
    Stop,
}

struct Running {
    tx: Sender<Msg>,
    /// Ends the hook's thread when dropped.
    listener: Option<os::KeyListener>,
    said: Option<Said>,
}

/// The app's `dictation` events, listened to until dropped. How to stop is
/// inside (the app itself is not, or the tests of `Shared` would need one).
struct Said(Option<Box<dyn FnOnce() + Send>>);

impl Drop for Said {
    fn drop(&mut self) {
        if let Some(unlisten) = self.0.take() {
            unlisten();
        }
    }
}

struct Shared {
    /// The key, when Flow is on in Settings.
    want: Option<FlowKey>,
    /// Bumped on every start and stop: a run from an older one ends.
    generation: u64,
    running: Option<Running>,
    /// Flow could not be kept running: not tried again at every save, only
    /// after it was switched off and on.
    gave_up: bool,
    /// What Windows said when it last refused the keyboard hook.
    refused: Option<String>,
}

impl Shared {
    const fn new() -> Self {
        Self { want: None, generation: 0, running: None, gave_up: false, refused: None }
    }

    /// A run from here on, and what it is told by.
    fn begin(&mut self) -> (u64, mpsc::Receiver<Msg>) {
        self.let_go();
        let (tx, rx) = mpsc::channel();
        self.running = Some(Running { tx, listener: None, said: None });
        (self.generation, rx)
    }

    /// The run there is, if any, is told to stop, and its hook is gone when
    /// this returns (the hook's thread never takes this lock).
    fn let_go(&mut self) {
        self.generation += 1;
        if let Some(running) = self.running.take() {
            let _ = running.tx.send(Msg::Stop);
        }
    }

    fn give_up(&mut self) {
        self.let_go();
        self.gave_up = true;
    }

    fn off(&mut self) {
        self.let_go();
        self.want = None;
        self.gave_up = false;
        self.refused = None;
    }
}

static SHARED: Mutex<Shared> = Mutex::new(Shared::new());
/// Held by the controller for as long as it lives: one that starts waits for
/// the last one to be over.
static ONLY: Mutex<()> = Mutex::new(());

fn is_on() -> bool {
    SHARED.locked().running.is_some()
}

/// At launch and after every save of the settings: Flow on or off, and the key.
pub fn sync(app: &AppHandle, settings: &Settings) {
    let flow = &settings.flow;
    let want = (flow.enabled && cfg!(windows)).then(|| FlowKey::from_setting(&flow.key));
    let mut s = SHARED.locked();
    match (want, s.want) {
        (Some(key), _) => {
            s.want = Some(key);
            os::set_key(key);
            if !s.gave_up {
                supervisor::want(supervisor::FLOW, true);
            }
        }
        (None, Some(_)) => {
            // Before it is told to stop: its end is then no failure.
            supervisor::want(supervisor::FLOW, false);
            s.off();
            drop(s);
            pill::destroy(app);
            crate::log::line("flow: off");
        }
        (None, None) => {}
    }
}

/// Flow, as the supervisor knows it.
pub fn part() -> Part<AppHandle> {
    Part { name: supervisor::FLOW, start, release, failed }
}

fn start(app: &AppHandle, run: Run) -> Result<(), NotStarted> {
    let (generation, rx) = {
        let mut s = SHARED.locked();
        // Switched off since the supervisor took it up: `sync` says so to both
        // under this lock.
        if s.want.is_none() || !run.current() {
            return Ok(());
        }
        s.begin()
    };
    let app = app.clone();
    run.thread(move || work(app, generation, &rx))
}

/// Flow died: the hook is taken away, what the speech service says is listened
/// to no more, and the pill goes. The dictation it had started was cancelled as
/// its thread ended (`Ours`).
fn release(app: &AppHandle, down: Option<Duration>) -> Option<Duration> {
    SHARED.locked().let_go();
    pill::destroy(app);
    down
}

fn failed(app: &AppHandle, why: Reason) {
    let refused = {
        let mut s = SHARED.locked();
        // Switched off meanwhile, and maybe on again.
        if !matches!(supervisor::state(supervisor::FLOW), supervisor::State::Failed(_)) {
            return;
        }
        s.give_up();
        s.refused.take().filter(|_| why == Reason::NotStarted)
    };
    if let Some(why) = refused {
        crate::toast::warn(
            app,
            crate::i18n::t("Flow could not start"),
            Some(crate::i18n::tf("Windows did not let Peika listen for the dictation key: {why}", &[("why", &why)])),
        );
    }
}

/// The controller's thread.
fn work(app: AppHandle, generation: u64, rx: &mpsc::Receiver<Msg>) -> How {
    supervisor::trip(supervisor::FLOW, Point::Start);
    let _only = ONLY.locked();
    match listen(&app, generation) {
        Listens::Yes => {}
        Listens::Replaced => return How::Stopped,
        Listens::Refused => return How::NotStarted,
    }
    crate::log::line("flow: on");
    // The pill's window, off this thread (see pill.rs).
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        pill::ensure(&handle);
        // Switched off while it was being made.
        if !is_on() {
            pill::destroy(&handle);
        }
    });
    Controller::new(app).run(rx)
}

enum Listens {
    Yes,
    /// Switched off, or replaced, since it was started.
    Replaced,
    /// Windows refused the keyboard hook.
    Refused,
}

/// The keyboard hook, and what the speech service says. They are `Running`'s,
/// under its lock: no two hooks are ever installed, and none outlives its run.
fn listen(app: &AppHandle, generation: u64) -> Listens {
    let mut s = SHARED.locked();
    let (Some(key), true) = (s.want, s.generation == generation) else { return Listens::Replaced };
    let Some(running) = s.running.as_mut() else { return Listens::Replaced };
    let keys = running.tx.clone();
    let sink = Box::new(move |event, at| {
        let _ = keys.send(Msg::Key(event, at));
    });
    match os::listen(key, sink) {
        Ok(listener) => running.listener = Some(listener),
        Err(why) => {
            crate::log::line(format!("flow: could not start: {why}"));
            s.refused = Some(why);
            return Listens::Refused;
        }
    }
    // What the speech service says, for the id this controller started.
    let heard = running.tx.clone();
    let id = app.listen("dictation", move |event| {
        #[derive(Deserialize)]
        struct Heard {
            id: u64,
            phase: String,
            #[serde(default)]
            text: String,
        }
        let Ok(h) = serde_json::from_str::<Heard>(event.payload()) else { return };
        // The level is only for the pill's own page.
        if h.phase != "level" && h.phase != "partial" {
            let _ = heard.send(Msg::Said { id: h.id, phase: h.phase, text: h.text });
        }
    });
    let app = app.clone();
    running.said = Some(Said(Some(Box::new(move || app.unlisten(id)))));
    Listens::Yes
}

fn send(msg: Msg) {
    if let Some(running) = SHARED.locked().running.as_ref() {
        let _ = running.tx.send(msg);
    }
}

// ── The controller ────────────────────────────────────────────────────────────

/// A dictation: the speech service's id for it, and the window that was in
/// front when the key went down, where the words go.
#[derive(Clone, Copy)]
struct Session {
    id: u64,
    front: Option<isize>,
    /// When the key went down.
    started: Instant,
}

/// The dictations the controller started. They go with it however it ends, a
/// panic included: cancelled, which closes the microphone.
struct Ours {
    /// Listening.
    session: Option<Session>,
    /// Let go, waiting for the words to be written down.
    finishing: Option<Session>,
    cancel: fn(u64),
}

impl Ours {
    fn new(cancel: fn(u64)) -> Self {
        Self { session: None, finishing: None, cancel }
    }
}

impl Drop for Ours {
    fn drop(&mut self) {
        let Self { session, finishing, cancel } = self;
        for ours in [session.take(), finishing.take()].into_iter().flatten() {
            cancel(ours.id);
        }
    }
}

struct Controller {
    app: AppHandle,
    origin: Instant,
    logic: KeyLogic,
    ours: Ours,
    /// When the pill is due to come up.
    pill_at: Option<Instant>,
}

impl Controller {
    fn new(app: AppHandle) -> Self {
        Self { app, origin: Instant::now(), logic: KeyLogic::default(), ours: Ours::new(dictate::cancel), pill_at: None }
    }

    fn seconds(&self, at: Instant) -> f64 {
        at.saturating_duration_since(self.origin).as_secs_f64()
    }

    /// The thread sleeps until a message comes, or until a wait runs out: the
    /// second tap's, or the pill's.
    fn next_deadline(&self) -> Option<Instant> {
        let tap = self.logic.deadline().map(|s| self.origin + Duration::from_secs_f64(s) + SLACK);
        match (tap, self.pill_at) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }

    fn run(mut self, rx: &mpsc::Receiver<Msg>) -> How {
        loop {
            let msg = match self.next_deadline() {
                None => match rx.recv() {
                    Ok(m) => Some(m),
                    Err(_) => return How::Returned,
                },
                Some(at) => match rx.recv_timeout(at.saturating_duration_since(Instant::now())) {
                    Ok(m) => Some(m),
                    Err(RecvTimeoutError::Timeout) => None,
                    Err(RecvTimeoutError::Disconnected) => return How::Returned,
                },
            };
            match msg {
                // Nothing is left listening or waiting (`Ours`); the hook, and
                // with it whether a dictation is under way, is gone already.
                Some(Msg::Stop) => return How::Stopped,
                Some(Msg::Key(KeyEvent::Lost, _)) => return How::Returned,
                Some(m) => {
                    self.handle(m);
                    // After it: by the first key, the microphone is open.
                    supervisor::trip(supervisor::FLOW, Point::Work);
                }
                None => self.on_timer(),
            }
            os::set_active(self.logic.is_active());
        }
    }

    fn handle(&mut self, msg: Msg) {
        let action = match msg {
            Msg::Key(KeyEvent::Down, at) => self.logic.key_down(self.seconds(at)),
            Msg::Key(KeyEvent::Up, at) => self.logic.key_up(self.seconds(at)),
            Msg::Key(KeyEvent::Escape, _) => self.logic.escape(),
            Msg::Key(KeyEvent::Other, _) => self.logic.other_key(),
            Msg::PillFinish => self.logic.finish_button(),
            Msg::PillCancel => self.logic.escape(),
            Msg::Said { id, phase, text } => {
                self.said(id, &phase, text);
                Action::None
            }
            Msg::Key(KeyEvent::Lost, _) | Msg::Stop => Action::None,
        };
        self.act(action);
    }

    fn on_timer(&mut self) {
        let now = Instant::now();
        let action = self.logic.tick(self.seconds(now));
        self.act(action);
        if self.pill_at.is_some_and(|at| now >= at) {
            self.pill_at = None;
            if let Some(s) = self.ours.session {
                pill::show(&self.app, "listening", s.id);
            }
        }
    }

    fn act(&mut self, action: Action) {
        match action {
            Action::None => {}
            Action::Start => self.begin(),
            Action::Restart => {
                self.cancel();
                self.begin();
            }
            Action::Lock => {
                self.pill_at = None;
                if let Some(s) = self.ours.session {
                    pill::show(&self.app, "locked", s.id);
                }
            }
            Action::Finish => {
                self.pill_at = None;
                if let Some(s) = self.ours.session.take() {
                    self.ours.finishing = Some(s);
                    dictate::finish(s.id);
                    pill::show(&self.app, "working", s.id);
                }
            }
            Action::Cancel => self.cancel(),
        }
    }

    /// The key went down: the microphone opens now.
    fn begin(&mut self) {
        let front = os::front_window();
        match begin_dictation(&self.app) {
            Ok(id) => {
                self.ours.session = Some(Session { id, front, started: Instant::now() });
                self.pill_at = Some(Instant::now() + PILL_DELAY);
            }
            Err(why) => {
                self.logic.reset();
                self.tell_failed(&why);
            }
        }
    }

    fn cancel(&mut self) {
        self.pill_at = None;
        if let Some(s) = self.ours.session.take() {
            dictate::cancel(s.id);
            pill::hide(&self.app);
        }
    }

    fn tell_failed(&self, why: &str) {
        if why.starts_with("The speech engine is not installed") {
            pill::message(&self.app, "noengine", "");
        } else if why.starts_with("Already dictating") {
            pill::message(&self.app, "busy", "");
        } else {
            pill::message(&self.app, "failed", why);
        }
    }

    /// The speech service finished something.
    fn said(&mut self, id: u64, phase: &str, text: String) {
        let listening = self.ours.session.is_some_and(|s| s.id == id);
        let finishing = self.ours.finishing.is_some_and(|s| s.id == id);
        if !listening && !finishing {
            // Not ours: the chat's microphone, or a dictation already cancelled.
            return;
        }
        match phase {
            "final" => {
                // Past the longest a dictation may last, the service ends it.
                let session = if listening {
                    self.logic.reset();
                    self.ours.session.take()
                } else {
                    self.ours.finishing.take()
                };
                let Some(session) = session else { return };
                let app = self.app.clone();
                std::thread::spawn(move || deliver(&app, session, &text));
            }
            "failed" => {
                self.ours.session = None;
                self.ours.finishing = None;
                self.pill_at = None;
                self.logic.reset();
                self.tell_failed(&text);
            }
            "cancelled" => {
                self.ours.session = None;
                self.ours.finishing = None;
                self.pill_at = None;
                self.logic.reset();
                pill::hide(&self.app);
            }
            _ => {}
        }
    }
}

/// `dictate::begin`, tried again for a moment when the last dictation is
/// still ending (it was just cancelled, or is being written down).
fn begin_dictation(app: &AppHandle) -> Result<u64, String> {
    if !engine::installed(engine::Part::Hearing) {
        return Err("The speech engine is not installed (Settings → Voice).".into());
    }
    let mut tries = 0;
    loop {
        match dictate::begin(app) {
            Err(why) if why.starts_with("Already dictating") && tries < 8 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(50));
            }
            other => return other,
        }
    }
}

/// The words are in: the text step, then the paste. On its own thread, since
/// the paste waits for the key to be up and for the window.
fn deliver(app: &AppHandle, session: Session, said: &str) {
    let prefs = app
        .try_state::<crate::Shared>()
        .map(|shared| shared.settings.locked().flow.clone())
        .unwrap_or_default();
    // Optional: a model tidies or translates the words first. Past its time
    // limit, or on any problem, they stay as heard.
    let (said, as_heard) = cleanup::step(app, session.id, said);
    // The style follows the app that was in front when the key went down.
    let style = style::style_for(session.front.and_then(os::app_of).as_deref(), &prefs.styles);
    let words = text::apply(&said, &prefs.dictionary, &prefs.replacements, &prefs.snippets, style);
    // Only that a dictation happened, never what was said.
    if words.is_empty() {
        crate::log::line(format!("flow: dictation {}: nothing heard", session.id));
        pill::message(app, "empty", "");
        return;
    }
    let outcome = paste::paste(&words, session.front, FlowKey::from_setting(&prefs.key));
    crate::log::line(format!("flow: dictation {}: {outcome:?}", session.id));
    if !matches!(outcome, paste::Outcome::Failed) {
        store::record(app, &words, session.front, session.started.elapsed().as_secs_f64());
    }
    match outcome {
        paste::Outcome::Pasted => match as_heard {
            Some(why) => pill::message(app, "asheard", why.code()),
            None => pill::hide(app),
        },
        paste::Outcome::Copied(paste::Why::Elevated) => pill::message(app, "elevated", ""),
        paste::Outcome::Copied(paste::Why::Away) => pill::message(app, "away", ""),
        paste::Outcome::Copied(paste::Why::Refused) => pill::message(app, "copied", ""),
        paste::Outcome::Failed => pill::message(app, "failed", "the clipboard"),
    }
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// The pill page asks for what to show when it loads.
#[tauri::command]
pub fn flow_pill_state() -> pill::PillState {
    pill::state()
}

/// The pill's ✓ (hands-free): write down what was said and paste it.
#[tauri::command]
pub fn flow_pill_finish() {
    send(Msg::PillFinish);
}

/// The pill's ✕: stop and paste nothing.
#[tauri::command]
pub fn flow_pill_cancel() {
    send(Msg::PillCancel);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(id: u64) -> Session {
        Session { id, front: None, started: Instant::now() }
    }

    #[test]
    fn let_go_of_flow_is_ready_for_a_new_start() {
        let mut s = Shared::new();
        s.want = Some(FlowKey::RightCtrl);
        let (first, rx) = s.begin();
        let (listens, unlistened) = mpsc::channel::<()>();
        let said = Said(Some(Box::new(move || listens.send(()).unwrap())));
        s.running.as_mut().expect("a run").said = Some(said);
        s.let_go();
        assert_eq!(unlistened.try_recv(), Ok(()));
        // Told to stop, and nothing holds its channel any more.
        assert!(matches!(rx.recv(), Ok(Msg::Stop)) && rx.recv().is_err());
        assert!(s.running.is_none() && s.generation != first);
        // Still on in Settings, and not given up: it starts again, as another run.
        assert!(s.want.is_some() && !s.gave_up);
        let (second, _rx) = s.begin();
        assert!(second != first && s.running.is_some());
    }

    #[test]
    fn a_new_start_lets_go_of_the_run_before() {
        let mut s = Shared::new();
        let (_, old) = s.begin();
        let (_, _new) = s.begin();
        assert!(matches!(old.recv(), Ok(Msg::Stop)));
    }

    #[test]
    fn given_up_it_is_off_until_it_is_switched_off() {
        let mut s = Shared::new();
        s.want = Some(FlowKey::RightAlt);
        s.refused = Some("no".into());
        let (_, rx) = s.begin();
        s.give_up();
        assert!(s.running.is_none() && s.gave_up);
        assert!(matches!(rx.recv(), Ok(Msg::Stop)));
        s.off();
        assert!(s.want.is_none() && s.running.is_none() && s.refused.is_none() && !s.gave_up);
    }

    static CANCELLED: Mutex<Vec<u64>> = Mutex::new(Vec::new());

    #[test]
    fn the_dictations_of_a_controller_that_panics_are_cancelled() {
        let note = |id| CANCELLED.locked().push(id);
        let died = std::thread::spawn(move || {
            let mut ours = Ours::new(note);
            ours.session = Some(session(901));
            ours.finishing = Some(session(900));
            panic!("in the controller");
        });
        assert!(died.join().is_err());
        assert_eq!(*CANCELLED.locked(), [901, 900]);
        // Over already: there is nothing to cancel.
        let mut ours = Ours::new(note);
        ours.session = Some(session(902));
        ours.session = None;
        drop(ours);
        assert_eq!(CANCELLED.locked().len(), 2);
    }

    /// A real keyboard hook for a moment, three times over. Not part of the
    /// suite: `cargo test -p peika --lib flow::tests -- --ignored`.
    #[cfg(windows)]
    #[test]
    #[ignore = "installs a keyboard hook"]
    fn the_hook_is_gone_when_its_listener_is_dropped_and_comes_back() {
        for _ in 0..3 {
            let (tx, rx) = mpsc::channel();
            let began = Instant::now();
            let listener = os::listen(FlowKey::RightCtrl, Box::new(move |event, _| tx.send(event).unwrap_or_default())).expect("the hook");
            drop(listener);
            assert!(began.elapsed() < Duration::from_secs(1));
            // The hook's last word, and then its sink is gone.
            assert_eq!(rx.iter().last(), Some(KeyEvent::Lost));
        }
    }
}
