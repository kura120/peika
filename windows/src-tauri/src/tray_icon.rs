// The tray's glyph: the dog's head, white on a dark taskbar and ink on a light
// one. It says one thing at a time, the most pressing first: an amber dot when
// something waits for you, an arc while Peika listens to a command, dimmed in
// Quiet or while paused.
//
// The glyphs are drawn by scripts/gen-icons.mjs, white, at the sizes Windows
// asks for at 100, 125, 150, 200 and 300 %.

use std::sync::Mutex;

use tauri::image::Image;
use tauri::{include_image, AppHandle, Listener, Manager};

use crate::lock::MutexExt;

/// The glyph's colour on a light taskbar.
const INK: [u8; 3] = [28, 30, 34];
/// How much of it is left in Quiet, in 255ths.
const QUIET: u16 = 115;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Glyph {
    Idle,
    Needs,
    Listening,
    Quiet,
}

/// What the glyph is chosen from.
#[derive(Clone, Copy, PartialEq, Eq, Default)]
struct Facts {
    needs: bool,
    listening: bool,
    quiet: bool,
    light: bool,
}

impl Facts {
    fn glyph(self) -> Glyph {
        if self.needs {
            Glyph::Needs
        } else if self.listening {
            Glyph::Listening
        } else if self.quiet {
            Glyph::Quiet
        } else {
            Glyph::Idle
        }
    }
}

static FACTS: Mutex<Facts> = Mutex::new(Facts { needs: false, listening: false, quiet: false, light: false });

macro_rules! sizes {
    ($($path:literal),*) => { [$(include_image!($path)),*] };
}

static IDLE: [Image<'static>; 5] =
    sizes!("icons/tray/idle-16.png", "icons/tray/idle-20.png", "icons/tray/idle-24.png", "icons/tray/idle-32.png", "icons/tray/idle-48.png");
static NEEDS: [Image<'static>; 5] =
    sizes!("icons/tray/needs-16.png", "icons/tray/needs-20.png", "icons/tray/needs-24.png", "icons/tray/needs-32.png", "icons/tray/needs-48.png");
static LISTENING: [Image<'static>; 5] = sizes!(
    "icons/tray/listening-16.png",
    "icons/tray/listening-20.png",
    "icons/tray/listening-24.png",
    "icons/tray/listening-32.png",
    "icons/tray/listening-48.png"
);

/// The glyph's pixels, for a notification area whose icons are `side` pixels wide.
fn pixels(glyph: Glyph, light: bool, side: u32) -> Image<'static> {
    let set = match glyph {
        Glyph::Idle | Glyph::Quiet => &IDLE,
        Glyph::Needs => &NEEDS,
        Glyph::Listening => &LISTENING,
    };
    let drawn = set.iter().find(|image| image.width() >= side).unwrap_or(&set[set.len() - 1]);
    let mut rgba = drawn.rgba().to_vec();
    for pixel in rgba.chunks_exact_mut(4) {
        // Only the dog changes colour: the dot stays amber.
        if light && pixel[..3] == [255, 255, 255] {
            pixel[..3].copy_from_slice(&INK);
        }
        if glyph == Glyph::Quiet {
            pixel[3] = (u16::from(pixel[3]) * QUIET / 255) as u8;
        }
    }
    Image::new_owned(rgba, drawn.width(), drawn.height())
}

/// The glyph for now; tray.rs builds the icon with it.
pub fn now() -> Image<'static> {
    let facts = *FACTS.locked();
    pixels(facts.glyph(), facts.light, system::side())
}

/// Notes what changed, and redraws when the glyph is another. Never waits: voice and the requests call it.
fn note(app: &AppHandle, change: impl FnOnce(&mut Facts)) {
    {
        let mut facts = FACTS.locked();
        let before = *facts;
        change(&mut facts);
        if (facts.glyph(), facts.light) == (before.glyph(), before.light) {
            return;
        }
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(tray) = handle.tray_by_id(crate::tray::TRAY_ID) {
            let _ = tray.set_icon(Some(now()));
        }
    });
}

/// Whether a request waits for an answer.
pub fn needs(app: &AppHandle, on: bool) {
    note(app, |facts| facts.needs = on);
}

/// A phase of the voice (voice/mod.rs): between the wake phrase and the end of the sentence it listens.
pub fn voice_phase(app: &AppHandle, phase: &str) {
    listening(app, matches!(phase, "woke" | "partial" | "hearing"));
}

pub fn listening(app: &AppHandle, on: bool) {
    note(app, |facts| facts.listening = on);
}

/// Paused, or Quiet in the Plain theme.
pub fn follow_quiet(app: &AppHandle) {
    let paused = crate::integrations::PAUSED.load(std::sync::atomic::Ordering::Relaxed);
    let quiet = crate::theme::plain_now(app) && app.try_state::<crate::Shared>().is_some_and(|shared| shared.settings.locked().plain.quiet);
    note(app, |facts| facts.quiet = paused || quiet);
}

/// Before the icon is made: what it shows first, and what it follows.
pub fn start(app: &AppHandle) {
    FACTS.locked().light = system::light();
    follow_quiet(app);
    let handle = app.clone();
    app.listen("settings-changed", move |_| follow_quiet(&handle));
    system::watch(app.clone());
}

#[cfg(windows)]
mod system {
    use tauri::AppHandle;
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegGetValueW, RegNotifyChangeKeyValue, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_NOTIFY, REG_NOTIFY_CHANGE_LAST_SET,
        RRF_RT_REG_DWORD,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSMICON};

    const PERSONALIZE: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");

    /// How wide Windows draws a notification icon.
    pub fn side() -> u32 {
        // SAFETY: takes a number and gives one back.
        let side = unsafe { GetSystemMetrics(SM_CXSMICON) };
        u32::try_from(side).unwrap_or(16)
    }

    /// Whether the taskbar is light: "Windows mode", not the apps' one. Dark when Windows does not say.
    pub fn light() -> bool {
        let mut value = 0u32;
        let mut size = size_of::<u32>() as u32;
        // SAFETY: both strings are static and end in nul; `value` and `size` live through the call, and `size` is the size of `value`.
        let read = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                PERSONALIZE,
                w!("SystemUsesLightTheme"),
                RRF_RT_REG_DWORD,
                None,
                Some((&raw mut value).cast()),
                Some(&mut size),
            )
        };
        read == ERROR_SUCCESS && value != 0
    }

    /// Follows the mode: the thread sleeps in Windows until that key changes.
    pub fn watch(app: AppHandle) {
        let spawned = std::thread::Builder::new().name("tray-theme".into()).spawn(move || {
            let mut key = HKEY::default();
            // SAFETY: the name is static and ends in nul; `key` lives through the call.
            let opened = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, PERSONALIZE, None, KEY_NOTIFY, &mut key) };
            if opened != ERROR_SUCCESS {
                return;
            }
            loop {
                let light = light();
                super::note(&app, |facts| facts.light = light);
                // SAFETY: `key` is open until the loop ends; without an event the call returns when the key changes.
                let changed = unsafe { RegNotifyChangeKeyValue(key, false, REG_NOTIFY_CHANGE_LAST_SET, None, false) };
                if changed != ERROR_SUCCESS {
                    break;
                }
            }
            // SAFETY: opened above, closed once and not used again.
            let _ = unsafe { RegCloseKey(key) };
        });
        if let Err(err) = spawned {
            crate::log::line(format!("tray: the taskbar's colour is not followed: {err}"));
        }
    }
}

#[cfg(not(windows))]
mod system {
    /// The panel scales it.
    pub fn side() -> u32 {
        32
    }

    /// Linux panels are dark unless the user's theme says so, and none tells the tray.
    pub fn light() -> bool {
        false
    }

    pub fn watch(_app: tauri::AppHandle) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_most_pressing_thing_is_shown() {
        let all = Facts { needs: true, listening: true, quiet: true, light: false };
        assert_eq!(all.glyph(), Glyph::Needs);
        assert_eq!(Facts { needs: false, ..all }.glyph(), Glyph::Listening);
        assert_eq!(Facts { needs: false, listening: false, ..all }.glyph(), Glyph::Quiet);
        assert_eq!(Facts::default().glyph(), Glyph::Idle);
    }

    #[test]
    fn each_size_is_drawn_and_the_next_one_up_is_taken() {
        for glyph in [Glyph::Idle, Glyph::Needs, Glyph::Listening, Glyph::Quiet] {
            for (side, width) in [(16, 16), (17, 20), (24, 24), (28, 32), (40, 48), (96, 48)] {
                let image = pixels(glyph, false, side);
                assert_eq!((image.width(), image.height()), (width, width), "{glyph:?} {side}");
            }
        }
    }

    #[test]
    fn a_light_taskbar_darkens_the_dog_and_keeps_the_dot_amber() {
        const AMBER: [u8; 3] = [227, 168, 87];
        for set in [&IDLE, &NEEDS, &LISTENING] {
            for image in set {
                let shown = image.rgba().chunks_exact(4).filter(|pixel| pixel[3] > 0);
                assert!(shown.clone().count() > 0);
                // White or amber and never a mix, or a light taskbar would leave pale specks.
                assert!(shown.clone().all(|pixel| pixel[..3] == [255, 255, 255] || pixel[..3] == AMBER));
            }
        }
        let light = pixels(Glyph::Needs, true, 16);
        let colours: Vec<[u8; 3]> = light.rgba().chunks_exact(4).filter(|p| p[3] > 0).map(|p| [p[0], p[1], p[2]]).collect();
        assert!(colours.contains(&AMBER) && colours.contains(&INK));
        assert!(!colours.contains(&[255, 255, 255]));
    }

    #[test]
    fn quiet_is_the_same_dog_dimmed() {
        let (idle, quiet) = (pixels(Glyph::Idle, false, 32), pixels(Glyph::Quiet, false, 32));
        let most = |image: &Image| image.rgba().chunks_exact(4).map(|pixel| pixel[3]).max();
        assert_eq!(most(&idle), Some(255));
        assert_eq!(most(&quiet), Some(115));
    }
}
