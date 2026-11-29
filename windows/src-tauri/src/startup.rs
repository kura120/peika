// The start of the app as a list of named units, started one after the other in
// `setup`, with a record of how it went.
//
// Each unit says what it needs, whether Peika can run without it, and how it is
// started. Units keep the order they are listed in, except that one listed
// before what it needs comes after it. One that fails is logged and the start
// goes on without it and without what needs it, unless it is essential: that
// ends the start there.
//
// "Started" is that its call was made and reported no failure. A background
// part is only asked for here: the supervisor starts it, watches it and tells
// (supervisor.rs).
//
// No window and no app here: the app's own list is in lib.rs. A unit that panics
// is not caught: the panic goes on to whoever called `run`.

use std::fmt;
use std::sync::Mutex;

/// Whether Peika can run without the unit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Essential,
    Optional,
}

/// `C` is what the units are started with: the app's own, or a test's.
pub struct Unit<C> {
    pub name: &'static str,
    pub needs: &'static [&'static str],
    pub role: Role,
    /// The error is a plain phrase, with nothing from the user's files: it is
    /// logged and kept.
    pub start: fn(&C) -> Result<(), String>,
}

/// The list itself is wrong.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OrderError {
    UnknownNeed { unit: &'static str, need: &'static str },
    Duplicate(&'static str),
    /// The first unit listed that can never have its turn.
    Cycle(&'static str),
}

impl fmt::Display for OrderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownNeed { unit, need } => write!(f, "{unit} needs {need}, which is not in the list"),
            Self::Duplicate(name) => write!(f, "{name} is in the list twice"),
            Self::Cycle(name) => write!(f, "{name} waits for a unit that waits for itself"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    Started,
    Failed(String),
    /// What it needs did not start: the first of its needs that did not.
    // Nothing reads which one yet.
    Skipped(#[cfg_attr(not(test), allow(dead_code))] &'static str),
}

/// How the start went.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Record {
    /// In the order they were tried. The units after an essential one that
    /// failed are not here.
    pub units: Vec<(&'static str, State)>,
    /// Every unit was tried and no essential one failed.
    pub finished: bool,
    /// Why the start ended before its end.
    pub stopped: Option<String>,
}

impl Record {
    fn started(&self, name: &str) -> bool {
        self.units.iter().any(|(unit, state)| *unit == name && *state == State::Started)
    }

    fn summary(&self) -> String {
        let count = |is: fn(&State) -> bool| self.units.iter().filter(|(_, state)| is(state)).count();
        format!(
            "start-up {}: {} started, {} failed, {} skipped",
            if self.finished { "finished" } else { "stopped" },
            count(|state| matches!(state, State::Started)),
            count(|state| matches!(state, State::Failed(_))),
            count(|state| matches!(state, State::Skipped(_))),
        )
    }
}

/// The record of this start, in Tauri's state. Nothing reads it yet.
#[derive(Default)]
pub struct StartRecord(pub Mutex<Record>);

/// The units' places in the list, in the order they are started: each time, the
/// first one listed that has all it needs.
pub fn order<C>(units: &[Unit<C>]) -> Result<Vec<usize>, OrderError> {
    for (i, unit) in units.iter().enumerate() {
        if units.iter().take(i).any(|before| before.name == unit.name) {
            return Err(OrderError::Duplicate(unit.name));
        }
        if let Some(need) = unit.needs.iter().find(|need| !units.iter().any(|other| other.name == **need)) {
            return Err(OrderError::UnknownNeed { unit: unit.name, need });
        }
    }
    let mut placed: Vec<(usize, &str)> = Vec::new();
    let mut left: Vec<(usize, &Unit<C>)> = units.iter().enumerate().collect();
    while let Some(&(_, first)) = left.first() {
        let ready = |unit: &Unit<C>| unit.needs.iter().all(|need| placed.iter().any(|(_, name)| name == need));
        let Some(&(i, unit)) = left.iter().find(|(_, unit)| ready(unit)) else {
            return Err(OrderError::Cycle(first.name));
        };
        placed.push((i, unit.name));
        left.retain(|(at, _)| *at != i);
    }
    Ok(placed.into_iter().map(|(i, _)| i).collect())
}

/// Starts the units, here and now. One line to `log` for each that fails, and
/// one at the end.
pub fn run<C>(units: &[Unit<C>], ctx: &C, log: &mut dyn FnMut(String)) -> Record {
    let mut record = Record::default();
    match order(units) {
        Ok(order) => {
            for unit in order.into_iter().filter_map(|i| units.get(i)) {
                let missing = unit.needs.iter().copied().find(|need| !record.started(need));
                let (state, why) = match missing {
                    Some(need) => (State::Skipped(need), Some(format!("{} needs {need}, which did not start", unit.name))),
                    None => match (unit.start)(ctx) {
                        Ok(()) => (State::Started, None),
                        Err(why) => {
                            log(format!("unit {}: failed ({why})", unit.name));
                            (State::Failed(why.clone()), Some(why))
                        }
                    },
                };
                record.units.push((unit.name, state));
                // An essential one that was skipped is missing just the same.
                if unit.role == Role::Essential && why.is_some() {
                    record.stopped = why;
                    break;
                }
            }
        }
        // Nothing is started. A test keeps the app's list right.
        Err(why) => {
            log(format!("start-up list: {why}"));
            record.stopped = Some(why.to_string());
        }
    }
    record.finished = record.stopped.is_none();
    log(record.summary());
    record
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    /// Not the app: what was started, in order.
    #[derive(Default)]
    struct Fake(RefCell<Vec<&'static str>>);

    impl Fake {
        fn did(&self, name: &'static str) -> Result<(), String> {
            self.0.borrow_mut().push(name);
            Ok(())
        }
    }

    fn unit(name: &'static str, needs: &'static [&'static str], start: fn(&Fake) -> Result<(), String>) -> Unit<Fake> {
        Unit { name, needs, role: Role::Optional, start }
    }

    fn essential(unit: Unit<Fake>) -> Unit<Fake> {
        Unit { role: Role::Essential, ..unit }
    }

    fn idle(name: &'static str, needs: &'static [&'static str]) -> Unit<Fake> {
        unit(name, needs, |_| Ok(()))
    }

    fn started(units: &[Unit<Fake>]) -> (Record, Vec<&'static str>, Vec<String>) {
        let (fake, mut lines) = (Fake::default(), Vec::new());
        let record = run(units, &fake, &mut |line| lines.push(line));
        (record, fake.0.into_inner(), lines)
    }

    fn names(units: &[Unit<Fake>]) -> Vec<&'static str> {
        order(units).into_iter().flatten().map(|i| units[i].name).collect()
    }

    #[test]
    fn the_listed_order_is_kept_when_the_needs_allow_it() {
        assert_eq!(names(&[idle("c", &[]), idle("a", &["c"]), idle("d", &[]), idle("b", &["a", "c"])]), ["c", "a", "d", "b"]);
        assert!(names(&[]).is_empty());
    }

    #[test]
    fn a_unit_listed_before_what_it_needs_comes_after_it() {
        assert_eq!(names(&[idle("a", &["c"]), idle("b", &[]), idle("c", &[]), idle("d", &[])]), ["b", "c", "a", "d"]);
        assert_eq!(names(&[idle("a", &["b"]), idle("b", &["c"]), idle("c", &[])]), ["c", "b", "a"]);
    }

    #[test]
    fn a_wrong_list_is_refused() {
        assert_eq!(order(&[idle("a", &["x"])]), Err(OrderError::UnknownNeed { unit: "a", need: "x" }));
        assert_eq!(order(&[idle("a", &[]), idle("a", &[])]), Err(OrderError::Duplicate("a")));
        assert_eq!(order(&[idle("a", &[]), idle("b", &["c"]), idle("c", &["b"])]), Err(OrderError::Cycle("b")));
        assert_eq!(order(&[idle("a", &["a"])]), Err(OrderError::Cycle("a")));
    }

    #[test]
    fn a_wrong_list_starts_nothing_and_says_why() {
        let (record, did, lines) = started(&[unit("a", &[], |f| f.did("a")), unit("b", &["x"], |f| f.did("b"))]);
        assert!(did.is_empty() && record.units.is_empty() && !record.finished);
        assert_eq!(record.stopped.as_deref(), Some("b needs x, which is not in the list"));
        assert_eq!(
            lines,
            ["start-up list: b needs x, which is not in the list", "start-up stopped: 0 started, 0 failed, 0 skipped"]
        );
    }

    #[test]
    fn an_optional_unit_that_fails_takes_only_what_needs_it() {
        let (record, did, lines) = started(&[
            unit("a", &[], |f| f.did("a")),
            unit("b", &[], |_| Err("no such thing".into())),
            unit("c", &["a", "b"], |f| f.did("c")),
            unit("d", &["c"], |f| f.did("d")),
            unit("e", &["a"], |f| f.did("e")),
        ]);
        assert_eq!(did, ["a", "e"]);
        assert_eq!(
            record.units,
            [
                ("a", State::Started),
                ("b", State::Failed("no such thing".into())),
                ("c", State::Skipped("b")),
                ("d", State::Skipped("c")),
                ("e", State::Started),
            ]
        );
        assert!(record.finished && record.stopped.is_none());
        assert_eq!(lines, ["unit b: failed (no such thing)", "start-up finished: 2 started, 1 failed, 2 skipped"]);
    }

    #[test]
    fn an_essential_unit_that_fails_stops_the_start() {
        let (record, did, lines) = started(&[
            unit("a", &[], |f| f.did("a")),
            essential(unit("b", &[], |_| Err("no such thing".into()))),
            unit("c", &[], |f| f.did("c")),
        ]);
        assert_eq!(did, ["a"]);
        assert_eq!(record.units, [("a", State::Started), ("b", State::Failed("no such thing".into()))]);
        assert!(!record.finished);
        assert_eq!(record.stopped.as_deref(), Some("no such thing"));
        assert_eq!(lines, ["unit b: failed (no such thing)", "start-up stopped: 1 started, 1 failed, 0 skipped"]);
    }

    #[test]
    fn an_essential_unit_that_is_skipped_stops_the_start_too() {
        let (record, did, lines) = started(&[
            unit("a", &[], |_| Err("no such thing".into())),
            essential(unit("b", &["a"], |f| f.did("b"))),
            unit("c", &[], |f| f.did("c")),
        ]);
        assert!(did.is_empty() && !record.finished);
        assert_eq!(record.stopped.as_deref(), Some("b needs a, which did not start"));
        assert_eq!(lines, ["unit a: failed (no such thing)", "start-up stopped: 0 started, 1 failed, 1 skipped"]);
    }

    #[test]
    fn a_start_where_all_succeed_is_finished_and_says_one_line() {
        let (record, did, lines) = started(&[
            essential(unit("a", &[], |f| f.did("a"))),
            unit("b", &["a"], |f| f.did("b")),
            unit("c", &[], |f| f.did("c")),
        ]);
        assert_eq!(did, ["a", "b", "c"]);
        assert!(record.finished && record.stopped.is_none());
        assert_eq!(lines, ["start-up finished: 3 started, 0 failed, 0 skipped"]);
    }

    #[test]
    fn a_panic_in_a_unit_leaves_run_and_nothing_comes_after_it() {
        let fake = Fake::default();
        let units = [
            unit("a", &[], |f| f.did("a")),
            unit("b", &[], |_| panic!("on purpose")),
            unit("c", &[], |f| f.did("c")),
        ];
        let mut lines = Vec::new();
        let ended = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&units, &fake, &mut |line| lines.push(line))));
        assert!(ended.is_err() && lines.is_empty());
        assert_eq!(fake.0.into_inner(), ["a"]);
    }
}
