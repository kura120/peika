// The agent sessions that are running, one row each: the rules, and nothing else.
//
// This file is pure and must stay so: no window, no task, no file and no clock.
// The time is given with each call. tests/kernel-sessions.test.mjs reads it.
//
// Nothing of content is kept: no prompt, command, path, message, tool input or
// output, and of a folder only its last component. Everything is bounded.

use serde::Serialize;

const MAX_ROWS: usize = 64;
const MAX_ENDS: usize = 64;
const MAX_TAG: usize = 24;
const MAX_SESSION_ID: usize = 128;
const MAX_TITLE: usize = 48;
const MAX_DETAIL: usize = 40;
/// The sessions with a request waiting that are kept.
pub const MAX_WAITING: usize = 16;
/// A session not heard for this long is forgotten (`MAX_SILENCE_MS` of the island).
const MAX_SILENCE: u64 = 12 * 60 * 60 * 1000;
/// How long an end is remembered: a late event cannot bring the session back.
const END_GRACE: u64 = 60 * 1000;

const CLAUDE_CODE: &str = "claude-code";

/// Milliseconds since 1970, as the caller's clock says.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Millis(u64);

impl Millis {
    pub fn new(since_1970: u64) -> Millis {
        Millis(since_1970)
    }

    /// From `earlier` to this; 0 when the clock went back.
    pub fn since(self, earlier: Millis) -> u64 {
        self.0.saturating_sub(earlier.0)
    }

    fn plus(self, millis: u64) -> Millis {
        Millis(self.0.saturating_add(millis))
    }
}

/// The name an agent's relay gives itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tag(String);

impl Tag {
    /// 1 to 24 characters, each `a-z`, `0-9` or `-`. Claude Code's own names are
    /// not a tag: nothing else can pass for it.
    pub fn new(tag: &str) -> Option<Tag> {
        let allowed = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-';
        let short = !tag.is_empty() && tag.len() <= MAX_TAG;
        let reserved = tag == "claude" || tag == CLAUDE_CODE;
        (short && !reserved && tag.bytes().all(allowed)).then(|| Tag(tag.to_string()))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Agent {
    ClaudeCode,
    Tagged(Tag),
}

impl Agent {
    /// The agent of a `peika_agent` field: Claude Code when it is absent or no tag.
    pub fn of(tag: Option<&str>) -> Agent {
        tag.and_then(Tag::new).map_or(Agent::ClaudeCode, Agent::Tagged)
    }

    pub fn id(&self) -> &str {
        match self {
            Agent::ClaudeCode => CLAUDE_CODE,
            Agent::Tagged(Tag(tag)) => tag,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionId(String);

impl SessionId {
    /// 1 to 128 visible ASCII characters, and not `unknown`.
    pub fn new(id: &str) -> Option<SessionId> {
        let short = !id.is_empty() && id.len() <= MAX_SESSION_ID;
        (short && id != "unknown" && id.bytes().all(|c| c.is_ascii_graphic())).then(|| SessionId(id.to_string()))
    }
}

/// The same session id under two agents is two sessions.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Key {
    agent: Agent,
    session: SessionId,
}

impl Key {
    pub fn new(agent: Agent, session: SessionId) -> Key {
        Key { agent, session }
    }

    pub fn agent(&self) -> &Agent {
        &self.agent
    }

    /// `<agent>:<session>`. An agent's id has no `:`, so the first one splits it.
    pub fn id(&self) -> String {
        format!("{}:{}", self.agent.id(), self.session.0)
    }
}

/// The last component of the agent's folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Title(String);

impl Title {
    /// Nothing when the folder has no component.
    pub fn of_folder(folder: &str) -> Option<Title> {
        let separators = ['/', '\\'];
        let last = folder.trim_end_matches(separators).rsplit(separators).next().unwrap_or_default();
        let name: String = last.chars().filter(|c| !c.is_control()).take(MAX_TITLE).collect();
        (!name.is_empty()).then_some(Title(name))
    }
}

/// The name of the tool at work.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Detail(String);

impl Detail {
    /// At most 40 characters of `A-Za-z0-9_.:-`.
    pub fn of_tool(tool: &str) -> Option<Detail> {
        let allowed = |c: u8| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b':' | b'-');
        let short = !tool.is_empty() && tool.len() <= MAX_DETAIL;
        (short && tool.bytes().all(allowed)).then(|| Detail(tool.to_string()))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum State {
    Idle,
    Working,
    NeedsYou,
    Done,
    Failed,
}

/// What was heard of a session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum What {
    Started,
    Prompted,
    ToolBegan(Option<Detail>),
    ToolEnded,
    ToolFailed,
    Asked,
    /// Heard, with nothing to change.
    Noted,
    Stopped,
    StoppedWithError,
    Interrupted,
    Ended,
}

impl What {
    /// A new turn, or a session that starts again: it is no late event.
    fn begins(&self) -> bool {
        match self {
            What::Started | What::Prompted => true,
            What::ToolBegan(_)
            | What::ToolEnded
            | What::ToolFailed
            | What::Asked
            | What::Noted
            | What::Stopped
            | What::StoppedWithError
            | What::Interrupted
            | What::Ended => false,
        }
    }

    /// The state and detail of a session not known before; nothing at its end.
    fn first(self) -> Option<(State, Option<Detail>)> {
        match self {
            What::Started | What::Noted | What::Interrupted => Some((State::Idle, None)),
            What::Prompted | What::ToolEnded | What::ToolFailed => Some((State::Working, None)),
            What::ToolBegan(detail) => Some((State::Working, detail)),
            What::Asked => Some((State::NeedsYou, None)),
            What::Stopped => Some((State::Done, None)),
            What::StoppedWithError => Some((State::Failed, None)),
            What::Ended => None,
        }
    }

    /// The state and detail of a known session; nothing at its end.
    fn next(self, state: State, detail: Option<Detail>) -> Option<(State, Option<Detail>)> {
        match self {
            What::Started | What::Interrupted => Some((State::Idle, None)),
            What::Prompted => Some((State::Working, None)),
            What::ToolBegan(detail) => Some((State::Working, detail)),
            // A late event does not open a finished turn again.
            What::ToolEnded | What::ToolFailed => match state {
                State::Idle | State::Working | State::NeedsYou => Some((State::Working, detail)),
                State::Done | State::Failed => Some((state, detail)),
            },
            What::Asked => match state {
                State::Idle | State::Working | State::NeedsYou => Some((State::NeedsYou, None)),
                State::Done | State::Failed => Some((state, detail)),
            },
            What::Noted => Some((state, detail)),
            What::Stopped => Some((State::Done, None)),
            What::StoppedWithError => Some((State::Failed, None)),
            What::Ended => None,
        }
    }
}

/// One event, as the table takes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Heard {
    agent: Agent,
    session: Option<SessionId>,
    title: Option<Title>,
    what: What,
}

impl Heard {
    pub fn new(agent: Agent, session: Option<SessionId>, title: Option<Title>, what: What) -> Heard {
        Heard { agent, session, title, what }
    }
}

/// Whether a row as a theme sees it changed. When it was heard is not part of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[must_use]
pub enum Changed {
    Yes,
    No,
}

impl Changed {
    fn when(changed: bool) -> Changed {
        if changed {
            Changed::Yes
        } else {
            Changed::No
        }
    }

    fn or(self, other: Changed) -> Changed {
        match self {
            Changed::Yes => Changed::Yes,
            Changed::No => other,
        }
    }
}

#[derive(Debug)]
pub struct Row {
    key: Key,
    title: Option<Title>,
    /// As the events left it, like the detail: what is shown while a request
    /// waits is kept apart.
    state: State,
    detail: Option<Detail>,
    /// A request of it waits for the user.
    waits: bool,
    heard: Millis,
    /// The order of first appearance.
    born: u64,
}

impl Row {
    pub fn id(&self) -> String {
        self.key.id()
    }

    pub fn agent(&self) -> &Agent {
        &self.key.agent
    }

    /// Empty when no folder was given.
    pub fn title(&self) -> &str {
        self.title.as_ref().map_or("", |Title(title)| title)
    }

    /// While a request of it waits, whatever the events say, it needs the user.
    pub fn state(&self) -> State {
        if self.waits {
            State::NeedsYou
        } else {
            self.state
        }
    }

    /// Of the state its events set: none while a request waits.
    pub fn detail(&self) -> Option<&str> {
        if self.waits {
            return None;
        }
        self.detail.as_ref().map(|Detail(detail)| detail.as_str())
    }
}

#[derive(Debug, Default)]
pub struct Table {
    /// In the order the sessions first appeared.
    rows: Vec<Row>,
    /// The sessions that ended a moment ago, oldest first.
    ends: Vec<(Key, Millis)>,
    revision: u64,
    births: u64,
    /// The sessions with a request waiting, and the revision they were given at.
    waiting: Vec<Key>,
    waiting_at: u64,
}

impl Table {
    /// In the order the sessions first appeared.
    pub fn rows(&self) -> &[Row] {
        &self.rows
    }

    /// Rises by one on each change.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// When the first row will have been silent for too long.
    pub fn next_deadline(&self) -> Option<Millis> {
        self.rows.iter().map(|row| row.heard.plus(MAX_SILENCE)).min()
    }

    /// Forgets the sessions silent for too long, and the ends that are old.
    pub fn sweep(&mut self, now: Millis) -> Changed {
        self.ends.retain(|(_, at)| now.since(*at) <= END_GRACE);
        let before = self.rows.len();
        self.rows.retain(|row| now.since(row.heard) < MAX_SILENCE);
        self.note(Changed::when(self.rows.len() != before))
    }

    pub fn apply(&mut self, heard: Heard, now: Millis) -> Changed {
        let swept = self.sweep(now);
        let taken = self.take(heard, now);
        swept.or(self.note(taken))
    }

    /// The sessions with a request waiting are these. Ignored unless `at` is above
    /// the last one: two calls may cross.
    pub fn set_waiting(&mut self, mut waiting: Vec<Key>, at: u64) -> Changed {
        if at <= self.waiting_at {
            return Changed::No;
        }
        waiting.truncate(MAX_WAITING);
        self.waiting_at = at;
        self.waiting = waiting;
        let mut changed = false;
        for row in &mut self.rows {
            let before = row.state();
            row.waits = self.waiting.contains(&row.key);
            changed |= row.state() != before;
        }
        self.note(Changed::when(changed))
    }

    fn note(&mut self, changed: Changed) -> Changed {
        match changed {
            Changed::Yes => self.revision = self.revision.saturating_add(1),
            Changed::No => (),
        }
        changed
    }

    fn take(&mut self, heard: Heard, now: Millis) -> Changed {
        let Heard { agent, session, title, what } = heard;
        let key = match session {
            Some(session) => Key { agent, session },
            // It does not say which session it is from: the agent's latest.
            None => match self.latest(&agent) {
                Some(key) => key,
                None => return Changed::No,
            },
        };

        if self.ends.iter().any(|(ended, _)| *ended == key) {
            if !what.begins() {
                return Changed::No;
            }
            self.ends.retain(|(ended, _)| *ended != key);
        }

        let Some(row) = self.rows.iter_mut().find(|row| row.key == key) else {
            let Some((state, detail)) = what.first() else {
                self.remember_end(key, now);
                return Changed::No;
            };
            self.add(key, title, state, detail, now);
            return Changed::Yes;
        };
        let Some((state, detail)) = what.next(row.state, row.detail.clone()) else {
            self.rows.retain(|row| row.key != key);
            self.remember_end(key, now);
            return Changed::Yes;
        };
        let title = title.or_else(|| row.title.clone());
        // While a request waits neither the state nor the detail is seen.
        let same = (row.waits || (row.state == state && row.detail == detail)) && row.title == title;
        row.heard = now;
        row.state = state;
        row.detail = detail;
        row.title = title;
        Changed::when(!same)
    }

    /// The session of that agent heard last.
    fn latest(&self, agent: &Agent) -> Option<Key> {
        let of_agent = self.rows.iter().filter(|row| row.key.agent == *agent);
        of_agent.max_by_key(|row| (row.heard, row.born)).map(|row| row.key.clone())
    }

    /// A new row. In a full table it takes the place of the one heard least
    /// recently: a fresh event is proof of life.
    fn add(&mut self, key: Key, title: Option<Title>, state: State, detail: Option<Detail>, now: Millis) {
        if self.rows.len() >= MAX_ROWS {
            if let Some(quietest) = self.rows.iter().min_by_key(|row| (row.heard, row.born)).map(|row| row.born) {
                self.rows.retain(|row| row.born != quietest);
            }
        }
        self.births = self.births.saturating_add(1);
        let waits = self.waiting.contains(&key);
        self.rows.push(Row { key, title, state, detail, waits, heard: now, born: self.births });
    }

    fn remember_end(&mut self, key: Key, now: Millis) {
        if self.ends.len() >= MAX_ENDS {
            self.ends.drain(..1);
        }
        self.ends.push((key, now));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const T: u64 = 1_700_000_000_000;

    fn at(millis: u64) -> Millis {
        Millis::new(T + millis)
    }

    fn from(tag: Option<&str>, session: &str, what: What) -> Heard {
        Heard::new(Agent::of(tag), SessionId::new(session), None, what)
    }

    fn claude(session: &str, what: What) -> Heard {
        from(None, session, what)
    }

    fn tool(name: &str) -> What {
        What::ToolBegan(Detail::of_tool(name))
    }

    /// What a theme would see of it: id, title, state and detail.
    fn seen(table: &Table) -> Vec<(String, &str, State, Option<&str>)> {
        table.rows().iter().map(|row| (row.id(), row.title(), row.state(), row.detail())).collect()
    }

    fn ids(table: &Table) -> Vec<String> {
        table.rows().iter().map(Row::id).collect()
    }

    fn one(table: &Table) -> Option<(State, Option<&str>)> {
        table.rows().first().map(|row| (row.state(), row.detail()))
    }

    /// A table with the session `s` in that state, a detail where it can have one.
    fn in_state(state: State) -> Table {
        let mut table = Table::default();
        let what = match state {
            State::Idle => What::Started,
            State::Working => tool("Bash"),
            State::NeedsYou => What::Asked,
            State::Done => What::Stopped,
            State::Failed => What::StoppedWithError,
        };
        assert_eq!(table.apply(claude("s", what), at(0)), Changed::Yes);
        assert_eq!(table.rows().first().map(Row::state), Some(state));
        table
    }

    const STATES: [State; 5] = [State::Idle, State::Working, State::NeedsYou, State::Done, State::Failed];

    /// `what` for an unknown session, then for a known one in each of `STATES`
    /// (`Working` with the detail `Bash`).
    fn check(what: What, unknown: (State, Option<&str>), known: [(State, Option<&str>); 5]) {
        let mut table = Table::default();
        assert_eq!(table.apply(claude("s", what.clone()), at(1)), Changed::Yes, "{what:?}");
        assert_eq!(one(&table), Some(unknown), "{what:?}");
        assert_eq!(table.revision(), 1);
        for (state, wanted) in STATES.into_iter().zip(known) {
            let mut table = in_state(state);
            let was = (state, table.rows().first().and_then(Row::detail).map(str::to_string));
            let changed = table.apply(claude("s", what.clone()), at(1));
            assert_eq!(one(&table), Some(wanted), "{what:?} in {state:?}");
            let same = was == (wanted.0, wanted.1.map(str::to_string));
            assert_eq!(changed, Changed::when(!same), "{what:?} in {state:?}");
            assert_eq!(table.revision(), if same { 1 } else { 2 });
            assert_eq!(table.next_deadline(), Some(at(1).plus(MAX_SILENCE)), "it was heard");
        }
    }

    #[test]
    fn started() {
        check(What::Started, (State::Idle, None), [(State::Idle, None); 5]);
    }

    #[test]
    fn prompted() {
        check(What::Prompted, (State::Working, None), [(State::Working, None); 5]);
    }

    #[test]
    fn tool_began() {
        check(tool("Read"), (State::Working, Some("Read")), [(State::Working, Some("Read")); 5]);
        check(What::ToolBegan(None), (State::Working, None), [(State::Working, None); 5]);
    }

    /// `state` where it can change, `Done` and `Failed` left as they are.
    fn unless_over(state: State, details: [Option<&'static str>; 3]) -> [(State, Option<&'static str>); 5] {
        let [idle, working, needs_you] = details;
        [(state, idle), (state, working), (state, needs_you), (State::Done, None), (State::Failed, None)]
    }

    #[test]
    fn tool_ended() {
        check(What::ToolEnded, (State::Working, None), unless_over(State::Working, [None, Some("Bash"), None]));
    }

    #[test]
    fn tool_failed() {
        check(What::ToolFailed, (State::Working, None), unless_over(State::Working, [None, Some("Bash"), None]));
    }

    #[test]
    fn asked() {
        check(What::Asked, (State::NeedsYou, None), unless_over(State::NeedsYou, [None; 3]));
    }

    #[test]
    fn noted() {
        let as_they_were = [
            (State::Idle, None),
            (State::Working, Some("Bash")),
            (State::NeedsYou, None),
            (State::Done, None),
            (State::Failed, None),
        ];
        check(What::Noted, (State::Idle, None), as_they_were);
    }

    #[test]
    fn stopped() {
        check(What::Stopped, (State::Done, None), [(State::Done, None); 5]);
    }

    #[test]
    fn stopped_with_error() {
        check(What::StoppedWithError, (State::Failed, None), [(State::Failed, None); 5]);
    }

    #[test]
    fn interrupted() {
        check(What::Interrupted, (State::Idle, None), [(State::Idle, None); 5]);
    }

    #[test]
    fn ended() {
        let mut table = Table::default();
        assert_eq!(table.apply(claude("s", What::Ended), at(0)), Changed::No);
        assert_eq!((table.rows().len(), table.revision()), (0, 0));
        for state in STATES {
            let mut table = in_state(state);
            assert_eq!(table.apply(claude("s", What::Ended), at(1)), Changed::Yes, "{state:?}");
            assert_eq!((table.rows().len(), table.revision()), (0, 2), "{state:?}");
            assert_eq!(table.next_deadline(), None);
        }
    }

    #[test]
    fn a_repeated_event_is_heard_and_changes_nothing() {
        for what in [What::ToolEnded, What::Noted] {
            let mut table = Table::default();
            assert_eq!(table.apply(claude("s", what.clone()), at(0)), Changed::Yes);
            assert_eq!(table.apply(claude("s", what.clone()), at(5)), Changed::No, "{what:?}");
            assert_eq!(table.revision(), 1);
            assert_eq!(table.next_deadline(), Some(at(5).plus(MAX_SILENCE)));
        }
    }

    #[test]
    fn a_late_event_does_not_bring_an_ended_session_back() {
        let late = [
            What::ToolEnded,
            What::ToolFailed,
            tool("Bash"),
            What::Stopped,
            What::StoppedWithError,
            What::Noted,
            What::Asked,
            What::Interrupted,
            What::Ended,
        ];
        let mut table = in_state(State::Working);
        assert_eq!(table.apply(claude("s", What::Ended), at(1)), Changed::Yes);
        for what in late {
            assert_eq!(table.apply(claude("s", what.clone()), at(2)), Changed::No, "{what:?}");
            assert_eq!((table.rows().len(), table.revision()), (0, 2), "{what:?}");
        }
        assert_eq!(table.apply(claude("s", What::Started), at(3)), Changed::Yes);
        assert_eq!(one(&table), Some((State::Idle, None)));
        assert_eq!(table.apply(claude("s", tool("Bash")), at(4)), Changed::Yes, "the end is forgotten");
        assert_eq!(table.apply(claude("s", What::Ended), at(5)), Changed::Yes);
        assert_eq!(table.apply(claude("s", What::Prompted), at(6)), Changed::Yes);
        assert_eq!(one(&table), Some((State::Working, None)));
    }

    #[test]
    fn a_finished_turn_stays_finished_until_a_new_one() {
        let mut table = in_state(State::Done);
        assert_eq!(table.apply(claude("s", What::ToolEnded), at(1)), Changed::No);
        assert_eq!(one(&table), Some((State::Done, None)));
        assert_eq!(table.apply(claude("s", tool("Bash")), at(2)), Changed::Yes);
        assert_eq!(one(&table), Some((State::Working, Some("Bash"))));
    }

    #[test]
    fn an_end_is_remembered_for_a_minute() {
        // Never heard before: nothing changes, and a late event is still kept out.
        let mut table = Table::default();
        assert_eq!(table.apply(claude("s", What::Ended), at(0)), Changed::No);
        // A second one changes nothing, and does not make the minute longer.
        assert_eq!(table.apply(claude("s", What::Ended), at(30_000)), Changed::No);
        assert_eq!(table.apply(claude("s", What::ToolEnded), at(END_GRACE)), Changed::No);
        assert_eq!((table.rows().len(), table.revision()), (0, 0));
        assert_eq!(table.apply(claude("s", What::ToolEnded), at(END_GRACE + 1)), Changed::Yes);
        assert_eq!(one(&table), Some((State::Working, None)));
    }

    #[test]
    fn the_ends_are_bounded() {
        let mut table = Table::default();
        for n in 0..MAX_ENDS + 10 {
            assert_eq!(table.apply(claude(&format!("s{n}"), What::Ended), at(0)), Changed::No);
        }
        assert_eq!(table.ends.len(), MAX_ENDS);
        assert_eq!(table.apply(claude("s0", What::Noted), at(1)), Changed::Yes, "the oldest went");
        assert_eq!(table.apply(claude("s73", What::Noted), at(1)), Changed::No, "the newest is there");
    }

    #[test]
    fn an_event_with_no_session_is_its_agents_latest() {
        let mut table = Table::default();
        let nobody = || Heard::new(Agent::of(None), None, None, What::Stopped);
        assert_eq!(table.apply(nobody(), at(0)), Changed::No);
        assert_eq!(table.apply(from(Some("codex"), "c", What::Started), at(0)), Changed::Yes);
        assert_eq!(table.apply(nobody(), at(0)), Changed::No, "another agent's session is not taken");

        assert_eq!(table.apply(claude("a", What::Prompted), at(1)), Changed::Yes);
        assert_eq!(table.apply(claude("b", What::Prompted), at(1)), Changed::Yes);
        assert_eq!(table.apply(nobody(), at(2)), Changed::Yes);
        let states = |table: &Table| table.rows().iter().map(Row::state).collect::<Vec<_>>();
        assert_eq!(states(&table), [State::Idle, State::Working, State::Done], "a tie goes to the youngest");
        assert_eq!(table.apply(claude("a", What::Noted), at(3)), Changed::No);
        assert_eq!(table.apply(nobody(), at(4)), Changed::Yes);
        assert_eq!(states(&table), [State::Idle, State::Done, State::Done]);
    }

    #[test]
    fn one_session_id_under_two_agents_is_two_rows() {
        let mut table = Table::default();
        assert_eq!(table.apply(claude("s", What::Started), at(0)), Changed::Yes);
        assert_eq!(table.apply(from(Some("codex"), "s", What::Prompted), at(0)), Changed::Yes);
        assert_eq!(ids(&table), ["claude-code:s", "codex:s"]);
        assert_eq!(table.apply(claude("s", What::Ended), at(1)), Changed::Yes);
        assert_eq!(table.apply(from(Some("codex"), "s", What::Stopped), at(1)), Changed::Yes);
        assert_eq!(seen(&table), [("codex:s".to_string(), "", State::Done, None)]);
    }

    #[test]
    fn a_full_table_lets_go_of_the_one_heard_least_recently() {
        let mut table = Table::default();
        for n in 0..MAX_ROWS as u64 {
            assert_eq!(table.apply(claude(&format!("s{n}"), What::Started), at(n)), Changed::Yes);
        }
        assert_eq!(table.apply(claude("s0", What::Noted), at(100)), Changed::No);
        assert_eq!(table.apply(claude("new", What::Started), at(101)), Changed::Yes);
        assert_eq!(table.rows().len(), MAX_ROWS);
        let ids_now = ids(&table);
        assert!(!ids_now.contains(&"claude-code:s1".to_string()));
        assert_eq!(ids_now.first().map(String::as_str), Some("claude-code:s0"));
        assert_eq!(ids_now.last().map(String::as_str), Some("claude-code:new"));

        // All heard at once: the oldest goes.
        let mut table = Table::default();
        for n in 0..=MAX_ROWS {
            assert_eq!(table.apply(claude(&format!("s{n}"), What::Started), at(0)), Changed::Yes);
        }
        assert_eq!(table.rows().len(), MAX_ROWS);
        assert_eq!(ids(&table).first().map(String::as_str), Some("claude-code:s1"));
    }

    #[test]
    fn a_session_id_is_short_and_visible() {
        let longest = "a".repeat(MAX_SESSION_ID);
        for good in ["a", "0199-ab_c:d/e", "!~", longest.as_str()] {
            assert!(SessionId::new(good).is_some(), "{good}");
        }
        let too_long = "a".repeat(MAX_SESSION_ID + 1);
        for bad in ["", "unknown", "a b", "a\nb", "a\u{7f}", "é", too_long.as_str()] {
            assert_eq!(SessionId::new(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_tag_is_short_and_never_claude_codes() {
        let longest = "a".repeat(MAX_TAG);
        for good in ["codex", "claude-desktop", "a1-", longest.as_str()] {
            assert_eq!(Agent::of(Some(good)).id(), good);
        }
        let too_long = "a".repeat(MAX_TAG + 1);
        for bad in ["", "claude", "claude-code", "Codex", "a:b", "a b", "a_b", too_long.as_str()] {
            assert_eq!(Tag::new(bad), None, "{bad:?}");
            assert_eq!(Agent::of(Some(bad)), Agent::ClaudeCode, "{bad:?}");
        }
        assert_eq!(Agent::of(None).id(), "claude-code");
    }

    #[test]
    fn an_id_parses_back() {
        let mut table = Table::default();
        let session = "a:b".repeat(42);
        let tag = "a".repeat(MAX_TAG);
        assert_eq!(table.apply(from(Some(&tag), &session, What::Started), at(0)), Changed::Yes);
        assert_eq!(ids(&table).first().and_then(|id| id.split_once(':')), Some((tag.as_str(), session.as_str())));
    }

    #[test]
    fn a_detail_is_a_plain_tool_name() {
        let longest = "a".repeat(MAX_DETAIL);
        for good in ["Bash", "mcp__x.y:z-1", longest.as_str()] {
            assert!(Detail::of_tool(good).is_some(), "{good}");
        }
        let too_long = "a".repeat(MAX_DETAIL + 1);
        for bad in ["", "a b", "rm/x", "é", "a\n", too_long.as_str()] {
            assert_eq!(Detail::of_tool(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_title_is_a_folders_last_component() {
        let title = |folder: &str| Title::of_folder(folder).map(|Title(title)| title);
        assert_eq!(title(r"C:\a\b\").as_deref(), Some("b"));
        assert_eq!(title("/a/b/").as_deref(), Some("b"));
        assert_eq!(title(r"C:\").as_deref(), Some("C:"));
        assert_eq!(title(r"/a\b/c d").as_deref(), Some("c d"));
        assert_eq!(title("/a/b\u{1b}\n\u{85}c").as_deref(), Some("bc"));
        assert_eq!(title(&"é".repeat(MAX_TITLE + 1)), Some("é".repeat(MAX_TITLE)));
        for none in ["", "/", r"\\", "/a/\n"] {
            assert_eq!(title(none), None, "{none:?}");
        }
    }

    #[test]
    fn a_title_is_the_latest_one_given_and_no_folder_is_kept() {
        let mut table = Table::default();
        let within = |folder: &str, what| Heard::new(Agent::of(None), SessionId::new("s"), Title::of_folder(folder), what);
        assert_eq!(table.apply(within(r"C:\secret-place\one", What::Started), at(0)), Changed::Yes);
        assert_eq!(table.apply(claude("s", What::Noted), at(1)), Changed::No, "none given: it stays");
        assert_eq!(table.rows().first().map(Row::title), Some("one"));
        assert_eq!(table.apply(within("/secret-place/two", What::Noted), at(2)), Changed::Yes);
        assert_eq!(table.rows().first().map(Row::title), Some("two"));
        assert!(!format!("{table:?}").contains("secret-place"));
    }

    #[test]
    fn a_silent_session_is_forgotten() {
        let heard = |table: &mut Table| assert_eq!(table.apply(claude("s", What::Started), at(0)), Changed::Yes);
        let mut table = Table::default();
        assert_eq!(table.next_deadline(), None);
        heard(&mut table);
        assert_eq!(table.next_deadline(), Some(at(MAX_SILENCE)));
        assert_eq!(table.sweep(at(MAX_SILENCE - 1)), Changed::No);
        assert_eq!(table.rows().len(), 1);
        assert_eq!(table.sweep(at(MAX_SILENCE)), Changed::Yes);
        assert_eq!((table.rows().len(), table.revision(), table.next_deadline()), (0, 2, None));
        assert_eq!(table.sweep(at(MAX_SILENCE)), Changed::No);

        // An event of another session sweeps too, and so does one that is dropped.
        let mut table = Table::default();
        heard(&mut table);
        assert_eq!(table.apply(claude("t", What::Started), at(MAX_SILENCE)), Changed::Yes);
        assert_eq!(ids(&table), ["claude-code:t"]);
        let mut table = Table::default();
        heard(&mut table);
        assert_eq!(table.apply(Heard::new(Agent::of(None), None, None, What::Noted), at(MAX_SILENCE)), Changed::Yes);
        assert_eq!(table.rows().len(), 0);
    }

    #[test]
    fn the_next_deadline_is_the_earliest() {
        let mut table = Table::default();
        assert_eq!(table.apply(claude("a", What::Started), at(0)), Changed::Yes);
        assert_eq!(table.apply(claude("b", What::Started), at(10)), Changed::Yes);
        assert_eq!(table.apply(claude("a", What::Noted), at(20)), Changed::No);
        assert_eq!(table.next_deadline(), Some(at(10 + MAX_SILENCE)));
    }

    #[test]
    fn a_clock_that_goes_back_or_is_at_its_end_is_no_trouble() {
        let mut table = in_state(State::Working);
        assert_eq!(table.sweep(Millis::new(0)), Changed::No);
        assert_eq!(table.apply(claude("s", What::Noted), Millis::new(0)), Changed::No);
        assert_eq!(table.rows().len(), 1);

        let end = Millis::new(u64::MAX);
        let mut table = Table::default();
        assert_eq!(table.apply(claude("s", What::Started), end), Changed::Yes);
        assert_eq!(table.next_deadline(), Some(end));
        assert_eq!(table.sweep(end), Changed::No);
        assert_eq!(table.apply(claude("t", What::Ended), end), Changed::No);
        assert_eq!(table.sweep(Millis::new(0)), Changed::No);
        assert_eq!(table.rows().len(), 1);
    }

    #[test]
    fn the_rows_keep_the_order_they_appeared_in() {
        let mut table = Table::default();
        for session in ["b", "a", "c"] {
            assert_eq!(table.apply(claude(session, What::Started), at(0)), Changed::Yes);
        }
        assert_eq!(table.apply(claude("b", What::Prompted), at(9)), Changed::Yes);
        assert_eq!(ids(&table), ["claude-code:b", "claude-code:a", "claude-code:c"]);
    }

    // ── A request that waits ─────────────────────────────────────────────────

    fn keys(sessions: &[&str]) -> Vec<Key> {
        sessions.iter().filter_map(|id| SessionId::new(id)).map(|id| Key::new(Agent::ClaudeCode, id)).collect()
    }

    /// The state and detail the events left.
    fn stored(table: &Table) -> Option<(State, Option<String>)> {
        table.rows.first().map(|row| (row.state, row.detail.as_ref().map(|Detail(detail)| detail.clone())))
    }

    fn shown(table: &Table) -> Option<(State, Option<String>)> {
        one(table).map(|(state, detail)| (state, detail.map(str::to_string)))
    }

    const NEEDS_YOU: Option<(State, Option<&str>)> = Some((State::NeedsYou, None));

    #[test]
    fn a_session_with_a_request_needs_you_whatever_its_events_said() {
        for state in STATES {
            let mut table = in_state(state);
            assert_eq!(table.set_waiting(Vec::new(), 1), Changed::No, "{state:?}");
            let own = shown(&table);
            assert_eq!(table.rows().first().map(Row::state), Some(state));

            // With `NeedsYou` there is nothing to see.
            let seen = Changed::when(state != State::NeedsYou);
            assert_eq!(table.set_waiting(keys(&["s"]), 2), seen, "{state:?}");
            assert_eq!(one(&table), NEEDS_YOU);
            assert_eq!(serde_json::to_string(&table.rows().first().map(Row::state)).ok().as_deref(), Some("\"needs-you\""));
            // Another of its requests came, or one of two left.
            assert_eq!(table.set_waiting(keys(&["s"]), 3), Changed::No);
            assert_eq!(one(&table), NEEDS_YOU);
            assert_eq!(stored(&table), own);

            assert_eq!(table.set_waiting(Vec::new(), 4), seen, "{state:?}");
            assert_eq!(shown(&table), own);
            assert_eq!(table.revision(), if state == State::NeedsYou { 1 } else { 3 });
        }
    }

    #[test]
    fn events_go_on_being_kept_while_a_request_waits() {
        let mut table = in_state(State::Idle);
        assert_eq!(table.set_waiting(keys(&["s"]), 1), Changed::Yes);
        for (what, kept) in [
            (What::ToolEnded, (State::Working, None)),
            (What::Stopped, (State::Done, None)),
            (tool("Bash"), (State::Working, Some("Bash".to_string()))),
            (What::Noted, (State::Working, Some("Bash".to_string()))),
        ] {
            assert_eq!(table.apply(claude("s", what.clone()), at(1)), Changed::No, "{what:?}: nothing of it is seen");
            assert_eq!(one(&table), NEEDS_YOU, "{what:?}");
            assert_eq!(stored(&table), Some(kept), "{what:?}");
        }
        assert_eq!(table.revision(), 2);
        assert_eq!(table.next_deadline(), Some(at(1).plus(MAX_SILENCE)), "it was heard");
        // A title is seen.
        let named = Heard::new(Agent::ClaudeCode, SessionId::new("s"), Title::of_folder("/a/b"), What::Noted);
        assert_eq!(table.apply(named, at(1)), Changed::Yes);
        assert_eq!(table.set_waiting(Vec::new(), 2), Changed::Yes);
        assert_eq!(one(&table), Some((State::Working, Some("Bash"))));
    }

    #[test]
    fn an_old_list_does_not_come_back() {
        let mut table = in_state(State::Working);
        assert_eq!(table.set_waiting(keys(&["s"]), 3), Changed::Yes);
        assert_eq!(table.set_waiting(Vec::new(), 2), Changed::No);
        assert_eq!(table.set_waiting(Vec::new(), 3), Changed::No);
        assert_eq!((one(&table), table.revision()), (NEEDS_YOU, 2));
        assert_eq!(table.set_waiting(Vec::new(), 4), Changed::Yes);
        assert_eq!(table.set_waiting(keys(&["s"]), 4), Changed::No);
        assert_eq!((one(&table), table.revision()), (Some((State::Working, Some("Bash"))), 3));
    }

    #[test]
    fn a_session_that_comes_or_ends_while_its_request_waits() {
        let mut table = Table::default();
        assert_eq!(table.set_waiting(keys(&["s", "t"]), 1), Changed::No);
        assert_eq!(table.revision(), 0);
        assert_eq!(table.apply(claude("s", tool("Bash")), at(1)), Changed::Yes);
        assert_eq!(one(&table), NEEDS_YOU);
        assert_eq!(table.apply(from(Some("codex"), "s", What::Started), at(1)), Changed::Yes);
        assert_eq!(table.rows().last().map(Row::state), Some(State::Idle), "another agent's");
        assert_eq!(table.apply(claude("s", What::Ended), at(2)), Changed::Yes);
        assert_eq!(ids(&table), ["codex:s"]);
    }

    #[test]
    fn at_most_sixteen_sessions_wait() {
        let mut table = Table::default();
        let names: Vec<String> = (0..17).map(|n| format!("s{n}")).collect();
        for name in &names {
            assert_eq!(table.apply(claude(name, What::Started), at(0)), Changed::Yes);
        }
        let all: Vec<&str> = names.iter().map(String::as_str).collect();
        assert_eq!(table.set_waiting(keys(&all), 1), Changed::Yes);
        let states: Vec<State> = table.rows().iter().map(Row::state).collect();
        assert!(states.iter().take(16).all(|state| *state == State::NeedsYou));
        assert_eq!(states.last(), Some(&State::Idle));
        assert_eq!(table.revision(), 18, "one change");
    }
}
