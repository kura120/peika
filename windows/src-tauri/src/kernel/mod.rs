// The kernel: the guard in front of what Peika can do, and the state it keeps.
// It is built one file per step.
//
// - caller.rs: who is asking.
// - sessions.rs: the table of running sessions, its rules only.
// - session_feed.rs: a hook's payload, as the table takes it.
// - session_host.rs: the table in the app, its event and the command that reads it.

#![forbid(unsafe_code)]
#![deny(clippy::wildcard_enum_match_arm)]
#![deny(clippy::unwrap_used, clippy::expect_used)]

pub mod caller;
pub mod session_feed;
pub mod session_host;
pub mod sessions;
