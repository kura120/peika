// The request window: Peika's own, fixed, and the only one that may answer.
//
// It is made at start-up and kept parked, so that nothing has to be made when a
// request comes. Its page (src/request/) is no theme. The five commands below
// answer that window and no other: the label they look at is the one Tauri puts
// on the call, and nothing a page sends names a window. Events carry no
// content: the page is told that something changed, and asks.
//
// For those who rely on it: ask `usable()` first. A request that cannot be drawn
// here is left to what happens without it, and no request ever waits for this
// window: when its page is lost or goes silent, what it was given goes to the
// island at once (`Feed::failed`), and what it does not show within its receipt
// too (decisions_host.rs).
//
// What changes the window is done on the main thread, one thing at a time, and
// with the lock free. Nothing of a request is written to the log.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::Value;
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use super::request_face::{check, is_public_id, parse_answer, Answer, Face, Pull, Refusal, Words};
use super::request_state::{
    self, clamp_height, want, Beat, Change, Health, Keeper, Placed, Size, Turn, Want, Work, LABEL, LOADS_WITHIN, MARGIN, MIN_HEIGHT,
    WIDTH,
};
use super::session_host::{Flag, Raised};
use crate::i18n::t;
use crate::lock::MutexExt;
use crate::platform::{self, DesktopMode};
use crate::{island, log, window_context};

const NUDGE: &str = "request-window-nudge";
/// How long changes are gathered before the page is told.
const NUDGE_AFTER: Duration = Duration::from_millis(100);
/// How often the window is put back above the others, while it is shown.
const KEEP_EVERY: Duration = Duration::from_millis(250);

/// Windows parks the window off-screen instead of hiding it, for the reason
/// the toasts' window does: to show a hidden one may take the keyboard from what
/// the user is typing in. One that is visible and only moved never does.
const PARK: bool = cfg!(windows);
const PARKED: (i32, i32) = (-32000, -32000);

/// Where the window gets what it draws, and who hears an answer.
pub trait Feed: Send + Sync {
    /// How many requests wait.
    fn waiting(&self) -> usize;
    /// Rises with every change.
    fn revision(&self) -> u64;
    fn face(&self) -> Face;
    /// `answer` is one the oldest request offered when it was looked at.
    fn answer(&self, id: &str, answer: &Answer) -> Result<(), Refusal>;
    /// The page cannot be relied on any more: what waits here goes elsewhere.
    fn failed(&self);
    /// The page drew `revision` while the window was shown.
    fn shown(&self, revision: u64);
}

/// What touches the window, the page or a task. Called with the lock free.
trait Hands {
    /// Where the window belongs now; nothing when there is no display to ask.
    fn measure(&self, height: f64) -> Option<Placed>;
    fn put(&self, at: Placed, appearing: bool);
    fn raise(&self);
    fn park(&self);
    /// Gives the keyboard back.
    fn pass_focus_on(&self);
    fn keep(&self, turn: Turn);
    fn nudge(&self, raised: Raised);
    fn note(&self, change: Change);
    /// The page was lost: the feed is told, off the caller's way.
    fn failed(&self);
}

#[derive(Default)]
struct Inner {
    health: Health,
    shown: bool,
    placed: Option<Placed>,
    /// Rises each time the window is shown, moved or sized.
    placement: u64,
    height: Option<f64>,
    keeper: Keeper,
    /// The window was given the keyboard.
    keyboard: bool,
}

enum Next {
    Show { height: f64 },
    Park { keyboard: bool },
    Stay,
}

#[derive(Default)]
struct Life {
    inner: Mutex<Inner>,
    feed: OnceLock<Arc<dyn Feed>>,
    nudge: Flag,
    made: AtomicBool,
    made_at: OnceLock<Instant>,
    /// The feed installed is the real requests' (not the demo's).
    real: AtomicBool,
    /// The page's word that it is ready is not taken.
    #[cfg(debug_assertions)]
    deaf: AtomicBool,
    /// The page stops pulling once a request waits here.
    #[cfg(debug_assertions)]
    stall: AtomicBool,
}

impl Life {
    /// The only place the lock is taken; it is free again when this returns.
    fn with<T>(&self, work: impl FnOnce(&mut Inner) -> T) -> T {
        work(&mut self.inner.locked())
    }

    fn made(&self) -> bool {
        self.made.load(Ordering::Acquire)
    }

    fn deaf(&self) -> bool {
        #[cfg(debug_assertions)]
        return self.deaf.load(Ordering::Acquire);
        #[cfg(not(debug_assertions))]
        false
    }

    /// A debug build's switch: the page pulls nothing while a request waits.
    fn stalls(&self) -> bool {
        #[cfg(debug_assertions)]
        return self.stall.load(Ordering::Acquire) && self.waiting() > 0;
        #[cfg(not(debug_assertions))]
        false
    }

    /// The first feed stays. `real`: it is the real requests'.
    fn install(&self, feed: Arc<dyn Feed>, real: bool) -> bool {
        let first = self.feed.set(feed).is_ok();
        if first {
            self.real.store(real, Ordering::Release);
        }
        first
    }

    /// Whether a real request can be drawn here now.
    fn takes_requests(&self, now: Duration) -> bool {
        self.made() && self.real.load(Ordering::Acquire) && self.with(|inner| inner.health.usable(now))
    }

    /// The time since the window was made.
    fn now(&self) -> Duration {
        self.made_at.get().map(Instant::elapsed).unwrap_or_default()
    }

    fn waiting(&self) -> usize {
        self.feed.get().map_or(0, |feed| feed.waiting())
    }

    fn revision(&self) -> u64 {
        self.feed.get().map_or(0, |feed| feed.revision())
    }

    fn face(&self) -> Face {
        self.feed.get().map_or_else(Face::default, |feed| feed.face())
    }

    /// Something changed: shows or parks the window, and tells the page.
    fn changed(&self, now: Duration, hands: &impl Hands) {
        let waiting = self.waiting();
        let (next, change) = self.with(|inner| {
            let change = inner.health.apply(Beat::Looked, now);
            let next = match want(waiting, inner.health.usable(now)) {
                Want::Show => Next::Show { height: inner.height.unwrap_or(MIN_HEIGHT) },
                Want::Park if inner.shown => {
                    inner.shown = false;
                    inner.keeper.stop();
                    Next::Park { keyboard: std::mem::take(&mut inner.keyboard) }
                }
                Want::Park => Next::Stay,
            };
            (next, change)
        });
        if let Some(change) = change {
            self.heard(change, hands);
        }
        match next {
            Next::Show { height } => {
                let _ = self.show(height, hands);
            }
            Next::Park { keyboard } => {
                if keyboard {
                    hands.pass_focus_on();
                }
                hands.park();
            }
            Next::Stay => (),
        }
        self.tell(hands);
    }

    /// Whether the window appeared, moved or changed its size.
    fn show(&self, height: f64, hands: &impl Hands) -> bool {
        let Some(at) = hands.measure(height) else { return false };
        let (moved, turn) = self.with(|inner| {
            let appearing = !inner.shown;
            let moved = appearing || inner.placed != Some(at);
            if moved {
                inner.placement = inner.placement.wrapping_add(1);
            }
            inner.shown = true;
            inner.placed = Some(at);
            (moved, appearing.then(|| inner.keeper.start()))
        });
        if moved {
            hands.put(at, turn.is_some());
        }
        hands.raise();
        if let Some(turn) = turn {
            hands.keep(turn);
        }
        moved
    }

    /// One nudge for the changes of a moment.
    fn tell(&self, hands: &impl Hands) {
        if let Some(raised) = self.nudge.raise() {
            hands.nudge(raised);
        }
    }

    fn beat(&self, beat: Beat, now: Duration, hands: &impl Hands) -> Option<Change> {
        let change = self.with(|inner| inner.health.apply(beat, now));
        if let Some(change) = change {
            self.heard(change, hands);
        }
        change
    }

    /// A page that never loaded, or went silent, has failed what it was given.
    /// One that comes back takes new requests only.
    fn heard(&self, change: Change, hands: &impl Hands) {
        hands.note(change);
        match change {
            Change::NotLoaded | Change::Silent => hands.failed(),
            Change::Ready | Change::Back => (),
        }
    }

    fn ready(&self, now: Duration, hands: &impl Hands) {
        let _ = self.beat(Beat::Ready, now, hands);
        self.changed(now, hands);
    }

    fn pull(&self, now: Duration, language: &'static str, words: Words, hands: &impl Hands) -> Pull {
        if self.beat(Beat::Pulled, now, hands).is_some() {
            self.changed(now, hands);
        }
        // Read before what it numbers: the page asks again for what came since.
        let revision = self.revision();
        let (placement, shown) = self.with(|inner| (inner.placement, inner.shown));
        let pull = Pull::new(revision, placement, language, words, self.face());
        // Drawn where the user can see it: the receipt of what it holds.
        if shown {
            if let Some(feed) = self.feed.get() {
                feed.shown(revision);
            }
        }
        pull
    }

    fn fit(&self, height: f64, hands: &impl Hands) {
        let Some(height) = clamp_height(height) else { return };
        let shown = self.with(|inner| {
            inner.height = Some(height);
            inner.shown
        });
        if shown && self.show(height, hands) {
            self.tell(hands);
        }
    }

    /// Only while it is shown: a parked window cannot be clicked, so what its page
    /// sends then is not the user's.
    fn answer(&self, id: &str, sent: &Value) -> Result<(), Refusal> {
        if !is_public_id(id) || !self.with(|inner| inner.shown) {
            return Err(Refusal::NoSuchRequest);
        }
        let answer = parse_answer(sent).ok_or(Refusal::NotUnderstood)?;
        let feed = self.feed.get().ok_or(Refusal::NoSuchRequest)?;
        let face = feed.face();
        let head = face.head().filter(|head| head.id() == id).ok_or(Refusal::NoSuchRequest)?;
        check(head, &answer)?;
        feed.answer(id, &answer)
    }

    /// What the keeper does each time.
    fn tick(&self, turn: Turn, now: Duration, hands: &impl Hands) {
        if !self.keeps(turn) {
            return;
        }
        if self.beat(Beat::Looked, now, hands).is_some() {
            self.changed(now, hands);
        } else {
            hands.raise();
        }
    }

    fn keeps(&self, turn: Turn) -> bool {
        self.with(|inner| inner.keeper.still(turn))
    }

    /// Whether there is something to give the keyboard to.
    fn takes_keyboard(&self) -> bool {
        self.with(|inner| {
            inner.keyboard |= inner.shown;
            inner.shown
        })
    }

    fn give_back(&self, hands: &impl Hands) {
        if self.with(|inner| std::mem::take(&mut inner.keyboard)) {
            hands.pass_focus_on();
            hands.raise();
        }
    }
}

/// The window, as the app has it.
#[derive(Default)]
pub struct RequestWindow {
    life: Arc<Life>,
    real: OnceLock<Real>,
    /// The one-shot that looks whether the page loaded.
    loading: Mutex<Option<JoinHandle<()>>>,
}

/// Whether a request can be given to the window now: it was made, it is fed
/// with the real requests, and its page can be relied on.
pub fn usable(app: &AppHandle) -> bool {
    app.try_state::<RequestWindow>().is_some_and(|state| state.life.takes_requests(state.life.now()))
}

/// The feed has changed. From any thread; it waits for nothing.
pub fn changed(app: &AppHandle) {
    let Some(state) = app.try_state::<RequestWindow>() else { return };
    if state.life.feed.get().is_none() {
        return;
    }
    let Some(real) = state.real.get() else { return };
    real.on_main(|life, real| life.changed(life.now(), real));
}

/// Made at start-up, so that a request never waits for its window.
pub fn setup(app: &AppHandle) -> Result<(), String> {
    let Some(state) = app.try_state::<RequestWindow>() else { return not_made() };
    let mode = platform::desktop_mode();
    let Some(win) = create_window(app) else { return not_made() };
    if !platform::prepare_toast_window(&win, mode, MARGIN.side) {
        let _ = win.destroy();
        return not_made();
    }
    win.on_window_event(|event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
        }
    });
    let real = Real { app: app.clone(), life: state.life.clone(), mode };
    // The position asked for in the builder is not always kept (the window can
    // land at the system's default spot, where its page would be seen before it
    // is ready and would block clicks): it is moved once made.
    real.place_parked(&win);
    let _ = state.life.made_at.set(Instant::now());
    let _ = state.real.set(real.clone());
    state.life.made.store(true, Ordering::Release);
    log::line("request window: made");

    *state.loading.locked() = Some(tauri::async_runtime::spawn(async move {
        tokio::time::sleep(LOADS_WITHIN + NUDGE_AFTER).await;
        real.on_main(|life, real| {
            let _ = life.beat(Beat::Looked, life.now(), real);
        });
    }));
    // The demo first, when it is asked for: the first feed stays.
    #[cfg(debug_assertions)]
    if let Some(demo) = super::request_demo::start(app) {
        let _ = state.life.install(demo.feed, false);
        state.life.deaf.store(demo.silent, Ordering::Release);
    }
    #[cfg(debug_assertions)]
    let switch = switched(|| std::env::var(SWITCH).ok());
    #[cfg(debug_assertions)]
    match switch {
        Some(Switch::Silent) => state.life.deaf.store(true, Ordering::Release),
        Some(Switch::Stall) => state.life.stall.store(true, Ordering::Release),
        Some(Switch::Off) | None => (),
    }
    #[cfg(debug_assertions)]
    let fed = switch != Some(Switch::Off);
    #[cfg(not(debug_assertions))]
    let fed = true;
    if fed {
        if let Some(feed) = super::requests_host::feed(app) {
            if !state.life.install(Arc::new(feed), true) {
                log::line("request window: the demo is on, the real requests go to the island");
            }
        }
    }
    Ok(())
}

/// A debug build's switch, to try what the window does when it fails: `silent`
/// takes no word that the page is ready, `stall` lets the page stop pulling once
/// a request waits, `off` feeds the window nothing.
#[cfg(debug_assertions)]
const SWITCH: &str = "PEIKA_REQUEST_WINDOW";

#[cfg(debug_assertions)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Switch {
    Silent,
    Stall,
    Off,
}

/// Nothing when it was not asked for, or for a value it does not know.
#[cfg(debug_assertions)]
fn switched(variable: impl FnOnce() -> Option<String>) -> Option<Switch> {
    match variable()?.as_str() {
        "silent" => Some(Switch::Silent),
        "stall" => Some(Switch::Stall),
        "off" => Some(Switch::Off),
        _unknown => None,
    }
}

/// In plain words: nothing of the system's, nor of the user's.
fn not_made() -> Result<(), String> {
    log::line("request window: could not be made");
    Err("the request window could not be made".to_string())
}

fn page_url(app: &AppHandle) -> WebviewUrl {
    #[cfg(dev)]
    if let Some(mut base) = app.config().build.dev_url.clone() {
        base.set_path("/request.html");
        return WebviewUrl::External(base);
    }
    let _ = app;
    WebviewUrl::App("request.html".into())
}

/// Whether an address is the page's own. `server`: the development server, of
/// a build that has one.
fn own_page(url: &Url, server: Option<&Url>) -> bool {
    let bare = url.path() == "/request.html"
        && url.query().is_none()
        && url.fragment().is_none()
        && url.username().is_empty()
        && url.password().is_none();
    let app = match (url.scheme(), url.host_str()) {
        ("http" | "https", Some("tauri.localhost")) | ("tauri", Some("localhost")) => url.port().is_none(),
        _elsewhere => false,
    };
    let here = |server: &Url| {
        server.scheme() == url.scheme()
            && server.host_str() == url.host_str()
            && server.port_or_known_default() == url.port_or_known_default()
    };
    bare && (app || server.is_some_and(here))
}

fn create_window(app: &AppHandle) -> Option<WebviewWindow> {
    #[cfg(dev)]
    let server = app.config().build.dev_url.clone();
    #[cfg(not(dev))]
    let server: Option<Url> = None;
    let mut builder = WebviewWindowBuilder::new(app, LABEL, page_url(app))
        .additional_browser_args(crate::BROWSER_ARGS)
        .title("Peika")
        .inner_size(WIDTH, MIN_HEIGHT)
        // GTK won't size a non-resizable window below its natural size (see
        // island::apply_geometry). Windows would grow resize borders instead.
        .resizable(cfg!(target_os = "linux"))
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .focused(false)
        .maximizable(false)
        .minimizable(false)
        .closable(false)
        .disable_drag_drop_handler()
        .focusable(false)
        .on_navigation(move |url| own_page(url, server.as_ref()))
        .visible(PARK);
    if PARK {
        builder = builder.position(f64::from(PARKED.0), f64::from(PARKED.1));
    }
    builder.build().ok()
}

/// The window itself.
#[derive(Clone)]
struct Real {
    app: AppHandle,
    life: Arc<Life>,
    mode: DesktopMode,
}

impl Real {
    fn window(&self) -> Option<WebviewWindow> {
        self.app.get_webview_window(LABEL)
    }

    fn place_parked(&self, win: &WebviewWindow) {
        if PARK {
            let _ = win.set_position(PhysicalPosition::new(PARKED.0, PARKED.1));
        }
    }

    fn on_main(&self, work: impl FnOnce(&Life, &Real) + Send + 'static) {
        let real = self.clone();
        let _ = self.app.run_on_main_thread(move || work(&real.life, &real));
    }
}

impl Hands for Real {
    /// On the island's display, else the primary one.
    fn measure(&self, height: f64) -> Option<Placed> {
        let monitor = island::window(&self.app)
            .and_then(|island| island.current_monitor().ok().flatten())
            .or_else(|| self.app.primary_monitor().ok().flatten())?;
        let area = monitor.work_area();
        let work = Work { x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height };
        Some(request_state::place(work, monitor.scale_factor(), Size { width: WIDTH, height }, MARGIN))
    }

    fn put(&self, at: Placed, appearing: bool) {
        let Some(win) = self.window() else { return };
        match self.mode {
            DesktopMode::Layer => {
                // Anchored to its corner (platform::prepare_toast_window): only
                // its display and its size change. The display only as it
                // appears, since setting it remaps a surface already on screen.
                if appearing {
                    if let Some(island) = island::window(&self.app) {
                        let _ = platform::layer_display(&island, &win);
                    }
                }
            }
            DesktopMode::Poll | DesktopMode::Window | DesktopMode::Off => {
                // Moved first: Windows rescales a window that changes display.
                let _ = win.set_position(PhysicalPosition::new(at.x, at.y));
            }
        }
        let _ = win.set_size(PhysicalSize::new(at.width, at.height));
        if appearing && !PARK {
            let _ = win.show();
        }
    }

    fn raise(&self) {
        if let Some(win) = self.window() {
            platform::raise_topmost(&win);
        }
    }

    fn park(&self) {
        let Some(win) = self.window() else { return };
        if PARK {
            self.place_parked(&win);
        } else {
            let _ = win.hide();
        }
    }

    fn pass_focus_on(&self) {
        if let Some(win) = self.window() {
            platform::pass_focus_on(&win);
        }
    }

    fn keep(&self, turn: Turn) {
        let real = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(KEEP_EVERY).await;
                if !real.life.keeps(turn) {
                    return;
                }
                real.on_main(move |life, real| life.tick(turn, life.now(), real));
            }
        });
    }

    fn nudge(&self, raised: Raised) {
        let real = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(NUDGE_AFTER).await;
            // Lowered first: a change from here on has a nudge of its own.
            drop(raised);
            real.on_main(|life, real| {
                let change = life.beat(Beat::Nudged, life.now(), real);
                send_nudge(&real.app, life.revision());
                if change.is_some() {
                    life.changed(life.now(), real);
                }
            });
        });
    }

    fn note(&self, change: Change) {
        match change {
            Change::Ready => log::line("request window: ready"),
            Change::NotLoaded => log::line("request window: its page did not load"),
            Change::Silent => log::line("request window: its page does not answer"),
            Change::Back => log::line("request window: its page answers again"),
        }
    }

    /// On a task of its own: the hand-over changes the list, which comes back here.
    fn failed(&self) {
        let life = self.life.clone();
        tauri::async_runtime::spawn(async move {
            if let Some(feed) = life.feed.get() {
                feed.failed();
            }
        });
    }
}

/// That something changed, and nothing of what: any page can send an event.
fn send_nudge(app: &AppHandle, revision: u64) {
    let _ = app.emit_to(LABEL, NUDGE, revision);
}

/// Gives the keyboard to the window, for the user's own shortcut. False when
/// nothing is shown: the shortcut is then the island's.
pub fn take_keyboard<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(state) = app.try_state::<RequestWindow>() else { return false };
    let Some(real) = state.real.get() else { return false };
    // A layer surface takes no key: only its buttons answer there.
    if real.mode == DesktopMode::Layer {
        return false;
    }
    let Some(win) = real.window() else { return false };
    if !state.life.takes_keyboard() {
        return false;
    }
    window_context::remember_front();
    platform::set_activating(&win, true);
    let _ = win.set_focus();
    true
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// Whether a call came from the window: by the label Tauri puts on it.
fn only_here(webview: &tauri::Webview) -> Result<(), &'static str> {
    let made = webview.try_state::<RequestWindow>().is_some_and(|state| state.life.made());
    if request_state::only_here(webview.label(), made) {
        Ok(())
    } else {
        Err(Refusal::NotTheWindow.words())
    }
}

/// The page has drawn.
#[tauri::command]
pub fn request_window_ready(webview: tauri::Webview, state: State<RequestWindow>) -> Result<(), &'static str> {
    only_here(&webview)?;
    if state.life.deaf() {
        return Ok(());
    }
    if let Some(check) = state.loading.locked().take() {
        check.abort();
    }
    if let Some(real) = state.real.get() {
        state.life.ready(state.life.now(), real);
    }
    Ok(())
}

/// What to draw now.
#[tauri::command]
pub fn request_window_pull(webview: tauri::Webview, state: State<RequestWindow>) -> Result<Pull, &'static str> {
    only_here(&webview)?;
    if state.life.stalls() {
        return Err(Refusal::NoSuchRequest.words());
    }
    let real = state.real.get().ok_or(Refusal::NotTheWindow.words())?;
    Ok(state.life.pull(state.life.now(), crate::i18n::current(), words(), real))
}

/// How tall what is drawn is, logical pixels.
#[tauri::command]
pub fn request_window_fit(webview: tauri::Webview, state: State<RequestWindow>, height: f64) -> Result<(), &'static str> {
    only_here(&webview)?;
    if let Some(real) = state.real.get() {
        state.life.fit(height, real);
    }
    Ok(())
}

/// The user's own click.
#[tauri::command]
pub fn request_window_answer(webview: tauri::Webview, state: State<RequestWindow>, id: String, answer: Value) -> Result<(), &'static str> {
    only_here(&webview)?;
    state.life.answer(&id, &answer).map_err(Refusal::words)?;
    if let Some(real) = state.real.get() {
        state.life.changed(state.life.now(), real);
    }
    Ok(())
}

/// The page lets go of the keyboard.
#[tauri::command]
pub fn request_window_give_back(webview: tauri::Webview, state: State<RequestWindow>) -> Result<(), &'static str> {
    only_here(&webview)?;
    if let Some(real) = state.real.get() {
        state.life.give_back(real);
    }
    Ok(())
}

/// In the language in force. The page fills the `{…}` places.
fn words() -> Words {
    Words {
        allow: t("Allow"),
        deny: t("Deny"),
        always: t("Always"),
        always_allow: t("Always allow {rule}"),
        position: t("{n} of {total}"),
        cut: t("Only the first {n} characters are shown"),
        hidden: t("Characters you cannot see are marked with their code"),
        more: t("Scroll to see the rest"),
        announce: t("A request is waiting: {summary}"),
        send: t("Send"),
        choose_one: t("Choose one"),
        choose_many: t("Choose all that apply"),
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use serde_json::json;

    use super::super::decisions::Place;
    use super::super::request_face::{About, Head, What};
    use super::super::requests_host::Requests;
    use super::*;

    const fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    /// A feed of `n` permissions, the oldest `r-1`.
    #[derive(Default)]
    struct Fake {
        waiting: Mutex<usize>,
        refuses: bool,
        answered: Mutex<Vec<Answer>>,
        /// How many times it was told the page failed.
        failed: Mutex<usize>,
        /// The revisions a shown window's page drew.
        shown: Mutex<Vec<u64>>,
    }

    impl Feed for Fake {
        fn waiting(&self) -> usize {
            *self.waiting.locked()
        }
        fn revision(&self) -> u64 {
            7
        }
        fn face(&self) -> Face {
            let about = About { id: "r-1", title: "t", folder: "/f", tool: "Bash" };
            let waiting = self.waiting();
            Face::new(waiting, (waiting > 0).then(|| Head::permission(&about, What::new("ls"), None, None)).flatten())
        }
        fn answer(&self, _id: &str, answer: &Answer) -> Result<(), Refusal> {
            if self.refuses {
                return Err(Refusal::NoSuchRequest);
            }
            self.answered.locked().push(answer.clone());
            *self.waiting.locked() -= 1;
            Ok(())
        }
        fn failed(&self) {
            *self.failed.locked() += 1;
        }
        fn shown(&self, revision: u64) {
            self.shown.locked().push(revision);
        }
    }

    /// What was done, by name. A nudge is in flight until it is let go of.
    #[derive(Default)]
    struct Seen {
        did: RefCell<Vec<&'static str>>,
        nudges: RefCell<Vec<Raised>>,
        turns: RefCell<Vec<Turn>>,
        no_display: Cell<bool>,
        at_x: Cell<i32>,
    }

    impl Seen {
        fn did(&self, what: &'static str) {
            self.did.borrow_mut().push(what);
        }
        fn take(&self) -> Vec<&'static str> {
            std::mem::take(&mut self.did.borrow_mut())
        }
        fn turn(&self) -> Option<Turn> {
            self.turns.borrow().last().copied()
        }
        fn nudged(&self) {
            self.nudges.borrow_mut().clear();
        }
    }

    impl Hands for Seen {
        fn measure(&self, height: f64) -> Option<Placed> {
            let at = Placed { x: self.at_x.get(), y: 52, width: 368, height: height as u32 };
            (!self.no_display.get()).then_some(at)
        }
        fn put(&self, _at: Placed, appearing: bool) {
            self.did(if appearing { "show" } else { "place" });
        }
        fn raise(&self) {
            self.did("raise");
        }
        fn park(&self) {
            self.did("park");
        }
        fn pass_focus_on(&self) {
            self.did("pass focus on");
        }
        fn keep(&self, turn: Turn) {
            self.did("keep");
            self.turns.borrow_mut().push(turn);
        }
        fn nudge(&self, raised: Raised) {
            self.did("nudge");
            self.nudges.borrow_mut().push(raised);
        }
        fn note(&self, change: Change) {
            self.did(match change {
                Change::Ready => "ready",
                Change::NotLoaded => "not loaded",
                Change::Silent => "silent",
                Change::Back => "back",
            });
        }
        fn failed(&self) {
            self.did("failed");
        }
    }

    /// A window whose page is ready, with a feed that has `waiting`.
    fn window(waiting: usize, refuses: bool) -> (Life, Arc<Fake>, Seen) {
        let feed = Arc::new(Fake { waiting: Mutex::new(waiting), refuses, ..Fake::default() });
        let (life, seen) = (Life::default(), Seen::default());
        assert!(life.install(feed.clone(), true));
        let _ = life.with(|inner| inner.health.apply(Beat::Ready, ms(0)));
        (life, feed, seen)
    }

    fn placement(life: &Life) -> u64 {
        life.with(|inner| inner.placement)
    }

    #[test]
    fn a_request_shows_the_window() {
        let (life, _feed, seen) = window(1, false);
        life.changed(ms(10), &seen);
        assert_eq!(seen.take(), ["show", "raise", "keep", "nudge"]);
        assert_eq!(placement(&life), 1);
    }

    #[test]
    fn two_changes_in_a_moment_are_one_nudge() {
        let (life, _feed, seen) = window(1, false);
        life.changed(ms(10), &seen);
        life.changed(ms(60), &seen);
        assert_eq!(seen.take(), ["show", "raise", "keep", "nudge", "raise"]);
        assert_eq!(placement(&life), 1);
        seen.nudged();
        life.changed(ms(120), &seen);
        assert_eq!(seen.take(), ["raise", "nudge"]);
    }

    #[test]
    fn nothing_waiting_parks_it_and_its_keeper_ends() {
        let (life, feed, seen) = window(1, false);
        life.changed(ms(10), &seen);
        let turn = seen.turn();
        assert!(turn.is_some_and(|turn| life.keeps(turn)));
        seen.nudged();
        let _ = seen.take();
        *feed.waiting.locked() = 0;
        life.changed(ms(20), &seen);
        assert_eq!(seen.take(), ["park", "nudge"]);
        assert!(turn.is_some_and(|turn| !life.keeps(turn)));
        if let Some(turn) = turn {
            life.tick(turn, ms(30), &seen);
        }
        assert!(seen.take().is_empty());
        // Once parked it is left there.
        seen.nudged();
        life.changed(ms(40), &seen);
        assert_eq!(seen.take(), ["nudge"]);
    }

    #[test]
    fn the_keeper_raises_it_and_notices_a_page_that_does_not_answer() {
        let (life, _feed, seen) = window(1, false);
        life.changed(ms(0), &seen);
        seen.nudged();
        let _ = life.beat(Beat::Nudged, ms(100), &seen);
        let _ = seen.take();
        let Some(turn) = seen.turn() else { return };
        life.tick(turn, ms(250), &seen);
        assert_eq!(seen.take(), ["raise"]);
        life.tick(turn, ms(1700), &seen);
        assert_eq!(seen.take(), ["silent", "failed", "park", "nudge"]);
        seen.nudged();
        // It asks at last, and is shown again.
        let _ = life.pull(ms(5000), "en", Words::default(), &seen);
        assert_eq!(seen.take(), ["back", "show", "raise", "keep", "nudge"]);
    }

    #[test]
    fn a_page_that_cannot_be_relied_on_is_not_shown() {
        for waiting in [0, 1, 5] {
            let (life, seen) = (Life::default(), Seen::default());
            assert!(life.install(Arc::new(Fake { waiting: Mutex::new(waiting), ..Fake::default() }), true));
            life.changed(ms(0), &seen);
            assert_eq!(seen.take(), ["nudge"]);
            seen.nudged();
            life.changed(LOADS_WITHIN + ms(1), &seen);
            assert_eq!(seen.take(), ["not loaded", "failed", "nudge"]);
        }
    }

    #[test]
    fn without_a_display_it_stays_parked() {
        let (life, _feed, seen) = window(1, false);
        seen.no_display.set(true);
        life.changed(ms(0), &seen);
        assert_eq!(seen.take(), ["nudge"]);
        assert!(!life.takes_keyboard());
    }

    #[test]
    fn a_place_that_really_changes_is_counted_and_told() {
        let (life, _feed, seen) = window(1, false);
        life.fit(200.0, &seen);
        assert!(seen.take().is_empty() && placement(&life) == 0);
        life.changed(ms(0), &seen);
        seen.nudged();
        let _ = seen.take();

        life.fit(200.0, &seen);
        assert_eq!((seen.take(), placement(&life)), (vec!["raise"], 1));
        life.fit(260.0, &seen);
        assert_eq!((seen.take(), placement(&life)), (vec!["place", "raise", "nudge"], 2));
        for height in [f64::NAN, f64::INFINITY] {
            life.fit(height, &seen);
        }
        assert!(seen.take().is_empty());
        // The island's display is another.
        seen.at_x.set(-1200);
        seen.nudged();
        life.changed(ms(9), &seen);
        assert_eq!((seen.take(), placement(&life)), (vec!["place", "raise", "nudge"], 3));
        let pull = serde_json::to_value(life.pull(ms(10), "en", Words::default(), &seen)).unwrap_or_default();
        assert_eq!((&pull["placement"], &pull["revision"], &pull["total"]), (&json!(3), &json!(7), &json!(1)));
    }

    #[test]
    fn an_answer_reaches_the_feed_when_it_is_offered() {
        let (life, feed, seen) = window(1, false);
        life.changed(ms(1), &seen);
        assert_eq!(life.answer("r-01", &json!({ "kind": "allow" })), Err(Refusal::NoSuchRequest));
        assert_eq!(life.answer("77-1", &json!({ "kind": "allow" })), Err(Refusal::NoSuchRequest));
        assert_eq!(life.answer("r-2", &json!({ "kind": "allow" })), Err(Refusal::NoSuchRequest));
        assert_eq!(life.answer("r-1", &json!("allow")), Err(Refusal::NotUnderstood));
        assert_eq!(life.answer("r-1", &json!({ "kind": "always" })), Err(Refusal::NotOffered));
        assert!(feed.answered.locked().is_empty());
        assert_eq!(life.answer("r-1", &json!({ "kind": "deny" })), Ok(()));
        assert_eq!(*feed.answered.locked(), [Answer::Deny]);
        assert_eq!(life.answer("r-1", &json!({ "kind": "deny" })), Err(Refusal::NoSuchRequest));
    }

    #[test]
    fn a_refusal_of_the_feed_comes_back_and_changes_nothing() {
        let (life, _feed, seen) = window(1, true);
        life.changed(ms(1), &seen);
        let refused = life.answer("r-1", &json!({ "kind": "allow" }));
        assert_eq!(refused.map_err(Refusal::words), Err("no such request"));
        assert_eq!((life.waiting(), placement(&life)), (1, 1));
    }

    #[test]
    fn a_parked_window_answers_nothing() {
        let (life, feed, seen) = window(2, false);
        let allow = || life.answer("r-1", &json!({ "kind": "allow" }));
        assert_eq!(allow(), Err(Refusal::NoSuchRequest), "never shown");
        life.changed(ms(0), &seen);
        seen.nudged();
        // Its page does not answer: it is parked, and the request still waits.
        let _ = life.beat(Beat::Nudged, ms(100), &seen);
        if let Some(turn) = seen.turn() {
            life.tick(turn, ms(1700), &seen);
        }
        assert!(!life.with(|inner| inner.shown) && life.waiting() == 2);
        assert_eq!(allow(), Err(Refusal::NoSuchRequest), "parked");
        assert!(feed.answered.locked().is_empty());
        seen.nudged();
        let _ = life.pull(ms(5000), "en", Words::default(), &seen);
        assert_eq!(allow(), Ok(()), "shown again");
        assert_eq!(*feed.answered.locked(), [Answer::Allow]);
    }

    #[test]
    fn without_a_feed_nothing_waits_and_nothing_is_answered() {
        let (life, seen) = (Life::default(), Seen::default());
        let _ = life.with(|inner| inner.health.apply(Beat::Ready, ms(0)));
        life.changed(ms(1), &seen);
        assert_eq!(seen.take(), ["nudge"]);
        assert_eq!(life.answer("r-1", &json!({ "kind": "allow" })), Err(Refusal::NoSuchRequest));
    }

    #[test]
    fn the_keyboard_is_given_back_once() {
        let (life, feed, seen) = window(1, false);
        assert!(!life.takes_keyboard(), "nothing is shown");
        life.give_back(&seen);
        assert!(seen.take().is_empty());

        life.changed(ms(0), &seen);
        assert!(life.takes_keyboard());
        let _ = seen.take();
        life.give_back(&seen);
        assert_eq!(seen.take(), ["pass focus on", "raise"]);
        life.give_back(&seen);
        assert!(seen.take().is_empty());

        // Nothing waits any more: it never parks with the keyboard.
        assert!(life.takes_keyboard());
        *feed.waiting.locked() = 0;
        life.changed(ms(1), &seen);
        assert_eq!(seen.take(), ["pass focus on", "park"]);
    }

    /// The real feed, with nothing at its end.
    fn real(requests: &Requests) -> (Arc<dyn Feed>, Arc<Mutex<usize>>) {
        let passed = Arc::new(Mutex::new(0));
        let count = passed.clone();
        (Arc::new(requests.feed(Box::new(move |_, _| *count.locked() += 1), Box::new(|_| ()), Box::new(|_| ()))), passed)
    }

    fn command() -> Value {
        json!({ "session_id": "s", "tool_name": "Bash", "tool_input": { "command": "ls" } })
    }

    #[test]
    fn a_real_request_is_shown_and_answered() {
        let requests = Requests::default();
        let (feed, passed) = real(&requests);
        let (life, seen) = (Life::default(), Seen::default());
        assert!(life.install(feed, true));
        let _ = life.with(|inner| inner.health.apply(Beat::Ready, ms(0)));
        let entry = requests.arrive(None, "77-1", &command());
        life.changed(ms(1), &seen);
        assert_eq!(seen.take(), ["nudge"], "it has no place yet");
        seen.nudged();
        let _ = requests.acked("77-1", Place::Window);
        life.changed(ms(2), &seen);
        assert_eq!(seen.take(), ["show", "raise", "keep", "nudge"]);
        let pull = serde_json::to_value(life.pull(ms(3), "en", Words::default(), &seen)).unwrap_or_default();
        assert_eq!((&pull["total"], &pull["head"]["id"], &pull["head"]["what"]["text"]), (&json!(1), &json!("r-1"), &json!("ls")));

        assert_eq!(life.answer("77-1", &json!({ "kind": "allow" })), Err(Refusal::NoSuchRequest));
        assert_eq!(life.answer("r-1", &json!({ "kind": "always" })), Err(Refusal::NotOffered));
        assert_eq!(*passed.locked(), 0);
        assert_eq!(life.answer("r-1", &json!({ "kind": "allow" })), Ok(()));
        assert_eq!(life.answer("r-1", &json!({ "kind": "allow" })), Err(Refusal::NoSuchRequest));
        assert_eq!(*passed.locked(), 1);
        seen.nudged();
        life.changed(ms(4), &seen);
        assert_eq!(seen.take(), ["park", "nudge"]);
        // Its connection ends: nothing more to show.
        drop(entry);
        seen.nudged();
        life.changed(ms(5), &seen);
        assert_eq!(seen.take(), ["nudge"]);
    }

    #[test]
    fn a_real_request_is_parked_when_it_is_answered_elsewhere() {
        let requests = Requests::default();
        let (feed, passed) = real(&requests);
        let (life, seen) = (Life::default(), Seen::default());
        assert!(life.install(feed, true));
        let _ = life.with(|inner| inner.health.apply(Beat::Ready, ms(0)));
        let entry = requests.arrive(None, "77-1", &command());
        let _ = requests.acked("77-1", Place::Window);
        life.changed(ms(1), &seen);
        let _ = seen.take();
        drop(entry);
        seen.nudged();
        life.changed(ms(2), &seen);
        assert_eq!((seen.take(), *passed.locked()), (vec!["park", "nudge"], 0));
    }

    #[test]
    fn a_real_request_is_not_shown_by_a_page_that_is_not_there() {
        let requests = Requests::default();
        let (life, seen) = (Life::default(), Seen::default());
        assert!(life.install(real(&requests).0, true));
        let _entry = requests.arrive(None, "77-1", &command());
        let _ = requests.acked("77-1", Place::Window);
        assert_eq!(life.waiting(), 1);
        for now in [ms(1), LOADS_WITHIN + ms(1), LOADS_WITHIN * 20] {
            life.changed(now, &seen);
            seen.nudged();
        }
        assert_eq!(seen.take(), ["nudge", "not loaded", "failed", "nudge", "nudge"]);
    }

    /// How many times the page was said to have failed.
    fn failures(seen: &Seen) -> usize {
        seen.take().iter().filter(|did| **did == "failed").count()
    }

    #[test]
    fn a_page_that_never_loads_or_goes_silent_fails_what_it_holds_once() {
        // Never loaded.
        let (life, seen) = (Life::default(), Seen::default());
        assert!(life.install(Arc::new(Fake { waiting: Mutex::new(1), ..Fake::default() }), true));
        for now in [ms(1), LOADS_WITHIN + ms(1), LOADS_WITHIN * 2, LOADS_WITHIN * 3] {
            life.changed(now, &seen);
            seen.nudged();
        }
        assert_eq!(failures(&seen), 1);
        // Silent after a nudge: by the keeper's look, then by nothing else.
        let (life, _feed, seen) = window(1, false);
        life.changed(ms(0), &seen);
        seen.nudged();
        let _ = life.beat(Beat::Nudged, ms(100), &seen);
        for now in [ms(1601), ms(1700), ms(3000)] {
            let _ = life.beat(Beat::Looked, now, &seen);
        }
        assert_eq!(failures(&seen), 1);
    }

    #[test]
    fn a_page_that_comes_back_takes_nothing_back() {
        let (life, feed, seen) = window(1, false);
        life.changed(ms(0), &seen);
        seen.nudged();
        let _ = life.beat(Beat::Nudged, ms(100), &seen);
        let _ = life.beat(Beat::Looked, ms(1700), &seen);
        assert_eq!(failures(&seen), 1);
        // What it held went to the island: the feed has nothing left.
        *feed.waiting.locked() = 0;
        seen.nudged();
        let _ = life.pull(ms(5000), "en", Words::default(), &seen);
        let did = seen.take();
        assert!(did.contains(&"back") && !did.contains(&"failed") && !did.contains(&"show"), "{did:?}");
        assert!(feed.shown.locked().is_empty(), "nothing shown, nothing drawn");
    }

    #[test]
    fn a_pull_while_shown_is_a_receipt_and_any_other_is_not() {
        let (life, feed, seen) = window(1, false);
        // Not shown yet.
        let _ = life.pull(ms(1), "en", Words::default(), &seen);
        assert!(feed.shown.locked().is_empty());
        life.changed(ms(2), &seen);
        seen.nudged();
        let _ = life.pull(ms(3), "en", Words::default(), &seen);
        assert_eq!(*feed.shown.locked(), [7]);
        // Not placed: no display to show it on.
        let (life, feed, seen) = window(1, false);
        seen.no_display.set(true);
        life.changed(ms(0), &seen);
        seen.nudged();
        let _ = life.pull(ms(1), "en", Words::default(), &seen);
        assert!(feed.shown.locked().is_empty(), "the receipt runs out: it goes to the island");
    }

    #[test]
    fn nothing_runs_while_nothing_waits() {
        let (life, feed, seen) = window(0, false);
        for now in [ms(1), ms(2000), LOADS_WITHIN * 3] {
            life.changed(now, &seen);
            seen.nudged();
            let _ = life.pull(now, "en", Words::default(), &seen);
        }
        let did = seen.take();
        assert!(did.iter().all(|did| *did == "nudge"), "{did:?}");
        assert!(seen.turn().is_none(), "no keeper");
        assert!(feed.shown.locked().is_empty() && *feed.failed.locked() == 0);
    }

    #[test]
    fn the_first_feed_stays_and_says_whether_it_is_the_real_one() {
        let requests = Requests::default();
        // The demo first: the real requests are not taken.
        let life = Life::default();
        assert!(life.install(Arc::new(Fake { waiting: Mutex::new(3), ..Fake::default() }), false));
        assert!(!life.install(real(&requests).0, true));
        let _ = life.with(|inner| inner.health.apply(Beat::Ready, ms(0)));
        life.made.store(true, Ordering::Release);
        assert_eq!((life.waiting(), life.takes_requests(ms(1))), (3, false));
        // The real one.
        let life = Life::default();
        assert!(!life.deaf());
        assert!(life.install(real(&requests).0, true));
        assert!(!life.install(Arc::new(Fake { waiting: Mutex::new(3), ..Fake::default() }), false));
        assert!(!life.takes_requests(ms(1)), "not made, not ready");
        life.made.store(true, Ordering::Release);
        assert!(!life.takes_requests(ms(1)), "not ready");
        let _ = life.with(|inner| inner.health.apply(Beat::Ready, ms(0)));
        assert_eq!((life.waiting(), life.takes_requests(ms(1))), (0, true));
        // No feed at all.
        let life = Life::default();
        life.made.store(true, Ordering::Release);
        let _ = life.with(|inner| inner.health.apply(Beat::Ready, ms(0)));
        assert!(!life.takes_requests(ms(1)));
    }

    #[test]
    fn a_stalled_page_stops_pulling_once_a_request_waits() {
        let (life, feed, _seen) = window(0, false);
        assert!(!life.stalls(), "not asked for");
        life.stall.store(true, Ordering::Release);
        assert!(!life.stalls(), "nothing waits");
        *feed.waiting.locked() = 1;
        assert!(life.stalls());
    }

    #[test]
    fn the_switch_has_three_values() {
        let read = Cell::new(0);
        let with = |value: Option<&str>| {
            switched(|| {
                read.set(read.get() + 1);
                value.map(str::to_string)
            })
        };
        assert_eq!(
            (with(None), with(Some("silent")), with(Some("stall")), with(Some("off")), read.get()),
            (None, Some(Switch::Silent), Some(Switch::Stall), Some(Switch::Off), 4)
        );
        // The real requests are always fed: `1` means nothing any more.
        for other in ["1", "", "0", "true", "Silent", " stall", "OFF"] {
            assert_eq!(with(Some(other)), None, "{other:?}");
        }
    }

    #[test]
    fn only_its_own_page_can_be_opened_in_it() {
        let own = |address: &str, server: Option<&str>| {
            let server = server.and_then(|server| Url::parse(server).ok());
            Url::parse(address).is_ok_and(|url| own_page(&url, server.as_ref()))
        };
        for good in ["http://tauri.localhost/request.html", "https://tauri.localhost/request.html", "tauri://localhost/request.html"] {
            assert!(own(good, None), "{good}");
        }
        for bad in [
            "http://tauri.localhost/index.html",
            "http://tauri.localhost/",
            "http://tauri.localhost/request.html?x",
            "http://tauri.localhost/request.html#x",
            "http://a@tauri.localhost/request.html",
            "http://tauri.localhost:81/request.html",
            "http://tauri.localhost.example/request.html",
            "http://localhost:1420/request.html",
            "https://example.com/request.html",
            "file:///C:/request.html",
            "about:blank",
            "data:text/html,x",
            "javascript:x",
        ] {
            assert!(!own(bad, None), "{bad}");
        }
        let server = Some("http://localhost:1420");
        assert!(own("http://localhost:1420/request.html", server));
        assert!(!own("http://localhost:1421/request.html", server));
        assert!(!own("http://localhost:1420/index.html", server));
    }
}
