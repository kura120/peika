// Peika for Windows — app wiring and the commands the island calls.

mod agent_hooks;
mod agents;
mod chat;
mod claude;
mod claude_code;
mod claude_sessions;
#[cfg_attr(not(windows), allow(dead_code))]
mod capture;
mod clipboard;
mod codex_plan;
mod config_file;
mod conversations;
mod crypto;
mod desktop;
mod edge;
mod files;
mod flow;
mod github;
mod hooks;
mod i18n;
mod identity;
mod integrations;
mod island;
mod kernel;
mod local_chat;
mod lock;
mod log;
mod net;
mod openai_compat;
mod pipe;
mod platform;
#[cfg(target_os = "linux")]
mod portal;
mod recap;
mod repo_pulls;
mod secrets;
mod session_window;
mod settings;
mod shortcuts;
mod sounds;
mod speech;
mod spotify;
mod startup;
mod stop;
mod supervisor;
mod toast;
mod theme;
mod tray;
mod tray_icon;
mod voice;
mod web_search;
#[cfg(windows)]
mod webview_drop;
#[cfg_attr(not(windows), allow(dead_code))]
mod window_context;

use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_autostart::{ManagerExt, MacosLauncher};

use chat::{Chat, ModelInfo};
use files::DroppedFile;
use hooks::{HookPreview, HookStatus};
use island::{PollGate, ScreenInfo};
use lock::MutexExt;
use pipe::Pending;
use settings::Settings;
use startup::{Role, StartRecord, Unit};

pub struct Shared {
    pub settings: Mutex<Settings>,
    pub gate: Arc<PollGate>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootInfo {
    settings: Settings,
    screen: ScreenInfo,
    version: String,
    hook_path: String,
    /// False where the OS has no global cursor (Wayland): the page then reports
    /// the cursor from its own mouse events.
    cursor_poll: bool,
    /// The theme this run's island page loads (theme.rs): "classic" or "plain".
    theme: &'static str,
    /// A debug build only: the Plain page fails on purpose (`PEIKA_BREAK_THEME=1`).
    break_theme: bool,
}

#[tauri::command]
fn boot(app: AppHandle, shared: State<Shared>) -> BootInfo {
    let mut settings = shared.settings.locked().clone();
    // The real state of ~/.claude/settings.json wins over whatever we stored.
    let hooks_status = hooks::status();
    settings.hooks_installed = hooks_status.installed;
    settings.plan_relay_installed = hooks_status.plan_relay_installed;
    let screen = island::screen_info(&app, &settings.screen);
    BootInfo {
        settings,
        screen,
        version: env!("CARGO_PKG_VERSION").to_string(),
        hook_path: settings::hook_exe_path().to_string_lossy().to_string(),
        cursor_poll: platform::CURSOR_POLL,
        theme: theme::now(&app),
        break_theme: theme::break_theme(),
    }
}

#[tauri::command]
fn save_settings(app: AppHandle, shared: State<Shared>, settings: Settings) {
    let (mut screen_changed, mut autostart_changed, mut shortcuts_changed, mut theme_changed) = (false, false, false, false);
    let settings = settings::update(&shared.settings, |current| {
        screen_changed = current.screen != settings.screen;
        theme_changed = current.plain_theme() != settings.plain_theme();
        autostart_changed = current.autostart != settings.autostart;
        shortcuts_changed = current.shortcuts != settings.shortcuts;
        // Where Peika sits on the desktop is desktop.rs's to say, not a webview's.
        let mut settings = settings;
        settings.desktop_peika = current.desktop_peika.clone();
        // The count of failed starts is theme.rs's; a theme chosen anew starts from zero.
        settings.theme_failed_starts = if theme_changed { 0 } else { current.theme_failed_starts };
        // Nor what a newer build wrote that the page does not carry.
        settings.keep_unknown_from(current);
        *current = settings;
    });
    // Read by the kernel without a lock: new requests only.
    kernel::decisions_host::set_requests_in_window(theme::requests_in_window(&settings));
    if autostart_changed {
        let manager = app.autolaunch();
        let result = if settings.autostart { manager.enable() } else { manager.disable() };
        if let Err(err) = result {
            eprintln!("[peika] autostart: {err}");
        }
    }
    if theme_changed {
        // The island's page loads again, in the theme chosen; the window, the tray and requests follow it.
        theme::chosen(&app);
        theme::follow(&app, &settings);
    } else if screen_changed {
        let collapsed = shared.gate.collapsed.load(Ordering::Relaxed);
        island::apply_geometry(&app, &settings.screen, collapsed);
    }
    integrations::settings_saved(&app, &settings.active_integrations);
    crypto::settings_saved(&app, &settings.active_integrations);
    spotify::sync(&app, &settings.active_integrations);
    voice::sync(&app, &settings);
    flow::sync(&app, &settings);
    if shortcuts_changed {
        shortcuts::apply(&app, &settings.shortcuts);
    }
    if i18n::set_picked(&settings.language) {
        language_changed(&app);
    }
    // Keep the other window in step (island ⇄ settings window).
    let _ = app.emit("settings-changed", settings);
}

/// The island reports the system's languages at launch, for "System" in
/// Settings → Language (WebView2 and WebKitGTK know them best).
#[tauri::command]
fn set_system_languages(app: AppHandle, languages: Vec<String>) {
    if i18n::set_system(languages) {
        language_changed(&app);
    }
}

/// What Rust labels itself follows the new language: the tray menu and the
/// settings window's title. The webviews switch on their own.
fn language_changed(app: &AppHandle) {
    tray::retitle(app);
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.set_title("Peika");
    }
}

/// Hidden island → shrink the window to the invisible wake strip and park the
/// cursor poll; anything else → full panel and 60 Hz polling.
#[tauri::command]
fn set_collapsed(app: AppHandle, shared: State<Shared>, collapsed: bool) {
    let pref = shared.settings.locked().screen.clone();
    shared.gate.collapsed.store(collapsed, Ordering::Relaxed);
    island::apply_geometry(&app, &pref, collapsed);
    // The wake strip must always take the mouse, and a resize invalidates the flag.
    island::refresh_click_through(&app, &shared.gate);
    shared.gate.set_active(!collapsed);
    platform::set_pointer_watch(!collapsed);
}

/// The Plain theme pushes its press areas (window-logical px); Rust decides click-through from them.
#[tauri::command]
fn set_island_areas(app: AppHandle, shared: State<Shared>, areas: Vec<[f64; 4]>) {
    let areas = areas.iter().filter_map(|&[x, y, w, h]| island::IslandRect::sent(x, y, w, h)).take(island::MAX_AREAS).collect();
    shared.gate.set_areas(areas);
    if !platform::CURSOR_POLL {
        island::refresh_click_through(&app, &shared.gate);
    }
}

/// The front end pushes the island shape; Rust decides click-through from it.
#[tauri::command]
fn set_island_rect(app: AppHandle, shared: State<Shared>, x: f64, y: f64, width: f64, height: f64) {
    shared.gate.set_rect(island::IslandRect { x, y, w: width, h: height });
    // Without the cursor poll the input region is the click-through: it follows the island.
    if !platform::CURSOR_POLL {
        island::refresh_click_through(&app, &shared.gate);
    }
}

#[tauri::command]
fn focus_window(app: AppHandle, focused: bool) {
    let Some(win) = island::window(&app) else { return };
    // The window in front until now is the one the attach shortcut means.
    if focused {
        window_context::remember_front();
    }
    platform::set_activating(&win, focused);
    if focused {
        let _ = win.set_focus();
    }
}

/// Seconds since the user last touched the keyboard or the mouse; `None` where
/// the system cannot say (Linux), and then the "while you were away" card never
/// shows. The island asks only on a slow timer, and only while something
/// happened that the card would tell.
#[tauri::command]
fn idle_seconds() -> Option<u64> {
    platform::idle_seconds()
}

#[tauri::command]
fn reposition(app: AppHandle, shared: State<Shared>) {
    let pref = shared.settings.locked().screen.clone();
    let collapsed = shared.gate.collapsed.load(Ordering::Relaxed);
    island::apply_geometry(&app, &pref, collapsed);
}

/// Whether a fullscreen app or a presentation is in front (Windows only), asked
/// when an alert is about to open the island.
#[tauri::command]
fn user_busy() -> bool {
    platform::user_busy()
}

/// The displays the island can be pinned to, for Settings.
#[tauri::command]
fn list_monitors(app: AppHandle) -> Vec<island::MonitorChoice> {
    island::monitor_choices(&app)
}

#[tauri::command]
fn open_url(url: String) {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return;
    }
    platform::open_url(&url);
}

/// Voice's "write an email to …": the mail app, on a draft for the user to
/// read and send themselves. Nothing is sent from here, and what is handed to
/// the system is a `mailto:` address built here, never one that came whole
/// from a page: one recipient at most, everything else percent-encoded.
#[tauri::command]
fn open_mail_draft(to: String, subject: String, body: String) -> bool {
    match mail_draft(&to, &subject, &body) {
        Some(url) => {
            platform::open_url(&url);
            true
        }
        None => false,
    }
}

/// The `mailto:` address for a draft, or None when the recipient is not one address.
fn mail_draft(to: &str, subject: &str, body: &str) -> Option<String> {
    let to = to.trim();
    let address = |c: char| c.is_ascii_alphanumeric() || "._%+-@".contains(c);
    if !to.is_empty() && !(to.len() <= 254 && to.matches('@').count() == 1 && to.chars().all(address)) {
        return None;
    }
    let encode = |text: &str, most: usize| -> String {
        text.chars()
            .take(most)
            .flat_map(|c| {
                let mut bytes = [0u8; 4];
                c.encode_utf8(&mut bytes).bytes().collect::<Vec<u8>>()
            })
            .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
            .collect()
    };
    Some(format!("mailto:{to}?subject={}&body={}", encode(subject, 120), encode(body, 1500)))
}

/// "Open terminal" opens the working folder in VS Code when `code` is on PATH,
/// and falls back to the file manager otherwise.
#[tauri::command]
fn open_in_vscode(path: Option<String>) -> bool {
    // No shell anywhere near this. The path is a project folder chosen by
    // whoever is using Claude Code, and a shell would happily read `&`, `^`, `%`
    // or `$` in a folder name as syntax. Finding the launcher ourselves and
    // handing the path over as a separate argument keeps it a path.
    let path = path.filter(|p| !p.is_empty());
    // It arrives in a hook payload: only an existing folder, given by its full
    // path, goes any further. `code` would read `--something` as an option, and
    // xdg-open would launch a file with whatever handles its type.
    if let Some(p) = path.as_deref() {
        let p = std::path::Path::new(p);
        if !(p.is_absolute() && p.is_dir()) {
            return false;
        }
    }
    if let Some(code) = platform::find_on_path("code") {
        let mut cmd = Command::new(code);
        if let Some(p) = path.as_deref() {
            cmd.arg(p);
        }
        if platform::no_console(&mut cmd).spawn().is_ok() {
            return true;
        }
    }
    if let Some(p) = path.as_deref() {
        platform::reveal_folder(p);
    }
    false
}

/// "Open terminal": brings forward the terminal or editor window the session
/// runs in, when it was found (see session_window.rs); otherwise opens the
/// folder in VS Code, as before.
#[tauri::command]
fn open_session(session_id: Option<String>, path: Option<String>) -> bool {
    let Some(owners) = session_id.as_deref().and_then(session_window::lookup) else {
        return open_in_vscode(path);
    };
    let folder = path.as_deref().map(session_window::folder_name).unwrap_or_default().to_string();
    #[cfg(windows)]
    {
        if platform::focus_session_window(&owners, &folder) {
            return true;
        }
        open_in_vscode(path)
    }
    // Linux asks the display server, KWin or the terminal, which can take a
    // moment: never on the UI thread a sync command runs on. VS Code still
    // opens when none of them could bring the window forward.
    #[cfg(target_os = "linux")]
    {
        std::thread::spawn(move || {
            if !platform::focus_session_window(&owners, &folder) {
                open_in_vscode(path);
            }
        });
        true
    }
}

/// The Claude Desktop pill's target: the Claude app (Windows only — it has no
/// Linux build).
#[tauri::command]
fn open_claude_desktop() -> bool {
    platform::open_claude_desktop()
}

/// The file behind a live diff, if it may be handed to the editor: an existing
/// regular file given by its full path. Anything else — a relative path, a
/// folder, a path `code` could read as an option — goes no further.
fn diff_file(path: &str) -> Option<&std::path::Path> {
    let p = std::path::Path::new(path);
    (p.is_absolute() && p.is_file()).then_some(p)
}

/// The diff card's ↗: opens the edited file in VS Code when `code` is on PATH,
/// otherwise shows its folder. The file itself is never opened by its type —
/// xdg-open or Explorer would run a script that Claude just wrote.
#[tauri::command]
fn open_file_in_vscode(path: String) -> bool {
    let Some(file) = diff_file(&path) else { return false };
    if let Some(code) = platform::find_on_path("code") {
        let mut cmd = Command::new(code);
        cmd.arg(file);
        if platform::no_console(&mut cmd).spawn().is_ok() {
            return true;
        }
    }
    if let Some(folder) = file.parent().filter(|d| d.is_dir()) {
        platform::reveal_folder(&folder.to_string_lossy());
    }
    false
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    stop::quit(&app);
}

/// Tray → Pause. Paused means paused: the pollers stop talking to the network,
/// not just the island stopping showing things.
#[tauri::command]
fn set_paused(app: AppHandle, paused: bool) {
    integrations::set_paused(paused);
    voice::set_paused(paused);
    tray_icon::follow_quiet(&app);
}

/// Whether Peika is paused: `integrations::PAUSED` is the one switch, and the
/// island reads it at start, so a reload does not unpause it.
#[tauri::command]
fn is_paused() -> bool {
    integrations::PAUSED.load(std::sync::atomic::Ordering::Relaxed)
}

// ── Claude Code hooks ─────────────────────────────────────────────────────────

#[tauri::command]
fn hooks_status() -> HookStatus {
    hooks::status()
}

/// Pill ID → whether that agent's hooks reach Peika. Read-only.
#[tauri::command]
fn agent_hooks_status() -> std::collections::HashMap<String, bool> {
    agent_hooks::status()
}

/// Returns the diff the user has to look at before anything is written.
#[tauri::command]
fn hooks_preview(install: bool) -> Result<HookPreview, String> {
    hooks::preview(install)
}

/// Only ever called from an explicit click in the settings window.
#[tauri::command]
fn hooks_apply(
    app: AppHandle,
    shared: State<Shared>,
    install: bool,
    fingerprint: String,
) -> Result<String, String> {
    // The fingerprint comes from the preview the user actually looked at, so a
    // settings.json that changed in between is refused rather than overwritten.
    let backup = hooks::write(install, &fingerprint)?;
    let updated = settings::update(&shared.settings, |s| s.hooks_installed = install);
    let _ = app.emit("settings-changed", updated);
    Ok(backup)
}

// ── Other agents' hooks and plugins ──────────────────────────────────────────

#[tauri::command]
fn agent_hooks_list() -> Vec<agents::AgentStatus> {
    agents::list()
}

/// The diff the user has to look at before anything is written.
#[tauri::command]
fn agent_hooks_preview(agent: String, install: bool) -> Result<config_file::Plan, String> {
    agents::preview(&agent, install)
}

/// Only ever called from an explicit click in the settings window, with the
/// fingerprint of the preview the user looked at.
#[tauri::command]
fn agent_hooks_apply(agent: String, install: bool, fingerprint: String) -> Result<String, String> {
    let backups = agents::apply(&agent, install, &fingerprint)?;
    let done = if install { "installed" } else { "removed" };
    log::line(format!("agent hooks {done} for {agent}"));
    Ok(backups)
}

// ── Plan usage ────────────────────────────────────────────────────────────────

/// The diff of putting the plan usage relay into (or taking it out of) the
/// status line, before anything is written.
#[tauri::command]
fn status_line_preview(install: bool) -> Result<HookPreview, String> {
    hooks::status_line_preview(install)
}

/// Only ever called from an explicit click in the settings window.
#[tauri::command]
fn status_line_apply(
    app: AppHandle,
    shared: State<Shared>,
    install: bool,
    fingerprint: String,
) -> Result<String, String> {
    let backup = hooks::status_line_write(install, &fingerprint)?;
    let updated = settings::update(&shared.settings, |s| {
        s.plan_relay_installed = install;
        // As on the Mac: taking the relay out turns the pill off with it.
        if !install {
            s.show_plan_in_notch = false;
        }
    });
    let _ = app.emit("settings-changed", updated);
    Ok(backup)
}

/// Codex plan usage, asked of the Codex CLI (`codex app-server`) when its pill
/// shows. Off the main thread: it can take a few seconds.
#[tauri::command]
async fn codex_plan_usage() -> Option<serde_json::Value> {
    tauri::async_runtime::spawn_blocking(codex_plan::read).await.ok().flatten()
}

// ── Chat, files and secrets ───────────────────────────────────────────────────

/// The saved conversations, newest first, for the list in the chat view. Off
/// the main thread: it reads the start of many files, and Plain asks at its start.
#[tauri::command(async)]
fn conversations_list() -> Vec<conversations::Summary> {
    conversations::list()
}

/// A saved conversation to read, for the island's Chats: the chat stays on the
/// one it is on, and nothing is written. The island's window only.
#[tauri::command(async)]
fn conversation_read(webview: tauri::Webview, id: String) -> Result<conversations::Shown, String> {
    if webview.label() != island::WINDOW_LABEL {
        return Err("not allowed".to_string());
    }
    conversations::read(&id)
}

/// The pull requests of the folder Claude Code works in: the open ones on
/// GitHub and the local branches without one. Asked only when the list opens.
#[tauri::command]
async fn repo_pulls(shared: State<'_, Shared>) -> Result<repo_pulls::Pulls, String> {
    let dir = std::path::PathBuf::from(shared.settings.locked().claude_code_dir.trim());
    if !dir.is_absolute() || !dir.is_dir() {
        return Err(i18n::t("The folder picked for Claude Code is gone. Pick another one above the chat box."));
    }
    tauri::async_runtime::spawn_blocking(move || repo_pulls::read(&dir)).await.map_err(|e| e.to_string())?
}

/// The same for the folder a conversation works in, found from its id: a page
/// never names a folder to run git in.
#[tauri::command]
async fn conversation_pulls(webview: tauri::Webview, id: String) -> Result<repo_pulls::Pulls, String> {
    if webview.label() != island::WINDOW_LABEL {
        return Err("not allowed".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = conversations::dir_of(&id).map(std::path::PathBuf::from).filter(|dir| dir.is_absolute() && dir.is_dir());
        dir.map_or_else(|| Ok(repo_pulls::Pulls::default()), |dir| repo_pulls::read(&dir))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The models a provider offers, for the picker in the chat view. Only asked
/// once the user picked that provider, and only with its key or address.
#[tauri::command]
async fn chat_models(shared: State<'_, Shared>, provider: String) -> Result<Vec<ModelInfo>, String> {
    let settings = shared.settings.locked().clone();
    chat::models(&settings, &provider).await
}

/// Peika says this out loud, when speaking is on in Settings → Voice.
#[tauri::command]
fn voice_say(shared: State<Shared>, text: String) {
    let pref = shared.settings.locked().voice.clone();
    voice::say(&pref, &text);
}

/// What a spoken sentence means, asked of the model server chosen for voice:
/// the tool calls it proposes, or its answer. The island decides what is done.
#[tauri::command]
async fn voice_brain(
    app: AppHandle,
    shared: State<'_, Shared>,
    system: String,
    said: String,
    tools: serde_json::Value,
    history: Option<Vec<voice::brain::Turn>>,
    steps: Option<Vec<voice::brain::Step>>,
) -> Result<voice::brain::Reply, String> {
    let settings = shared.settings.locked().clone();
    let reply =
        voice::brain::ask(&app, &settings, &system, &said, &tools, &history.unwrap_or_default(), &steps.unwrap_or_default()).await;
    if let Err(why) = &reply {
        log::line(format!("voice: model: {why}"));
    }
    reply
}

/// Settings → Local models → Connect: does the server answer, and with which models?
#[tauri::command]
async fn local_connect(provider: String, url: String) -> Result<local_chat::Connected, String> {
    local_chat::connect(&provider, &url).await
}

/// Stores the custom server's key for the address typed next to it; it is only
/// ever sent to that address.
#[tauri::command]
fn local_set_key(url: String, key: String) -> Result<(), String> {
    local_chat::set_custom_key(&url, &key)
}

/// Paste in the right-click menu: the clipboard's text, read when it is clicked.
#[tauri::command]
fn clipboard_text() -> Option<String> {
    clipboard::text()
}

/// The folder Claude Code works in, picked in the system's own dialog; None
/// when it was cancelled (or, on Linux, when no dialog tool is installed).
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || platform::pick_folder(&app))
        .await
        .map(|path| path.map(|p| p.to_string_lossy().to_string()))
        .map_err(|e| e.to_string())
}

/// Copies a dropped file into the inbox and reports its name back.
#[tauri::command]
fn ingest_file(path: String) -> Result<DroppedFile, String> {
    files::ingest(&path)
}

/// Opens Koro's copy of a dropped file in the user's app, or shows a program in its folder.
#[tauri::command]
fn inbox_open(path: String) -> Result<(), String> {
    files::open_copy(&path)
}

/// Deletes Peika's copy of a dropped file; anything outside the inbox is refused.
#[tauri::command]
fn inbox_remove(path: String) -> Result<(), String> {
    files::remove_copy(&path)
}

/// The island may only ask whether a key exists — never read it.
#[tauri::command]
fn secret_present(key: String) -> bool {
    secrets::present(&key)
}

#[tauri::command]
fn secret_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    // Bound to its server's address: only local_set_key may store it.
    if key == local_chat::CUSTOM_KEY {
        return Err("use local_set_key".into());
    }
    let before = (key == "github-token").then(|| secrets::get(&key));
    secrets::set(&key, &value)?;
    if let Some(before) = before {
        if secrets::get(&key) != before {
            integrations::github_token_changed(&app);
        }
    }
    Ok(())
}

#[tauri::command]
fn secret_clear(app: AppHandle, key: String) -> Result<(), String> {
    let had = key == "github-token" && secrets::present(&key);
    secrets::clear(&key)?;
    if had {
        integrations::github_token_changed(&app);
    }
    Ok(())
}

/// Opens the configured n8n instance — the URL lives in the Credential Manager.
#[tauri::command]
fn open_n8n() {
    if let Some(url) = secrets::get("n8n-url") {
        open_url(url);
    }
}

/// Refresh buttons in the integration cards.
#[tauri::command]
async fn refresh_integration(app: AppHandle, id: String) {
    integrations::poll_once(app, &id).await;
}

/// The GitHub card was opened: refetch its `section` ("pulse" or "activity")
/// if it is stale. The pollers still decline while the pill is off or paused.
#[tauri::command]
fn github_refresh(section: String) {
    integrations::github_refresh_if_stale(&section);
}

/// Lets the island write to the same log as the Rust side.
#[tauri::command]
fn log_line(message: String) {
    log::line(format!("ui  {message}"));
}

// ── Global shortcuts ──────────────────────────────────────────────────────────

/// How each global shortcut went: registered, taken by another app, and so on.
#[tauri::command]
fn shortcuts_status(app: AppHandle) -> shortcuts::Report {
    shortcuts::status(&app)
}

/// Settings is recording a new combination: let go of ours meanwhile, so the
/// keys reach the recorder instead of running an action. `false` takes them back.
#[tauri::command]
fn shortcuts_suspend(app: AppHandle, shared: State<Shared>, suspended: bool) {
    if suspended {
        shortcuts::suspend(&app);
    } else {
        let stored = shared.settings.locked().shortcuts.clone();
        shortcuts::apply(&app, &stored);
    }
}

// ── Settings window ───────────────────────────────────────────────────────────

/// WebView2 allows exactly one browser environment per app, and its options are
/// fixed by whichever webview is created first. Every window must therefore ask
/// for the *same* arguments as the island (see `additionalBrowserArgs` in
/// tauri.conf.json) — a mismatch makes the second window come up blank, with no
/// error anywhere.
pub(crate) const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";

/// In a dev build the pages are served by Vite, so the second window needs the
/// absolute dev URL; a bundled build resolves it inside the app bundle.
fn settings_page_url(app: &AppHandle) -> WebviewUrl {
    #[cfg(dev)]
    if let Some(mut base) = app.config().build.dev_url.clone() {
        base.set_path("/settings.html");
        return WebviewUrl::External(base);
    }
    let _ = app;
    WebviewUrl::App("settings.html".into())
}

/// The Peika window is made when it is first opened, and closed again once it
/// has stayed hidden a while (`close_when_unused`): a renderer process and its
/// memory are not kept for a window that is rarely open. It asks for the same
/// browser arguments as the island, which is what a window made after launch
/// needs (BROWSER_ARGS; issue #81).
fn create_settings_window(app: &AppHandle) -> Option<WebviewWindow> {
    let url = settings_page_url(app);
    match WebviewWindowBuilder::new(app, "settings", url)
        .additional_browser_args(BROWSER_ARGS)
        .title("Peika")
        // Frameless: the page draws its own title bar (src/settings/main.ts).
        .decorations(false)
        .inner_size(760.0, 560.0)
        .min_inner_size(640.0, 480.0)
        .resizable(true)
        .visible(false)
        .center()
        .build()
    {
        Ok(win) => {
            // Closing it must only hide it, or it could never be reopened. The
            // page plays its closing motion first and then asks for the hide
            // (hide_settings_window); the timer hides it anyway should the page
            // not answer.
            let hidden = win.clone();
            let handle = app.clone();
            win.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let generation = SETTINGS_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
                    let _ = handle.emit_to("settings", "settings-closing", ());
                    let late = hidden.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(SETTINGS_CLOSE_FALLBACK);
                        if SETTINGS_GENERATION.load(Ordering::SeqCst) == generation {
                            let _ = late.hide();
                            close_when_unused(late, generation);
                        }
                    });
                }
            });
            Some(win)
        }
        Err(err) => {
            log::line(format!("settings window failed: {err}"));
            None
        }
    }
}

/// Bumped on every show and close request, so the fallback hide of a close
/// never hides a window that was opened again in the meantime.
static SETTINGS_GENERATION: AtomicU64 = AtomicU64::new(0);
/// How long the page gets for its closing motion (160 ms) before the window is
/// hidden anyway: a stalled webview must not keep it on screen.
const SETTINGS_CLOSE_FALLBACK: std::time::Duration = std::time::Duration::from_millis(400);
/// How long the Peika window stays made, hidden, before it is closed for good:
/// opening it again soon is instant, and an unused one costs nothing.
const SETTINGS_KEPT: std::time::Duration = std::time::Duration::from_secs(180);
/// Set while the window is being made, so a second open meanwhile waits for it.
static SETTINGS_MAKING: AtomicBool = AtomicBool::new(false);
/// The page a window being made is to open on: it asks once it has loaded
/// (`settings_first_page`), since an event sent before then is lost.
static SETTINGS_FIRST_PAGE: Mutex<Option<String>> = Mutex::new(None);

/// Closes the hidden window once SETTINGS_KEPT has passed with no show or
/// close request in between.
fn close_when_unused(win: WebviewWindow, generation: u64) {
    std::thread::spawn(move || {
        std::thread::sleep(SETTINGS_KEPT);
        if SETTINGS_GENERATION.load(Ordering::SeqCst) == generation && !win.is_visible().unwrap_or(true) {
            log::line("Peika window closed after a while hidden");
            let _ = win.destroy();
        }
    });
}

/// Shows the Peika window — made first if it is not there — and, when `page`
/// is given, opens it on that page: the page listens for `peika-page` and
/// falls back to General for an id it does not know.
pub fn show_window(app: &AppHandle, page: Option<&str>) {
    let Some(win) = app.get_webview_window("settings") else {
        *SETTINGS_FIRST_PAGE.locked() = page.map(str::to_string);
        let Some(making) = supervisor::Busy::take(&SETTINGS_MAKING) else { return };
        // Made off the event loop: WebView2 deadlocks a window built inside a
        // synchronous handler, and the tray's menu and a second launch are those.
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let made = {
                let _making = making;
                create_settings_window(&app)
            };
            if made.is_some() {
                show_window(&app, None);
            }
        });
        return;
    };
    SETTINGS_GENERATION.fetch_add(1, Ordering::SeqCst);
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
    // The page plays its opening motion (src/settings/motion.ts).
    let _ = app.emit_to("settings", "settings-shown", ());
    if let Some(page) = page {
        let _ = app.emit_to("settings", "peika-page", page.to_string());
    }
}

pub fn show_settings_window(app: &AppHandle) {
    show_window(app, None);
}

/// The settings page finished its closing motion.
#[tauri::command]
fn hide_settings_window(app: AppHandle) {
    let generation = SETTINGS_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.hide();
        close_when_unused(win, generation);
    }
}

/// A Peika window that was just made asks which page to open on.
#[tauri::command]
fn settings_first_page() -> Option<String> {
    SETTINGS_FIRST_PAGE.locked().take()
}

/// The Peika window, optionally on a page (the id of a leaf of the tree).
#[tauri::command]
fn open_settings_window(app: AppHandle, page: Option<String>) {
    show_window(&app, page.as_deref());
}

/// The settings page's own title bar: the window has no frame of its own.
/// Close goes through the window's close request, so the closing motion plays
/// before it hides (create_settings_window).
#[tauri::command]
fn close_settings_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.close();
    }
}

#[tauri::command]
fn minimize_settings_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.minimize();
    }
}

#[tauri::command]
fn toggle_maximize_settings_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let maximized = win.is_maximized().unwrap_or(false);
        let _ = if maximized { win.unmaximize() } else { win.maximize() };
    }
}

#[tauri::command]
fn drag_settings_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.start_dragging();
    }
}

/// What the start-up units are started with: the settings as they were loaded,
/// whatever a page that is already up has saved since.
struct Start {
    app: AppHandle,
    settings: Settings,
    gate: Arc<PollGate>,
}

/// What a unit starts, kept apart from the list: the tests read the list, and a
/// test program that reaches the windows' own code does not load on Windows.
#[derive(Debug, Clone, Copy)]
enum Step {
    Tray,
    Supervisor,
    Desktop,
    Toast,
    Capture,
    RequestWindow,
    Island,
    StartedLine,
    HookExe,
    Pipe,
    Integrations,
    Spotify,
    Voice,
    Flow,
    #[cfg(debug_assertions)]
    Devtools,
    Shortcuts,
    SampleToast,
}

/// The app's start-up list, in its order: step, name, needs, role (startup.rs).
const START_LIST: &[(Step, &str, &[&str], Role)] = &[
    (Step::Tray, "tray", &[], Role::Essential),
    // Essential, as no part can start without it, but it never fails: even
    // without its thread it says so in the log, and the start goes on.
    (Step::Supervisor, "supervisor", &[], Role::Essential),
    // It asks the supervisor for its cursor poll.
    (Step::Desktop, "desktop", &["supervisor"], Role::Optional),
    (Step::Toast, "toast", &[], Role::Optional),
    (Step::Capture, "capture", &[], Role::Optional),
    // Nothing depends on it: the island answers everything without it.
    (Step::RequestWindow, "request-window", &[], Role::Optional),
    // Optional, as a start without it has always gone on. A stricter design
    // would make it essential.
    (Step::Island, "island", &["supervisor"], Role::Optional),
    (Step::StartedLine, "started-line", &["island"], Role::Optional),
    (Step::HookExe, "hook-exe", &[], Role::Optional),
    // Without the island nobody can answer a request: a hook that finds no pipe
    // goes back to its terminal at once.
    (Step::Pipe, "pipe", &["supervisor", "island"], Role::Optional),
    (Step::Integrations, "integrations", &["island"], Role::Optional),
    (Step::Spotify, "spotify", &["supervisor", "island"], Role::Optional),
    (Step::Voice, "voice", &["supervisor", "island"], Role::Optional),
    // Not the island: Flow has a pill window of its own, and tells the island
    // nothing.
    (Step::Flow, "flow", &["supervisor"], Role::Optional),
    #[cfg(debug_assertions)]
    (Step::Devtools, "devtools", &[], Role::Optional),
    (Step::Shortcuts, "shortcuts", &[], Role::Optional),
    (Step::SampleToast, "sample-toast", &["toast"], Role::Optional),
];

fn start_units() -> Vec<Unit<Start>> {
    let unit = |&(step, name, needs, role)| Unit { name, needs, role, start: start_of(step) };
    START_LIST.iter().map(unit).collect()
}

/// How each step is started. All of it happens in `setup`, on the main thread:
/// nothing here may wait. A call that returns nothing is a unit that cannot
/// fail: what goes wrong in it, it logs itself.
fn start_of(step: Step) -> fn(&Start) -> Result<(), String> {
    match step {
        Step::Tray => |s| tray::build(&s.app).map_err(|_| "the tray icon could not be made".to_string()),
        Step::Supervisor => |s| {
            let parts = vec![
                pipe::part(),
                voice::part(),
                voice::speak::part(),
                flow::part(),
                island::part(),
                desktop::part(),
                spotify::part(),
            ];
            supervisor::start(&s.app, parts);
            Ok(())
        },
        // The Peika window and the capture overlay are made when first
        // needed (create_settings_window, capture::start). Desktop Peika
        // and the toasts must answer at once, so theirs are made now.
        Step::Desktop => |s| {
            desktop::setup(&s.app);
            Ok(())
        },
        Step::Toast => |s| {
            toast::setup(&s.app);
            Ok(())
        },
        Step::Capture => |s| {
            capture::setup(&s.app);
            Ok(())
        },
        Step::RequestWindow => |s| kernel::request_window::setup(&s.app),
        Step::Island => start_island,
        Step::StartedLine => |_| {
            log::line(format!("--- Peika {} started ---", env!("CARGO_PKG_VERSION")));
            Ok(())
        },
        Step::HookExe => |s| {
            hooks::ensure_hook_exe(&s.app);
            Ok(())
        },
        Step::Pipe => |_| {
            pipe::start();
            Ok(())
        },
        Step::Integrations => |s| {
            integrations::start(s.app.clone());
            Ok(())
        },
        Step::Spotify => |s| {
            spotify::sync(&s.app, &s.settings.active_integrations);
            Ok(())
        },
        Step::Voice => |s| {
            voice::sync(&s.app, &s.settings);
            Ok(())
        },
        Step::Flow => |s| {
            flow::sync(&s.app, &s.settings);
            Ok(())
        },
        // A debug build started with PEIKA_DEVTOOLS=1 opens the island's developer console: its own
        // right-click menu stands in for the browser's, so there is no other way in. Never in a release.
        #[cfg(debug_assertions)]
        Step::Devtools => |s| {
            if std::env::var_os("PEIKA_DEVTOOLS").is_some() {
                if let Some(window) = island::window(&s.app) {
                    window.open_devtools();
                }
            }
            Ok(())
        },
        Step::Shortcuts => |s| {
            shortcuts::apply(&s.app, &s.settings.shortcuts);
            Ok(())
        },
        // Test toasts at launch, to see how every kind looks. Remove when done.
        Step::SampleToast => |s| {
            if let Some(which) = toast::sample_from_args(&std::env::args().collect::<Vec<_>>()) {
                toast::show_sample(&s.app, &which);
            }
            Ok(())
        },
    }
}

/// Places and shows the island's window, and has its cursor poll started. Fails
/// when there is no such window: Tauri makes it from its configuration before
/// `setup`, and ends the start itself when it cannot.
fn start_island(s: &Start) -> Result<(), String> {
    let window = island::window(&s.app);
    if let Some(win) = &window {
        // Where Tauri takes the drop itself (Linux), its paths are the
        // ones ingest_file may copy (files.rs).
        win.on_window_event(|event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                files::allow_dropped(paths.iter().map(|p| p.to_string_lossy().to_string()));
            }
        });
        platform::make_non_activating(win);
        #[cfg(windows)]
        webview_drop::install(&s.app);
        island::apply_geometry(&s.app, &s.settings.screen, false);
        let _ = win.show();
    }
    s.gate.collapsed.store(false, Ordering::Relaxed);
    // Nothing drawn yet, so nothing takes the mouse until the page
    // reports the island's shape.
    if !platform::CURSOR_POLL {
        island::refresh_click_through(&s.app, &s.gate);
    }
    s.gate.set_active(true);
    island::start_cursor_poll();
    window.map(drop).ok_or_else(|| "there is no island window".to_string())
}

pub fn run() {
    platform::prepare_environment();
    let loaded = settings::load();
    i18n::set_picked(&loaded.language);
    // Before the relay's pipe is served: the first request already reads it.
    kernel::decisions_host::set_requests_in_window(theme::requests_in_window(&loaded));
    let gate = Arc::new(PollGate::new());

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // `peika --shortcut <action>`: what a desktop's own keyboard
            // settings run where we can't listen for keys ourselves (Wayland).
            if let Some(which) = toast::sample_from_args(&argv) {
                toast::show_sample(app, &which);
                return;
            }
            match shortcuts::from_args(&argv) {
                Some(action) => shortcuts::dispatch(app, action),
                // Peika launched again: its own window opens.
                None => show_window(app, None),
            }
        }))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None));
    // Where no global shortcut can work, the plugin isn't even started.
    if platform::global_shortcuts_blocked().is_none() {
        builder = builder.plugin(shortcuts::plugin());
    }

    let app = builder
        .manage(Shared {
            settings: Mutex::new(loaded.clone()),
            gate: gate.clone(),
        })
        .manage(Pending::default())
        .manage(Chat::default())
        .manage(shortcuts::Registry::default())
        .manage(recap::load())
        .manage(kernel::session_host::Sessions::default())
        .manage(kernel::requests_host::Requests::default())
        .manage(kernel::decisions_host::Decisions::default())
        .manage(kernel::request_window::RequestWindow::default())
        .invoke_handler(tauri::generate_handler![
            boot,
            save_settings,
            set_system_languages,
            set_collapsed,
            set_island_rect,
            set_island_areas,
            theme::theme_ready,
            theme::theme_failed,
            focus_window,
            reposition,
            idle_seconds,
            list_monitors,
            user_busy,
            open_url,
            open_in_vscode,
            open_session,
            open_claude_desktop,
            open_file_in_vscode,
            quit_app,
            hooks_status,
            agent_hooks_status,
            hooks_preview,
            hooks_apply,
            agent_hooks_list,
            agent_hooks_preview,
            agent_hooks_apply,
            status_line_preview,
            status_line_apply,
            codex_plan_usage,
            kernel::answers_host::approval_decision,
            kernel::answers_host::approval_answer,
            kernel::answers_host::approval_decline,
            kernel::decisions_host::island_ready,
            kernel::decisions_host::approval_shown,
            log_line,
            kernel::chat_host::chat_send,
            chat_models,
            local_connect,
            local_set_key,
            kernel::chat_host::chat_reset,
            kernel::chat_host::chat_stop,
            conversations_list,
            conversation_read,
            kernel::chat_host::conversation_open,
            kernel::chat_host::conversation_delete,
            repo_pulls,
            conversation_pulls,
            pick_folder,
            clipboard_text,
            ingest_file,
            inbox_remove,
        inbox_open,
            secret_present,
            secret_set,
            secret_clear,
            refresh_integration,
            github_refresh,
            open_n8n,
            open_settings_window,
            hide_settings_window,
            settings_first_page,
            close_settings_window,
            minimize_settings_window,
            toggle_maximize_settings_window,
            drag_settings_window,
            set_paused,
            is_paused,
            shortcuts_status,
            shortcuts_suspend,
            recap::recap_history,
            recap::recap_prefs,
            recap::recap_set_enabled,
            recap::recap_set_hide_projects,
            recap::recap_mark_shown,
            recap::recap_clear,
            recap::recap_save_png,
            recap::recap_reveal_saved,
            desktop::desktop_peika_info,
            desktop::desktop_peika_pick_up,
            desktop::desktop_peika_carry,
            desktop::desktop_peika_carry_end,
            desktop::desktop_peika_drag_begin,
            desktop::desktop_peika_drag_move,
            desktop::desktop_peika_drag_end,
            desktop::desktop_peika_fly_out,
            desktop::desktop_peika_fly_home,
            desktop::desktop_peika_set_asleep,
            sounds::custom_sounds,
            sounds::custom_sound,
            sounds::reveal_sounds_folder,
            sounds::reload_sounds,
            spotify::spotify_refresh,
            spotify::spotify_control,
            spotify::spotify_open,
            spotify::spotify_installed,
            toast::toast_ready,
            toast::toast_show,
            toast::toast_ask,
            toast::toast_dismiss,
            toast::toast_answer,
            toast::toast_layout,
            toast::toast_keys,
            voice::voice_status,
            voice::voice_cancel,
            voice::voice_followed,
            voice::voice_rest,
            kernel::voice_host::voice_turn_end,
            kernel::voice_host::confirm_ask,
            open_mail_draft,
            voice::ask_keys::voice_ask_keys,
            voice::ask_keys::voice_answer_esc,
            voice::voice_talk,
            voice::voice_open_app,
            voice::voice_apps_near,
            voice::voice_hearing_models,
            voice::voice_folders,
            voice::debug::voice_debug_log,
            voice::debug::voice_debug_clear,
            voice::debug::voice_debug_reveal,
            voice::mcp::capability_publish,
            voice::mcp::capability_result,
            kernel::session_host::kernel_sessions,
            kernel::requests_host::kernel_requests,
            kernel::request_window::request_window_ready,
            kernel::request_window::request_window_pull,
            kernel::request_window::request_window_fit,
            kernel::request_window::request_window_answer,
            kernel::request_window::request_window_give_back,
            voice::cloud::voice_cloud,
            voice::voice_open_folder,
            voice::voice_engine_status,
            voice::voice_engine_install,
            voice::voice_engine_remove,
            voice_brain,
            voice::embed::voice_embed,
            voice::embed::voice_embed_models,
            voice::embed::voice_server_reachable,
            web_search::web_search,
            capture::capture_from,
            capture::capture_cancel,
            capture::capture_select,
            capture::capture_copy,
            capture::capture_paste,
            capture::capture_open,
            capture::capture_discard,
            capture::capture_keep,
            speech::dictate::dictation_begin,
            speech::dictate::dictation_finish,
            speech::dictate::dictation_cancel,
            flow::flow_pill_state,
            flow::flow_pill_finish,
            flow::flow_pill_cancel,
            flow::store::flow_history,
            flow::store::flow_stats,
            flow::store::flow_history_clear,
            voice_say,
        ])
        // A page load starting in the island's webview takes its cards along:
        // what only the island holds goes to the terminal at once.
        .on_page_load(|webview, payload| {
            if webview.label() == island::WINDOW_LABEL && matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                kernel::decisions_host::page_started(webview.app_handle());
                theme::page_started(webview.app_handle());
                voice::ask_keys::page_started(webview.app_handle());
            }
        })
        .setup(move |app| {
            app.manage(StartRecord::default());
            let start = Start { app: app.handle().clone(), settings: loaded, gate };
            let record = startup::run(&start_units(), &start, &mut |line| log::line(line));
            let stopped = record.stopped.clone();
            *app.state::<StartRecord>().0.locked() = record;
            if let Some(why) = stopped {
                return Err(format!("Peika could not start: {why}.").into());
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                stop::on_exit(app);
            }
        }),
        Err(err) => platform::start_failed(&err.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::diff_file;

    #[test]
    fn only_an_existing_file_by_its_full_path_reaches_the_editor() {
        let dir = std::env::temp_dir().join(format!("peika-diff-file-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("edited.ts");
        std::fs::write(&file, "x").unwrap();

        assert!(diff_file(&file.to_string_lossy()).is_some());
        // A folder, a missing file, a relative path or an option never pass.
        assert!(diff_file(&dir.to_string_lossy()).is_none());
        assert!(diff_file(&dir.join("missing.ts").to_string_lossy()).is_none());
        assert!(diff_file("edited.ts").is_none());
        assert!(diff_file("--help").is_none());
        assert!(diff_file("").is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod start_units_tests {
    use super::START_LIST;
    use crate::startup::{run, Role, State, Unit};

    #[test]
    fn the_app_starts_in_its_order() {
        let mut expected = vec![
            "tray",
            "supervisor",
            "desktop",
            "toast",
            "capture",
            "request-window",
            "island",
            "started-line",
            "hook-exe",
            "pipe",
            "integrations",
            "spotify",
            "voice",
            "flow",
            "devtools",
            "shortcuts",
            "sample-toast",
        ];
        expected.retain(|name| cfg!(debug_assertions) || *name != "devtools");

        // The list, with nothing to start.
        let units: Vec<Unit<()>> = START_LIST
            .iter()
            .map(|&(_, name, needs, role)| Unit { name, needs, role, start: |_| Ok(()) })
            .collect();
        assert_eq!(units.iter().map(|unit| unit.name).collect::<Vec<_>>(), expected);

        // No unknown need, no cycle, and no unit listed before what it needs.
        let mut lines = Vec::new();
        let record = run(&units, &(), &mut |line| lines.push(line));
        assert_eq!(record.units, expected.iter().map(|name| (*name, State::Started)).collect::<Vec<_>>());
        assert!(record.finished);
        assert_eq!(lines, [format!("start-up finished: {} started, 0 failed, 0 skipped", expected.len())]);
    }

    #[test]
    fn every_name_is_that_of_its_step() {
        for (step, name, ..) in START_LIST {
            assert_eq!(format!("{step:?}").to_lowercase(), name.replace('-', ""));
        }
    }

    #[test]
    fn only_the_tray_and_the_supervisor_are_essential() {
        let essential: Vec<_> =
            START_LIST.iter().filter(|(.., role)| *role == Role::Essential).map(|(_, name, ..)| *name).collect();
        assert_eq!(essential, ["tray", "supervisor"]);
    }
}

#[cfg(test)]
mod settings_making_tests {
    use super::SETTINGS_MAKING;
    use crate::supervisor::Busy;

    #[test]
    fn a_window_that_panics_as_it_is_made_can_be_made_again() {
        let panicked = std::thread::spawn(|| {
            let _making = Busy::take(&SETTINGS_MAKING).expect("no other");
            assert!(Busy::take(&SETTINGS_MAKING).is_none());
            panic!("while it is made");
        });
        assert!(panicked.join().is_err());
        assert!(Busy::take(&SETTINGS_MAKING).is_some());
    }
}

#[cfg(test)]
mod mail_draft_tests {
    use super::mail_draft;

    #[test]
    fn a_draft_is_one_recipient_at_most_and_everything_else_is_encoded() {
        assert_eq!(mail_draft("ana@example.com", "Late", "I am late.").as_deref(), Some("mailto:ana@example.com?subject=Late&body=I%20am%20late."));
        // No recipient: a draft to fill in.
        assert_eq!(mail_draft("", "", "hi").as_deref(), Some("mailto:?subject=&body=hi"));
        // What could add a recipient, a header or another address is not an address.
        for to in ["ana@example.com,eve@example.com", "ana@example.com?bcc=eve@example.com", "ana@example.com&cc=eve@example.com", "Ana", "a@b@c", "ana @example.com"] {
            assert_eq!(mail_draft(to, "s", "b"), None, "{to}");
        }
        // Nor can the subject or the text: every character that means something in an address is encoded.
        let url = mail_draft("ana@example.com", "x&bcc=eve@example.com", "line one
line two & more? yes #1 é").unwrap();
        assert!(!url["mailto:ana@example.com?subject=".len()..].contains('@'));
        assert_eq!(url.matches('&').count(), 1);
        assert_eq!(url.matches('?').count(), 1);
        assert!(url.contains("%0A") && url.contains("%C3%A9") && !url.contains('#'));
        // Long text is cut, not refused.
        assert!(mail_draft("", "", &"x".repeat(5000)).unwrap().len() < 1600);
    }
}
