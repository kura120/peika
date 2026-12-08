// Voice's turns. Rust hears a sentence and begins a turn; while it is live, a
// guarded call from the island's window is voice's (`Caller::voice`), not the
// island's click. A turn ends when the island is done with it, at the next
// sentence, when the island cancels or rests, or at its deadline.
//
// pure and must stay so: no window, no task, no file, no clock, nothing logged.
// The time is given in by the host (voice_host.rs), as a span from a start of
// its own; the deadline is looked at when a call is made, never waited for.
// Nothing of the sentence is kept, and a page cannot begin a turn.

use std::time::Duration;

use super::caller::{Caller, Id, Kind};

/// The shell whose calls a turn makes voice's.
const ISLAND: &str = "island";
/// The longest a turn is live: more than a cloud turn's 150 s (voice/cloud.rs).
pub const MOST: Duration = Duration::from_secs(180);

/// That a turn is live, now. Made by `Turns::live` alone: it is what
/// `Caller::voice` takes, so the caller `voice` comes from a turn Rust began.
pub struct Live(());

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Turn {
    number: u64,
    until: Duration,
}

/// At most one live turn.
#[derive(Debug, Default)]
pub struct Turns {
    live: Option<Turn>,
    /// The number of the last turn begun.
    last: u64,
}

impl Turns {
    pub const fn new() -> Turns {
        Turns { live: None, last: 0 }
    }

    /// Ends any live turn and begins the next. Its number, which the island is
    /// told with the sentence and gives back when it is done with it.
    pub fn begin(&mut self, now: Duration) -> u64 {
        self.last = self.last.wrapping_add(1);
        self.live = Some(Turn { number: self.last, until: now.saturating_add(MOST) });
        self.last
    }

    /// Whether a turn was there to end (live or past its deadline).
    pub fn end(&mut self) -> bool {
        self.live.take().is_some()
    }

    /// Ends the turn of this number, and only if it is the one there: a turn
    /// begun since is not ended for the one before.
    pub fn end_of(&mut self, number: u64) -> bool {
        let ours = self.live.is_some_and(|turn| turn.number == number);
        if ours {
            self.live = None;
        }
        ours
    }

    /// A turn is live: begun, not ended, and before its deadline.
    pub fn live(&self, now: Duration) -> Option<Live> {
        self.live.filter(|turn| now < turn.until).map(|_turn| Live(()))
    }
}

/// Who a guarded call is: the island while a turn is live is voice; the
/// island with no live turn is the island's click; any other caller is as it
/// came.
pub fn who(caller: Caller, turns: &Turns, now: Duration) -> Caller {
    let island = caller.kind() == Kind::Shell && Id::new(ISLAND).as_ref() == Ok(caller.id());
    if island {
        if let Some(live) = turns.live(now) {
            return Caller::voice(&live);
        }
    }
    caller
}

#[cfg(test)]
mod tests {
    use super::super::caller::Error;
    use super::*;

    const TICK: Duration = Duration::from_nanos(1);
    const AT: Duration = Duration::from_secs(1000);

    fn voice() -> Caller {
        let mut turns = Turns::new();
        turns.begin(AT);
        match turns.live(AT) {
            Some(live) => Caller::voice(&live),
            None => unreachable!("a turn just begun is live"),
        }
    }

    #[test]
    fn no_turn_is_live_before_one_begins() {
        let turns = Turns::new();
        assert!(turns.live(Duration::ZERO).is_none());
        assert!(turns.live(AT).is_none());
    }

    #[test]
    fn a_turn_is_live_until_its_deadline_and_not_at_it() {
        let mut turns = Turns::new();
        assert_eq!(turns.begin(AT), 1);
        assert!(turns.live(AT).is_some());
        assert!(turns.live(AT + MOST - TICK).is_some());
        assert!(turns.live(AT + MOST).is_none(), "exactly at it");
        assert!(turns.live(AT + MOST + TICK).is_none(), "one tick over");
        assert_eq!(MOST, Duration::from_secs(180));
    }

    #[test]
    fn an_ended_turn_is_not_live() {
        let mut turns = Turns::new();
        turns.begin(AT);
        assert!(turns.end());
        assert!(turns.live(AT).is_none());
        assert!(!turns.end(), "nothing left to end");
    }

    #[test]
    fn one_turn_at_a_time_and_a_new_one_ends_the_old() {
        let mut turns = Turns::new();
        let first = turns.begin(AT);
        let later = AT + MOST - TICK;
        let second = turns.begin(later);
        assert_eq!((first, second), (1, 2));
        // The old one's deadline is gone with it: the new one lives its own.
        assert!(turns.live(AT + MOST).is_some());
        assert!(!turns.end_of(first), "the old one is over already");
        assert!(turns.live(later).is_some());
        assert!(turns.end_of(second));
        assert!(turns.live(later).is_none());
        assert!(!turns.end_of(second));
    }

    #[test]
    fn a_turn_begun_since_is_not_ended_for_the_one_before() {
        let mut turns = Turns::new();
        let first = turns.begin(AT);
        turns.begin(AT);
        assert!(!turns.end_of(first));
        assert!(turns.live(AT).is_some());
        assert!(!turns.end_of(0) && !turns.end_of(u64::MAX));
        assert!(turns.live(AT).is_some());
    }

    #[test]
    fn who_a_call_is() {
        let island = || Caller::shell("island");
        let mut turns = Turns::new();
        // No turn: the island is the island.
        assert_eq!(island().map(|caller| who(caller, &turns, AT)), island());
        turns.begin(AT);
        // A live turn: the island is voice.
        assert_eq!(island().map(|caller| who(caller, &turns, AT)), Ok(voice()));
        // Any other window, and any model or driver, is as it came.
        for label in ["settings", "peika", "pill", "capture"] {
            assert_eq!(Caller::shell(label).map(|caller| who(caller, &turns, AT)), Caller::shell(label), "{label}");
        }
        for name in ["voice-cloud", "island", "x"] {
            assert_eq!(Caller::model(name).map(|caller| who(caller, &turns, AT)), Caller::model(name), "{name}");
            assert_eq!(Caller::driver(name).map(|caller| who(caller, &turns, AT)), Caller::driver(name), "{name}");
        }
        // Past the deadline, and once ended: the island again.
        assert_eq!(island().map(|caller| who(caller, &turns, AT + MOST)), island());
        turns.end();
        assert_eq!(island().map(|caller| who(caller, &turns, AT)), island());
        assert_eq!(Caller::shell("toast").map(|caller| who(caller, &turns, AT)), Err(Error::NotAShell));
    }
}
