// The kernel: the guard in front of what Peika can do, and the state it keeps.
// It is built one file per step.
//
// - caller.rs: who is asking.
// - answers.rs: who may say what to a request that waits, its rules only.
// - answers_host.rs: the one way to a request, and the island's three commands that answer.
// - decisions.rs: what becomes of a request when it comes, and what makes it moot, its rules only.
// - decisions_host.rs: the decisions in the app, the island's readiness and receipts, and their commands.
// - sessions.rs: the table of running sessions, its rules only.
// - session_feed.rs: a hook's payload, as the table takes it.
// - session_host.rs: the table in the app, its event and the command that reads it.
// - requests.rs: the queue of requests that wait for the user, its rules only.
// - requests_host.rs: the queue in the app, its event and the command that reads it.
// - request_face.rs: what the request window draws and may answer, its rules only.
// - request_state.rs: the request window's life and place, its rules only.
// - request_feed.rs: what is kept of a request for the window to draw and answer, its rules only.
// - request_window.rs: the request window in the app, and its five commands.
// - request_demo.rs: made-up requests to look at the window with, in debug builds only.
// - chat_rules.rs: who may send a chat message or change the chat, its rules only.
// - chat_host.rs: the one way to the chat, and the island's five chat commands.
// - voice_turns.rs: voice's turns and who a call is while one is live, its rules only.
// - voice_host.rs: the turns in the app, the island's end of a turn, and the click Rust asks for.

#![forbid(unsafe_code)]
#![deny(clippy::wildcard_enum_match_arm)]
#![deny(clippy::unwrap_used, clippy::expect_used)]

pub mod answers;
pub mod answers_host;
pub mod caller;
pub mod chat_host;
pub mod chat_rules;
pub mod decisions;
pub mod decisions_host;
#[cfg(debug_assertions)]
pub mod request_demo;
pub mod request_face;
pub mod request_feed;
pub mod request_state;
pub mod request_window;
pub mod requests;
pub mod requests_host;
pub mod session_feed;
pub mod session_host;
pub mod sessions;
pub mod voice_host;
pub mod voice_turns;
