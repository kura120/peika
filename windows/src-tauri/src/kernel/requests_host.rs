// Where the queue of requests meets the app: pipe.rs says that a request has
// come and that it was acknowledged, and a guard that its connection ended. Two
// events for the island go out (the list, and `approval-ended` with the relay's
// id of a listed request that left), and one command reads.
//
// It is a mirror. It answers nothing, refuses nothing and waits for nothing, and
// when it fails the request goes on without it. No lock is held over a send,
// nor this one while the table of sessions' is taken: what is sent is made
// after `Inner::with` is left.
//
// The event goes out whether or not the island is shown: a request comes down
// by itself, so who draws it must be told.
//
// It also keeps the text of each request, in memory and for as long as its
// connection lives, so that the request window can draw it, and passes the
// window's answers on. Beside the text it keeps the payload, bounded, until the
// request is given a place: the island's card is drawn from it should the
// window fail the request (decisions_host.rs, `give_to_island`). No two of its
// locks are ever held together.
//
// Nothing of a request is written to the log.

use std::collections::HashMap;
use std::fmt;
use std::io;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use super::answers::Surface;
use super::answers_host::{self, Real};
use super::caller::{self, Caller};
use super::decisions::{Ending, Matcher, Place};
use super::decisions_host;
use super::request_face::{check, Answer, Face, Refusal};
use super::request_feed::{body_of, Bodies, Body, Said};
use super::request_window::{self, Feed};
use super::requests::{Arrival, Event, Kind, Queue, Request, RequestId, MAX_REQUESTS};
use super::session_feed;
use super::session_host::{self, agent_info, Flag, CONTRACT_VERSION, NOT_A_SHELL};
use super::sessions::{Agent, Changed, Key};
use crate::island::WINDOW_LABEL;
use crate::lock::MutexExt;

const EVENT: &str = "kernel-requests";
/// How long changes are gathered before they are sent.
const FLUSH_AFTER: Duration = Duration::from_millis(100);
/// A payload past this, written as JSON, is not kept: its request goes to the
/// island's card, which has the event itself.
pub const MAX_PAYLOAD: usize = 64 * 1024;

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
    /// The texts, beside the queue, which holds none.
    bodies: Bodies,
    /// The payloads, beside the texts.
    payloads: Payloads,
    flush: Flag,
}

impl Inner {
    /// The only place the lock is taken; it is free again when this returns.
    fn with<T>(&self, work: impl FnOnce(&mut Queue) -> T) -> T {
        work(&mut self.queue.locked())
    }

    /// Guarded by itself: a panic costs the text, and the entry stays. The
    /// payload only beside a text, and within its bound.
    fn keep(&self, id: &RequestId, payload: &Value, agent: &Agent) {
        let _ = guarded(|| {
            let body = body_of(payload, agent)?;
            self.bodies.with(|bodies| bodies.insert(id.clone(), body));
            let length = within(payload, MAX_PAYLOAD)?;
            self.payloads.with(|payloads| payloads.insert(id.clone(), Kept { payload: payload.clone(), length }))
        });
    }

    /// Both a text and a payload: the window can hold it whole.
    fn holds(&self, id: &RequestId) -> bool {
        self.bodies.with(|bodies| bodies.contains_key(id)) && self.payloads.with(|payloads| payloads.contains_key(id))
    }
}

/// A request's payload as it came, for the island's card.
struct Kept {
    payload: Value,
    length: usize,
}

/// Its length, never what it says.
impl fmt::Debug for Kept {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Kept {{ length: {} }}", self.length)
    }
}

/// The payloads kept, by the relay's id.
#[derive(Default)]
struct Payloads(Mutex<HashMap<RequestId, Kept>>);

impl Payloads {
    /// The only place the lock is taken; it is free again when this returns.
    fn with<T>(&self, work: impl FnOnce(&mut HashMap<RequestId, Kept>) -> T) -> T {
        work(&mut self.0.locked())
    }
}

/// Its length written as JSON, if it is within `bound`. Nothing is kept, and
/// the writing stops at the bound.
fn within(payload: &Value, bound: usize) -> Option<usize> {
    let mut room = Room(bound);
    serde_json::to_writer(&mut room, payload).ok()?;
    Some(bound.saturating_sub(room.0))
}

struct Room(usize);

impl io::Write for Room {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 = self.0.checked_sub(bytes.len()).ok_or(io::ErrorKind::OutOfMemory)?;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// A request the window failed, as the island's card takes it.
#[derive(Debug)]
pub(super) struct Handed {
    /// The relay's id.
    pub id: String,
    pub public: Option<String>,
    /// None only when it was not kept: then the terminal asks.
    pub payload: Option<Value>,
}

#[derive(Default)]
pub struct Requests(Arc<Inner>);

impl Requests {
    /// None: the queue does not take it, and it goes on without an entry.
    pub(crate) fn arrive(&self, tell: Option<Tell>, id: &str, payload: &Value) -> Option<Entry> {
        let (agent, session, kind) = session_feed::asking(payload)?;
        let id = RequestId::new(id)?;
        let asker = agent.clone();
        let matcher = Matcher::of_request(payload);
        let arrived = Event::Arrived(Arrival::new(id.clone(), Key::new(agent, session), kind, matcher));
        // Made first: once the queue holds it, nothing is left but to give it.
        let inner = self.0.clone();
        let taken = inner.with(|queue| take(queue, arrived));
        // An entry that is not given is never made: its drop would say `Left`.
        let entry = taken.then(|| Entry { id, inner, tell });
        if let Some(entry) = &entry {
            entry.inner.keep(&entry.id, payload, &asker);
        }
        entry
    }

    /// Given its place. The island's card has the event itself: no payload is
    /// kept for it.
    pub(crate) fn acked(&self, id: &str, place: Place) -> Changed {
        let Some(id) = RequestId::new(id) else { return Changed::No };
        let changed = self.0.with(|queue| queue.apply(Event::Acked(id.clone(), place)));
        match (changed, place) {
            (Changed::Yes, Place::Island) => drop(self.0.payloads.with(|payloads| payloads.remove(&id))),
            (Changed::Yes, Place::Window) | (Changed::No, Place::Window | Place::Island) => (),
        }
        changed
    }

    /// Whether the window could hold this request whole. Nothing without an entry.
    pub(super) fn has_body(&self, entry: Option<&Entry>) -> bool {
        entry.is_some_and(|entry| self.0.holds(&entry.id))
    }

    /// Who draws and answers a request, by the relay's id; nobody for one that
    /// is not listed.
    pub(super) fn place_of(&self, id: &str) -> Option<Place> {
        let id = RequestId::new(id)?;
        self.0.with(|queue| queue.find(&id).and_then(Request::place))
    }

    /// The window failed these: in this order for each, its text is taken out
    /// (an answer of the window's in flight then finds nothing), its payload, and
    /// its place becomes the island's. Once: one that is not the window's any
    /// more, or whose text an answer took first, is left as it is.
    pub(super) fn hand_over(&self, ids: &[String]) -> (Vec<Handed>, Changed) {
        let mut handed = Vec::new();
        for id in ids.iter().filter_map(|id| RequestId::new(id)) {
            let place = self.0.with(|queue| queue.find(&id).and_then(Request::place));
            if place != Some(Place::Window) {
                continue;
            }
            if self.0.bodies.with(|bodies| bodies.remove(&id)).is_none() {
                continue;
            }
            let payload = self.0.payloads.with(|payloads| payloads.remove(&id)).map(|kept| kept.payload);
            let (moved, public) = self.0.with(|queue| (queue.apply(Event::ToIsland(id.clone())), queue.public_of(&id)));
            match moved {
                Changed::Yes => handed.push(Handed { id: id.as_str().to_string(), public, payload }),
                Changed::No => (),
            }
        }
        let changed = if handed.is_empty() { Changed::No } else { Changed::Yes };
        (handed, changed)
    }

    /// How many are held, listed or not. A request with no entry counts as one
    /// that cannot be held.
    pub(super) fn held(&self, entry: Option<&Entry>) -> usize {
        entry.map_or(MAX_REQUESTS.saturating_add(1), |_| self.0.with(|queue| queue.held()))
    }

    /// The relay's ids of the requests of `key` that `ending` makes moot, once.
    pub(super) fn withdraw_moot(&self, key: &Key, ending: &Ending) -> Vec<String> {
        relay_ids(&self.0.with(|queue| queue.withdraw_moot(key, ending)))
    }

    /// The relay's ids of every listed request the island's card holds, once.
    pub(super) fn withdraw_island(&self) -> Vec<String> {
        relay_ids(&self.0.with(Queue::withdraw_island))
    }

    /// What feeds the request window.
    pub(super) fn feed(&self, pass: Pass, give: Ids, seen: Ids) -> RequestsFeed {
        RequestsFeed { inner: self.0.clone(), pass, give, seen }
    }

    #[cfg(test)]
    pub(crate) fn look<T>(&self, work: impl FnOnce(&Queue) -> T) -> T {
        self.0.with(|queue| work(queue))
    }
}

/// What follows when a listed entry leaves. Not the `AppHandle`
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
            drop(self.inner.bodies.with(|bodies| bodies.remove(&self.id)));
            drop(self.inner.payloads.with(|payloads| payloads.remove(&self.id)));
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
        let (app, inner, relay_id) = (app.clone(), requests.0.clone(), id.to_string());
        let tell = move || {
            publish(&app, &inner);
            decisions_host::ended(&app, &relay_id);
        };
        requests.arrive(Some(Box::new(tell)), id, payload)
    })
}

impl Entry {
    /// The number a theme is told instead of the relay's id.
    pub(crate) fn public_id(&self) -> Option<String> {
        guarded(|| self.inner.with(|queue| queue.public_of(&self.id)))
    }
}

/// A human can see it, in that place.
pub fn acked(app: &AppHandle, id: &str, place: Place) {
    let _ = guarded(|| {
        let requests = app.try_state::<Requests>()?;
        match requests.acked(id, place) {
            Changed::Yes => publish(app, &requests.0),
            Changed::No => (),
        }
        Some(())
    });
}

/// Who draws and answers a request, by the relay's id.
pub(super) fn place_of(app: &AppHandle, id: &str) -> Option<Place> {
    guarded(|| app.try_state::<Requests>()?.place_of(id))
}

/// The window failed these: see `Requests::hand_over`. Nothing when it fails.
pub(super) fn hand_over(app: &AppHandle, ids: &[String]) -> Vec<Handed> {
    guarded(|| {
        let requests = app.try_state::<Requests>()?;
        let (handed, changed) = requests.hand_over(ids);
        match changed {
            Changed::Yes => publish(app, &requests.0),
            Changed::No => (),
        }
        Some(handed)
    })
    .unwrap_or_default()
}

/// Passes an answer on to a request, by the relay's id.
pub(super) type Pass = Box<dyn Fn(&RequestId, &Said) + Send + Sync>;
/// Says something of requests, by the relay's ids.
pub(super) type Ids = Box<dyn Fn(Vec<String>) + Send + Sync>;

/// The requests that wait, as the request window draws and answers them: those
/// given to it.
pub(super) struct RequestsFeed {
    inner: Arc<Inner>,
    pass: Pass,
    /// The window failed these: the island takes them.
    give: Ids,
    /// The window's page drew these.
    seen: Ids,
}

/// The window's answers go the way of the island's. They are the window's own:
/// its command lets no other page through (request_window.rs).
pub(super) fn feed(app: &AppHandle) -> Option<RequestsFeed> {
    let requests = app.try_state::<Requests>()?;
    let (app, replies) = (app.clone(), Real(app.clone()));
    let (giving, seeing) = (app.clone(), app.clone());
    Some(requests.feed(
        Box::new(move |id, said| {
            let _ = answers_host::send(&replies, Surface::RequestWindow, id.as_str(), said);
            request_window::changed(&app);
        }),
        Box::new(move |ids| decisions_host::give_to_island(&giving, &ids)),
        Box::new(move |ids| decisions_host::shown_in_window(&seeing, &ids)),
    ))
}

impl RequestsFeed {
    fn listed(&self) -> Vec<Request> {
        self.inner.with(|queue| queue.for_window().cloned().collect())
    }
}

impl Feed for RequestsFeed {
    fn waiting(&self) -> usize {
        let listed = self.listed();
        self.inner.bodies.with(|bodies| listed.iter().filter(|request| bodies.contains_key(request.relay_id())).count())
    }

    fn revision(&self) -> u64 {
        self.inner.with(|queue| queue.revision())
    }

    fn face(&self) -> Face {
        let listed = self.listed();
        let (total, oldest) = self.inner.bodies.with(|bodies| {
            let mut drawn = listed.iter().filter_map(|request| bodies.get(request.relay_id()).map(|body| (request, body)));
            let oldest: Option<(&Request, Body)> = drawn.next().map(|(request, body)| (request, body.clone()));
            (usize::from(oldest.is_some()).saturating_add(drawn.count()), oldest)
        });
        let head = oldest.and_then(|(request, body)| {
            let info = request_info(request, crate::i18n::tf);
            body.head(&info.id, &info.summary)
        });
        Face::new(total, head)
    }

    /// The body is the word that a request can still be answered: whoever takes
    /// it out answers, once.
    fn answer(&self, public: &str, answer: &Answer) -> Result<(), Refusal> {
        let found = self.inner.with(|queue| queue.find_public(public).map(|request| request.relay_id().clone()));
        let id = found.ok_or(Refusal::NoSuchRequest)?;
        let body = self.inner.bodies.with(|bodies| bodies.get(&id).cloned());
        let head = body.and_then(|body| body.head(public, "")).ok_or(Refusal::NoSuchRequest)?;
        check(&head, answer)?;
        let body = self.inner.bodies.with(|bodies| bodies.remove(&id)).ok_or(Refusal::NoSuchRequest)?;
        (self.pass)(&id, &body.said(answer));
        Ok(())
    }

    /// Everything given to the window goes to the island.
    fn failed(&self) {
        let ids = self.inner.with(|queue| queue.for_window().map(|request| request.relay_id().clone()).collect::<Vec<_>>());
        if !ids.is_empty() {
            (self.give)(relay_ids(&ids));
        }
    }

    fn shown(&self, revision: u64) {
        let ids = self.inner.with(|queue| queue.shown_at(revision));
        if !ids.is_empty() {
            (self.seen)(relay_ids(&ids));
        }
    }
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

/// For the kernel's decisions alone (decisions_host.rs): they decline by it.
fn relay_ids(ids: &[RequestId]) -> Vec<String> {
    ids.iter().map(|id| id.as_str().to_string()).collect()
}

/// What follows a change of the list, with its lock free.
fn publish(app: &AppHandle, inner: &Arc<Inner>) {
    let (waiting, at) = inner.with(|queue| (queue.waiting_sessions(), queue.revision()));
    session_host::set_waiting(app, waiting, at);
    flush(app, inner);
    request_window::changed(app);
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
    crate::tray_icon::needs(app, !seen.listed.is_empty());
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

    use super::super::request_face::{parse_answer, Pull, Words};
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
            assert_eq!(requests.acked(&id, Place::Window), Changed::Yes, "{payload}");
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
        assert_eq!(requests.acked("1-1", Place::Window), Changed::No);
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

    // ── The text, and the window's answers ───────────────────────────────────

    /// What was passed on, in order.
    type Passed = Arc<Mutex<Vec<(String, Said)>>>;

    /// The relay's ids the feed gave on, in order.
    type Told = Arc<Mutex<Vec<String>>>;

    /// A `Requests`, its feed, and what the feed passes on.
    fn fed() -> (Requests, RequestsFeed, Passed) {
        let (requests, feed, passed, _given, _seen) = fed_all();
        (requests, feed, passed)
    }

    /// Also what it gives to the island, and what the page was seen to draw.
    fn fed_all() -> (Requests, RequestsFeed, Passed, Told, Told) {
        let (requests, passed, given, seen) = (Requests::default(), Passed::default(), Told::default(), Told::default());
        let (to, giving, seeing) = (passed.clone(), given.clone(), seen.clone());
        let feed = requests.feed(
            Box::new(move |id, said| to.locked().push((id.as_str().to_string(), said.clone()))),
            Box::new(move |ids| giving.locked().extend(ids)),
            Box::new(move |ids| seeing.locked().extend(ids)),
        );
        (requests, feed, passed, given, seen)
    }

    fn payloads(requests: &Requests) -> usize {
        requests.0.payloads.with(|payloads| payloads.len())
    }

    fn command(session: &str, command: &str) -> Value {
        json!({ "session_id": session, "tool_name": "Bash", "tool_input": { "command": command } })
    }

    fn listed(requests: &Requests, id: &str, payload: &Value) -> Option<Entry> {
        let entry = requests.arrive(None, id, payload);
        assert!(entry.is_some() && requests.acked(id, Place::Window) == Changed::Yes);
        entry
    }

    fn bodies(requests: &Requests) -> usize {
        requests.0.bodies.with(|bodies| bodies.len())
    }

    /// The id, the text and the count that the window draws.
    fn shown(feed: &RequestsFeed) -> (String, String, usize) {
        let drawn = serde_json::to_value(feed.face().head()).unwrap_or_default();
        let text = |path: &str| drawn.pointer(path).and_then(Value::as_str).unwrap_or_default().to_string();
        (text("/id"), text("/what/text"), feed.waiting())
    }

    fn click(feed: &RequestsFeed, id: &str, kind: &str) -> Option<Result<(), Refusal>> {
        parse_answer(&json!({ "kind": kind })).map(|answer| feed.answer(id, &answer))
    }

    const DONE: Option<Result<(), Refusal>> = Some(Ok(()));
    const NO_SUCH: Option<Result<(), Refusal>> = Some(Err(Refusal::NoSuchRequest));
    const NOT_OFFERED: Option<Result<(), Refusal>> = Some(Err(Refusal::NotOffered));

    /// What was passed on, as decisions.
    fn decisions(passed: &Passed) -> Vec<(String, &'static str)> {
        let word = |said: &Said| match said {
            Said::Decision(word) => *word,
            Said::Answers(_) => "answers",
        };
        passed.locked().iter().map(|(id, said)| (id.clone(), word(said))).collect()
    }

    #[test]
    fn the_text_is_kept_with_no_feed() {
        let requests = Requests::default();
        let entry = requests.arrive(None, "77-1", &command("s", "ls"));
        assert_eq!((bodies(&requests), payloads(&requests)), (1, 1));
        assert!(requests.has_body(entry.as_ref()));
        assert!(!requests.has_body(None), "nothing without an entry");
        drop(entry);
        assert_eq!((bodies(&requests), payloads(&requests)), (0, 0));
    }

    #[test]
    fn the_island_s_request_keeps_no_payload_and_is_not_drawn() {
        let (requests, feed, _passed) = fed();
        let _entry = requests.arrive(None, "77-1", &command("s", "ls"));
        assert_eq!(requests.acked("77-1", Place::Island), Changed::Yes);
        assert_eq!((bodies(&requests), payloads(&requests)), (1, 0));
        assert_eq!(requests.place_of("77-1"), Some(Place::Island));
        assert_eq!((shown(&feed), feed.revision()), ((String::new(), String::new(), 0), 1));
        assert_eq!(click(&feed, "r-1", "allow"), NO_SUCH);
        assert_eq!(serde_json::to_value(feed.face().head()).ok(), Some(Value::Null));
    }

    #[test]
    fn a_payload_past_its_bound_is_not_kept_and_the_window_cannot_hold_it() {
        // The command and a padding, written as JSON, are `length` long.
        let around = command("s", "ls").to_string().len() + json!({ "padding": "" }).to_string().len() - 1;
        let padded = |length: usize| {
            let mut payload = command("s", "ls");
            payload["padding"] = json!("x".repeat(length - around));
            payload
        };
        let at = padded(MAX_PAYLOAD);
        assert_eq!(within(&at, MAX_PAYLOAD), Some(MAX_PAYLOAD));
        let past = padded(MAX_PAYLOAD + 1);
        assert_eq!(within(&past, MAX_PAYLOAD), None);
        let requests = Requests::default();
        let kept = requests.arrive(None, "77-1", &at);
        let not = requests.arrive(None, "77-2", &past);
        assert_eq!((bodies(&requests), payloads(&requests)), (2, 1));
        assert!(requests.has_body(kept.as_ref()));
        assert!(!requests.has_body(not.as_ref()), "the island's card takes it");
        assert_eq!(MAX_PAYLOAD, 65_536);
    }

    #[test]
    fn what_is_kept_says_its_length_and_nothing_else() {
        let requests = Requests::default();
        let _entry = requests.arrive(None, "77-1", &request("s", "", "Bash"));
        let kept = requests.0.payloads.with(|payloads| format!("{payloads:?}"));
        assert!(kept.contains("length") && !kept.contains("MARKER"), "{kept}");
        let bodies = requests.0.bodies.with(|bodies| bodies.values().map(|body| format!("{body:?}")).collect::<String>());
        assert!(!bodies.is_empty() && !bodies.contains("MARKER"), "{bodies}");
        let queue = requests.look(|queue| format!("{queue:?}"));
        assert!(!queue.contains("MARKER"), "{queue}");
    }

    #[test]
    fn the_window_fails_what_it_was_given_and_nothing_else() {
        let (requests, feed, _passed, given, _seen) = fed_all();
        feed.failed();
        assert!(given.locked().is_empty(), "nothing waits: nothing is said");
        let _window = listed(&requests, "77-1", &command("s", "one"));
        let _island = requests.arrive(None, "77-2", &command("s", "two"));
        assert_eq!(requests.acked("77-2", Place::Island), Changed::Yes);
        let _unacked = requests.arrive(None, "77-3", &command("s", "three"));
        feed.failed();
        assert_eq!(*given.locked(), ["77-1"]);
    }

    #[test]
    fn a_pull_while_shown_is_the_receipt_of_what_it_holds() {
        let (requests, feed, _passed, _given, seen) = fed_all();
        let _first = listed(&requests, "77-1", &command("s", "one"));
        let at = feed.revision();
        let _second = listed(&requests, "77-2", &command("s", "two"));
        feed.shown(at);
        assert_eq!(*seen.locked(), ["77-1"], "the second came after");
        feed.shown(feed.revision());
        assert_eq!(*seen.locked(), ["77-1", "77-1", "77-2"]);
    }

    /// Steps of `hand_over`, by what is left after each.
    fn left(requests: &Requests, id: &str) -> (bool, bool, Option<Place>) {
        let id = RequestId::new(id).unwrap_or_else(|| unreachable!());
        (requests.0.bodies.with(|bodies| bodies.contains_key(&id)), requests.0.payloads.with(|payloads| payloads.contains_key(&id)), requests.place_of(id.as_str()))
    }

    #[test]
    fn a_hand_over_takes_the_text_then_the_place_once() {
        let (requests, feed, passed) = fed();
        let entry = listed(&requests, "77-1", &command("s", "one"));
        let _island = requests.arrive(None, "77-2", &command("s", "two"));
        assert_eq!(requests.acked("77-2", Place::Island), Changed::Yes);
        assert_eq!(left(&requests, "77-1"), (true, true, Some(Place::Window)));
        let before = feed.revision();
        let (handed, changed) = requests.hand_over(&["77-1".into(), "77-2".into(), "77-9".into(), "bad id".into()]);
        assert_eq!(changed, Changed::Yes);
        assert_eq!(handed.len(), 1);
        let Handed { id, public, payload } = &handed[0];
        assert_eq!((id.as_str(), public.as_deref()), ("77-1", Some("r-1")));
        assert_eq!(payload.as_ref().and_then(|payload| payload.pointer("/tool_input/command")), Some(&json!("one")));
        assert_eq!(left(&requests, "77-1"), (false, false, Some(Place::Island)));
        assert!(feed.revision() > before, "the window is told");
        assert_eq!((shown(&feed).2, click(&feed, "r-1", "allow")), (0, NO_SUCH));
        assert!(passed.locked().is_empty());
        // Once.
        let (again, changed) = requests.hand_over(&["77-1".into()]);
        assert!(again.is_empty() && changed == Changed::No);
        // Never when the request has left.
        drop(entry);
        let (gone, _) = requests.hand_over(&["77-1".into()]);
        assert!(gone.is_empty());
    }

    #[test]
    fn a_window_answer_and_a_hand_over_are_one_answer() {
        // The answer first: nothing is handed over.
        let (requests, feed, passed) = fed();
        let _entry = listed(&requests, "77-1", &command("s", "ls"));
        assert_eq!(click(&feed, "r-1", "allow"), DONE);
        let (handed, _) = requests.hand_over(&["77-1".into()]);
        assert!(handed.is_empty());
        assert_eq!((passed.locked().len(), requests.place_of("77-1")), (1, Some(Place::Window)));
        // The hand-over first: the answer finds nothing.
        let (requests, feed, passed) = fed();
        let _entry = listed(&requests, "77-1", &command("s", "ls"));
        let (handed, _) = requests.hand_over(&["77-1".into()]);
        assert_eq!(handed.len(), 1);
        assert_eq!(click(&feed, "r-1", "allow"), NO_SUCH);
        assert!(passed.locked().is_empty());
        // At once, many times over.
        for _ in 0..50 {
            let (requests, feed, passed) = fed();
            let _entry = listed(&requests, "77-1", &command("s", "ls"));
            let (clicked, handed) = std::thread::scope(|scope| {
                let click = scope.spawn(|| click(&feed, "r-1", "allow") == DONE);
                let hand = scope.spawn(|| requests.hand_over(&["77-1".into()]).0.len());
                (click.join().unwrap_or_default(), hand.join().unwrap_or_default())
            });
            assert_eq!(usize::from(clicked) + handed, 1);
            assert_eq!(passed.locked().len(), usize::from(clicked));
        }
    }

    #[test]
    fn a_request_is_drawn_once_the_island_has_it_oldest_first() {
        let (requests, feed, _passed) = fed();
        let first = requests.arrive(None, "77-1", &command("s", "one"));
        assert_eq!((bodies(&requests), shown(&feed)), (1, (String::new(), String::new(), 0)));
        let second = listed(&requests, "77-2", &command("t", "two"));
        assert_eq!(shown(&feed), ("r-2".into(), "two".into(), 1));
        assert_eq!(requests.acked("77-1", Place::Window), Changed::Yes);
        assert_eq!(shown(&feed), ("r-1".into(), "one".into(), 2));
        drop(first);
        assert_eq!(shown(&feed), ("r-2".into(), "two".into(), 1));
        // One that cannot be shown whole is not counted.
        let five: Vec<Value> = (0..5).map(|n| json!({ "question": format!("{n}?"), "options": [{ "label": "A" }, { "label": "B" }] })).collect();
        let many = json!({ "session_id": "u", "tool_name": "AskUserQuestion", "tool_input": { "questions": five } });
        let third = listed(&requests, "77-3", &many);
        assert_eq!((shown(&feed).2, counts(&requests).1, feed.revision()), (1, 2, 4));
        assert_eq!(click(&feed, "r-3", "deny"), NO_SUCH);
        drop((second, third));
        assert_eq!((shown(&feed).2, bodies(&requests)), (0, 0));
    }

    #[test]
    fn there_are_sixteen_texts_at_most() {
        let (requests, feed, _passed) = fed();
        let entries: Vec<Entry> = (0..16).filter_map(|n| listed(&requests, &format!("77-{n}"), &command(&format!("s{n}"), "x"))).collect();
        assert!(requests.arrive(None, "77-16", &command("s16", "x")).is_none());
        assert_eq!((entries.len(), bodies(&requests), feed.waiting()), (16, 16, 16));
        // Nor does a second one with an id replace the first one's text.
        assert!(requests.arrive(None, "77-0", &command("s0", "other")).is_none());
        assert_eq!(shown(&feed).1, "x");
        drop(entries);
        assert_eq!(bodies(&requests), 0);
    }

    /// The text leaves however the connection ends: the request's task holds its
    /// entry as the relay's does, and waits for a word.
    #[test]
    fn a_text_leaves_with_its_entry_in_every_ending() {
        type Word = Option<&'static str>;
        let ends = |acked: bool, end: fn(tokio::sync::oneshot::Sender<Word>, &tokio::task::JoinHandle<Word>)| {
            let (requests, feed, _passed) = fed();
            let entry = requests.arrive(None, "77-1", &command("s", "ls"));
            if acked {
                assert_eq!(requests.acked("77-1", Place::Window), Changed::Yes);
            }
            assert_eq!((bodies(&requests), feed.waiting()), (1, usize::from(acked)));
            tauri::async_runtime::block_on(async {
                let (tell, told) = tokio::sync::oneshot::channel::<Word>();
                let (begin, began) = tokio::sync::oneshot::channel();
                let task = tokio::spawn(async move {
                    let _entry = entry;
                    let _ = begin.send(());
                    match told.await {
                        Ok(Some("panic")) => resume_unwind(Box::new(())),
                        Ok(word) => word,
                        Err(_gone) => None,
                    }
                });
                assert!(began.await.is_ok());
                end(tell, &task);
                let _ = task.await;
            });
            assert_eq!((bodies(&requests), payloads(&requests), feed.waiting(), counts(&requests).0), (0, 0, 0, 0));
        };
        ends(true, |tell, _| assert!(tell.send(Some("allow")).is_ok()));
        ends(true, |tell, _| assert!(tell.send(Some("deny")).is_ok()));
        ends(false, |tell, _| assert!(tell.send(Some("decline")).is_ok()));
        ends(true, |tell, _| assert!(tell.send(Some("decline")).is_ok()));
        // Never acknowledged: the wait ends without a word.
        ends(false, |tell, _| assert!(tell.send(None).is_ok()));
        // The sender is gone, as at the stop.
        ends(true, |tell, _| drop(tell));
        ends(true, |tell, _| assert!(tell.send(Some("panic")).is_ok()));
        ends(true, |_tell, task| task.abort());

        // The stop, before the wait begins.
        let (requests, _feed, _passed) = fed();
        drop(requests.arrive(None, "77-1", &command("s", "ls")));
        assert_eq!((bodies(&requests), payloads(&requests)), (0, 0));
    }

    #[test]
    fn a_decision_is_passed_on_once() {
        for word in ["allow", "deny"] {
            let (requests, feed, passed) = fed();
            let entry = listed(&requests, "77-1", &command("s", "ls"));
            assert_eq!(click(&feed, "r-1", word), DONE);
            assert_eq!(decisions(&passed), [("77-1".to_string(), word)]);
            // Still in the list, until its connection ends, and no more drawn.
            assert_eq!((counts(&requests), bodies(&requests), shown(&feed).2), ((1, 1, 1), 0, 0));
            for again in ["allow", "deny"] {
                assert_eq!(click(&feed, "r-1", again), NO_SUCH);
            }
            assert_eq!(passed.locked().len(), 1);
            drop(entry);
            assert_eq!((counts(&requests), bodies(&requests)), ((0, 0, 2), 0));
            assert_eq!(click(&feed, "r-1", word), NO_SUCH);
        }
    }

    #[test]
    fn two_clicks_at_once_are_one_answer() {
        for _ in 0..50 {
            let (requests, feed, passed) = fed();
            let _entry = listed(&requests, "77-1", &command("s", "ls"));
            let done = std::thread::scope(|scope| {
                let clicks: Vec<_> = (0..4).map(|_| scope.spawn(|| click(&feed, "r-1", "allow") == DONE)).collect();
                clicks.into_iter().filter_map(|click| click.join().ok()).filter(|done| *done).count()
            });
            assert_eq!((done, passed.locked().len()), (1, 1));
        }
    }

    #[test]
    fn always_is_passed_on_when_it_was_offered() {
        let (requests, feed, passed) = fed();
        let rules = json!([{ "type": "addRules", "behavior": "allow", "destination": "session", "rules": [{ "toolName": "Bash" }] }]);
        let mut offered = command("t", "two");
        offered["permission_suggestions"] = rules;
        let _entries = [listed(&requests, "77-1", &command("s", "one")), listed(&requests, "77-2", &offered)];
        assert_eq!(click(&feed, "r-1", "always"), NOT_OFFERED);
        assert_eq!((passed.locked().len(), bodies(&requests)), (0, 2));
        assert_eq!(click(&feed, "r-2", "always"), DONE);
        assert_eq!(decisions(&passed), [("77-2".to_string(), "always")]);
    }

    #[test]
    fn a_question_is_passed_on_as_the_island_does() {
        let (requests, feed, passed) = fed();
        let options = json!([{ "label": "A" }, { "label": "B" }, { "label": "C" }]);
        let questions = json!([
            { "question": "One?", "options": options },
            { "question": "Several?", "options": options, "multiSelect": true },
        ]);
        let payload = json!({ "session_id": "s", "tool_name": "AskUserQuestion", "tool_input": { "questions": questions } });
        let _entry = listed(&requests, "77-1", &payload);
        let answers = |one: &str| {
            parse_answer(&json!({ "kind": "answers", "answers": [
                { "question": "One?", "picked": [one] }, { "question": "Several?", "picked": ["A", "C"] },
            ] }))
        };
        for kind in ["allow", "deny", "always"] {
            assert_eq!(click(&feed, "r-1", kind), NOT_OFFERED);
        }
        assert_eq!(answers("D").map(|answer| feed.answer("r-1", &answer)), NOT_OFFERED);
        assert_eq!((passed.locked().len(), bodies(&requests)), (0, 1));
        assert_eq!(answers("B").map(|answer| feed.answer("r-1", &answer)), DONE);
        let said = passed.locked().pop().map(|(id, said)| match said {
            Said::Answers(answers) => (id, json!(answers)),
            Said::Decision(word) => (id, json!(word)),
        });
        assert_eq!(said, Some(("77-1".into(), json!({ "One?": "B", "Several?": ["A", "C"] }))));
        assert_eq!(answers("B").map(|answer| feed.answer("r-1", &answer)), NO_SUCH);
    }

    #[test]
    fn what_is_not_there_is_not_answered() {
        let (requests, feed, passed) = fed();
        let _unacked = requests.arrive(None, "77-1", &command("s", "one"));
        let gone = listed(&requests, "77-2", &command("s", "two"));
        drop(gone);
        let _there = listed(&requests, "77-3", &command("s", "three"));
        for id in ["r-1", "r-2", "r-99", "r-03", "77-3", "77-1", "r-77-3", "", "3"] {
            assert_eq!(click(&feed, id, "allow"), NO_SUCH, "{id}");
        }
        assert!(passed.locked().is_empty());
        assert_eq!(bodies(&requests), 2);
        assert_eq!(click(&feed, "r-3", "allow"), DONE);
    }

    #[test]
    fn a_text_goes_to_the_window_and_nowhere_else() {
        let (requests, feed, _passed) = fed();
        let _entry = listed(&requests, "77-1", &request("s", "", "Bash"));
        let pulled = serde_json::to_string(&Pull::new(1, 1, "en", Words::default(), feed.face())).unwrap_or_default();
        assert!(pulled.contains("MARKER-command") && pulled.contains("MARKER-folder") && !pulled.contains("77-1"), "{pulled}");
        // Not the keys that the island does not read either.
        assert!(!pulled.contains("MARKER-path") && !pulled.contains("MARKER-suggestion"), "{pulled}");
        let event = written(&requests).to_string();
        assert!(!event.contains("MARKER") && !event.contains("77-1"), "{event}");
        let debug = requests.0.bodies.with(|bodies| bodies.values().map(|body| format!("{body:?}")).collect::<String>());
        assert!(!debug.is_empty() && !debug.contains("MARKER") && !debug.contains("77-1"), "{debug}");
        let face = format!("{:?}", feed.face());
        assert!(!face.contains("MARKER") && !face.contains("77-1"), "{face}");
        let mut lines = Vec::new();
        let panicked = || -> Option<()> { resume_unwind(Box::new("MARKER-command")) };
        assert_eq!(guarded_with(panicked, |line| lines.push(line.to_string())), None);
        assert_eq!(lines, ["request mirror: a panic"]);
    }

    #[test]
    fn an_end_is_told_once_per_change_with_the_texts_lock_free() {
        let told = Arc::new(Mutex::new(Vec::new()));
        let tell = |requests: &Requests| -> Option<Tell> {
            let (told, inner) = (told.clone(), requests.0.clone());
            // What `publish` leads to: the window reads the list and the texts.
            Some(Box::new(move || told.locked().push((inner.with(|queue| queue.held()), inner.bodies.with(|bodies| bodies.len())))))
        };
        let (requests, _feed, _passed) = fed();
        let unlisted = requests.arrive(tell(&requests), "77-1", &command("s", "x"));
        let entry = requests.arrive(tell(&requests), "77-2", &command("s", "x"));
        assert_eq!(requests.acked("77-2", Place::Window), Changed::Yes);
        drop(unlisted);
        assert!(told.locked().is_empty());
        drop(entry);
        assert_eq!(*told.locked(), [(0, 0)]);
    }

    #[test]
    fn an_entry_leaves_after_either_lock_was_poisoned() {
        let poisons: [fn(&Inner); 2] = [
            |inner| inner.with(|_| resume_unwind(Box::new(()))),
            |inner| inner.bodies.with(|_| resume_unwind(Box::new(()))),
        ];
        for poison in poisons {
            // By a panic before, and by the one that drops it.
            for drops in [false, true] {
                let (requests, feed, _passed) = fed();
                let mut entry = listed(&requests, "77-1", &command("s", "ls"));
                let panicked = catch_unwind(AssertUnwindSafe(|| {
                    let _entry = entry.take_if(|_| drops);
                    poison(&requests.0);
                }));
                assert!(panicked.is_err());
                drop(entry);
                assert_eq!((counts(&requests), bodies(&requests), feed.waiting()), ((0, 0, 2), 0, 0));
            }
        }
    }
}
