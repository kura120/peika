// Island window: placement on the chosen display, the two window sizes
// (full panel / invisible wake strip), click-through and the cursor poll.
//
// There is no notch on a PC, so the island is a black shape drawn at the top
// centre of the main display inside a borderless, transparent, always-on-top
// window that never takes focus.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::lock::{CondvarExt, MutexExt};
use crate::platform::{self, cursor_physical, left_button_down};
use crate::supervisor::{self, How, NotStarted, Part, Point};

/// Logical size of the full window — the largest island view, like the macOS panel.
pub const PANEL_W: f64 = 880.0;
pub const PANEL_H: f64 = 800.0;
/// Logical size of the invisible strip that wakes the island when it is hidden.
pub const STRIP_W: f64 = 240.0;
pub const STRIP_H: f64 = 6.0;
/// The most press areas a theme may send at once; the rest are left out.
pub const MAX_AREAS: usize = 32;

/// A window's place and size, physical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Frame {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

/// `lw` by `lh` logical pixels, centred at the top of the screen: Classic's
/// panel, and the wake strip of both themes.
fn top_centre(screen: Frame, scale: f64, (lw, lh): (f64, f64)) -> Frame {
    let w = (lw * scale).round().max(1.0) as u32;
    let h = (lh * scale).round().max(1.0) as u32;
    Frame { x: screen.x + (screen.w as i32 - w as i32) / 2, y: screen.y, w, h }
}

/// Plain's window: the whole work area, so that Home dims the screen and not a
/// box in the middle of it. It is click-through but on the theme's press areas,
/// and the taskbar stays usable. One pixel short of a work area that is the
/// whole screen (the taskbar hides itself), or Windows could take it for a
/// fullscreen app.
fn over_work_area(screen: Frame, work: Frame) -> Frame {
    if work.w == 0 || work.h == 0 {
        return Frame { h: screen.h.saturating_sub(1).max(1), ..screen };
    }
    if work == screen {
        return Frame { h: work.h.saturating_sub(1).max(1), ..work };
    }
    work
}

pub const WINDOW_LABEL: &str = "island";

/// Margin around the island that still counts as "on the island", in logical px.
/// Wider than the macOS 6 pt because a click must never be swallowed.
const HIT_MARGIN: f64 = 14.0;

/// How far from the theme's areas Plain still hears where the cursor is, in
/// logical px: the glass rims light up from this far (shell/rim.ts RIM_REACH).
/// Hearing is not taking: clicks there still go through.
const LIGHT_REACH: f64 = 160.0;
/// Around Plain's press areas, where a file being dragged finds the window. Not
/// the whole window as in Classic: Plain's covers the screen, and a drag or a
/// text selection in another app must stay that app's.
const DROP_MARGIN: f64 = 60.0;

#[derive(Serialize, Clone)]
pub struct CursorPayload {
    pub x: f64,
    pub y: f64,
}

#[derive(Serialize, Clone)]
pub struct ScreenInfo {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
}

/// The island shape in window-logical coordinates, pushed by the front end.
/// The poll thread owns the click-through decision so it lands in the same 16 ms
/// tick as the cursor read — an IPC round trip here loses clicks.
#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct IslandRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl IslandRect {
    /// The point is on it, or within `margin` of it.
    fn holds(&self, x: f64, y: f64, margin: f64) -> bool {
        self.w > 0.0
            && x >= self.x - margin
            && x <= self.x + self.w + margin
            && y >= self.y - margin
            && y <= self.y + self.h + margin
    }

    /// A rect a theme sent, kept only when every number is finite and it has a size.
    pub fn sent(x: f64, y: f64, w: f64, h: f64) -> Option<Self> {
        ([x, y, w, h].iter().all(|n| n.is_finite()) && w > 0.0 && h > 0.0).then_some(Self { x, y, w, h })
    }
}

/// The smallest rect around all of them; None for none.
fn around(rects: &[IslandRect]) -> Option<IslandRect> {
    let first = rects.first()?;
    let (mut x0, mut y0, mut x1, mut y1) = (first.x, first.y, first.x + first.w, first.y + first.h);
    for r in &rects[1..] {
        x0 = x0.min(r.x);
        y0 = y0.min(r.y);
        x1 = x1.max(r.x + r.w);
        y1 = y1.max(r.y + r.h);
    }
    Some(IslandRect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
}

/// Wakes / parks the cursor poll thread so a hidden island costs literally nothing.
pub struct PollGate {
    active: Mutex<bool>,
    cv: Condvar,
    pub collapsed: AtomicBool,
    pub rect: Mutex<IslandRect>,
    /// The Plain theme's press areas (its dot, its bar, a panel), in window-logical px; empty in Classic.
    pub areas: Mutex<Vec<IslandRect>>,
    /// Mirrors the window flag so we only call into the OS when it changes.
    ignoring: AtomicBool,
    /// The window is Plain's, over the whole work area (`apply_geometry`).
    plain: AtomicBool,
    /// The areas changed: the poll decides again even if the cursor did not move.
    dirty: AtomicBool,
}

impl PollGate {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(false),
            cv: Condvar::new(),
            collapsed: AtomicBool::new(true),
            rect: Mutex::new(IslandRect::default()),
            areas: Mutex::new(Vec::new()),
            ignoring: AtomicBool::new(false),
            plain: AtomicBool::new(false),
            dirty: AtomicBool::new(false),
        }
    }

    pub fn set_rect(&self, rect: IslandRect) {
        *self.rect.locked() = rect;
    }

    pub fn set_areas(&self, areas: Vec<IslandRect>) {
        *self.areas.locked() = areas;
        self.dirty.store(true, Ordering::Release);
    }

    /// The page loads again, perhaps in the other theme: nothing is drawn, so nothing takes the mouse.
    pub fn forget_shape(&self) {
        self.set_rect(IslandRect::default());
        self.set_areas(Vec::new());
    }

    /// Whether a drag in flight finds the window at this point of a window `size` big.
    fn takes_drag(&self, x: f64, y: f64, size: (f64, f64)) -> bool {
        if self.plain.load(Ordering::Relaxed) {
            return self.areas.locked().iter().any(|r| r.holds(x, y, DROP_MARGIN));
        }
        x >= 0.0 && x <= size.0 && y >= 0.0 && y <= size.1
    }

    /// Whether the window takes the mouse at this point: over the island, or over one of the theme's areas.
    pub fn takes(&self, x: f64, y: f64) -> bool {
        self.rect.locked().holds(x, y, HIT_MARGIN) || self.areas.locked().iter().any(|r| r.holds(x, y, HIT_MARGIN))
    }

    /// Whether the cursor is near enough one of the theme's areas for a rim to light.
    pub fn near(&self, x: f64, y: f64) -> bool {
        self.areas.locked().iter().any(|r| r.holds(x, y, LIGHT_REACH))
    }

    /// Forces the next poll tick to re-apply the flag (after a window resize).
    pub fn forget_ignore_state(&self) {
        self.ignoring.store(false, Ordering::Relaxed);
    }

    pub fn set_active(&self, on: bool) {
        let mut guard = self.active.locked();
        *guard = on;
        self.cv.notify_all();
    }

    pub(crate) fn wait_until_active(&self) {
        let mut guard = self.active.locked();
        while !*guard {
            guard = self.cv.wait_recovered(guard);
        }
    }

    pub(crate) fn is_active(&self) -> bool {
        *self.active.locked()
    }
}

pub fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(WINDOW_LABEL)
}

fn monitor_contains(m: &Monitor, x: f64, y: f64) -> bool {
    let p = m.position();
    let s = m.size();
    x >= p.x as f64
        && x < (p.x + s.width as i32) as f64
        && y >= p.y as f64
        && y < (p.y + s.height as i32) as f64
}

/// A display's logical origin, the key `at:<x>,<y>` preferences are matched on.
/// Names are no good for that: two monitors of the same model share one.
fn logical_origin(m: &Monitor) -> (i32, i32) {
    let scale = m.scale_factor();
    let p = m.position();
    ((p.x as f64 / scale).round() as i32, (p.y as f64 / scale).round() as i32)
}

/// One entry of the "Island lives on" list in Settings.
#[derive(Serialize, Clone)]
pub struct MonitorChoice {
    pub key: String,
    pub label: String,
}

pub fn monitor_choices(app: &AppHandle) -> Vec<MonitorChoice> {
    let Ok(monitors) = app.available_monitors() else { return Vec::new() };
    monitors
        .iter()
        .map(|m| {
            let d = describe(m);
            MonitorChoice {
                key: d.key(),
                label: crate::i18n::tf(
                    "{name} — {width}×{height} at {x},{y}",
                    &[
                        ("name", &d.name),
                        ("width", &d.w.to_string()),
                        ("height", &d.h.to_string()),
                        ("x", &d.x.to_string()),
                        ("y", &d.y.to_string()),
                    ],
                ),
            }
        })
        .collect()
}

/// What a display is remembered by: its logical origin, plus its name and
/// logical size, so it is still found after the layout is rearranged or the
/// resolution changes (the Mac keeps the display's UUID for the same reason;
/// Tauri has no stable ID).
#[derive(Debug, Clone, PartialEq)]
struct DisplayId {
    name: String,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

impl DisplayId {
    /// `at:<x>,<y>` stays first, so a preference saved before still matches.
    fn key(&self) -> String {
        format!("at:{},{}|{}|{}x{}", self.x, self.y, self.name.replace('|', " "), self.w, self.h)
    }
}

fn describe(m: &Monitor) -> DisplayId {
    let (x, y) = logical_origin(m);
    let scale = m.scale_factor();
    let s = m.size();
    DisplayId {
        name: m.name().cloned().unwrap_or_else(|| "Display".into()),
        x,
        y,
        w: (s.width as f64 / scale).round() as i32,
        h: (s.height as f64 / scale).round() as i32,
    }
}

/// Which display a saved `at:` preference points at, best match first: same
/// place and name; the same name and size elsewhere (layout rearranged); the
/// same name alone when unique (resolution changed); the same place. None
/// means unplugged, and the caller falls back to the primary display.
fn pick_display(pref: &str, displays: &[DisplayId]) -> Option<usize> {
    let rest = pref.strip_prefix("at:")?;
    let mut parts = rest.split('|');
    let (x, y) = parts.next()?.split_once(',')?;
    let (x, y) = (x.trim().parse::<i32>().ok()?, y.trim().parse::<i32>().ok()?);
    let name = parts.next();
    let size = parts.next().and_then(|s| {
        let (w, h) = s.split_once('x')?;
        Some((w.parse::<i32>().ok()?, h.parse::<i32>().ok()?))
    });
    let at = |d: &DisplayId| d.x == x && d.y == y;
    if let Some(name) = name {
        if let Some(i) = displays.iter().position(|d| at(d) && d.name == name) {
            return Some(i);
        }
        if let Some((w, h)) = size {
            if let Some(i) = displays.iter().position(|d| d.name == name && d.w == w && d.h == h) {
                return Some(i);
            }
        }
        let mut same_name = displays.iter().enumerate().filter(|(_, d)| d.name == name);
        if let (Some((i, _)), None) = (same_name.next(), same_name.next()) {
            return Some(i);
        }
    }
    displays.iter().position(at)
}

/// The display the island lives on: a chosen one, the primary one, or the one
/// under the cursor.
fn target_monitor(app: &AppHandle, pref: &str) -> Option<Monitor> {
    let monitors = app.available_monitors().ok()?;
    let ids: Vec<DisplayId> = monitors.iter().map(describe).collect();
    if let Some(i) = pick_display(pref, &ids) {
        return Some(monitors[i].clone());
    }
    if pref == "cursor" {
        if let Some((cx, cy)) = cursor_physical() {
            if let Some(m) = monitors.iter().find(|m| monitor_contains(m, cx, cy)) {
                return Some(m.clone());
            }
        }
    }
    app.primary_monitor()
        .ok()
        .flatten()
        .or_else(|| monitors.into_iter().next())
}

#[cfg(test)]
mod display_tests {
    use super::*;

    fn d(name: &str, x: i32, y: i32, w: i32, h: i32) -> DisplayId {
        DisplayId { name: name.into(), x, y, w, h }
    }

    #[test]
    fn a_display_is_found_again_after_changes() {
        let dell = d("DELL U2720Q", 1920, 0, 2560, 1440);
        let lap = d("eDP-1", 0, 0, 1920, 1200);
        let key = dell.key();
        assert_eq!(pick_display(&key, &[lap.clone(), dell.clone()]), Some(1));
        // Rearranged: the Dell moved to the left of the laptop.
        let moved = [d("eDP-1", 2560, 0, 1920, 1200), d("DELL U2720Q", 0, 0, 2560, 1440)];
        assert_eq!(pick_display(&key, &moved), Some(1));
        // Resolution changed, still the only Dell.
        let rescaled = [lap.clone(), d("DELL U2720Q", 1920, 0, 1920, 1080)];
        assert_eq!(pick_display(&key, &rescaled), Some(1));
        // Unplugged: nothing, so the caller falls back to the primary display.
        assert_eq!(pick_display(&key, std::slice::from_ref(&lap)), None);
    }

    #[test]
    fn two_identical_monitors_are_told_apart_by_place() {
        let a = d("LG 27UL500", 0, 0, 1920, 1080);
        let b = d("LG 27UL500", 1920, 0, 1920, 1080);
        assert_eq!(pick_display(&b.key(), &[a.clone(), b.clone()]), Some(1));
        assert_eq!(pick_display(&a.key(), &[a, b]), Some(0));
    }

    #[test]
    fn preferences_saved_before_still_match() {
        let lap = d("eDP-1", 0, 0, 1920, 1200);
        let ext = d("HDMI-1", 1920, 0, 1920, 1080);
        assert_eq!(pick_display("at:1920,0", &[lap.clone(), ext.clone()]), Some(1));
        assert_eq!(pick_display("primary", &[lap, ext]), None);
        assert_eq!(pick_display("at:nonsense", &[]), None);
    }
}

pub fn screen_info(app: &AppHandle, pref: &str) -> ScreenInfo {
    match target_monitor(app, pref) {
        Some(m) => {
            let scale = m.scale_factor();
            let p = m.position();
            let s = m.size();
            ScreenInfo {
                x: p.x as f64 / scale,
                y: p.y as f64 / scale,
                width: s.width as f64 / scale,
                height: s.height as f64 / scale,
                scale,
            }
        }
        None => ScreenInfo { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0, scale: 1.0 },
    }
}

/// Places and sizes the window. `collapsed` picks the wake strip instead of the panel.
pub fn apply_geometry(app: &AppHandle, pref: &str, collapsed: bool) {
    let Some(win) = window(app) else { return };
    let Some(m) = target_monitor(app, pref) else { return };

    let scale = m.scale_factor();
    let screen = Frame { x: m.position().x, y: m.position().y, w: m.size().width, h: m.size().height };
    let plain = crate::theme::plain_now(app);
    if let Some(gate) = gate(app) {
        gate.plain.store(plain, Ordering::Relaxed);
    }
    let frame = if collapsed {
        top_centre(screen, scale, (STRIP_W, STRIP_H))
    } else if plain {
        let work = m.work_area();
        over_work_area(screen, Frame { x: work.position.x, y: work.position.y, w: work.size.width, h: work.size.height })
    } else {
        top_centre(screen, scale, (PANEL_W, PANEL_H))
    };
    let Frame { x, y, w: pw, h: ph } = frame;

    // GTK never sizes a non-resizable window below its natural size (200 px
    // here), so on Linux the 6 px wake strip would stay a 200 px block. tao
    // re-applies the config's `resizable: false` after the first configure, so
    // this is asked every time, just before the resize. Undecorated, the window
    // still offers the user nothing to resize it by. (Found by @YossiYad, #44.)
    #[cfg(target_os = "linux")]
    let _ = win.set_resizable(true);
    let _ = win.set_size(PhysicalSize::new(pw, ph));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    let (lx, ly) = logical_origin(&m);
    platform::pin_to_monitor(&win, lx, ly);
    // Moving across displays can rescale the window: re-assert the physical size.
    let _ = win.set_size(PhysicalSize::new(pw, ph));
    let _ = win.set_always_on_top(true);
}

/// Position, size and scale of the monitor the island lives on. Any change here
/// means the island has to be placed again.
type ScreenKey = (Frame, Frame, u64);

fn current_screen_key(app: &AppHandle) -> Option<ScreenKey> {
    let pref = app
        .try_state::<crate::Shared>()
        .map(|s| s.settings.locked().screen.clone())
        .unwrap_or_else(|| "primary".into());
    let m = target_monitor(app, &pref)?;
    let (p, size, work) = (m.position(), m.size(), m.work_area());
    Some((
        Frame { x: p.x, y: p.y, w: size.width, h: size.height },
        Frame { x: work.position.x, y: work.position.y, w: work.size.width, h: work.size.height },
        m.scale_factor().to_bits(),
    ))
}

/// Turns the cursor poll on: the supervisor starts it, and starts it again.
pub fn start_cursor_poll() {
    supervisor::want(supervisor::ISLAND, true);
}

/// The cursor poll, as the supervisor knows it. Every run has the same gate, so
/// one that starts while the island is hidden parks at once.
pub fn part() -> Part<AppHandle> {
    Part {
        name: supervisor::ISLAND,
        start: |app, run| {
            let Some(gate) = gate(app) else { return Err(NotStarted) };
            let app = app.clone();
            run.thread(move || poll_cursor(&app, &gate))
        },
        release,
        failed: |_, _| {},
    }
}

fn gate(app: &AppHandle) -> Option<Arc<PollGate>> {
    app.try_state::<crate::Shared>().map(|shared| shared.gate.clone())
}

/// The poll died: the window takes the mouse again, or the island would stay
/// click-through for as long as nothing polls.
fn release(app: &AppHandle, down: Option<Duration>) -> Option<Duration> {
    if let Some(gate) = gate(app) {
        if platform::CURSOR_POLL {
            // Here and now, with no poll to cross it.
            refresh_click_through(app, &gate);
        } else {
            // GTK's window is its main thread's.
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || refresh_click_through(&handle, &gate));
        }
    }
    down
}

/// Emits `cursor` (window-logical coordinates) at ~60 Hz while the island is
/// visible. Parked on a condvar the rest of the time.
fn poll_cursor(app: &AppHandle, gate: &PollGate) -> How {
    supervisor::trip(supervisor::ISLAND, Point::Start);
    let mut was_down = false;
    let mut was_near = false;
    // Remembered across wakes so a display change while hidden is noticed the
    // moment the island comes back.
    let mut last_screen: Option<ScreenKey> = None;
    // Without a cursor to read (Linux) the loop only watches the display
    // layout, and twice a second is plenty for that: waking at 60 Hz just to
    // find no cursor costs CPU for nothing.
    let (period, screen_every) = if platform::CURSOR_POLL { (16, 30) } else { (500, 1) };
    loop {
        gate.wait_until_active();
        let mut last = (f64::MIN, f64::MIN);
        let mut ticks: u32 = 0;
        while gate.is_active() {
            std::thread::sleep(Duration::from_millis(period));
            supervisor::trip(supervisor::ISLAND, Point::Work);

            // Monitors get plugged in, unplugged, rearranged and rescaled, and
            // an island pinned to coordinates that no longer exist is an island
            // nobody can reach. Checked about twice a second — the cursor poll
            // is already running, so this costs one monitor query.
            ticks = ticks.wrapping_add(1);
            if ticks.is_multiple_of(screen_every) {
                let now = current_screen_key(app);
                if now.is_some() && now != last_screen {
                    let first = last_screen.is_none();
                    last_screen = now;
                    if !first {
                        crate::log::line("display layout changed — repositioning");
                        let _ = app.emit_to(WINDOW_LABEL, "screen-changed", ());
                    }
                }
            }

            let Some(win) = window(app) else { continue };
            let Ok(origin) = win.outer_position() else { continue };
            let scale = win.scale_factor().unwrap_or(1.0);
            let Some((cx, cy)) = cursor_physical() else { continue };
            let x = (cx - origin.x as f64) / scale;
            let y = (cy - origin.y as f64) / scale;
            let size = match win.inner_size() {
                Ok(s) => (s.width as f64 / scale, s.height as f64 / scale),
                Err(_) => (PANEL_W, PANEL_H),
            };
            let moved = (x - last.0).abs() >= 1.0 || (y - last.1).abs() >= 1.0;
            if !gate.dirty.swap(false, Ordering::AcqRel) && !moved {
                continue;
            }
            last = (x, y);

            // Click-through: the window only takes the mouse over the island
            // shape. A small entry margin means the flag is already off by the
            // time a moving cursor reaches a button.
            let on_island = gate.takes(x, y);

            // A file being dragged has to be able to find us. WS_EX_TRANSPARENT
            // — what click-through is on Windows — hides the window from
            // WindowFromPoint, so OLE finds no drop target and shows the "no
            // drop" cursor. macOS has no such problem: AppKit delivers drags to
            // registered destinations whatever ignoresMouseEvents says. So while
            // a button is held anywhere over the panel, the whole panel takes
            // the mouse, which also makes the drop zone as forgiving as the Mac's.
            // A press may be the start of a drag: make sure the drop target is
            // ours before the file arrives.
            let down = left_button_down();
            if down && !was_down {
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || platform::unblock_webview_drops(&handle));
                // A press somewhere else: the island's window is not always told it lost the keyboard (it is
                // made not to take it), so it hears of the press, once, and lets go of a caret it holds.
                if !on_island {
                    let _ = app.emit_to(WINDOW_LABEL, "press-outside", ());
                }
            }
            was_down = down;

            // Plain's window covers the screen, so there only near the bar.
            let dragging = down && gate.takes_drag(x, y, size);

            let accept = on_island || dragging;
            if gate.ignoring.load(Ordering::Relaxed) == accept {
                gate.ignoring.store(!accept, Ordering::Relaxed);
                let _ = win.set_ignore_cursor_events(!accept);
                // Let through, the page hears no more of the mouse, not even that it left: say so, once, so what the
                // pointer lit or held (the rim, the hover) lets go.
                if !accept && gate.plain.load(Ordering::Relaxed) {
                    let _ = win.emit("pointer-away", ());
                }
            }

            // Plain's window covers the screen: it hears of the cursor only near what it draws, and once that it went.
            if !gate.plain.load(Ordering::Relaxed) {
                let _ = win.emit("cursor", CursorPayload { x, y });
            } else {
                let near = gate.near(x, y);
                if near {
                    let _ = win.emit("cursor", Some(CursorPayload { x, y }));
                } else if was_near {
                    let _ = win.emit("cursor", None::<CursorPayload>);
                }
                was_near = near;
            }
        }
    }
}

/// Re-applies click-through after the window or the island changed shape.
///
/// With the cursor poll (Windows) the window takes the mouse again and the next
/// tick decides from the cursor. Without it (Linux) the input region is set to
/// the island itself, or to the whole wake strip while collapsed.
pub fn refresh_click_through(app: &AppHandle, gate: &PollGate) {
    if platform::CURSOR_POLL {
        set_ignore_cursor(app, false);
        gate.forget_ignore_state();
        return;
    }
    let Some(win) = window(app) else { return };
    let region = if gate.collapsed.load(Ordering::Relaxed) {
        // The wake strip itself, never "the whole window": if the window ever
        // fails to shrink to the strip, the rest of it must not swallow clicks
        // meant for whatever sits under the top of the screen.
        Some((0.0, 0.0, STRIP_W, STRIP_H))
    } else {
        // Classic's island, else around the Plain theme's areas (one region only here).
        let mut r = *gate.rect.locked();
        if r.w <= 0.0 {
            r = around(&gate.areas.locked()).unwrap_or_default();
        }
        if r.w <= 0.0 {
            // Nothing drawn yet: nothing takes the mouse.
            Some((0.0, 0.0, 0.0, 0.0))
        } else {
            let x0 = (r.x - HIT_MARGIN).max(0.0);
            let y0 = (r.y - HIT_MARGIN).max(0.0);
            let x1 = r.x + r.w + HIT_MARGIN;
            let y1 = r.y + r.h + HIT_MARGIN;
            Some((x0, y0, x1 - x0, y1 - y0))
        }
    };
    platform::set_input_region(&win, region);
}

pub fn set_ignore_cursor(app: &AppHandle, ignore: bool) {
    if let Some(win) = window(app) {
        let _ = win.set_ignore_cursor_events(ignore);
    }
}

#[cfg(test)]
mod poll_tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    use crate::supervisor::testing::{until, Supervised};
    use crate::supervisor::{Schedule, State};

    #[test]
    fn plain_covers_the_work_area_and_classic_keeps_its_panel() {
        let screen = Frame { x: 1920, y: 0, w: 2560, h: 1440 };
        assert_eq!(top_centre(screen, 1.0, (PANEL_W, PANEL_H)), Frame { x: 2760, y: 0, w: 880, h: 800 });
        assert_eq!(top_centre(screen, 1.5, (PANEL_W, PANEL_H)), Frame { x: 2540, y: 0, w: 1320, h: 1200 });
        let work = Frame { h: 1392, ..screen };
        assert_eq!(over_work_area(screen, work), work, "the taskbar stays free");
        assert_eq!(over_work_area(screen, screen), Frame { h: 1439, ..screen }, "never exactly the screen");
        assert_eq!(over_work_area(screen, Frame { w: 0, h: 0, ..screen }), Frame { h: 1439, ..screen });
    }

    #[test]
    fn a_drag_finds_plain_near_its_bar_only_and_classic_anywhere_on_its_panel() {
        let gate = PollGate::new();
        let size = (1920.0, 1040.0);
        assert!(gate.takes_drag(900.0, 700.0, size));
        assert!(!gate.takes_drag(-1.0, 700.0, size));
        gate.plain.store(true, Ordering::Relaxed);
        gate.set_areas(vec![IslandRect { x: 700.0, y: 16.0, w: 500.0, h: 50.0 }]);
        assert!(gate.takes_drag(700.0, 100.0, size), "near the bar");
        assert!(!gate.takes_drag(900.0, 700.0, size), "a selection in another app stays its own");
    }

    #[test]
    fn a_page_that_loads_again_leaves_no_area_behind() {
        let gate = PollGate::new();
        gate.set_rect(IslandRect { x: 0.0, y: 0.0, w: 50.0, h: 10.0 });
        gate.set_areas(vec![IslandRect { x: 0.0, y: 0.0, w: 1920.0, h: 1040.0 }]);
        gate.forget_shape();
        assert!(!gate.takes(10.0, 5.0) && !gate.takes(900.0, 700.0));
        assert!(gate.dirty.load(Ordering::Acquire), "the poll decides again without a move");
    }

    #[test]
    fn the_window_takes_the_mouse_over_any_area_and_nowhere_else() {
        let gate = PollGate::new();
        assert!(!gate.takes(10.0, 10.0), "nothing drawn yet");
        gate.set_areas(vec![IslandRect { x: 500.0, y: 0.0, w: 20.0, h: 20.0 }, IslandRect { x: 300.0, y: 100.0, w: 400.0, h: 50.0 }]);
        assert!(gate.takes(510.0, 10.0));
        assert!(gate.takes(310.0, 120.0));
        assert!(gate.takes(500.0 - HIT_MARGIN, 0.0), "the margin counts");
        assert!(!gate.takes(100.0, 10.0), "beside the dot the click goes below");
        assert!(!gate.takes(510.0, 400.0));
        gate.set_areas(Vec::new());
        assert!(!gate.takes(510.0, 10.0));
        gate.set_rect(IslandRect { x: 0.0, y: 0.0, w: 50.0, h: 10.0 });
        assert!(gate.takes(10.0, 5.0), "Classic's island still counts");
    }

    #[test]
    fn a_sent_area_must_be_finite_and_have_a_size() {
        assert!(IslandRect::sent(1.0, 2.0, 3.0, 4.0).is_some());
        assert!(IslandRect::sent(f64::NAN, 2.0, 3.0, 4.0).is_none());
        assert!(IslandRect::sent(1.0, 2.0, f64::INFINITY, 4.0).is_none());
        assert!(IslandRect::sent(1.0, 2.0, 0.0, 4.0).is_none());
        assert!(IslandRect::sent(1.0, 2.0, 3.0, -4.0).is_none());
        let both = [IslandRect { x: 10.0, y: 0.0, w: 10.0, h: 10.0 }, IslandRect { x: 0.0, y: 20.0, w: 5.0, h: 5.0 }];
        assert_eq!(around(&both), Some(IslandRect { x: 0.0, y: 0.0, w: 20.0, h: 25.0 }));
        assert_eq!(around(&[]), None);
    }

    #[test]
    fn released_the_next_tick_decides_click_through_again() {
        let gate = PollGate::new();
        gate.set_rect(IslandRect { x: 1.0, y: 2.0, w: 3.0, h: 4.0 });
        gate.ignoring.store(true, Ordering::Relaxed);
        gate.forget_ignore_state();
        // As the window is then: it takes the mouse. The island's shape stays.
        assert!(!gate.ignoring.load(Ordering::Relaxed));
        assert_eq!(gate.rect.locked().w, 3.0);
    }

    struct Trial {
        gate: PollGate,
        starts: AtomicUsize,
        ticks: AtomicUsize,
    }

    #[test]
    fn a_poll_that_panics_starts_again_with_its_gate_and_parks_while_hidden() {
        let trial = Arc::new(Trial { gate: PollGate::new(), starts: AtomicUsize::new(0), ticks: AtomicUsize::new(0) });
        let part = Part {
            name: supervisor::ISLAND,
            start: |trial: &Arc<Trial>, run| {
                let trial = trial.clone();
                run.thread(move || {
                    let first = trial.starts.fetch_add(1, Ordering::SeqCst) == 0;
                    loop {
                        trial.gate.wait_until_active();
                        // With the gate's lock held, the worst moment for it.
                        let active = trial.gate.active.locked();
                        assert!(!first, "in the poll");
                        trial.ticks.fetch_add(1, Ordering::SeqCst);
                        drop(active);
                        std::thread::sleep(Duration::from_millis(1));
                    }
                })
            },
            release: |trial: &Arc<Trial>, down| {
                trial.gate.forget_ignore_state();
                // Hidden while the part is down.
                trial.gate.set_active(false);
                down
            },
            failed: |_, _| {},
        };
        let waits = [Duration::from_millis(5); 3];
        let parts = Supervised::new(trial.clone(), vec![part], Schedule { waits, quiet: Duration::from_secs(600) }, |_| {});
        parts.want(supervisor::ISLAND, true);
        trial.gate.set_active(true);
        until(|| trial.starts.load(Ordering::SeqCst) == 2 && parts.state(supervisor::ISLAND) == State::Running);
        // Hidden: parked, and nothing wakes the supervisor either.
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(trial.ticks.load(Ordering::SeqCst), 0);
        assert_eq!(parts.wakes_up(), None);
        trial.gate.set_active(true);
        until(|| trial.ticks.load(Ordering::SeqCst) > 1);
        trial.gate.set_active(false);
        parts.close();
    }
}
