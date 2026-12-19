// The island's theme: Classic (the island and the cloud) or Plain (Peika
// glass, src/boot-plain.ts), and the check that Plain did start.
//
// The page chooses at start from `BootInfo::theme`, this run's theme: the
// setting, unless Plain already failed in this run. When the island's page
// starts loading with Plain, Rust waits up to `READY_WITHIN` for
// `theme_ready`. No call in time, or a `theme_failed` from the page, is one
// failed start: the rest of this run is Classic (on a timeout the page is
// loaded again), and the count is kept in the settings file. Two in a row set
// the theme back to Classic, and Settings says so. `theme_ready` sets the count
// to zero. The one timer is that wait, on a thread that ends with it. Nothing
// here is on the hook path: an agent never waits for a page.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Webview};

use crate::lock::MutexExt;
use crate::settings::{self, Settings};

pub const CLASSIC: &str = "classic";
pub const PLAIN: &str = "plain";

/// How long a Plain page has to say it is drawn.
pub const READY_WITHIN: Duration = Duration::from_secs(10);
/// Failed starts in a row after which the theme goes back to Classic (as the app's own safe start).
pub const FAILS_BEFORE_CLASSIC: u32 = 2;

/// What one failed start leaves: the new count, and whether the theme goes back to Classic.
#[derive(Debug, PartialEq, Eq)]
pub struct AfterFailure {
    pub failed_starts: u32,
    pub back_to_classic: bool,
}

pub fn after_failure(failed_starts: u32) -> AfterFailure {
    let failed_starts = failed_starts.saturating_add(1);
    AfterFailure { failed_starts, back_to_classic: failed_starts >= FAILS_BEFORE_CLASSIC }
}

/// The theme this run's island page loads.
pub fn this_run(plain_chosen: bool, failed_this_run: bool) -> &'static str {
    if plain_chosen && !failed_this_run {
        PLAIN
    } else {
        CLASSIC
    }
}

/// Plain failed once in this run: the rest of the run is Classic.
static FAILED_THIS_RUN: AtomicBool = AtomicBool::new(false);
/// Which page load the wait is for; a newer load takes over and the older wait ends without counting.
static LOAD: AtomicU64 = AtomicU64::new(0);
static WAITING: Mutex<Option<(u64, Sender<()>)>> = Mutex::new(None);

/// This run's theme, as the page is told it.
pub fn now(app: &AppHandle) -> &'static str {
    let chosen = app.try_state::<crate::Shared>().is_some_and(|shared| shared.settings.locked().plain_theme());
    this_run(chosen, FAILED_THIS_RUN.load(Ordering::Acquire))
}

pub fn plain_now(app: &AppHandle) -> bool {
    now(app) == PLAIN
}

/// A debug build started with `PEIKA_BREAK_THEME=1` makes the Plain page fail on purpose, to try the way back.
/// Not in a release build.
pub fn break_theme() -> bool {
    #[cfg(debug_assertions)]
    {
        std::env::var_os("PEIKA_BREAK_THEME").is_some_and(|value| value == "1")
    }
    #[cfg(not(debug_assertions))]
    {
        false
    }
}

/// The island's page starts loading: with Plain, the wait for `theme_ready` begins.
pub fn page_started(app: &AppHandle) {
    let load = LOAD.fetch_add(1, Ordering::AcqRel) + 1;
    // What the page before drew is gone: its areas (Home's is the whole screen) take no click.
    if let Some(shared) = app.try_state::<crate::Shared>() {
        shared.gate.forget_shape();
    }
    if !plain_now(app) {
        // An older wait, if any, ends with its sender.
        *WAITING.locked() = None;
        return;
    }
    let (tx, rx) = mpsc::channel::<()>();
    *WAITING.locked() = Some((load, tx));
    let handle = app.clone();
    let spawned = std::thread::Builder::new().name("theme-check".into()).spawn(move || {
        if rx.recv_timeout(READY_WITHIN) != Err(RecvTimeoutError::Timeout) {
            // Ready, or a newer page load took over.
            return;
        }
        let mine = {
            let mut waiting = WAITING.locked();
            let mine = waiting.as_ref().is_some_and(|(at, _)| *at == load);
            if mine {
                *waiting = None;
            }
            mine
        };
        if mine {
            failed(&handle, "not drawn in time", true);
        }
    });
    if spawned.is_err() {
        // No thread, no wait: the page is not held to the time.
        *WAITING.locked() = None;
    }
}

fn only_the_island(webview: &Webview) -> Result<(), &'static str> {
    if webview.label() == crate::island::WINDOW_LABEL {
        Ok(())
    } else {
        Err("only the island's page says this")
    }
}

/// The Plain page drew its first snapshot.
#[tauri::command]
pub fn theme_ready(app: AppHandle, webview: Webview) -> Result<(), &'static str> {
    only_the_island(&webview)?;
    let waited = WAITING.locked().take().is_some();
    if let Some(shared) = app.try_state::<crate::Shared>() {
        if shared.settings.locked().theme_failed_starts != 0 {
            let next = settings::update(&shared.settings, |s| s.theme_failed_starts = 0);
            let _ = app.emit("settings-changed", next);
        }
    }
    if waited {
        crate::log::line("theme: plain started");
    }
    Ok(())
}

/// The Plain page could not start, and loaded Classic itself.
#[tauri::command]
pub fn theme_failed(app: AppHandle, webview: Webview) -> Result<(), &'static str> {
    only_the_island(&webview)?;
    *WAITING.locked() = None;
    if !FAILED_THIS_RUN.load(Ordering::Acquire) {
        failed(&app, "the page could not start it", false);
    }
    Ok(())
}

/// One failed start: Classic for this run, the count kept, and Classic for good after two.
fn failed(app: &AppHandle, why: &str, reload: bool) {
    FAILED_THIS_RUN.store(true, Ordering::Release);
    let Some(shared) = app.try_state::<crate::Shared>() else { return };
    // A Plain page that got as far as its bar may have sent areas; Classic never clears them.
    shared.gate.set_areas(Vec::new());
    let mut back = false;
    let next = settings::update(&shared.settings, |s| {
        let after = after_failure(s.theme_failed_starts);
        s.theme_failed_starts = after.failed_starts;
        if after.back_to_classic {
            s.theme = CLASSIC.into();
            back = true;
        }
    });
    crate::log::line(format!(
        "theme: plain did not start ({why}), {} in a row; classic for this run{}",
        next.theme_failed_starts,
        if back { " and from now on" } else { "" }
    ));
    follow(app, &next);
    let _ = app.emit("settings-changed", next);
    if reload {
        if let Some(window) = crate::island::window(app) {
            let _ = window.reload();
        }
    }
}

/// The theme was chosen in Settings: a fresh start for it, and the island's page loads again.
pub fn chosen(app: &AppHandle) {
    FAILED_THIS_RUN.store(false, Ordering::Release);
    if let Some(window) = crate::island::window(app) {
        let _ = window.reload();
    }
}

/// What follows the theme on the Rust side: requests in their own window while
/// Plain is on, the tray's items, and the island window's size.
pub fn follow(app: &AppHandle, settings: &Settings) {
    crate::kernel::decisions_host::set_requests_in_window(requests_in_window(settings));
    crate::tray::refresh(app);
    if let Some(shared) = app.try_state::<crate::Shared>() {
        let collapsed = shared.gate.collapsed.load(Ordering::Relaxed);
        crate::island::apply_geometry(app, &settings.screen, collapsed);
    }
}

/// Plain has no card to fall back to, so its requests are always in their own window.
pub fn requests_in_window(settings: &Settings) -> bool {
    settings.requests_in_window || settings.plain_theme()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_runs_unless_it_failed_in_this_run() {
        assert_eq!(this_run(false, false), CLASSIC);
        assert_eq!(this_run(false, true), CLASSIC);
        assert_eq!(this_run(true, false), PLAIN);
        assert_eq!(this_run(true, true), CLASSIC);
    }

    #[test]
    fn two_failed_starts_in_a_row_go_back_to_classic() {
        assert_eq!(after_failure(0), AfterFailure { failed_starts: 1, back_to_classic: false });
        assert_eq!(after_failure(1), AfterFailure { failed_starts: 2, back_to_classic: true });
        assert_eq!(after_failure(7), AfterFailure { failed_starts: 8, back_to_classic: true });
        assert_eq!(after_failure(u32::MAX), AfterFailure { failed_starts: u32::MAX, back_to_classic: true });
    }

    #[test]
    fn requests_are_in_their_window_while_plain_is_on() {
        let mut settings = Settings { requests_in_window: false, ..Settings::default() };
        assert!(!requests_in_window(&settings));
        settings.theme = PLAIN.into();
        assert!(requests_in_window(&settings));
        settings.theme = "something else".into();
        assert!(!requests_in_window(&settings));
    }

    #[test]
    fn the_break_switch_is_compiled_out_of_a_release_build() {
        let source = include_str!("theme.rs");
        let body = &source[source.find("pub fn break_theme").unwrap_or(0)..];
        let body = &body[..body.find("\n}\n").unwrap_or(body.len())];
        assert!(body.contains("#[cfg(debug_assertions)]") && body.contains("#[cfg(not(debug_assertions))]"));
        assert!(body.contains("PEIKA_BREAK_THEME"));
    }
}
