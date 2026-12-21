// Peika's design prototype (dev/proto.html) in a real desktop window, over the
// owner's own desktop. Design and interactivity only: none of the app runs —
// no hooks, no settings, no single instance, its own identifier and WebView2
// data (dev.kura120.peika.proto), so it never meets an installed Peika.
//
// One transparent, borderless, always-on-top window covers the primary
// monitor's work area (the taskbar stays usable). It is click-through except
// over what the page reports as interactive (dev/proto/desktop.ts): the bar,
// its pills, menus and panels, or the whole window while a scrim (Home, a
// request) or the Quiet video covers the screen. The switch is the island's
// (src-tauri/src/island.rs): a cursor poll flips set_ignore_cursor_events from
// the cursor against those rects, with a small margin so a moving cursor finds
// the flag already off when it reaches a button. Near the bar, where the window
// is click-through and the page hears nothing, the poll sends the page the
// cursor ("cursor", as island.rs does) for the bar's rim light.
//
// With PEIKA_PROTO_PAGE=glass (`npm run glass:desktop`) the window loads the
// Peika glass test page (dev/glass.html, its desktop side dev/glass-desktop.ts)
// instead: the theme shell on its stand-in host, with the same shape and cursor.
//
// Quit: Ctrl+C in the terminal, Ctrl+Alt+Q in the window, or the tray icon.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "proto";
/// Logical pixels around a rect that already take the mouse (island.rs uses the same idea).
const HIT_MARGIN: f64 = 6.0;
/// Around the bar, the zone where a file dragged from elsewhere finds the window.
const DROP_MARGIN: f64 = 60.0;
const POLL: Duration = Duration::from_millis(16);
/// Around the bar, in stage pixels (times the page's scale), where the page
/// hears the cursor while the window is click-through. The rim light reaches 160.
const NEAR: f64 = 200.0;

/// The page the window loads, from PEIKA_PROTO_PAGE: "glass" is the glass test
/// page, anything else (or nothing) the prototype. Only these two: the window
/// never loads a path it is handed.
fn page(choice: Option<&str>) -> (&'static str, &'static str) {
    match choice.map(str::trim) {
        Some("glass") => ("dev/glass.html", "Peika glass"),
        _ => ("dev/proto.html", "Peika prototype"),
    }
}

/// A rect in the page's CSS pixels: x, y, width, height.
type Rect = [f64; 4];

/// What the page last reported (desktop.ts).
#[derive(Deserialize, Clone)]
struct Shape {
    /// Everything that takes the mouse.
    rects: Vec<Rect>,
    /// A scrim or a full-screen cover is up: the whole window takes the mouse.
    full: bool,
    /// The bar, where a dragged file may land.
    drop: Option<Rect>,
    /// The page's scale (the stage fitted to the screen, times Settings → Size).
    #[serde(default = "one")]
    scale: f64,
}

fn one() -> f64 {
    1.0
}

impl Default for Shape {
    fn default() -> Self {
        Shape { rects: Vec::new(), full: false, drop: None, scale: 1.0 }
    }
}

/// The cursor, in the window's logical pixels (the page's CSS pixels).
#[derive(Serialize, Clone, Copy)]
struct Cursor {
    x: f64,
    y: f64,
}

#[derive(Default)]
struct Hit {
    shape: Mutex<Shape>,
    /// Bumped when the shape changes, so the poll decides again even if the cursor did not move.
    dirty: AtomicBool,
}

fn inside(r: &Rect, x: f64, y: f64, m: f64) -> bool {
    r[2] > 0.0 && r[3] > 0.0 && x >= r[0] - m && x <= r[0] + r[2] + m && y >= r[1] - m && y <= r[1] + r[3] + m
}

/// Whether the window takes the mouse at (x, y), window-logical pixels.
fn accepts(s: &Shape, x: f64, y: f64, button_down: bool) -> bool {
    if s.full {
        return true;
    }
    if s.rects.iter().any(|r| inside(r, x, y, HIT_MARGIN)) {
        return true;
    }
    // A file being dragged has to be able to find us: WS_EX_TRANSPARENT (what
    // click-through is on Windows) hides the window from WindowFromPoint, so
    // OLE would find no drop target. As in island.rs, a held button takes the
    // mouse — but only near the bar, or files could no longer be dropped
    // anywhere else on the screen while the prototype runs.
    button_down && s.drop.is_some_and(|r| inside(&r, x, y, DROP_MARGIN))
}

/// Whether the page should hear the cursor at (x, y): near the shown bar, with
/// no scrim up (then the whole window takes the mouse and the page hears it).
fn near_bar(s: &Shape, x: f64, y: f64) -> bool {
    !s.full && s.drop.is_some_and(|r| inside(&r, x, y, NEAR * s.scale.max(0.1)))
}

#[tauri::command]
fn set_shape(app: AppHandle, shape: Shape, hit: State<'_, Arc<Hit>>) {
    if std::env::var_os("PEIKA_PROTO_DEBUG").is_some() {
        eprintln!("peika-proto: full={} scale={} rects={:?}", shape.full, shape.scale, shape.rects);
    }
    let covers = shape.full;
    let was = match hit.shape.lock() {
        Ok(mut s) => std::mem::replace(&mut *s, shape).full,
        Err(_) => covers,
    };
    // A scrim coming up (Home, Settings, a request) takes the mouse now, not at
    // the poll's next tick: click-through on Windows is WS_EX_LAYERED |
    // WS_EX_TRANSPARENT, and taking it off re-frames the window (tao,
    // SWP_FRAMECHANGED). Landing a frame or two into the opening, that could
    // hold the scrim's fade back while the cards were already growing in.
    // desktop.ts reports before the opening's first frame, so it lands first.
    if covers && !was {
        if let Some(win) = app.get_webview_window(LABEL) {
            let _ = win.set_ignore_cursor_events(false);
        }
    }
    hit.dirty.store(true, Ordering::Relaxed);
}

/// The page's zoom (the glass page: the theme sized to the screen as the
/// prototype's stage is, times Settings → Size). Kept within what WebView2 takes.
#[tauri::command]
fn set_zoom(app: AppHandle, level: f64) {
    if !level.is_finite() {
        return;
    }
    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.set_zoom(level.clamp(0.25, 5.0));
    }
}

/// The window's inner size in its logical px: what the page would measure unzoomed.
#[tauri::command]
fn window_size(app: AppHandle) -> Option<(f64, f64)> {
    let win = app.get_webview_window(LABEL)?;
    let size = win.inner_size().ok()?;
    let scale = win.scale_factor().unwrap_or(1.0);
    Some((size.width as f64 / scale, size.height as f64 / scale))
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

#[cfg(windows)]
fn left_button_down() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn GetAsyncKeyState(vkey: i32) -> i16;
    }
    const VK_LBUTTON: i32 = 0x01;
    // SAFETY: `GetAsyncKeyState` takes a plain virtual-key code by value and no pointer.
    let state = unsafe { GetAsyncKeyState(VK_LBUTTON) };
    (state as u16 & 0x8000) != 0
}

#[cfg(not(windows))]
fn left_button_down() -> bool {
    false
}

/// Flips click-through from the cursor, ~60 times a second. The page does no
/// polling: it only reports its shape when it changes.
fn poll(app: AppHandle, hit: Arc<Hit>) {
    let mut ignoring: Option<bool> = None;
    let mut last = (f64::MIN, f64::MIN, false);
    // The last cursor sent to the page, and whether the page was hearing it.
    let mut sent = (f64::MIN, f64::MIN);
    let mut hearing = false;
    loop {
        std::thread::sleep(POLL);
        let Some(win) = app.get_webview_window(LABEL) else { return };
        let Ok(cursor) = app.cursor_position() else { continue };
        let down = left_button_down();
        let changed = hit.dirty.swap(false, Ordering::Relaxed);
        if !changed && (cursor.x - last.0).abs() < 1.0 && (cursor.y - last.1).abs() < 1.0 && down == last.2 {
            continue;
        }
        last = (cursor.x, cursor.y, down);
        let Ok(origin) = win.inner_position() else { continue };
        let scale = win.scale_factor().unwrap_or(1.0);
        let x = (cursor.x - origin.x as f64) / scale;
        let y = (cursor.y - origin.y as f64) / scale;
        let (accept, near) = match hit.shape.lock() {
            Ok(s) => (accepts(&s, x, y, down), near_bar(&s, x, y)),
            Err(_) => (false, false),
        };
        if ignoring != Some(!accept) {
            ignoring = Some(!accept);
            let _ = win.set_ignore_cursor_events(!accept);
        }
        // Click-through near the bar: the page hears the cursor from here, and
        // once more as it leaves the zone, so the rim light fades out. Only
        // when it moved; nothing at all while the cursor is still or far.
        let hear = near && !accept;
        if (hear || hearing) && (x, y) != sent {
            sent = (x, y);
            let _ = win.emit("cursor", Cursor { x, y });
        }
        hearing = hear;
    }
}

fn open_window(app: &AppHandle) -> tauri::Result<()> {
    // The primary monitor's work area: the taskbar stays the taskbar's.
    let monitor = app.primary_monitor()?.or(app.available_monitors()?.into_iter().next());
    let (pos, size, scale) = match &monitor {
        Some(m) => {
            let w = m.work_area();
            (w.position, w.size, m.scale_factor())
        }
        None => (PhysicalPosition::new(0, 0), PhysicalSize::new(1440, 900), 1.0),
    };
    let choice = std::env::var("PEIKA_PROTO_PAGE").ok();
    let (path, title) = page(choice.as_deref());
    let win = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App(path.into()))
        .title(title)
        .position(pos.x as f64 / scale, pos.y as f64 / scale)
        .inner_size(size.width as f64 / scale, size.height as f64 / scale)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        // As the real app: sounds may play before the first click (the start-up cue).
        .additional_browser_args("--autoplay-policy=no-user-gesture-required")
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .maximizable(false)
        .minimizable(false)
        // Shown without taking the keyboard; a click on the bar activates it,
        // so typing and Ctrl K work there.
        .focused(false)
        // WebView2's own drop target: HTML5 drag events reach the page.
        .disable_drag_drop_handler()
        .visible(true)
        .build()?;
    // The logical numbers above are rounded through the scale: pin it exactly.
    let _ = win.set_position(pos);
    let _ = win.set_size(size);
    // Click-through until the page says where it takes the mouse.
    let _ = win.set_ignore_cursor_events(true);
    Ok(())
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let quit = MenuItem::with_id(app, "quit", "Quit prototype", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&quit])?;
    let mut builder = TrayIconBuilder::with_id("peika-proto")
        .tooltip("Peika prototype")
        .menu(&menu)
        .on_menu_event(|app: &AppHandle, event| {
            if event.id.as_ref() == "quit" {
                app.exit(0);
            }
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

fn main() {
    let hit = Arc::new(Hit::default());
    let result = tauri::Builder::default()
        .manage(hit.clone())
        .invoke_handler(tauri::generate_handler![set_shape, set_zoom, window_size, quit])
        .setup(move |app| {
            let handle = app.handle().clone();
            open_window(&handle)?;
            if let Err(err) = tray(&handle) {
                eprintln!("peika-proto: no tray icon ({err}); quit with Ctrl+Alt+Q or Ctrl+C");
            }
            std::thread::spawn(move || poll(handle, hit));
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(err) = result {
        eprintln!("peika-proto: {err}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar() -> Shape {
        Shape { rects: vec![[470.0, 8.0, 500.0, 52.0]], full: false, drop: Some([470.0, 8.0, 500.0, 52.0]), scale: 1.0 }
    }

    #[test]
    fn only_the_bar_takes_the_mouse() {
        let s = bar();
        assert!(accepts(&s, 600.0, 30.0, false));
        assert!(accepts(&s, 466.0, 30.0, false), "the margin");
        assert!(!accepts(&s, 300.0, 30.0, false));
        assert!(!accepts(&s, 600.0, 400.0, false));
    }

    #[test]
    fn a_scrim_takes_the_whole_window() {
        let s = Shape { full: true, ..bar() };
        assert!(accepts(&s, 10.0, 800.0, false));
    }

    #[test]
    fn a_held_button_takes_the_mouse_near_the_bar_only() {
        let s = bar();
        assert!(accepts(&s, 600.0, 100.0, true));
        assert!(!accepts(&s, 600.0, 100.0, false));
        assert!(!accepts(&s, 100.0, 700.0, true), "drops elsewhere on the screen still work");
    }

    #[test]
    fn an_empty_rect_takes_nothing() {
        let s = Shape { rects: vec![[10.0, 10.0, 0.0, 0.0]], drop: None, ..bar() };
        assert!(!accepts(&s, 10.0, 10.0, true));
    }

    #[test]
    fn the_page_hears_the_cursor_near_the_bar_only() {
        let s = bar();
        assert!(near_bar(&s, 600.0, 200.0), "under the bar, within reach");
        assert!(!near_bar(&s, 600.0, 300.0), "too far");
        assert!(!near_bar(&Shape { full: true, ..bar() }, 600.0, 100.0), "a scrim: the page hears it itself");
        assert!(!near_bar(&Shape { drop: None, ..bar() }, 600.0, 100.0), "no bar shown");
        assert!(near_bar(&Shape { scale: 1.5, ..bar() }, 600.0, 300.0), "the reach scales with the page");
    }

    #[test]
    fn the_page_is_the_prototype_unless_glass_is_asked_for() {
        assert_eq!(page(None).0, "dev/proto.html");
        assert_eq!(page(Some("glass")).0, "dev/glass.html");
        assert_eq!(page(Some(" glass\n")).0, "dev/glass.html");
        assert_eq!(page(Some("../../secret.html")).0, "dev/proto.html", "never a path it is handed");
        assert_eq!(page(Some("")).0, "dev/proto.html");
    }

    #[test]
    fn an_old_page_without_a_scale_reads_as_one() {
        let s: Shape = serde_json::from_str(r#"{"rects":[],"full":false,"drop":null}"#).unwrap();
        assert_eq!(s.scale, 1.0);
    }
}
