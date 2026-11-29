// A hook's payload, as the table of sessions takes it, or nothing.
//
// Pure, and it must stay so (tests/kernel-sessions.test.mjs reads it). Six keys
// are read and no other; of a notification's text only whether it asks is kept.
// What has the wrong type is read as absent.

use serde_json::Value;

use super::requests::Kind;
use super::sessions::{Agent, Detail, Heard, SessionId, Title, What};

pub fn heard(payload: &Value) -> Option<Heard> {
    let what = match text(payload, "hook_event_name")? {
        // The account's plan usage: of no session.
        "" | "StatusLine" => return None,
        "SessionStart" => What::Started,
        "UserPromptSubmit" => What::Prompted,
        "PreToolUse" => What::ToolBegan(text(payload, "tool_name").and_then(Detail::of_tool)),
        "PostToolUse" => What::ToolEnded,
        "PostToolUseFailure" => What::ToolFailed,
        "Notification" => notification(text(payload, "message").unwrap_or_default()),
        "Stop" => What::Stopped,
        "StopFailure" => What::StoppedWithError,
        "Interrupt" => What::Interrupted,
        "SessionEnd" => What::Ended,
        // SubagentStart, SubagentStop, PermissionRequest, and what is not known.
        _other => What::Noted,
    };
    Some(Heard::new(
        Agent::of(text(payload, "peika_agent")),
        text(payload, "session_id").and_then(SessionId::new),
        text(payload, "cwd").and_then(Title::of_folder),
        what,
    ))
}

/// What a `PermissionRequest` is, as the queue of requests takes it; nothing when
/// it does not say which session it is from.
pub fn asking(payload: &Value) -> Option<(Agent, SessionId, Kind)> {
    let session = text(payload, "session_id").and_then(SessionId::new)?;
    let kind = text(payload, "tool_name").map_or(Kind::Other, Kind::of_tool);
    Some((Agent::of(text(payload, "peika_agent")), session, kind))
}

/// A rate limit changes nothing; a question waits for the user.
fn notification(message: &str) -> What {
    let lower = message.to_lowercase();
    let limited = lower.contains("rate limit") || lower.contains("limite d");
    if !limited && message.trim_end().ends_with('?') {
        What::Asked
    } else {
        What::Noted
    }
}

fn text<'a>(payload: &'a Value, key: &str) -> Option<&'a str> {
    payload.get(key).and_then(Value::as_str)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn claude(what: What) -> Option<Heard> {
        Some(Heard::new(Agent::ClaudeCode, None, None, what))
    }

    #[test]
    fn each_event_is_what_it_says() {
        for (name, what) in [
            ("SessionStart", What::Started),
            ("UserPromptSubmit", What::Prompted),
            ("PreToolUse", What::ToolBegan(None)),
            ("PostToolUse", What::ToolEnded),
            ("PostToolUseFailure", What::ToolFailed),
            ("Notification", What::Noted),
            ("Stop", What::Stopped),
            ("StopFailure", What::StoppedWithError),
            ("Interrupt", What::Interrupted),
            ("SessionEnd", What::Ended),
            ("SubagentStart", What::Noted),
            ("SubagentStop", What::Noted),
            ("PermissionRequest", What::Noted),
            ("PreCompact", What::Noted),
            ("stop", What::Noted),
        ] {
            assert_eq!(heard(&json!({ "hook_event_name": name })), claude(what), "{name}");
        }
    }

    #[test]
    fn a_status_line_or_no_name_is_nothing() {
        for payload in [
            json!({ "hook_event_name": "StatusLine", "session_id": "s" }),
            json!({ "session_id": "s" }),
            json!({ "hook_event_name": "" }),
            json!({ "hook_event_name": 1 }),
            json!(null),
            json!([]),
            json!("Stop"),
        ] {
            assert_eq!(heard(&payload), None, "{payload}");
        }
    }

    #[test]
    fn the_agent_is_its_tag_or_claude_code() {
        let of = |tag: Value| heard(&json!({ "hook_event_name": "Stop", "peika_agent": tag }));
        let tagged = |tag| Some(Heard::new(Agent::of(Some(tag)), None, None, What::Stopped));
        assert_eq!(of(json!("codex")), tagged("codex"));
        assert_ne!(of(json!("codex")), claude(What::Stopped));
        assert_ne!(of(json!("codex")), of(json!("gemini")));
        for bad in [json!("Codex"), json!("a".repeat(25)), json!("claude"), json!("claude-code"), json!(7), json!(null)] {
            assert_eq!(of(bad.clone()), claude(What::Stopped), "{bad}");
        }
        let in_cursor = json!({ "hook_event_name": "Stop", "term_editor": "cursor" });
        assert_eq!(heard(&in_cursor), claude(What::Stopped));
    }

    #[test]
    fn a_notification_that_asks_is_told_from_a_rate_limit() {
        for (message, what) in [
            ("Shall I go on?", What::Asked),
            ("Shall I go on? \n", What::Asked),
            ("Rate Limit reached, wait?", What::Noted),
            ("limite d'usage atteinte ?", What::Noted),
            ("Claude is waiting", What::Noted),
            ("? no", What::Noted),
        ] {
            let payload = json!({ "hook_event_name": "Notification", "message": message });
            assert_eq!(heard(&payload), claude(what), "{message}");
        }
        assert_eq!(heard(&json!({ "hook_event_name": "Stop", "message": "Done?" })), claude(What::Stopped));
    }

    #[test]
    fn the_session_the_folder_and_the_tool_are_read() {
        let payload = json!({
            "hook_event_name": "PreToolUse", "session_id": "s", "cwd": "C:\\dev\\app", "tool_name": "Bash",
        });
        let (session, title, tool) = (SessionId::new("s"), Title::of_folder("app"), Detail::of_tool("Bash"));
        assert!(session.is_some() && title.is_some() && tool.is_some());
        assert_eq!(heard(&payload), Some(Heard::new(Agent::ClaudeCode, session, title, What::ToolBegan(tool))));
    }

    #[test]
    fn a_wrong_type_is_read_as_absent() {
        let payload = json!({
            "hook_event_name": "PreToolUse", "session_id": 3, "cwd": ["/a/b"], "tool_name": { "a": 1 },
        });
        assert_eq!(heard(&payload), claude(What::ToolBegan(None)));
        assert_eq!(heard(&json!({ "hook_event_name": "Notification", "message": ["?"] })), claude(What::Noted));
    }

    #[test]
    fn a_request_is_its_agent_its_session_and_its_kind() {
        let session = || SessionId::new("s");
        assert!(session().is_some());
        for (tool, kind) in [
            (json!("Bash"), Kind::Command),
            (json!("Edit"), Kind::Edit),
            (json!("AskUserQuestion"), Kind::Question),
            (json!("Read"), Kind::Other),
            (json!(["Bash"]), Kind::Other),
        ] {
            let payload = json!({ "session_id": "s", "tool_name": tool });
            assert_eq!(asking(&payload), session().map(|session| (Agent::ClaudeCode, session, kind)), "{tool}");
        }
        let without = asking(&json!({ "session_id": "s" }));
        assert_eq!(without, session().map(|session| (Agent::ClaudeCode, session, Kind::Other)));

        let of = |tag: Value| asking(&json!({ "session_id": "s", "peika_agent": tag })).map(|(agent, ..)| agent);
        assert_eq!(of(json!("codex")), Some(Agent::of(Some("codex"))));
        assert_ne!(of(json!("codex")), Some(Agent::ClaudeCode));
        for bad in [json!("Codex"), json!("a".repeat(25)), json!("claude"), json!("claude-code"), json!(7)] {
            assert_eq!(of(bad.clone()), Some(Agent::ClaudeCode), "{bad}");
        }
    }

    #[test]
    fn a_request_of_no_session_is_nothing() {
        for session in [json!(null), json!(3), json!("unknown"), json!(""), json!("x".repeat(129))] {
            assert_eq!(asking(&json!({ "session_id": session, "tool_name": "Bash" })), None, "{session}");
        }
        assert_eq!(asking(&json!({ "tool_name": "Bash" })), None);
        assert_eq!(asking(&json!(null)), None);
    }

    #[test]
    fn nothing_of_a_request_is_left() {
        let long = |mark: &str| format!("{}{mark}", "x".repeat(50_000));
        let payload = json!({
            "hook_event_name": "PermissionRequest",
            "session_id": "s",
            "tool_name": "MARKER-tool",
            "cwd": "/MARKER-folder",
            "prompt": long("MARKER-prompt"),
            "tool_input": { "command": long("MARKER-input") },
            "permission_suggestions": [long("MARKER-suggestion")],
        });
        let left = format!("{:?}", asking(&payload));
        assert!(left.contains("Other"));
        assert!(!left.contains("MARKER"), "{left}");
    }

    #[test]
    fn nothing_of_the_content_is_left() {
        let long = |mark: &str| format!("{}{mark}?", "x".repeat(50_000));
        for name in ["UserPromptSubmit", "PreToolUse", "Notification", "Stop", "PermissionRequest"] {
            let payload = json!({
                "hook_event_name": name,
                "session_id": "s",
                "cwd": "/MARKER-folder/app",
                "prompt": long("MARKER-prompt"),
                "message": long("MARKER-message"),
                "tool_input": { "command": long("MARKER-input") },
                "last_assistant_message": long("MARKER-last"),
                "transcript_path": long("MARKER-transcript"),
            });
            let left = format!("{:?}", heard(&payload));
            assert!(left.contains("app"), "{name}");
            assert!(!left.contains("MARKER"), "{name}: {left}");
        }
    }
}
