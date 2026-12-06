// The permission requests that wait for the user, oldest first: the rules, and
// nothing else.
//
// This file is pure and must stay so: no window, no task, no file and no clock.
// How long a request lives is its connection's business.
// tests/kernel-requests.test.mjs reads it.
//
// It holds what pipe.rs and decisions.rs decide, and decides nothing. Nothing
// of content is kept: no tool name, command, path, question or tool input,
// except a hash of the tool's name and of its input (decisions.rs, `Matcher`).
//
// Each acknowledged request has one place (decisions.rs, `Place`): the surface
// that draws and answers it. It is given at the acknowledgement and changes once
// at most, from the window to the island, never back.

use super::decisions::{Ending, Matcher, Place};
use super::request_face::is_public_id;
use super::sessions::{Changed, Key, MAX_WAITING};

/// Held, listed or not. So the sessions that wait always fit in the table's list.
pub const MAX_REQUESTS: usize = MAX_WAITING;
/// Past this many held, the newest goes to its terminal: the island's card stack
/// and the Mac's bound. `MAX_REQUESTS` only bounds memory.
pub const MAX_ASKED: usize = 5;
const MAX_ID: usize = 40;

const COMMANDS: [&str; 5] = ["Bash", "PowerShell", "run_command", "run_shell_command", "shell"];
const EDITS: [&str; 7] = ["Edit", "MultiEdit", "Write", "NotebookEdit", "apply_patch", "write_file", "replace"];
const QUESTION: &str = "AskUserQuestion";

/// The relay's id of a request, as pipe.rs made it. A theme is never told it.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct RequestId(String);

impl RequestId {
    /// 1 to 40 characters, each `a-z`, `0-9`, `-` or `_`.
    pub fn new(id: &str) -> Option<RequestId> {
        let allowed = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'-' | b'_');
        let short = !id.is_empty() && id.len() <= MAX_ID;
        (short && id.bytes().all(allowed)).then(|| RequestId(id.to_string()))
    }

    /// For pipe.rs only: nothing else is told it.
    pub(super) fn as_str(&self) -> &str {
        &self.0
    }
}

/// What a request asks for, as much of it as is kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Command,
    Edit,
    Question,
    Other,
}

impl Kind {
    /// A name that is not known, however long, is `Other`.
    pub fn of_tool(tool: &str) -> Kind {
        if COMMANDS.contains(&tool) {
            Kind::Command
        } else if EDITS.contains(&tool) {
            Kind::Edit
        } else if tool == QUESTION {
            Kind::Question
        } else {
            Kind::Other
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Arrival {
    id: RequestId,
    key: Key,
    kind: Kind,
    matcher: Matcher,
}

impl Arrival {
    pub fn new(id: RequestId, key: Key, kind: Kind, matcher: Matcher) -> Arrival {
        Arrival { id, key, kind, matcher }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Arrived(Arrival),
    /// A human can act on it, in that place.
    Acked(RequestId, Place),
    /// The window failed it: the island's card takes it, once.
    ToIsland(RequestId),
    /// Its connection ended, however it did.
    Left(RequestId),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Unacked,
    Listed,
    /// Still listed until its connection ends, and declined: never again.
    Withdrawn,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    id: RequestId,
    /// The number a theme is told instead of the id.
    public: u64,
    key: Key,
    kind: Kind,
    matcher: Matcher,
    phase: Phase,
    /// None until it is acknowledged.
    place: Option<Place>,
    /// The revision of the list at which it was listed.
    listed_at: u64,
}

impl Request {
    /// `r-<n>`. Only the request window answers with it.
    pub fn public_id(&self) -> String {
        format!("r-{}", self.public)
    }

    pub(super) fn relay_id(&self) -> &RequestId {
        &self.id
    }

    pub fn key(&self) -> &Key {
        &self.key
    }

    pub fn kind(&self) -> Kind {
        self.kind
    }

    /// Who draws and answers it; nobody before it is acknowledged.
    pub fn place(&self) -> Option<Place> {
        self.place
    }

    fn is_for_window(&self) -> bool {
        self.is_listed() && self.place == Some(Place::Window)
    }

    fn is_listed(&self) -> bool {
        match self.phase {
            Phase::Unacked => false,
            Phase::Listed | Phase::Withdrawn => true,
        }
    }

    /// Listed, and not withdrawn already.
    fn is_open(&self) -> bool {
        match self.phase {
            Phase::Listed => true,
            Phase::Unacked | Phase::Withdrawn => false,
        }
    }
}

/// `Changed` here means the list a theme sees.
#[derive(Debug, Default)]
pub struct Queue {
    /// In the order they arrived.
    held: Vec<Request>,
    revision: u64,
    arrivals: u64,
}

impl Queue {
    /// Those the island has taken, the oldest arrival first.
    pub fn listed(&self) -> impl Iterator<Item = &Request> {
        self.held.iter().filter(|request| request.is_listed())
    }

    /// Those given to the request window, the oldest arrival first.
    pub fn for_window(&self) -> impl Iterator<Item = &Request> {
        self.held.iter().filter(|request| request.is_for_window())
    }

    /// The window's request of that public id, which is written one way.
    pub fn find_public(&self, public: &str) -> Option<&Request> {
        let n: u64 = public.strip_prefix("r-").filter(|_| is_public_id(public))?.parse().ok()?;
        self.for_window().find(|request| request.public == n)
    }

    /// The listed request of that relay's id.
    pub fn find(&self, id: &RequestId) -> Option<&Request> {
        self.listed().find(|request| request.id == *id)
    }

    /// The public id of a request held, listed or not.
    pub fn public_of(&self, id: &RequestId) -> Option<String> {
        self.held.iter().find(|request| request.id == *id).map(Request::public_id)
    }

    /// The window's requests that a page which drew `revision` has shown.
    pub fn shown_at(&self, revision: u64) -> Vec<RequestId> {
        self.for_window().filter(|request| request.listed_at <= revision).map(|request| request.id.clone()).collect()
    }

    /// The sessions of the list, each once, in its order.
    pub fn waiting_sessions(&self) -> Vec<Key> {
        let mut keys: Vec<Key> = Vec::new();
        for request in self.listed() {
            if !keys.contains(&request.key) {
                keys.push(request.key.clone());
            }
        }
        keys
    }

    /// Rises by one on each change of the list.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// How many are held, listed or not.
    pub fn held(&self) -> usize {
        self.held.len()
    }

    /// The open requests of `key` that `ending` makes moot, each given once: they
    /// stay listed until they leave. The list does not change.
    pub fn withdraw_moot(&mut self, key: &Key, ending: &Ending) -> Vec<RequestId> {
        self.withdraw(|request| request.key == *key && ending.matches(&request.matcher))
    }

    /// Every open request that only the island's card holds, each given once.
    pub fn withdraw_island(&mut self) -> Vec<RequestId> {
        self.withdraw(|request| request.place == Some(Place::Island))
    }

    fn withdraw(&mut self, chosen: impl Fn(&Request) -> bool) -> Vec<RequestId> {
        let mut ids = Vec::new();
        for request in self.held.iter_mut().filter(|request| request.is_open() && chosen(request)) {
            request.phase = Phase::Withdrawn;
            ids.push(request.id.clone());
        }
        ids
    }

    pub fn apply(&mut self, event: Event) -> Changed {
        let changed = match event {
            Event::Arrived(arrival) => self.arrived(arrival),
            Event::Acked(id, place) => self.acked(&id, place),
            Event::ToIsland(id) => self.hand_to_island(&id),
            Event::Left(id) => self.left(&id),
        };
        match changed {
            Changed::Yes => self.revision = self.revision.saturating_add(1),
            Changed::No => (),
        }
        changed
    }

    /// In a full queue the newest is not held; of two with one id the first wins.
    fn arrived(&mut self, arrival: Arrival) -> Changed {
        let Arrival { id, key, kind, matcher } = arrival;
        if self.held.len() < MAX_REQUESTS && self.held.iter().all(|request| request.id != id) {
            self.arrivals = self.arrivals.saturating_add(1);
            self.held.push(Request { id, public: self.arrivals, key, kind, matcher, phase: Phase::Unacked, place: None, listed_at: 0 });
        }
        Changed::No
    }

    /// Its place is given here, once.
    fn acked(&mut self, id: &RequestId, place: Place) -> Changed {
        let listed_at = self.revision.saturating_add(1);
        let Some(request) = self.held.iter_mut().find(|request| request.id == *id) else { return Changed::No };
        match request.phase {
            Phase::Unacked => {
                request.phase = Phase::Listed;
                request.place = Some(place);
                request.listed_at = listed_at;
                Changed::Yes
            }
            Phase::Listed | Phase::Withdrawn => Changed::No,
        }
    }

    /// From the window to the island, once; never back, and never for one that
    /// has no place yet. The window's list changes, so the revision rises.
    fn hand_to_island(&mut self, id: &RequestId) -> Changed {
        let Some(request) = self.held.iter_mut().find(|request| request.id == *id && request.is_listed()) else {
            return Changed::No;
        };
        match request.place {
            Some(Place::Window) => {
                request.place = Some(Place::Island);
                Changed::Yes
            }
            Some(Place::Island) | None => Changed::No,
        }
    }

    fn left(&mut self, id: &RequestId) -> Changed {
        let mut changed = Changed::No;
        self.held.retain(|request| {
            let stays = request.id != *id;
            if !stays && request.is_listed() {
                changed = Changed::Yes;
            }
            stays
        });
        changed
    }
}

#[cfg(test)]
mod tests {
    use super::super::decisions::made_up;
    use super::super::sessions::{Agent, SessionId};
    use super::*;

    fn id(n: usize) -> Option<RequestId> {
        RequestId::new(&format!("1-{n}"))
    }

    /// The request `n` of that session arrives.
    fn arrive(queue: &mut Queue, n: usize, session: &str) -> Option<Changed> {
        arrive_as(queue, n, session, Kind::Command)
    }

    fn arrive_as(queue: &mut Queue, n: usize, session: &str, kind: Kind) -> Option<Changed> {
        let key = Key::new(Agent::ClaudeCode, SessionId::new(session)?);
        let matcher = made_up::matcher("Bash", &n.to_string());
        Some(queue.apply(Event::Arrived(Arrival::new(id(n)?, key, kind, matcher))))
    }

    fn ack(queue: &mut Queue, n: usize) -> Option<Changed> {
        ack_in(queue, n, Place::Island)
    }

    fn ack_in(queue: &mut Queue, n: usize, place: Place) -> Option<Changed> {
        Some(queue.apply(Event::Acked(id(n)?, place)))
    }

    fn to_island(queue: &mut Queue, n: usize) -> Option<Changed> {
        Some(queue.apply(Event::ToIsland(id(n)?)))
    }

    fn place(queue: &Queue, n: usize) -> Option<Place> {
        queue.held.iter().find(|request| Some(&request.id) == id(n).as_ref()).and_then(Request::place)
    }

    /// The window's list, by public id.
    fn window(queue: &Queue) -> Vec<String> {
        queue.for_window().map(Request::public_id).collect()
    }

    fn leave(queue: &mut Queue, n: usize) -> Option<Changed> {
        Some(queue.apply(Event::Left(id(n)?)))
    }

    const YES: Option<Changed> = Some(Changed::Yes);
    const NO: Option<Changed> = Some(Changed::No);

    /// The list, by public id.
    fn list(queue: &Queue) -> Vec<String> {
        queue.listed().map(Request::public_id).collect()
    }

    /// Held, listed and revision.
    fn counts(queue: &Queue) -> (usize, usize, u64) {
        (queue.held(), queue.listed().count(), queue.revision())
    }

    fn first(queue: &Queue) -> Option<(String, Kind, String)> {
        queue.listed().next().map(|request| (request.key().id(), request.kind(), request.public_id()))
    }

    #[test]
    fn a_request_is_listed_once_the_island_has_it() {
        let mut queue = Queue::default();
        assert_eq!(arrive(&mut queue, 1, "s"), NO);
        assert_eq!(counts(&queue), (1, 0, 0));
        assert_eq!(ack(&mut queue, 1), YES);
        assert_eq!(counts(&queue), (1, 1, 1));
        assert_eq!(ack(&mut queue, 1), NO);
        assert_eq!(counts(&queue), (1, 1, 1));
    }

    #[test]
    fn what_is_said_of_an_unknown_request_is_nothing() {
        let mut queue = Queue::default();
        assert_eq!((ack(&mut queue, 1), leave(&mut queue, 1)), (NO, NO));
        assert_eq!(counts(&queue), (0, 0, 0));
        assert_eq!(arrive(&mut queue, 2, "s"), NO);
        assert_eq!(ack(&mut queue, 2), YES);
        assert_eq!((ack(&mut queue, 1), leave(&mut queue, 1)), (NO, NO));
        assert_eq!(counts(&queue), (1, 1, 1));
    }

    #[test]
    fn a_request_leaves_from_either_phase() {
        let mut queue = Queue::default();
        assert_eq!(arrive(&mut queue, 1, "s"), NO);
        assert_eq!(leave(&mut queue, 1), NO);
        assert_eq!(counts(&queue), (0, 0, 0));
        assert_eq!(ack(&mut queue, 1), NO, "an ack that comes too late");

        assert_eq!(arrive(&mut queue, 2, "s"), NO);
        assert_eq!(ack(&mut queue, 2), YES);
        assert_eq!(leave(&mut queue, 2), YES);
        assert_eq!(counts(&queue), (0, 0, 2));
        assert_eq!(leave(&mut queue, 2), NO);
        assert_eq!(counts(&queue), (0, 0, 2));
    }

    #[test]
    fn of_two_with_one_id_the_first_wins() {
        let mut queue = Queue::default();
        assert_eq!(arrive(&mut queue, 1, "s"), NO);
        assert_eq!(arrive_as(&mut queue, 1, "t", Kind::Edit), NO);
        assert_eq!(ack(&mut queue, 1), YES);
        assert_eq!(arrive_as(&mut queue, 1, "t", Kind::Edit), NO);
        assert_eq!(counts(&queue), (1, 1, 1));
        assert_eq!(first(&queue), Some(("claude-code:s".into(), Kind::Command, "r-1".into())));

        assert_eq!(leave(&mut queue, 1), YES);
        assert_eq!(arrive_as(&mut queue, 1, "t", Kind::Edit), NO);
        assert_eq!(ack(&mut queue, 1), YES);
        assert_eq!(first(&queue), Some(("claude-code:t".into(), Kind::Edit, "r-2".into())));
    }

    #[test]
    fn the_order_is_the_arrival_order() {
        let mut queue = Queue::default();
        for n in 1..=5 {
            assert_eq!(arrive(&mut queue, n, "s"), NO);
        }
        for n in [4, 1, 5, 3, 2] {
            assert_eq!(ack(&mut queue, n), YES);
        }
        assert_eq!(list(&queue), ["r-1", "r-2", "r-3", "r-4", "r-5"]);
        assert_eq!(leave(&mut queue, 1), YES);
        assert_eq!(list(&queue), ["r-2", "r-3", "r-4", "r-5"]);
        assert_eq!(leave(&mut queue, 5), YES);
        assert_eq!(list(&queue), ["r-2", "r-3", "r-4"]);
        assert_eq!(leave(&mut queue, 3), YES);
        assert_eq!(list(&queue), ["r-2", "r-4"]);
        assert_eq!(arrive(&mut queue, 6, "s"), NO);
        assert_eq!(ack(&mut queue, 6), YES);
        assert_eq!(list(&queue), ["r-2", "r-4", "r-6"], "a number is never used again");
        assert_eq!(queue.revision(), 9);
    }

    #[test]
    fn a_full_queue_does_not_hold_the_newest() {
        let mut queue = Queue::default();
        for n in 1..=MAX_REQUESTS {
            assert_eq!(arrive(&mut queue, n, "s"), NO);
            assert_eq!(ack(&mut queue, n), YES);
        }
        let before = (list(&queue), queue.revision());
        assert_eq!(before.0.len(), 16);
        assert_eq!(arrive(&mut queue, 17, "s"), NO);
        assert_eq!((ack(&mut queue, 17), leave(&mut queue, 17)), (NO, NO));
        assert_eq!((list(&queue), queue.revision()), before);
        assert_eq!(queue.held(), 16);

        assert_eq!(leave(&mut queue, 3), YES);
        assert_eq!(arrive(&mut queue, 18, "s"), NO);
        assert_eq!(ack(&mut queue, 18), YES);
        assert_eq!(queue.held(), 16);
        assert_eq!(list(&queue).last().map(String::as_str), Some("r-17"));
    }

    #[test]
    fn a_request_id_is_short_and_plain() {
        for bad in ["", "a b", "A", "1-A", "a:b", "é"] {
            assert_eq!(RequestId::new(bad), None, "{bad}");
        }
        assert_eq!(RequestId::new(&"a".repeat(41)), None);
        assert!(RequestId::new(&"a".repeat(40)).is_some());
        assert!(RequestId::new("abcdefghijklmnopqrstuvwxyz0123456789-_").is_some());
    }

    #[test]
    fn a_tool_is_one_of_four_kinds() {
        for name in ["Bash", "PowerShell", "run_command", "run_shell_command", "shell"] {
            assert_eq!(Kind::of_tool(name), Kind::Command, "{name}");
        }
        for name in ["Edit", "MultiEdit", "Write", "NotebookEdit", "apply_patch", "write_file", "replace"] {
            assert_eq!(Kind::of_tool(name), Kind::Edit, "{name}");
        }
        assert_eq!(Kind::of_tool("AskUserQuestion"), Kind::Question);
        let long = "x".repeat(41);
        for name in ["bash", "POWERSHELL", "edit", "askuserquestion", "", "Ba sh", "Bash ", "Read", long.as_str()] {
            assert_eq!(Kind::of_tool(name), Kind::Other, "{name}");
        }
    }

    #[test]
    fn a_session_waits_while_one_of_its_requests_does() {
        let waiting = |queue: &Queue| queue.waiting_sessions().iter().map(Key::id).collect::<Vec<_>>();
        let mut queue = Queue::default();
        assert!(waiting(&queue).is_empty());
        assert_eq!(arrive(&mut queue, 1, "s"), NO);
        assert!(waiting(&queue).is_empty(), "not listed yet");
        assert_eq!(ack(&mut queue, 1), YES);
        assert_eq!(waiting(&queue), ["claude-code:s"]);
        assert_eq!((arrive(&mut queue, 2, "s"), ack(&mut queue, 2)), (NO, YES));
        assert_eq!(waiting(&queue), ["claude-code:s"]);
        assert_eq!((arrive(&mut queue, 3, "t"), ack(&mut queue, 3)), (NO, YES));
        assert_eq!(waiting(&queue), ["claude-code:s", "claude-code:t"]);
        assert_eq!(leave(&mut queue, 1), YES);
        assert_eq!(waiting(&queue), ["claude-code:s", "claude-code:t"]);
        assert_eq!(leave(&mut queue, 2), YES);
        assert_eq!(waiting(&queue), ["claude-code:t"]);
        assert_eq!(leave(&mut queue, 3), YES);
        assert!(waiting(&queue).is_empty());
    }

    #[test]
    fn a_listed_request_is_found_by_its_public_id() {
        let found = |queue: &Queue, public: &str| queue.find_public(public).map(|request| request.relay_id().clone());
        let mut queue = Queue::default();
        for n in 1..=12 {
            assert_eq!(arrive(&mut queue, n, "s"), NO);
            assert_eq!(found(&queue, &format!("r-{n}")), None, "not listed yet");
            assert_eq!(ack_in(&mut queue, n, Place::Window), YES);
            assert_eq!(found(&queue, &format!("r-{n}")), id(n));
        }
        assert_eq!(found(&queue, "r-12").as_ref().map(RequestId::as_str), Some("1-12"));
        for bad in ["", "r-", "r-0", "r-01", "r-012", "r-1 ", "R-1", "r-+1", "1", "1-12", "r-1-12", "r-13", "r-99999999999999999999"] {
            assert_eq!(found(&queue, bad), None, "{bad}");
        }
        assert_eq!(leave(&mut queue, 1), YES);
        assert_eq!(found(&queue, "r-1"), None, "it left");
        assert_eq!(found(&queue, "r-2"), id(2));
        // Only the window's are found by it.
        assert_eq!(to_island(&mut queue, 2), YES);
        assert_eq!(found(&queue, "r-2"), None, "the island's now");
        assert_eq!((arrive(&mut queue, 13, "s"), ack(&mut queue, 13)), (NO, YES));
        assert_eq!(found(&queue, "r-13"), None);
        let thirteen = id(13).unwrap_or_else(|| unreachable!());
        assert_eq!(queue.find(&thirteen).map(Request::public_id).as_deref(), Some("r-13"));
        assert_eq!(arrive(&mut queue, 14, "s"), NO);
        let fourteen = id(14).unwrap_or_else(|| unreachable!());
        assert!(queue.find(&fourteen).is_none(), "not listed yet");
        assert_eq!(queue.public_of(&fourteen).as_deref(), Some("r-14"), "but numbered");
    }

    #[test]
    fn a_place_is_given_at_the_acknowledgement_and_goes_to_the_island_once() {
        let mut queue = Queue::default();
        assert_eq!(arrive(&mut queue, 1, "s"), NO);
        assert_eq!(place(&queue, 1), None, "no place before the acknowledgement");
        assert_eq!(to_island(&mut queue, 1), NO, "nothing to give before it");
        assert_eq!(place(&queue, 1), None);
        assert_eq!(ack_in(&mut queue, 1, Place::Window), YES);
        assert_eq!(place(&queue, 1), Some(Place::Window));
        assert_eq!(ack_in(&mut queue, 1, Place::Island), NO, "one acknowledgement");
        assert_eq!(place(&queue, 1), Some(Place::Window));
        assert_eq!(to_island(&mut queue, 1), YES);
        assert_eq!(place(&queue, 1), Some(Place::Island));
        assert_eq!(to_island(&mut queue, 1), NO, "once");
        // Never back: no event gives it to the window again.
        assert_eq!(ack_in(&mut queue, 1, Place::Window), NO);
        assert_eq!(place(&queue, 1), Some(Place::Island));
        assert_eq!(queue.revision(), 2);
        // An island request is never given to the island again.
        assert_eq!((arrive(&mut queue, 2, "s"), ack(&mut queue, 2)), (NO, YES));
        assert_eq!(to_island(&mut queue, 2), NO);
        assert_eq!(to_island(&mut queue, 9), NO, "unknown");
    }

    #[test]
    fn the_window_lists_only_what_was_given_to_it() {
        let mut queue = Queue::default();
        for n in 1..=4 {
            assert_eq!(arrive(&mut queue, n, "s"), NO);
        }
        assert!(window(&queue).is_empty(), "nothing has a place yet");
        assert_eq!(ack_in(&mut queue, 1, Place::Window), YES);
        assert_eq!(ack(&mut queue, 2), YES);
        assert_eq!(ack_in(&mut queue, 3, Place::Window), YES);
        assert_eq!(window(&queue), ["r-1", "r-3"]);
        assert_eq!(list(&queue), ["r-1", "r-2", "r-3"], "a theme sees them all");
        assert_eq!(to_island(&mut queue, 1), YES);
        assert_eq!(window(&queue), ["r-3"]);
        assert_eq!(list(&queue), ["r-1", "r-2", "r-3"]);
        assert_eq!(leave(&mut queue, 3), YES);
        assert!(window(&queue).is_empty());
    }

    #[test]
    fn a_pull_shows_what_was_listed_at_or_before_its_revision() {
        let mut queue = Queue::default();
        for n in 1..=3 {
            assert_eq!(arrive(&mut queue, n, "s"), NO);
        }
        assert_eq!(ack_in(&mut queue, 1, Place::Window), YES);
        assert_eq!(ack(&mut queue, 2), YES);
        assert_eq!(ack_in(&mut queue, 3, Place::Window), YES);
        let shown = |queue: &Queue, revision| queue.shown_at(revision).iter().map(|id| id.as_str().to_string()).collect::<Vec<_>>();
        assert!(shown(&queue, 0).is_empty());
        assert_eq!(shown(&queue, 1), ["1-1"]);
        assert_eq!(shown(&queue, 2), ["1-1"], "the island's is never the window's");
        assert_eq!(shown(&queue, 3), ["1-1", "1-3"]);
        assert_eq!(to_island(&mut queue, 1), YES);
        assert_eq!(shown(&queue, 9), ["1-3"]);
    }

    #[test]
    fn a_page_load_withdraws_the_islands_requests_only() {
        let mut queue = Queue::default();
        for n in 1..=3 {
            assert_eq!(arrive(&mut queue, n, "s"), NO);
        }
        assert_eq!((ack_in(&mut queue, 1, Place::Window), ack(&mut queue, 2)), (YES, YES));
        assert_eq!(queue.withdraw_island(), id(2).into_iter().collect::<Vec<_>>(), "3 has no place");
        assert!(queue.withdraw_island().is_empty(), "once");
        assert_eq!(to_island(&mut queue, 1), YES);
        assert_eq!(queue.withdraw_island(), id(1).into_iter().collect::<Vec<_>>());
    }

    #[test]
    fn a_request_holds_its_ids_its_session_and_its_kind() {
        let mut queue = Queue::default();
        assert_eq!(arrive_as(&mut queue, 1, "s", Kind::of_tool("MARKER")), NO);
        let held = format!("{queue:?}");
        assert!(held.contains("1-1") && held.contains("Other"));
        assert!(!held.contains("MARKER"), "{held}");
    }

    /// Its place and the revision it was listed at are numbers and words.
    #[test]
    fn a_placed_request_holds_no_text_either() {
        let mut queue = Queue::default();
        assert_eq!(arrive_as(&mut queue, 1, "s", Kind::of_tool("MARKER")), NO);
        assert_eq!(ack_in(&mut queue, 1, Place::Window), YES);
        let held = format!("{queue:?}");
        assert!(held.contains("Window") && !held.contains("MARKER"), "{held}");
    }

    #[test]
    fn a_request_holds_a_matcher_and_no_text() {
        let mut queue = Queue::default();
        let key = Key::new(Agent::ClaudeCode, SessionId::new("s").unwrap_or_else(|| unreachable!()));
        let matcher = made_up::matcher("MARKER", "C:\\MARKER");
        let arrival = Arrival::new(RequestId::new("1-1").unwrap_or_else(|| unreachable!()), key, Kind::Other, matcher);
        assert_eq!(queue.apply(Event::Arrived(arrival)), Changed::No);
        let held = format!("{queue:?}");
        assert!(held.contains("matcher") && !held.contains("MARKER"), "{held}");
    }

    #[test]
    fn the_bound_of_the_asked_is_below_the_queues() {
        assert_eq!(MAX_ASKED, 5);
        const { assert!(MAX_ASKED < MAX_REQUESTS) };
    }

    fn key(session: &str) -> Key {
        Key::new(Agent::ClaudeCode, SessionId::new(session).unwrap_or_else(|| unreachable!()))
    }

    #[test]
    fn a_moot_request_is_withdrawn_once_and_stays_listed_until_it_leaves() {
        let mut queue = Queue::default();
        let stop = made_up::ending("Stop", "", "").unwrap_or_else(|| unreachable!());
        for (n, session) in [(1, "s"), (2, "t"), (3, "s")] {
            assert_eq!(arrive(&mut queue, n, session), NO);
        }
        assert_eq!((ack(&mut queue, 1), ack(&mut queue, 2)), (YES, YES));
        let before = (list(&queue), queue.revision());
        assert_eq!(queue.withdraw_moot(&key("s"), &stop), id(1).into_iter().collect::<Vec<_>>(), "3 is not listed");
        assert!(queue.withdraw_moot(&key("s"), &stop).is_empty(), "never twice");
        assert_eq!((list(&queue), queue.revision()), before);
        assert_eq!(ack(&mut queue, 1), NO);
        assert_eq!(leave(&mut queue, 1), YES);
        assert_eq!(queue.withdraw_island(), id(2).into_iter().collect::<Vec<_>>());
        assert!(queue.withdraw_island().is_empty());
    }

    #[test]
    fn a_tool_result_withdraws_only_its_own_request() {
        let mut queue = Queue::default();
        for n in 1..=2 {
            assert_eq!((arrive(&mut queue, n, "s"), ack(&mut queue, n)), (NO, YES));
        }
        let ran = |n: usize| made_up::ending("PostToolUse", "Bash", &n.to_string()).unwrap_or_else(|| unreachable!());
        assert!(queue.withdraw_moot(&key("t"), &ran(2)).is_empty(), "another session");
        assert_eq!(queue.withdraw_moot(&key("s"), &ran(2)), id(2).into_iter().collect::<Vec<_>>());
        assert!(queue.withdraw_moot(&key("s"), &ran(3)).is_empty());
    }
}
