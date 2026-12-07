// Where the decisions about a permission request meet the app. pipe.rs asks
// `admit` what becomes of a request, and where it goes, before it is shown, and
// `moot` about every other event before the island hears it; the island's page
// says that it listens (`island_ready`) and that a card is up
// (`approval_shown`); the request window's page that it drew one by pulling it
// (`shown_in_window`). A page load in the island's webview and a receipt that
// never came send what only the island holds to the terminal; the window that
// fails a request gives it to the island (`give_to_island`).
//
// Nothing here waits for a page: the acknowledgement is sent in the connection's
// own task (pipe.rs), and every decline is a `try_send`. A panic costs the
// decision, never the request: it declines. Nothing here can allow.
//
// The only timer is one per acknowledged request, for `SHOWN_WITHIN`; it ends
// with its receipt or its request. No lock is held over a send, and the
// receipts' lock is never held with the queue's.
//
// The log gets fixed words only: no id, tool, command or path.

use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

use super::answers::{Refused, Surface, Verb};
use super::answers_host::{self, Real};
use super::caller::Caller;
use super::decisions::{judge, Ending, Inputs, Place, Verdict, Why};
use super::request_window;
use super::requests_host::{self, Entry, Handed, Requests};
use super::sessions::{Agent, Key, SessionId};
use crate::island::WINDOW_LABEL;
use crate::lock::MutexExt;

/// How long the island's page has to say a card is up. A busy page on a slow
/// computer must not send good requests to the terminal.
pub const SHOWN_WITHIN: Duration = Duration::from_secs(3);
/// To the island only, with the relay's id, which the island already holds.
const ENDED: &str = "approval-ended";
/// What `peika_agent` says for Claude Code itself; the island has always sent
/// such a request to the terminal, so the kernel does too.
const NAMED_CLAUDE_CODE: &str = "claude-code";

/// The setting "Requests in their own window" (`requestsInWindow`), read without
/// a lock. Written at start-up and when the settings are saved (lib.rs); off,
/// every new request goes to the island's card.
static REQUESTS_IN_WINDOW: AtomicBool = AtomicBool::new(true);

pub fn set_requests_in_window(on: bool) {
    REQUESTS_IN_WINDOW.store(on, Ordering::Relaxed);
}

/// The window takes a request when the setting lets it, the window can be
/// relied on, and the request's text and payload are held whole.
fn window_holds(usable: bool, has_body: bool) -> bool {
    REQUESTS_IN_WINDOW.load(Ordering::Relaxed) && usable && has_body
}

/// The receipts that are waited for, by the relay's id.
#[derive(Default)]
struct Receipts(Mutex<HashMap<String, oneshot::Sender<()>>>);

impl Receipts {
    fn wait_for(&self, id: &str) -> oneshot::Receiver<()> {
        let (tx, rx) = oneshot::channel();
        self.0.locked().insert(id.to_string(), tx);
        rx
    }

    /// Whether it was still waited for. The wait ends with it.
    fn take(&self, id: &str) -> bool {
        self.0.locked().remove(id).is_some()
    }
}

#[derive(Default)]
pub struct Decisions {
    /// The island's page said it listens, and no page load nor a missed receipt
    /// has said otherwise since.
    ready: AtomicBool,
    receipts: Arc<Receipts>,
}

/// What the host does, so that a test can see it in order.
trait Acts {
    fn paused(&self) -> bool;
    /// Tells the island the request ended.
    fn ended(&self, id: &str);
    fn forget(&self, id: &str);
    /// Sends it to the terminal.
    fn decline(&self, id: &str);
    /// The event, as the island hears it.
    fn hook(&self, payload: Value);
    /// The island's card has `SHOWN_WITHIN` to come up.
    fn receipt(&self, id: &str);
    fn note(&self, line: &str);
}

struct Host<'a>(&'a AppHandle);

impl Acts for Host<'_> {
    fn paused(&self) -> bool {
        crate::integrations::PAUSED.load(Ordering::Relaxed)
    }

    fn ended(&self, id: &str) {
        let _ = self.0.emit_to(WINDOW_LABEL, ENDED, id);
    }

    fn forget(&self, id: &str) {
        crate::recap::forget_request(self.0, id);
    }

    fn decline(&self, id: &str) {
        if let Some(decisions) = self.0.try_state::<Decisions>() {
            decisions.receipts.take(id);
        }
        crate::pipe::decline(self.0, id);
    }

    fn hook(&self, payload: Value) {
        let _ = self.0.emit_to(WINDOW_LABEL, "hook", payload);
    }

    fn receipt(&self, id: &str) {
        await_receipt(self.0, id, Place::Island);
    }

    fn note(&self, line: &str) {
        crate::log::line(line);
    }
}

/// What becomes of a request, and where it goes, before it is shown. A failure
/// declines.
pub fn admit(app: &AppHandle, payload: &Value, entry: Option<&Entry>) -> Verdict {
    guarded(|| {
        let requests = app.try_state::<Requests>()?;
        let held = requests.held(entry);
        let ready = app.try_state::<Decisions>()?.ready.load(Ordering::Acquire);
        let paused = crate::integrations::PAUSED.load(Ordering::Relaxed);
        let holds = window_holds(request_window::usable(app), requests.has_body(entry));
        Some(judge(&inputs_of(payload, held, paused, ready, holds)))
    })
    .unwrap_or(Verdict::Decline(Why::NoPlace))
}

fn inputs_of(payload: &Value, held: usize, paused: bool, island_ready: bool, window_holds: bool) -> Inputs {
    let tag = text(payload, "peika_agent");
    Inputs {
        paused,
        agent: Agent::of(tag),
        named_claude_code: tag == Some(NAMED_CLAUDE_CODE),
        has_session: text(payload, "session_id").and_then(SessionId::new).is_some(),
        held,
        island_ready,
        window_holds,
    }
}

/// A request that is not shown: the terminal asks at once. The island still
/// hears the event of an agent it cannot answer for, of no session or past the
/// bound, marked `declined` and with no id, so it draws no card; paused or with
/// no page, nobody is told.
pub fn refuse(app: &AppHandle, id: &str, why: Why, payload: Value) {
    let _ = guarded(|| {
        refused(&Host(app), id, why, payload);
        Some(())
    });
}

fn refused(acts: &impl Acts, id: &str, why: Why, mut payload: Value) {
    acts.note(&format!("request declined: {}", why.word()));
    acts.decline(id);
    match why {
        Why::Agent | Why::NoSession | Why::Full => {
            payload["declined"] = json!(true);
            acts.hook(payload);
        }
        Why::Paused | Why::NoPlace | Why::Moot => (),
    }
}

/// An acknowledged request must be confirmed within `SHOWN_WITHIN` by the
/// surface it was given to: the island's card says so (`approval_shown`), the
/// window's page pulls it while the window is shown (`shown_in_window`). Called
/// before the acknowledgement, so that no receipt comes before it is waited for.
pub fn await_receipt(app: &AppHandle, id: &str, place: Place) {
    let Some(decisions) = app.try_state::<Decisions>() else { return };
    let (receipts, rx) = (decisions.receipts.clone(), decisions.receipts.wait_for(id));
    let (app, id) = (app.clone(), id.to_string());
    tauri::async_runtime::spawn(async move {
        if missed(&receipts, &id, rx, SHOWN_WITHIN).await {
            let _ = guarded(|| {
                match place {
                    Place::Island => missed_receipt(&Host(&app), &app.try_state::<Decisions>()?.ready, &id),
                    Place::Window => give_to_island(&app, std::slice::from_ref(&id)),
                }
                Some(())
            });
        }
    });
}

/// The window's page drew these, while the window was shown.
pub fn shown_in_window(app: &AppHandle, ids: &[String]) {
    let Some(decisions) = app.try_state::<Decisions>() else { return };
    for id in ids {
        decisions.receipts.take(id);
    }
}

/// The window failed these: its page is lost or silent, or it did not show them
/// in time. Each is taken from it (requests_host.rs, `hand_over`) and given to
/// the island's card at once, or to the terminal when the island cannot take
/// it. A panic costs the hand-over: the terminal asks.
pub fn give_to_island(app: &AppHandle, ids: &[String]) {
    let Some(decisions) = app.try_state::<Decisions>() else { return };
    let host = Host(app);
    for handed in requests_host::hand_over(app, ids) {
        let id = handed.id.clone();
        let given = guarded(|| {
            handed_over(&host, &decisions.ready, handed);
            Some(())
        });
        if given.is_none() {
            host.decline(&id);
        }
    }
}

/// In this order: the line, then the card's receipt is waited for, then the
/// island hears the request again, marked; or the terminal asks at once.
fn handed_over(acts: &impl Acts, ready: &AtomicBool, handed: Handed) {
    let Handed { id, public, payload } = handed;
    acts.note("request window: given to the island");
    match payload.filter(|_| ready.load(Ordering::Acquire)) {
        Some(mut payload) => {
            payload["request_id"] = json!(id);
            payload["public_id"] = json!(public);
            payload["place"] = json!(Place::Island.word());
            payload["handed_over"] = json!(true);
            acts.receipt(&id);
            acts.hook(payload);
        }
        None => withdraw(acts, &[id], Why::NoPlace),
    }
}

/// Whether the time ran out with the receipt still waited for: not when it came,
/// nor when the request ended first.
async fn missed(receipts: &Receipts, id: &str, rx: oneshot::Receiver<()>, within: Duration) -> bool {
    match tokio::time::timeout(within, rx).await {
        Ok(_came_or_ended) => false,
        Err(_elapsed) => receipts.take(id),
    }
}

/// The page did not draw it: the terminal asks, and the next request goes there
/// at once until the page says it listens again. Paused, the page drew nothing
/// on purpose.
fn missed_receipt(acts: &impl Acts, ready: &AtomicBool, id: &str) {
    withdraw(acts, &[id.to_string()], Why::NoPlace);
    if !acts.paused() {
        ready.store(false, Ordering::Release);
    }
}

/// A request left, by any road: its receipt is not waited for, and the island
/// takes its card down. Called for a listed request only (`Entry::drop`).
pub fn ended(app: &AppHandle, id: &str) {
    if let Some(decisions) = app.try_state::<Decisions>() {
        decisions.receipts.take(id);
    }
    Host(app).ended(id);
}

/// A later event of a session: what it makes moot is taken down, then declined,
/// before the island hears the event. Not while paused.
pub fn moot(app: &AppHandle, payload: &Value) {
    let _ = guarded(|| {
        let requests = app.try_state::<Requests>()?;
        let host = Host(app);
        let ids = mooted(&requests, host.paused(), payload);
        withdraw(&host, &ids, Why::Moot);
        Some(())
    });
}

fn mooted(requests: &Requests, paused: bool, payload: &Value) -> Vec<String> {
    if paused {
        return Vec::new();
    }
    let Some(ending) = Ending::of(payload) else { return Vec::new() };
    let Some(session) = text(payload, "session_id").and_then(SessionId::new) else { return Vec::new() };
    let key = Key::new(Agent::of(text(payload, "peika_agent")), session);
    requests.withdraw_moot(&key, &ending)
}

/// The island's page starts loading: whatever card it had is gone with it.
pub fn page_started(app: &AppHandle) {
    let _ = guarded(|| {
        let (requests, decisions) = (app.try_state::<Requests>()?, app.try_state::<Decisions>()?);
        page_load(&Host(app), &decisions.ready, &requests);
        Some(())
    });
}

/// What the window was given, it can still answer.
fn page_load(acts: &impl Acts, ready: &AtomicBool, requests: &Requests) {
    ready.store(false, Ordering::Release);
    withdraw(acts, &requests.withdraw_island(), Why::NoPlace);
}

/// In this order, each: the card goes, the recap forgets, the terminal asks.
fn withdraw(acts: &impl Acts, ids: &[String], why: Why) {
    for id in ids {
        acts.ended(id);
        acts.forget(id);
        acts.decline(id);
        acts.note(&format!("request declined: {}", why.word()));
    }
}

fn text<'a>(payload: &'a Value, key: &str) -> Option<&'a str> {
    payload.get(key).and_then(Value::as_str)
}

/// A panic here costs the decision. What it said is not written.
fn guarded<T>(work: impl FnOnce() -> Option<T>) -> Option<T> {
    catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|_said| {
        let _ = catch_unwind(|| crate::log::line("request decisions: a panic"));
        None
    })
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// The island's page listens for requests.
#[tauri::command]
pub fn island_ready(caller: Caller, app: AppHandle, decisions: tauri::State<Decisions>) -> Result<(), &'static str> {
    answers_host::allowed(&Real(app), Surface::of(&caller), Verb::Ready).map_err(Refused::words)?;
    decisions.ready.store(true, Ordering::Release);
    Ok(())
}

/// The island's page has the request's card up, or queued behind the card.
#[tauri::command]
pub fn approval_shown(caller: Caller, app: AppHandle, decisions: tauri::State<Decisions>, request_id: String) -> Result<(), &'static str> {
    answers_host::allowed(&Real(app), Surface::of(&caller), Verb::Shown).map_err(Refused::words)?;
    decisions.receipts.take(&request_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use super::*;
    use crate::kernel::requests_host::Tell;
    use crate::kernel::sessions::Changed;

    const MARKER: &str = "MARKER";

    #[derive(Default)]
    struct Fake {
        paused: Cell<bool>,
        did: RefCell<Vec<String>>,
    }

    impl Fake {
        fn did(&self, what: String) {
            self.did.borrow_mut().push(what);
        }

        fn take(&self) -> Vec<String> {
            self.did.take()
        }
    }

    impl Acts for Fake {
        fn paused(&self) -> bool {
            self.paused.get()
        }
        fn ended(&self, id: &str) {
            self.did(format!("ended {id}"));
        }
        fn forget(&self, id: &str) {
            self.did(format!("forget {id}"));
        }
        fn decline(&self, id: &str) {
            self.did(format!("decline {id}"));
        }
        fn hook(&self, payload: Value) {
            self.did(format!("hook {payload}"));
        }
        fn receipt(&self, id: &str) {
            self.did(format!("receipt {id}"));
        }
        fn note(&self, line: &str) {
            self.did(format!("note {line}"));
        }
    }

    fn request(session: &str, tool: &str) -> Value {
        json!({ "hook_event_name": "PermissionRequest", "session_id": session, "tool_name": tool, "tool_input": { "command": MARKER } })
    }

    /// Requests that arrived and were acknowledged, with their entries.
    fn listed(requests: &Requests, asked: &[(&str, &str)]) -> Vec<Entry> {
        asked
            .iter()
            .map(|(id, session)| {
                let entry = requests.arrive(None::<Tell>, id, &request(session, "Bash")).unwrap_or_else(|| unreachable!("held"));
                assert_eq!(requests.acked(id, Place::Island), Changed::Yes);
                entry
            })
            .collect()
    }

    fn event(name: &str, session: &str) -> Value {
        json!({ "hook_event_name": name, "session_id": session, "tool_name": "Bash", "tool_input": { "command": MARKER } })
    }

    #[test]
    fn a_moot_request_goes_from_the_card_before_it_is_declined_and_only_once() {
        let (requests, fake) = (Requests::default(), Fake::default());
        let _entries = listed(&requests, &[("1-1", "s"), ("1-2", "t"), ("1-3", "s")]);
        for name in ["Stop", "PostToolUse"] {
            let ids = mooted(&requests, false, &event(name, "s"));
            withdraw(&fake, &ids, Why::Moot);
        }
        let once = |id: &str| [format!("ended {id}"), format!("forget {id}"), format!("decline {id}"), "note request declined: moot".into()];
        assert_eq!(fake.take(), [once("1-1"), once("1-3")].concat());
        assert!(mooted(&requests, false, &event("Stop", "s")).is_empty(), "never twice");
    }

    #[test]
    fn nothing_is_moot_while_paused_or_for_another_session_or_agent() {
        let requests = Requests::default();
        let _entries = listed(&requests, &[("1-1", "s")]);
        assert!(mooted(&requests, true, &event("Stop", "s")).is_empty(), "paused");
        assert!(mooted(&requests, false, &event("Stop", "t")).is_empty(), "another session");
        let mut codex = event("Stop", "s");
        codex["peika_agent"] = json!("codex");
        assert!(mooted(&requests, false, &codex).is_empty(), "another agent");
        assert!(mooted(&requests, false, &event("PreToolUse", "s")).is_empty(), "an event that ends nothing");
        assert!(mooted(&requests, false, &json!({ "hook_event_name": "Stop" })).is_empty(), "no session");
        assert_eq!(mooted(&requests, false, &event("Stop", "s")), ["1-1"]);
    }

    const ISLAND: Verdict = Verdict::Ack(Place::Island);
    const WINDOW: Verdict = Verdict::Ack(Place::Window);

    #[test]
    fn the_inputs_are_read_from_the_request_and_the_switch() {
        let payload = request("s", "Bash");
        assert_eq!(judge(&inputs_of(&payload, 1, true, true, false)), Verdict::Decline(Why::Paused));
        assert_eq!(judge(&inputs_of(&payload, 1, true, true, true)), Verdict::Decline(Why::Paused));
        assert_eq!(judge(&inputs_of(&payload, 1, false, true, false)), ISLAND);
        assert_eq!(judge(&inputs_of(&payload, 1, false, false, false)), Verdict::Decline(Why::NoPlace));
        assert_eq!(judge(&inputs_of(&payload, 1, false, false, true)), WINDOW);
        assert_eq!(judge(&inputs_of(&payload, 1, false, true, true)), WINDOW);
        assert_eq!(judge(&inputs_of(&payload, 6, false, true, false)), Verdict::Decline(Why::Full));
        for session in [json!(null), json!(""), json!("unknown"), json!(7), json!("a b")] {
            let mut payload = payload.clone();
            payload["session_id"] = session.clone();
            assert_eq!(judge(&inputs_of(&payload, 1, false, true, false)), Verdict::Decline(Why::NoSession), "{session}");
        }
        for (tag, verdict) in [
            ("claude-code", Verdict::Decline(Why::Agent)),
            ("gemini", Verdict::Decline(Why::Agent)),
            ("codex", ISLAND),
            ("claude", ISLAND),
        ] {
            let mut payload = payload.clone();
            payload["peika_agent"] = json!(tag);
            assert_eq!(judge(&inputs_of(&payload, 1, false, true, false)), verdict, "{tag}");
        }
    }

    #[test]
    fn a_request_with_no_entry_cannot_be_held() {
        let requests = Requests::default();
        assert!(requests.held(None) > crate::kernel::requests::MAX_ASKED);
    }

    #[test]
    fn a_refused_request_goes_to_the_terminal_and_the_island_hears_only_some() {
        for why in [Why::Paused, Why::Agent, Why::NoSession, Why::Full, Why::NoPlace] {
            let fake = Fake::default();
            refused(&fake, "1-MARKER", why, request("s", MARKER));
            let did = fake.take();
            assert_eq!(did[..2], [format!("note request declined: {}", why.word()), "decline 1-MARKER".to_string()], "{why:?}");
            let heard = matches!(why, Why::Agent | Why::NoSession | Why::Full);
            assert_eq!(did.len(), if heard { 3 } else { 2 }, "{why:?}");
            if heard {
                assert!(did[2].contains(r#""declined":true"#) && !did[2].contains("request_id"), "{why:?}");
            }
            assert!(!did[0].contains(MARKER));
        }
    }

    /// The only test that reads the setting's atomic: no other may write it.
    #[test]
    fn the_setting_off_puts_a_request_the_window_could_hold_on_the_island() {
        let payload = request("s", "Bash");
        assert!(window_holds(true, true), "on by default");
        assert_eq!(judge(&inputs_of(&payload, 1, false, true, window_holds(true, true))), WINDOW);
        set_requests_in_window(false);
        let off = window_holds(true, true);
        set_requests_in_window(true);
        assert!(!off);
        assert_eq!(judge(&inputs_of(&payload, 1, false, true, off)), ISLAND);
        assert_eq!(judge(&inputs_of(&payload, 1, false, false, off)), Verdict::Decline(Why::NoPlace));
        for (usable, has_body) in [(false, true), (true, false), (false, false)] {
            assert!(!window_holds(usable, has_body), "{usable} {has_body}");
        }
    }

    #[test]
    fn a_page_load_sends_what_only_the_island_holds_to_the_terminal() {
        let (requests, fake, ready) = (Requests::default(), Fake::default(), AtomicBool::new(true));
        let _entries = listed(&requests, &[("1-1", "s")]);
        let _window = requests.arrive(None::<Tell>, "1-2", &request("t", "Bash"));
        assert_eq!(requests.acked("1-2", Place::Window), Changed::Yes);
        page_load(&fake, &ready, &requests);
        assert!(!ready.load(Ordering::Acquire));
        assert_eq!(fake.take(), ["ended 1-1", "forget 1-1", "decline 1-1", "note request declined: no place"], "the window's is left to it");
        ready.store(true, Ordering::Release);
        page_load(&fake, &ready, &requests);
        assert!(fake.take().is_empty(), "once");
    }

    fn handed(id: &str, payload: Option<Value>) -> Handed {
        Handed { id: id.to_string(), public: Some("r-1".to_string()), payload }
    }

    #[test]
    fn a_request_the_window_failed_is_given_to_the_island_with_its_receipt() {
        let (fake, ready) = (Fake::default(), AtomicBool::new(true));
        handed_over(&fake, &ready, handed("1-1", Some(request("s", "Bash"))));
        let did = fake.take();
        assert_eq!(did[..2], ["note request window: given to the island", "receipt 1-1"]);
        assert_eq!(did.len(), 3);
        let heard: Value = serde_json::from_str(did[2].trim_start_matches("hook ")).unwrap_or_default();
        assert_eq!(
            (&heard["request_id"], &heard["public_id"], &heard["place"], &heard["handed_over"]),
            (&json!("1-1"), &json!("r-1"), &json!("island"), &json!(true))
        );
        assert_eq!(heard["tool_input"]["command"], json!(MARKER), "the card is drawn from it");
    }

    #[test]
    fn a_request_the_window_failed_goes_to_the_terminal_when_the_island_cannot_take_it() {
        let (fake, ready) = (Fake::default(), AtomicBool::new(false));
        handed_over(&fake, &ready, handed("1-1", Some(request("s", "Bash"))));
        let declined = ["ended 1-1", "forget 1-1", "decline 1-1", "note request declined: no place"];
        assert_eq!(fake.take(), [&["note request window: given to the island"][..], &declined[..]].concat());
        // Nor without its payload.
        ready.store(true, Ordering::Release);
        handed_over(&fake, &ready, handed("1-1", None));
        assert_eq!(fake.take(), [&["note request window: given to the island"][..], &declined[..]].concat());
        // The line says nothing of the request.
        handed_over(&fake, &ready, handed("1-MARKER", Some(request("s", MARKER))));
        assert!(!fake.take()[0].contains(MARKER));
    }

    fn block_on<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap_or_else(|_| unreachable!("a runtime")).block_on(f)
    }

    #[test]
    fn the_receipt_is_waited_for_three_seconds() {
        assert_eq!(SHOWN_WITHIN, Duration::from_secs(3));
    }

    #[test]
    fn a_missed_receipt_declines_and_the_page_is_no_place_until_it_listens_again() {
        let receipts = Receipts::default();
        let rx = receipts.wait_for("1-1");
        assert!(block_on(missed(&receipts, "1-1", rx, Duration::from_millis(30))));
        let (fake, ready) = (Fake::default(), AtomicBool::new(true));
        missed_receipt(&fake, &ready, "1-1");
        assert_eq!(fake.take(), ["ended 1-1", "forget 1-1", "decline 1-1", "note request declined: no place"]);
        assert!(!ready.load(Ordering::Acquire));

        fake.paused.set(true);
        ready.store(true, Ordering::Release);
        missed_receipt(&fake, &ready, "1-2");
        assert!(ready.load(Ordering::Acquire), "paused, the page drew nothing on purpose");
    }

    /// `approval_shown`, and `ended` for a request that left, both take it.
    #[test]
    fn a_receipt_or_the_end_of_the_request_ends_the_wait_at_once() {
        let receipts = Arc::new(Receipts::default());
        let rx = receipts.wait_for("1-1");
        let started = std::time::Instant::now();
        let waiting = receipts.clone();
        let missed = block_on(async move {
            let wait = tokio::spawn(async move { missed(&waiting, "1-1", rx, Duration::from_secs(30)).await });
            tokio::task::yield_now().await;
            assert!(receipts.take("1-1"));
            assert!(!receipts.take("1-1"), "once");
            let missed = wait.await.unwrap_or_else(|_| unreachable!("no panic"));
            assert!(receipts.0.locked().is_empty(), "nothing is left");
            missed
        });
        assert!(!missed);
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
