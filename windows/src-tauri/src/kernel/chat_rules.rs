// Who may send a chat message or change the chat. A shell is never the user, and
// this table is where that is said: one row per surface, one column per verb.
//
// pure and must stay so: no window, no task, no file, no clock, nothing logged.
// Nothing here reads a page's text to know who is asking: a surface is made from
// a `Caller`, which Peika makes from the window a command came from.

use super::caller::{Caller, Id, Kind};

/// The shell that draws the chat view.
const ISLAND: &str = "island";
/// The longest message sent, in characters. The island's field never comes near it.
pub const MAX_QUERY: usize = 200_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verb {
    /// A message to the provider the user chose.
    Send,
    /// Ends the Claude Code turn that runs.
    Stop,
    /// "New chat": the conversation starts over.
    Reset,
    /// A saved conversation replaces the live one.
    Open,
    /// A saved conversation is deleted.
    Delete,
}

impl Verb {
    /// For the log.
    pub fn word(self) -> &'static str {
        match self {
            Verb::Send => "send",
            Verb::Stop => "stop",
            Verb::Reset => "reset",
            Verb::Open => "open",
            Verb::Delete => "delete",
        }
    }
}

/// Where a chat command comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Surface {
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
            Surface::Island => "island",
            Surface::OtherShell => "another shell",
            Surface::Machine => "machine",
        }
    }
}

/// The table. The island is the shell that draws the chat view, where the user
/// types, clicks and confirms what voice prepared: it may do all. Another shell
/// is a page, not the user, and a model or a driver is not the user either: they
/// may send nothing and change nothing.
pub fn permitted(surface: Surface, verb: Verb) -> bool {
    match surface {
        Surface::Island => match verb {
            Verb::Send | Verb::Stop | Verb::Reset | Verb::Open | Verb::Delete => true,
        },
        Surface::OtherShell => match verb {
            Verb::Send | Verb::Stop | Verb::Reset | Verb::Open | Verb::Delete => false,
        },
        Surface::Machine => match verb {
            Verb::Send | Verb::Stop | Verb::Reset | Verb::Open | Verb::Delete => false,
        },
    }
}

/// Why a chat command was not run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    NotYours,
    Empty,
    TooLong,
}

impl Refused {
    /// What the page is told. Fixed, and never the message.
    pub fn words(self) -> &'static str {
        match self {
            Refused::NotYours => "not allowed",
            Refused::Empty => "the message is empty",
            Refused::TooLong => "the message is too long",
        }
    }
}

/// What is looked at in a message: its length and whether it says anything,
/// never its text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Inputs {
    pub query_chars: usize,
    pub blank: bool,
}

impl Inputs {
    pub fn of(query: &str) -> Inputs {
        Inputs { query_chars: query.chars().count(), blank: query.trim().is_empty() }
    }
}

/// Whether a message is sent: who asks first, then that it says something,
/// then that it is not too long. No turn that runs already stops it.
pub fn verdict(surface: Surface, verb: Verb, inputs: Inputs) -> Result<(), Refused> {
    if !permitted(surface, verb) {
        return Err(Refused::NotYours);
    }
    if inputs.blank {
        return Err(Refused::Empty);
    }
    if inputs.query_chars > MAX_QUERY {
        return Err(Refused::TooLong);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::caller::Error;
    use super::*;

    const VERBS: [Verb; 5] = [Verb::Send, Verb::Stop, Verb::Reset, Verb::Open, Verb::Delete];

    #[test]
    fn the_table_is_this_one() {
        // In the order of `VERBS`: send, stop, reset, open, delete.
        let table = [
            (Surface::Island, [true, true, true, true, true]),
            (Surface::OtherShell, [false, false, false, false, false]),
            (Surface::Machine, [false, false, false, false, false]),
        ];
        let mut allowed = 0;
        for (surface, row) in table {
            for (verb, expected) in VERBS.into_iter().zip(row) {
                assert_eq!(permitted(surface, verb), expected, "{surface:?} {verb:?}");
                allowed += usize::from(permitted(surface, verb));
            }
        }
        assert_eq!(allowed, 5);
    }

    #[test]
    fn a_caller_is_one_surface() {
        let of = |caller: Result<Caller, Error>| caller.as_ref().map(Surface::of).map_err(|error| *error);
        assert_eq!(of(Caller::shell("island")), Ok(Surface::Island));
        for label in ["settings", "peika", "pill", "capture"] {
            assert_eq!(of(Caller::shell(label)), Ok(Surface::OtherShell), "{label}");
        }
        for name in ["voice-cloud", "island"] {
            assert_eq!(of(Caller::model(name)), Ok(Surface::Machine), "{name}");
            assert_eq!(of(Caller::driver(name)), Ok(Surface::Machine), "{name}");
        }
        for label in ["toast", "request"] {
            assert_eq!(of(Caller::shell(label)), Err(Error::NotAShell), "{label}");
        }
    }

    #[test]
    fn a_message_is_looked_at_in_a_fixed_order() {
        let said = Inputs::of("hello");
        let blank = Inputs::of("");
        let long = Inputs { query_chars: MAX_QUERY + 1, blank: false };
        assert_eq!(verdict(Surface::Island, Verb::Send, said), Ok(()));
        assert_eq!(verdict(Surface::OtherShell, Verb::Send, said), Err(Refused::NotYours));
        assert_eq!(verdict(Surface::Machine, Verb::Send, said), Err(Refused::NotYours));
        assert_eq!(verdict(Surface::Island, Verb::Send, blank), Err(Refused::Empty));
        assert_eq!(verdict(Surface::Island, Verb::Send, long), Err(Refused::TooLong));
        // Where two apply, the first in the order is said.
        assert_eq!(verdict(Surface::OtherShell, Verb::Send, blank), Err(Refused::NotYours));
        assert_eq!(verdict(Surface::Machine, Verb::Send, long), Err(Refused::NotYours));
        let blank_and_long = Inputs { query_chars: MAX_QUERY + 1, blank: true };
        assert_eq!(verdict(Surface::Island, Verb::Send, blank_and_long), Err(Refused::Empty));
    }

    #[test]
    fn the_bound_is_exact() {
        let at = "a".repeat(MAX_QUERY);
        let over = "a".repeat(MAX_QUERY + 1);
        assert_eq!(verdict(Surface::Island, Verb::Send, Inputs::of(&at)), Ok(()));
        assert_eq!(verdict(Surface::Island, Verb::Send, Inputs::of(&over)), Err(Refused::TooLong));
        // Characters, not bytes.
        let wide = "é".repeat(MAX_QUERY);
        assert_eq!(verdict(Surface::Island, Verb::Send, Inputs::of(&wide)), Ok(()));
    }

    #[test]
    fn a_blank_is_spaces_tabs_and_newlines() {
        for blank in ["", " ", "\t", "\n", "\r\n", " \t\n \r\n\t "] {
            assert!(Inputs::of(blank).blank, "{blank:?}");
            assert_eq!(verdict(Surface::Island, Verb::Send, Inputs::of(blank)), Err(Refused::Empty), "{blank:?}");
        }
        for said in ["a", " a ", "\n.\n"] {
            assert_eq!(verdict(Surface::Island, Verb::Send, Inputs::of(said)), Ok(()), "{said:?}");
        }
    }

    #[test]
    fn the_words_are_fixed() {
        assert_eq!(VERBS.map(Verb::word), ["send", "stop", "reset", "open", "delete"]);
        let surfaces = [Surface::Island, Surface::OtherShell, Surface::Machine];
        assert_eq!(surfaces.map(Surface::word), ["island", "another shell", "machine"]);
        let refusals = [Refused::NotYours, Refused::Empty, Refused::TooLong];
        assert_eq!(refusals.map(Refused::words), ["not allowed", "the message is empty", "the message is too long"]);
        for words in refusals.map(Refused::words) {
            assert!(!words.contains("MARKER") && !words.contains("hello"), "{words}");
        }
    }
}
