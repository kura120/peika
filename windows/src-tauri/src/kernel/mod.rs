// The kernel: the guard in front of what Peika can do, and the state it keeps.
// It is built one file per step.
//
// - caller.rs: who is asking.

#![forbid(unsafe_code)]
#![deny(clippy::wildcard_enum_match_arm)]
#![deny(clippy::unwrap_used, clippy::expect_used)]

pub mod caller;
