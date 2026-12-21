// Dropped files are copied into %LOCALAPPDATA%\Peika\inbox so the original is
// never touched and the copy survives the drag source going away.
// The inbox is swept of anything older than a week, as on macOS.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::Serialize;

use crate::lock::MutexExt;
use crate::settings;

const KEEP_FOR: Duration = Duration::from_secs(7 * 24 * 60 * 60);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DroppedFile {
    pub name: String,
    pub path: String,
    pub size: u64,
}

pub fn inbox_dir() -> PathBuf {
    settings::local_dir().join("inbox")
}

// ── Paths a real drop delivered ─────────────────────────────────────────────
//
// `ingest_file` is callable from the page, so on its own it would copy any file
// the user can read (a script injected into the page could pull in ~/.ssh).
// Only paths the OS just delivered through a real drop are accepted: WebView2's
// drop objects on Windows (webview_drop.rs), Tauri's drag-drop window event
// elsewhere (lib.rs). Each is good once, for a couple of minutes.

const DROP_VALID_FOR: Duration = Duration::from_secs(120);
const DROP_MAX_PENDING: usize = 64;

static DROPPED: std::sync::Mutex<Vec<(String, std::time::Instant)>> = std::sync::Mutex::new(Vec::new());

/// Records paths that came from a real drop.
pub fn allow_dropped<I: IntoIterator<Item = String>>(paths: I) {
    let mut list = DROPPED.locked();
    let now = std::time::Instant::now();
    list.retain(|(_, at)| now.duration_since(*at) < DROP_VALID_FOR);
    for p in paths {
        list.push((p, now));
    }
    let excess = list.len().saturating_sub(DROP_MAX_PENDING);
    list.drain(..excess);
}

/// True (once) when `path` was delivered by a drop in the last couple of minutes.
fn take_dropped(path: &str) -> bool {
    let mut list = DROPPED.locked();
    let now = std::time::Instant::now();
    list.retain(|(_, at)| now.duration_since(*at) < DROP_VALID_FOR);
    match list.iter().position(|(p, _)| p == path) {
        Some(i) => {
            list.remove(i);
            true
        }
        None => false,
    }
}

pub fn ingest(source: &str) -> Result<DroppedFile, String> {
    if !take_dropped(source) {
        return Err(crate::i18n::t("Only files dropped on the island can be added."));
    }
    let src = Path::new(source);
    let meta = std::fs::metadata(src)
        .map_err(|e| crate::i18n::tf("Cannot read {path}: {error}", &[("path", source), ("error", &e.to_string())]))?;
    if meta.is_dir() {
        return Err(crate::i18n::t("Folders can't be dropped yet."));
    }

    let dir = inbox_dir();
    crate::platform::ensure_private_dir(&settings::local_dir()).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let name = src
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".into());

    let mut dest = dir.join(&name);
    if dest.exists() {
        let stem = src.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let ext = src.extension().map(|s| format!(".{}", s.to_string_lossy())).unwrap_or_default();
        for i in 2..1000 {
            let candidate = dir.join(format!("{stem} ({i}){ext}"));
            if !candidate.exists() {
                dest = candidate;
                break;
            }
        }
    }

    std::fs::copy(src, &dest).map_err(|e| crate::i18n::tf("Cannot copy: {error}", &[("error", &e.to_string())]))?;
    // CopyFileEx carries the source's timestamps across, so a file last edited
    // three years ago would arrive already older than the sweep window and be
    // deleted on the spot. The inbox ages from when *we* copied it.
    if let Ok(file) = std::fs::File::options().write(true).open(&dest) {
        let _ = file.set_modified(SystemTime::now());
    }
    sweep(&dir);

    Ok(DroppedFile {
        name,
        path: dest.to_string_lossy().to_string(),
        size: meta.len(),
    })
}

/// Deletes Peika's copy of a dropped file. Only a file directly inside `dir`
/// (the inbox) is removed: anything else, the inbox itself, a folder, or a path
/// that leaves it by `..` or a link, is refused.
pub fn remove_copy_in(dir: &Path, path: &str) -> Result<(), String> {
    let target = own_copy_in(dir, path).ok_or_else(|| crate::i18n::t("Only Koro's own copies can be removed."))?;
    std::fs::remove_file(&target).map_err(|e| e.to_string())
}

/// The file itself when `path` is a plain file directly inside `dir`, after
/// links and `..` are resolved; None for anything else.
fn own_copy_in(dir: &Path, path: &str) -> Option<PathBuf> {
    let inbox = std::fs::canonicalize(dir).ok()?;
    let target = std::fs::canonicalize(path).ok()?;
    if target.parent() != Some(inbox.as_path()) {
        return None;
    }
    std::fs::symlink_metadata(&target).ok()?.is_file().then_some(target)
}

/// Kinds of file that would run as a program if opened: these are shown in
/// their folder, never opened.
const RUNS: &[&str] = &[
    "exe", "com", "bat", "cmd", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "msi", "msp", "scr", "pif",
    "lnk", "url", "hta", "cpl", "jar", "reg", "inf", "sh", "bash", "zsh", "run", "appimage", "desktop", "py", "pyw",
    "pl", "rb", "application", "appref-ms", "msc", "scf", "gadget", "website", "settingcontent-ms", "library-ms",
];

/// Whether opening the file could run it.
pub fn runs_as_program(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase);
    ext.map_or(true, |e| RUNS.contains(&e.as_str()))
}

/// What opening a copy does: open it in the user's own app, or show it in its folder.
#[derive(Debug, PartialEq, Eq)]
pub enum Opening {
    App(PathBuf),
    Folder(PathBuf),
}

/// How Koro's copy in `dir` opens; refused for anything that is not one.
pub fn opening_in(dir: &Path, path: &str) -> Result<Opening, String> {
    let target = own_copy_in(dir, path).ok_or_else(|| crate::i18n::t("Only Koro's own copies can be opened."))?;
    Ok(if runs_as_program(&target) { Opening::Folder(target) } else { Opening::App(target) })
}

/// Opens Koro's copy in the user's app for its kind, or shows a program in its folder.
pub fn open_copy(path: &str) -> Result<(), String> {
    match opening_in(&inbox_dir(), path)? {
        Opening::App(target) => crate::platform::open_file(&target),
        Opening::Folder(target) => crate::platform::show_in_folder(&target),
    }
    Ok(())
}

/// Deletes Peika's copy in the inbox; see `remove_copy_in`.
pub fn remove_copy(path: &str) -> Result<(), String> {
    remove_copy_in(&inbox_dir(), path)
}

/// Drops anything copied here more than a week ago. `ingest` stamps every copy
/// with the time it landed, so this really is the age of the copy and not the
/// age of whatever the user happened to drag in.
fn sweep(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else { continue };
        let Ok(copied) = meta.modified() else { continue };
        if now.duration_since(copied).map(|age| age > KEEP_FOR).unwrap_or(false) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copy_opens_only_inside_the_inbox_and_a_program_only_shows_its_folder() {
        let tmp = std::env::temp_dir().join(format!("koro-open-{}", std::process::id()));
        let inbox = tmp.join("inbox");
        std::fs::create_dir_all(&inbox).unwrap();
        for name in ["cat.png", "setup.EXE", "run.ps1", "noext", "link.lnk"] {
            std::fs::write(inbox.join(name), b"x").unwrap();
        }
        std::fs::write(tmp.join("outside.png"), b"x").unwrap();
        let at = |name: &str| inbox.join(name).to_string_lossy().into_owned();
        let real = |name: &str| std::fs::canonicalize(inbox.join(name)).unwrap();
        assert_eq!(opening_in(&inbox, &at("cat.png")), Ok(Opening::App(real("cat.png"))));
        for name in ["setup.EXE", "run.ps1", "noext", "link.lnk"] {
            assert_eq!(opening_in(&inbox, &at(name)), Ok(Opening::Folder(real(name))), "{name}");
        }
        assert!(opening_in(&inbox, &tmp.join("outside.png").to_string_lossy()).is_err());
        assert!(opening_in(&inbox, &inbox.join("..").join("outside.png").to_string_lossy()).is_err());
        assert!(opening_in(&inbox, &inbox.to_string_lossy()).is_err());
        assert!(opening_in(&inbox, &at("gone.png")).is_err());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn a_copy_is_removed_only_inside_the_inbox() {
        let tmp = std::env::temp_dir().join(format!("peika-remove-{}", std::process::id()));
        let inbox = tmp.join("inbox");
        std::fs::create_dir_all(inbox.join("sub")).unwrap();
        let copy = inbox.join("note.txt");
        let outside = tmp.join("original.txt");
        let deeper = inbox.join("sub").join("deep.txt");
        for file in [&copy, &outside, &deeper] {
            std::fs::write(file, b"x").unwrap();
        }
        let s = |p: &Path| p.to_string_lossy().to_string();
        // Outside, through "..", the inbox itself, a folder in it, a file deeper in it, a path that is not there.
        assert!(remove_copy_in(&inbox, &s(&outside)).is_err());
        assert!(remove_copy_in(&inbox, &s(&inbox.join("..").join("original.txt"))).is_err());
        assert!(remove_copy_in(&inbox, &s(&inbox)).is_err());
        assert!(remove_copy_in(&inbox, &s(&inbox.join("sub"))).is_err());
        assert!(remove_copy_in(&inbox, &s(&deeper)).is_err());
        assert!(remove_copy_in(&inbox, &s(&inbox.join("gone.txt"))).is_err());
        assert!(outside.exists() && deeper.exists());
        remove_copy_in(&inbox, &s(&copy)).unwrap();
        assert!(!copy.exists());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn ingest_copies_and_never_overwrites() {
        let tmp = std::env::temp_dir().join(format!("peika-test-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let source = tmp.join("note.txt");
        std::fs::write(&source, b"hello").unwrap();

        let drop = |p: &Path| allow_dropped([p.to_string_lossy().to_string()]);
        drop(&source);
        let first = ingest(source.to_str().unwrap()).unwrap();
        assert_eq!(first.name, "note.txt");
        assert_eq!(std::fs::read(&first.path).unwrap(), b"hello");

        // A second drop of the same name must not clobber the first copy.
        std::fs::write(&source, b"second").unwrap();
        drop(&source);
        let second = ingest(source.to_str().unwrap()).unwrap();
        assert_ne!(first.path, second.path);
        assert_eq!(std::fs::read(&first.path).unwrap(), b"hello");
        assert_eq!(std::fs::read(&second.path).unwrap(), b"second");

        // Folders are refused rather than silently ignored.
        drop(&tmp);
        assert!(ingest(tmp.to_str().unwrap()).is_err());

        // An ancient source must not arrive already older than the sweep window.
        let old_source = tmp.join("ancient.txt");
        std::fs::write(&old_source, b"old").unwrap();
        let long_ago = SystemTime::now() - KEEP_FOR - Duration::from_secs(60 * 60);
        std::fs::File::options()
            .write(true)
            .open(&old_source)
            .unwrap()
            .set_modified(long_ago)
            .unwrap();
        drop(&old_source);
        let aged = ingest(old_source.to_str().unwrap()).unwrap();
        assert!(
            Path::new(&aged.path).exists(),
            "a file copied just now was swept as if it were a week old"
        );
        let _ = std::fs::remove_file(&aged.path);

        let _ = std::fs::remove_file(&first.path);
        let _ = std::fs::remove_file(&second.path);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}

#[cfg(test)]
mod drop_tests {
    use super::*;

    // One test: the list is process-wide and tests run in parallel.
    #[test]
    fn only_a_dropped_path_is_ingested_once_and_the_list_stays_bounded() {
        let p = "/tmp/peika-test-not-dropped.txt".to_string();
        assert!(ingest(&p).is_err(), "never dropped");
        allow_dropped([p.clone()]);
        assert!(take_dropped(&p));
        assert!(!take_dropped(&p), "good once");

        allow_dropped((0..200).map(|i| format!("/tmp/bounded-{i}")));
        assert!(DROPPED.lock().unwrap().len() <= DROP_MAX_PENDING);
        assert!(take_dropped("/tmp/bounded-199"));
        assert!(!take_dropped("/tmp/bounded-0"));
    }
}
