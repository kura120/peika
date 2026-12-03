// Where the decisions about a permission request meet the app. pipe.rs asks
// `admit` what becomes of a request before it is shown, and `moot` about every
// other event before the island hears it; the island's page says that it listens
// (`island_ready`) and that a card is up (`approval_shown`); a page load in the
// island's webview and a receipt that never came send what only the island holds
// to the terminal.
//
// Nothing here waits for a page: the acknowledgement is sent in the connection's
// own task (pipe.rs), and every decline is a `try_send`. A panic costs the
// decision, never the request: it declines. Nothing here can allow.
//
// The only timer is one per request that only the island draws, for
// `SHOWN_WITHIN`; it ends with its receipt or its request. No lock is held over
// a send, and the receipts' lock is never held with the queue's.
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
use super::decisions::{judge, Ending, Inputs, Verdict, Why};
use super::request_window;
use super::requests_host::{Entry, Requests};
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

    fn note(&self, line: &str) {
        crate::log::line(line);
    }
}

/// What becomes of a request, before it is shown. A failure declines.
pub fn admit(app: &AppHandle, payload: &Value, entry: Option<&Entry>) -> Verdict {
    guarded(|| {
        let held = app.try_state::<Requests>()?.held(entry);
        let ready = app.try_state::<Decisions>()?.ready.load(Ordering::Acquire);
        let paused = crate::integrations::PAUSED.load(Ordering::Relaxed);
        Some(judge(&inputs_of(payload, held, paused, ready, request_window::draws(app))))
    })
    .unwrap_or(Verdict::Decline(Why::NoPlace))
}

fn inputs_of(payload: &Value, held: usize, paused: bool, island_ready: bool, window_draws: bool) -> Inputs {
    let tag = text(payload, "peika_agent");
    Inputs {
        paused,
        agent: Agent::of(tag),
        named_claude_code: tag == Some(NAMED_CLAUDE_CODE),
        has_session: text(payload, "session_id").and_then(SessionId::new).is_some(),
        held,
        island_ready,
        window_draws,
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

/// An acknowledged request that only the island draws must be confirmed within
/// `SHOWN_WITHIN`; one the window draws needs no receipt.
pub fn await_receipt(app: &AppHandle, id: &str) {
    if request_window::draws(app) {
        return;
    }
    let Some(decisions) = app.try_state::<Decisions>() else { return };
    let (receipts, rx) = (decisions.receipts.clone(), decisions.receipts.wait_for(id));
    let (app, id) = (app.clone(), id.to_string());
    tauri::async_runtime::spawn(async move {
        if missed(&receipts, &id, rx, SHOWN_WITHIN).await {
            let _ = guarded(|| {
                let decisions = app.try_state::<Decisions>()?;
                missed_receipt(&Host(&app), &decisions.ready, &id);
                Some(())
            });
        }
    });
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
        page_load(&Host(app), &decisions.ready, &requests, request_window::draws(app));
        Some(())
    });
}

/// When the window draws, it can still answer what waits.
fn page_load(acts: &impl Acts, ready: &AtomicBool, requests: &Requests, window_draws: bool) {
    ready.store(false, Ordering::Release);
    if !window_draws {
        withdraw(acts, &requests.withdraw_all(), Why::NoPlace);
    }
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
                assert_eq!(requests.acked(id), Changed::Yes);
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

    #[test]
    fn the_inputs_are_read_from_the_request_and_the_switch() {
        let payload = request("s", "Bash");
        assert_eq!(judge(&inputs_of(&payload, 1, true, true, false)), Verdict::Decline(Why::Paused));
        assert_eq!(judge(&inputs_of(&payload, 1, false, true, false)), Verdict::Ack);
        assert_eq!(judge(&inputs_of(&payload, 1, false, false, false)), Verdict::Decline(Why::NoPlace));
        assert_eq!(judge(&inputs_of(&payload, 1, false, false, true)), Verdict::Ack);
        assert_eq!(judge(&inputs_of(&payload, 6, false, true, false)), Verdict::Decline(Why::Full));
        for session in [json!(null), json!(""), json!("unknown"), json!(7), json!("a b")] {
            let mut payload = payload.clone();
            payload["session_id"] = session.clone();
            assert_eq!(judge(&inputs_of(&payload, 1, false, true, false)), Verdict::Decline(Why::NoSession), "{session}");
        }
        for (tag, verdict) in [
            ("claude-code", Verdict::Decline(Why::Agent)),
            ("gemini", Verdict::Decline(Why::Agent)),
            ("codex", Verdict::Ack),
            ("claude", Verdict::Ack),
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

    #[test]
    fn a_page_load_sends_what_only_the_island_holds_to_the_terminal() {
        let (requests, fake, ready) = (Requests::default(), Fake::default(), AtomicBool::new(true));
        let _entries = listed(&requests, &[("1-1", "s")]);
        page_load(&fake, &ready, &requests, true);
        assert!(!ready.load(Ordering::Acquire));
        assert!(fake.take().is_empty(), "the window draws it and can still answer");
        ready.store(true, Ordering::Release);
        page_load(&fake, &ready, &requests, false);
        assert!(!ready.load(Ordering::Acquire));
        assert_eq!(fake.take(), ["ended 1-1", "forget 1-1", "decline 1-1", "note request declined: no place"]);
        page_load(&fake, &ready, &requests, false);
        assert!(fake.take().is_empty(), "once");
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
