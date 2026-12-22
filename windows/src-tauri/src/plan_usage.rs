// Claude's plan limits as its status line last gave them (hook/src/statusline.rs),
// kept in Koro's own folder so they survive a restart. Only the two windows'
// numbers are kept, and the file is written only when they change. Nothing here
// asks anyone anything: Claude Code calls in, the page reads.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter};

use crate::island::WINDOW_LABEL;
use crate::lock::MutexExt;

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
