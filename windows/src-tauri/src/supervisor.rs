// The background parts of the app, started, watched and restarted in one place.
//
// A part is a long-running thread or task: the relay listener (pipe.rs), the
// voice listener (voice/mod.rs), Flow (flow/mod.rs), the cursor polls of the
// island and of desktop Peika (island.rs, desktop.rs), the Spotify listener
// (spotify.rs), and the voice that speaks (voice/speak.rs: it starts again at its
// next sentence, by a rule of its own). One that panics, or ends when nobody
// asked it to, is started again after 1, 5 and 30 seconds; after that it is
// Failed, for one of three fixed reasons, and says so to the user where it has a
// place to. One that was turned off, or ends because the app is closing, is
// Stopped. After 10 minutes of running the count of tries starts over: worked
// out at the next end, not by a timer.
//
// `Core` is the rules of one part: no thread, no clock, no app. Around it, one
// thread makes every start, so two never cross. It is blocked on its channel
// while nothing is due (`Supervisor::work`).
//
// It is a safety net: a panic is still a bug. What a panic said is dropped,
// never kept and never logged: the log has the part's name.

use std::future::Future;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use crate::lock::MutexExt;

/// The names of the parts: in the log, and for `trip`.
pub const RELAY: &str = "relay";
pub const VOICE: &str = "voice";
pub const FLOW: &str = "flow";
pub const ISLAND: &str = "island";
pub const DESKTOP: &str = "desktop";
pub const SPOTIFY: &str = "spotify";
pub const SPEAKER: &str = "speaker";
/// Not a part but a one-shot job: for `trip` only.
#[cfg_attr(not(windows), allow(dead_code))]
pub const DICTATION: &str = "dictation";

/// When a part is started again, and when its count of tries starts over.
#[derive(Debug, Clone, Copy)]
pub struct Schedule {
    pub waits: [Duration; 3],
    pub quiet: Duration,
}

pub const SCHEDULE: Schedule = Schedule {
    waits: [Duration::from_secs(1), Duration::from_secs(5), Duration::from_secs(30)],
    quiet: Duration::from_secs(10 * 60),
};

/// How a run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum How {
    Panicked,
    /// It came back and nobody had asked it to.
    Returned,
    /// It came back because it was told to, or because there was nothing for it
    /// to do here (voice without a microphone): not a failure.
    Stopped,
    /// It could not be started.
    NotStarted,
}

/// Why a part is Failed. Fixed phrases: never text from a panic.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    Panicked,
    Ended,
    NotStarted,
}

impl Reason {
    pub fn phrase(self) -> &'static str {
        match self {
            Self::Panicked => "stopped after a panic",
            Self::Ended => "ended on its own",
            Self::NotStarted => "could not start",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Running,
    /// Not running: turned off, at its own end, or waiting to be started again.
    Stopped,
    Failed(Reason),
}

/// What is to be done about an end.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Next {
    Restart { after: Duration },
    Fail { reason: Reason },
    Nothing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Stopped,
    /// To be started at this time.
    Due(Instant),
    Running { since: Instant },
    Failed(Reason),
}

/// The rules of one part.
struct Core {
    schedule: Schedule,
    wanted: bool,
    phase: Phase,
    /// Failures in a row.
    tries: usize,
    /// The latest run: what an older one says is for nobody.
    generation: u64,
}

impl Core {
    fn new(schedule: Schedule) -> Self {
        Self { schedule, wanted: false, phase: Phase::Stopped, tries: 0, generation: 0 }
    }

    fn state(&self) -> State {
        match self.phase {
            Phase::Running { .. } => State::Running,
            Phase::Stopped | Phase::Due(_) => State::Stopped,
            Phase::Failed(reason) => State::Failed(reason),
        }
    }

    /// The user turned it on or off. Off also ends Failed and the count of tries.
    fn want(&mut self, on: bool, now: Instant) {
        match (self.wanted, on) {
            (false, true) => self.phase = Phase::Due(now),
            (true, false) => {
                self.phase = Phase::Stopped;
                self.tries = 0;
            }
            _ => {}
        }
        self.wanted = on;
    }

    /// The run there is, if any, is about to be told to stop: its end is no
    /// failure. Failed stays, and so does the count of tries.
    fn hold(&mut self, now: Instant) {
        self.rested(now);
        if matches!(self.phase, Phase::Running { .. } | Phase::Due(_)) {
            self.phase = Phase::Stopped;
        }
    }

    /// On, with a new run in place of the one there is. One that waits to be
    /// started again goes on waiting, and one that is Failed stays so.
    fn renew(&mut self, now: Instant) {
        if !self.wanted {
            self.want(true, now);
        } else if matches!(self.phase, Phase::Running { .. } | Phase::Stopped) {
            self.hold(now);
            self.phase = Phase::Due(now);
        }
    }

    /// The count starts over after a run that lasted.
    fn rested(&mut self, now: Instant) {
        if let Phase::Running { since } = self.phase {
            if now.saturating_duration_since(since) >= self.schedule.quiet {
                self.tries = 0;
            }
        }
    }

    /// The generation of the run to start now, if one is due.
    fn begin(&mut self, now: Instant) -> Option<u64> {
        match self.phase {
            Phase::Due(at) if at <= now => {
                self.phase = Phase::Running { since: now };
                self.generation += 1;
                Some(self.generation)
            }
            _ => None,
        }
    }

    /// When it has to be started: None is nothing to wake up for.
    fn due(&self) -> Option<Instant> {
        match self.phase {
            Phase::Due(at) => Some(at),
            _ => None,
        }
    }

    fn current(&self, generation: u64) -> bool {
        self.generation == generation && matches!(self.phase, Phase::Running { .. })
    }

    fn ended(&mut self, how: How, generation: u64, now: Instant) -> Next {
        // An older run, or one that was told to stop.
        if !self.current(generation) {
            return Next::Nothing;
        }
        let reason = match how {
            How::Stopped => {
                self.phase = Phase::Stopped;
                return Next::Nothing;
            }
            How::Panicked => Reason::Panicked,
            How::Returned => Reason::Ended,
            How::NotStarted => Reason::NotStarted,
        };
        self.rested(now);
        self.tries += 1;
        match self.schedule.waits.get(self.tries - 1) {
            Some(&after) => {
                self.phase = Phase::Due(now + after);
                Next::Restart { after }
            }
            None => {
                self.phase = Phase::Failed(reason);
                Next::Fail { reason }
            }
        }
    }

    /// The wait it was given, until `due`, is until then instead. False when it
    /// is no longer that wait: turned off since, and maybe on again.
    fn wait(&mut self, due: Instant, until: Instant) -> bool {
        let waits = self.phase == Phase::Due(due);
        if waits {
            self.phase = Phase::Due(until);
        }
        waits
    }
}

/// A part could not be started.
pub struct NotStarted;

/// A background part. `C` is what its functions are given: the app, or a
/// test's own.
pub struct Part<C> {
    pub name: &'static str,
    /// Makes what the part needs and gives its body to `Run::thread` or
    /// `Run::task`. Called on the supervisor's thread: it must not wait.
    pub start: fn(&C, Run) -> Result<(), NotStarted>,
    /// Frees what the dead run left. Given how long the part will be down
    /// (None: for good), and may answer with a shorter wait.
    pub release: fn(&C, Option<Duration>) -> Option<Duration>,
    /// The part is given up on: tells the user.
    pub failed: fn(&C, Reason),
}

enum Msg {
    /// Something may be due.
    Wake,
    Ended { name: &'static str, generation: u64, how: How },
}

/// What the supervisor's thread and everyone else share.
struct Desk {
    parts: Mutex<Parts>,
    tx: Sender<Msg>,
    say: Box<dyn Fn(&str) + Send + Sync>,
}

struct Parts {
    cores: Vec<(&'static str, Core)>,
    /// The app is closing: nothing starts any more.
    closing: bool,
}

impl Parts {
    fn core(&mut self, name: &str) -> Option<&mut Core> {
        self.cores.iter_mut().find(|(n, _)| *n == name).map(|(_, core)| core)
    }

    /// When a part has to be started: None is nothing to wake up for.
    fn due(&self) -> Option<Instant> {
        self.cores.iter().filter_map(|(_, core)| core.due()).min()
    }
}

impl Desk {
    /// Changes a part's core; the thread looks at what is due after it.
    fn change(&self, name: &str, with: impl FnOnce(&mut Core, Instant)) {
        let stopped = {
            let mut parts = self.parts.locked();
            if parts.closing {
                return;
            }
            let Some(core) = parts.core(name) else { return };
            let before = core.state();
            with(core, Instant::now());
            before != State::Stopped && !core.wanted
        };
        if stopped {
            self.note(name, "stopped");
        }
        let _ = self.tx.send(Msg::Wake);
    }

    fn close(&self) {
        let mut parts = self.parts.locked();
        parts.closing = true;
        let now = Instant::now();
        for (_, core) in &mut parts.cores {
            core.want(false, now);
        }
    }

    fn state(&self, name: &str) -> State {
        self.parts.locked().core(name).map_or(State::Stopped, |core| core.state())
    }

    /// One line in the log. Writing it must not end the supervisor.
    fn note(&self, name: &str, what: &str) {
        let _ = catch_unwind(AssertUnwindSafe(|| (self.say)(&format!("part {name}: {what}"))));
    }
}

/// One run of a part, for its `start`.
pub struct Run {
    name: &'static str,
    generation: u64,
    desk: Arc<Desk>,
}

impl Run {
    /// Still the run that is wanted: not turned off or replaced since.
    pub fn current(&self) -> bool {
        self.desk.parts.locked().core(self.name).is_some_and(|core| core.current(self.generation))
    }

    /// The part's body on a thread of its own.
    pub fn thread(self, body: impl FnOnce() -> How + Send + 'static) -> Result<(), NotStarted> {
        let spawned = std::thread::Builder::new().name(self.name.into()).spawn(move || {
            let ended = catch_unwind(AssertUnwindSafe(body));
            self.ended(match &ended {
                Ok(how) => *how,
                Err(_) => How::Panicked,
            });
            // Told first: dropping what was thrown may panic too.
            drop(ended);
        });
        spawned.map(drop).map_err(|_| NotStarted)
    }

    /// The part's body as a task. Another one, idle, waits for its end.
    pub fn task(self, body: impl Future<Output = How> + Send + 'static) {
        tauri::async_runtime::spawn(async move {
            let ended = tauri::async_runtime::spawn(body).await;
            self.ended(match &ended {
                Ok(how) => *how,
                Err(tauri::Error::JoinError(why)) if why.is_panic() => How::Panicked,
                Err(_) => How::Returned,
            });
            drop(ended);
        });
    }

    fn ended(&self, how: How) {
        let _ = self.desk.tx.send(Msg::Ended { name: self.name, generation: self.generation, how });
    }
}

struct Supervisor<C> {
    ctx: C,
    parts: Vec<Part<C>>,
    desk: Arc<Desk>,
}

impl<C: Send + 'static> Supervisor<C> {
    /// Starts the supervisor's thread; its parts start when they are wanted.
    fn spawn(ctx: C, parts: Vec<Part<C>>, schedule: Schedule, say: Box<dyn Fn(&str) + Send + Sync>) -> Arc<Desk> {
        let (tx, rx) = channel();
        let cores = parts.iter().map(|part| (part.name, Core::new(schedule))).collect();
        let desk = Arc::new(Desk { parts: Mutex::new(Parts { cores, closing: false }), tx, say });
        let supervisor = Self { ctx, parts, desk: desk.clone() };
        let spawned = std::thread::Builder::new().name("supervisor".into()).spawn(move || supervisor.work(&rx));
        if spawned.is_err() {
            let _ = catch_unwind(AssertUnwindSafe(|| (desk.say)("supervisor: no thread")));
        }
        desk
    }

    fn work(&self, rx: &Receiver<Msg>) {
        loop {
            self.start_due();
            // Blocked until something is said, or until the earliest start due.
            let due = self.desk.parts.locked().due();
            let msg = match due {
                None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
                Some(at) => rx.recv_timeout(at.saturating_duration_since(Instant::now())),
            };
            match msg {
                Ok(Msg::Ended { name, generation, how }) => self.ended(name, generation, how),
                Ok(Msg::Wake) | Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }

    fn start_due(&self) {
        for part in &self.parts {
            // The lock is let go of before the part's own code runs.
            let begun = self.desk.parts.locked().core(part.name).and_then(|core| core.begin(Instant::now()));
            let Some(generation) = begun else { continue };
            self.desk.note(part.name, "running");
            let run = Run { name: part.name, generation, desk: self.desk.clone() };
            match catch_unwind(AssertUnwindSafe(|| (part.start)(&self.ctx, run))) {
                Ok(Ok(())) => {}
                Ok(Err(NotStarted)) => self.ended(part.name, generation, How::NotStarted),
                Err(_) => self.ended(part.name, generation, How::Panicked),
            }
        }
    }

    fn ended(&self, name: &str, generation: u64, how: How) {
        let Some(part) = self.parts.iter().find(|part| part.name == name) else { return };
        let now = Instant::now();
        let (next, current, tries) = {
            let mut parts = self.desk.parts.locked();
            let Some(core) = parts.core(name) else { return };
            let current = core.current(generation);
            (core.ended(how, generation, now), current, core.tries)
        };
        match next {
            Next::Nothing if current => self.desk.note(name, "stopped"),
            Next::Nothing => {}
            Next::Restart { after } => {
                // What the dead run left is freed before any wait.
                let due = now + after;
                let after = self.release(part, Some(after)).unwrap_or(after);
                let waits = {
                    let mut parts = self.desk.parts.locked();
                    parts.core(name).is_some_and(|core| core.wait(due, Instant::now() + after))
                };
                // Turned off meanwhile: there is nothing to say.
                if waits {
                    self.desk.note(name, &format!("restart {tries} in {} s", after.as_secs()));
                }
            }
            Next::Fail { reason } => {
                self.release(part, None);
                if self.desk.state(name) == State::Failed(reason) {
                    self.desk.note(name, &format!("failed ({})", reason.phrase()));
                    let _ = catch_unwind(AssertUnwindSafe(|| (part.failed)(&self.ctx, reason)));
                }
            }
        }
    }

    fn release(&self, part: &Part<C>, down: Option<Duration>) -> Option<Duration> {
        catch_unwind(AssertUnwindSafe(|| (part.release)(&self.ctx, down))).ok().flatten()
    }
}

// ── The app's own ────────────────────────────────────────────────────────────

static DESK: OnceLock<Arc<Desk>> = OnceLock::new();

/// Makes the supervisor and registers the parts. None runs until it is wanted.
pub fn start(app: &AppHandle, parts: Vec<Part<AppHandle>>) {
    DESK.get_or_init(|| Supervisor::spawn(app.clone(), parts, SCHEDULE, Box::new(|line| crate::log::line(line))));
}

/// Whether the user wants the part. Turned off, its run counts as stopped from
/// here on: call it before the part is told to stop.
pub fn want(name: &str, on: bool) {
    if let Some(desk) = DESK.get() {
        desk.change(name, |core, now| core.want(on, now));
    }
}

/// The part is on, and a new run is wanted (its settings changed): made unless
/// it has failed. Call it before the old run is told to stop.
pub fn renew(name: &str) {
    if let Some(desk) = DESK.get() {
        desk.change(name, Core::renew);
    }
}

/// The part is about to be told to stop for a moment; `renew` starts it again.
pub fn hold(name: &str) {
    if let Some(desk) = DESK.get() {
        desk.change(name, Core::hold);
    }
}

/// The app is closing: whatever ends from here on is Stopped, and nothing starts.
pub fn closing() {
    if let Some(desk) = DESK.get() {
        desk.close();
    }
}

pub fn state(name: &str) -> State {
    DESK.get().map_or(State::Stopped, |desk| desk.state(name))
}

// ── A flag that says a one-shot job is under way ─────────────────────────────

/// A job's flag, set for as long as this is held: cleared however the job
/// ends, a panic included.
#[must_use = "the flag is cleared as soon as it is dropped"]
pub struct Busy(&'static AtomicBool);

impl Busy {
    /// None when the job is already under way.
    pub fn take(flag: &'static AtomicBool) -> Option<Self> {
        (!flag.swap(true, Ordering::SeqCst)).then_some(Self(flag))
    }
}

impl Drop for Busy {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

// ── A panic on purpose, for the hand test ────────────────────────────────────

/// Where a part can be made to panic.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Point {
    Start,
    Work,
}

/// Release builds have no such switch.
#[cfg(not(debug_assertions))]
#[inline(always)]
pub fn trip(_part: &str, _point: Point) {}

#[cfg(debug_assertions)]
pub use debug::trip;

#[cfg(debug_assertions)]
mod debug {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::OnceLock;

    use super::Point;

    /// `PEIKA_PANIC_PART=<name>[@work][:<times>]`, in a debug build only: the
    /// part panics when it starts (or at its first work), that many times (1).
    const VARIABLE: &str = "PEIKA_PANIC_PART";

    pub(super) struct Fuse {
        part: String,
        point: Point,
        left: AtomicUsize,
    }

    impl Fuse {
        pub(super) fn parse(text: &str) -> Self {
            let (text, times) = match text.rsplit_once(':') {
                Some((text, times)) => (text, times.trim().parse().unwrap_or(1)),
                None => (text, 1),
            };
            let (part, point) = match text.strip_suffix("@work") {
                Some(part) => (part, Point::Work),
                None => (text, Point::Start),
            };
            Self { part: part.trim().into(), point, left: AtomicUsize::new(times) }
        }

        /// Whether this one panics: counted.
        pub(super) fn blows(&self, part: &str, point: Point) -> bool {
            self.part == part
                && self.point == point
                && self.left.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |left| left.checked_sub(1)).is_ok()
        }
    }

    /// Panics when the variable says this part does, here.
    pub fn trip(part: &str, point: Point) {
        static FUSE: OnceLock<Option<Fuse>> = OnceLock::new();
        let fuse = FUSE.get_or_init(|| std::env::var(VARIABLE).ok().map(|text| Fuse::parse(&text)));
        assert!(!fuse.as_ref().is_some_and(|fuse| fuse.blows(part, point)), "a panic on purpose in {part}");
    }
}

/// A supervisor with a context of their own, for the tests of the parts too.
#[cfg(test)]
pub mod testing {
    use super::*;

    pub struct Supervised(Arc<Desk>);

    impl Supervised {
        pub fn new<C: Send + 'static>(
            ctx: C,
            parts: Vec<Part<C>>,
            schedule: Schedule,
            say: impl Fn(&str) + Send + Sync + 'static,
        ) -> Self {
            Self(Supervisor::spawn(ctx, parts, schedule, Box::new(say)))
        }

        pub fn want(&self, name: &str, on: bool) {
            self.0.change(name, |core, now| core.want(on, now));
        }

        pub fn renew(&self, name: &str) {
            self.0.change(name, Core::renew);
        }

        pub fn close(&self) {
            self.0.close();
        }

        pub fn state(&self, name: &str) -> State {
            self.0.state(name)
        }

        /// When the supervisor wakes up by itself, if it does.
        pub fn wakes_up(&self) -> Option<Instant> {
            self.0.parts.locked().due()
        }
    }

    /// Waits for `what`, at most five seconds.
    pub fn until(what: impl Fn() -> bool) {
        let started = Instant::now();
        while !what() {
            assert!(started.elapsed() < Duration::from_secs(5), "it never came");
            std::thread::sleep(Duration::from_millis(2));
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicUsize;

    use super::testing::{until, Supervised};
    use super::*;

    const SECOND: Duration = Duration::from_secs(1);
    const MINUTE: Duration = Duration::from_secs(60);

    /// A part that is on and runs, at `now`.
    fn running(now: Instant) -> (Core, u64) {
        let mut core = Core::new(SCHEDULE);
        core.want(true, now);
        let generation = core.begin(now).expect("due at once");
        (core, generation)
    }

    /// The run fails at `now`, and the part starts again when that is due.
    fn fail(core: &mut Core, now: &mut Instant) -> Next {
        let next = core.ended(How::Panicked, core.generation, *now);
        if let Next::Restart { after } = next {
            assert_eq!(core.begin(*now), None, "not before its time");
            *now += after;
            assert!(core.begin(*now).is_some());
        }
        next
    }

    fn restart(seconds: u64) -> Next {
        Next::Restart { after: Duration::from_secs(seconds) }
    }

    #[test]
    fn it_is_started_again_after_1_5_and_30_seconds_and_then_failed() {
        let mut now = Instant::now();
        let (mut core, _) = running(now);
        assert_eq!(fail(&mut core, &mut now), restart(1));
        assert_eq!(fail(&mut core, &mut now), restart(5));
        assert_eq!(fail(&mut core, &mut now), restart(30));
        assert_eq!(core.state(), State::Running);
        assert_eq!(fail(&mut core, &mut now), Next::Fail { reason: Reason::Panicked });
        assert_eq!(core.state(), State::Failed(Reason::Panicked));
        assert_eq!(core.due(), None);
    }

    #[test]
    fn an_end_nobody_asked_for_counts_like_a_panic_and_has_its_own_reason() {
        for (how, reason, phrase) in [
            (How::Panicked, Reason::Panicked, "stopped after a panic"),
            (How::Returned, Reason::Ended, "ended on its own"),
            (How::NotStarted, Reason::NotStarted, "could not start"),
        ] {
            let mut now = Instant::now();
            let (mut core, _) = running(now);
            for seconds in [1, 5, 30] {
                assert_eq!(core.ended(how, core.generation, now), restart(seconds));
                now += Duration::from_secs(seconds);
                core.begin(now);
            }
            assert_eq!(core.ended(how, core.generation, now), Next::Fail { reason });
            assert_eq!(reason.phrase(), phrase);
        }
    }

    #[test]
    fn an_end_that_was_asked_for_is_stopped_and_does_not_count() {
        let mut now = Instant::now();
        let (mut core, generation) = running(now);
        assert_eq!(core.ended(How::Stopped, generation, now), Next::Nothing);
        assert_eq!((core.state(), core.due(), core.tries), (State::Stopped, None, 0));

        // Told to stop, whatever it then does: no failure either.
        for how in [How::Panicked, How::Returned, How::Stopped, How::NotStarted] {
            let (mut core, generation) = running(now);
            core.want(false, now);
            assert_eq!(core.ended(how, generation, now), Next::Nothing);
            assert_eq!((core.state(), core.due()), (State::Stopped, None));
        }

        // Nor does a stop in the middle of a row of failures.
        let (mut core, _) = running(now);
        assert_eq!(fail(&mut core, &mut now), restart(1));
        core.renew(now);
        core.begin(now);
        assert_eq!(fail(&mut core, &mut now), restart(5));
    }

    #[test]
    fn the_end_of_an_old_run_is_ignored() {
        let now = Instant::now();
        let (mut core, old) = running(now);
        core.renew(now);
        // Between the two: the old one was told to stop.
        assert_eq!(core.ended(How::Panicked, old, now), Next::Nothing);
        let new = core.begin(now).expect("the new run");
        assert_ne!(old, new);
        assert_eq!(core.ended(How::Panicked, old, now), Next::Nothing);
        assert_eq!((core.state(), core.tries), (State::Running, 0));
        assert!(core.current(new) && !core.current(old));
    }

    #[test]
    fn the_end_of_an_old_run_does_not_start_what_was_turned_off() {
        let now = Instant::now();
        let (mut core, old) = running(now);
        core.want(false, now);
        assert_eq!(core.ended(How::Panicked, old, now + SECOND), Next::Nothing);
        assert_eq!((core.due(), core.begin(now + MINUTE)), (None, None));
        // On again and off again before that end is told.
        core.want(true, now);
        core.want(false, now);
        assert_eq!(core.ended(How::Returned, old, now), Next::Nothing);
        assert_eq!(core.begin(now + MINUTE), None);
    }

    #[test]
    fn turned_off_while_it_waits_it_stays_off() {
        let now = Instant::now();
        let (mut core, generation) = running(now);
        assert_eq!(core.ended(How::Panicked, generation, now), restart(1));
        core.want(false, now);
        assert_eq!((core.state(), core.due(), core.begin(now + MINUTE)), (State::Stopped, None, None));
        // Nor does the wait it was given bring it back, or hold it up once it is on again.
        assert!(!core.wait(now + SECOND, now));
        assert_eq!(core.begin(now + MINUTE), None);
        core.want(true, now);
        assert!(!core.wait(now + SECOND, now + MINUTE));
        assert!(core.begin(now).is_some());
    }

    #[test]
    fn a_failure_within_ten_minutes_keeps_counting_and_a_longer_run_starts_over() {
        let mut now = Instant::now();
        let (mut core, _) = running(now);
        assert_eq!(fail(&mut core, &mut now), restart(1));
        now += 10 * MINUTE - SECOND;
        assert_eq!(fail(&mut core, &mut now), restart(5));
        now += 10 * MINUTE;
        assert_eq!(fail(&mut core, &mut now), restart(1));
        // Worked out at the end: nothing waits for it.
        assert_eq!(core.due(), None);
    }

    #[test]
    fn failed_stays_until_it_is_turned_off_and_on() {
        let mut now = Instant::now();
        let (mut core, _) = running(now);
        while core.state() == State::Running {
            fail(&mut core, &mut now);
        }
        let failed = State::Failed(Reason::Panicked);
        core.want(true, now);
        core.renew(now);
        core.hold(now);
        assert_eq!((core.state(), core.due(), core.begin(now + MINUTE)), (failed, None, None));
        core.want(false, now);
        assert_eq!(core.state(), State::Stopped);
        core.want(true, now);
        assert!(core.begin(now).is_some());
        // With all its tries again.
        assert_eq!(fail(&mut core, &mut now), restart(1));
    }

    #[test]
    fn a_change_of_settings_is_a_new_run_but_never_cuts_a_wait_short() {
        let now = Instant::now();
        let (mut core, generation) = running(now);
        assert_eq!(core.ended(How::Panicked, generation, now), restart(1));
        core.renew(now);
        assert_eq!(core.begin(now), None);
        // The part itself may: its release gives a shorter one.
        assert!(core.wait(now + SECOND, now + SECOND / 2));
        assert_eq!(core.due(), Some(now + SECOND / 2));
        assert!(core.begin(now + SECOND).is_some());
        // Of one that was off, it is turned on.
        let mut off = Core::new(SCHEDULE);
        off.renew(now);
        assert!(off.wanted && off.begin(now).is_some());
    }

    #[test]
    fn with_nothing_due_there_is_no_time_to_wake_up_at() {
        let now = Instant::now();
        assert_eq!(Core::new(SCHEDULE).due(), None);
        let (mut core, generation) = running(now);
        assert_eq!(core.due(), None);
        core.ended(How::Panicked, generation, now);
        assert_eq!(core.due(), Some(now + SECOND));
        core.want(false, now);
        assert_eq!(core.due(), None);
    }

    // ── The shell, with real threads ─────────────────────────────────────────

    const SECRET: &str = "what the user typed";

    const FAST: Schedule = Schedule {
        waits: [Duration::from_millis(5), Duration::from_millis(10), Duration::from_millis(15)],
        quiet: Duration::from_secs(600),
    };

    /// What a test's part does, and what was seen of it.
    #[derive(Default)]
    struct Seen {
        /// It panics this many times, then runs until told to stop.
        panics: usize,
        starts: AtomicUsize,
        released: Mutex<Vec<Option<Duration>>>,
        failed: Mutex<Vec<Reason>>,
        lines: Mutex<Vec<String>>,
        /// Dropped, the healthy run ends.
        stop: Mutex<Option<Sender<()>>>,
    }

    type Ctx = Arc<Seen>;
    type Start = fn(&Ctx, Run) -> Result<(), NotStarted>;

    fn start_thread(seen: &Ctx, run: Run) -> Result<(), NotStarted> {
        let nth = seen.starts.fetch_add(1, Ordering::SeqCst) + 1;
        let (tx, rx) = channel::<()>();
        *seen.stop.locked() = Some(tx);
        let panics = nth <= seen.panics;
        run.thread(move || {
            assert!(!panics, "{SECRET}");
            let _ = rx.recv();
            How::Returned
        })
    }

    fn start_task(seen: &Ctx, run: Run) -> Result<(), NotStarted> {
        let panics = seen.starts.fetch_add(1, Ordering::SeqCst) < seen.panics;
        run.task(async move {
            assert!(!panics, "{SECRET}");
            std::future::pending::<How>().await
        });
        Ok(())
    }

    fn start_not(seen: &Ctx, _run: Run) -> Result<(), NotStarted> {
        seen.starts.fetch_add(1, Ordering::SeqCst);
        Err(NotStarted)
    }

    fn supervised(panics: usize, schedule: Schedule, start: Start) -> (Ctx, Supervised) {
        let seen = Arc::new(Seen { panics, ..Seen::default() });
        let part = Part {
            name: "test",
            start,
            release: |seen: &Ctx, down| {
                seen.released.locked().push(down);
                down
            },
            failed: |seen: &Ctx, reason| seen.failed.locked().push(reason),
        };
        let log = seen.clone();
        let parts = Supervised::new(seen.clone(), vec![part], schedule, move |line| log.lines.locked().push(line.into()));
        (seen, parts)
    }

    #[test]
    fn a_part_that_panics_twice_runs_the_third_time() {
        for start in [start_thread as Start, start_task] {
            let (seen, parts) = supervised(2, FAST, start);
            assert_eq!((parts.state("test"), parts.wakes_up()), (State::Stopped, None));
            parts.want("test", true);
            until(|| seen.starts.load(Ordering::SeqCst) == 3 && parts.state("test") == State::Running);
            assert_eq!(*seen.released.locked(), [Some(FAST.waits[0]), Some(FAST.waits[1])]);
            assert!(seen.failed.locked().is_empty());
            // Healthy: the thread sleeps until something is said to it.
            assert_eq!(parts.wakes_up(), None);
            let (running, again) = ("part test: running", |n| format!("part test: restart {n} in 0 s"));
            assert_eq!(*seen.lines.locked(), [running, &again(1), running, &again(2), running]);
            parts.close();
        }
    }

    #[test]
    fn the_fourth_failure_is_failed_is_told_once_and_says_nothing_of_the_panic() {
        let (seen, parts) = supervised(usize::MAX, FAST, start_thread);
        parts.want("test", true);
        until(|| !seen.failed.locked().is_empty());
        assert_eq!(seen.starts.load(Ordering::SeqCst), 4);
        assert_eq!(parts.state("test"), State::Failed(Reason::Panicked));
        assert_eq!(*seen.failed.locked(), [Reason::Panicked]);
        // Given up for good: what is left is freed for good.
        assert_eq!(seen.released.locked().last(), Some(&None));
        assert_eq!(parts.wakes_up(), None);
        let lines = seen.lines.locked().clone();
        assert_eq!(lines.last().map(String::as_str), Some("part test: failed (stopped after a panic)"));
        assert!(lines.iter().all(|line| line.starts_with("part test: ") && !line.contains(SECRET)));
    }

    #[test]
    fn a_part_that_cannot_start_goes_through_the_tries() {
        let (seen, parts) = supervised(0, FAST, start_not);
        parts.want("test", true);
        until(|| !seen.failed.locked().is_empty());
        assert_eq!(*seen.failed.locked(), [Reason::NotStarted]);
        assert_eq!(seen.starts.load(Ordering::SeqCst), 4);
    }

    #[test]
    fn a_start_that_panics_does_not_end_the_supervisor() {
        fn start(seen: &Ctx, run: Run) -> Result<(), NotStarted> {
            assert!(seen.starts.fetch_add(1, Ordering::SeqCst) > 0, "{SECRET}");
            start_thread(seen, run)
        }
        let (seen, parts) = supervised(0, FAST, start);
        parts.want("test", true);
        until(|| seen.starts.load(Ordering::SeqCst) == 3 && parts.state("test") == State::Running);
        assert!(seen.lines.locked().iter().all(|line| !line.contains(SECRET)));
        parts.close();
    }

    #[test]
    fn turned_off_during_the_wait_it_is_not_started_again() {
        let slow = Schedule { waits: [Duration::from_millis(60); 3], ..FAST };
        let (seen, parts) = supervised(usize::MAX, slow, start_thread);
        parts.want("test", true);
        until(|| seen.lines.locked().iter().any(|line| line.contains("restart 1")));
        parts.want("test", false);
        assert_eq!((parts.state("test"), parts.wakes_up()), (State::Stopped, None));
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(seen.starts.load(Ordering::SeqCst), 1);
        assert!(seen.failed.locked().is_empty());
        // On again: at once, with nothing held against it.
        parts.want("test", true);
        until(|| seen.starts.load(Ordering::SeqCst) == 2);
        parts.close();
    }

    #[test]
    fn a_new_run_replaces_the_old_one_whose_end_is_not_a_failure() {
        let (seen, parts) = supervised(0, FAST, start_thread);
        parts.want("test", true);
        until(|| seen.starts.load(Ordering::SeqCst) == 1);
        // As voice does: marked first, then told to stop.
        let old = seen.stop.locked().take();
        parts.renew("test");
        drop(old);
        until(|| seen.starts.load(Ordering::SeqCst) == 2);
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!((seen.starts.load(Ordering::SeqCst), parts.state("test")), (2, State::Running));
        assert!(seen.released.locked().is_empty());
        parts.close();
    }

    #[test]
    fn what_ends_while_the_app_closes_is_stopped_and_nothing_starts() {
        let (seen, parts) = supervised(0, FAST, start_thread);
        parts.want("test", true);
        until(|| seen.starts.load(Ordering::SeqCst) == 1);
        parts.close();
        seen.stop.locked().take();
        parts.want("test", true);
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!((parts.state("test"), seen.starts.load(Ordering::SeqCst)), (State::Stopped, 1));
        assert!(seen.failed.locked().is_empty() && seen.released.locked().is_empty());
    }

    // ── The flag and the fuse ────────────────────────────────────────────────

    #[test]
    fn a_flag_is_cleared_however_its_job_ends() {
        static FLAG: AtomicBool = AtomicBool::new(false);
        let busy = Busy::take(&FLAG).expect("free");
        assert!(Busy::take(&FLAG).is_none());
        drop(busy);
        let panicked = std::thread::spawn(|| {
            let _busy = Busy::take(&FLAG).expect("free again");
            panic!("in the job");
        });
        assert!(panicked.join().is_err());
        assert!(Busy::take(&FLAG).is_some());
    }

    #[cfg(debug_assertions)]
    #[test]
    fn the_fuse_is_one_part_one_point_and_so_many_times() {
        use super::debug::Fuse;
        let fuse = Fuse::parse("relay");
        assert!(!fuse.blows("voice", Point::Start) && !fuse.blows("relay", Point::Work));
        assert!(fuse.blows("relay", Point::Start));
        assert!(!fuse.blows("relay", Point::Start));
        let fuse = Fuse::parse("voice@work:2");
        assert!(!fuse.blows("voice", Point::Start));
        assert!(fuse.blows("voice", Point::Work) && fuse.blows("voice", Point::Work));
        assert!(!fuse.blows("voice", Point::Work));
        let fuse = Fuse::parse("relay:4");
        assert_eq!((0..6).filter(|_| fuse.blows("relay", Point::Start)).count(), 4);
    }

    #[cfg(debug_assertions)]
    #[test]
    fn every_part_can_be_tripped_at_its_start_and_at_work() {
        use super::debug::Fuse;
        const ALL: [&str; 7] = [RELAY, VOICE, FLOW, ISLAND, DESKTOP, SPOTIFY, SPEAKER];
        for name in ALL {
            let (start, work) = (Fuse::parse(name), Fuse::parse(&format!("{name}@work")));
            for other in ALL.iter().filter(|other| **other != name) {
                assert!(!start.blows(other, Point::Start) && !work.blows(other, Point::Work));
            }
            assert!(!start.blows(name, Point::Work) && !work.blows(name, Point::Start));
            assert!(start.blows(name, Point::Start) && work.blows(name, Point::Work));
        }
    }
}
