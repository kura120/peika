// Where the operating system calls back into Rust.
//
// The app unwinds on a panic, and a panic must never unwind into the system or
// a C library. A function handed to one of them as a callback runs its body
// through `guarded`: a panic stops there, one line in the log says at which
// edge, and the callback returns what lets the system carry on. It is a safety
// net: a panic is still a bug.

// Only Windows calls back into functions of our own so far.
#![cfg_attr(not(windows), allow(dead_code))]

use std::panic::{catch_unwind, AssertUnwindSafe, UnwindSafe};

/// What `f` returns, or `fallback` when it panics. `edge` names the callback
/// in the log.
pub fn guarded<T>(edge: &'static str, fallback: T, f: impl FnOnce() -> T + UnwindSafe) -> T {
    guarded_with(edge, fallback, f, |line| crate::log::line(line))
}

fn guarded_with<T>(
    edge: &'static str,
    fallback: T,
    f: impl FnOnce() -> T + UnwindSafe,
    note: impl FnOnce(&str),
) -> T {
    match catch_unwind(f) {
        Ok(value) => value,
        Err(payload) => {
            // Never the panic's own message: it may hold content. Writing the
            // line and dropping what was thrown are guarded too, or a panic
            // there would leave by this edge.
            let _ = catch_unwind(AssertUnwindSafe(|| {
                note(&format!("a panic was stopped at {edge}"));
                drop(payload);
            }));
            fallback
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn without_a_panic_it_is_the_closures_value_and_nothing_is_logged() {
        let mut lines = Vec::new();
        assert_eq!(guarded("a test", 0, || 7), 7);
        assert_eq!(guarded_with("a test", 0, || 7, |line| lines.push(line.to_string())), 7);
        assert!(lines.is_empty());
    }

    #[test]
    fn a_panic_gives_the_fallback_and_logs_the_edge_but_not_the_message() {
        let mut lines = Vec::new();
        let secret = "what the user typed";
        let value = guarded_with("the test hook", 3, || panic!("{secret}"), |line| lines.push(line.to_string()));
        assert_eq!(value, 3);
        assert_eq!(lines, ["a panic was stopped at the test hook"]);
        assert!(!lines[0].contains(secret));
    }

    #[test]
    fn a_panic_while_logging_does_not_leave_by_the_edge_either() {
        assert_eq!(guarded_with("a test", 3, || panic!("first"), |_| panic!("second")), 3);
    }

    #[test]
    fn a_thrown_value_that_panics_when_dropped_does_not_leave_by_the_edge() {
        struct Thrown;
        impl Drop for Thrown {
            fn drop(&mut self) {
                panic!("dropped");
            }
        }
        let mut lines = 0;
        let value = guarded_with("a test", 3, || std::panic::panic_any(Thrown), |_| lines += 1);
        assert_eq!((value, lines), (3, 1));
    }
}
