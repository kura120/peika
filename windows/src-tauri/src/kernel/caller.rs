// Who is asking: a model, a driver or a shell (a theme).
//
// Peika makes the identity, from facts it knows: the label of the window a
// command came from, or the way a call came in. It is never read from what a
// page, a relay or a model sends, so nothing here can be made from text that
// came from outside: a `Caller` only goes out, as JSON. Keep it that way
// (tests/kernel-caller.test.mjs reads this file).
//
// No permission is checked here: this only says who.

use std::fmt;

use serde::Serialize;
use tauri::ipc::{CommandArg, CommandItem, InvokeError};
use tauri::Runtime;

const MAX_ID: usize = 64;

/// The windows that are a shell: their labels, which are their ids too.
const SHELLS: [&str; 5] = ["island", "settings", "peika", "pill", "capture"];

/// The toasts' window and the request window. They are Peika's own and not
/// themes, and a click in one is the user, who is not a caller.
const REQUEST_WINDOW: [&str; 2] = ["toast", "request"];

/// Why there is no caller.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    BadId,
    UnknownWindow,
    NotAShell,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::BadId => "this is not a caller's id",
            Self::UnknownWindow => "this window is not one Peika knows",
            Self::NotAShell => "this window is not a shell",
        })
    }
}

impl std::error::Error for Error {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Model,
    Driver,
    Shell,
}

/// A short name Peika gave: never a path, a name the user typed, or content.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
pub struct Id(String);

impl Id {
    /// 1 to 64 characters, each `a-z`, `0-9`, `.`, `_` or `-`.
    pub fn new(id: &str) -> Result<Id, Error> {
        let allowed = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'_' | b'-');
        if id.is_empty() || id.len() > MAX_ID || !id.bytes().all(allowed) {
            return Err(Error::BadId);
        }
        Ok(Id(id.to_string()))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
pub struct Caller {
    kind: Kind,
    id: Id,
}

impl Caller {
    pub fn model(id: &str) -> Result<Caller, Error> {
        Ok(Caller { kind: Kind::Model, id: Id::new(id)? })
    }

    #[allow(dead_code)] // No driver exists yet.
    pub fn driver(id: &str) -> Result<Caller, Error> {
        Ok(Caller { kind: Kind::Driver, id: Id::new(id)? })
    }

    /// The shell in the window of that label.
    pub fn shell(window_label: &str) -> Result<Caller, Error> {
        if REQUEST_WINDOW.contains(&window_label) {
            return Err(Error::NotAShell);
        }
        if !SHELLS.contains(&window_label) {
            return Err(Error::UnknownWindow);
        }
        Ok(Caller { kind: Kind::Shell, id: Id::new(window_label)? })
    }

    pub fn kind(&self) -> Kind {
        self.kind
    }

    #[allow(dead_code)] // Nothing tells two callers of a kind apart yet.
    pub fn id(&self) -> &Id {
        &self.id
    }
}

/// A command that declares a `Caller` parameter gets the window it was called
/// from. The page's arguments are not looked at.
impl<'de, R: Runtime> CommandArg<'de, R> for Caller {
    fn from_command(command: CommandItem<'de, R>) -> Result<Self, InvokeError> {
        Caller::shell(command.message.webview().label()).map_err(InvokeError::from_error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_id_is_short_and_plain() {
        let longest = "a".repeat(MAX_ID);
        for good in ["voice-cloud", "a.b_c-1", "a", longest.as_str()] {
            assert_eq!(Id::new(good), Ok(Id(good.to_string())), "{good}");
        }
        let too_long = "a".repeat(MAX_ID + 1);
        for bad in ["", too_long.as_str(), "Voice", "a b", "a/b", "a\\b", "a\nb", "a\n", "é"] {
            assert_eq!(Id::new(bad), Err(Error::BadId), "{bad:?}");
            assert_eq!(Caller::model(bad), Err(Error::BadId), "{bad:?}");
            assert_eq!(Caller::driver(bad), Err(Error::BadId), "{bad:?}");
        }
    }

    #[test]
    fn a_shell_is_one_of_the_five_windows() {
        for label in ["island", "settings", "peika", "pill", "capture"] {
            let shell = Caller::shell(label);
            assert_eq!(shell.as_ref().map(Caller::kind), Ok(Kind::Shell), "{label}");
            assert_eq!(shell.as_ref().map(Caller::id), Ok(&Id(label.to_string())), "{label}");
        }
        for label in ["toast", "request"] {
            assert_eq!(Caller::shell(label), Err(Error::NotAShell), "{label}");
        }
        for label in ["x", "", "Island", "island ", "toast2", "request2", "Request"] {
            assert_eq!(Caller::shell(label), Err(Error::UnknownWindow), "{label:?}");
        }
    }

    #[test]
    fn it_is_written_as_its_kind_and_its_id() {
        let written = |caller: Result<Caller, Error>| caller.ok().and_then(|caller| serde_json::to_string(&caller).ok());
        assert_eq!(written(Caller::model("voice-cloud")).as_deref(), Some(r#"{"kind":"model","id":"voice-cloud"}"#));
        assert_eq!(written(Caller::driver("a.b")).as_deref(), Some(r#"{"kind":"driver","id":"a.b"}"#));
        assert_eq!(written(Caller::shell("island")).as_deref(), Some(r#"{"kind":"shell","id":"island"}"#));
    }

    #[test]
    fn the_same_parts_are_the_same_caller() {
        assert_eq!(Caller::model("a"), Caller::model("a"));
        assert_ne!(Caller::model("a"), Caller::model("b"));
        assert_ne!(Caller::model("island"), Caller::shell("island"));
    }

    #[test]
    fn an_error_says_why_in_plain_words() {
        assert_eq!(Error::BadId.to_string(), "this is not a caller's id");
        assert_eq!(Error::UnknownWindow.to_string(), "this window is not one Peika knows");
        assert_eq!(Error::NotAShell.to_string(), "this window is not a shell");
    }
}
