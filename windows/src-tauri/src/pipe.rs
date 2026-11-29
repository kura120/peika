// Relay server for peika-hook.
//
// Windows: the named pipe `\\.\pipe\peika-<sid>`, one instance per connection.
// Linux: the Unix socket `$XDG_RUNTIME_DIR/peika.sock`. Every hook event is
// forwarded to the island as a `hook` event. `PermissionRequest` is the only one
// that keeps its connection open: it waits for the island's decision and writes
// it back on the same connection, which is how approving from the island works.
//
// One other kind of line comes in: `{"peika_mcp":…}`, from the relay's MCP
// mode during a voice turn put to the cloud model. It is answered here by
// voice/mcp.rs and is never a hook event.
//
// Claude Code is never blocked by us. Three things guarantee it:
//   * peika-hook gives the connection 300 ms and exits cleanly if we are closed;
//   * we only wait for a human once the island has *confirmed* it has the
//     request — on the card, or queued behind it — so a paused island or a webview that is not listening costs a few
//     hundred milliseconds, not two minutes;
//   * whatever happens we drop the connection after the decision timeout, and
//     the terminal takes over.
//
// What we write back is the bare word `allow` or `deny` — or, when the request
// was Claude Code asking a question, `{"answers":{…}}` with what was picked on
// the island. Turning either into the documented hookSpecificOutput JSON is
// peika-hook's job, so the wire format Claude Code expects lives in exactly
// one place.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
#[cfg(windows)]
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
use tokio::sync::mpsc;

use crate::island::WINDOW_LABEL;
use crate::lock::MutexExt;
use crate::log;
use crate::session_window;

/// Slightly under peika-hook's own 110 s wait, so we always answer first.
const DECISION_TIMEOUT: Duration = Duration::from_secs(108);
/// How long the island gets to say "the card is up". This is the whole of B4:
/// without it, an island that is paused, hidden behind a crashed webview or
/// simply not listening would leave Claude Code staring at a prompt nobody can
/// see for nearly two minutes.
const ACK_TIMEOUT: Duration = Duration::from_millis(800);
const MAX_PAYLOAD: usize = 1 << 20;
/// How long the relay's MCP mode gets to read its answer and hang up.
const HANG_UP: Duration = Duration::from_secs(2);

/// What the island can say about a permission request.
pub enum Reply {
    /// The request is on the card, or queued behind it, and a human can act on it.
    Ack,
    /// A human clicked: `allow` or `deny`.
    Decision(String),
    /// Nobody will act on it — paused, the queue is full, or it went moot.
    Decline,
}

/// Permission requests the island has been told about.
#[derive(Default)]
pub struct Pending(Mutex<HashMap<String, mpsc::Sender<Reply>>>);

impl Pending {
    /// Waits for what the island says about `id`, for as long as the first of
    /// the two is held.
    fn wait_for(&self, id: String) -> (Waiting<'_>, mpsc::Receiver<Reply>) {
        let (tx, rx) = mpsc::channel(4);
        self.0.locked().insert(id.clone(), tx);
        (Waiting { pending: self, id }, rx)
    }
}

/// A request's entry in `Pending`, taken out however its connection ends, a
/// panic included. It answers nothing: without a decision the relay is released
/// and Claude Code asks in the terminal.
struct Waiting<'a> {
    pending: &'a Pending,
    id: String,
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.pending.0.locked().remove(&self.id);
    }
}

static COUNTER: AtomicU64 = AtomicU64::new(1);

/// `\\.\pipe\peika-<sid>` — must match peika-hook's `pipe_path()` exactly.
#[cfg(windows)]
pub fn pipe_name() -> String {
    let key = crate::platform::current_user_sid()
        .unwrap_or_else(|| std::env::var("USERNAME").unwrap_or_else(|_| "user".into()));
    format!(r"\\.\pipe\peika-{key}")
}

#[cfg(windows)]
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let name = pipe_name();
        // first_pipe_instance also means we refuse to join a pipe somebody else
        // already owns under our name, rather than serving on top of it.
        let mut server = match ServerOptions::new().first_pipe_instance(true).create(&name) {
            Ok(s) => s,
            Err(err) => {
                log::line(format!("cannot open the relay pipe: {err}"));
                return;
            }
        };
        loop {
            if server.connect().await.is_err() {
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            }
            // Hand the connected instance to a task and listen on a fresh one.
            let next = match ServerOptions::new().create(&name) {
                Ok(s) => s,
                Err(err) => {
                    log::line(format!("cannot reopen the relay pipe: {err}"));
                    return;
                }
            };
            let connected = std::mem::replace(&mut server, next);
            let app = app.clone();
            tauri::async_runtime::spawn(async move { handle(app, connected).await });
        }
    });
}

#[cfg(target_os = "linux")]
pub fn start(app: AppHandle) {
    use std::os::unix::fs::PermissionsExt;
    use tokio::net::UnixListener;

    tauri::async_runtime::spawn(async move {
        let Some(path) = crate::platform::relay_socket_path() else {
            log::line("no private runtime directory ($XDG_RUNTIME_DIR) — Claude Code hooks are inactive");
            return;
        };
        // A socket file left behind by a crash answers nothing and can go. One
        // that answers belongs to a Peika that is still running: like
        // first_pipe_instance on Windows, we refuse to serve on top of it.
        if path.exists() {
            if std::os::unix::net::UnixStream::connect(&path).is_ok() {
                log::line("another Peika already serves the relay socket");
                return;
            }
            let _ = std::fs::remove_file(&path);
        }
        let listener = match UnixListener::bind(&path) {
            Ok(l) => l,
            Err(err) => {
                log::line(format!("cannot open the relay socket: {err}"));
                return;
            }
        };
        // The runtime directory is already 0700; this is belt and braces.
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        let uid = unsafe { libc::getuid() };
        loop {
            let stream = match listener.accept().await {
                Ok((stream, _)) => stream,
                Err(_) => {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    continue;
                }
            };
            // Only the relay run by our own user may drive the island.
            if !matches!(stream.peer_cred(), Ok(c) if c.uid() == uid) {
                log::line("refused a relay connection from another user");
                continue;
            }
            let app = app.clone();
            tauri::async_runtime::spawn(async move { handle(app, stream).await });
        }
    });
}

/// One accepted relay connection, whatever carries it.
trait Relay: AsyncRead + AsyncWrite + Unpin {
    /// Ends the conversation once everything has been written.
    fn finish(&mut self) {}
    /// The relay process on the other end, where the OS says.
    fn client_pid(&self) -> Option<u32> {
        None
    }
}

#[cfg(windows)]
impl Relay for NamedPipeServer {
    fn finish(&mut self) {
        let _ = self.disconnect();
    }
    fn client_pid(&self) -> Option<u32> {
        use std::os::windows::io::AsRawHandle;
        crate::platform::pipe_client_pid(self.as_raw_handle())
    }
}

/// Dropping the stream closes it; the relay reads up to our newline first.
#[cfg(target_os = "linux")]
impl Relay for tokio::net::UnixStream {
    /// SO_PEERCRED: the process that connected, as the kernel saw it.
    fn client_pid(&self) -> Option<u32> {
        let pid = self.peer_cred().ok()?.pid()?;
        u32::try_from(pid).ok().filter(|pid| *pid > 1)
    }
}

async fn handle(app: AppHandle, mut pipe: impl Relay) {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        match pipe.read(&mut chunk).await {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.contains(&b'\n') || buf.len() > MAX_PAYLOAD {
                    break;
                }
            }
            Err(_) => return,
        }
    }
    let line = match buf.iter().position(|b| *b == b'\n') {
        Some(i) => &buf[..i],
        None => &buf[..],
    };
    let Ok(mut payload) = serde_json::from_slice::<Value>(line) else { return };
    if !payload.is_object() {
        return;
    }

    // Not a hook event: the relay in its MCP mode, carrying a message of the
    // voice turn's cloud model (voice/mcp.rs). It is answered on this
    // connection and goes nowhere else — not to the island as a hook, not to
    // the recap, not to the log.
    if let Some(asked) = payload.get(crate::voice::mcp::PIPE_KEY) {
        let reply = crate::voice::mcp::over_pipe(&app, asked).await;
        let _ = pipe.write_all(format!("{reply}\n").as_bytes()).await;
        let _ = pipe.flush().await;
        // The relay hangs up once it has read the line: closing first could
        // take the answer away from under it.
        let _ = tokio::time::timeout(HANG_UP, pipe.read(&mut chunk)).await;
        pipe.finish();
        return;
    }

    let event = payload
        .get("hook_event_name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();

    note_session_window(&pipe, &payload, &event);
    // Counts for the weekly recap — never the command, path or prompt itself.
    crate::recap::observe(&app, &payload);

    if event != "PermissionRequest" {
        // The status line relay calls in with every Claude Code update: not log-worthy.
        if event != "StatusLine" {
            log::line(format!("hook {event}"));
        }
        let _ = app.emit_to(WINDOW_LABEL, "hook", payload);
        pipe.finish();
        return;
    }

    let id = format!("{}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed));
    let (waiting, mut rx) = app.state::<Pending>().inner().wait_for(id.clone());
    crate::recap::note_request(&app, &id, &payload);
    payload["request_id"] = json!(id);
    log::line(format!("hook PermissionRequest id={id}"));
    let _ = app.emit_to(WINDOW_LABEL, "hook", payload);

    let decision = wait_for_decision(&id, &mut rx).await;
    drop(waiting);

    // No decision: say nothing at all. peika-hook then writes nothing to stdout
    // and Claude Code asks in the terminal, exactly as if Peika were closed.
    if let Some(d) = decision {
        let _ = pipe.write_all(format!("{d}\n").as_bytes()).await;
        let _ = pipe.flush().await;
    }
    pipe.finish();
}

/// Finds, once per session, the window it runs in — see session_window.rs.
///
/// Only while the session is unknown, so the process snapshot is not taken on
/// every event. The relay must still be running for its parents to be found:
/// a permission request always is (it waits for us), a quick event may already
/// have exited, and then a later event of the session tries again.
fn note_session_window(pipe: &impl Relay, payload: &Value, event: &str) {
    let Some(session) = payload.get("session_id").and_then(Value::as_str) else { return };
    if event == "SessionEnd" {
        session_window::forget(session);
        return;
    }
    if session_window::known(session) {
        return;
    }
    let Some(relay) = pipe.client_pid() else { return };
    let ancestors = crate::platform::process_ancestors(relay);
    // No ancestors: the relay was already gone, so try again next time. Some,
    // but none with a window (a classic console): settled, VS Code it is.
    if !ancestors.is_empty() {
        session_window::remember(session, crate::platform::window_owners(&ancestors));
    }
}

/// Two waits: a short one for "the card is up", then the long one for a human.
async fn wait_for_decision(id: &str, rx: &mut mpsc::Receiver<Reply>) -> Option<String> {
    match tokio::time::timeout(ACK_TIMEOUT, rx.recv()).await {
        Ok(Some(Reply::Ack)) => {}
        // A click that beats the ack is still a click.
        Ok(Some(Reply::Decision(d))) => {
            log::line(format!("hook id={id} answered {}", loggable(&d)));
            return Some(d);
        }
        Ok(Some(Reply::Decline)) => {
            log::line(format!("hook id={id} not shown — terminal takes over"));
            return None;
        }
        Ok(None) => return None,
        Err(_) => {
            log::line(format!("hook id={id} island never acknowledged — terminal takes over"));
            return None;
        }
    }

    match tokio::time::timeout(DECISION_TIMEOUT, rx.recv()).await {
        Ok(Some(Reply::Decision(d))) => {
            log::line(format!("hook id={id} answered {}", loggable(&d)));
            Some(d)
        }
        Ok(Some(Reply::Decline)) => {
            log::line(format!("hook id={id} released without a decision"));
            None
        }
        _ => {
            log::line(format!("hook id={id} timed out — terminal takes over"));
            None
        }
    }
}

/// The log says a question was answered, never with what.
fn loggable(decision: &str) -> &str {
    if decision.starts_with('{') { "a question" } else { decision }
}

fn send(app: &AppHandle, request_id: &str, reply: Reply, keep: bool) {
    send_with(&app.state::<Pending>(), request_id, reply, keep, |line| log::line(line));
}

fn send_with(pending: &Pending, request_id: &str, reply: Reply, keep: bool, note: impl FnOnce(&str)) {
    let sender = {
        let mut map = pending.0.locked();
        if keep { map.get(request_id).cloned() } else { map.remove(request_id) }
    };
    let reached = match sender {
        // An entry whose connection is gone is no request any more.
        Some(tx) => !matches!(tx.try_send(reply), Err(mpsc::error::TrySendError::Closed(_))),
        None => false,
    };
    if !reached {
        note(&format!("reply for id={request_id} — no pending request"));
    }
}

/// The island has the request, on the card or queued; the long wait may begin.
/// Each request waits on its own task, with its own timeout.
pub fn acknowledge(app: &AppHandle, request_id: &str) {
    send(app, request_id, Reply::Ack, true);
}

/// Nobody will act on this one — paused, the queue is full, or it went moot.
pub fn decline(app: &AppHandle, request_id: &str) {
    log::line(format!("decline id={request_id}"));
    send(app, request_id, Reply::Decline, false);
}

/// Called by the island's Allow / Deny buttons. Only ever a bare word: turning
/// it into Claude Code's JSON is peika-hook's job.
pub fn answer(app: &AppHandle, request_id: &str, decision: &str) {
    let word = match decision {
        "allow" => "allow",
        // The relay turns it into an allow that Claude Code remembers (reply.rs),
        // or a plain allow where there is nothing to remember.
        "always" => "always",
        _ => "deny",
    };
    log::line(format!("decision id={request_id} {word}"));
    send(app, request_id, Reply::Decision(word.to_string()), false);
}

/// Called when an option is picked for a question Claude Code asked. `answers`
/// maps each question's text to the chosen label, which is the shape
/// AskUserQuestion takes them in.
pub fn answer_question(app: &AppHandle, request_id: &str, answers: &HashMap<String, serde_json::Value>) {
    log::line(format!("decision id={request_id} answered a question"));
    // One line: the relay reads up to the first newline.
    let line = json!({ "answers": answers }).to_string();
    send(app, request_id, Reply::Decision(line), false);
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;

    fn block_on<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread().build().unwrap().block_on(f)
    }

    /// What `send` would write in the log.
    fn sent(pending: &Pending, id: &str, reply: Reply, keep: bool) -> Vec<String> {
        let mut lines = Vec::new();
        send_with(pending, id, reply, keep, |line| lines.push(line.to_string()));
        lines
    }

    fn click() -> Reply {
        Reply::Decision("allow".into())
    }

    #[test]
    fn an_answer_reaches_the_request_that_waits() {
        let pending = Pending::default();
        let (waiting, mut rx) = pending.wait_for("1-1".into());
        assert!(sent(&pending, "1-1", Reply::Ack, true).is_empty());
        assert!(sent(&pending, "1-1", click(), false).is_empty());
        assert!(matches!(rx.try_recv(), Ok(Reply::Ack)));
        assert!(matches!(rx.try_recv(), Ok(Reply::Decision(d)) if d == "allow"));
        // Answered: a second click finds nothing.
        assert_eq!(sent(&pending, "1-1", click(), false), ["reply for id=1-1 — no pending request"]);
        drop(waiting);
        assert!(pending.0.locked().is_empty());
    }

    #[test]
    fn a_task_that_panics_while_it_waits_leaves_no_entry_and_no_answer() {
        let pending = Arc::new(Pending::default());
        let theirs = pending.clone();
        let heard = Arc::new(Mutex::new(false));
        let answered = heard.clone();
        block_on(async move {
            let task = tokio::spawn(async move {
                let (_waiting, mut rx) = theirs.wait_for("1-2".into());
                assert_eq!(theirs.0.locked().len(), 1);
                tokio::task::yield_now().await;
                // Nothing on the way out says anything to the request.
                *answered.locked() = rx.try_recv().is_ok();
                panic!("between the two");
            });
            assert!(task.await.unwrap_err().is_panic());
        });
        assert!(pending.0.locked().is_empty());
        assert!(!*heard.locked());
        for (reply, keep) in [(Reply::Ack, true), (click(), false), (Reply::Decline, false)] {
            assert_eq!(sent(&pending, "1-2", reply, keep), ["reply for id=1-2 — no pending request"]);
        }
    }

    #[test]
    fn the_next_request_goes_through_after_a_panic_with_the_map_held() {
        let pending = Arc::new(Pending::default());
        let theirs = pending.clone();
        let panicked = std::thread::spawn(move || {
            let (_waiting, _rx) = theirs.wait_for("1-3".into());
            let _map = theirs.0.locked();
            panic!("with the map held");
        });
        assert!(panicked.join().is_err());
        let (_waiting, mut rx) = pending.wait_for("1-4".into());
        assert_eq!(pending.0.locked().keys().collect::<Vec<_>>(), ["1-4"]);
        assert!(sent(&pending, "1-4", click(), false).is_empty());
        assert!(matches!(rx.try_recv(), Ok(Reply::Decision(_))));
    }

    #[test]
    fn an_entry_whose_receiver_is_gone_is_no_pending_request() {
        let pending = Pending::default();
        let (_waiting, rx) = pending.wait_for("1-5".into());
        drop(rx);
        let nobody = ["reply for id=1-5 — no pending request"];
        assert_eq!(sent(&pending, "1-5", Reply::Ack, true), nobody);
        assert_eq!(sent(&pending, "1-5", click(), false), nobody);
        assert_eq!(sent(&pending, "1-5", click(), false), nobody);
    }

    #[test]
    fn a_request_that_ends_without_an_answer_is_taken_out_alone() {
        let pending = Pending::default();
        let (first, _rx1) = pending.wait_for("1-6".into());
        let (_second, _rx2) = pending.wait_for("1-7".into());
        drop(first);
        assert_eq!(pending.0.locked().keys().collect::<Vec<_>>(), ["1-7"]);
    }
}
