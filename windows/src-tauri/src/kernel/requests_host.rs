// Where the queue of requests meets the app: pipe.rs says that a request has
// come, the island that it has it, and a guard that its connection ended. One
// event for the island goes out, and one command reads.
//
// It is a mirror. It answers nothing, refuses nothing and waits for nothing, and
// when it fails the request goes on without it. No lock is held over a send,
// nor this one while the table of sessions' is taken: what is sent is made
// after `Inner::with` is left.
//
// The event goes out whether or not the island is shown: a request comes down
// by itself, so who draws it must be told.
//
// Nothing of a request is written to the log.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use super::caller::{self, Caller};
use super::requests::{Arrival, Event, Kind, Queue, Request, RequestId};
use super::session_feed;
use super::session_host::{self, agent_info, Flag, CONTRACT_VERSION, NOT_A_SHELL};
use super::sessions::{Changed, Key};
use crate::island::WINDOW_LABEL;
use crate::lock::MutexExt;

const EVENT: &str = "kernel-requests";
/// How long changes are gathered before they are sent.
const FLUSH_AFTER: Duration = Duration::from_millis(100);

const RUNS_A_COMMAND: &str = crate::i18n::n_("{agent} wants to run a command");
const CHANGES_A_FILE: &str = crate::i18n::n_("{agent} wants to change a file");
const ASKS: &str = crate::i18n::n_("{agent} has a question for you");
const USES_A_TOOL: &str = crate::i18n::n_("{agent} wants to use a tool");

/// `RequestInfo` of the contract (src/contract/types.ts).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct RequestInfo {
    id: String,
    session_id: String,
    from: String,
    summary: String,
}

/// What the command gives and the event carries: always the whole list.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RequestsPayload {
    version: u32,
    /// A reader drops an event that is not above what it has.
    revision: u64,
    requests: Vec<RequestInfo>,
}

#[derive(Default)]
struct Inner {
    queue: Mutex<Queue>,
    flush: Flag,
}

impl Inner {
    /// The only place the lock is taken; it is free again when this returns.
    fn with<T>(&self, work: impl FnOnce(&mut Queue) -> T) -> T {
        work(&mut self.queue.locked())
    }
}

#[derive(Default)]
pub struct Requests(Arc<Inner>);

impl Requests {
    /// None: the queue does not take it, and it goes on without an entry.
    pub(crate) fn arrive(&self, tell: Option<Tell>, id: &str, payload: &Value) -> Option<Entry> {
        let (agent, session, kind) = session_feed::asking(payload)?;
        let id = RequestId::new(id)?;
        let arrived = Event::Arrived(Arrival::new(id.clone(), Key::new(agent, session), kind));
        // Made first: once the queue holds it, nothing is left but to give it.
        let inner = self.0.clone();
        let taken = inner.with(|queue| take(queue, arrived));
        // An entry that is not given is never made: its drop would say `Left`.
        taken.then(|| Entry { id, inner, tell })
    }

    pub(crate) fn acked(&self, id: &str) -> Changed {
        RequestId::new(id).map_or(Changed::No, |id| self.0.with(|queue| queue.apply(Event::Acked(id))))
    }

    #[cfg(test)]
    pub(crate) fn look<T>(&self, work: impl FnOnce(&Queue) -> T) -> T {
        self.0.with(|queue| work(queue))
    }
}

/// What follows when an entry that leaves changed the list. Not the `AppHandle`
/// itself: a test that could drop one would need the app's manifest to start.
pub(crate) type Tell = Box<dyn FnOnce() + Send>;

/// A request's entry, for as long as its connection lives. It leaves with this,
/// between the decision and the word to the relay: what it does is short.
pub struct Entry {
    id: RequestId,
    inner: Arc<Inner>,
    /// None in the tests.
    tell: Option<Tell>,
}

impl Drop for Entry {
    /// Guarded: a panic out of a drop, while another unwinds, ends the app.
    fn drop(&mut self) {
        let _ = guarded(|| {
            let left = Event::Left(self.id.clone());
            match self.inner.with(|queue| queue.apply(left)) {
                Changed::Yes => self.tell.take().map(|tell| tell()),
                Changed::No => None,
            }
        });
    }
}

/// Called by the relay server for a permission request, before it is shown.
pub fn arrive(app: &AppHandle, id: &str, payload: &Value) -> Option<Entry> {
    guarded(|| {
        let requests = app.try_state::<Requests>()?;
        let (app, inner) = (app.clone(), requests.0.clone());
        requests.arrive(Some(Box::new(move || publish(&app, &inner))), id, payload)
    })
}

/// The island has it.
pub fn acked(app: &AppHandle, id: &str) {
    let _ = guarded(|| {
        let requests = app.try_state::<Requests>()?;
        match requests.acked(id) {
            Changed::Yes => publish(app, &requests.0),
            Changed::No => (),
        }
        Some(())
    });
}

/// The requests that wait, for a shell.
#[tauri::command]
pub fn kernel_requests(caller: Caller, requests: tauri::State<Requests>) -> Result<RequestsPayload, &'static str> {
    let seen = read(&caller, || requests.0.with(|queue| Seen::of(queue)))?;
    Ok(payload(&seen, crate::i18n::tf))
}

/// A panic of the mirror costs the entry, never the request. What it said is
/// not written.
fn guarded<T>(work: impl FnOnce() -> Option<T>) -> Option<T> {
    guarded_with(work, |line| crate::log::line(line))
}

fn guarded_with<T>(work: impl FnOnce() -> Option<T>, note: impl FnOnce(&str)) -> Option<T> {
    catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|_said| {
        let _ = catch_unwind(AssertUnwindSafe(|| note("request mirror: a panic")));
        None
    })
}

/// Whether the queue holds it now and did not before: not when it is full, nor
/// when it has the id already, whose entry is another's.
fn take(queue: &mut Queue, arrived: Event) -> bool {
    let before = queue.held();
    let _ = queue.apply(arrived);
    queue.held() > before
}

/// What follows a change of the list, with its lock free.
fn publish(app: &AppHandle, inner: &Arc<Inner>) {
    let (waiting, at) = inner.with(|queue| (queue.waiting_sessions(), queue.revision()));
    session_host::set_waiting(app, waiting, at);
    flush(app, inner);
}

/// One event for the changes of a moment.
fn flush(app: &AppHandle, inner: &Arc<Inner>) {
    let Some(raised) = inner.flush.raise() else { return };
    let (app, inner) = (app.clone(), inner.clone());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FLUSH_AFTER).await;
        // Lowered before the list is read: a change from here on either is in
        // it, or has a flush of its own.
        drop(raised);
        send(&app, &inner);
    });
}

fn send(app: &AppHandle, inner: &Inner) {
    let seen = inner.with(|queue| Seen::of(queue));
    let list = payload(&seen, crate::i18n::tf);
    let _ = app.emit_to(WINDOW_LABEL, EVENT, list);
}

/// The list as it was: what is copied under the lock. The words come after.
struct Seen {
    revision: u64,
    listed: Vec<Request>,
}

impl Seen {
    fn of(queue: &Queue) -> Seen {
        Seen { revision: queue.revision(), listed: queue.listed().cloned().collect() }
    }
}

fn read<T>(caller: &Caller, list: impl FnOnce() -> T) -> Result<T, &'static str> {
    match caller.kind() {
        caller::Kind::Shell => Ok(list()),
        caller::Kind::Model | caller::Kind::Driver => Err(NOT_A_SHELL),
    }
}

/// `say`: a sentence in the interface's language, its places filled in.
fn payload(seen: &Seen, say: impl Fn(&str, &[(&str, &str)]) -> String) -> RequestsPayload {
    let requests = seen.listed.iter().map(|request| request_info(request, &say)).collect();
    RequestsPayload { version: CONTRACT_VERSION, revision: seen.revision, requests }
}

fn request_info(request: &Request, say: impl Fn(&str, &[(&str, &str)]) -> String) -> RequestInfo {
    let from = agent_info(request.key().agent().id()).name;
    RequestInfo {
        id: request.public_id(),
        session_id: request.key().id(),
        summary: say(sentence(request.kind()), &[("agent", &from)]),
        from,
    }
}

pub(super) fn sentence(kind: Kind) -> &'static str {
    match kind {
        Kind::Command => RUNS_A_COMMAND,
        Kind::Edit => CHANGES_A_FILE,
        Kind::Question => ASKS,
        Kind::Other => USES_A_TOOL,
    }
}

#[cfg(test)]
mod tests {
    use std::panic::resume_unwind;

    use serde_json::json;

    use super::super::sessions::{Millis, Table};
    use super::*;

    /// Fills in `{agent}` and does nothing else.
    fn say(sentence: &str, vars: &[(&str, &str)]) -> String {
        vars.iter().fold(sentence.to_string(), |text, (name, value)| text.replace(&format!("{{{name}}}"), value))
    }

    /// A `Requests` with these taken by the island, and the entries that keep them.
    fn asked(payloads: &[Value]) -> (Requests, Vec<Entry>) {
        let requests = Requests::default();
        let mut entries = Vec::new();
        for (n, payload) in payloads.iter().enumerate() {
            let id = format!("77-{n}");
            entries.extend(requests.arrive(None, &id, payload));
            assert_eq!(requests.acked(&id), Changed::Yes, "{payload}");
        }
        (requests, entries)
    }

    fn written(requests: &Requests) -> Value {
        serde_json::to_value(payload(&requests.look(Seen::of), say)).unwrap_or_default()
    }

    fn request(session: &str, agent: &str, tool: &str) -> Value {
        json!({
            "hook_event_name": "PermissionRequest",
            "session_id": session,
            "peika_agent": agent,
            "tool_name": tool,
            "cwd": "/MARKER-folder/app",
            "tool_input": { "command": "MARKER-command", "file_path": "MARKER-path" },
            "permission_suggestions": ["MARKER-suggestion"],
        })
    }

    /// Held, listed and revision.
    fn counts(requests: &Requests) -> (usize, usize, u64) {
        requests.look(|queue| (queue.held(), queue.listed().count(), queue.revision()))
    }

    #[test]
    fn an_empty_queue_is_an_empty_list() {
        let text = serde_json::to_string(&payload(&Seen::of(&Queue::default()), say)).unwrap_or_default();
        assert_eq!(text, r#"{"version":1,"revision":0,"requests":[]}"#);
    }

    #[test]
    fn a_request_is_written_as_the_contract_says() {
        let (requests, _entries) = asked(&[
            request("s:1", "", "Bash"),
            request("t", "codex", "apply_patch"),
            request("u", "muse", "AskUserQuestion"),
            request("v", "my-agent", "MARKER-tool"),
        ]);
        let list = written(&requests);
        assert_eq!(
            list,
            json!({ "version": 1, "revision": 4, "requests": [
                { "id": "r-1", "sessionId": "claude-code:s:1", "from": "Claude Code", "summary": "Claude Code wants to run a command" },
                { "id": "r-2", "sessionId": "codex:t", "from": "Codex", "summary": "Codex wants to change a file" },
                { "id": "r-3", "sessionId": "muse:u", "from": "Muse Code", "summary": "Muse Code has a question for you" },
                { "id": "r-4", "sessionId": "my-agent:v", "from": "my-agent", "summary": "my-agent wants to use a tool" },
            ] })
        );
        let text = list.to_string();
        assert!(!text.contains("MARKER") && !text.contains("77-"), "{text}");
    }

    #[test]
    fn a_request_names_the_row_of_its_session() {
        for agent in ["", "codex", "my-agent"] {
            let payload = request("s:1", agent, "Bash");
            let mut table = Table::default();
            if let Some(heard) = session_feed::heard(&payload) {
                let _ = table.apply(heard, Millis::new(1));
            }
            let (requests, _entries) = asked(&[payload]);
            let row = table.rows().first().map(|row| json!(row.id()));
            assert!(row.is_some());
            assert_eq!(written(&requests).pointer("/requests/0/sessionId"), row.as_ref());
        }
    }

    #[test]
    fn the_words_are_there_without_the_language_files() {
        for kind in [Kind::Command, Kind::Edit, Kind::Question, Kind::Other] {
            let said = crate::i18n::tf(sentence(kind), &[("agent", "Codex")]);
            assert!(said.contains("Codex") && !said.contains('{'), "{said}");
        }
    }

    #[test]
    fn a_full_queue_is_sixteen() {
        let payloads: Vec<Value> = (0..16).map(|n| request(&format!("s{n}"), "", "Bash")).collect();
        let (requests, entries) = asked(&payloads);
        assert_eq!(entries.len(), 16);
        assert!(requests.arrive(None, "77-16", &request("s16", "", "Bash")).is_none());
        assert_eq!(written(&requests).pointer("/requests").and_then(Value::as_array).map(Vec::len), Some(16));
        drop(entries);
        assert_eq!(counts(&requests), (0, 0, 32));
    }

    #[test]
    fn what_cannot_be_taken_has_no_entry() {
        let requests = Requests::default();
        for session in [json!(null), json!(3), json!("unknown"), json!("x".repeat(129))] {
            let payload = json!({ "hook_event_name": "PermissionRequest", "session_id": session });
            assert!(requests.arrive(None, "1-1", &payload).is_none(), "{session}");
        }
        assert!(requests.arrive(None, "1 1", &request("s", "", "Bash")).is_none());
        assert_eq!(counts(&requests), (0, 0, 0));
    }

    #[test]
    fn a_second_one_with_an_id_does_not_take_the_first_away() {
        let requests = Requests::default();
        let first = requests.arrive(None, "1-1", &request("s", "", "Bash"));
        assert!(first.is_some());
        assert!(requests.arrive(None, "1-1", &request("t", "", "Bash")).is_none());
        assert_eq!(counts(&requests), (1, 0, 0));
        drop(first);
        assert_eq!(counts(&requests), (0, 0, 0));
        assert_eq!(requests.acked("1-1"), Changed::No);
    }

    #[test]
    fn a_shell_reads_and_no_one_else() {
        let list = |caller: Result<Caller, caller::Error>| caller.map(|caller| read(&caller, || 1));
        for label in ["island", "settings", "peika", "pill", "capture"] {
            assert_eq!(list(Caller::shell(label)), Ok(Ok(1)), "{label}");
        }
        assert_eq!(list(Caller::model("voice-cloud")), Ok(Err("not a shell")));
        assert_eq!(list(Caller::driver("x")), Ok(Err("not a shell")));
    }

    #[test]
    fn a_panic_of_the_mirror_is_one_fixed_line() {
        let mut lines = Vec::new();
        assert_eq!(guarded_with(|| Some(1), |line| lines.push(line.to_string())), Some(1));
        assert_eq!(guarded_with(|| None::<u8>, |line| lines.push(line.to_string())), None);
        assert!(lines.is_empty());
        let panicked = || -> Option<u8> { resume_unwind(Box::new("MARKER")) };
        assert_eq!(guarded_with(panicked, |line| lines.push(line.to_string())), None);
        assert_eq!(lines, ["request mirror: a panic"]);
        // A log that panics too goes no further.
        assert_eq!(guarded_with(panicked, |_| resume_unwind(Box::new(()))), None);
    }

    /// A thread panics in `f`, holding a listed entry.
    fn panics_with_an_entry(f: impl FnOnce(&Inner) + Send) -> Requests {
        let (requests, entries) = asked(&[request("s", "", "Bash")]);
        assert_eq!(counts(&requests), (1, 1, 1));
        let panicked = std::thread::scope(|scope| {
            let inner = &requests.0;
            let work = move || {
                let _entries = entries;
                f(inner);
                resume_unwind(Box::new(()));
            };
            scope.spawn(work).join().is_err()
        });
        assert!(panicked);
        requests
    }

    #[test]
    fn an_entry_leaves_while_a_panic_unwinds() {
        let requests = panics_with_an_entry(|_| ());
        assert_eq!(counts(&requests), (0, 0, 2));
    }

    #[test]
    fn an_entry_leaves_after_the_lock_was_poisoned() {
        // By the panic that then drops the entry.
        let requests = panics_with_an_entry(|inner| inner.with(|_| resume_unwind(Box::new(()))));
        assert_eq!(counts(&requests), (0, 0, 2));

        // By another.
        let (requests, entries) = asked(&[request("s", "", "Bash")]);
        let panicked = catch_unwind(AssertUnwindSafe(|| requests.0.with(|_| -> () { resume_unwind(Box::new(())) })));
        assert!(panicked.is_err() && requests.0.queue.is_poisoned());
        drop(entries);
        assert_eq!(counts(&requests), (0, 0, 2));
    }

    /// A panic inside the guard, in a drop that runs while another unwinds.
    #[test]
    fn a_panic_in_a_drop_that_unwinds_goes_no_further() {
        struct Dropped<'a>(&'a Mutex<Option<bool>>);
        impl Drop for Dropped<'_> {
            fn drop(&mut self) {
                let caught = guarded_with(|| -> Option<()> { panic!("in the drop") }, |_| ()).is_none();
                *self.0.locked() = Some(caught && std::thread::panicking());
            }
        }
        let caught = Mutex::new(None);
        let panicked = catch_unwind(AssertUnwindSafe(|| {
            let _dropped = Dropped(&caught);
            panic!("outside");
        }));
        assert!(panicked.is_err());
        assert_eq!(*caught.locked(), Some(true));
    }

    #[test]
    fn the_flush_is_free_again_after_a_panic() {
        let requests = Requests::default();
        let panicked = catch_unwind(AssertUnwindSafe(|| {
            let _raised = requests.0.flush.raise();
            assert!(requests.0.flush.raise().is_none());
            resume_unwind(Box::new(()));
        }));
        assert!(panicked.is_err());
        assert!(requests.0.flush.raise().is_some());
    }
}
