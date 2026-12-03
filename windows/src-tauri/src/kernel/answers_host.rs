// The one way to a request that waits: every answer goes through `send`, and the
// island's two other replies through `decline` and `acknowledge`. Each is told
// where it comes from by Peika, looks it up in the table (answers.rs) and only
// then reaches pipe.rs. No other code calls pipe.rs's replies.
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
use super::request_feed::Said;

/// What a reply does.
pub(super) trait Replies {
    fn acknowledge(&self, id: &str);
    fn decline(&self, id: &str);
    /// Whether it reached a request that still waited.
    fn answer(&self, id: &str, word: &str) -> bool;
    /// Whether it reached a request that still waited.
    fn answer_question(&self, id: &str, answers: &HashMap<String, Value>) -> bool;
    fn record_decision(&self, id: &str, word: &str);
    fn forget_request(&self, id: &str);
    fn note(&self, line: &str);
}

pub(super) struct Real(pub(super) AppHandle);

impl Replies for Real {
    fn acknowledge(&self, id: &str) {
        crate::pipe::acknowledge(&self.0, id);
    }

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
}

fn allowed(replies: &impl Replies, surface: Surface, verb: Verb) -> Result<(), Refused> {
    if answers::permitted(surface, verb) {
        return Ok(());
    }
    replies.note(&format!("answer refused: {} {}", surface.word(), verb.word()));
    Err(Refused::NotYours)
}

/// An answer. Who may, then what may be said, then the reply, and only if it
/// reached a request the recap.
pub(super) fn send(replies: &impl Replies, surface: Surface, id: &str, said: &Said) -> Result<Outcome, Refused> {
    allowed(replies, surface, answers::verb_of(said))?;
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

fn decline(replies: &impl Replies, surface: Surface, id: &str) -> Result<(), Refused> {
    allowed(replies, surface, Verb::Decline)?;
    replies.forget_request(id);
    replies.decline(id);
    Ok(())
}

/// The relay gives the island a few hundred milliseconds for this: a lookup, and
/// nothing else before it.
fn acknowledge(replies: &impl Replies, surface: Surface, id: &str) -> Result<(), Refused> {
    allowed(replies, surface, Verb::Ack)?;
    replies.acknowledge(id);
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

/// The island has the request, on the card or queued behind it, so the long
/// wait for a human may begin.
/// Until this arrives the relay only waits a few hundred milliseconds, which is
/// what stops a paused or unresponsive island from freezing Claude Code.
#[tauri::command]
pub fn approval_ack(caller: Caller, app: AppHandle, request_id: String) -> Result<(), &'static str> {
    acknowledge(&Real(app), Surface::of(&caller), &request_id).map_err(Refused::words)
}

/// Nobody will act on this request — the island is paused, its queue is full,
/// or the request went moot. Claude Code falls back to asking in the terminal immediately.
#[tauri::command]
pub fn approval_decline(caller: Caller, app: AppHandle, request_id: String) -> Result<(), &'static str> {
    decline(&Real(app), Surface::of(&caller), &request_id).map_err(Refused::words)
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use serde_json::json;

    use super::*;

    const ID: &str = "77-MARKER";
    const SURFACES: [Surface; 4] = [Surface::RequestWindow, Surface::Island, Surface::OtherShell, Surface::Machine];
    const VERBS: [Verb; 6] = [Verb::Ack, Verb::Decline, Verb::Deny, Verb::Allow, Verb::Always, Verb::Answer];

    /// One request, which takes one answer. No app: what would be done, in order.
    #[derive(Default)]
    struct Fake {
        waits: Cell<bool>,
        did: RefCell<Vec<String>>,
        lines: RefCell<Vec<String>>,
    }

    impl Fake {
        fn waiting() -> Fake {
            Fake { waits: Cell::new(true), ..Fake::default() }
        }

        fn did(&self, what: String) {
            self.did.borrow_mut().push(what);
        }

        fn take(&self) -> Vec<String> {
            self.did.take()
        }
    }

    impl Replies for Fake {
        fn acknowledge(&self, id: &str) {
            self.did(format!("ack {id}"));
        }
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
    }

    fn picked() -> Said {
        Said::Answers(HashMap::from([("MARKER?".to_string(), json!(["MARKER", "b"]))]))
    }

    /// The reply of each verb.
    fn reply(fake: &Fake, surface: Surface, verb: Verb) -> Result<(), Refused> {
        let sent = |said: &Said| send(fake, surface, ID, said).map(|_outcome| ());
        match verb {
            Verb::Ack => acknowledge(fake, surface, ID),
            Verb::Decline => decline(fake, surface, ID),
            Verb::Deny => sent(&answers::decision("deny")),
            Verb::Allow => sent(&answers::decision("allow")),
            Verb::Always => sent(&answers::decision("always")),
            Verb::Answer => sent(&picked()),
        }
    }

    #[test]
    fn a_decision_is_one_reply_and_then_one_count() {
        for surface in [Surface::Island, Surface::RequestWindow] {
            for word in ["allow", "deny", "always"] {
                let fake = Fake::waiting();
                assert_eq!(send(&fake, surface, ID, &answers::decision(word)), Ok(Outcome::Sent));
                assert_eq!(fake.take(), [format!("answer {ID} {word}"), format!("record {ID} {word}")]);
                assert!(fake.lines.take().is_empty());
            }
        }
    }

    #[test]
    fn a_question_is_one_reply_and_is_not_counted() {
        for surface in [Surface::Island, Surface::RequestWindow] {
            let fake = Fake::waiting();
            assert_eq!(send(&fake, surface, ID, &picked()), Ok(Outcome::Sent));
            assert_eq!(fake.take(), [format!(r#"question {ID} {{"MARKER?":["MARKER","b"]}}"#), format!("forget {ID}")]);
        }
    }

    #[test]
    fn an_answer_that_reaches_nothing_is_not_counted() {
        for said in [answers::decision("allow"), answers::decision("deny"), answers::decision("always"), picked()] {
            let fake = Fake::default();
            assert_eq!(send(&fake, Surface::Island, ID, &said), Ok(Outcome::TooLate));
            assert_eq!(fake.take().len(), 1, "the reply, and nothing of the recap");
            assert!(fake.lines.take().is_empty());
        }
    }

    #[test]
    fn the_first_answer_wins() {
        for (first, second) in [(Surface::RequestWindow, Surface::Island), (Surface::Island, Surface::RequestWindow)] {
            let fake = Fake::waiting();
            assert_eq!(send(&fake, first, ID, &answers::decision("deny")), Ok(Outcome::Sent));
            assert_eq!(send(&fake, second, ID, &answers::decision("allow")), Ok(Outcome::TooLate));
            assert_eq!(fake.take(), [format!("answer {ID} deny"), format!("record {ID} deny"), format!("answer {ID} allow")]);
        }
    }

    #[test]
    fn what_is_not_understood_is_no_answer_and_goes_to_the_terminal() {
        let many = Said::Answers((0..17).map(|n| (n.to_string(), json!("a"))).collect());
        let words = ["", "yes", "ALLOW", "MARKER"].map(answers::decision);
        for surface in [Surface::Island, Surface::RequestWindow] {
            for said in words.iter().chain([&many]) {
                let fake = Fake::waiting();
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
                let fake = Fake::waiting();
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
        assert_eq!(refused, 14);
    }

    #[test]
    fn who_may_is_looked_at_before_what_is_said() {
        let fake = Fake::waiting();
        assert_eq!(send(&fake, Surface::OtherShell, ID, &answers::decision("MARKER")), Err(Refused::NotYours));
        assert_eq!(fake.lines.take(), ["answer refused: another shell deny"]);
        assert!(fake.take().is_empty());
    }

    #[test]
    fn a_decline_is_forgotten_and_then_said() {
        let fake = Fake::waiting();
        assert_eq!(decline(&fake, Surface::Island, ID), Ok(()));
        assert_eq!(fake.take(), [format!("forget {ID}"), format!("decline {ID}")]);
        assert!(fake.lines.take().is_empty());
    }

    #[test]
    fn an_acknowledgement_is_the_reply_and_nothing_else() {
        let fake = Fake::waiting();
        assert_eq!(acknowledge(&fake, Surface::Island, ID), Ok(()));
        assert_eq!(fake.take(), [format!("ack {ID}")]);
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
