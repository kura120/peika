// Notification-area icon: Open, Weekly recap, Wardrobe, Settings (the Peika
// window), Pause, Quit. With the Plain theme, no Weekly recap and no Wardrobe.

use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::i18n::{n_, t};
use crate::island::WINDOW_LABEL;
use crate::lock::MutexExt;

const TRAY_ID: &str = "peika";

/// The menu's items, id and English label, in order. The labels are shown in
/// the interface language (i18n.rs) and follow it when it changes.
const ITEMS: [(&str, &str); 6] = [
    ("open", n_("Open Peika")),
    ("recap", n_("Weekly recap")),
    ("wardrobe", n_("Wardrobe…")),
    // "Open Peika" above is the island: this one stays "Settings…".
    ("settings", n_("Settings…")),
    ("pause", n_("Pause")),
    ("quit", n_("Quit")),
];

/// Kept so a language change relabels the menu without rebuilding the tray,
/// and replaced when the theme changes the menu.
struct Items(Mutex<Labelled>);

/// The menu's items, each with its English label.
type Labelled = Vec<(&'static str, MenuItem<Wry>)>;

/// The items shown with this theme: Plain has no weekly recap and no wardrobe.
fn shown(plain: bool) -> Vec<(&'static str, &'static str)> {
    ITEMS.into_iter().filter(|(id, _)| !(plain && matches!(*id, "recap" | "wardrobe"))).collect()
}

/// The menu for this theme, and its items by English label.
fn menu(app: &AppHandle, plain: bool) -> tauri::Result<(Menu<Wry>, Labelled)> {
    let mut items = Vec::new();
    for (id, label) in shown(plain) {
        items.push((id, label, MenuItem::with_id(app, id, t(label), true, None::<&str>)?));
    }
    let menu = Menu::new(app)?;
    // A line after the first group (Open, Weekly recap), and one before Quit.
    let mut first_group = true;
    for (id, _, item) in &items {
        let opens_group = (first_group && !matches!(*id, "open" | "recap")) || *id == "quit";
        if opens_group {
            first_group = false;
            menu.append(&PredefinedMenuItem::separator(app)?)?;
        }
        menu.append(item)?;
    }
    Ok((menu, items.into_iter().map(|(_, label, item)| (label, item)).collect()))
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let (menu, items) = menu(app, crate::theme::plain_now(app))?;
    app.manage(Items(Mutex::new(items)));

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Peika")
        .menu(&menu)
        .on_menu_event(|app: &AppHandle, event| match event.id.as_ref() {
            "quit" => crate::stop::quit(app),
            "settings" => crate::show_window(app, None),
            id => {
                let _ = app.emit_to(WINDOW_LABEL, "tray", id.to_string());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

/// The menu again, for the theme in use now.
pub fn refresh(app: &AppHandle) {
    let (Some(tray), Some(held)) = (app.tray_by_id(TRAY_ID), app.try_state::<Items>()) else { return };
    let Ok((menu, items)) = menu(app, crate::theme::plain_now(app)) else { return };
    if tray.set_menu(Some(menu)).is_ok() {
        *held.0.locked() = items;
    }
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
    fn plain_hides_the_recap_and_the_wardrobe_and_keeps_the_rest_in_order() {
        let ids = |plain| shown(plain).into_iter().map(|(id, _)| id).collect::<Vec<_>>();
        assert_eq!(ids(false), ["open", "recap", "wardrobe", "settings", "pause", "quit"]);
        assert_eq!(ids(true), ["open", "settings", "pause", "quit"]);
    }
}
