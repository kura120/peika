// Claude's plan limits, from Claude Code in two ways.
//
// Asked: `claude -p "/usage"` when Home opens (`ask`). A slash command in print
// mode makes no model request, saves no session and reads no settings file here;
// Claude Code answers with its own sign-in, and Koro reads no credential. Only
// the "Current …" lines go to the page, which reads them (core/plan.ts).
//
// Told: the status line relay (hook/src/statusline.rs) hands them over while a
// terminal session runs. Those are kept in Koro's own folder so they survive a
// restart: only the two windows' numbers, written only when they change.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter};

use crate::island::WINDOW_LABEL;
use crate::lock::MutexExt;
use crate::platform;

const FILE: &str = "plan-usage.json";
/// The file holds a few numbers; anything much longer is not ours.
const MAX_FILE: u64 = 4096;

/// `{ rateLimits, updatedAt }`, as last heard or read from the file.
static HELD: Mutex<Option<Value>> = Mutex::new(None);

/// The limits of a status line call and nothing else; None when it holds neither window.
fn limits_of(payload: &Value) -> Option<Value> {
    let limits = payload.get("rate_limits")?;
    let mut kept = Map::new();
    for window in ["five_hour", "seven_day"] {
        let number = |key: &str| limits.get(window)?.get(key).filter(|v| v.is_number()).cloned();
        if let (Some(used), Some(resets)) = (number("used_percentage"), number("resets_at")) {
            kept.insert(window.to_string(), json!({ "used_percentage": used, "resets_at": resets }));
        }
    }
    (!kept.is_empty()).then_some(Value::Object(kept))
}

/// What is to be kept after `payload`, or None when the numbers did not change.
fn next(held: Option<&Value>, payload: &Value, now_ms: u64) -> Option<Value> {
    let limits = limits_of(payload)?;
    if held.and_then(|h| h.get("rateLimits")) == Some(&limits) {
        return None;
    }
    Some(json!({ "rateLimits": limits, "updatedAt": now_ms }))
}

fn load_from(path: &Path) -> Option<Value> {
    let mut text = String::new();
    std::fs::File::open(path).ok()?.take(MAX_FILE).read_to_string(&mut text).ok()?;
    serde_json::from_str::<Value>(&text).ok().filter(|v| v.get("rateLimits").is_some_and(Value::is_object))
}

fn save_to(path: &Path, kept: &Value) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        crate::platform::ensure_private_dir(dir)?;
    }
    // Written beside and moved over it: never half a file.
    let temp = path.with_extension("json.new");
    std::fs::write(&temp, kept.to_string())?;
    std::fs::rename(&temp, path)
}

fn path() -> PathBuf {
    crate::settings::config_dir().join(FILE)
}

/// A status line call arrived: keep its limits and tell the page, if they changed.
pub fn observe(app: &AppHandle, payload: &Value) {
    let mut held = HELD.locked();
    if held.is_none() {
        *held = load_from(&path());
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    let Some(kept) = next(held.as_ref(), payload, now) else { return };
    if let Err(err) = save_to(&path(), &kept) {
        crate::log::line(format!("could not keep the plan usage: {err}"));
    }
    *held = Some(kept.clone());
    let _ = app.emit_to(WINDOW_LABEL, "plan-usage", kept);
}

/// Claude's last plan limits, or null.
#[tauri::command]
pub fn claude_plan_usage() -> Option<Value> {
    let mut held = HELD.locked();
    if held.is_none() {
        *held = load_from(&path());
    }
    held.clone()
}

/// Print mode, one slash command, no settings file (so no hooks, Koro's own
/// included), no MCP server, nothing saved.
const ARGS: &[&str] = &["-p", "/usage", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence"];
const TIMEOUT: Duration = Duration::from_secs(10);
/// The answer is a couple of kilobytes.
const MAX_ANSWER: u64 = 64 * 1024;

static ASKING: AtomicBool = AtomicBool::new(false);

struct NotAsking;
impl Drop for NotAsking {
    fn drop(&mut self) {
        ASKING.store(false, Ordering::Release);
    }
}

/// The plan's own lines of the answer; the rest (what used it up) stays here.
fn current_lines(answer: &str) -> String {
    let current = |line: &&str| line.get(..8).is_some_and(|start| start.eq_ignore_ascii_case("current "));
    answer.lines().map(str::trim).filter(current).take(8).map(|line| line.chars().take(200).collect()).collect::<Vec<String>>().join("\n")
}

/// Runs Claude Code once. Empty when it is missing, fails or is too slow.
fn run_usage(exe: &Path, dir: &Path) -> String {
    let mut cmd = Command::new(exe);
    cmd.args(ARGS).current_dir(dir).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    platform::no_console(&mut cmd);
    let Ok(mut child) = cmd.spawn() else { return String::new() };
    let Some(stdout) = child.stdout.take() else { return String::new() };
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.take(MAX_ANSWER).read_to_end(&mut bytes);
        let _ = tx.send(current_lines(&String::from_utf8_lossy(&bytes)));
    });
    let answer = rx.recv_timeout(TIMEOUT).unwrap_or_default();
    // Still running only when it is too slow or says too much.
    if !matches!(child.try_wait(), Ok(Some(_))) {
        crate::codex_plan::end_tree(&mut child);
    }
    answer
}

/// The "Current …" lines of `/usage`: empty when Claude Code is missing, not
/// signed in or slow, None when it was not asked (paused, or already asking).
/// Blocking: call it off the main thread.
fn ask() -> Option<String> {
    if crate::integrations::PAUSED.load(Ordering::Relaxed) || ASKING.swap(true, Ordering::AcqRel) {
        return None;
    }
    let _asking = NotAsking;
    let Some(exe) = platform::claude_candidates().into_iter().next() else { return Some(String::new()) };
    // A folder of our own: no project's files are around it.
    let dir = platform::local_dir().join("usage");
    if platform::ensure_private_dir(&dir).is_err() {
        return Some(String::new());
    }
    Some(run_usage(&exe, &dir))
}

#[tauri::command]
pub async fn claude_usage_ask() -> Option<String> {
    tauri::async_runtime::spawn_blocking(ask).await.ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(five: f64) -> Value {
        json!({
            "hook_event_name": "StatusLine",
            "session_id": "s",
            "rate_limits": {
                "five_hour": { "used_percentage": five, "resets_at": 1900000000, "extra": "x" },
                "seven_day": { "used_percentage": 3, "resets_at": 1900500000 },
                "other": { "used_percentage": 1 }
            }
        })
    }

    #[test]
    fn only_the_two_windows_numbers_are_kept() {
        let kept = next(None, &call(12.5), 7).unwrap();
        assert_eq!(
            kept,
            json!({ "updatedAt": 7, "rateLimits": {
                "five_hour": { "used_percentage": 12.5, "resets_at": 1900000000 },
                "seven_day": { "used_percentage": 3, "resets_at": 1900500000 }
            } })
        );
    }

    #[test]
    fn the_same_numbers_or_none_change_nothing() {
        let kept = next(None, &call(12.5), 7).unwrap();
        assert!(next(Some(&kept), &call(12.5), 8).is_none());
        assert_eq!(next(Some(&kept), &call(13.0), 8).unwrap()["updatedAt"], 8);
        assert!(next(Some(&kept), &json!({ "hook_event_name": "StatusLine" }), 8).is_none());
        assert!(next(Some(&kept), &json!({ "rate_limits": { "five_hour": { "used_percentage": "1", "resets_at": 2 } } }), 8).is_none());
    }

    #[test]
    fn only_the_current_lines_of_usage_are_passed_on() {
        let answer = "You are currently using your subscription\r\n\r\nCurrent session: 3% used \u{b7} resets Dec 22, 11:30am\r\n\
            Current week (all models): 7% used\r\n\r\nWhat's contributing to your usage?\r\n  Top skills: /x 2%\r\n";
        assert_eq!(current_lines(answer), "Current session: 3% used \u{b7} resets Dec 22, 11:30am\nCurrent week (all models): 7% used");
        assert_eq!(current_lines("Unknown command: /usage"), "");
        assert_eq!(current_lines("\u{e9}\u{e9}\u{e9}\u{e9}\u{e9}"), "");
    }

    #[test]
    fn usage_is_asked_without_a_session_settings_or_a_prompt() {
        assert_eq!(ARGS, ["-p", "/usage", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence"]);
    }

    #[test]
    fn a_program_that_is_not_there_is_no_answer() {
        assert_eq!(run_usage(Path::new("no-such-claude-program"), &std::env::temp_dir()), "");
    }

    #[test]
    fn the_numbers_survive_a_restart_and_a_bad_file_is_nothing() {
        let dir = std::env::temp_dir().join(format!("peika-plan-usage-{}", std::process::id()));
        let file = dir.join(FILE);
        assert!(load_from(&file).is_none());
        let kept = next(None, &call(12.5), 7).unwrap();
        save_to(&file, &kept).unwrap();
        assert_eq!(load_from(&file), Some(kept));
        std::fs::write(&file, "not json").unwrap();
        assert!(load_from(&file).is_none());
        std::fs::write(&file, format!("[{}]", "1,".repeat(MAX_FILE as usize))).unwrap();
        assert!(load_from(&file).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
