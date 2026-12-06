// The one way to a request that waits: every answer goes through `send`, and the
// island's "Answer in the terminal" through `terminal`. Each is told
// where it comes from by Peika, looks it up in the table (answers.rs), then asks
// whether the request was given to that surface (`assigned`: the window's to the
// window, the card's to the island, none to anyone else), and only then reaches
// pipe.rs. Besides these, only the kernel's own decisions
// (decisions_host.rs) acknowledge or decline, and no page can ask for that.
//
// The first answer wins: one that finds no request waiting sends nothing and is
// not counted. Nothing here waits, retries or chooses an answer, and no lock is
// taken. A refused caller is one fixed line in the log, with nothing of the
// request.

use std::collections::HashMap;

use serde_json::Value;
use tauri::AppHandle;

use super::answers::{self, Outcome, Refused, Surface, Verb};
use super::caller::Caller;
use super::decisions::Place;
use super::request_feed::Said;
use super::requests_host;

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

pub(super) fn allowed(replies: &impl Replies, surface: Surface, verb: Verb) -> Result<(), Refused> {
    if answers::permitted(surface, verb) {
        return Ok(());
    }
    refused(replies, surface, verb)
}

/// Only the surface a request was given to answers it. Asked of Rust's queue,
/// never of what a page says about itself.
fn assigned(replies: &impl Replies, surface: Surface, verb: Verb, id: &str) -> Result<(), Refused> {
    let place = replies.place(id);
    let given = match surface {
        Surface::RequestWindow => place == Some(Place::Window),
        Surface::Island => place == Some(Place::Island),
        Surface::OtherShell | Surface::Machine => false,
    };
    if given {
        return Ok(());
    }
    refused(replies, surface, verb)
}

/// One fixed line, with nothing of the request.
fn refused(replies: &impl Replies, surface: Surface, verb: Verb) -> Result<(), Refused> {
    replies.note(&format!("answer refused: {} {}", surface.word(), verb.word()));
    Err(Refused::NotYours)
}

/// An answer. Who may, then what may be said, then the reply, and only if it
/// reached a request the recap.
pub(super) fn send(replies: &impl Replies, surface: Surface, id: &str, said: &Said) -> Result<Outcome, Refused> {
    let verb = answers::verb_of(said);
    allowed(replies, surface, verb)?;
    assigned(replies, surface, verb, id)?;
    if let Err(refused) = answers::bounded(said) {
        // The card closes on its answer, so nobody would answer again: the
        // terminal asks at once instead of after the long wait.
        replies.forget_request(id);
        replies.decline(id);
        return Err(refused);
    }
    let reached = match said {
        Said::Decision(word) => replies.answer(id, word),
        Said::Answers(answers) => replies.answer_question(id, answers),
    };
    if !reached {
        return Ok(Outcome::TooLate);
    }
    match said {
        Said::Decision(word) => replies.record_decision(id, word),
        // An answered question is not an Allow / Deny: nothing for the recap.
        Said::Answers(_) => replies.forget_request(id),
    }
    Ok(Outcome::Sent)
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

/// The island's Allow / Deny buttons.
#[tauri::command]
pub fn approval_decision(caller: Caller, app: AppHandle, request_id: String, decision: String) -> Result<(), &'static str> {
    told(send(&Real(app), Surface::of(&caller), &request_id, &answers::decision(&decision)))
}

/// An option picked on the island for a question Claude Code asked.
#[tauri::command]
pub fn approval_answer(caller: Caller, app: AppHandle, request_id: String, answers: HashMap<String, Value>) -> Result<(), &'static str> {
    told(send(&Real(app), Surface::of(&caller), &request_id, &Said::Answers(answers)))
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

    use serde_json::json;

    use super::*;

    const ID: &str = "77-MARKER";
    const SURFACES: [Surface; 4] = [Surface::RequestWindow, Surface::Island, Surface::OtherShell, Surface::Machine];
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
                Surface::Island => Some(Place::Island),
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

    fn picked() -> Said {
        Said::Answers(HashMap::from([("MARKER?".to_string(), json!(["MARKER", "b"]))]))
    }

    /// The reply of each verb.
    fn reply(fake: &Fake, surface: Surface, verb: Verb) -> Result<(), Refused> {
        let sent = |said: &Said| send(fake, surface, ID, said).map(|_outcome| ());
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
        let verbs = [Verb::Terminal, Verb::Deny, Verb::Allow, Verb::Always, Verb::Answer];
        for (given, surface) in [(Some(Place::Window), Surface::Island), (Some(Place::Island), Surface::RequestWindow), (None, Surface::Island), (None, Surface::RequestWindow)] {
            for verb in verbs.into_iter().filter(|verb| answers::permitted(surface, *verb)) {
                let fake = Fake::waiting();
                fake.place.set(given);
                assert_eq!(reply(&fake, surface, verb), Err(Refused::NotYours), "{given:?} {surface:?} {verb:?}");
                assert!(fake.take().is_empty(), "nothing is sent");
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
    }

    #[test]
    fn every_cell_of_the_table_holds_for_the_reply_itself() {
        let mut refused = 0;
        for surface in SURFACES {
            for verb in VERBS {
                let fake = Fake::waiting_on(surface);
                let said = reply(&fake, surface, verb);
                let (did, lines) = (fake.take(), fake.lines.take());
                if answers::permitted(surface, verb) {
                    assert_eq!(said, Ok(()), "{surface:?} {verb:?}");
                    assert!(!did.is_empty() && lines.is_empty(), "{surface:?} {verb:?}");
                    continue;
                }
                refused += 1;
                assert_eq!(said, Err(Refused::NotYours), "{surface:?} {verb:?}");
                assert!(did.is_empty(), "{surface:?} {verb:?}: {did:?}");
                assert!(fake.waits.get());
                assert_eq!(lines, [format!("answer refused: {} {}", surface.word(), verb.word())]);
                assert!(!lines.concat().contains("MARKER"));
            }
        }
        assert_eq!(refused, 11);
    }

    #[test]
    fn who_may_is_looked_at_before_what_is_said() {
        let fake = Fake::waiting();
        assert_eq!(send(&fake, Surface::OtherShell, ID, &answers::decision("MARKER")), Err(Refused::NotYours));
        assert_eq!(fake.lines.take(), ["answer refused: another shell deny"]);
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
    }
}
