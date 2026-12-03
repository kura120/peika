// Who may say what to an agent's permission request. A shell is never the user,
// and this table is where that is said: one row per surface, one column per verb.
//
// pure and must stay so: no window, no task, no file, no clock, nothing logged.
// Nothing here reads a page's text to know who is asking: a surface is made from
// a `Caller`, or by the host itself once the request window's own check passed.

use std::collections::HashMap;
use std::io;

use serde_json::Value;

use super::caller::{Caller, Id, Kind};
use super::request_feed::Said;

/// The shell that still draws every request.
const ISLAND: &str = "island";
/// The answers of a question, written as JSON.
const MAX_ANSWERS: usize = 64 * 1024;
const MAX_QUESTIONS: usize = 16;
const WORDS: [&str; 3] = ["allow", "deny", "always"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verb {
    /// The request is where the user can see it: the long wait begins. Only the
    /// kernel's own decisions (decisions_host.rs) do it; in the table so that no
    /// page is ever given it.
    #[cfg_attr(not(test), allow(dead_code))]
    Ack,
    /// Nobody will answer: the terminal asks. As `Ack`, the kernel's own.
    #[cfg_attr(not(test), allow(dead_code))]
    Decline,
    /// The user chose "Answer in the terminal" on the card.
    Terminal,
    Deny,
    Allow,
    Always,
    /// The answers of a question.
    Answer,
    /// The island's page listens for requests.
    Ready,
    /// The island's page has a request's card up or queued.
    Shown,
}

impl Verb {
    /// For the log.
    pub fn word(self) -> &'static str {
        match self {
            Verb::Ack => "ack",
            Verb::Decline => "decline",
            Verb::Terminal => "terminal",
            Verb::Deny => "deny",
            Verb::Allow => "allow",
            Verb::Always => "always",
            Verb::Answer => "answer",
            Verb::Ready => "ready",
            Verb::Shown => "shown",
        }
    }
}

/// Where a reply comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Surface {
    /// Made in `requests_host::feed` only, behind the window's own check.
    RequestWindow,
    Island,
    /// Settings, the Peika window, the pill, the capture window.
    OtherShell,
    /// A model or a driver.
    Machine,
}

impl Surface {
    /// The one place a caller becomes a surface.
    pub fn of(caller: &Caller) -> Surface {
        match caller.kind() {
            Kind::Shell if Id::new(ISLAND).as_ref() == Ok(caller.id()) => Surface::Island,
            Kind::Shell => Surface::OtherShell,
            Kind::Model | Kind::Driver => Surface::Machine,
        }
    }

    /// For the log.
    pub fn word(self) -> &'static str {
        match self {
            Surface::RequestWindow => "request window",
            Surface::Island => "island",
            Surface::OtherShell => "another shell",
            Surface::Machine => "machine",
        }
    }
}

/// The table. No page acknowledges or declines: the kernel decides that
/// (decisions.rs). The island's card still draws every request, so it may answer,
/// send one to the terminal, and say that it listens and that a card is up.
pub fn permitted(surface: Surface, verb: Verb) -> bool {
    match surface {
        Surface::RequestWindow => match verb {
            Verb::Ack | Verb::Decline | Verb::Terminal | Verb::Ready | Verb::Shown => false,
            Verb::Deny | Verb::Allow | Verb::Always | Verb::Answer => true,
        },
        Surface::Island => match verb {
            Verb::Ack | Verb::Decline => false,
            Verb::Terminal | Verb::Deny | Verb::Allow | Verb::Always | Verb::Answer | Verb::Ready | Verb::Shown => true,
        },
        Surface::OtherShell => match verb {
            Verb::Ack
            | Verb::Decline
            | Verb::Terminal
            | Verb::Deny
            | Verb::Allow
            | Verb::Always
            | Verb::Answer
            | Verb::Ready
            | Verb::Shown => false,
        },
        Surface::Machine => match verb {
            Verb::Ack
            | Verb::Decline
            | Verb::Terminal
            | Verb::Deny
            | Verb::Allow
            | Verb::Always
            | Verb::Answer
            | Verb::Ready
            | Verb::Shown => false,
        },
    }
}

/// Why a reply was not passed on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    NotYours,
    NotUnderstood,
}

impl Refused {
    pub fn words(self) -> &'static str {
        match self {
            Refused::NotYours => "not allowed",
            Refused::NotUnderstood => "not understood",
        }
    }
}

/// What became of an answer that was passed on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Sent,
    /// No request waits for it: answered already, timed out, withdrawn.
    TooLate,
}

/// The column an answer is looked up in. A word that is not one of the three is
/// looked up as a deny, and goes no further than `bounded`.
pub fn verb_of(said: &Said) -> Verb {
    match said {
        Said::Decision("allow") => Verb::Allow,
        Said::Decision("always") => Verb::Always,
        Said::Decision(_deny) => Verb::Deny,
        Said::Answers(_) => Verb::Answer,
    }
}

/// A page's word, as a decision: one that is not of the three becomes an empty
/// one, which `bounded` refuses.
pub fn decision(word: &str) -> Said {
    Said::Decision(WORDS.into_iter().find(|known| *known == word).unwrap_or_default())
}

pub fn bounded(said: &Said) -> Result<(), Refused> {
    let within = match said {
        Said::Decision(word) => WORDS.contains(word),
        Said::Answers(answers) => answers.len() <= MAX_QUESTIONS && fits(answers),
    };
    if within { Ok(()) } else { Err(Refused::NotUnderstood) }
}

fn fits(answers: &HashMap<String, Value>) -> bool {
    serde_json::to_writer(Room(MAX_ANSWERS), answers).is_ok()
}

/// What may still be written. Nothing is kept, and what does not fit ends it.
struct Room(usize);

impl io::Write for Room {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 = self.0.checked_sub(bytes.len()).ok_or(io::ErrorKind::OutOfMemory)?;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::caller::Error;
    use super::*;

    const VERBS: [Verb; 9] = [
        Verb::Ack,
        Verb::Decline,
        Verb::Terminal,
        Verb::Deny,
        Verb::Allow,
        Verb::Always,
        Verb::Answer,
        Verb::Ready,
        Verb::Shown,
    ];

    #[test]
    fn the_table_is_this_one() {
        // In the order of `VERBS`: ack, decline, terminal, deny, allow, always,
        // answer, ready, shown.
        let table = [
            (Surface::RequestWindow, [false, false, false, true, true, true, true, false, false]),
            (Surface::Island, [false, false, true, true, true, true, true, true, true]),
            (Surface::OtherShell, [false, false, false, false, false, false, false, false, false]),
            (Surface::Machine, [false, false, false, false, false, false, false, false, false]),
        ];
        let mut allowed = 0;
        for (surface, row) in table {
            for (verb, expected) in VERBS.into_iter().zip(row) {
                assert_eq!(permitted(surface, verb), expected, "{surface:?} {verb:?}");
                allowed += usize::from(permitted(surface, verb));
            }
        }
        assert_eq!(allowed, 11);
    }

    /// Where the island's row is decided: a later step takes `Allow` and `Always`
    /// from every shell.
    #[test]
    fn the_island_may_still_allow() {
        assert!(permitted(Surface::Island, Verb::Allow) && permitted(Surface::Island, Verb::Always));
    }

    #[test]
    fn a_caller_is_one_surface() {
        let of = |caller: Result<Caller, Error>| caller.as_ref().map(Surface::of).map_err(|error| *error);
        assert_eq!(of(Caller::shell("island")), Ok(Surface::Island));
        for label in ["settings", "peika", "pill", "capture"] {
            assert_eq!(of(Caller::shell(label)), Ok(Surface::OtherShell), "{label}");
        }
        for name in ["voice-cloud", "island", "request"] {
            assert_eq!(of(Caller::model(name)), Ok(Surface::Machine), "{name}");
            assert_eq!(of(Caller::driver(name)), Ok(Surface::Machine), "{name}");
        }
        for label in ["toast", "request"] {
            assert_eq!(of(Caller::shell(label)), Err(Error::NotAShell), "{label}");
        }
        assert_eq!(of(Caller::shell("island2")), Err(Error::UnknownWindow));
    }

    #[test]
    fn an_answer_is_one_verb() {
        for (word, verb) in [("allow", Verb::Allow), ("always", Verb::Always), ("deny", Verb::Deny)] {
            assert_eq!(verb_of(&Said::Decision(word)), verb);
            assert_eq!(verb_of(&decision(word)), verb);
        }
        assert_eq!(verb_of(&Said::Answers(HashMap::new())), Verb::Answer);
        assert_eq!(verb_of(&Said::Decision("yes")), Verb::Deny);
    }

    #[test]
    fn a_decision_is_one_of_three_words() {
        for word in ["allow", "deny", "always"] {
            assert!(matches!(decision(word), Said::Decision(kept) if kept == word));
            assert_eq!(bounded(&decision(word)), Ok(()));
        }
        for word in ["", "Allow", "allow ", "yes", "ask", "{\"answers\":{}}"] {
            assert_eq!(bounded(&decision(word)), Err(Refused::NotUnderstood), "{word:?}");
        }
        assert_eq!(bounded(&Said::Decision("yes")), Err(Refused::NotUnderstood));
    }

    #[test]
    fn the_answers_are_bounded() {
        // `{"q":"…"}`
        let of = |length: usize| Said::Answers(HashMap::from([("q".to_string(), json!("a".repeat(length - 8)))]));
        assert_eq!(bounded(&of(65_536)), Ok(()));
        assert_eq!(bounded(&of(65_537)), Err(Refused::NotUnderstood));
        let questions = |count: usize| Said::Answers((0..count).map(|n| (format!("q{n}"), json!(["a", "b"]))).collect());
        assert_eq!(bounded(&questions(0)), Ok(()));
        assert_eq!(bounded(&questions(16)), Ok(()));
        assert_eq!(bounded(&questions(17)), Err(Refused::NotUnderstood));
    }

    #[test]
    fn the_words_are_fixed() {
        assert_eq!(VERBS.map(Verb::word), ["ack", "decline", "terminal", "deny", "allow", "always", "answer", "ready", "shown"]);
        let surfaces = [Surface::RequestWindow, Surface::Island, Surface::OtherShell, Surface::Machine];
        assert_eq!(surfaces.map(Surface::word), ["request window", "island", "another shell", "machine"]);
        assert_eq!([Refused::NotYours, Refused::NotUnderstood].map(Refused::words), ["not allowed", "not understood"]);
    }
}
