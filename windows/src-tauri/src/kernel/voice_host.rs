// Voice's turns in the app, and the click Rust asks for itself.
//
// The one `Turns` (voice_turns.rs): a turn begins when Rust hears a sentence
// (voice/mod.rs `tell`), and ends when the island is done with it
// (`voice_turn_end`), at the next sentence, when the island cancels or rests
// (voice/mod.rs), or at its deadline, which is looked at when a call is made:
// no timer runs. A page cannot begin a turn. While one is live, the island's
// calls to the guarded commands are voice's (`who`).
//
// `Confirms` is the click: its live version shows a toast that Rust made, with
// an id of its own (`confirm-<n>`, which no page may use: toast.rs), and takes
// its answer from the toasts' window only. True for a click on its button and
// nothing else. The lock is taken and let go of in one statement, never over
// an await. The log has fixed lines only: nothing of a sentence, a message or
// a request.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use super::caller::{Caller, Id, Kind as CallerKind};
use super::voice_turns::{self, Turns};
use crate::lock::MutexExt;
use crate::toast::{self, Answer, Toast};

static TURNS: Mutex<Turns> = Mutex::new(Turns::new());
/// The ids of Rust's own confirmations: `confirm-1`, `confirm-2`…
static CONFIRMS: AtomicU64 = AtomicU64::new(0);
/// How long a click is waited for; then it counts as Cancel. As a cloud call
/// waits for the island (voice/mcp.rs).
const CLICK_WAIT_MS: u64 = 60_000;
const CLICK_WAIT: Duration = Duration::from_millis(CLICK_WAIT_MS);
/// What a toast's words may be: a page's are cut to these.
const MAX_TITLE: usize = 200;
const MAX_CHANGE: usize = 600;
const MAX_ACTION: usize = 40;
/// The island's window: the one that ends a turn.
const ISLAND: &str = "island";

/// The time since the first look, for the turns' deadlines.
fn now() -> Duration {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed()
}

/// Rust heard a sentence: a turn begins, and any live one ends. Its number.
/// `logged`: not for a sentence said without the wake phrase, which may be
/// any sentence said near the microphone (voice/mod.rs `tell`).
pub fn begin(logged: bool) -> u64 {
    let number = TURNS.locked().begin(now());
    if logged {
        crate::log::line("voice turn: begun");
    }
    number
}

/// The island cancelled, or rests: no turn is live.
pub fn end() {
    let ended = TURNS.locked().end();
    if ended {
        crate::log::line("voice turn: ended");
    }
}

/// Whether a turn is live now.
pub fn live() -> bool {
    TURNS.locked().live(now()).is_some()
}

/// Who a guarded call is: the island is voice while a turn is live.
pub fn who(caller: Caller) -> Caller {
    let turns = TURNS.locked();
    voice_turns::who(caller, &turns, now())
}

/// What a confirmation shows: the question, the exact change, and the word on
/// its button. Made by Rust from what the entry is about to do, or a page's
/// own (`confirm_ask`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Words {
    pub title: String,
    pub change: String,
    pub action: String,
}

/// The user's click on the exact words, or not.
pub(super) trait Confirms {
    /// True only for a click on the button: Cancel, closed, out of time, or no
    /// toast to show it in are false.
    async fn click(&self, words: Words) -> bool;
}

/// The toast, drawn and answered in the toasts' window.
pub(super) struct Toasted<'a>(pub(super) &'a AppHandle);

impl Confirms for Toasted<'_> {
    async fn click(&self, words: Words) -> bool {
        let id = format!("confirm-{}", CONFIRMS.fetch_add(1, Ordering::Relaxed).wrapping_add(1));
        let mut asked = Toast::new(toast::Kind::Warning, words.title)
            .id(id.clone())
            .decision_labeled(words.action, crate::i18n::t("Cancel"))
            .duration_ms(CLICK_WAIT_MS);
        asked.text = Some(words.change).filter(|change| !change.trim().is_empty());
        match tokio::time::timeout(CLICK_WAIT, toast::ask(self.0, asked)).await {
            Ok(Answer::Yes) => true,
            Ok(Answer::No | Answer::Dismissed) => false,
            Err(_elapsed) => {
                toast::dismiss(self.0, &id);
                false
            }
        }
    }
}

/// One line of at most `most` characters, as the page cuts one
/// (capabilities/shared.ts `cut`): a longer one ends in "…".
pub(super) fn cut(text: &str, most: usize) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= most {
        return line;
    }
    let kept: String = line.chars().take(most.saturating_sub(1)).collect();
    format!("{kept}…")
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// The island is done with a turn: its result is shown, or it was dropped.
/// Only the island's window, and only the turn of that number: one begun since
/// goes on.
#[tauri::command]
pub fn voice_turn_end(caller: Caller, turn: u64) {
    let island = caller.kind() == CallerKind::Shell && Id::new(ISLAND).as_ref() == Ok(caller.id());
    if !island {
        crate::log::line("voice turn: end ignored");
        return;
    }
    let ended = TURNS.locked().end_of(turn);
    if ended {
        crate::log::line("voice turn: ended");
    }
}

/// A page's confirmation, through Rust's toast: the words are the page's, the
/// click is the user's, and only the toasts' window answers it. True for a
/// click on its button. Only a shell asks (`Caller`).
#[tauri::command]
pub async fn confirm_ask(_caller: Caller, app: AppHandle, title: String, change: String, action: String) -> bool {
    let words = Words { title: cut(&title, MAX_TITLE), change: cut(&change, MAX_CHANGE), action: cut(&action, MAX_ACTION) };
    Toasted(&app).click(words).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_are_cut_to_their_bound() {
        assert_eq!(cut("abc", 3), "abc");
        assert_eq!(cut("abcd", 3), "ab…");
        assert_eq!(cut("ééé", 2), "é…");
        assert_eq!(cut(" a \n\t b ", 3), "a b");
        assert_eq!(cut("", 2), "");
        assert_eq!(cut(&"a".repeat(301), 300).chars().count(), 300);
    }
}
