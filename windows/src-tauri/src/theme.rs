// The check that the island's page did start. Plain (Koro glass,
// src/boot-plain.ts) is the only theme; the original island that stood in
// when it failed is gone (the tag `classic-last`).
//
// When the island's page starts loading, Rust waits up to `READY_WITHIN` for
// `theme_ready`. No call in time, or a `theme_failed` from the page, is one
// failed start: it is logged and counted in the settings file, and on a
// timeout the page is loaded again, once in a run. A page that threw shows
// its own line with Try again (src/main.ts). `theme_ready` sets the count to
// zero. The one timer is that wait, on a thread that ends with it. Nothing
// here is on the hook path: an agent never waits for a page.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Webview};

use crate::lock::MutexExt;
use crate::settings;

pub const PLAIN: &str = "plain";

/// How long a page has to say it is drawn.
pub const READY_WITHIN: Duration = Duration::from_secs(10);
/// The count of failed starts in a row after one more.
pub fn after_failure(failed_starts: u32) -> u32 {
    failed_starts.saturating_add(1)
}

/// The page was loaded again after a timeout: never twice in a run, so a page that hangs is not reloaded for ever.
static RELOADED: AtomicBool = AtomicBool::new(false);
/// Which page load the wait is for; a newer load takes over and the older wait ends without counting.
static LOAD: AtomicU64 = AtomicU64::new(0);
static WAITING: Mutex<Option<(u64, Sender<()>)>> = Mutex::new(None);

/// This run's theme, as the page is told it.
pub fn now(_app: &AppHandle) -> &'static str {
    PLAIN
}

/// A debug build started with `PEIKA_BREAK_THEME=1` makes the page fail on purpose, to try its failure line.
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

/// The island's page starts loading: the wait for `theme_ready` begins.
pub fn page_started(app: &AppHandle) {
    let load = LOAD.fetch_add(1, Ordering::AcqRel) + 1;
    // What the page before drew is gone: its areas (Home's is the whole screen) take no click.
    if let Some(shared) = app.try_state::<crate::Shared>() {
        shared.gate.forget_shape();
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
            failed(&handle, "not drawn in time");
            if !RELOADED.swap(true, Ordering::AcqRel) {
                if let Some(window) = crate::island::window(&handle) {
                    let _ = window.reload();
                }
            }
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

/// The page drew its first snapshot.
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

/// The page could not start, and shows its failure line.
#[tauri::command]
pub fn theme_failed(app: AppHandle, webview: Webview) -> Result<(), &'static str> {
    only_the_island(&webview)?;
    *WAITING.locked() = None;
    failed(&app, "the page could not start it");
    Ok(())
}

/// One failed start, counted and logged.
fn failed(app: &AppHandle, why: &str) {
    let Some(shared) = app.try_state::<crate::Shared>() else { return };
    let next = settings::update(&shared.settings, |s| {
        s.theme_failed_starts = after_failure(s.theme_failed_starts);
    });
    crate::log::line(format!("theme: koro did not start ({why}), {} in a row", next.theme_failed_starts));
    let _ = app.emit("settings-changed", next);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_start_is_counted() {
        assert_eq!(after_failure(0), 1);
        assert_eq!(after_failure(7), 8);
        assert_eq!(after_failure(u32::MAX), u32::MAX);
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
