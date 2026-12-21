// Preferences, stored as plain JSON in settings.json under platform::config_dir().
// No secret ever lands here — API keys live in the OS keychain (see secrets.rs).

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use crate::lock::MutexExt;

/// The format of settings.json this build writes. A file with no `version` is
/// version 0, from before there was one; `migrate` brings it up one step at a
/// time. A file with a higher number was written by a newer Koro.
pub const SETTINGS_VERSION: u32 = 1;

/// A field the file lacks takes its value from `Default`, so a settings.json
/// written by an older build still loads, whatever has been added since. A
/// field this build does not know is kept in `other` and written back, so
/// going back to an older build after trying a newer one loses nothing.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// The format of the file (`SETTINGS_VERSION`). Never lowered: a number
    /// above ours stays as it is, so the newer build still knows its own file.
    pub version: u32,
    pub sound_enabled: bool,
    pub sound_volume: f64,
    pub auto_close_interval: f64,
    /// Hovering the island opens it all the way, and it folds again shortly
    /// after the pointer leaves (the Mac's "Open on hover"). Off by default.
    pub open_on_hover: bool,
    /// While a game, a video or a presentation is fullscreen in front, a
    /// finished or failed session no longer opens the island (or sounds):
    /// it only badges its pill. Permission requests and questions still come
    /// up. On by default.
    pub quiet_when_busy: bool,
    /// Permission requests and questions come up in the request window
    /// (kernel/request_window.rs) rather than as the island's card. On by
    /// default; off, every new request goes to the island's card as before.
    /// The kernel reads it from an atomic (kernel/decisions_host.rs).
    pub requests_in_window: bool,
    pub absence_interval: f64,
    pub active_integrations: Vec<String>,
    /// The always-on workspace pill (src/core/pills.ts checks it is one).
    pub main_pill: String,
    /// "primary" = the main display, "cursor" = whichever display the mouse is on.
    pub screen: String,
    pub autostart: bool,
    pub hooks_installed: bool,
    /// Claude model used by the chat. Changeable in the settings window.
    pub model: String,
    /// Show the Claude plan pill (5 h and weekly limits) in the island's header.
    /// Off until the user turns it on, so the header stays as it shipped.
    pub show_plan_in_notch: bool,
    /// Koro's status line relay is the one in Claude Code's settings.json.
    /// Like `hooks_installed`, the real state wins at launch over what was stored.
    pub plan_relay_installed: bool,
    /// Show the Codex plan pill (5 h / weekly limits from `codex app-server`).
    /// Off by default; nothing is installed for it.
    pub show_codex_plan_in_notch: bool,
    /// Who the chat talks to: "anthropic", "claudecode" (claude_code.rs), a cloud provider of
    /// openai_compat.rs ("openai", "google", "openrouter", "nvidia"), or a model server
    /// of local_chat.rs ("ollama", "lmstudio", "custom"). Picked in the chat view.
    pub chat_provider: String,
    /// The model picked for each provider other than Anthropic (whose model is
    /// `model`), by provider id.
    pub chat_models: BTreeMap<String, String>,
    /// Claude Code in the chat (claude_code.rs): the folder it works in (empty:
    /// a plain chat, no access to anything), its effort (empty: its own
    /// default) and its permission mode. Picked in the chat view.
    pub claude_code_dir: String,
    pub claude_code_effort: String,
    pub claude_code_mode: String,
    /// Addresses of the model servers once connected; empty means not connected.
    pub ollama_url: String,
    pub lmstudio_url: String,
    /// Any other OpenAI-compatible server; its key, if any, is in the keychain.
    pub custom_url: String,
    /// Global shortcuts the user changed, by action id; the others keep their
    /// default (see shortcuts.rs).
    pub shortcuts: crate::shortcuts::Bindings,
    /// Koro's outfit, picked in the wardrobe: "auto" (dresses for the
    /// season), "none" or an outfit id — the Mac's raw values. The island reads
    /// anything it doesn't know as "auto", so the value is stored as it comes.
    pub peika_outfit: String,
    /// A colour of the user's own for a pill's Koro, by pill ID ("#RRGGBB"),
    /// picked in Settings → Active pills. Empty means the catalog's colours.
    /// Kept as it comes, like `peika_outfit`: src/core/pill-colors.ts reads
    /// whatever is not a colour as "no choice".
    pub pill_colors: BTreeMap<String, String>,
    /// Interface language: "" follows the system, else one of i18n::LANGUAGES
    /// ("fr", "pt-BR", "zh-Hans"…). Kept as it comes, like `peika_outfit`: a
    /// code this build doesn't know reads as "".
    pub language: String,
    /// Koro on the desktop: whether he lives there, and his spot. Owned by
    /// the Rust side (desktop.rs) — what a webview sends back is ignored.
    pub desktop_peika: DesktopPeikaPref,
    /// "OK Koro" (voice/mod.rs). Off until the user turns it on: off means
    /// the microphone is closed and nothing runs.
    pub voice: VoicePref,
    /// The search engine the browser opens a search on: "google" until the
    /// user picks another. Kept as it comes, like `peika_outfit`: the island
    /// reads one it does not know as the default.
    pub search_engine: String,
    /// The exchange the crypto pill reads prices from: "coinbase" or "okx"
    /// (crypto.rs). Kept as it comes: one it does not know reads as coinbase.
    pub crypto_exchange: String,
    /// The currency the crypto pill prices in: "USD" or "EUR" (crypto.rs).
    /// Kept as it comes: one it does not know reads as USD.
    pub crypto_currency: String,
    /// The coins the user typed, as written ("BTC, ETH, SOL"). crypto.rs
    /// splits and cleans them.
    pub crypto_coins: String,
    /// Minutes away from the keyboard after which the island tells what
    /// happened meanwhile; 0 turns the card off (src/island/away.ts).
    pub away_minutes: u32,
    /// Flow dictation (flow/mod.rs): hold a key, speak, the words are pasted.
    /// Off until the user turns it on: off means no keyboard hook and no pill.
    pub flow: FlowPref,
    /// The island's theme as older builds wrote it: "classic" or "plain". Plain
    /// (Koro's glass, src/boot-plain.ts) is the only theme, whatever this says;
    /// it is kept as it comes so an older build reads it.
    pub theme: String,
    /// Plain starts in a row that did not reach `theme_ready` (theme.rs);
    /// zero again on the first that does. Rust's to keep: what a page sends
    /// back is ignored, as for `desktop_peika`.
    pub theme_failed_starts: u32,
    /// What the Plain theme keeps (src/host/settings.ts).
    pub plain: PlainPref,
    /// Fields this build does not know, written by a newer one.
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

/// `Settings::plain`: the Plain theme's quick controls, the bar's choices and
/// how the bar rests. Kept as it comes, like `peika_outfit`: the host reads
/// whatever it does not know as the default.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlainPref {
    /// Only a dim dot and no words; requests still come.
    pub quiet: bool,
    /// "follow" or "dark".
    pub mode: String,
    /// "follow" (the system's animation setting), "full" or "reduced".
    pub motion: String,
    pub look: String,
    /// The bar's parts the user changed: "always", "when-in-use" or "never".
    pub bar: BTreeMap<String, String>,
    /// Seconds before the resting bar shrinks to its dot; 0 for never.
    pub shrink_after: u32,
    /// The status under the resting bar: "always", "busy" or "never".
    pub status_chip: String,
    /// Seconds before an answer that is done folds away.
    pub fold_after: u32,
    /// Fields this build does not know, written by a newer one.
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

impl Default for PlainPref {
    fn default() -> Self {
        Self {
            quiet: false,
            mode: "follow".into(),
            motion: "follow".into(),
            look: "glass".into(),
            bar: BTreeMap::new(),
            shrink_after: 60,
            status_chip: "always".into(),
            fold_after: 6,
            other: Map::new(),
        }
    }
}

/// `Settings::flow`. The key and the lists are kept as they come, like
/// `peika_outfit`: flow/logic.rs reads a key it does not know as right Ctrl,
/// and the text step skips an entry it cannot use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FlowPref {
    pub enabled: bool,
    /// The key held to dictate: "RightCtrl", "RightAlt" or "RightShift".
    pub key: String,
    /// Words written another way: ("cloud code", "Claude Code").
    pub replacements: Vec<(String, String)>,
    /// Words spelled the way the user spells them ("Supabase").
    pub dictionary: Vec<String>,
    /// A model tidies the words before they are pasted (hesitations, spoken
    /// corrections; flow/cleanup.rs). Off until the user turns it on: the text
    /// (never the audio) then goes to the provider below.
    pub cleanup: bool,
    /// Paste in this language whatever was said: a name or a code ("French",
    /// "pt-BR"). Empty: off. The text goes to the same provider.
    pub translate_to: String,
    /// The provider asked for the clean-up and the translation: a chat
    /// provider's id ("anthropic", "openai", "ollama"…). Empty: the chat's own.
    pub cleanup_provider: String,
    /// A phrase to say and the whole text it stands for: ("my address", "12 Rue ...").
    pub snippets: Vec<(String, String)>,
    /// The user's own style for an app, over the built-in ones (flow/style.rs):
    /// (program, "verbatim" | "clean" | "sentences"), the program being its
    /// executable without ".exe" ("slack"). An app not listed here nor built in
    /// is clean.
    pub styles: Vec<(String, String)>,
    /// Keep the text of each dictation, to read again (flow/store.rs). Off: only
    /// the numbers of each day are kept, no words.
    pub keep_history: bool,
    /// Fields this build does not know, written by a newer one.
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

impl Default for FlowPref {
    fn default() -> Self {
        Self {
            enabled: false,
            key: "RightCtrl".into(),
            replacements: Vec::new(),
            dictionary: Vec::new(),
            cleanup: false,
            translate_to: String::new(),
            cleanup_provider: String::new(),
            snippets: Vec::new(),
            styles: Vec::new(),
            keep_history: true,
            other: Map::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VoicePref {
    pub enabled: bool,
    /// Listen for the wake phrase all the time. Off: the microphone opens only
    /// for the "Talk to Koro" shortcut.
    pub wake: bool,
    /// The model server that is asked what a sentence means when the parser
    /// does not know (voice/brain.rs): "ollama", "lmstudio", "custom", or ""
    /// for none. Only ever one the user connected in Settings → Local models.
    pub brain: String,
    /// The model asked on that server.
    pub brain_model: String,
    /// What writes down a command: "system" (Windows' recogniser, which hears
    /// the sentences it was given) or "bundled" (the downloaded engine, which
    /// hears anything — speech/sherpa.rs). The wake phrase is Windows' either way.
    pub engine: String,
    /// Which model the bundled engine writes a command down with: one of
    /// `speech::engine::HEARING_MODELS` by its id, the default when unknown.
    pub hearing_model: String,
    /// Seconds after a command during which another may be said without the
    /// wake phrase. 0 turns it off. Only with the bundled engine.
    pub follow_up: u32,
    /// Koro says what a command did, out loud (voice/speak.rs). Off by default.
    pub speak: bool,
    /// "female" or "male".
    pub speaker: String,
    /// The embedding model, on the server `brain` names, that the app's
    /// capabilities are ranked against a sentence with (voice/embed.rs).
    /// Empty: none, and nothing is ranked.
    pub embed_model: String,
    /// What the local model could not do may be put to the provider chosen for
    /// chat. Off until the user turns it on: what was said then leaves for it.
    pub cloud: bool,
    /// A question alone may be answered from the web, without "search for".
    /// Off until the user turns it on.
    pub web_answers: bool,
    /// Who answers a web question: "brave" (web_search.rs, the user's key),
    /// "anthropic", or "browser" (nothing is asked: the browser opens on the
    /// search). Kept as it comes; read it through `searches_with`.
    pub web_search: String,
    /// Opt-in, for debugging: every turn — what was heard, what was ranked,
    /// what the models were asked and answered, what ran and what came of it —
    /// is written to voice-debug.log on this computer (voice/debug.rs). Off
    /// until the user turns it on; turning it off deletes the file.
    pub debug_log: bool,
    /// Fields this build does not know, written by a newer one.
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

impl VoicePref {
    /// `web_search` as one of its three values: anything else is "browser",
    /// the one that sends nothing anywhere.
    pub fn searches_with(&self) -> &'static str {
        match self.web_search.as_str() {
            "brave" => "brave",
            "anthropic" => "anthropic",
            _ => "browser",
        }
    }
}

impl Default for VoicePref {
    fn default() -> Self {
        Self {
            enabled: false,
            wake: true,
            brain: String::new(),
            brain_model: String::new(),
            engine: "system".into(),
            hearing_model: crate::speech::engine::DEFAULT_HEARING.into(),
            follow_up: 8,
            speak: false,
            speaker: "female".into(),
            embed_model: String::new(),
            cloud: false,
            web_answers: false,
            web_search: "browser".into(),
            debug_log: false,
            other: Map::new(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopPeikaPref {
    /// He was on the desktop when the app quit: he flies back out at launch.
    pub on_desktop: bool,
    /// Top-left corner of his window where the user last left him.
    pub spot: Option<DesktopSpot>,
    /// Fields this build does not know, written by a newer one.
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DesktopSpot {
    pub x: f64,
    pub y: f64,
    /// What x and y are measured in (`DesktopMode::space`).
    pub space: String,
}

fn default_model() -> String {
    crate::claude::DEFAULT_MODEL.to_string()
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            sound_enabled: true,
            sound_volume: 0.12,
            auto_close_interval: 15.0,
            open_on_hover: false,
            quiet_when_busy: true,
            requests_in_window: true,
            absence_interval: 180.0,
            active_integrations: vec![
                "integration_resend".into(),
                "integration_n8n".into(),
                "integration_vercel".into(),
                "integration_github".into(),
            ],
            main_pill: "integration_claude".into(),
            screen: "primary".into(),
            autostart: false,
            hooks_installed: false,
            model: default_model(),
            show_plan_in_notch: false,
            plan_relay_installed: false,
            show_codex_plan_in_notch: false,
            chat_provider: crate::chat::ANTHROPIC.into(),
            chat_models: BTreeMap::new(),
            claude_code_dir: String::new(),
            claude_code_effort: String::new(),
            claude_code_mode: "default".into(),
            ollama_url: String::new(),
            lmstudio_url: String::new(),
            custom_url: String::new(),
            shortcuts: Default::default(),
            peika_outfit: "auto".into(),
            pill_colors: BTreeMap::new(),
            language: String::new(),
            desktop_peika: DesktopPeikaPref::default(),
            voice: VoicePref::default(),
            search_engine: "google".into(),
            crypto_exchange: "coinbase".into(),
            crypto_currency: "USD".into(),
            crypto_coins: "BTC, ETH, SOL".into(),
            away_minutes: 10,
            flow: FlowPref::default(),
            theme: crate::theme::PLAIN.into(),
            theme_failed_starts: 0,
            plain: PlainPref::default(),
            other: Map::new(),
        }
    }
}

impl Settings {
    /// Puts back what a page cannot know: the version and the fields of a newer
    /// build, which the page's copy of the settings does not carry (or drops),
    /// taken from `current`. Nested ones too, `desktop_peika` included.
    pub fn keep_unknown_from(&mut self, current: &Settings) {
        self.version = current.version;
        self.other = current.other.clone();
        self.flow.other = current.flow.other.clone();
        self.voice.other = current.voice.other.clone();
        self.plain.other = current.plain.other.clone();
        self.desktop_peika.other = current.desktop_peika.other.clone();
    }
}

pub use crate::platform::{config_dir, local_dir};

pub fn hook_exe_path() -> PathBuf {
    local_dir().join("bin").join(crate::platform::HOOK_EXE)
}

fn settings_path() -> PathBuf {
    config_dir().join("settings.json")
}

pub fn load() -> Settings {
    load_from(&settings_path())
}

pub fn save(settings: &Settings) -> std::io::Result<()> {
    let dir = config_dir();
    crate::platform::ensure_private_dir(&dir)?;
    save_to(&settings_path(), settings)
}

/// Changes the settings the app holds, writes them to disk, and returns them as
/// they now are.
///
/// `change` works on a copy, which is put in place only once it is done: a panic
/// in it leaves the old settings in memory and nothing written. The lock is held
/// while the file is written, so two changes never reach the disk in the wrong
/// order.
#[track_caller]
pub fn update(held: &Mutex<Settings>, change: impl FnOnce(&mut Settings)) -> Settings {
    update_with(held, change, save)
}

#[track_caller]
fn update_with(
    held: &Mutex<Settings>,
    change: impl FnOnce(&mut Settings),
    save: impl FnOnce(&Settings) -> std::io::Result<()>,
) -> Settings {
    let mut current = held.locked();
    let mut next = current.clone();
    change(&mut next);
    if let Err(err) = save(&next) {
        note(format!("could not save settings: {err}"));
    }
    *current = next.clone();
    next
}

/// How many copies `set_aside` can make within one second before it gives up.
const MAX_COPIES_PER_SECOND: u32 = 100;

/// settings.json files that are there but whose contents never made it into
/// memory: they could not be read, or could not be used and could not be copied
/// aside either. What is in memory for them is the defaults, so the next save
/// must not quietly replace them — see `keep_what_was_not_loaded`.
static NOT_LOADED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

#[track_caller]
fn not_loaded() -> MutexGuard<'static, Vec<PathBuf>> {
    NOT_LOADED.locked()
}

/// One line in peika.log. Tests must never write to the real one.
fn note(message: String) {
    #[cfg(not(test))]
    crate::log::line(message);
    #[cfg(test)]
    eprintln!("{message}");
}

/// The settings held in the bytes of a settings.json, or `None` when there is
/// nothing usable in them. Split from `load_from` so it can be tested without a
/// file.
fn parse(bytes: &[u8]) -> Option<Settings> {
    // PowerShell 5 and Notepad write a UTF-8 BOM, and serde_json refuses it.
    let text = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    if text.iter().all(u8::is_ascii_whitespace) {
        return Some(Settings::default());
    }
    let Value::Object(mut fields) = serde_json::from_slice(text).ok()? else {
        return None;
    };
    let from = stored_version(&fields);
    migrate(&mut fields, from);
    let whole = serde_json::from_value(Value::Object(fields.clone()));
    Some(whole.unwrap_or_else(|_| salvage(fields)))
}

/// The `version` a file says it has: 0 when it has none, or not a number we can
/// hold.
fn stored_version(fields: &Map<String, Value>) -> u32 {
    fields
        .get("version")
        .and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
        .unwrap_or(0)
}

/// Brings the fields of a file of version `from` up to `SETTINGS_VERSION`, one
/// step per version. A file already at or above it is left as it is: a higher
/// one was written by a newer Koro and its `version` is never lowered.
fn migrate(fields: &mut Map<String, Value>, from: u32) {
    for step in from..SETTINGS_VERSION {
        match step {
            // Nothing moved: version 1 only started numbering the file.
            0 => {
                fields.insert("version".into(), Value::from(1));
            }
            _ => break,
        }
    }
}

/// Settings from the fields of a settings.json that does not load as a whole.
/// Each field is taken on its own: one that is not the kind of value expected
/// falls back to its default instead of costing every other setting.
fn salvage(fields: Map<String, Value>) -> Settings {
    let Ok(Value::Object(mut kept)) = serde_json::to_value(Settings::default()) else {
        return Settings::default();
    };
    for (key, value) in fields {
        let mut candidate = kept.clone();
        candidate.insert(key.clone(), value);
        if serde_json::from_value::<Settings>(Value::Object(candidate.clone())).is_ok() {
            kept = candidate;
        } else {
            note(unusable_field(&key));
        }
    }
    serde_json::from_value(Value::Object(kept)).unwrap_or_default()
}

/// The log line for a field `salvage` had to drop. The name comes straight from
/// the file, so it is written escaped: a line break in it must not be able to
/// start what looks like another line of peika.log.
fn unusable_field(key: &str) -> String {
    format!("settings.json: {key:?} is not usable — its default is used instead")
}

/// `load`, for the file at `path`: tests point it at a temporary directory.
///
/// Only a file that is not there means "start from the defaults" with nothing
/// more to do. One that cannot be read, or cannot be used, also gives the
/// defaults, but it still holds what the user had: it is kept, not written over.
fn load_from(path: &Path) -> Settings {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == ErrorKind::NotFound => return Settings::default(),
        Err(err) => {
            note(format!("can't read {}: {err} — using the defaults", path.display()));
            protect(path);
            return Settings::default();
        }
    };
    let loaded = parse(&bytes);
    if let Some(settings) = loaded.as_ref().filter(|s| s.version > SETTINGS_VERSION) {
        // The number only: nothing else from the file goes into the log.
        note(format!("settings.json was written by a newer Koro (version {})", settings.version));
        // This build's first save writes only what it understands, so the
        // original is kept beside it first (once: `set_aside` skips a copy
        // whose contents are already there).
        if let Err(err) = set_aside(path, "newer", &bytes) {
            note(format!("{} could not be copied: {err}", path.display()));
            protect(path);
        }
    }
    loaded.unwrap_or_else(|| {
        match set_aside(path, "corrupt", &bytes) {
            Ok(copy) => note(format!(
                "{} is not usable — kept as {}, using the defaults",
                path.display(),
                copy.display()
            )),
            Err(err) => {
                note(format!("{} is not usable and could not be copied: {err}", path.display()));
                protect(path);
            }
        }
        Settings::default()
    })
}

/// Marks `path` as holding something the next save must not write over.
fn protect(path: &Path) {
    let mut pending = not_loaded();
    if !pending.iter().any(|p| p == path) {
        pending.push(path.to_path_buf());
    }
}

/// Before the first save over a file `load_from` could not load: copies it
/// aside if it can be read by now, and refuses the save if it still cannot.
fn keep_what_was_not_loaded(path: &Path) -> std::io::Result<()> {
    let mut pending = not_loaded();
    let Some(index) = pending.iter().position(|p| p == path) else {
        return Ok(());
    };
    match std::fs::read(path) {
        Ok(bytes) => {
            let copy = set_aside(path, "unread", &bytes)?;
            note(format!("{} was never loaded — kept as {}", path.display(), copy.display()));
        }
        // Gone since: nothing is left to protect.
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => {
            return Err(std::io::Error::new(
                err.kind(),
                format!("{} still can't be read, so it is left as it is: {err}", path.display()),
            ));
        }
    }
    pending.swap_remove(index);
    Ok(())
}

/// Keeps `bytes`, the contents of `path`, in a file beside it named after it
/// with `.<kind>-YYYYMMDD-HHMMSS` appended. Contents an earlier copy of that
/// kind already holds are not copied again: a file nobody repairs would
/// otherwise leave one more copy behind at every launch.
fn set_aside(path: &Path, kind: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    if let Some(copy) = same_copy(path, kind, bytes) {
        return Ok(copy);
    }
    let t = crate::platform::local_time();
    let stamp = format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        t.year, t.month, t.day, t.hour, t.minute, t.second
    );
    set_aside_as(path, kind, &stamp, bytes, write_whole)
}

/// The copy of `path` of this `kind` that already holds exactly `bytes`.
fn same_copy(path: &Path, kind: &str, bytes: &[u8]) -> Option<PathBuf> {
    let prefix = format!("{}.{kind}-", path.file_name()?.to_string_lossy());
    std::fs::read_dir(path.parent()?)
        .ok()?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().starts_with(&prefix))
        .filter(|entry| entry.metadata().is_ok_and(|m| m.len() == bytes.len() as u64))
        .map(|entry| entry.path())
        .find(|copy| std::fs::read(copy).is_ok_and(|held| held == bytes))
}

/// `set_aside` for a given time stamp, writing through `write`. `-1`, `-2`… are
/// appended while the name is taken, so a copy that is already there is never
/// written over; and a copy that could not be written whole is removed, never
/// left looking like a faithful one.
fn set_aside_as(
    path: &Path,
    kind: &str,
    stamp: &str,
    bytes: &[u8],
    write: fn(&mut std::fs::File, &[u8]) -> std::io::Result<()>,
) -> std::io::Result<PathBuf> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let base = format!("{name}.{kind}-{stamp}");
    for attempt in 0..MAX_COPIES_PER_SECOND {
        let copy = match attempt {
            0 => path.with_file_name(&base),
            n => path.with_file_name(format!("{base}-{n}")),
        };
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&copy) {
            Ok(mut file) => {
                let written = write(&mut file, bytes);
                drop(file);
                if written.is_err() {
                    let _ = std::fs::remove_file(&copy);
                }
                return written.map(|()| copy);
            }
            Err(err) if err.kind() == ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        }
    }
    Err(std::io::Error::new(ErrorKind::AlreadyExists, format!("too many copies named {base}")))
}

/// Writes `bytes` to `file` and waits until they are on the disk.
fn write_whole(file: &mut std::fs::File, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    file.write_all(bytes)?;
    file.sync_all()
}

/// `save`, for the file at `path`, whose directory already exists.
fn save_to(path: &Path, settings: &Settings) -> std::io::Result<()> {
    keep_what_was_not_loaded(path)?;
    let json = serde_json::to_vec_pretty(settings)
        .map_err(|e| std::io::Error::new(ErrorKind::InvalidData, e))?;

    // A dotfiles setup can make settings.json a symlink: write to the file it
    // points at, so the link survives the rename below.
    #[cfg(unix)]
    let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    #[cfg(unix)]
    let path = resolved.as_path();

    // Write beside the target and rename over it: a crash, a full disk or a
    // power cut leaves the previous settings.json intact rather than half a file.
    let temp = path.with_extension(format!("json.peika-{}", std::process::id()));
    let written = std::fs::File::create(&temp)
        .and_then(|mut file| write_whole(&mut file, &json))
        .and_then(|()| std::fs::rename(&temp, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    written
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn an_update_is_written_then_held_and_returned() {
        let held = Mutex::new(Settings::default());
        let mut written = None;
        let now = update_with(
            &held,
            |s| s.hooks_installed = true,
            |s| {
                // The lock is held while the file is written.
                assert!(held.try_lock().is_err());
                written = Some(s.hooks_installed);
                Ok(())
            },
        );
        assert!(now.hooks_installed && held.locked().hooks_installed);
        assert_eq!(written, Some(true));
    }

    #[test]
    fn an_update_that_cannot_be_written_is_held_all_the_same() {
        let held = Mutex::new(Settings::default());
        let now = update_with(&held, |s| s.hooks_installed = true, |_| Err(ErrorKind::PermissionDenied.into()));
        assert!(now.hooks_installed && held.locked().hooks_installed);
    }

    #[test]
    fn a_panic_midway_in_an_update_leaves_the_old_settings_and_writes_nothing() {
        let held = std::sync::Arc::new(Mutex::new(Settings::default()));
        let before = held.locked().desktop_peika.on_desktop;
        let written = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (theirs, saved) = (held.clone(), written.clone());
        let panicked = std::thread::spawn(move || {
            update_with(
                &theirs,
                |s| {
                    s.desktop_peika.on_desktop = !before;
                    s.hooks_installed = true;
                    panic!("midway");
                },
                |_| {
                    saved.store(true, std::sync::atomic::Ordering::SeqCst);
                    Ok(())
                },
            );
        });
        assert!(panicked.join().is_err());
        assert!(!written.load(std::sync::atomic::Ordering::SeqCst));
        assert_eq!(held.locked().desktop_peika.on_desktop, before);
        assert!(!held.locked().hooks_installed);
        // And the next one goes through.
        assert!(update_with(&held, |s| s.hooks_installed = true, |_| Ok(())).hooks_installed);
        assert!(held.locked().hooks_installed);
    }

    #[test]
    fn a_panic_while_an_update_is_written_leaves_the_old_settings() {
        let held = std::sync::Arc::new(Mutex::new(Settings::default()));
        let theirs = held.clone();
        let panicked =
            std::thread::spawn(move || update_with(&theirs, |s| s.hooks_installed = true, |_| panic!("the disk")));
        assert!(panicked.join().is_err());
        assert!(!held.locked().hooks_installed);
    }

    /// A settings.json in which no value is the default one.
    // Two #: the colours in it are written "#RRGGBB".
    const CUSTOM: &str = r##"{
  "soundEnabled": false,
  "soundVolume": 0.5,
  "autoCloseInterval": 30.0,
  "openOnHover": true,
  "quietWhenBusy": false,
  "requestsInWindow": false,
  "absenceInterval": 60.0,
  "activeIntegrations": ["integration_notion"],
  "mainPill": "agent_cursor",
  "screen": "cursor",
  "autostart": true,
  "hooksInstalled": true,
  "model": "some-model",
  "showPlanInNotch": true,
  "planRelayInstalled": true,
  "showCodexPlanInNotch": true,
  "chatProvider": "ollama",
  "chatModels": { "ollama": "llama3.2", "openai": "gpt-x" },
  "claudeCodeDir": "C:/work/app",
  "claudeCodeEffort": "high",
  "claudeCodeMode": "plan",
  "ollamaUrl": "http://127.0.0.1:11434",
  "lmstudioUrl": "http://127.0.0.1:1234",
  "customUrl": "https://llm.example.com",
  "shortcuts": { "openChat": { "keys": "Ctrl+Shift+K", "enabled": false } },
  "peikaOutfit": "witchHat",
  "pillColors": { "integration_claude": "#2DD4BF" },
  "language": "pt-BR",
  "desktopPeika": { "onDesktop": true, "spot": { "x": 1500.5, "y": -300.0, "space": "screen" } },
  "voice": { "enabled": true, "wake": false, "brain": "ollama", "brainModel": "qwen2.5:7b-instruct", "engine": "bundled", "hearingModel": "parakeet-110m", "followUp": 5, "speak": true, "speaker": "male", "embedModel": "nomic-embed-text", "cloud": true, "webAnswers": true, "webSearch": "brave", "debugLog": true },
  "searchEngine": "duckduckgo",
  "cryptoExchange": "okx",
  "cryptoCurrency": "EUR",
  "cryptoCoins": "DOGE, ADA",
  "awayMinutes": 25,
  "flow": { "enabled": true, "key": "RightAlt", "replacements": [["cloud code", "Claude Code"]], "dictionary": ["Supabase", "Koro"], "snippets": [["my address", "12 Rue Pasteur"]], "styles": [["slack", "sentences"]], "keepHistory": true, "cleanup": true, "translateTo": "French", "cleanupProvider": "ollama" },
  "theme": "plain",
  "themeFailedStarts": 1,
  "plain": { "quiet": true, "mode": "dark", "motion": "full", "look": "other", "bar": { "music": "never" }, "shrinkAfter": 30, "statusChip": "busy", "foldAfter": 9 }
}"##;

    /// What `CUSTOM` loads as: the same, plus the `version` a file from before
    /// there was one is given. (`CUSTOM` itself is left as `main` wrote it.)
    fn custom() -> Value {
        let mut value: Value = serde_json::from_str(CUSTOM).unwrap();
        value["version"] = json!(SETTINGS_VERSION);
        value
    }

    /// `CUSTOM` with one key replaced, or removed when `value` is `None`.
    fn custom_with(key: &str, value: Option<Value>) -> Vec<u8> {
        let mut object = custom().as_object().unwrap().clone();
        match value {
            Some(value) => object.insert(key.to_string(), value),
            None => object.remove(key),
        };
        serde_json::to_vec(&object).unwrap()
    }

    /// Settings compare through their JSON: the struct has no `PartialEq`.
    fn shown(settings: &Settings) -> Value {
        serde_json::to_value(settings).unwrap()
    }

    fn defaults() -> Value {
        shown(&Settings::default())
    }

    /// A fresh directory of our own, and the settings.json it will hold.
    fn scratch(name: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir()
            .join(format!("peika-settings-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("settings.json");
        (dir, file)
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        names
    }

    /// What was set aside under `settings.json.<kind>-…`.
    fn kept(dir: &Path, kind: &str) -> Vec<Vec<u8>> {
        let prefix = format!("settings.json.{kind}-");
        names(dir)
            .iter()
            .filter(|name| name.starts_with(&prefix))
            .map(|name| std::fs::read(dir.join(name)).unwrap())
            .collect()
    }

    // ── Reading ───────────────────────────────────────────────────────────────

    #[test]
    fn a_missing_file_is_the_defaults_and_is_not_created() {
        let (dir, file) = scratch("missing");
        assert_eq!(shown(&load_from(&file)), defaults());
        assert!(names(&dir).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_empty_file_is_the_defaults_and_nothing_is_set_aside() {
        let (dir, file) = scratch("empty");
        for nothing in [&b""[..], &b" \r\n\t "[..]] {
            std::fs::write(&file, nothing).unwrap();
            assert_eq!(shown(&load_from(&file)), defaults());
        }
        assert_eq!(names(&dir), ["settings.json"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_fields_do_not_touch_the_known_ones_and_are_kept_beside_them() {
        let bytes = custom_with("somethingFromALaterVersion", Some(json!({ "a": [1, 2] })));
        let mut expected = custom();
        expected["somethingFromALaterVersion"] = json!({ "a": [1, 2] });
        assert_eq!(shown(&parse(&bytes).unwrap()), expected);
    }

    #[test]
    fn a_file_from_before_the_model_setting_keeps_everything_else() {
        let loaded = shown(&parse(&custom_with("model", None)).unwrap());
        let mut expected = custom();
        expected["model"] = json!(crate::claude::DEFAULT_MODEL);
        assert_eq!(loaded, expected);
    }

    #[test]
    fn a_file_from_before_the_wardrobe_dresses_peika_for_the_seasons() {
        let loaded = parse(&custom_with("peikaOutfit", None)).unwrap();
        assert_eq!(loaded.peika_outfit, "auto");
        assert_eq!(loaded.model, "some-model");
        assert!(!loaded.sound_enabled);
    }

    #[test]
    fn a_file_from_before_the_desktop_peika_keeps_him_in_the_island() {
        let loaded = parse(&custom_with("desktopPeika", None)).unwrap();
        assert_eq!(loaded.desktop_peika, DesktopPeikaPref::default());
        assert!(!loaded.desktop_peika.on_desktop);
        assert_eq!(loaded.peika_outfit, "witchHat");
    }

    #[test]
    fn a_file_from_before_the_voice_brain_sends_nothing_anywhere_new() {
        // The cloud tier and web answers send what was said off this machine:
        // never on by default, and an older file is not consent.
        let d = Settings::default();
        assert_eq!(d.voice.embed_model, "");
        assert!(!d.voice.cloud);
        assert!(!d.voice.web_answers);
        assert_eq!(d.voice.web_search, "browser");
        assert_eq!(d.search_engine, "google");

        // A voice section written before them keeps what it had.
        let before = json!({ "enabled": true, "wake": false, "brain": "ollama", "brainModel": "qwen2.5:7b-instruct", "followUp": 5 });
        let old = parse(&custom_with("voice", Some(before))).unwrap();
        assert!(old.voice.enabled && !old.voice.wake);
        assert_eq!(old.voice.brain_model, "qwen2.5:7b-instruct");
        assert_eq!(old.voice.embed_model, "");
        assert!(!old.voice.cloud && !old.voice.web_answers);
        assert_eq!(old.voice.searches_with(), "browser");
        assert_eq!(parse(&custom_with("searchEngine", None)).unwrap().search_engine, "google");

        // Written, they are read.
        let new = parse(CUSTOM.as_bytes()).unwrap();
        assert_eq!(new.voice.embed_model, "nomic-embed-text");
        assert!(new.voice.cloud && new.voice.web_answers);
        assert_eq!(new.voice.searches_with(), "brave");
        assert_eq!(new.search_engine, "duckduckgo");
    }

    #[test]
    fn a_web_search_choice_this_build_does_not_know_opens_the_browser() {
        let with = |choice: Value| {
            let mut voice = custom()["voice"].clone();
            voice["webSearch"] = choice;
            parse(&custom_with("voice", Some(voice))).unwrap()
        };
        assert_eq!(with(json!("anthropic")).voice.searches_with(), "anthropic");
        // Kept as written, so a newer build's choice survives a save by this
        // one; read as the choice that asks nobody.
        let later = with(json!("searxng"));
        assert_eq!(later.voice.web_search, "searxng");
        assert_eq!(later.voice.searches_with(), "browser");
        assert_eq!(with(json!("Brave")).voice.searches_with(), "browser");
        assert_eq!(with(json!("")).voice.searches_with(), "browser");

        // A wrong type switches nothing on. The whole voice section falls
        // back with it — off — and nothing else does.
        let (dir, file) = scratch("voice-brain");
        for (key, wrong) in [("cloud", json!("yes")), ("webAnswers", json!(1)), ("webSearch", json!(["brave"])), ("embedModel", json!(3))] {
            let mut voice = custom()["voice"].clone();
            voice[key] = wrong;
            std::fs::write(&file, custom_with("voice", Some(voice))).unwrap();
            let odd = load_from(&file);
            assert_eq!(odd.voice, VoicePref::default(), "bad {key}");
            assert_eq!(odd.peika_outfit, "witchHat");
            assert_eq!(odd.search_engine, "duckduckgo");
        }
        let odd = parse(&custom_with("searchEngine", Some(json!(7)))).unwrap();
        assert_eq!(odd.search_engine, "google");
        assert!(odd.voice.cloud, "and the rest is kept");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_half_written_desktop_spot_costs_only_the_spot() {
        let loaded = parse(&custom_with(
            "desktopPeika",
            Some(json!({ "onDesktop": true, "spot": { "x": "left" } })),
        ))
        .unwrap();
        // The whole field falls back, and nothing else does.
        assert_eq!(loaded.desktop_peika, DesktopPeikaPref::default());
        assert_eq!(loaded.model, "some-model");

        let loaded = parse(&custom_with("desktopPeika", Some(json!({ "onDesktop": true })))).unwrap();
        assert!(loaded.desktop_peika.on_desktop);
        assert_eq!(loaded.desktop_peika.spot, None);
    }

    #[test]
    fn a_file_from_before_the_colours_paints_every_pill_as_the_catalog_says() {
        let loaded = parse(&custom_with("pillColors", None)).unwrap();
        assert!(loaded.pill_colors.is_empty());
        assert_eq!(loaded.peika_outfit, "witchHat");
    }

    #[test]
    fn pill_colours_are_kept_as_written_and_cost_nothing_else_when_unusable() {
        // A pill a newer build added keeps its colour through a save by this one.
        let loaded = parse(&custom_with("pillColors", Some(json!({ "agent_new": "#abcdef" })))).unwrap();
        assert_eq!(loaded.pill_colors.get("agent_new").map(String::as_str), Some("#abcdef"));
        // Not a map of strings: the colours fall back, and nothing else does.
        let loaded = parse(&custom_with("pillColors", Some(json!(["#2DD4BF"])))).unwrap();
        assert!(loaded.pill_colors.is_empty());
        assert_eq!(loaded.model, "some-model");
    }

    #[test]
    fn an_outfit_this_build_does_not_know_is_kept_as_written() {
        // A newer build may add outfits: the island shows "auto" for it, but
        // the choice must survive a save made by this one.
        let loaded = parse(&custom_with("peikaOutfit", Some(json!("topHat")))).unwrap();
        assert_eq!(loaded.peika_outfit, "topHat");
        // The language too: "" (follow the system) when absent, as it comes otherwise.
        assert_eq!(parse(&custom_with("language", None)).unwrap().language, "");
        assert_eq!(parse(&custom_with("language", Some(json!("xx")))).unwrap().language, "xx");
    }

    #[test]
    fn the_crypto_pill_starts_on_coinbase_in_dollars_with_three_coins() {
        let d = Settings::default();
        assert_eq!(d.crypto_exchange, "coinbase");
        assert_eq!(d.crypto_currency, "USD");
        assert_eq!(d.crypto_coins, "BTC, ETH, SOL");
        // A file from before the pill keeps every other setting.
        let loaded = shown(&parse(&custom_with("cryptoCoins", None)).unwrap());
        let mut expected = custom();
        expected["cryptoCoins"] = json!("BTC, ETH, SOL");
        assert_eq!(loaded, expected);
    }

    #[test]
    fn a_file_from_before_flow_leaves_it_off_on_right_ctrl() {
        let loaded = parse(&custom_with("flow", None)).unwrap();
        assert_eq!(loaded.flow, FlowPref::default());
        assert!(!loaded.flow.enabled);
        assert_eq!(loaded.flow.key, "RightCtrl");
        assert!(loaded.flow.replacements.is_empty() && loaded.flow.dictionary.is_empty());
        assert!(loaded.flow.snippets.is_empty() && loaded.flow.styles.is_empty());
        assert_eq!(loaded.peika_outfit, "witchHat");
    }

    #[test]
    fn flow_takes_the_defaults_for_what_its_part_of_the_file_lacks() {
        let loaded = parse(&custom_with("flow", Some(json!({ "enabled": true })))).unwrap();
        assert!(loaded.flow.enabled);
        assert_eq!(loaded.flow.key, "RightCtrl");
        assert!(loaded.flow.dictionary.is_empty());
        // A settings.json from before snippets and styles has neither.
        assert!(loaded.flow.snippets.is_empty() && loaded.flow.styles.is_empty());
        assert!(loaded.flow.keep_history);
    }

    #[test]
    fn flow_keeps_a_history_unless_told_not_to() {
        assert!(Settings::default().flow.keep_history);
        let off = parse(&custom_with("flow", Some(json!({ "keepHistory": false })))).unwrap();
        assert!(!off.flow.keep_history);
        let (dir, file) = scratch("flow-history");
        let mut settings = Settings::default();
        settings.flow.keep_history = false;
        save_to(&file, &settings).unwrap();
        assert!(!load_from(&file).flow.keep_history);
        let raw: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(raw["flow"]["keepHistory"], json!(false));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn flow_s_snippets_and_styles_survive_a_save_and_a_load() {
        let (dir, file) = scratch("flow-styles");
        let mut settings = Settings::default();
        settings.flow.snippets = vec![("my address".into(), "12 Rue Pasteur,\n75011 Paris".into())];
        settings.flow.styles = vec![("slack".into(), "sentences".into()), ("code".into(), "clean".into())];
        save_to(&file, &settings).unwrap();
        let loaded = load_from(&file);
        assert_eq!(loaded.flow, settings.flow);
        let raw: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(raw["flow"]["snippets"], json!([["my address", "12 Rue Pasteur,\n75011 Paris"]]));
        assert_eq!(raw["flow"]["styles"], json!([["slack", "sentences"], ["code", "clean"]]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_style_this_build_does_not_know_is_kept_as_written() {
        let loaded = parse(&custom_with("flow", Some(json!({ "styles": [["slack", "poetic"]] })))).unwrap();
        assert_eq!(loaded.flow.styles, vec![("slack".to_string(), "poetic".to_string())]);
    }

    #[test]
    fn flow_s_words_survive_a_save_and_a_load() {
        let (dir, file) = scratch("flow");
        let mut settings = Settings::default();
        settings.flow.enabled = true;
        settings.flow.replacements = vec![("cloud code".into(), "Claude Code".into())];
        settings.flow.dictionary = vec!["Supabase".into()];
        save_to(&file, &settings).unwrap();
        let loaded = load_from(&file);
        assert_eq!(loaded.flow, settings.flow);
        // Pairs are written as two-item arrays, which is what the page sends back.
        let raw: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(raw["flow"]["replacements"], json!([["cloud code", "Claude Code"]]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn flow_s_clean_up_and_translation_are_off_until_asked_for_and_survive_a_save() {
        let loaded = parse(&custom_with("flow", Some(json!({ "enabled": true })))).unwrap();
        assert!(!loaded.flow.cleanup);
        assert_eq!((loaded.flow.translate_to.as_str(), loaded.flow.cleanup_provider.as_str()), ("", ""));
        let (dir, file) = scratch("flow-cleanup");
        let mut settings = Settings::default();
        settings.flow.cleanup = true;
        settings.flow.translate_to = "French".into();
        settings.flow.cleanup_provider = "ollama".into();
        save_to(&file, &settings).unwrap();
        assert_eq!(load_from(&file).flow, settings.flow);
        let raw: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(raw["flow"]["translateTo"], "French");
        assert_eq!(raw["flow"]["cleanupProvider"], "ollama");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_crypto_choice_this_build_does_not_know_is_kept_as_written() {
        let loaded = parse(&custom_with("cryptoExchange", Some(json!("kraken")))).unwrap();
        assert_eq!(loaded.crypto_exchange, "kraken");
    }

    #[test]
    fn a_file_from_the_classic_days_loads_and_keeps_what_it_said() {
        assert_eq!(Settings::default().theme, "plain");
        for said in [None, Some(json!("classic")), Some(json!("plain")), Some(json!("glass")), Some(json!(""))] {
            assert!(parse(&custom_with("theme", said.clone())).is_some(), "{said:?}");
        }
        let mut old = custom().as_object().unwrap().clone();
        old.insert("theme".into(), json!("classic"));
        old.insert("activeIntegrations".into(), json!(["integration_github", "integration_spotify"]));
        old.insert("pillColors".into(), json!({ "integration_github": "#ff8800" }));
        let loaded = parse(&serde_json::to_vec(&old).unwrap()).expect("loads");
        assert_eq!(loaded.theme, "classic", "kept for an older build");
        assert_eq!(loaded.active_integrations, ["integration_github", "integration_spotify"]);
        assert_eq!(loaded.pill_colors.get("integration_github").map(String::as_str), Some("#ff8800"));
        assert_eq!(Settings::default().theme_failed_starts, 0);
    }

    #[test]
    fn requests_are_in_their_own_window_unless_the_file_says_otherwise() {
        assert!(Settings::default().requests_in_window);
        // An older file, without the field.
        let older = parse(&custom_with("requestsInWindow", None));
        assert_eq!(older.map(|older| older.requests_in_window), Some(true));
        let off = parse(&custom_with("requestsInWindow", Some(json!(false)))).unwrap_or_default();
        assert!(!off.requests_in_window);
        let (dir, file) = scratch("requests-in-window");
        assert!(save_to(&file, &off).is_ok());
        assert!(!load_from(&file).requests_in_window);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_field_takes_its_default_and_the_rest_are_kept() {
        for key in custom().as_object().unwrap().keys() {
            let loaded = parse(&custom_with(key, None))
                .unwrap_or_else(|| panic!("a file without {key} was thrown away"));
            let mut expected = custom();
            expected[key] = defaults()[key].clone();
            assert_eq!(shown(&loaded), expected, "without {key}");
        }
    }

    #[test]
    fn a_field_of_the_wrong_type_takes_its_default_and_the_rest_are_kept() {
        for (key, wrong) in [
            ("soundVolume", json!("loud")),
            ("soundEnabled", json!(1)),
            ("activeIntegrations", json!("integration_n8n")),
            ("mainPill", json!(["agent_cursor"])),
            ("screen", Value::Null),
            ("shortcuts", json!("Ctrl+Alt+A")),
            ("cryptoCoins", json!(["BTC"])),
            ("awayMinutes", json!("ten")),
            ("flow", json!("on")),
        ] {
            let loaded = parse(&custom_with(key, Some(wrong)))
                .unwrap_or_else(|| panic!("a file with a bad {key} was thrown away"));
            let mut expected = custom();
            expected[key] = defaults()[key].clone();
            assert_eq!(shown(&loaded), expected, "bad {key}");
        }
    }

    #[test]
    fn a_utf8_bom_is_not_corruption() {
        // What PowerShell 5's `Set-Content -Encoding utf8` and Notepad write.
        let (dir, file) = scratch("bom");
        let mut bytes = vec![0xEF, 0xBB, 0xBF];
        bytes.extend_from_slice(CUSTOM.as_bytes());
        std::fs::write(&file, &bytes).unwrap();
        assert_eq!(shown(&load_from(&file)), custom());
        assert_eq!(names(&dir), ["settings.json"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unusable_file_is_the_defaults_and_is_set_aside_byte_for_byte() {
        for (name, bad) in [
            ("invalid", &b"{ \"soundVolume\": 0.5, \xff oops"[..]),
            ("not-an-object", &b"[1, 2, 3]"[..]),
        ] {
            let (dir, file) = scratch(name);
            std::fs::write(&file, bad).unwrap();
            assert_eq!(shown(&load_from(&file)), defaults());
            assert_eq!(kept(&dir, "corrupt"), [bad.to_vec()], "{name}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_second_unusable_file_never_replaces_the_copy_of_the_first() {
        // Both within the same second: the names must still differ.
        let (dir, file) = scratch("twice");
        let (first, second) = (&b"{ first"[..], &b"{ second"[..]);
        std::fs::write(&file, first).unwrap();
        load_from(&file);
        std::fs::write(&file, second).unwrap();
        load_from(&file);
        let mut copies = kept(&dir, "corrupt");
        copies.sort();
        assert_eq!(copies, [first.to_vec(), second.to_vec()]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn something_that_is_not_a_readable_file_is_the_defaults_and_is_left_alone() {
        // A directory in the file's place: a read error that is not "not found".
        let (dir, file) = scratch("unreadable");
        std::fs::create_dir(&file).unwrap();
        assert_eq!(shown(&load_from(&file)), defaults());
        assert_eq!(names(&dir), ["settings.json"]);
        assert!(file.is_dir());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Opens `path` the way a process that shares nothing does: nobody else can
    /// read or write it until the handle is dropped.
    #[cfg(windows)]
    fn locked(path: &Path) -> std::fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new().read(true).share_mode(0).open(path).unwrap()
    }

    #[cfg(windows)]
    #[test]
    fn a_file_that_could_not_be_read_is_set_aside_before_it_is_saved_over() {
        let (dir, file) = scratch("locked-then-free");
        std::fs::write(&file, CUSTOM).unwrap();
        let lock = locked(&file);
        let loaded = load_from(&file);
        assert_eq!(shown(&loaded), defaults());
        drop(lock);

        save_to(&file, &loaded).unwrap();
        assert_eq!(kept(&dir, "unread"), [CUSTOM.as_bytes().to_vec()]);
        assert_eq!(shown(&load_from(&file)), defaults());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn a_file_that_still_cannot_be_read_is_not_saved_over() {
        let (dir, file) = scratch("locked");
        std::fs::write(&file, CUSTOM).unwrap();
        let lock = locked(&file);
        let loaded = load_from(&file);
        assert!(save_to(&file, &loaded).is_err());
        drop(lock);
        assert_eq!(std::fs::read(&file).unwrap(), CUSTOM.as_bytes());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn what_could_not_be_read_is_never_saved_over_unseen() {
        // The same as the two locked-file tests above, on every platform: a
        // directory in the file's place cannot be read either.
        let (dir, file) = scratch("unread");
        std::fs::create_dir(&file).unwrap();
        let loaded = load_from(&file);

        // Still unreadable: the save is refused and nothing is touched.
        assert!(save_to(&file, &loaded).is_err());
        assert!(file.is_dir());
        assert_eq!(names(&dir), ["settings.json"]);

        // Readable by now: kept aside first, and only then saved over.
        std::fs::remove_dir(&file).unwrap();
        std::fs::write(&file, CUSTOM).unwrap();
        save_to(&file, &loaded).unwrap();
        assert_eq!(kept(&dir, "unread"), [CUSTOM.as_bytes().to_vec()]);
        assert_eq!(shown(&load_from(&file)), defaults());
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ── Copies set aside ──────────────────────────────────────────────────────

    #[test]
    fn an_unusable_file_is_set_aside_once_however_often_it_is_loaded() {
        let (dir, file) = scratch("once");
        std::fs::write(&file, b"{ broken").unwrap();
        for _ in 0..3 {
            load_from(&file);
        }
        assert_eq!(kept(&dir, "corrupt"), [b"{ broken".to_vec()]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copies_made_within_the_same_second_are_numbered_and_none_is_written_over() {
        let (dir, file) = scratch("numbered");
        let stamp = "20260102-030405";
        let contents = [&b"one"[..], &b"two"[..], &b"three"[..]];
        let copies: Vec<PathBuf> = contents
            .iter()
            .map(|bytes| set_aside_as(&file, "corrupt", stamp, bytes, write_whole).unwrap())
            .collect();

        let named = |suffix: &str| dir.join(format!("settings.json.corrupt-{stamp}{suffix}"));
        assert_eq!(copies, [named(""), named("-1"), named("-2")]);
        for (copy, bytes) in copies.iter().zip(contents) {
            assert_eq!(std::fs::read(copy).unwrap(), bytes);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_copy_that_could_not_be_written_whole_is_removed() {
        fn half_then_fail(file: &mut std::fs::File, bytes: &[u8]) -> std::io::Result<()> {
            use std::io::Write;
            file.write_all(&bytes[..bytes.len() / 2])?;
            Err(std::io::Error::other("the disk is full"))
        }
        let (dir, file) = scratch("half");
        let copy = set_aside_as(&file, "corrupt", "20260102-030405", b"all of it", half_then_fail);
        assert!(copy.is_err());
        assert!(names(&dir).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_field_name_cannot_start_a_line_of_its_own_in_the_log() {
        let forged = "volume\r\n2026-01-02 03:04:05 hook id=1 answered allow";
        let line = unusable_field(forged);
        assert!(!line.contains(['\r', '\n']));
        assert!(line.contains(r"volume\r\n2026-01-02"));
    }

    // ── Writing ───────────────────────────────────────────────────────────────

    /// A dotfiles setup keeps the real file elsewhere and links to it.
    #[cfg(unix)]
    #[test]
    fn a_save_through_a_symlink_keeps_the_link_and_writes_its_target() {
        let (dir, file) = scratch("symlink");
        let real = dir.join("dotfiles-settings.json");
        std::fs::write(&real, CUSTOM).unwrap();
        std::os::unix::fs::symlink(&real, &file).unwrap();

        save_to(&file, &Settings::default()).unwrap();
        assert!(std::fs::symlink_metadata(&file).unwrap().file_type().is_symlink());
        assert_eq!(shown(&parse(&std::fs::read(&real).unwrap()).unwrap()), defaults());
        assert_eq!(names(&dir), ["dotfiles-settings.json", "settings.json"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn every_field_survives_a_save_and_a_load() {
        let (dir, file) = scratch("round-trip");
        let settings: Settings = serde_json::from_str(CUSTOM).unwrap();
        save_to(&file, &settings).unwrap();
        assert_eq!(shown(&load_from(&file)), custom());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_file_holds_the_camel_case_keys_the_front_end_uses() {
        let (dir, file) = scratch("keys");
        save_to(&file, &Settings::default()).unwrap();
        let written: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        let keys: Vec<&str> = written.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(
            keys,
            [
                "version",
                "soundEnabled",
                "soundVolume",
                "autoCloseInterval",
                "openOnHover",
                "quietWhenBusy",
                "requestsInWindow",
                "absenceInterval",
                "activeIntegrations",
                "mainPill",
                "screen",
                "autostart",
                "hooksInstalled",
                "model",
                "showPlanInNotch",
                "planRelayInstalled",
                "showCodexPlanInNotch",
                "chatProvider",
                "chatModels",
                "claudeCodeDir",
                "claudeCodeEffort",
                "claudeCodeMode",
                "ollamaUrl",
                "lmstudioUrl",
                "customUrl",
                "shortcuts",
                "peikaOutfit",
                "pillColors",
                "language",
                "desktopPeika",
                "voice",
                "searchEngine",
                "cryptoExchange",
                "cryptoCurrency",
                "cryptoCoins",
                "awayMinutes",
                "flow",
                "theme",
                "themeFailedStarts",
                "plain",
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_save_replaces_the_file_that_was_there() {
        let (dir, file) = scratch("replace");
        std::fs::write(&file, CUSTOM).unwrap();
        save_to(&file, &Settings::default()).unwrap();
        assert_eq!(shown(&load_from(&file)), defaults());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_save_leaves_nothing_but_settings_json_behind() {
        let (dir, file) = scratch("tidy");
        save_to(&file, &Settings::default()).unwrap();
        save_to(&file, &Settings::default()).unwrap();
        assert_eq!(names(&dir), ["settings.json"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_temporary_file_that_cannot_be_written_leaves_the_original_alone() {
        // The new contents go to a file beside the target first. With a
        // directory squatting on that name, the write cannot even start.
        let (dir, file) = scratch("blocked");
        std::fs::write(&file, CUSTOM).unwrap();
        let temp = dir.join(format!("settings.json.peika-{}", std::process::id()));
        std::fs::create_dir(&temp).unwrap();

        assert!(save_to(&file, &Settings::default()).is_err());
        assert_eq!(std::fs::read(&file).unwrap(), CUSTOM.as_bytes());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `CUSTOM` as a newer build might have written it: `extra` added at the
    /// top level, and for each `(section, added)` the fields of `added` put
    /// inside that section's object. It carries no `version`.
    fn from_the_future(extra: Value, inside: &[(&str, Value)]) -> Vec<u8> {
        let mut file: Value = serde_json::from_str(CUSTOM).unwrap();
        for (key, value) in extra.as_object().unwrap() {
            file[key] = value.clone();
        }
        for (section, added) in inside {
            for (key, value) in added.as_object().unwrap() {
                file[*section][key] = value.clone();
            }
        }
        serde_json::to_vec(&file).unwrap()
    }

    /// The file `save_to` wrote, read back as JSON.
    fn written(file: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap()
    }

    #[test]
    fn a_file_written_by_main_loads_with_no_field_changed() {
        // Everything in it comes back as written; only `version` is new.
        let loaded = shown(&parse(CUSTOM.as_bytes()).unwrap());
        let original: Value = serde_json::from_str(CUSTOM).unwrap();
        for (key, value) in original.as_object().unwrap() {
            assert_eq!(&loaded[key], value, "{key}");
        }
        assert_eq!(loaded, custom());
    }

    #[test]
    fn a_field_from_a_newer_build_survives_a_load_and_a_save() {
        let (dir, file) = scratch("future-top");
        let future = json!({ "fromTheFuture": { "a": 1 } });
        std::fs::write(&file, from_the_future(future.clone(), &[])).unwrap();
        save_to(&file, &load_from(&file)).unwrap();
        assert_eq!(written(&file)["fromTheFuture"], future["fromTheFuture"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_field_from_a_newer_build_inside_flow_voice_and_desktop_peika_survives() {
        let (dir, file) = scratch("future-nested");
        let added = json!({ "fromTheFuture": { "a": [1, 2], "b": null } });
        let sections =
            [("flow", added.clone()), ("voice", added.clone()), ("desktopPeika", added.clone()), ("plain", added.clone())];
        std::fs::write(&file, from_the_future(json!({}), &sections)).unwrap();
        save_to(&file, &load_from(&file)).unwrap();
        let after = written(&file);
        for (section, _) in &sections {
            assert_eq!(after[*section]["fromTheFuture"], added["fromTheFuture"], "in {section}");
        }
        // What this build knows is still where it was.
        assert_eq!(after["flow"]["key"], "RightAlt");
        assert_eq!(after["voice"]["brain"], "ollama");
        assert_eq!(after["desktopPeika"]["spot"]["x"], 1500.5);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn what_a_page_does_not_send_back_is_kept_from_the_current_settings() {
        let mut current = parse(&from_the_future(
            json!({ "fromTheFuture": 1, "version": 7 }),
            &[
                ("flow", json!({ "x": 1 })),
                ("voice", json!({ "y": 2 })),
                ("desktopPeika", json!({ "z": 3 })),
                ("plain", json!({ "p": 4 })),
            ],
        ))
        .unwrap();
        assert_eq!(current.version, 7);
        // The page's copy knows none of those, and changes one setting.
        let mut page = Settings { screen: "cursor".into(), ..Settings::default() };
        page.keep_unknown_from(&current);
        let after = shown(&page);
        assert_eq!(after["version"], 7);
        assert_eq!(after["fromTheFuture"], 1);
        assert_eq!(after["flow"]["x"], 1);
        assert_eq!(after["voice"]["y"], 2);
        assert_eq!(after["desktopPeika"]["z"], 3);
        assert_eq!(after["plain"]["p"], 4);
        assert_eq!(after["screen"], "cursor");
        current.version = SETTINGS_VERSION;
    }

    #[test]
    fn a_file_with_no_version_is_version_0_and_is_saved_as_the_current_one() {
        let (dir, file) = scratch("version-0");
        assert_eq!(stored_version(&Map::new()), 0);
        std::fs::write(&file, CUSTOM).unwrap();
        let loaded = load_from(&file);
        assert_eq!(loaded.version, SETTINGS_VERSION);
        save_to(&file, &loaded).unwrap();
        assert_eq!(written(&file)["version"], json!(SETTINGS_VERSION));
        assert!(kept(&dir, "newer").is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_from_a_newer_build_keeps_its_version_and_is_copied_aside_once() {
        let (dir, file) = scratch("version-7");
        let bytes = custom_with("version", Some(json!(7)));
        std::fs::write(&file, &bytes).unwrap();

        let first = load_from(&file);
        let second = load_from(&file);
        assert_eq!(first.version, 7);
        assert_eq!(second.version, 7);
        // Once, byte for byte, however often it is loaded.
        assert_eq!(kept(&dir, "newer"), [bytes]);

        save_to(&file, &second).unwrap();
        assert_eq!(written(&file)["version"], 7);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_at_this_version_is_not_copied_aside() {
        let (dir, file) = scratch("version-1");
        std::fs::write(&file, custom_with("version", Some(json!(SETTINGS_VERSION)))).unwrap();
        load_from(&file);
        assert_eq!(names(&dir), ["settings.json"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_unknown_fields_and_the_version_survive_a_field_of_the_wrong_type() {
        let (dir, file) = scratch("future-salvage");
        let mut bytes: Value = serde_json::from_slice(&from_the_future(
            json!({ "fromTheFuture": { "a": 1 }, "version": 7 }),
            &[("flow", json!({ "x": 1 }))],
        ))
        .unwrap();
        bytes["soundVolume"] = json!("loud");
        std::fs::write(&file, serde_json::to_vec(&bytes).unwrap()).unwrap();

        let loaded = load_from(&file);
        assert_eq!(loaded.sound_volume, Settings::default().sound_volume);
        save_to(&file, &loaded).unwrap();
        let after = written(&file);
        assert_eq!(after["version"], 7);
        assert_eq!(after["fromTheFuture"], json!({ "a": 1 }));
        assert_eq!(after["flow"]["x"], 1);
        assert_eq!(after["flow"]["key"], "RightAlt");
        assert_eq!(after["awayMinutes"], 25);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_default_settings_are_written_with_the_current_version() {
        assert_eq!(defaults()["version"], json!(1));
    }
}
