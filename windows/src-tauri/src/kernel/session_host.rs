// Where the table of sessions meets the app: the relay's events come in, one
// event for the island goes out, and one command reads. A theme reads it and
// nothing writes to it but the relay.
//
// Nothing here waits in a hook's way, and no lock is held over a send: what is
// sent is built in `Sessions::with`, and sent once that is left. There is no
// polling: a flush exists only after a change, the wake only while a row does.
//
// Nothing of a session is written to the log.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use super::caller::{Caller, Kind};
use super::session_feed;
use super::sessions::{Changed, Heard, Key, Millis, Row, State, Table};
use crate::island::WINDOW_LABEL;
use crate::lock::MutexExt;

const EVENT: &str = "kernel-sessions";
/// `CONTRACT_VERSION` (src/contract/version.ts).
pub(super) const CONTRACT_VERSION: u32 = 1;
/// How long changes are gathered before they are sent.
const FLUSH_AFTER: Duration = Duration::from_millis(100);
/// The wake is never set further ahead, whatever the clock says.
const LONGEST_WAKE: Duration = Duration::from_secs(12 * 60 * 60);
pub(super) const NOT_A_SHELL: &str = "not a shell";

/// The agents Peika knows: id, name, colour (src/island/agents.ts).
const AGENTS: [(&str, &str, &str); 11] = [
    ("claude-code", "Claude Code", "#D97757"),
    ("cursor", "Cursor", "#C0C4CC"),
    ("antigravity", "Antigravity", "#E879F9"),
    ("codex", "Codex", "#2DD4BF"),
    ("gemini", "Gemini CLI", "#8AB4F8"),
    ("copilot", "Copilot CLI", "#818CF8"),
    ("muse", "Muse Code", "#38BDF8"),
    ("opencode", "OpenCode", "#4ADE80"),
    ("amp", "Amp", "#F59E0B"),
    ("hermes", "Hermes", "#C084FC"),
    ("claude-desktop", "Claude Desktop", "#D97757"),
];
const UNKNOWN_COLOR: &str = "#9CA3AF";

/// `SessionRow` of the contract (src/contract/types.ts).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SessionRow {
    id: String,
    title: String,
    agent: AgentInfo,
    state: State,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub(super) struct AgentInfo {
    id: String,
    pub name: String,
    color: &'static str,
}

/// What the command gives and the event carries: always the whole list.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SessionsPayload {
    version: u32,
    /// A reader drops an event that is not above what it has.
    revision: u64,
    sessions: Vec<SessionRow>,
}

/// Whether a one-shot task is there. Raised by one at a time, and lowered when
/// what it gave is dropped, however the task ends.
#[derive(Default)]
pub(super) struct Flag(Arc<AtomicBool>);

pub(super) struct Raised(Arc<AtomicBool>);

impl Flag {
    /// Nothing when it is up already.
    pub(super) fn raise(&self) -> Option<Raised> {
        (!self.0.swap(true, Ordering::AcqRel)).then(|| Raised(self.0.clone()))
    }
}

impl Drop for Raised {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Default)]
pub struct Sessions {
    table: Mutex<Table>,
    flush: Flag,
    wake: Flag,
}

impl Sessions {
    /// The only place the lock is taken; it is free again when this returns.
    fn with<T>(&self, work: impl FnOnce(&mut Table) -> T) -> T {
        work(&mut self.table.locked())
    }
}

/// Called by the relay server for every hook event.
pub fn observe(app: &AppHandle, payload: &Value) {
    let Some(sessions) = app.try_state::<Sessions>() else { return };
    let Some(heard) = session_feed::heard(payload) else { return };
    let now = now();
    let (changed, deadline) = sessions.with(|table| take(table, heard, now));
    follow(app, &sessions, changed, deadline);
}

/// The sessions with a request waiting, as the queue of requests has them at its
/// revision `at`.
pub(super) fn set_waiting(app: &AppHandle, waiting: Vec<Key>, at: u64) {
    let Some(sessions) = app.try_state::<Sessions>() else { return };
    let changed = sessions.with(|table| table.set_waiting(waiting, at));
    follow(app, &sessions, changed, None);
}

/// The running sessions, for a shell.
#[tauri::command]
pub fn kernel_sessions(
    app: AppHandle,
    caller: Caller,
    sessions: tauri::State<Sessions>,
) -> Result<SessionsPayload, &'static str> {
    let now = now();
    let (payload, changed) = sessions.with(|table| read(&caller, table, now))?;
    // What this read found silent for too long is gone for the island too.
    follow(&app, &sessions, changed, None);
    Ok(payload)
}

fn now() -> Millis {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    Millis::new(u64::try_from(since.as_millis()).unwrap_or(u64::MAX))
}

fn take(table: &mut Table, heard: Heard, now: Millis) -> (Changed, Option<Millis>) {
    let changed = table.apply(heard, now);
    (changed, table.next_deadline())
}

fn read(caller: &Caller, table: &mut Table, now: Millis) -> Result<(SessionsPayload, Changed), &'static str> {
    match caller.kind() {
        Kind::Shell => {
            let changed = table.sweep(now);
            Ok((payload(table), changed))
        }
        Kind::Model | Kind::Driver => Err(NOT_A_SHELL),
    }
}

fn payload(table: &Table) -> SessionsPayload {
    SessionsPayload {
        version: CONTRACT_VERSION,
        revision: table.revision(),
        sessions: table.rows().iter().map(session_row).collect(),
    }
}

fn session_row(row: &Row) -> SessionRow {
    SessionRow {
        id: row.id(),
        title: row.title().to_string(),
        agent: agent_info(row.agent().id()),
        state: row.state(),
        detail: row.detail().map(str::to_string),
    }
}

pub(super) fn agent_info(id: &str) -> AgentInfo {
    let known = AGENTS.iter().find(|(known, ..)| *known == id);
    let (name, color) = known.map_or((id, UNKNOWN_COLOR), |(_, name, color)| (name, color));
    AgentInfo { id: id.to_string(), name: name.to_string(), color }
}

/// What comes after the table was touched, with its lock free.
fn follow(app: &AppHandle, sessions: &Sessions, changed: Changed, deadline: Option<Millis>) {
    match changed {
        Changed::Yes => flush(app, sessions),
        Changed::No => (),
    }
    if let Some(deadline) = deadline {
        wake(app, sessions, deadline);
    }
}

/// One event for the changes of a moment.
fn flush(app: &AppHandle, sessions: &Sessions) {
    let Some(raised) = sessions.flush.raise() else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FLUSH_AFTER).await;
        // Lowered before the list is built: a change from here on either is in
        // it, or has a flush of its own.
        drop(raised);
        send(&app);
    });
}

/// Nothing while the island is hidden: it reads when it is shown again.
fn send(app: &AppHandle) {
    let Some(shared) = app.try_state::<crate::Shared>() else { return };
    if shared.gate.collapsed.load(Ordering::Relaxed) {
        return;
    }
    let Some(sessions) = app.try_state::<Sessions>() else { return };
    let now = now();
    let list = sessions.with(|table| swept(table, now));
    let _ = app.emit_to(WINDOW_LABEL, EVENT, list);
}

/// The list as it is now. It is sent whether or not the sweep changed it.
fn swept(table: &mut Table, now: Millis) -> SessionsPayload {
    let _ = table.sweep(now);
    payload(table)
}

/// One sleep until the first session will have been silent for too long. A
/// deadline only moves later, so one that is set already is left alone: if it
/// is early it finds nothing, and is set again.
fn wake(app: &AppHandle, sessions: &Sessions, deadline: Millis) {
    let Some(raised) = sessions.wake.raise() else { return };
    let app = app.clone();
    let sleep = until(deadline, now());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(sleep).await;
        // Lowered before the deadline is read: a session heard from here on
        // sets a wake if this one does not, and `raise` lets only one be set.
        drop(raised);
        let Some(sessions) = app.try_state::<Sessions>() else { return };
        let now = now();
        let (changed, deadline) = sessions.with(|table| woken(table, now));
        follow(&app, &sessions, changed, deadline);
    });
}

fn woken(table: &mut Table, now: Millis) -> (Changed, Option<Millis>) {
    let changed = table.sweep(now);
    (changed, table.next_deadline())
}

fn until(deadline: Millis, now: Millis) -> Duration {
    Duration::from_millis(deadline.since(now)).min(LONGEST_WAKE)
}

#[cfg(test)]
mod tests {
    use std::panic::{catch_unwind, AssertUnwindSafe};

    use serde_json::json;

    use super::*;

    const SILENCE: u64 = 12 * 60 * 60 * 1000;

    fn at(millis: u64) -> Millis {
        Millis::new(1_700_000_000_000 + millis)
    }

    /// A table that heard these payloads, one after the other.
    fn table(payloads: &[Value]) -> Table {
        let mut table = Table::default();
        for payload in payloads {
            let heard = session_feed::heard(payload);
            assert!(heard.is_some(), "{payload}");
            if let Some(heard) = heard {
                let _ = table.apply(heard, at(0));
            }
        }
        table
    }

    fn written(table: &Table) -> Value {
        serde_json::to_value(payload(table)).unwrap_or_default()
    }

    #[test]
    fn an_empty_table_is_an_empty_list() {
        let text = serde_json::to_string(&payload(&Table::default())).unwrap_or_default();
        assert_eq!(text, r#"{"version":1,"revision":0,"sessions":[]}"#);
    }

    #[test]
    fn a_row_is_written_as_the_contract_says() {
        let table = table(&[
            json!({ "hook_event_name": "PreToolUse", "session_id": "s:1", "cwd": "C:\\MARKER\\app", "tool_name": "Bash" }),
            json!({ "hook_event_name": "Notification", "session_id": "t", "peika_agent": "codex", "message": "MARKER?" }),
            json!({ "hook_event_name": "Stop", "session_id": "u", "peika_agent": "my-agent" }),
        ]);
        let list = written(&table);
        assert_eq!(
            list,
            json!({ "version": 1, "revision": 3, "sessions": [
                {
                    "id": "claude-code:s:1", "title": "app", "state": "working", "detail": "Bash",
                    "agent": { "id": "claude-code", "name": "Claude Code", "color": "#D97757" },
                },
                {
                    "id": "codex:t", "title": "", "state": "needs-you",
                    "agent": { "id": "codex", "name": "Codex", "color": "#2DD4BF" },
                },
                {
                    "id": "my-agent:u", "title": "", "state": "done",
                    "agent": { "id": "my-agent", "name": "my-agent", "color": "#9CA3AF" },
                },
            ] })
        );
        assert!(!list.to_string().contains("MARKER"));
    }

    #[test]
    fn a_state_is_written_as_the_contract_says() {
        for (event, state) in [
            ("SessionStart", "idle"),
            ("UserPromptSubmit", "working"),
            ("Stop", "done"),
            ("StopFailure", "failed"),
        ] {
            let list = written(&table(&[json!({ "hook_event_name": event, "session_id": "s" })]));
            assert_eq!(list.pointer("/sessions/0/state"), Some(&json!(state)), "{event}");
        }
    }

    #[test]
    fn a_full_table_is_sixty_four_rows() {
        let events: Vec<Value> =
            (0..70).map(|n| json!({ "hook_event_name": "SessionStart", "session_id": format!("s{n}") })).collect();
        assert_eq!(payload(&table(&events)).sessions.len(), 64);
    }

    /// `id: { name: "…", color: "…" }`, each in `KNOWN_AGENTS`.
    fn known_in_the_island() -> Vec<(String, String, String)> {
        let source = include_str!("../../../src/island/agents.ts").replace("\r\n", "\n");
        let after = source.split_once("KNOWN_AGENTS: Record<string, KnownAgent> = {").map_or("", |(_, rest)| rest);
        let body = after.split_once("\n};").map_or("", |(body, _)| body);
        let quoted = |line: &str, key: &str| {
            let rest = line.split_once(key)?.1.split_once('"')?.1;
            Some(rest.split_once('"')?.0.to_string())
        };
        body.lines()
            .filter_map(|line| {
                let id = line.split_once(": {")?.0.trim().trim_matches('"').to_string();
                Some((id, quoted(line, "name:")?, quoted(line, "color:")?))
            })
            .collect()
    }

    #[test]
    fn the_agents_are_those_of_the_island() {
        let known = known_in_the_island();
        assert_eq!(known.len(), 10);
        let ours: Vec<_> =
            AGENTS.iter().map(|(id, name, color)| (id.to_string(), name.to_string(), color.to_string())).collect();
        let claude = ("claude-code".to_string(), "Claude Code".to_string(), "#D97757".to_string());
        assert_eq!(ours.first(), Some(&claude));
        assert!(ours.iter().skip(1).eq(known.iter()), "{ours:?} and {known:?}");
        for (id, name, color) in AGENTS {
            assert_eq!(agent_info(id), AgentInfo { id: id.into(), name: name.into(), color });
        }
        assert_eq!(agent_info("x"), AgentInfo { id: "x".into(), name: "x".into(), color: "#9CA3AF" });
    }

    #[test]
    fn a_flag_is_raised_once_and_lowered_when_dropped() {
        let flag = Flag::default();
        let raised = flag.raise();
        assert!(raised.is_some());
        assert!(flag.raise().is_none());
        drop(raised);
        let again = flag.raise();
        assert!(again.is_some(), "a change after it was lowered has a task of its own");
        assert!(flag.raise().is_none());
    }

    #[test]
    fn a_flag_is_lowered_after_a_panic() {
        let flag = Flag::default();
        let panicked = catch_unwind(AssertUnwindSafe(|| {
            let _raised = flag.raise();
            std::panic::resume_unwind(Box::new(()));
        }));
        assert!(panicked.is_err());
        assert!(flag.raise().is_some());
    }

    #[test]
    fn a_flag_is_lowered_with_a_task_that_never_ran() {
        let flag = Flag::default();
        let raised = flag.raise();
        drop(async move {
            let _raised = raised;
        });
        assert!(flag.raise().is_some());
    }

    #[test]
    fn a_shell_reads_and_no_one_else() {
        let mut table = table(&[json!({ "hook_event_name": "SessionStart", "session_id": "s" })]);
        let mut read_by = |caller: Result<Caller, super::super::caller::Error>| {
            caller.map(|caller| read(&caller, &mut table, at(1)).map(|(list, changed)| (list.sessions.len(), changed)))
        };
        for label in ["island", "settings", "peika", "pill", "capture"] {
            assert_eq!(read_by(Caller::shell(label)), Ok(Ok((1, Changed::No))), "{label}");
        }
        assert_eq!(read_by(Caller::model("voice-cloud")), Ok(Err("not a shell")));
        assert_eq!(read_by(Caller::driver("x")), Ok(Err("not a shell")));
    }

    #[test]
    fn a_read_a_send_and_a_wake_leave_out_a_silent_session() {
        let heard = || table(&[json!({ "hook_event_name": "SessionStart", "session_id": "s" })]);
        let shell = Caller::shell("island");
        assert!(shell.is_ok());
        if let Ok(shell) = shell {
            let read = read(&shell, &mut heard(), at(SILENCE));
            assert_eq!(read.map(|(list, changed)| (list.sessions.len(), list.revision, changed)), Ok((0, 2, Changed::Yes)));
        }
        assert_eq!(swept(&mut heard(), at(SILENCE)).sessions.len(), 0);
        assert_eq!(woken(&mut heard(), at(SILENCE)), (Changed::Yes, None));
        assert_eq!(woken(&mut heard(), at(SILENCE - 1)), (Changed::No, Some(at(SILENCE))), "an early wake is set again");
    }

    #[test]
    fn an_event_gives_the_deadline_of_the_wake() {
        let heard = session_feed::heard(&json!({ "hook_event_name": "SessionStart", "session_id": "s" }));
        assert!(heard.is_some());
        if let Some(heard) = heard {
            assert_eq!(take(&mut Table::default(), heard, at(0)), (Changed::Yes, Some(at(SILENCE))));
        }
    }

    #[test]
    fn a_wake_is_never_set_further_than_the_silence() {
        assert_eq!(until(at(5), at(0)), Duration::from_millis(5));
        assert_eq!(until(at(0), at(5)), Duration::ZERO);
        assert_eq!(until(Millis::new(u64::MAX), at(0)), LONGEST_WAKE);
    }
}
