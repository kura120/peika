// The stop of the app: a list of steps, run one after the other, with a time
// limit on each and on the whole.
//
// A step runs on a thread of its own. One that runs over its time is left behind
// and the next one runs; one that panics is over. When the whole runs out of
// time the steps that are left are not run. So a stop always ends, whatever its
// steps do, and it runs once.
//
// The steps release what waits; none of them decides anything. A hook that is
// released has no decision, and its agent asks in the terminal (pipe.rs).
//
// `Stop` has no app and no window, so the tests run it with steps of their own.
// The app's own list is `STEPS`.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use tauri::AppHandle;

use crate::{log, pipe, supervisor};

/// `C` is what the steps are run with: the app, or a test's own.
struct Step<C> {
    /// For the log.
    name: &'static str,
    /// Past this it is left behind.
    budget: Duration,
    /// Told how long it has: its budget, or what is left of the whole.
    run: fn(&C, Duration),
}

/// How a step ended.
enum End {
    Done,
    Panicked,
    Late,
    NoThread,
}

/// A stop: it runs once.
struct Stop {
    begun: OnceLock<Instant>,
}

impl Stop {
    const fn new() -> Self {
        Self { begun: OnceLock::new() }
    }

    /// Runs the steps and returns within `total`. False, at once, when the stop
    /// was begun before: it does nothing then.
    fn run<C: Clone + Send + 'static>(
        &self,
        steps: &[Step<C>],
        ctx: &C,
        total: Duration,
        note: &dyn Fn(&str),
    ) -> bool {
        let begun = Instant::now();
        if self.begun.set(begun).is_err() {
            return false;
        }
        say(note, "stop: begun");
        for (at, step) in steps.iter().enumerate() {
            let left = total.saturating_sub(begun.elapsed());
            if left.is_zero() {
                say(note, &format!("stop: out of time, {} not run", steps.len().saturating_sub(at)));
                return true;
            }
            let started = Instant::now();
            let end = one(step, ctx, step.budget.min(left));
            let what = match end {
                End::Done => format!("done ({} ms)", started.elapsed().as_millis()),
                End::Panicked => "panicked".to_string(),
                End::Late => "over its time".to_string(),
                End::NoThread => "not run, no thread".to_string(),
            };
            say(note, &format!("stop: {} {what}", step.name));
        }
        say(note, &format!("stop: finished ({} ms)", begun.elapsed().as_millis()));
        true
    }

    /// How long ago the stop was begun.
    fn since(&self) -> Option<Duration> {
        self.begun.get().map(Instant::elapsed)
    }
}

/// One step, for as long as `limit`.
fn one<C: Clone + Send + 'static>(step: &Step<C>, ctx: &C, limit: Duration) -> End {
    let (tx, rx) = channel();
    let (run, ctx) = (step.run, ctx.clone());
    let spawned = std::thread::Builder::new().name("stop step".into()).spawn(move || {
        // What a panic said is dropped, never kept and never logged.
        let done = catch_unwind(AssertUnwindSafe(|| run(&ctx, limit))).is_ok();
        let _ = tx.send(done);
    });
    if spawned.is_err() {
        return End::NoThread;
    }
    match rx.recv_timeout(limit) {
        Ok(true) => End::Done,
        Ok(false) | Err(RecvTimeoutError::Disconnected) => End::Panicked,
        Err(RecvTimeoutError::Timeout) => End::Late,
    }
}

/// One line in the log. Writing it must not end the stop.
fn say(note: &dyn Fn(&str), line: &str) {
    let _ = catch_unwind(AssertUnwindSafe(|| note(line)));
}

// ── The app's own ────────────────────────────────────────────────────────────

static STOP: Stop = Stop::new();

/// For the whole, when Peika is quit.
const QUIT_LIMIT: Duration = Duration::from_millis(2000);
/// For the whole, when the session ends: Windows gives little time, and the
/// event loop's thread waits for it.
const EXIT_LIMIT: Duration = Duration::from_millis(800);

const STEPS: [Step<AppHandle>; 3] = [
    // First: nothing that is taken down below is started again.
    Step { name: "closing", budget: Duration::from_millis(200), run: |_, _| supervisor::closing() },
    // Before the release, or a hook that comes after it would wait.
    Step { name: "stop_taking", budget: Duration::from_millis(200), run: |_, _| pipe::stop_taking() },
    Step { name: "release_waiting", budget: Duration::from_millis(500), run: pipe::release_waiting },
    // Next, in this order: the services, then the programs Peika started, then
    // the files to write. After the hooks, so none of them can hold one up.
];

/// Stops the app and ends it, from a thread of its own: the windows' thread is
/// not held. A second call changes nothing.
pub fn quit(app: &AppHandle) {
    let ctx = app.clone();
    let spawned = std::thread::Builder::new().name("stop".into()).spawn(move || {
        let run = || STOP.run(&STEPS, &ctx, QUIT_LIMIT, &|line| log::line(line));
        // The first one ends the app, whatever happened to it.
        if catch_unwind(AssertUnwindSafe(run)).unwrap_or(true) {
            ctx.exit(0);
        }
    });
    if spawned.is_err() {
        // The steps are run as the event loop ends (`on_exit`).
        app.exit(0);
    }
}

/// The event loop ends: after `quit`, or because the session does. Runs the
/// steps here and now, unless `quit` has begun them. No panic gets out of it.
pub fn on_exit(app: &AppHandle) {
    let note = |line: &str| log::line(line);
    let run = || {
        if !STOP.run(&STEPS, app, EXIT_LIMIT, &note) {
            let ms = STOP.since().unwrap_or_default().as_millis();
            say(&note, &format!("stop: the event loop ends, {ms} ms after it was begun"));
        }
    };
    let _ = catch_unwind(AssertUnwindSafe(run));
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::lock::MutexExt;

    type Seen = Arc<Mutex<Vec<&'static str>>>;

    const LONG: Duration = Duration::from_secs(5);
    /// What a hung step does: far longer than any limit here.
    const HANG: Duration = Duration::from_secs(60);
    const SHORT: Duration = Duration::from_millis(50);

    const A: Step<Seen> = Step { name: "a", budget: LONG, run: |seen, _| seen.locked().push("a") };
    const B: Step<Seen> = Step { name: "b", budget: LONG, run: |seen, _| seen.locked().push("b") };
    const C: Step<Seen> = Step { name: "c", budget: LONG, run: |seen, _| seen.locked().push("c") };
    const HUNG: Step<Seen> = Step { name: "hung", budget: SHORT, run: |_, _| std::thread::sleep(HANG) };
    const PANICS: Step<Seen> = Step { name: "panics", budget: LONG, run: |_, _| panic!("what the user typed") };

    /// What ran, what was logged with the times as `#`, and how long it took.
    fn run(steps: &[Step<Seen>], total: Duration) -> (Vec<&'static str>, Vec<String>, Duration) {
        let (seen, lines) = (Seen::default(), Mutex::new(Vec::new()));
        let started = Instant::now();
        assert!(Stop::new().run(steps, &seen, total, &|line| lines.locked().push(line.to_string())));
        let took = started.elapsed();
        let ran = seen.locked().clone();
        let lines = lines.locked().iter().map(|line| timeless(line)).collect();
        (ran, lines, took)
    }

    fn timeless(line: &str) -> String {
        match line.split_once('(') {
            Some((what, time)) => {
                let number = time.strip_suffix(" ms)").expect("a time");
                assert!(number.parse::<u64>().is_ok(), "{line}");
                format!("{what}(#)")
            }
            None => line.to_string(),
        }
    }

    #[test]
    fn the_steps_run_in_the_order_they_are_listed_and_the_log_has_names_and_times() {
        let (ran, lines, _) = run(&[B, A, C], LONG);
        assert_eq!(ran, ["b", "a", "c"]);
        let expected =
            ["stop: begun", "stop: b done (#)", "stop: a done (#)", "stop: c done (#)", "stop: finished (#)"];
        assert_eq!(lines, expected);
    }

    #[test]
    fn a_step_over_its_time_is_left_behind_and_the_next_one_runs() {
        let (ran, lines, took) = run(&[HUNG, A], LONG);
        assert_eq!(ran, ["a"]);
        assert_eq!(lines, ["stop: begun", "stop: hung over its time", "stop: a done (#)", "stop: finished (#)"]);
        assert!(took >= SHORT && took < LONG);
    }

    #[test]
    fn a_step_that_panics_does_not_end_the_stop_and_what_it_said_is_not_logged() {
        let (ran, lines, _) = run(&[A, PANICS, B], LONG);
        assert_eq!(ran, ["a", "b"]);
        let expected =
            ["stop: begun", "stop: a done (#)", "stop: panics panicked", "stop: b done (#)", "stop: finished (#)"];
        assert_eq!(lines, expected);
    }

    #[test]
    fn the_whole_returns_on_time_when_every_step_hangs() {
        const FOREVER: Step<Seen> = Step { budget: HANG, ..HUNG };
        let (ran, lines, took) = run(&[FOREVER, FOREVER, A], Duration::from_millis(100));
        assert!(ran.is_empty());
        assert_eq!(lines, ["stop: begun", "stop: hung over its time", "stop: out of time, 2 not run"]);
        assert!(took < LONG);
    }

    #[test]
    fn a_step_is_told_how_long_it_has() {
        static TOLD: Mutex<Vec<Duration>> = Mutex::new(Vec::new());
        const TELLS: Step<Seen> = Step { name: "tells", budget: LONG, run: |_, limit| TOLD.locked().push(limit) };
        run(&[TELLS, Step { budget: HANG, ..TELLS }], 2 * LONG);
        let told = TOLD.locked().clone();
        assert_eq!(told.first(), Some(&LONG));
        assert!(told.get(1).is_some_and(|limit| *limit <= 2 * LONG));
    }

    #[test]
    fn a_second_call_runs_nothing() {
        let (stop, seen) = (Stop::new(), Seen::default());
        assert!(stop.since().is_none());
        assert!(stop.run(&[A], &seen, LONG, &|_| {}));
        assert!(stop.since().is_some());
        let lines = Mutex::new(0);
        assert!(!stop.run(&[A, B], &seen, LONG, &|_| *lines.locked() += 1));
        assert_eq!((seen.locked().clone(), *lines.locked()), (vec!["a"], 0));
    }

    #[test]
    fn a_call_made_while_the_stop_is_under_way_returns_at_once() {
        static UNDER_WAY: Stop = Stop::new();
        const SLOW: Step<Seen> = Step { budget: Duration::from_secs(2), ..HUNG };
        let seen = Seen::default();
        let theirs = seen.clone();
        let first = std::thread::spawn(move || UNDER_WAY.run(&[SLOW], &theirs, LONG, &|_| {}));
        crate::supervisor::testing::until(|| UNDER_WAY.since().is_some());
        let started = Instant::now();
        assert!(!UNDER_WAY.run(&[A], &seen, LONG, &|_| {}));
        assert!(started.elapsed() < Duration::from_secs(1));
        assert!(first.join().unwrap() && seen.locked().is_empty());
    }

    #[test]
    fn a_log_that_panics_does_not_end_the_stop() {
        let seen = Seen::default();
        assert!(Stop::new().run(&[A, B], &seen, LONG, &|_| panic!("the log")));
        assert_eq!(*seen.locked(), ["a", "b"]);
    }

    #[test]
    fn the_apps_own_steps_are_these_and_fit_in_the_quit_limit() {
        assert_eq!(STEPS.each_ref().map(|step| step.name), ["closing", "stop_taking", "release_waiting"]);
        assert!(STEPS.iter().map(|step| step.budget).sum::<Duration>() < QUIT_LIMIT);
    }
}
