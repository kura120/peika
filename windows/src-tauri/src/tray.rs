// Notification-area icon: Open, Settings (the bar's own), Pause, Quit. Its
// picture is tray_icon.rs. Every item but Quit is the island page's to act on.

use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::i18n::{n_, t};
use crate::island::WINDOW_LABEL;
use crate::lock::MutexExt;

pub const TRAY_ID: &str = "peika";

/// The menu's items, id and English label, in order. The labels are shown in
/// the interface language (i18n.rs) and follow it when it changes.
const ITEMS: [(&str, &str); 4] = [
    ("open", n_("Open Koro")),
    // "Open Koro" above is the bar: this one stays "Settings…".
    ("settings", n_("Settings…")),
    ("pause", n_("Pause")),
    ("quit", n_("Quit")),
];

/// Kept so a language change relabels the menu without rebuilding the tray.
struct Items(Mutex<Labelled>);

/// The menu's items, each with its English label.
type Labelled = Vec<(&'static str, MenuItem<Wry>)>;

/// The menu, and its items by English label.
fn menu(app: &AppHandle) -> tauri::Result<(Menu<Wry>, Labelled)> {
    let menu = Menu::new(app)?;
    let mut items = Vec::new();
    for (id, label) in ITEMS {
        let item = MenuItem::with_id(app, id, t(label), true, None::<&str>)?;
        // A line after Open, and one before Quit.
        if matches!(id, "settings" | "quit") {
            menu.append(&PredefinedMenuItem::separator(app)?)?;
        }
        menu.append(&item)?;
        items.push((label, item));
    }
    Ok((menu, items))
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let (menu, items) = menu(app)?;
    app.manage(Items(Mutex::new(items)));

    crate::tray_icon::start(app);
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(crate::tray_icon::now())
        .tooltip("Koro")
        .menu(&menu)
        .on_menu_event(|app: &AppHandle, event| match event.id.as_ref() {
            "quit" => crate::stop::quit(app),
            id => {
                let _ = app.emit_to(WINDOW_LABEL, "tray", id.to_string());
            }
        })
        .build(app)?;
    Ok(())
}

/// Relabels the menu in the current language.
pub fn retitle(app: &AppHandle) {
    let Some(items) = app.try_state::<Items>() else { return };
    for (label, item) in items.0.locked().iter() {
        let _ = item.set_text(t(label));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_menu_is_open_settings_pause_and_quit() {
        assert_eq!(ITEMS.map(|(id, _)| id), ["open", "settings", "pause", "quit"]);
    }
}
