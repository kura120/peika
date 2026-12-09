// The one way to a request that waits: every answer goes through `send` (the
// request window's) or `send_asked` (the island's and voice's), and the
// island's "Answer in the terminal" through `terminal`. Each is told where it
// comes from by Peika (the window, and whether a voice turn is live), looks it
// up in the table (answers.rs), then asks whether the request was given to that
// surface (`assigned`: the window's to the window, the card's to the island and
// to voice, none to anyone else), and only then reaches pipe.rs. Where the
// table asks for a click (voice's deny and answer), Rust shows the words itself,
// made from what it is about to send, and sends only after a click on them.
// Besides these, only the kernel's own decisions (decisions_host.rs)
// acknowledge or decline, and no page can ask for that.
//
// The first answer wins: one that finds no request waiting sends nothing and is
// not counted. Nothing here waits but for that click, retries or chooses an
// answer, and no lock is taken. A refused caller is one fixed line in the log,
// with nothing of the request.

use std::collections::{BTreeMap, HashMap};

use serde_json::Value;
use tauri::AppHandle;

use super::answers::{self, Outcome, Permit, Refused, Surface, Verb};
use super::caller::Caller;
use super::decisions::Place;
use super::request_feed::Said;
use super::requests_host;
use super::voice_host::{self, cut, Confirms, Toasted, Words};

/// What a reply does.
pub(super) trait Replies {
    fn decline(&self, id: &str);
    /// Whether it reached a request that still waited.
    fn answer(&self, id: &str, word: &str) -> bool;
    /// Whether it reached a request that still waited.
    fn answer_question(&self, id: &str, answers: &HashMap<String, Value>) -> bool;
    fn record_decision(&self, id: &str, word: &str);
    fn forget_request(&self, id: &str);
    fn note(&self, line: &str);
    /// The surface a request was given to; nothing for one that has no place.
    fn place(&self, id: &str) -> Option<Place>;
}

pub(super) struct Real(pub(super) AppHandle);

impl Replies for Real {
    fn decline(&self, id: &str) {
        crate::pipe::decline(&self.0, id);
    }

    fn answer(&self, id: &str, word: &str) -> bool {
        crate::pipe::answer(&self.0, id, word)
    }

    fn answer_question(&self, id: &str, answers: &HashMap<String, Value>) -> bool {
        crate::pipe::answer_question(&self.0, id, answers)
    }

    fn record_decision(&self, id: &str, word: &str) {
        crate::recap::record_decision(&self.0, id, word);
    }

    fn forget_request(&self, id: &str) {
        crate::recap::forget_request(&self.0, id);
    }

    fn note(&self, line: &str) {
        crate::log::line(line);
    }

    fn place(&self, id: &str) -> Option<Place> {
        requests_host::place_of(&self.0, id)
    }
}

/// Yes, or refused. No click is asked here: where the table wants one, this
/// is no.
pub(super) fn allowed(replies: &impl Replies, surface: Surface, verb: Verb) -> Result<(), Refused> {
    match answers::permit(surface, verb) {
        Permit::Yes => Ok(()),
        Permit::No | Permit::Click => Err(refused(replies, surface, verb)),
    }
}

/// Only the surface a request was given to answers it. Asked of Rust's queue,
/// never of what a page says about itself. Voice sees what the island's card
/// holds, and nothing of the request window's.
fn assigned(replies: &impl Replies, surface: Surface, verb: Verb, id: &str) -> Result<(), Refused> {
    let place = replies.place(id);
    let given = match surface {
        Surface::RequestWindow => place == Some(Place::Window),
        Surface::Island | Surface::Voice => place == Some(Place::Island),
        Surface::OtherShell | Surface::Machine => false,
    };
    if given {
        return Ok(());
    }
    Err(refused(replies, surface, verb))
}

/// One fixed line, with nothing of the request.
fn refused(replies: &impl Replies, surface: Surface, verb: Verb) -> Refused {
    replies.note(&format!("answer refused: {} {}", surface.word(), verb.word()));
    Refused::NotYours
}

/// What cannot be understood is no answer: the card closes on its answer, so
/// nobody would answer again, and the terminal asks at once instead of after
/// the long wait.
fn understood(replies: &impl Replies, id: &str, said: &Said) -> Result<(), Refused> {
    answers::bounded(said).inspect_err(|_refused| {
        replies.forget_request(id);
        replies.decline(id);
    })
}

/// The reply, and only if it reached a request the recap.
fn reply(replies: &impl Replies, id: &str, said: &Said) -> Outcome {
    let reached = match said {
        Said::Decision(word) => replies.answer(id, word),
        Said::Answers(answers) => replies.answer_question(id, answers),
    };
    if !reached {
        return Outcome::TooLate;
    }
    match said {
        Said::Decision(word) => replies.record_decision(id, word),
        // An answered question is not an Allow / Deny: nothing for the recap.
        Said::Answers(_) => replies.forget_request(id),
    }
    Outcome::Sent
}

/// An answer that asks for no click (the request window's). Who may, then what
/// may be said, then the reply.
pub(super) fn send(replies: &impl Replies, surface: Surface, id: &str, said: &Said) -> Result<Outcome, Refused> {
    let verb = answers::verb_of(said);
    allowed(replies, surface, verb)?;
    assigned(replies, surface, verb, id)?;
    understood(replies, id, said)?;
    Ok(reply(replies, id, said))
}

/// The click's words, made from what is about to be sent: for a deny the
/// question alone, for a question's answers the options chosen. Nothing of what
/// else a page passed.
fn words(said: &Said) -> Words {
    match said {
        Said::Decision(_deny) => Words {
            title: crate::i18n::t("Decline this request?"),
            change: String::new(),
            action: crate::i18n::t("Deny"),
        },
        Said::Answers(answers) => Words {
            title: crate::i18n::t("Send this answer?"),
            change: cut(&chosen(answers).join(", "), 200),
            action: crate::i18n::t("Send"),
        },
    }
}

/// The options chosen, question by question in a fixed order.
fn chosen(answers: &HashMap<String, Value>) -> Vec<String> {
    let ordered: BTreeMap<&String, &Value> = answers.iter().collect();
    let mut options = Vec::new();
    for value in ordered.into_values() {
        match value {
            Value::String(option) => options.push(option.clone()),
            Value::Array(several) => options.extend(several.iter().filter_map(Value::as_str).map(str::to_string)),
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => {}
        }
    }
    options
}

/// An answer from the island or from voice. Who may, then whether it was given
/// to them, then what may be said, then the user's click when the table asks
/// for one, then the reply.
pub(super) async fn send_asked(
    replies: &impl Replies,
    confirms: &impl Confirms,
    surface: Surface,
    id: &str,
    said: &Said,
) -> Result<Outcome, Refused> {
    let verb = answers::verb_of(said);
    let click = match answers::permit(surface, verb) {
        Permit::No => return Err(refused(replies, surface, verb)),
        Permit::Yes => false,
        Permit::Click => true,
    };
    assigned(replies, surface, verb, id)?;
    understood(replies, id, said)?;
    if click && !confirms.click(words(said)).await {
        replies.note(&format!("answer refused: {} {} not confirmed", surface.word(), verb.word()));
        return Err(Refused::Unconfirmed);
    }
    Ok(reply(replies, id, said))
}

/// The user's own choice on the card: the terminal asks at once.
fn terminal(replies: &impl Replies, surface: Surface, id: &str) -> Result<(), Refused> {
    allowed(replies, surface, Verb::Terminal)?;
    assigned(replies, surface, Verb::Terminal, id)?;
    replies.forget_request(id);
    replies.decline(id);
    Ok(())
}

/// To the page an answer that came too late is no failure: there is nothing it
/// could do.
fn told(sent: Result<Outcome, Refused>) -> Result<(), &'static str> {
    match sent {
        Ok(Outcome::Sent | Outcome::TooLate) => Ok(()),
        Err(refused) => Err(refused.words()),
    }
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// The island's Allow / Deny buttons, and voice's deny.
#[tauri::command]
pub async fn approval_decision(caller: Caller, app: AppHandle, request_id: String, decision: String) -> Result<(), &'static str> {
    let surface = Surface::of(&voice_host::who(caller));
    told(send_asked(&Real(app.clone()), &Toasted(&app), surface, &request_id, &answers::decision(&decision)).await)
}

/// An option picked on the island, or said, for a question Claude Code asked.
#[tauri::command]
pub async fn approval_answer(
    caller: Caller,
    app: AppHandle,
    request_id: String,
    answers: HashMap<String, Value>,
) -> Result<(), &'static str> {
    let surface = Surface::of(&voice_host::who(caller));
    told(send_asked(&Real(app.clone()), &Toasted(&app), surface, &request_id, &Said::Answers(answers)).await)
}

/// The card's "Answer in the terminal": Claude Code asks in the terminal at once.
/// The name stays; it is the user's click, and nothing else calls it.
#[tauri::command]
pub fn approval_decline(caller: Caller, app: AppHandle, request_id: String) -> Result<(), &'static str> {
    terminal(&Real(app), Surface::of(&caller), &request_id).map_err(Refused::words)
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::panic::{catch_unwind, AssertUnwindSafe};

    use serde_json::json;

    use super::*;

    const ID: &str = "77-MARKER";
    const SURFACES: [Surface; 5] = [Surface::RequestWindow, Surface::Island, Surface::OtherShell, Surface::Voice, Surface::Machine];
    const VERBS: [Verb; 5] = [Verb::Terminal, Verb::Deny, Verb::Allow, Verb::Always, Verb::Answer];

    /// One request, which takes one answer. No app: what would be done, in order.
    #[derive(Default)]
    struct Fake {
        waits: Cell<bool>,
        /// The surface it was given to.
        place: Cell<Option<Place>>,
        did: RefCell<Vec<String>>,
        lines: RefCell<Vec<String>>,
    }

    impl Fake {
        /// Given to the surface that answers it.
        fn waiting_on(surface: Surface) -> Fake {
            let place = match surface {
                Surface::RequestWindow => Some(Place::Window),
                Surface::Island | Surface::Voice => Some(Place::Island),
                Surface::OtherShell | Surface::Machine => None,
            };
            Fake { waits: Cell::new(true), place: Cell::new(place), ..Fake::default() }
        }

        fn waiting() -> Fake {
            Fake::waiting_on(Surface::Island)
        }

        fn did(&self, what: String) {
            self.did.borrow_mut().push(what);
        }

        fn take(&self) -> Vec<String> {
            self.did.take()
        }
    }

    impl Replies for Fake {
        fn decline(&self, id: &str) {
            self.did(format!("decline {id}"));
        }
        fn answer(&self, id: &str, word: &str) -> bool {
            self.did(format!("answer {id} {word}"));
            self.waits.take()
        }
        fn answer_question(&self, id: &str, answers: &HashMap<String, Value>) -> bool {
            self.did(format!("question {id} {}", json!(answers)));
            self.waits.take()
        }
        fn record_decision(&self, id: &str, word: &str) {
            self.did(format!("record {id} {word}"));
        }
        fn forget_request(&self, id: &str) {
            self.did(format!("forget {id}"));
        }
        fn note(&self, line: &str) {
            self.lines.borrow_mut().push(line.to_string());
        }
        fn place(&self, _id: &str) -> Option<Place> {
            self.place.get()
        }
    }

    /// The user's click, as a test says it: yes, no, or an asker that fails.
    #[derive(Default)]
    struct Asker {
        yes: Cell<bool>,
        panics: Cell<bool>,
        asked: RefCell<Vec<Words>>,
    }

    impl Asker {
        fn saying(yes: bool) -> Asker {
            Asker { yes: Cell::new(yes), ..Asker::default() }
        }
    }

    impl Confirms for Asker {
        async fn click(&self, words: Words) -> bool {
            self.asked.borrow_mut().push(words);
            if self.panics.get() {
                panic!("the asker fails");
            }
            self.yes.get()
        }
    }

    fn block_on<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread().build().unwrap_or_else(|_| unreachable!("a runtime")).block_on(f)
    }

    fn picked() -> Said {
        Said::Answers(HashMap::from([("MARKER?".to_string(), json!(["MARKER", "b"]))]))
    }

    fn asked(fake: &Fake, asker: &Asker, surface: Surface, said: &Said) -> Result<Outcome, Refused> {
        block_on(send_asked(fake, asker, surface, ID, said))
    }

    /// The reply of each verb, as the commands run it.
    fn reply(fake: &Fake, asker: &Asker, surface: Surface, verb: Verb) -> Result<(), Refused> {
        let sent = |said: &Said| asked(fake, asker, surface, said).map(|_outcome| ());
        match verb {
            Verb::Terminal => terminal(fake, surface, ID),
            Verb::Deny => sent(&answers::decision("deny")),
            Verb::Allow => sent(&answers::decision("allow")),
            Verb::Always => sent(&answers::decision("always")),
            Verb::Answer => sent(&picked()),
            Verb::Ack | Verb::Decline | Verb::Ready | Verb::Shown => Err(Refused::NotUnderstood),
        }
    }

    #[test]
    fn a_decision_is_one_reply_and_then_one_count() {
        for surface in [Surface::Island, Surface::RequestWindow] {
            for word in ["allow", "deny", "always"] {
                let fake = Fake::waiting_on(surface);
                assert_eq!(send(&fake, surface, ID, &answers::decision(word)), Ok(Outcome::Sent));
                assert_eq!(fake.take(), [format!("answer {ID} {word}"), format!("record {ID} {word}")]);
                assert!(fake.lines.take().is_empty());
                // The same through the island's way, which asks nothing of the island.
                let fake = Fake::waiting_on(surface);
                let asker = Asker::default();
                assert_eq!(asked(&fake, &asker, surface, &answers::decision(word)), Ok(Outcome::Sent));
                assert_eq!(fake.take(), [format!("answer {ID} {word}"), format!("record {ID} {word}")]);
                assert!(asker.asked.take().is_empty());
            }
        }
    }

    #[test]
    fn a_question_is_one_reply_and_is_not_counted() {
        for surface in [Surface::Island, Surface::RequestWindow] {
            let fake = Fake::waiting_on(surface);
            assert_eq!(send(&fake, surface, ID, &picked()), Ok(Outcome::Sent));
            assert_eq!(fake.take(), [format!(r#"question {ID} {{"MARKER?":["MARKER","b"]}}"#), format!("forget {ID}")]);
        }
    }

    #[test]
    fn an_answer_that_reaches_nothing_is_not_counted() {
        for said in [answers::decision("allow"), answers::decision("deny"), answers::decision("always"), picked()] {
            let fake = Fake::waiting();
            fake.waits.set(false);
            assert_eq!(send(&fake, Surface::Island, ID, &said), Ok(Outcome::TooLate));
            assert_eq!(fake.take().len(), 1, "the reply, and nothing of the recap");
            assert!(fake.lines.take().is_empty());
        }
    }

    /// The window's click on its way, and the hand-over to the island: whichever
    /// reaches the relay first answers, the other finds nothing waiting.
    #[test]
    fn the_first_answer_wins() {
        for window_first in [true, false] {
            let fake = Fake::waiting_on(Surface::RequestWindow);
            let window = || send(&fake, Surface::RequestWindow, ID, &answers::decision("deny"));
            let island = || send(&fake, Surface::Island, ID, &answers::decision("allow"));
            if window_first {
                assert_eq!(window(), Ok(Outcome::Sent));
                fake.place.set(Some(Place::Island));
                assert_eq!(island(), Ok(Outcome::TooLate));
                assert_eq!(fake.take(), [format!("answer {ID} deny"), format!("record {ID} deny"), format!("answer {ID} allow")]);
            } else {
                fake.place.set(Some(Place::Island));
                assert_eq!(island(), Ok(Outcome::Sent));
                assert_eq!(window(), Err(Refused::NotYours), "the window's place is gone");
                assert_eq!(fake.take(), [format!("answer {ID} allow"), format!("record {ID} allow")]);
            }
        }
    }

    #[test]
    fn a_request_is_answered_by_the_surface_it_was_given_to_only() {
        let given_to = [
            (Some(Place::Window), Surface::Island),
            (Some(Place::Window), Surface::Voice),
            (Some(Place::Island), Surface::RequestWindow),
            (None, Surface::Island),
            (None, Surface::Voice),
            (None, Surface::RequestWindow),
        ];
        for (given, surface) in given_to {
            for verb in VERBS.into_iter().filter(|verb| answers::permit(surface, *verb) != Permit::No) {
                let fake = Fake::waiting();
                fake.place.set(given);
                let asker = Asker::saying(true);
                assert_eq!(reply(&fake, &asker, surface, verb), Err(Refused::NotYours), "{given:?} {surface:?} {verb:?}");
                assert!(fake.take().is_empty(), "nothing is sent");
                assert!(asker.asked.take().is_empty(), "nothing is asked");
                assert!(fake.waits.get());
                let lines = fake.lines.take();
                assert_eq!(lines, [format!("answer refused: {} {}", surface.word(), verb.word())]);
                assert!(!lines.concat().contains("MARKER"));
            }
        }
    }

    #[test]
    fn what_is_not_understood_is_no_answer_and_goes_to_the_terminal() {
        let many = Said::Answers((0..17).map(|n| (n.to_string(), json!("a"))).collect());
        let words = ["", "yes", "ALLOW", "MARKER"].map(answers::decision);
        for surface in [Surface::Island, Surface::RequestWindow] {
            for said in words.iter().chain([&many]) {
                let fake = Fake::waiting_on(surface);
                assert_eq!(send(&fake, surface, ID, said), Err(Refused::NotUnderstood));
                assert_eq!(fake.take(), [format!("forget {ID}"), format!("decline {ID}")]);
                assert!(fake.lines.take().is_empty());
            }
        }
        // Voice is asked nothing for what is not understood.
        let fake = Fake::waiting_on(Surface::Voice);
        let asker = Asker::saying(true);
        assert_eq!(asked(&fake, &asker, Surface::Voice, &many), Err(Refused::NotUnderstood));
        assert!(asker.asked.take().is_empty());
    }

    #[test]
    fn voice_denies_once_after_a_click_and_never_without() {
        for clicks in [true, false] {
            let fake = Fake::waiting_on(Surface::Voice);
            let asker = Asker::saying(clicks);
            let said = asked(&fake, &asker, Surface::Voice, &answers::decision("deny"));
            assert_eq!(
                asker.asked.take(),
                [Words { title: "Decline this request?".into(), change: String::new(), action: "Deny".into() }]
            );
            let lines = fake.lines.take();
            if clicks {
                assert_eq!(said, Ok(Outcome::Sent));
                assert_eq!(fake.take(), [format!("answer {ID} deny"), format!("record {ID} deny")]);
                assert!(lines.is_empty());
            } else {
                assert_eq!(said, Err(Refused::Unconfirmed));
                assert!(fake.take().is_empty(), "nothing is sent");
                assert!(fake.waits.get(), "the request still waits");
                assert_eq!(lines, ["answer refused: voice deny not confirmed"]);
            }
            assert!(!lines.concat().contains("MARKER"));
        }
    }

    #[test]
    fn voice_answers_once_after_a_click_on_the_options_chosen() {
        let said = Said::Answers(HashMap::from([
            ("Which MARKER?".to_string(), json!("Option B")),
            ("And Q2?".to_string(), json!(["One", "Two"])),
            ("Bad".to_string(), json!(3)),
        ]));
        for clicks in [true, false] {
            let fake = Fake::waiting_on(Surface::Voice);
            let asker = Asker::saying(clicks);
            let sent = asked(&fake, &asker, Surface::Voice, &said);
            // The options, question by question in a fixed order, and nothing of the questions.
            assert_eq!(
                asker.asked.take(),
                [Words { title: "Send this answer?".into(), change: "One, Two, Option B".into(), action: "Send".into() }]
            );
            let (did, lines) = (fake.take(), fake.lines.take());
            if clicks {
                assert_eq!(sent, Ok(Outcome::Sent));
                assert_eq!(did.len(), 2);
                assert!(did[0].starts_with(&format!("question {ID} ")));
            } else {
                assert_eq!(sent, Err(Refused::Unconfirmed));
                assert!(did.is_empty());
                assert_eq!(lines, ["answer refused: voice answer not confirmed"]);
            }
            assert!(!lines.concat().contains("MARKER"));
        }
    }

    #[test]
    fn an_asker_that_fails_sends_nothing() {
        let fake = Fake::waiting_on(Surface::Voice);
        let asker = Asker::saying(true);
        asker.panics.set(true);
        let caught = catch_unwind(AssertUnwindSafe(|| asked(&fake, &asker, Surface::Voice, &answers::decision("deny"))));
        assert!(caught.is_err());
        assert!(fake.take().is_empty());
        assert!(fake.waits.get());
    }

    #[test]
    fn every_cell_of_the_table_holds_for_the_reply_itself() {
        let mut refused = 0;
        for surface in SURFACES {
            for verb in VERBS {
                for clicks in [true, false] {
                    let fake = Fake::waiting_on(surface);
                    let asker = Asker::saying(clicks);
                    let said = reply(&fake, &asker, surface, verb);
                    let (did, lines, asked) = (fake.take(), fake.lines.take(), asker.asked.take());
                    let permit = answers::permit(surface, verb);
                    assert_eq!(asked.len(), usize::from(permit == Permit::Click), "{surface:?} {verb:?}");
                    if permit == Permit::Yes || (permit == Permit::Click && clicks) {
                        assert_eq!(said, Ok(()), "{surface:?} {verb:?}");
                        assert!(!did.is_empty() && lines.is_empty(), "{surface:?} {verb:?}");
                        continue;
                    }
                    assert!(did.is_empty(), "{surface:?} {verb:?}: {did:?}");
                    assert!(fake.waits.get());
                    assert!(!lines.concat().contains("MARKER"));
                    if permit == Permit::Click {
                        assert_eq!(said, Err(Refused::Unconfirmed), "{surface:?} {verb:?}");
                        assert_eq!(lines, [format!("answer refused: voice {} not confirmed", verb.word())]);
                        continue;
                    }
                    refused += 1;
                    assert_eq!(said, Err(Refused::NotYours), "{surface:?} {verb:?}");
                    assert_eq!(lines, [format!("answer refused: {} {}", surface.word(), verb.word())]);
                }
            }
        }
        // Window: terminal; other shell and machine: all five; voice: terminal, allow, always.
        assert_eq!(refused, 2 * (1 + 5 + 5 + 3));
    }

    #[test]
    fn who_may_is_looked_at_before_what_is_said() {
        let fake = Fake::waiting();
        assert_eq!(send(&fake, Surface::OtherShell, ID, &answers::decision("MARKER")), Err(Refused::NotYours));
        assert_eq!(fake.lines.take(), ["answer refused: another shell deny"]);
        assert!(fake.take().is_empty());
    }

    #[test]
    fn no_click_is_asked_where_none_can_be_given() {
        // The request window's way, and the checks of the island's readiness, take no click: voice is refused there.
        let fake = Fake::waiting_on(Surface::Voice);
        assert_eq!(send(&fake, Surface::Voice, ID, &answers::decision("deny")), Err(Refused::NotYours));
        assert_eq!(allowed(&fake, Surface::Voice, Verb::Ready), Err(Refused::NotYours));
        assert!(fake.take().is_empty());
    }

    #[test]
    fn the_terminal_is_forgotten_and_then_said() {
        let fake = Fake::waiting();
        assert_eq!(terminal(&fake, Surface::Island, ID), Ok(()));
        assert_eq!(fake.take(), [format!("forget {ID}"), format!("decline {ID}")]);
        assert!(fake.lines.take().is_empty());
    }

    #[test]
    fn a_page_is_told_of_a_refusal_alone() {
        assert_eq!(told(Ok(Outcome::Sent)), Ok(()));
        assert_eq!(told(Ok(Outcome::TooLate)), Ok(()));
        assert_eq!(told(Err(Refused::NotYours)), Err("not allowed"));
        assert_eq!(told(Err(Refused::NotUnderstood)), Err("not understood"));
        assert_eq!(told(Err(Refused::Unconfirmed)), Err("not confirmed"));
    }
}
