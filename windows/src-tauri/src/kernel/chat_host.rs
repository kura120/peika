// The one way to the chat: every message goes through `send`, and "Stop", "New
// chat", opening and deleting a saved conversation through `stop`, `reset`,
// `open` and `delete`. Each is told where it comes from by Peika (the window the
// command was called from, never what the page says), looks it up in the table
// (chat_rules.rs), and only then reaches the chat (chat.rs) or the saved
// conversations (conversations.rs).
//
// Nothing here waits for anything but the turn itself, retries, or fills in a
// message, and no lock is held over an await. A turn that runs does not stop
// another: after "New chat" the old answer is dropped by the epoch rule
// (`kept`). A refusal is one fixed line in the log, with nothing of the
// message, its file, its window or the provider's reply.

use std::sync::atomic::{AtomicUsize, Ordering};

use tauri::{AppHandle, State};

use super::caller::Caller;
use super::chat_rules::{self, Inputs, Refused, Surface, Verb};
use crate::chat::{self, Chat, ChatContext, ChatReply};
use crate::conversations::{self, Saved};
use crate::lock::MutexExt;
use crate::{claude_code, Shared};

/// The turns that run now. Only `Running` moves it.
static TURNS: AtomicUsize = AtomicUsize::new(0);

/// The answer, and the saved conversation it now belongs to, if it is kept.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSent {
    text: String,
    conversation_id: Option<String>,
}

/// What the chat does.
pub(super) trait Chats {
    /// The count of the turns that run.
    fn turns(&self) -> &AtomicUsize;
    /// Whether a turn runs. Nothing is refused for it.
    #[cfg_attr(not(test), allow(dead_code))]
    fn running(&self) -> bool {
        self.turns().load(Ordering::Relaxed) > 0
    }
    /// One turn with the provider chosen in the settings, saved if the
    /// conversation is still the one it was asked in.
    async fn turn(&self, query: String, context: Option<ChatContext>) -> Result<ChatSent, String>;
    fn stop(&self);
    fn reset(&self);
    fn open(&self, id: &str) -> Result<Saved, String>;
    fn delete(&self, id: &str);
    fn note(&self, line: &str);
}

/// A turn that runs, counted until it is dropped: when it ends, fails, panics or
/// its future is dropped.
struct Running<'a>(&'a AtomicUsize);

impl<'a> Running<'a> {
    fn begin(turns: &'a AtomicUsize) -> Running<'a> {
        turns.fetch_add(1, Ordering::Relaxed);
        Running(turns)
    }
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

/// Saved only if this is still the conversation the question was asked in.
fn kept(chat: &Chat, epoch: u64, record: impl FnOnce() -> Option<String>) -> Option<String> {
    (chat.epoch() == epoch).then(record).flatten()
}

pub(super) struct Live<'a> {
    app: &'a AppHandle,
    shared: &'a Shared,
    chat: &'a Chat,
}

impl Chats for Live<'_> {
    fn turns(&self) -> &AtomicUsize {
        &TURNS
    }

    async fn turn(&self, query: String, context: Option<ChatContext>) -> Result<ChatSent, String> {
        let settings = self.shared.settings.locked().clone();
        let epoch = self.chat.epoch();
        let ChatReply { text } = chat::send(self.app, self.chat, &settings, query, context).await?;
        let provider = settings.chat_provider.as_str();
        let conversation_id =
            kept(self.chat, epoch, || conversations::record(self.chat, &settings, provider, &chat::model_for(&settings, provider)));
        Ok(ChatSent { text, conversation_id })
    }

    fn stop(&self) {
        claude_code::stop();
    }

    fn reset(&self) {
        self.chat.reset();
    }

    fn open(&self, id: &str) -> Result<Saved, String> {
        conversations::open(self.chat, id)
    }

    fn delete(&self, id: &str) {
        conversations::delete(self.chat, id);
    }

    fn note(&self, line: &str) {
        crate::log::line(line);
    }
}

/// One fixed line, with nothing of the message.
fn refused(chats: &impl Chats, surface: Surface, verb: Verb, why: Refused) -> Refused {
    match why {
        Refused::NotYours => chats.note(&format!("chat refused: {} {}", surface.word(), verb.word())),
        Refused::Empty => chats.note("chat refused: empty"),
        Refused::TooLong => chats.note("chat refused: too long"),
    }
    why
}

fn allowed(chats: &impl Chats, surface: Surface, verb: Verb) -> Result<(), Refused> {
    if chat_rules::permitted(surface, verb) {
        return Ok(());
    }
    Err(refused(chats, surface, verb, Refused::NotYours))
}

/// A message. Who may, then what may be sent, then the turn.
pub(super) async fn send(chats: &impl Chats, surface: Surface, query: String, context: Option<ChatContext>) -> Result<ChatSent, String> {
    if let Err(why) = chat_rules::verdict(surface, Verb::Send, Inputs::of(&query)) {
        return Err(refused(chats, surface, Verb::Send, why).words().to_string());
    }
    let _running = Running::begin(chats.turns());
    chats.turn(query, context).await
}

fn stop(chats: &impl Chats, surface: Surface) -> Result<(), Refused> {
    allowed(chats, surface, Verb::Stop)?;
    chats.stop();
    Ok(())
}

fn reset(chats: &impl Chats, surface: Surface) -> Result<(), Refused> {
    allowed(chats, surface, Verb::Reset)?;
    chats.reset();
    Ok(())
}

fn open(chats: &impl Chats, surface: Surface, id: &str) -> Result<Saved, String> {
    allowed(chats, surface, Verb::Open).map_err(|why| why.words().to_string())?;
    chats.open(id)
}

fn delete(chats: &impl Chats, surface: Surface, id: &str) -> Result<(), Refused> {
    allowed(chats, surface, Verb::Delete)?;
    chats.delete(id);
    Ok(())
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// One chat turn with the provider picked in the chat view. API keys and any
/// file bytes stay on the Rust side.
#[tauri::command]
pub async fn chat_send(
    caller: Caller,
    app: AppHandle,
    shared: State<'_, Shared>,
    chat: State<'_, Chat>,
    query: String,
    context: Option<ChatContext>,
) -> Result<ChatSent, String> {
    send(&Live { app: &app, shared: &shared, chat: &chat }, Surface::of(&caller), query, context).await
}

/// "Stop" in the chat view: ends the Claude Code turn that is running.
#[tauri::command]
pub fn chat_stop(caller: Caller, app: AppHandle, shared: State<'_, Shared>, chat: State<'_, Chat>) -> Result<(), &'static str> {
    stop(&Live { app: &app, shared: &shared, chat: &chat }, Surface::of(&caller)).map_err(Refused::words)
}

/// "New chat": the conversation starts over.
#[tauri::command]
pub fn chat_reset(caller: Caller, app: AppHandle, shared: State<'_, Shared>, chat: State<'_, Chat>) -> Result<(), &'static str> {
    reset(&Live { app: &app, shared: &shared, chat: &chat }, Surface::of(&caller)).map_err(Refused::words)
}

/// Opens a saved conversation: the chat carries on from it.
#[tauri::command]
pub fn conversation_open(
    caller: Caller,
    app: AppHandle,
    shared: State<'_, Shared>,
    chat: State<'_, Chat>,
    id: String,
) -> Result<Saved, String> {
    open(&Live { app: &app, shared: &shared, chat: &chat }, Surface::of(&caller), &id)
}

#[tauri::command]
pub fn conversation_delete(
    caller: Caller,
    app: AppHandle,
    shared: State<'_, Shared>,
    chat: State<'_, Chat>,
    id: String,
) -> Result<(), &'static str> {
    delete(&Live { app: &app, shared: &shared, chat: &chat }, Surface::of(&caller), &id).map_err(Refused::words)
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::panic::{catch_unwind, AssertUnwindSafe};

    use tokio::sync::Notify;

    use super::*;

    const SURFACES: [Surface; 3] = [Surface::Island, Surface::OtherShell, Surface::Machine];
    const MARKER: &str = "MARKER";

    /// No app: what would be done, in order, over a real conversation.
    #[derive(Default)]
    struct Fake {
        turns: AtomicUsize,
        chat: Chat,
        /// The next turn waits for `release`.
        holds: Cell<bool>,
        release: Notify,
        /// The next turn panics.
        panics: Cell<bool>,
        /// Whether a turn ran while another did.
        overlapped: Cell<bool>,
        did: RefCell<Vec<String>>,
        lines: RefCell<Vec<String>>,
    }

    impl Fake {
        fn did(&self, what: &str) {
            self.did.borrow_mut().push(what.to_string());
        }

        fn take(&self) -> Vec<String> {
            self.did.take()
        }
    }

    impl Chats for Fake {
        fn turns(&self) -> &AtomicUsize {
            &self.turns
        }

        async fn turn(&self, query: String, _context: Option<ChatContext>) -> Result<ChatSent, String> {
            self.did("turn");
            self.overlapped.set(self.overlapped.get() || self.turns.load(Ordering::Relaxed) > 1);
            assert!(self.running());
            if self.panics.take() {
                panic!("a turn that fails");
            }
            let epoch = self.chat.epoch();
            if self.holds.take() {
                self.release.notified().await;
            }
            let conversation_id = kept(&self.chat, epoch, || {
                self.did("record");
                Some("c1".to_string())
            });
            Ok(ChatSent { text: format!("answer to {} characters", query.len()), conversation_id })
        }
        fn stop(&self) {
            self.did("stop");
        }
        fn reset(&self) {
            self.did("reset");
            self.chat.reset();
        }
        fn open(&self, _id: &str) -> Result<Saved, String> {
            self.did("open");
            Ok(Saved::default())
        }
        fn delete(&self, _id: &str) {
            self.did("delete");
        }
        fn note(&self, line: &str) {
            self.lines.borrow_mut().push(line.to_string());
        }
    }

    fn block_on<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread().build().unwrap_or_else(|_| unreachable!("a runtime")).block_on(f)
    }

    /// A context with the marker in its every part.
    fn contexts() -> [ChatContext; 2] {
        [
            ChatContext::File { name: format!("{MARKER}.txt"), path: format!("C:/{MARKER}/{MARKER}.txt") },
            ChatContext::Window { app_name: MARKER.into(), title: MARKER.into(), url: Some(format!("https://{MARKER}.test/")) },
        ]
    }

    /// Each of the four that are not a message, as the host runs it.
    fn other(fake: &Fake, surface: Surface, verb: Verb) -> Result<(), String> {
        match verb {
            Verb::Stop => stop(fake, surface).map_err(|why| why.words().to_string()),
            Verb::Reset => reset(fake, surface).map_err(|why| why.words().to_string()),
            Verb::Open => open(fake, surface, MARKER).map(|_saved| ()),
            Verb::Delete => delete(fake, surface, MARKER).map_err(|why| why.words().to_string()),
            Verb::Send => block_on(send(fake, surface, MARKER.into(), None)).map(|_sent| ()),
        }
    }

    #[test]
    fn an_allowed_message_is_one_turn_and_is_saved() {
        let fake = Fake::default();
        let sent = block_on(send(&fake, Surface::Island, "hello".into(), None));
        let Ok(sent) = sent else { unreachable!("sent") };
        assert_eq!(sent.text, "answer to 5 characters");
        assert_eq!(sent.conversation_id.as_deref(), Some("c1"));
        assert_eq!(fake.take(), ["turn", "record"]);
        assert!(fake.lines.take().is_empty());
        assert!(!fake.running());
    }

    #[test]
    fn a_refused_message_is_one_line_with_nothing_of_it() {
        for context in contexts() {
            for surface in [Surface::OtherShell, Surface::Machine] {
                let fake = Fake::default();
                let query = format!("send {MARKER} now");
                let said = block_on(send(&fake, surface, query, Some(context.clone())));
                assert_eq!(said.err().as_deref(), Some("not allowed"));
                assert!(fake.take().is_empty(), "nothing is sent");
                let lines = fake.lines.take();
                assert_eq!(lines, [format!("chat refused: {} send", surface.word())]);
                assert!(!lines.concat().contains(MARKER));
            }
            for (query, line, words) in [
                (" \t\n".to_string(), "chat refused: empty", "the message is empty"),
                (MARKER.repeat(chat_rules::MAX_QUERY / MARKER.len() + 1), "chat refused: too long", "the message is too long"),
            ] {
                let fake = Fake::default();
                let said = block_on(send(&fake, Surface::Island, query, Some(context.clone())));
                assert_eq!(said.err().as_deref(), Some(words));
                assert!(fake.take().is_empty());
                assert_eq!(fake.lines.take(), [line]);
            }
        }
    }

    #[test]
    fn a_second_message_runs_while_the_first_has_not_ended() {
        let fake = Fake::default();
        fake.holds.set(true);
        let (first, second) = block_on(async {
            tokio::join!(send(&fake, Surface::Island, "one".into(), None), async {
                let second = send(&fake, Surface::Island, "two".into(), None).await;
                fake.release.notify_one();
                second
            })
        });
        assert!(first.is_ok() && second.is_ok());
        assert!(fake.overlapped.get(), "both ran at once");
        assert_eq!(fake.take(), ["turn", "turn", "record", "record"]);
        assert!(fake.lines.take().is_empty());
        assert!(!fake.running());
    }

    #[test]
    fn a_turn_that_panics_leaves_the_next_one_working() {
        let fake = Fake::default();
        fake.panics.set(true);
        let caught = catch_unwind(AssertUnwindSafe(|| block_on(send(&fake, Surface::Island, "one".into(), None))));
        assert!(caught.is_err());
        assert!(!fake.running(), "the mark is gone");
        assert_eq!(fake.take(), ["turn"]);
        assert!(block_on(send(&fake, Surface::Island, "two".into(), None)).is_ok());
        assert_eq!(fake.take(), ["turn", "record"]);
        assert!(!fake.running());
    }

    #[test]
    fn a_dropped_turn_leaves_no_mark() {
        let fake = Fake::default();
        fake.holds.set(true);
        block_on(async {
            tokio::select! {
                biased;
                _sent = send(&fake, Surface::Island, "one".into(), None) => unreachable!("it waits"),
                () = async { assert!(fake.running()) } => {}
            }
        });
        assert!(!fake.running());
    }

    #[test]
    fn a_new_chat_during_a_turn_saves_nothing() {
        let fake = Fake::default();
        fake.holds.set(true);
        let (sent, reset) = block_on(async {
            tokio::join!(send(&fake, Surface::Island, "one".into(), None), async {
                let reset = reset(&fake, Surface::Island);
                fake.release.notify_one();
                reset
            })
        });
        assert_eq!(reset, Ok(()));
        let Ok(sent) = sent else { unreachable!("sent") };
        assert_eq!(sent.conversation_id, None, "the answer is dropped, not saved");
        assert_eq!(fake.take(), ["turn", "reset"]);
    }

    #[test]
    fn every_cell_of_the_table_holds_for_the_host_itself() {
        let verbs = [Verb::Send, Verb::Stop, Verb::Reset, Verb::Open, Verb::Delete];
        let mut refused = 0;
        for surface in SURFACES {
            for verb in verbs {
                let fake = Fake::default();
                let said = other(&fake, surface, verb);
                let (did, lines) = (fake.take(), fake.lines.take());
                if chat_rules::permitted(surface, verb) {
                    assert!(said.is_ok(), "{surface:?} {verb:?}");
                    assert_eq!(did.first().map(String::as_str), Some(if verb == Verb::Send { "turn" } else { verb.word() }));
                    assert_eq!(did.len(), if verb == Verb::Send { 2 } else { 1 }, "{surface:?} {verb:?}");
                    assert!(lines.is_empty());
                    continue;
                }
                refused += 1;
                assert_eq!(said, Err("not allowed".to_string()), "{surface:?} {verb:?}");
                assert!(did.is_empty(), "{surface:?} {verb:?}: {did:?}");
                assert_eq!(lines, [format!("chat refused: {} {}", surface.word(), verb.word())]);
                assert!(!lines.concat().contains(MARKER));
            }
        }
        assert_eq!(refused, 10);
    }
}
