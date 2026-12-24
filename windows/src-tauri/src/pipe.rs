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
//   * we only wait for a human once the kernel has decided that one can see the
//     request (kernel/decisions.rs): the acknowledgement is sent here, in the
//     connection's own task, without waiting for any page. A paused Koro, an
//     agent with no card, a full queue or an island page that is not listening
//     sends the request to the terminal at once, and a page that never draws its
//     card does so within a few seconds (kernel/decisions_host.rs);
//   * whatever happens we drop the connection after the decision timeout, and
//     the terminal takes over.
//
// The listener is a part of the supervisor's (supervisor.rs). While it is down
// nothing listens, so a hook fails at once.
//
// When the app stops (stop.rs), no request is taken any more, then whoever waits
// is released without a decision.
//
// What we write back is the bare word `allow` or `deny` — or, when the request
// was Claude Code asking a question, `{"answers":{…}}` with what was picked on
// the island. Turning either into the documented hookSpecificOutput JSON is
// peika-hook's job, so the wire format Claude Code expects lives in exactly
// one place.

use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
#[cfg(windows)]
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
use tokio::sync::{mpsc, watch};

use crate::island::WINDOW_LABEL;
use crate::kernel::decisions::{Place, Verdict};
use crate::kernel::requests_host::Entry;
use crate::lock::MutexExt;
use crate::log;
use crate::session_window;
use crate::supervisor::{self, How, Part, Point};

/// Slightly under peika-hook's own 110 s wait, so we always answer first.
const DECISION_TIMEOUT: Duration = Duration::from_secs(108);
/// The relay's guard: how long a request waits for its acknowledgement, which the
/// kernel sends at once (`handle`). Without it, a request nobody decided about
/// would leave Claude Code staring at a prompt nobody can see for two minutes.
const ACK_TIMEOUT: Duration = Duration::from_millis(800);
const MAX_PAYLOAD: usize = 1 << 20;
/// How long the relay's MCP mode gets to read its answer and hang up.
const HANG_UP: Duration = Duration::from_secs(2);
/// Errors in a row after which an instance that will not listen is let go of.
#[cfg(windows)]
const CONNECT_ERRORS: u32 = 5;

/// What is said about a permission request.
pub enum Reply {
    /// A human can see it and act on it (kernel/decisions.rs).
    Ack,
    /// A human clicked: `allow` or `deny`.
    Decision(String),
    /// Nobody will act on it — paused, the queue is full, it went moot, or the
    /// user chose the terminal.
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
        (Waiting { pending: self, id, entry: None }, rx)
    }

    /// Releases every request that waits, without a decision: told so, and its
    /// channel closed, which ends the wait even when the channel is full.
    /// Returns how many there were.
    fn release_all(&self) -> usize {
        // The lock is let go of before anything is sent.
        let waiting = std::mem::take(&mut *self.0.locked());
        for sender in waiting.values() {
            let _ = sender.try_send(Reply::Decline);
        }
        waiting.len()
    }
}

/// A request's entry in `Pending`, taken out however its connection ends, a
/// panic included. It answers nothing: without a decision the relay is released
/// and Claude Code asks in the terminal.
struct Waiting<'a> {
    pending: &'a Pending,
    id: String,
    /// Its entry in the kernel's queue, which leaves with it: after `drop`, so
    /// with the map's lock free.
    #[allow(dead_code)] // It is only held.
    entry: Option<Entry>,
}

impl Waiting<'_> {
    fn holding(mut self, entry: Option<Entry>) -> Self {
        self.entry = entry;
        self
    }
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

/// Turns the relay listener on: the supervisor starts it, and starts it again.
pub fn start() {
    supervisor::want(supervisor::RELAY, true);
}

/// The relay listener, as the supervisor knows it.
pub fn part() -> Part<AppHandle> {
    Part {
        name: supervisor::RELAY,
        start: |app, run| {
            let app = app.clone();
            run.task(async move {
                supervisor::trip(supervisor::RELAY, Point::Start);
                serve(app).await
            });
            Ok(())
        },
        release,
        // The words a user knows: never the listener or its pipe.
        failed: |app, _why| {
            crate::toast::warn(
                app,
                crate::i18n::t("Claude Code can't reach Koro"),
                Some(crate::i18n::t("Permission requests will be asked in the terminal. Restart Koro to try again.")),
            );
        },
    }
}

/// A connection on a task of its own. If it panics the task's end closes the
/// connection at once, the relay returns and Claude Code asks in the terminal.
fn connection(work: impl Future<Output = ()> + Send + 'static) {
    connection_with(work, |line| log::line(line));
}

fn connection_with(work: impl Future<Output = ()> + Send + 'static, note: impl FnOnce(&str) + Send + 'static) {
    tauri::async_runtime::spawn(async move {
        let ended = tauri::async_runtime::spawn(work).await;
        // Never what the panic said.
        if matches!(&ended, Err(tauri::Error::JoinError(why)) if why.is_panic()) {
            note("relay connection: a panic");
        }
    });
}

/// The hand test's panic at work, with the requests' map held (debug builds).
fn at_work(_app: &AppHandle) {
    #[cfg(debug_assertions)]
    {
        let pending = _app.state::<Pending>();
        let _map = pending.0.locked();
        supervisor::trip(supervisor::RELAY, Point::Work);
    }
}

// ── The stop ─────────────────────────────────────────────────────────────────

/// How often the stop looks whether the connections have ended.
const STOP_POLL: Duration = Duration::from_millis(10);
/// What it leaves of its time for the log line that says they have not.
const STOP_MARGIN: Duration = Duration::from_millis(50);

/// Whether the relay is stopping. Once set it stays set.
struct Stopping(watch::Sender<bool>);

impl Stopping {
    fn new() -> Self {
        Self(watch::Sender::new(false))
    }

    fn is_set(&self) -> bool {
        *self.0.borrow()
    }

    fn set(&self) {
        self.0.send_replace(true);
    }

    /// Returns once it is set.
    async fn wait(&self) {
        let _ = self.0.subscribe().wait_for(|set| *set).await;
    }
}

/// The app stops: no request is taken from here on. Call it before
/// `release_waiting`, or a request that comes in between would wait.
pub fn stop_taking() {
    door().stop_taking();
}

/// The app stops: releases every hook that waits, without a decision, and gives
/// the connections this long to end.
pub fn release_waiting(app: &AppHandle, limit: Duration) {
    let released = app.try_state::<Pending>().map_or(0, |pending| pending.release_all());
    log::line(format!("stop: released {released} waiting"));
    let left = none_live(&door().live, limit.saturating_sub(STOP_MARGIN));
    if left > 0 {
        log::line(format!("stop: {left} connections still open"));
    }
}

/// Waits until no connection of ours is live. Returns how many still are.
fn none_live(live: &AtomicUsize, limit: Duration) -> usize {
    let started = Instant::now();
    loop {
        let left = live.load(Ordering::SeqCst);
        if left == 0 || started.elapsed() >= limit {
            return left;
        }
        std::thread::sleep(STOP_POLL);
    }
}

// ── Windows: who may make an instance of the pipe ────────────────────────────
//
// The pipe carries permission answers, so `first_pipe_instance(true)` is asked
// for: it refuses to join a pipe that another program made under our name. A
// restart must not weaken that, and must not leave a hook waiting either:
//   * the instance that listens lives in `Door`, outside the accept loop, and a
//     restart normally goes on with it, so the name is never let go of;
//   * while the part is down nobody answers on it, so it is kept only for a
//     restart that is made at once, and dropped before any wait (`rest`);
//   * with nothing to go on with, the instance is made with
//     `first_pipe_instance(true)`. One is added to an existing pipe only when
//     that is refused and a connection of ours is live, which is what makes
//     that pipe ours (`step`).

/// What has been tried to get an instance to listen on.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Tried {
    Nothing,
    /// The one kept from before is there.
    Kept,
    /// Made with `first_pipe_instance(true)`.
    First,
    /// That was refused: the name is taken.
    Refused,
    /// Added to the pipe there is, with `first_pipe_instance(false)`.
    Joined,
    /// An instance could not be made at all.
    Failed,
}

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    /// Listen on the instance there is.
    Serve,
    MakeFirst,
    Join,
    /// Drop whatever was made: the part could not start.
    GiveUp,
}

/// The rule. `live`: how many accepted connections of ours hold an instance now.
#[cfg_attr(not(windows), allow(dead_code))]
fn step(tried: Tried, live: usize) -> Step {
    match tried {
        Tried::Nothing => Step::MakeFirst,
        Tried::Kept | Tried::First => Step::Serve,
        Tried::Refused if live > 0 => Step::Join,
        // Looked at again. Only the accept loop makes connections, and it is
        // the one asking: one that is live now was live before the instance was
        // made too, so the pipe it was added to is ours.
        Tried::Joined if live > 0 => Step::Serve,
        Tried::Refused | Tried::Joined | Tried::Failed => Step::GiveUp,
    }
}

/// The part goes down for this long (None: for good). Whether an instance that
/// listens is kept, and how long the part is down after all.
#[cfg_attr(not(windows), allow(dead_code))]
fn rest(kept: bool, down: Option<Duration>) -> (bool, Option<Duration>) {
    match down {
        Some(wait) if kept && wait <= supervisor::SCHEDULE.waits[0] => (true, Some(Duration::ZERO)),
        _ => (false, down),
    }
}

/// Counts a connection of ours for as long as it is held.
struct Live(Arc<AtomicUsize>);

impl Live {
    fn new(count: &Arc<AtomicUsize>) -> Self {
        count.fetch_add(1, Ordering::SeqCst);
        Self(count.clone())
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// The pipe's name and the instances of it that are ours.
#[cfg(windows)]
struct Door {
    name: String,
    /// The instance that listens, while no accept loop holds it.
    kept: Mutex<Option<NamedPipeServer>>,
    live: Arc<AtomicUsize>,
    stopping: Stopping,
}

/// An accepted connection.
#[cfg(windows)]
struct Accepted {
    // First: it stops counting before its instance is closed, never after.
    _live: Live,
    pipe: NamedPipeServer,
}

#[cfg(windows)]
impl Accepted {
    /// Its instance. A task reaches it through here, never by the field: a block
    /// that names only the field takes only that, and the connection would stop
    /// counting as soon as it was accepted.
    fn pipe(&mut self) -> &mut NamedPipeServer {
        &mut self.pipe
    }
}

/// Closes an instance that listened. Disconnected first: when a hook connects
/// just as it is dropped, the I/O driver begins a read once the connect is done,
/// and that read keeps the instance open, with nobody to serve it, for as long
/// as the hook waits.
#[cfg(windows)]
fn let_go(server: Option<NamedPipeServer>) {
    if let Some(server) = server {
        let _ = server.disconnect();
    }
}

/// The instance an accept loop listens on: back in the door when the loop ends,
/// however it ends, unless the relay is stopping.
#[cfg(windows)]
struct Listening<'a> {
    door: &'a Door,
    server: Option<NamedPipeServer>,
}

#[cfg(windows)]
impl Drop for Listening<'_> {
    fn drop(&mut self) {
        if let Some(server) = self.server.take() {
            let mut kept = self.door.kept.locked();
            // Looked at under the lock, which `stop_taking` takes after setting
            // it: nothing is put back behind its back.
            if self.door.stopping.is_set() {
                drop(kept);
                let_go(Some(server));
            } else {
                *kept = Some(server);
            }
        }
    }
}

#[cfg(windows)]
impl Door {
    fn new(name: String) -> Self {
        Self { name, kept: Mutex::new(None), live: Arc::default(), stopping: Stopping::new() }
    }

    /// An instance to listen on: the kept one, or one the rule lets us make.
    fn open(&self) -> Option<NamedPipeServer> {
        let mut server = self.kept.locked().take();
        let mut tried = if server.is_some() { Tried::Kept } else { Tried::Nothing };
        loop {
            let first = match step(tried, self.live.load(Ordering::SeqCst)) {
                Step::Serve => return server,
                Step::GiveUp => {
                    let_go(server);
                    return None;
                }
                Step::MakeFirst => true,
                Step::Join => false,
            };
            tried = match ServerOptions::new().first_pipe_instance(first).create(&self.name) {
                Ok(made) => {
                    server = Some(made);
                    if first { Tried::First } else { Tried::Joined }
                }
                // Refused: the name is taken, by ourselves or by someone else.
                Err(err) if first && err.kind() == std::io::ErrorKind::PermissionDenied => Tried::Refused,
                Err(err) => {
                    log::line(format!("cannot open the relay pipe: {err}"));
                    Tried::Failed
                }
            };
        }
    }

    /// Accepts connections until it cannot, or until the relay is stopping.
    /// `accepted` must not wait.
    async fn accept(&self, mut accepted: impl FnMut(Accepted)) -> How {
        if self.stopping.is_set() {
            return How::Returned;
        }
        let Some(server) = self.open() else { return How::NotStarted };
        let mut listening = Listening { door: self, server: Some(server) };
        let mut errors = 0;
        while let Some(server) = listening.server.as_ref() {
            let connected = tokio::select! {
                biased;
                // Let go of, not kept: a hook finds no pipe. One that had just
                // connected finds it closed.
                () = self.stopping.wait() => break,
                connected = server.connect() => connected,
            };
            if connected.is_err() {
                errors += 1;
                if errors == CONNECT_ERRORS {
                    // It will not listen any more: nobody is to wait on it.
                    let_go(listening.server.take());
                } else {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                }
                continue;
            }
            errors = 0;
            let Some(pipe) = listening.server.take() else { break };
            let connected = Accepted { _live: Live::new(&self.live), pipe };
            // The next instance first, while this connection holds the name.
            listening.server = self.open();
            // Served in any case: without a next one, the part starts again.
            accepted(connected);
        }
        How::Returned
    }

    /// No request is taken from here on: the accept loop ends and lets go of
    /// its instance, and the kept one is closed.
    fn stop_taking(&self) {
        self.stopping.set();
        let dropped = self.kept.locked().take();
        let_go(dropped);
    }

    /// Frees what a dead accept loop left, before the part is down for `down`.
    fn release(&self, down: Option<Duration>) -> Option<Duration> {
        let (dropped, down) = {
            let mut kept = self.kept.locked();
            let (keep, down) = rest(kept.is_some(), down);
            (if keep { None } else { kept.take() }, down)
        };
        // Whoever connected to it finds it closed, and asks in the terminal.
        let_go(dropped);
        down
    }
}

#[cfg(windows)]
fn door() -> &'static Door {
    static DOOR: OnceLock<Door> = OnceLock::new();
    DOOR.get_or_init(|| Door::new(pipe_name()))
}

#[cfg(windows)]
async fn serve(app: AppHandle) -> How {
    let accepted = |mut accepted: Accepted| {
        at_work(&app);
        let app = app.clone();
        connection(async move { handle(app, accepted.pipe()).await });
    };
    door().accept(accepted).await
}

#[cfg(windows)]
fn release(_app: &AppHandle, down: Option<Duration>) -> Option<Duration> {
    door().release(down)
}

// ── Linux ────────────────────────────────────────────────────────────────────

/// The connections of ours, and whether the relay is stopping.
#[cfg(target_os = "linux")]
struct Door {
    live: Arc<AtomicUsize>,
    stopping: Stopping,
}

#[cfg(target_os = "linux")]
impl Door {
    /// No request is taken from here on: the accept loop ends, and removes its
    /// socket.
    fn stop_taking(&self) {
        self.stopping.set();
    }
}

#[cfg(target_os = "linux")]
fn door() -> &'static Door {
    static DOOR: OnceLock<Door> = OnceLock::new();
    DOOR.get_or_init(|| Door { live: Arc::default(), stopping: Stopping::new() })
}

/// The listener closed its socket as it ended: there is nothing left to free.
#[cfg(target_os = "linux")]
fn release(_app: &AppHandle, down: Option<Duration>) -> Option<Duration> {
    down
}

#[cfg(target_os = "linux")]
async fn serve(app: AppHandle) -> How {
    use std::os::unix::fs::PermissionsExt;
    use tokio::net::UnixListener;

    if door().stopping.is_set() {
        return How::Returned;
    }
    let Some(path) = crate::platform::relay_socket_path() else {
        log::line("no private runtime directory ($XDG_RUNTIME_DIR) — Claude Code hooks are inactive");
        return How::NotStarted;
    };
    // A socket file left behind by a crash answers nothing and can go. One
    // that answers belongs to a Koro that is still running: like
    // first_pipe_instance on Windows, we refuse to serve on top of it.
    if path.exists() {
        if std::os::unix::net::UnixStream::connect(&path).is_ok() {
            log::line("another Koro already serves the relay socket");
            return How::NotStarted;
        }
        let _ = std::fs::remove_file(&path);
    }
    let listener = match UnixListener::bind(&path) {
        Ok(l) => l,
        Err(err) => {
            log::line(format!("cannot open the relay socket: {err}"));
            return How::NotStarted;
        }
    };
    // The runtime directory is already 0700; this is belt and braces.
    let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    // SAFETY: `getuid` takes no arguments, touches no memory and cannot fail.
    let uid = unsafe { libc::getuid() };
    loop {
        let accepted = tokio::select! {
            biased;
            () = door().stopping.wait() => {
                // While it is still ours: a hook finds no socket at all.
                let _ = std::fs::remove_file(&path);
                return How::Returned;
            }
            accepted = listener.accept() => accepted,
        };
        let mut stream = match accepted {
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
        at_work(&app);
        let app = app.clone();
        let live = Live::new(&door().live);
        connection(async move {
            let _live = live;
            handle(app, &mut stream).await;
        });
    }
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

/// The line the relay sent. None: there was nothing to take in it, or the app
/// is stopping.
async fn take_line(stopping: &Stopping, pipe: &mut impl Relay) -> Option<Value> {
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
            Err(_) => return None,
        }
    }
    let line = match buf.iter().position(|b| *b == b'\n') {
        Some(i) => &buf[..i],
        None => &buf[..],
    };
    let payload = serde_json::from_slice::<Value>(line).ok()?;
    // Looked at again once a request is registered (`ask`).
    (payload.is_object() && !stopping.is_set()).then_some(payload)
}

async fn handle(app: AppHandle, pipe: &mut impl Relay) {
    let Some(mut payload) = take_line(&door().stopping, pipe).await else { return };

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
        let mut chunk = [0u8; 4096];
        let _ = tokio::time::timeout(HANG_UP, pipe.read(&mut chunk)).await;
        pipe.finish();
        return;
    }

    let event = payload
        .get("hook_event_name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();

    note_session_window(pipe, &payload, &event);
    // Counts for the weekly recap — never the command, path or prompt itself.
    crate::recap::observe(&app, &payload);
    crate::kernel::session_host::observe(&app, &payload);

    if event != "PermissionRequest" {
        // What this event makes moot leaves the island's card first, as before.
        crate::kernel::decisions_host::moot(&app, &payload);
        // The status line relay calls in with every Claude Code update: not log-worthy.
        if event == "StatusLine" {
            crate::plan_usage::observe(&app, &payload);
        } else {
            log::line(format!("hook {event}"));
        }
        let _ = app.emit_to(WINDOW_LABEL, "hook", payload);
        pipe.finish();
        return;
    }

    let id = format!("{}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed));
    // A mirror: the request goes on as it is, with an entry or without.
    let entry = crate::kernel::requests_host::arrive(&app, &id, &payload);
    let verdict = crate::kernel::decisions_host::admit(&app, &payload, entry.as_ref());
    let public = entry.as_ref().and_then(Entry::public_id);
    // After the sender is registered, so no reply is lost, and with nothing
    // awaited: the acknowledgement never waits for a page. The island hears a
    // request given to the window too, marked: it draws no card for it.
    let show = || match verdict {
        Verdict::Ack(place) => {
            crate::recap::note_request(&app, &id, &payload);
            mark(&mut payload, &id, place, public);
            log::line(format!("hook PermissionRequest id={id}"));
            crate::kernel::decisions_host::await_receipt(&app, &id, place);
            let _ = app.emit_to(WINDOW_LABEL, "hook", payload);
            acknowledge(&app, &id, place);
        }
        Verdict::Decline(why) => crate::kernel::decisions_host::refuse(&app, &id, why, payload),
    };
    ask(app.state::<Pending>().inner(), &door().stopping, pipe, &id, entry, show, |line| log::line(line)).await;
}

/// What the island is told of an acknowledged request: its id, where it went,
/// and that it was not handed over. Set here whatever the agent sent.
fn mark(payload: &mut Value, id: &str, place: Place, public: Option<String>) {
    payload["request_id"] = json!(id);
    payload["public_id"] = json!(public);
    payload["place"] = json!(place.word());
    payload["handed_over"] = json!(false);
}

/// Shows a request, waits for what is said about it, and says it to the relay.
async fn ask(
    pending: &Pending,
    stopping: &Stopping,
    pipe: &mut impl Relay,
    id: &str,
    entry: Option<Entry>,
    show: impl FnOnce(),
    note: impl Fn(&str),
) {
    let (waiting, mut rx) = pending.wait_for(id.to_string());
    let waiting = waiting.holding(entry);
    // The stop sets this, then takes every entry. Either it took ours, or we
    // see it here: no request is left to wait.
    if stopping.is_set() {
        return;
    }
    show();

    let decision = wait_for_decision(id, &mut rx, note).await;
    drop(waiting);

    // No decision: say nothing at all. peika-hook then writes nothing to stdout
    // and Claude Code asks in the terminal, exactly as if Koro were closed.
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
async fn wait_for_decision(id: &str, rx: &mut mpsc::Receiver<Reply>, note: impl Fn(&str)) -> Option<String> {
    match tokio::time::timeout(ACK_TIMEOUT, rx.recv()).await {
        Ok(Some(Reply::Ack)) => {}
        // A click that beats the ack is still a click.
        Ok(Some(Reply::Decision(d))) => {
            note(&format!("hook id={id} answered {}", loggable(&d)));
            return Some(d);
        }
        Ok(Some(Reply::Decline)) => {
            note(&format!("hook id={id} not shown — terminal takes over"));
            return None;
        }
        Ok(None) => return None,
        Err(_) => {
            note(&format!("hook id={id} island never acknowledged — terminal takes over"));
            return None;
        }
    }

    match tokio::time::timeout(DECISION_TIMEOUT, rx.recv()).await {
        Ok(Some(Reply::Decision(d))) => {
            note(&format!("hook id={id} answered {}", loggable(&d)));
            Some(d)
        }
        Ok(Some(Reply::Decline) | None) => {
            note(&format!("hook id={id} released without a decision"));
            None
        }
        _ => {
            note(&format!("hook id={id} timed out — terminal takes over"));
            None
        }
    }
}

/// The log says a question was answered, never with what.
fn loggable(decision: &str) -> &str {
    if decision.starts_with('{') { "a question" } else { decision }
}

/// Whether it reached a request that waits.
fn send(app: &AppHandle, request_id: &str, reply: Reply, keep: bool) -> bool {
    send_with(&app.state::<Pending>(), request_id, reply, keep, |line| log::line(line))
}

fn send_with(pending: &Pending, request_id: &str, reply: Reply, keep: bool, note: impl FnOnce(&str)) -> bool {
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
    reached
}

/// A human can see the request, where it went; the long wait may begin. Sent
/// by `handle` alone. Each request waits on its own task, with its own timeout.
pub fn acknowledge(app: &AppHandle, request_id: &str, place: Place) {
    crate::kernel::requests_host::acked(app, request_id, place);
    send(app, request_id, Reply::Ack, true);
}

/// Nobody will act on this one — paused, the queue is full, it went moot, or the
/// user chose the terminal.
pub fn decline(app: &AppHandle, request_id: &str) {
    log::line(format!("decline id={request_id}"));
    send(app, request_id, Reply::Decline, false);
}

/// Called by the island's Allow / Deny buttons. Only ever a bare word: turning
/// it into Claude Code's JSON is peika-hook's job. Gives whether it reached a
/// request that still waited.
pub fn answer(app: &AppHandle, request_id: &str, decision: &str) -> bool {
    let word = match decision {
        "allow" => "allow",
        // The relay turns it into an allow that Claude Code remembers (reply.rs),
        // or a plain allow where there is nothing to remember.
        "always" => "always",
        _ => "deny",
    };
    log::line(format!("decision id={request_id} {word}"));
    send(app, request_id, Reply::Decision(word.to_string()), false)
}

/// Called when an option is picked for a question Claude Code asked. `answers`
/// maps each question's text to the chosen label, which is the shape
/// AskUserQuestion takes them in. Gives whether it reached a request that still
/// waited.
pub fn answer_question(app: &AppHandle, request_id: &str, answers: &HashMap<String, serde_json::Value>) -> bool {
    log::line(format!("decision id={request_id} answered a question"));
    // One line: the relay reads up to the first newline.
    let line = json!({ "answers": answers }).to_string();
    send(app, request_id, Reply::Decision(line), false)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Within a time limit: a test that waits for ever fails.
    #[allow(clippy::unwrap_used, clippy::expect_used)]
    fn block_on<F: std::future::Future>(f: F) -> F::Output {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
        runtime.block_on(async { tokio::time::timeout(Duration::from_secs(20), f).await.expect("it ends") })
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
    fn an_answer_says_whether_it_reached_a_request() {
        // What `answer` and `answer_question` send.
        let question = || Reply::Decision(json!({ "answers": { "q": ["a", "b"] } }).to_string());
        for reply in [click, question] {
            let reaches = |pending: &Pending| send_with(pending, "1-20", reply(), false, |_| ());
            let pending = Pending::default();
            assert!(!reaches(&pending), "none");
            let (waiting, rx) = pending.wait_for("1-20".into());
            assert!(reaches(&pending), "it waits");
            assert!(!reaches(&pending), "answered");
            drop((waiting, rx));

            let (_waiting, rx) = pending.wait_for("1-20".into());
            drop(rx);
            assert!(!reaches(&pending), "its connection is gone");

            let (waiting, _rx) = pending.wait_for("1-20".into());
            assert_eq!(pending.release_all(), 1);
            assert!(!reaches(&pending), "released by the stop");
            drop(waiting);
        }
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

    // ── The stop ─────────────────────────────────────────────────────────────

    impl Relay for tokio::io::DuplexStream {}

    /// What a request hears until its channel ends; never a decision.
    fn hears(rx: &mut mpsc::Receiver<Reply>) -> usize {
        let mut heard = 0;
        loop {
            match rx.try_recv() {
                Ok(reply) => assert!(!matches!(reply, Reply::Decision(_)), "a decision"),
                Err(err) => {
                    assert_eq!(err, mpsc::error::TryRecvError::Disconnected);
                    return heard;
                }
            }
            heard += 1;
        }
    }

    #[test]
    fn every_request_that_waits_is_released_and_none_is_answered() {
        let pending = Pending::default();
        let (_first, mut rx1) = pending.wait_for("1-8".into());
        let (_second, mut rx2) = pending.wait_for("1-9".into());
        assert_eq!(pending.release_all(), 2);
        assert!(pending.0.locked().is_empty());
        assert_eq!((hears(&mut rx1), hears(&mut rx2)), (1, 1));
        assert_eq!(pending.release_all(), 0);
        // A click that comes after it finds nothing.
        assert_eq!(sent(&pending, "1-8", click(), false), ["reply for id=1-8 — no pending request"]);
    }

    #[test]
    fn a_request_whose_channel_is_full_is_released_too() {
        let pending = Pending::default();
        let (_waiting, mut rx) = pending.wait_for("1-10".into());
        for _ in 0..4 {
            assert!(sent(&pending, "1-10", Reply::Ack, true).is_empty());
        }
        assert_eq!(pending.release_all(), 1);
        assert_eq!(hears(&mut rx), 4);
    }

    #[test]
    fn a_click_made_before_the_stop_is_still_the_answer() {
        let pending = Pending::default();
        let (_waiting, mut rx) = pending.wait_for("1-11".into());
        assert!(sent(&pending, "1-11", click(), false).is_empty());
        assert_eq!(pending.release_all(), 0);
        assert!(matches!(rx.try_recv(), Ok(Reply::Decision(d)) if d == "allow"));
    }

    /// The decision and the log's lines, for a request that was released at the
    /// second wait by `release`. It must not wait for the time limit.
    fn released(release: impl FnOnce(&Pending)) -> (Option<String>, Vec<String>) {
        let pending = Pending::default();
        let (_waiting, mut rx) = pending.wait_for("1-12".into());
        assert!(sent(&pending, "1-12", Reply::Ack, true).is_empty());
        release(&pending);
        let lines = Mutex::new(Vec::new());
        let decision = tauri::async_runtime::block_on(async {
            let waits = wait_for_decision("1-12", &mut rx, |line| lines.locked().push(line.to_string()));
            tokio::time::timeout(Duration::from_secs(1), waits).await.expect("at once")
        });
        let lines = lines.locked().clone();
        (decision, lines)
    }

    #[test]
    fn a_request_released_while_a_human_is_waited_for_has_no_decision() {
        let line = "hook id=1-12 released without a decision";
        assert_eq!(released(|pending| assert_eq!(pending.release_all(), 1)), (None, vec![line.into()]));
        // Nothing said, its sender dropped: the same.
        assert_eq!(released(|pending| pending.0.locked().clear()), (None, vec![line.into()]));
    }

    #[test]
    fn a_line_is_not_taken_once_the_relay_is_stopping() {
        let taken = |stops: bool| {
            let stopping = Stopping::new();
            if stops {
                stopping.set();
            }
            let (mut near, mut far) = tokio::io::duplex(64);
            block_on(async {
                far.write_all(b"{\"hook_event_name\":\"PermissionRequest\"}\n").await.unwrap();
                take_line(&stopping, &mut near).await
            })
        };
        assert!(taken(false).is_some_and(|line| line["hook_event_name"] == "PermissionRequest"));
        assert!(taken(true).is_none());
    }

    #[test]
    fn a_request_registered_once_the_relay_is_stopping_is_not_shown_and_leaves_no_entry() {
        let (pending, stopping) = (Pending::default(), Stopping::new());
        stopping.set();
        let (mut near, mut far) = tokio::io::duplex(64);
        let said = block_on(async {
            let (show, note) = (|| panic!("shown"), |line: &str| panic!("{line}"));
            ask(&pending, &stopping, &mut near, "1-13", None, show, note).await;
            drop(near);
            let mut said = Vec::new();
            far.read_to_end(&mut said).await.unwrap();
            said
        });
        assert!(said.is_empty());
        assert!(pending.0.locked().is_empty());
    }

    #[test]
    fn the_stop_waits_for_the_connections_to_end_and_no_longer_than_its_time() {
        let count = Arc::new(AtomicUsize::new(0));
        assert_eq!(none_live(&count, Duration::from_secs(5)), 0);
        let live = Live::new(&count);
        assert_eq!(none_live(&count, Duration::from_millis(30)), 1);
        let started = Instant::now();
        let ends = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            drop(live);
        });
        assert_eq!(none_live(&count, Duration::from_secs(5)), 0);
        assert!(started.elapsed() < Duration::from_secs(4));
        ends.join().unwrap();
    }

    // ── The mirror in the kernel ─────────────────────────────────────────────

    #[allow(clippy::unwrap_used, clippy::expect_used)]
    mod mirror {
        use tokio::io::DuplexStream;

        use super::*;
        use crate::kernel::requests::Request;
        use crate::kernel::requests_host::Requests;
        use crate::kernel::session_feed;
        use crate::kernel::sessions::{Changed, Millis, State, Table};

        const A_WHILE: Duration = Duration::from_secs(5);

        /// What requests wait in, of the test's own: no app, and nobody is told.
        #[derive(Default)]
        struct Desk {
            pending: Pending,
            requests: Requests,
        }

        /// A request under way: its connection, on a task of its own.
        struct Asked {
            id: &'static str,
            far: DuplexStream,
            task: tokio::task::JoinHandle<()>,
        }

        fn request(session: &str) -> Value {
            json!({ "hook_event_name": "PermissionRequest", "session_id": session, "tool_name": "Bash" })
        }

        impl Desk {
            fn new() -> Arc<Self> {
                Arc::default()
            }

            /// Held, listed and revision.
            fn counts(&self) -> (usize, usize, u64) {
                self.requests.look(|queue| (queue.held(), queue.listed().count(), queue.revision()))
            }

            fn list(&self) -> Vec<String> {
                self.requests.look(|queue| queue.listed().map(Request::public_id).collect())
            }

            /// A request arrives and is shown.
            async fn asks(self: &Arc<Self>, id: &'static str, session: &str) -> Asked {
                self.asks_with(id, session, |_| ()).await
            }

            async fn asks_with(self: &Arc<Self>, id: &'static str, session: &str, note: impl Fn(&str) + Send + 'static) -> Asked {
                let entry = self.requests.arrive(None, id, &request(session));
                let (mut near, far) = tokio::io::duplex(1024);
                let (shown, seen) = tokio::sync::oneshot::channel();
                let desk = self.clone();
                let task = tokio::spawn(async move {
                    let show = || assert_eq!(shown.send(()), Ok(()));
                    ask(&desk.pending, &Stopping::new(), &mut near, id, entry, show, note).await;
                });
                seen.await.expect("shown");
                Asked { id, far, task }
            }

            /// As `acknowledge` does it.
            fn acks(&self, asked: &Asked) -> Changed {
                let changed = self.requests.acked(asked.id, Place::Island);
                assert!(sent(&self.pending, asked.id, Reply::Ack, true).is_empty());
                changed
            }

            fn says(&self, asked: &Asked, reply: Reply) {
                assert!(sent(&self.pending, asked.id, reply, false).is_empty());
            }
        }

        impl Asked {
            /// What the relay hears until its connection ends.
            async fn hears(mut self) -> String {
                let mut said = String::new();
                let read = tokio::time::timeout(A_WHILE, self.far.read_to_string(&mut said)).await;
                read.expect("it ends").unwrap();
                self.task.await.expect("no panic");
                said
            }
        }

        fn decided(decision: &str) -> Reply {
            Reply::Decision(decision.into())
        }

        #[test]
        fn an_answer_takes_the_entry_out_before_the_relay_can_read_it() {
            let question = json!({ "answers": { "Which?": "This" } }).to_string();
            for decision in ["allow", "deny", "always", question.as_str()] {
                block_on(async {
                    let desk = Desk::new();
                    let mut asked = desk.asks("3-1", "s").await;
                    assert_eq!(desk.counts(), (1, 0, 0));
                    assert_eq!(desk.acks(&asked), Changed::Yes);
                    assert_eq!(desk.counts(), (1, 1, 1));
                    desk.says(&asked, decided(decision));
                    // Nothing else runs between the first byte and this.
                    let mut first = [0u8; 1];
                    asked.far.read_exact(&mut first).await.unwrap();
                    assert_eq!(desk.counts(), (0, 0, 2));
                    let rest = asked.hears().await;
                    assert_eq!(format!("{}{rest}", char::from(first[0])), format!("{decision}\n"));
                    assert!(desk.pending.0.locked().is_empty());
                });
            }
        }

        /// A relay that looks at the queue at the first byte that is written to it.
        struct Looking {
            desk: Arc<Desk>,
            seen: Option<(usize, usize, u64)>,
        }

        impl Relay for Looking {}

        impl AsyncRead for Looking {
            fn poll_read(
                self: std::pin::Pin<&mut Self>,
                _: &mut std::task::Context<'_>,
                _: &mut tokio::io::ReadBuf<'_>,
            ) -> std::task::Poll<std::io::Result<()>> {
                panic!("it is not read while a request waits");
            }
        }

        impl AsyncWrite for Looking {
            fn poll_write(
                mut self: std::pin::Pin<&mut Self>,
                _: &mut std::task::Context<'_>,
                buf: &[u8],
            ) -> std::task::Poll<std::io::Result<usize>> {
                let counts = self.desk.counts();
                self.seen.get_or_insert(counts);
                std::task::Poll::Ready(Ok(buf.len()))
            }

            fn poll_flush(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
                std::task::Poll::Ready(Ok(()))
            }

            fn poll_shutdown(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
                std::task::Poll::Ready(Ok(()))
            }
        }

        #[test]
        fn the_entry_is_gone_when_the_answer_is_written() {
            let desk = Desk::new();
            let mut relay = Looking { desk: desk.clone(), seen: None };
            let entry = desk.requests.arrive(None, "3-2", &request("s"));
            let show = || {
                assert_eq!(desk.requests.acked("3-2", Place::Island), Changed::Yes);
                assert!(sent(&desk.pending, "3-2", Reply::Ack, true).is_empty());
                assert!(sent(&desk.pending, "3-2", click(), false).is_empty());
                assert_eq!(desk.counts(), (1, 1, 1));
            };
            block_on(ask(&desk.pending, &Stopping::new(), &mut relay, "3-2", entry, show, |_| ()));
            assert_eq!(relay.seen, Some((0, 0, 2)));
        }

        #[test]
        fn a_request_declined_before_the_ack_is_never_listed() {
            block_on(async {
                let desk = Desk::new();
                let asked = desk.asks("3-3", "s").await;
                desk.says(&asked, Reply::Decline);
                assert_eq!(asked.hears().await, "");
                assert_eq!(desk.counts(), (0, 0, 0));
            });
        }

        #[test]
        fn a_request_declined_after_the_ack_leaves() {
            block_on(async {
                let desk = Desk::new();
                let asked = desk.asks("3-4", "s").await;
                assert_eq!(desk.acks(&asked), Changed::Yes);
                assert_eq!(desk.counts(), (1, 1, 1));
                desk.says(&asked, Reply::Decline);
                assert_eq!(asked.hears().await, "");
                assert_eq!(desk.counts(), (0, 0, 2));
                assert_eq!(desk.requests.acked("3-4", Place::Island), Changed::No, "a late ack");
            });
        }

        #[test]
        fn a_click_that_beats_the_ack_is_never_listed() {
            block_on(async {
                let desk = Desk::new();
                let asked = desk.asks("3-5", "s").await;
                desk.says(&asked, click());
                assert_eq!(asked.hears().await, "allow\n");
                assert_eq!(desk.counts(), (0, 0, 0));
            });
        }

        #[test]
        fn a_request_the_island_never_acknowledged_is_never_listed() {
            block_on(async {
                let desk = Desk::new();
                let started = Instant::now();
                let asked = desk.asks("3-6", "s").await;
                assert_eq!(desk.counts(), (1, 0, 0));
                assert_eq!(asked.hears().await, "");
                let took = started.elapsed();
                assert!(took >= ACK_TIMEOUT && took < A_WHILE, "{took:?}");
                assert_eq!(desk.counts(), (0, 0, 0));
            });
        }

        /// The end `ask` comes to when the time is up too: 108 s are not waited for.
        #[test]
        fn a_request_that_ends_without_a_decision_leaves() {
            block_on(async {
                let desk = Desk::new();
                let asked = desk.asks("3-7", "s").await;
                assert_eq!(desk.acks(&asked), Changed::Yes);
                desk.pending.0.locked().clear();
                assert_eq!(asked.hears().await, "");
                assert_eq!(desk.counts(), (0, 0, 2));
            });
        }

        #[test]
        fn a_relay_that_hung_up_is_not_seen_until_its_request_ends() {
            block_on(async {
                let desk = Desk::new();
                let Asked { id, far, task } = desk.asks("3-8", "s").await;
                assert_eq!(desk.requests.acked(id, Place::Island), Changed::Yes);
                assert!(sent(&desk.pending, id, Reply::Ack, true).is_empty());
                drop(far);
                tokio::time::sleep(Duration::from_millis(50)).await;
                // A fact, not a wish: the pipe is not read while it waits.
                assert_eq!(desk.counts(), (1, 1, 1));
                assert!(sent(&desk.pending, id, click(), false).is_empty());
                tokio::time::timeout(A_WHILE, task).await.expect("it ends").expect("no panic");
                assert_eq!(desk.counts(), (0, 0, 2));
            });
        }

        #[test]
        fn a_connection_that_panics_while_it_waits_takes_its_entry_along() {
            block_on(async {
                let desk = Desk::new();
                let mut asked = desk.asks_with("3-9", "s", |_| panic!("at the decision")).await;
                assert_eq!(desk.acks(&asked), Changed::Yes);
                assert_eq!(desk.counts(), (1, 1, 1));
                desk.says(&asked, click());
                let mut said = Vec::new();
                let read = tokio::time::timeout(A_WHILE, asked.far.read_to_end(&mut said)).await;
                assert_eq!(read.expect("closed").unwrap(), 0);
                assert!(asked.task.await.unwrap_err().is_panic());
                assert_eq!(desk.counts(), (0, 0, 2));
                assert!(desk.pending.0.locked().is_empty());
            });
        }

        #[test]
        fn a_connection_whose_task_is_dropped_takes_its_entry_along() {
            block_on(async {
                let desk = Desk::new();
                let asked = desk.asks("3-10", "s").await;
                assert_eq!(desk.acks(&asked), Changed::Yes);
                asked.task.abort();
                assert!(asked.task.await.unwrap_err().is_cancelled());
                assert_eq!(desk.counts(), (0, 0, 2));
                assert!(desk.pending.0.locked().is_empty());
            });
        }

        #[test]
        fn the_stop_takes_every_entry_out() {
            block_on(async {
                let desk = Desk::new();
                let first = desk.asks("3-11", "s").await;
                let second = desk.asks("3-12", "t").await;
                assert_eq!((desk.acks(&first), desk.acks(&second)), (Changed::Yes, Changed::Yes));
                assert_eq!(desk.counts(), (2, 2, 2));
                assert_eq!(desk.pending.release_all(), 2);
                assert_eq!((first.hears().await, second.hears().await), (String::new(), String::new()));
                assert_eq!(desk.counts(), (0, 0, 4));
            });
        }

        #[test]
        fn a_request_that_comes_once_the_relay_is_stopping_leaves_no_entry() {
            let (desk, stopping) = (Desk::new(), Stopping::new());
            stopping.set();
            let (mut near, _far) = tokio::io::duplex(64);
            let entry = desk.requests.arrive(None, "3-13", &request("s"));
            assert_eq!(desk.counts(), (1, 0, 0));
            block_on(ask(&desk.pending, &stopping, &mut near, "3-13", entry, || panic!("shown"), |line| panic!("{line}")));
            assert_eq!(desk.counts(), (0, 0, 0));
        }

        /// The table as the kernel shows it: the sessions `s` and `t` at work.
        fn table() -> Table {
            let mut table = Table::default();
            for session in ["s", "t"] {
                let payload = json!({ "hook_event_name": "PreToolUse", "session_id": session, "tool_name": "Bash" });
                let heard = session_feed::heard(&payload).expect("an event");
                assert_eq!(table.apply(heard, Millis::new(1)), Changed::Yes);
            }
            table
        }

        /// The states of `s` and `t`, with what waits now.
        fn states(table: &mut Table, desk: &Desk) -> Vec<State> {
            let (waiting, at) = desk.requests.look(|queue| (queue.waiting_sessions(), queue.revision()));
            let _ = table.set_waiting(waiting, at);
            table.rows().iter().map(|row| row.state()).collect()
        }

        #[test]
        fn of_two_that_wait_one_that_leaves_changes_nothing_for_the_other() {
            block_on(async {
                let (desk, mut table) = (Desk::new(), table());
                let first = desk.asks("3-14", "s").await;
                let second = desk.asks("3-15", "s").await;
                assert_eq!(desk.acks(&second), Changed::Yes);
                assert_eq!(desk.acks(&first), Changed::Yes);
                assert_eq!(desk.list(), ["r-1", "r-2"]);
                assert_eq!(states(&mut table, &desk), [State::NeedsYou, State::Working]);
                desk.says(&first, click());
                assert_eq!(first.hears().await, "allow\n");
                assert_eq!(desk.list(), ["r-2"]);
                assert_eq!(states(&mut table, &desk), [State::NeedsYou, State::Working]);
                desk.says(&second, decided("deny"));
                assert_eq!(second.hears().await, "deny\n");
                assert_eq!(desk.counts(), (0, 0, 4));
                assert_eq!(states(&mut table, &desk), [State::Working, State::Working]);
            });
        }

        #[test]
        fn a_request_flips_its_own_session_only() {
            block_on(async {
                let (desk, mut table) = (Desk::new(), table());
                let first = desk.asks("3-16", "s").await;
                let second = desk.asks("3-17", "t").await;
                assert_eq!(states(&mut table, &desk), [State::Working, State::Working]);
                assert_eq!(desk.acks(&second), Changed::Yes);
                assert_eq!(states(&mut table, &desk), [State::Working, State::NeedsYou]);
                assert_eq!(desk.acks(&first), Changed::Yes);
                assert_eq!(states(&mut table, &desk), [State::NeedsYou, State::NeedsYou]);
                desk.says(&second, click());
                assert_eq!(second.hears().await, "allow\n");
                assert_eq!(states(&mut table, &desk), [State::NeedsYou, State::Working]);
                desk.says(&first, click());
                assert_eq!(first.hears().await, "allow\n");
                assert_eq!(states(&mut table, &desk), [State::Working, State::Working]);
            });
        }

        /// As `handle`'s `show` does it for `Verdict::Ack`, in either place: the
        /// acknowledgement is sent in the connection's task, and nothing of a
        /// page is waited for, the island's or the window's.
        #[test]
        fn a_request_is_acknowledged_with_no_island_and_no_window() {
            for place in [Place::Island, Place::Window] {
                block_on(async {
                    let desk = Desk::new();
                    let entry = desk.requests.arrive(None, "3-19", &request("s"));
                    let (mut near, mut far) = tokio::io::duplex(1024);
                    let mine = desk.clone();
                    let task = tokio::spawn(async move {
                        let show = || {
                            assert_eq!(mine.requests.acked("3-19", place), Changed::Yes);
                            assert!(sent(&mine.pending, "3-19", Reply::Ack, true).is_empty());
                        };
                        ask(&mine.pending, &Stopping::new(), &mut near, "3-19", entry, show, |_| ()).await;
                    });
                    // Past the relay's guard: still waiting, listed, for a human.
                    tokio::time::sleep(ACK_TIMEOUT + Duration::from_millis(300)).await;
                    assert_eq!(desk.counts(), (1, 1, 1), "{place:?}");
                    assert_eq!(desk.requests.look(|queue| queue.listed().map(Request::place).collect::<Vec<_>>()), [Some(place)]);
                    assert!(!task.is_finished());
                    assert!(sent(&desk.pending, "3-19", click(), false).is_empty());
                    let mut said = String::new();
                    tokio::time::timeout(A_WHILE, far.read_to_string(&mut said)).await.expect("it ends").unwrap();
                    assert_eq!(said, "allow\n");
                    task.await.expect("no panic");
                    assert_eq!(desk.counts(), (0, 0, 2));
                });
            }
        }

        /// Whatever the agent sent in those fields, the island hears Koro's.
        #[test]
        fn an_acknowledged_request_is_marked_with_its_place() {
            for (place, word) in [(Place::Window, "window"), (Place::Island, "island")] {
                for public in [Some("r-4".to_string()), None] {
                    let mut payload = json!({ "hook_event_name": "PermissionRequest", "request_id": "x", "public_id": "r-9", "place": "nowhere", "handed_over": true });
                    mark(&mut payload, "3-30", place, public.clone());
                    let marks = (&payload["request_id"], &payload["public_id"], &payload["place"], &payload["handed_over"]);
                    assert_eq!(marks, (&json!("3-30"), &json!(public), &json!(word), &json!(false)));
                }
            }
        }

        /// Every refusal is a decline before the long wait: the relay is released
        /// with nothing written, and the entry was never listed.
        #[test]
        fn a_declined_request_releases_the_relay_with_nothing_written() {
            use crate::kernel::decisions::Why;
            for why in [Why::Paused, Why::Agent, Why::NoSession, Why::Full, Why::NoPlace] {
                block_on(async {
                    let desk = Desk::new();
                    let entry = desk.requests.arrive(None, "3-20", &request("s"));
                    let (mut near, mut far) = tokio::io::duplex(1024);
                    let started = Instant::now();
                    let show = || assert!(sent(&desk.pending, "3-20", Reply::Decline, false).is_empty(), "{why:?}");
                    ask(&desk.pending, &Stopping::new(), &mut near, "3-20", entry, show, |_| ()).await;
                    drop(near);
                    let mut said = String::new();
                    far.read_to_string(&mut said).await.unwrap();
                    assert_eq!(said, "", "{why:?}");
                    assert!(started.elapsed() < ACK_TIMEOUT, "{why:?}");
                    assert_eq!(desk.counts(), (0, 0, 0), "{why:?}");
                });
            }
        }

        /// A listed entry that leaves tells once, whatever ended it.
        #[test]
        fn the_entry_leaves_at_the_end_and_tells_once() {
            for reply in [Reply::Decline, click()] {
                block_on(async {
                    let desk = Desk::new();
                    let told = Arc::new(AtomicUsize::new(0));
                    let counting = told.clone();
                    let tell: crate::kernel::requests_host::Tell = Box::new(move || {
                        counting.fetch_add(1, Ordering::Relaxed);
                    });
                    let entry = desk.requests.arrive(Some(tell), "3-21", &request("s"));
                    let (mut near, _far) = tokio::io::duplex(1024);
                    let mine = desk.clone();
                    let task = tokio::spawn(async move {
                        let show = || {
                            assert_eq!(mine.requests.acked("3-21", Place::Island), Changed::Yes);
                            assert!(sent(&mine.pending, "3-21", Reply::Ack, true).is_empty());
                        };
                        ask(&mine.pending, &Stopping::new(), &mut near, "3-21", entry, show, |_| ()).await;
                    });
                    tokio::task::yield_now().await;
                    while desk.counts().1 == 0 {
                        tokio::task::yield_now().await;
                    }
                    assert!(sent(&desk.pending, "3-21", reply, false).is_empty());
                    task.await.expect("no panic");
                    assert_eq!(desk.counts(), (0, 0, 2));
                    assert_eq!(told.load(Ordering::Relaxed), 1);
                    assert_eq!(desk.requests.acked("3-21", Place::Island), Changed::No, "a late word");
                    assert_eq!(told.load(Ordering::Relaxed), 1, "once");
                });
            }
        }

        #[test]
        fn a_request_the_full_queue_does_not_hold_is_answered_all_the_same() {
            block_on(async {
                let desk = Desk::new();
                let held: Vec<_> =
                    (0..16).filter_map(|n| desk.requests.arrive(None, &format!("4-{n}"), &request("s"))).collect();
                assert_eq!(held.len(), 16);
                let asked = desk.asks("3-18", "s").await;
                assert_eq!(desk.counts(), (16, 0, 0));
                assert_eq!(desk.acks(&asked), Changed::No);
                desk.says(&asked, click());
                assert_eq!(asked.hears().await, "allow\n");
                assert_eq!(desk.counts(), (16, 0, 0));
            });
        }
    }

    // ── The pipe's rule ──────────────────────────────────────────────────────

    #[test]
    fn an_instance_is_added_to_a_pipe_only_when_that_pipe_is_ours() {
        for live in [0, 1, 7] {
            // What is there is gone on with, and the first try is always the safe one.
            assert_eq!(step(Tried::Kept, live), Step::Serve);
            assert_eq!(step(Tried::Nothing, live), Step::MakeFirst);
            assert_eq!(step(Tried::First, live), Step::Serve);
            // Not refused, but failed.
            assert_eq!(step(Tried::Failed, live), Step::GiveUp);
        }
        // Refused: ours only with a live connection of ours.
        assert_eq!(step(Tried::Refused, 1), Step::Join);
        assert_eq!(step(Tried::Refused, 7), Step::Join);
        assert_eq!(step(Tried::Refused, 0), Step::GiveUp);
        // And looked at again once it is made.
        assert_eq!(step(Tried::Joined, 1), Step::Serve);
        assert_eq!(step(Tried::Joined, 0), Step::GiveUp);
        // In no other case.
        for tried in [Tried::Nothing, Tried::Kept, Tried::First, Tried::Joined, Tried::Failed] {
            for live in [0, 1, 7] {
                assert_ne!(step(tried, live), Step::Join);
            }
        }
    }

    #[test]
    fn what_listens_is_kept_for_a_restart_at_once_and_never_through_a_wait() {
        let secs = |s| Some(Duration::from_secs(s));
        // Intact, and the first failure: at once.
        assert_eq!(rest(true, secs(1)), (true, secs(0)));
        // Longer, or for good: nobody would answer on it.
        assert_eq!(rest(true, secs(5)), (false, secs(5)));
        assert_eq!(rest(true, secs(30)), (false, secs(30)));
        assert_eq!(rest(true, None), (false, None));
        // Nothing to keep: the wait it is.
        assert_eq!(rest(false, secs(1)), (false, secs(1)));
        assert_eq!(rest(false, secs(5)), (false, secs(5)));
    }

    #[test]
    fn a_connection_counts_until_it_ends_a_panic_included() {
        let count = Arc::new(AtomicUsize::new(0));
        let live = || count.load(Ordering::SeqCst);
        let first = Live::new(&count);
        let second = Live::new(&count);
        assert_eq!(live(), 2);
        drop(first);
        assert_eq!(live(), 1);
        let panicked = std::thread::spawn(move || {
            let _second = second;
            panic!("in the connection");
        });
        assert!(panicked.join().is_err());
        assert_eq!(live(), 0);
    }

    #[test]
    fn a_panic_in_a_connection_closes_it_at_once_and_logs_only_that() {
        let (mut near, mut far) = tokio::io::duplex(64);
        let (tx, rx) = std::sync::mpsc::channel();
        let secret = "what the user typed";
        connection_with(
            async move {
                let mut byte = [0u8; 1];
                let _ = near.read_exact(&mut byte).await;
                panic!("{secret}");
            },
            move |line| drop(tx.send(line.to_string())),
        );
        let closed = tauri::async_runtime::block_on(async move {
            far.write_all(b"x").await.unwrap();
            let mut rest = Vec::new();
            tokio::time::timeout(Duration::from_secs(5), far.read_to_end(&mut rest)).await.map(|read| (read.unwrap(), rest))
        });
        // End of file, and nothing that could be taken for an answer.
        assert_eq!(closed.expect("closed"), (0, Vec::new()));
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)).as_deref(), Ok("relay connection: a panic"));
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Err(std::sync::mpsc::RecvTimeoutError::Disconnected), "one line");
    }
}

/// The rule with real pipes, under names of the tests' own: never the app's.
#[cfg(all(test, windows))]
mod pipe_tests {
    use std::fs::File;
    use std::io::{Read, Write};
    use std::os::windows::io::AsRawHandle;
    use std::sync::atomic::AtomicBool;
    use std::time::Instant;

    use super::*;
    use crate::supervisor::testing::{until, Supervised};
    use crate::supervisor::{Schedule, State};

    /// No such file or directory: there is no pipe of that name.
    const NOT_FOUND: i32 = 2;
    /// Every instance is taken, and none listens.
    const BUSY: i32 = 231;
    const SOON: Duration = Duration::from_secs(1);

    /// How long anything may take here.
    const LIMIT: Duration = Duration::from_secs(10);

    #[allow(clippy::expect_used)]
    fn block_on<F: Future>(f: F) -> F::Output {
        tauri::async_runtime::block_on(async { tokio::time::timeout(2 * LIMIT, f).await.expect("it ends") })
    }

    /// Blocking I/O on a thread of its own: if it does not end it is left there,
    /// and the test fails.
    #[track_caller]
    fn within<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
        let (done, ended) = std::sync::mpsc::channel();
        std::thread::spawn(move || drop(done.send(work())));
        match ended.recv_timeout(LIMIT) {
            Ok(worked) => worked,
            Err(why) => panic!("it does not end: {why}"),
        }
    }

    /// The next `N` bytes, or None when there are no more.
    #[track_caller]
    #[allow(clippy::unwrap_used)]
    fn reads<const N: usize>(client: &File) -> Option<[u8; N]> {
        let mut client = client.try_clone().unwrap();
        within(move || {
            let mut said = [0u8; N];
            client.read_exact(&mut said).is_ok().then_some(said)
        })
    }

    fn unique() -> String {
        format!(r"\\.\pipe\peika-test-{}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed))
    }

    /// A hook: plain blocking I/O, as the relay does it.
    fn connect(name: &str) -> std::io::Result<File> {
        File::options().read(true).write(true).open(name)
    }

    /// Connects once something listens there.
    fn connected(name: &str) -> File {
        let started = Instant::now();
        loop {
            match connect(name) {
                Ok(client) => return client,
                Err(err) => assert!(started.elapsed() < 5 * SOON, "nothing listens: {err}"),
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// How long the other end took to close; it must have said nothing.
    #[track_caller]
    #[allow(clippy::unwrap_used)]
    fn closes(client: &mut File) -> Duration {
        let mut client = client.try_clone().unwrap();
        let (took, said) = within(move || {
            let started = Instant::now();
            let mut said = Vec::new();
            let _ = client.read_to_end(&mut said);
            (started.elapsed(), said)
        });
        assert!(said.is_empty());
        took
    }

    fn refused(name: &str) -> Option<i32> {
        connect(name).err().and_then(|err| err.raw_os_error())
    }

    #[test]
    fn the_kept_instance_is_the_one_that_is_used_again() {
        block_on(async {
            let door = Door::new(unique());
            let server = door.open().expect("made first");
            let handle = server.as_raw_handle();
            drop(Listening { door: &door, server: Some(server) });
            // Nobody could take the name meanwhile.
            assert!(ServerOptions::new().first_pipe_instance(true).create(&door.name).is_err());
            assert_eq!(door.open().expect("reused").as_raw_handle(), handle);
        });
    }

    #[test]
    fn a_pipe_another_program_made_is_never_joined_without_a_live_connection() {
        block_on(async {
            let door = Door::new(unique());
            let foreign = ServerOptions::new().first_pipe_instance(true).create(&door.name).unwrap();
            assert!(door.open().is_none());
            assert_eq!(door.accept(|_| panic!("nobody is accepted")).await, How::NotStarted);
            // It is theirs alone: a client finds their instance, and then no other.
            let client = connect(&door.name).expect("theirs");
            assert_eq!(refused(&door.name), Some(BUSY));
            drop((client, foreign));
        });
    }

    #[test]
    fn a_live_connection_of_ours_lets_an_instance_be_added_and_only_while_it_lives() {
        block_on(async {
            let door = Door::new(unique());
            let pipe = door.open().expect("made first");
            let _far = connect(&door.name).expect("listening");
            pipe.connect().await.expect("connected");
            let accepted = Accepted { _live: Live::new(&door.live), pipe };
            // The name is taken by our own connection: added to.
            let next = door.open().expect("added");
            let _client = connect(&door.name).expect("it listens");
            drop(next);
            // The connection ends while something else holds the name.
            let foreign = ServerOptions::new().create(&door.name).unwrap();
            drop(accepted);
            assert_eq!(door.live.load(Ordering::SeqCst), 0);
            assert!(door.open().is_none());
            drop(foreign);
        });
    }

    #[test]
    fn with_no_instance_left_it_is_made_first_again() {
        block_on(async {
            let door = Door::new(unique());
            drop(door.open().expect("made first"));
            let mut made = None;
            // The system takes a moment to let go of the name.
            for _ in 0..100 {
                made = door.open();
                if made.is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert!(made.is_some());
            assert!(ServerOptions::new().first_pipe_instance(true).create(&door.name).is_err(), "it is the first");
        });
    }

    #[test]
    fn who_connected_to_the_kept_instance_is_let_go_before_a_wait() {
        for down in [Some(Duration::from_secs(5)), Some(Duration::from_secs(30)), None] {
            let door = Door::new(unique());
            let server = block_on(async { door.open() }).expect("made first");
            *door.kept.locked() = Some(server);
            let mut client = connect(&door.name).expect("listening");
            client.write_all(b"{}\n").unwrap();
            let waits = std::thread::spawn(move || closes(&mut client));
            std::thread::sleep(Duration::from_millis(50));
            assert!(!waits.is_finished());
            let started = Instant::now();
            assert_eq!(door.release(down), down);
            waits.join().unwrap();
            assert!(started.elapsed() < SOON);
            until(|| refused(&door.name) == Some(NOT_FOUND));
        }
    }

    /// The connect ends between the hook's and the drop: many times, since the
    /// moment is short.
    #[test]
    #[allow(clippy::expect_used)]
    fn who_connects_just_as_an_instance_is_let_go_of_finds_it_closed() {
        for n in 0..300 {
            let door = Door::new(unique());
            let server = block_on(async {
                let server = door.open().expect("made first");
                // An accept loop that was stopped while it listened.
                tokio::select! {
                    biased;
                    _ = server.connect() => panic!("nobody has connected"),
                    () = std::future::ready(()) => {}
                }
                server
            });
            *door.kept.locked() = Some(server);
            let mut client = connect(&door.name).expect("listening");
            match n % 3 {
                0 => door.stop_taking(),
                1 => assert_eq!(door.release(None), None),
                _ => {
                    let server = door.kept.locked().take();
                    door.stopping.set();
                    drop(Listening { door: &door, server });
                }
            }
            assert!(closes(&mut client) < SOON);
        }
    }

    #[test]
    fn the_stop_closes_the_kept_instance_and_none_is_kept_after_it() {
        let door = Door::new(unique());
        let server = block_on(async { door.open() }).expect("made first");
        *door.kept.locked() = Some(server);
        let mut client = connect(&door.name).expect("listening");
        door.stop_taking();
        assert!(closes(&mut client) < SOON);
        assert!(door.kept.locked().is_none());
        until(|| refused(&door.name) == Some(NOT_FOUND));
        // An accept loop that ends later, a panic included, puts nothing back.
        let server = block_on(async { door.open() }).expect("made first");
        drop(Listening { door: &door, server: Some(server) });
        assert!(door.kept.locked().is_none());
        until(|| refused(&door.name) == Some(NOT_FOUND));
        // And none begins.
        assert_eq!(block_on(door.accept(|_| panic!("nobody is accepted"))), How::Returned);
        assert_eq!(refused(&door.name), Some(NOT_FOUND));
    }

    #[test]
    fn the_stop_refuses_a_new_hook_then_releases_those_that_wait_without_a_word() {
        let door = Arc::new(Door::new(unique()));
        let pending = Arc::new(Pending::default());
        let (shown, lines) = (Arc::new(AtomicUsize::new(0)), Arc::new(Mutex::new(Vec::new())));
        let accepts = {
            let (door, pending, shown, lines) = (door.clone(), pending.clone(), shown.clone(), lines.clone());
            tauri::async_runtime::spawn(async move {
                let accepted = |mut accepted: Accepted| {
                    let (door, pending, shown, lines) = (door.clone(), pending.clone(), shown.clone(), lines.clone());
                    connection(async move {
                        if take_line(&door.stopping, accepted.pipe()).await.is_none() {
                            return;
                        }
                        let id = format!("2-{}", COUNTER.fetch_add(1, Ordering::Relaxed));
                        let show = || {
                            send_with(&pending, &id, Reply::Ack, true, |line| panic!("{line}"));
                            shown.fetch_add(1, Ordering::SeqCst);
                        };
                        let note = |line: &str| lines.locked().push(line.to_string());
                        ask(&pending, &door.stopping, accepted.pipe(), &id, None, show, note).await;
                    });
                };
                door.accept(accepted).await
            })
        };
        let mut waiting = [connected(&door.name), connected(&door.name)];
        for client in &mut waiting {
            client.write_all(b"{}\n").unwrap();
        }
        // One that has connected and not said anything yet.
        let mut late = connected(&door.name);
        until(|| shown.load(Ordering::SeqCst) == 2);
        until(|| door.live.load(Ordering::SeqCst) == 3);

        door.stop_taking();
        assert_eq!(block_on(accepts).unwrap(), How::Returned);
        // What is there holds the name and does not listen: no hook gets in. The
        // system takes a moment to close the instance that listened, and who
        // connects in it finds it closed.
        until(|| match connect(&door.name) {
            Ok(mut client) => {
                assert!(closes(&mut client) < SOON);
                false
            }
            Err(err) => err.raw_os_error() == Some(BUSY),
        });
        assert!(door.kept.locked().is_none());
        // It speaks too late: nothing is shown, and it finds its pipe closed.
        late.write_all(b"{}\n").unwrap();
        assert!(closes(&mut late) < SOON);
        assert_eq!(shown.load(Ordering::SeqCst), 2);
        // Those that wait go on waiting until they are released.
        assert_eq!((pending.0.locked().len(), door.live.load(Ordering::SeqCst)), (2, 2));

        let started = Instant::now();
        assert_eq!(pending.release_all(), 2);
        assert_eq!(none_live(&door.live, 5 * SOON), 0);
        for client in &mut waiting {
            closes(client);
        }
        assert!(started.elapsed() < SOON);
        until(|| refused(&door.name) == Some(NOT_FOUND));
        let lines = lines.locked().clone();
        assert_eq!(lines.len(), 2);
        assert!(lines.iter().all(|line| line.ends_with(" released without a decision")), "{lines:?}");
    }

    /// A listener that panics in its loop on its first connections.
    struct Trial {
        door: Door,
        panics: AtomicUsize,
        /// Connections are put aside while `keep`: requests that wait.
        keep: AtomicBool,
        waiting: Mutex<Vec<Accepted>>,
        runs: AtomicUsize,
    }

    type Ctx = Arc<Trial>;

    impl Trial {
        fn accepted(&self, mut accepted: Accepted) {
            if self.keep.load(Ordering::SeqCst) {
                self.waiting.locked().push(accepted);
                return;
            }
            let left = self.panics.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1));
            assert!(left.is_err(), "in the accept loop");
            connection(async move {
                let mut chunk = [0u8; 64];
                let _ = accepted.pipe().read(&mut chunk).await;
                let _ = accepted.pipe().write_all(b"served\n").await;
                let _ = accepted.pipe().flush().await;
                let _ = tokio::time::timeout(HANG_UP, accepted.pipe().read(&mut chunk)).await;
            });
        }
    }

    fn trial(panics: usize) -> (Ctx, Supervised) {
        let trial = Arc::new(Trial {
            door: Door::new(unique()),
            panics: AtomicUsize::new(panics),
            keep: AtomicBool::new(false),
            waiting: Mutex::default(),
            runs: AtomicUsize::new(0),
        });
        let part = Part {
            name: supervisor::RELAY,
            start: |trial: &Ctx, run| {
                let trial = trial.clone();
                run.task(async move {
                    trial.runs.fetch_add(1, Ordering::SeqCst);
                    trial.door.accept(|accepted| trial.accepted(accepted)).await
                });
                Ok(())
            },
            release: |trial: &Ctx, down| trial.door.release(down),
            failed: |_, _| {},
        };
        // The real waits, but the first.
        let waits = [Duration::from_millis(20), Duration::from_secs(5), Duration::from_secs(30)];
        let parts = Supervised::new(trial.clone(), vec![part], Schedule { waits, quiet: 600 * SOON }, |_| {});
        parts.want(supervisor::RELAY, true);
        (trial, parts)
    }

    fn served(client: &mut File) -> bool {
        client.write_all(b"{}\n").is_ok() && reads(client).is_some_and(|said| &said == b"served\n")
    }

    #[test]
    fn a_panic_in_the_accept_loop_closes_that_connection_and_the_next_is_served() {
        let (trial, parts) = trial(1);
        assert!(closes(&mut connected(&trial.door.name)) < SOON);
        // The instance was kept: there is no moment without it.
        assert!(served(&mut connect(&trial.door.name).expect("the kept instance listens")));
        assert_eq!(parts.state(supervisor::RELAY), State::Running);
        assert_eq!(trial.runs.load(Ordering::SeqCst), 2);
        parts.close();
    }

    #[test]
    fn a_hook_fails_at_once_while_the_part_waits_5_seconds() {
        let (trial, parts) = trial(2);
        assert!(closes(&mut connected(&trial.door.name)) < SOON);
        assert!(closes(&mut connected(&trial.door.name)) < SOON);
        // The second failure: 5 s with nothing to connect to.
        until(|| refused(&trial.door.name) == Some(NOT_FOUND));
        let started = Instant::now();
        for _ in 0..10 {
            assert_eq!(refused(&trial.door.name), Some(NOT_FOUND));
        }
        assert!(started.elapsed() < Duration::from_millis(300));
        assert!(parts.wakes_up().is_some_and(|at| at > Instant::now() + 3 * SOON));
        assert_eq!((parts.state(supervisor::RELAY), trial.runs.load(Ordering::SeqCst)), (State::Stopped, 2));
        // And then it is there again.
        std::thread::sleep(Duration::from_millis(4500));
        assert!(served(&mut connected(&trial.door.name)));
        parts.close();
    }

    #[test]
    fn a_request_that_waits_is_answered_while_the_listener_is_down() {
        let (trial, parts) = trial(0);
        trial.keep.store(true, Ordering::SeqCst);
        let waits = connected(&trial.door.name);
        until(|| trial.waiting.locked().len() == 1);
        trial.keep.store(false, Ordering::SeqCst);
        trial.panics.store(2, Ordering::SeqCst);
        assert!(closes(&mut connected(&trial.door.name)) < SOON);
        assert!(closes(&mut connected(&trial.door.name)) < SOON);
        // Its own instance is all there is, and it does not listen: a hook tries
        // again for 300 ms when all are taken, then asks in the terminal.
        until(|| refused(&trial.door.name) == Some(BUSY));
        assert_eq!(trial.door.live.load(Ordering::SeqCst), 1);
        let mut accepted = trial.waiting.locked().pop().unwrap();
        block_on(async {
            accepted.pipe.write_all(b"allow\n").await.unwrap();
            accepted.pipe.flush().await.unwrap();
        });
        assert_eq!(reads(&waits).as_ref(), Some(b"allow\n"));
        // Still held when the part starts again: an instance is added to our own pipe.
        std::thread::sleep(Duration::from_millis(4500));
        assert!(served(&mut connected(&trial.door.name)));
        drop(accepted);
        parts.close();
    }

    // ── The mirror in the kernel ─────────────────────────────────────────────

    #[allow(clippy::unwrap_used, clippy::expect_used)]
    mod mirror {
        use super::*;
        use crate::kernel::requests_host::Requests;

        /// A listener whose connections `ask`, with entries in a queue of its own.
        /// It panics in its loop on its first connections while there are `panics`.
        struct Asking {
            door: Door,
            pending: Pending,
            requests: Requests,
            panics: AtomicUsize,
            ids: Mutex<Vec<String>>,
        }

        impl Asking {
            fn new() -> Arc<Self> {
                Arc::new(Self {
                    door: Door::new(unique()),
                    pending: Pending::default(),
                    requests: Requests::default(),
                    panics: AtomicUsize::new(0),
                    ids: Mutex::default(),
                })
            }

            fn accepted(self: &Arc<Self>, mut accepted: Accepted) {
                let left = self.panics.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1));
                assert!(left.is_err(), "in the accept loop");
                let desk = self.clone();
                connection(async move {
                    let Some(payload) = take_line(&desk.door.stopping, accepted.pipe()).await else { return };
                    let id = format!("5-{}", COUNTER.fetch_add(1, Ordering::Relaxed));
                    let entry = desk.requests.arrive(None, &id, &payload);
                    let show = || {
                        let _ = desk.requests.acked(&id, Place::Island);
                        send_with(&desk.pending, &id, Reply::Ack, true, |line| panic!("{line}"));
                        desk.ids.locked().push(id.clone());
                    };
                    ask(&desk.pending, &desk.door.stopping, accepted.pipe(), &id, entry, show, |_| ()).await;
                });
            }

            /// Held and listed.
            fn counts(&self) -> (usize, usize) {
                self.requests.look(|queue| (queue.held(), queue.listed().count()))
            }

            /// A hook that asks, and is shown.
            fn hook(&self) -> File {
                let before = self.ids.locked().len();
                let mut client = connected(&self.door.name);
                client.write_all(b"{\"session_id\":\"s\",\"tool_name\":\"Bash\"}\n").unwrap();
                until(|| self.ids.locked().len() == before + 1);
                client
            }
        }

        #[test]
        fn the_stop_leaves_no_entry() {
            let desk = Asking::new();
            let accepts = {
                let desk = desk.clone();
                tauri::async_runtime::spawn(async move { desk.door.accept(|accepted| desk.accepted(accepted)).await })
            };
            let mut waiting = [desk.hook(), desk.hook()];
            assert_eq!(desk.counts(), (2, 2));

            desk.door.stop_taking();
            assert_eq!(block_on(accepts).unwrap(), How::Returned);
            assert_eq!(desk.counts(), (2, 2), "they wait until they are released");
            assert_eq!(desk.pending.release_all(), 2);
            assert_eq!(none_live(&desk.door.live, 5 * SOON), 0);
            assert_eq!(desk.counts(), (0, 0));
            for client in &mut waiting {
                closes(client);
            }
        }

        #[test]
        fn an_entry_stays_while_the_listener_is_down_and_leaves_with_its_answer() {
            let desk = Asking::new();
            let part = Part {
                name: supervisor::RELAY,
                start: |desk: &Arc<Asking>, run| {
                    let desk = desk.clone();
                    run.task(async move { desk.door.accept(|accepted| desk.accepted(accepted)).await });
                    Ok(())
                },
                release: |desk: &Arc<Asking>, down| desk.door.release(down),
                failed: |_, _| {},
            };
            let waits = [Duration::from_millis(20), Duration::from_secs(5), Duration::from_secs(30)];
            let parts = Supervised::new(desk.clone(), vec![part], Schedule { waits, quiet: 600 * SOON }, |_| {});
            parts.want(supervisor::RELAY, true);

            let waiting = desk.hook();
            assert_eq!(desk.counts(), (1, 1));
            desk.panics.store(2, Ordering::SeqCst);
            assert!(closes(&mut connected(&desk.door.name)) < SOON);
            assert!(closes(&mut connected(&desk.door.name)) < SOON);
            // Down for 5 s: its own instance is all there is.
            until(|| refused(&desk.door.name) == Some(BUSY));
            assert_eq!(parts.state(supervisor::RELAY), State::Stopped);
            assert_eq!(desk.counts(), (1, 1));

            let id = desk.ids.locked()[0].clone();
            // A relay reads all the while: what it has not read when the
            // connection ends is lost.
            let reader = std::thread::spawn(move || reads(&waiting));
            std::thread::sleep(Duration::from_millis(200));
            send_with(&desk.pending, &id, Reply::Decision("allow".into()), false, |line| panic!("{line}"));
            assert_eq!(reader.join().unwrap().as_ref(), Some(b"allow\n"));
            assert_eq!(desk.counts(), (0, 0));
            parts.close();
        }
    }
}
