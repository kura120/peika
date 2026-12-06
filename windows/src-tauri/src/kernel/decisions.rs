// What becomes of a permission request when it comes, and which later event of
// its session makes it moot: the rules, and nothing else.
//
// This file is pure and must stay so: no window, no task, no file, no clock and
// nothing logged. The host (decisions_host.rs) gathers the inputs and acts.
// tests/kernel-decisions.test.mjs reads it.
//
// Nothing here can allow: a verdict acknowledges (a human may now answer) or
// declines (the terminal asks). A false match only declines.

use serde_json::Value;

use super::requests::MAX_ASKED;
use super::sessions::Agent;

/// The tagged agents whose requests get a card, besides Claude Code. Must match
/// `takes_decisions` in the relay (hook/src/reply.rs).
const ANSWERABLE: [&str; 3] = ["codex", "copilot", "muse"];
/// A request's tool when it names none, as the island stores it.
const NO_TOOL: &str = "Tool";
const QUESTION: &str = "AskUserQuestion";
/// After these every request of the same session is moot.
const TURN_OVER: [&str; 5] = ["Stop", "StopFailure", "UserPromptSubmit", "SessionEnd", "Interrupt"];
/// After these the request of the same tool and input is moot.
const TOOL_RAN: [&str; 2] = ["PostToolUse", "PostToolUseFailure"];

/// What the host knows when a request comes: plain values.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Inputs {
    /// `integrations::PAUSED`, the one switch.
    pub paused: bool,
    pub agent: Agent,
    /// `peika_agent` says `claude-code`: Claude Code to the kernel, but an agent
    /// with no card to the island, which has always sent it to the terminal.
    pub named_claude_code: bool,
    /// Its session is a valid `SessionId`, so it has an entry and can be matched.
    pub has_session: bool,
    /// Held in the queue, its own entry counted.
    pub held: usize,
    /// The island's page said it listens, and nothing since said otherwise.
    pub island_ready: bool,
    /// The request window is made and usable, the setting lets it take
    /// requests, and this request's text and payload are held whole.
    pub window_holds: bool,
}

/// Why a request goes to the terminal. A fixed word each, for the log.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    Paused,
    Agent,
    NoSession,
    Full,
    NoPlace,
    Moot,
}

impl Why {
    pub fn word(self) -> &'static str {
        match self {
            Why::Paused => "paused",
            Why::Agent => "agent",
            Why::NoSession => "no session",
            Why::Full => "full",
            Why::NoPlace => "no place",
            Why::Moot => "moot",
        }
    }
}

/// Who draws and answers an acknowledged request: one, and only one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// The request window (request_window.rs).
    Window,
    /// The island's card.
    Island,
}

impl Place {
    /// As the island is told it.
    pub fn word(self) -> &'static str {
        match self {
            Place::Window => "window",
            Place::Island => "island",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// A human can see it, there: the long wait begins.
    Ack(Place),
    Decline(Why),
}

/// In the island's order, with the two new reasons after its own; then the
/// window when it holds the request, else the island's card.
pub fn judge(inputs: &Inputs) -> Verdict {
    if inputs.paused {
        return Verdict::Decline(Why::Paused);
    }
    if !answerable(&inputs.agent) || inputs.named_claude_code {
        return Verdict::Decline(Why::Agent);
    }
    if !inputs.has_session {
        return Verdict::Decline(Why::NoSession);
    }
    if inputs.held > MAX_ASKED {
        return Verdict::Decline(Why::Full);
    }
    if inputs.window_holds {
        return Verdict::Ack(Place::Window);
    }
    if inputs.island_ready {
        return Verdict::Ack(Place::Island);
    }
    Verdict::Decline(Why::NoPlace)
}

fn answerable(agent: &Agent) -> bool {
    match agent {
        Agent::ClaudeCode => true,
        Agent::Tagged(_) => ANSWERABLE.contains(&agent.id()),
    }
}

/// What is kept of a request to find the event that makes it moot: hashes only,
/// never a name, a command or a path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Matcher {
    tool: u64,
    /// None for a missing or `null` input.
    input: Option<u64>,
}

impl Matcher {
    /// Of a `PermissionRequest`'s payload.
    pub fn of_request(payload: &Value) -> Matcher {
        let tool = payload.get("tool_name").and_then(Value::as_str).unwrap_or(NO_TOOL);
        Matcher { tool: hash_str(tool), input: input_hash(payload.get("tool_input")) }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Ends {
    ToolRan { tool: u64, input: Option<u64>, question: bool },
    TurnOver,
}

/// A later event of a session that can make its requests moot.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ending(Ends);

impl Ending {
    /// None: the event makes nothing moot.
    pub fn of(payload: &Value) -> Option<Ending> {
        let event = payload.get("hook_event_name").and_then(Value::as_str)?;
        if TURN_OVER.contains(&event) {
            return Some(Ending(Ends::TurnOver));
        }
        if !TOOL_RAN.contains(&event) {
            return None;
        }
        let tool = payload.get("tool_name").and_then(Value::as_str).unwrap_or_default();
        let input = input_hash(payload.get("tool_input"));
        Some(Ending(Ends::ToolRan { tool: hash_str(tool), input, question: tool == QUESTION }))
    }

    /// Ported from the island's `ApprovalQueue.resolvedBy`, for a request of the
    /// same session. A question is matched by its tool alone: its input may come
    /// back with the answers in it.
    pub fn matches(&self, request: &Matcher) -> bool {
        match self.0 {
            Ends::TurnOver => true,
            Ends::ToolRan { tool, input, question } => request.tool == tool && (question || request.input == input),
        }
    }
}

/// FNV-1a, 64 bits.
struct Fnv(u64);

const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

/// Where the sorted form is written.
trait Sink {
    fn put(&mut self, bytes: &[u8]);
}

impl Sink for Fnv {
    fn put(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.0 ^= u64::from(*byte);
            self.0 = self.0.wrapping_mul(FNV_PRIME);
        }
    }
}

fn hash_str(text: &str) -> u64 {
    let mut fnv = Fnv(FNV_OFFSET);
    fnv.put(text.as_bytes());
    fnv.0
}

/// The input written with its keys sorted at every level, as the island's
/// `inputKey`, then hashed. None for a missing or `null` input.
fn input_hash(input: Option<&Value>) -> Option<u64> {
    let input = input.filter(|value| !value.is_null())?;
    let mut fnv = Fnv(FNV_OFFSET);
    write_sorted(input, &mut fnv);
    Some(fnv.0)
}

/// `serde_json` keeps the order it read (`preserve_order`), so the keys are
/// sorted here.
fn write_sorted(value: &Value, sink: &mut impl Sink) {
    match value {
        Value::Array(items) => {
            sink.put(b"[");
            for (n, item) in items.iter().enumerate() {
                if n > 0 {
                    sink.put(b",");
                }
                write_sorted(item, sink);
            }
            sink.put(b"]");
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_unstable();
            sink.put(b"{");
            for (n, key) in keys.into_iter().enumerate() {
                if n > 0 {
                    sink.put(b",");
                }
                sink.put(serde_json::to_string(key).unwrap_or_default().as_bytes());
                sink.put(b":");
                if let Some(inner) = map.get(key) {
                    write_sorted(inner, sink);
                }
            }
            sink.put(b"}");
        }
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {
            sink.put(serde_json::to_string(value).unwrap_or_default().as_bytes());
        }
    }
}

/// A request's matcher and an event's ending, for the queue's tests: no JSON there.
#[cfg(test)]
pub(super) mod made_up {
    use serde_json::json;

    use super::{Ending, Matcher};

    pub fn matcher(tool: &str, command: &str) -> Matcher {
        Matcher::of_request(&json!({ "tool_name": tool, "tool_input": { "command": command, "file_path": command } }))
    }

    pub fn ending(event: &str, tool: &str, command: &str) -> Option<Ending> {
        Ending::of(&json!({ "hook_event_name": event, "tool_name": tool, "tool_input": { "command": command, "file_path": command } }))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    impl Sink for String {
        fn put(&mut self, bytes: &[u8]) {
            self.push_str(&String::from_utf8_lossy(bytes));
        }
    }

    fn sorted(value: &Value) -> String {
        let mut out = String::new();
        write_sorted(value, &mut out);
        out
    }

    fn inputs() -> Inputs {
        Inputs {
            paused: false,
            agent: Agent::ClaudeCode,
            named_claude_code: false,
            has_session: true,
            held: 1,
            island_ready: true,
            window_holds: false,
        }
    }

    const ISLAND: Verdict = Verdict::Ack(Place::Island);
    const WINDOW: Verdict = Verdict::Ack(Place::Window);

    #[test]
    fn a_request_that_can_be_shown_is_acknowledged_with_its_place() {
        assert_eq!(judge(&inputs()), ISLAND);
        assert_eq!(judge(&Inputs { window_holds: true, ..inputs() }), WINDOW);
        assert_eq!(judge(&Inputs { island_ready: false, window_holds: true, ..inputs() }), WINDOW);
        assert_eq!(judge(&Inputs { island_ready: false, window_holds: false, ..inputs() }), Verdict::Decline(Why::NoPlace));
    }

    #[test]
    fn the_places_have_fixed_words() {
        assert_eq!([Place::Window, Place::Island].map(Place::word), ["window", "island"]);
    }

    #[test]
    fn each_reason_alone_declines() {
        let decline = |why| Verdict::Decline(why);
        assert_eq!(judge(&Inputs { paused: true, ..inputs() }), decline(Why::Paused));
        assert_eq!(judge(&Inputs { agent: Agent::of(Some("gemini")), ..inputs() }), decline(Why::Agent));
        assert_eq!(judge(&Inputs { named_claude_code: true, ..inputs() }), decline(Why::Agent));
        assert_eq!(judge(&Inputs { has_session: false, ..inputs() }), decline(Why::NoSession));
        assert_eq!(judge(&Inputs { held: 6, ..inputs() }), decline(Why::Full));
        assert_eq!(judge(&Inputs { island_ready: false, ..inputs() }), decline(Why::NoPlace));
    }

    #[test]
    fn the_first_reason_in_the_island_order_wins() {
        let all = Inputs {
            paused: true,
            agent: Agent::of(Some("gemini")),
            named_claude_code: false,
            has_session: false,
            held: 9,
            island_ready: false,
            window_holds: true,
        };
        assert_eq!(judge(&all), Verdict::Decline(Why::Paused));
        let all = Inputs { paused: false, ..all };
        assert_eq!(judge(&all), Verdict::Decline(Why::Agent));
        let all = Inputs { agent: Agent::ClaudeCode, ..all };
        assert_eq!(judge(&all), Verdict::Decline(Why::NoSession));
        let all = Inputs { has_session: true, ..all };
        assert_eq!(judge(&all), Verdict::Decline(Why::Full));
        let all = Inputs { held: 5, ..all };
        assert_eq!(judge(&all), WINDOW);
        let all = Inputs { window_holds: false, ..all };
        assert_eq!(judge(&all), Verdict::Decline(Why::NoPlace));
    }

    #[test]
    fn claude_code_and_three_tagged_agents_get_a_card() {
        for tag in [None, Some("codex"), Some("copilot"), Some("muse"), Some("claude"), Some("Codex")] {
            assert_eq!(judge(&Inputs { agent: Agent::of(tag), ..inputs() }), ISLAND, "{tag:?}");
        }
        let others = ["gemini", "opencode", "cursor", "antigravity", "amp", "hermes", "claude-desktop", "kiro", "x", "codex2"];
        for tag in others {
            let agent = Agent::of(Some(tag));
            assert_ne!(agent, Agent::ClaudeCode, "{tag}");
            assert_eq!(judge(&Inputs { agent, ..inputs() }), Verdict::Decline(Why::Agent), "{tag}");
        }
    }

    #[test]
    fn five_are_held_and_the_sixth_is_not() {
        for (held, verdict) in [(4, ISLAND), (5, ISLAND), (6, Verdict::Decline(Why::Full))] {
            assert_eq!(judge(&Inputs { held, ..inputs() }), verdict, "{held}");
        }
        // Counted across both places: the window holds no more than five either.
        for (held, verdict) in [(5, WINDOW), (6, Verdict::Decline(Why::Full))] {
            assert_eq!(judge(&Inputs { held, window_holds: true, ..inputs() }), verdict, "{held}");
        }
    }

    #[test]
    fn the_words_are_fixed() {
        let all = [Why::Paused, Why::Agent, Why::NoSession, Why::Full, Why::NoPlace, Why::Moot];
        assert_eq!(all.map(Why::word), ["paused", "agent", "no session", "full", "no place", "moot"]);
    }

    /// What the island's `inputKey` gives for the same inputs.
    #[test]
    fn the_sorted_form_is_the_islands() {
        let cases = [
            (json!({ "command": "ls" }), r#"{"command":"ls"}"#),
            (json!({ "b": 1, "a": [{ "d": true, "c": null }], "é": "x\"\n" }), r#"{"a":[{"c":null,"d":true}],"b":1,"é":"x\"\n"}"#),
            (json!([3, "a", { "z": {}, "y": [] }]), r#"[3,"a",{"y":[],"z":{}}]"#),
            (json!(""), r#""""#),
            (json!(-2.5), "-2.5"),
        ];
        for (value, island) in cases {
            assert_eq!(sorted(&value), island);
        }
    }

    #[test]
    fn the_input_hash_ignores_the_order_of_keys_only() {
        let one: Value = serde_json::from_str(r#"{"a":1,"b":{"x":[1,2],"y":"z"}}"#).unwrap_or_default();
        let two: Value = serde_json::from_str(r#"{"b":{"y":"z","x":[1,2]},"a":1}"#).unwrap_or_default();
        assert_eq!(input_hash(Some(&one)), input_hash(Some(&two)));
        assert!(input_hash(Some(&one)).is_some());
        for other in [json!({ "a": 2, "b": { "x": [1, 2], "y": "z" } }), json!({ "a": 1, "b": { "x": [2, 1], "y": "z" } }), json!({ "a": 1 })] {
            assert_ne!(input_hash(Some(&one)), input_hash(Some(&other)), "{other}");
        }
        assert_eq!(input_hash(None), None);
        assert_eq!(input_hash(Some(&Value::Null)), None);
        assert!(input_hash(Some(&json!(""))).is_some());
    }

    fn request(tool: Option<&str>, input: Value) -> Matcher {
        let mut payload = json!({ "hook_event_name": "PermissionRequest", "tool_input": input });
        if let Some(tool) = tool {
            payload["tool_name"] = json!(tool);
        }
        Matcher::of_request(&payload)
    }

    fn event(name: &str, tool: Option<&str>, input: Value) -> Option<Ending> {
        let mut payload = json!({ "hook_event_name": name, "tool_input": input });
        if let Some(tool) = tool {
            payload["tool_name"] = json!(tool);
        }
        Ending::of(&payload)
    }

    fn resolves(ending: Option<Ending>, request: &Matcher) -> bool {
        ending.is_some_and(|ending| ending.matches(request))
    }

    #[test]
    fn a_tool_that_ran_resolves_its_own_request() {
        let ls = request(Some("Bash"), json!({ "command": "ls", "timeout": 5 }));
        for name in ["PostToolUse", "PostToolUseFailure"] {
            assert!(resolves(event(name, Some("Bash"), json!({ "timeout": 5, "command": "ls" })), &ls), "{name}");
            assert!(!resolves(event(name, Some("Bash"), json!({ "command": "dir" })), &ls), "{name}");
            assert!(!resolves(event(name, Some("PowerShell"), json!({ "command": "ls", "timeout": 5 })), &ls), "{name}");
        }
    }

    #[test]
    fn a_question_is_resolved_by_its_tool_alone() {
        let asked = request(Some(QUESTION), json!({ "questions": [{ "question": "Which?" }] }));
        let answered = json!({ "questions": [{ "question": "Which?" }], "answers": { "Which?": "This" } });
        assert!(resolves(event("PostToolUse", Some(QUESTION), answered.clone()), &asked));
        assert!(resolves(event("PostToolUseFailure", Some(QUESTION), Value::Null), &asked));
        assert!(!resolves(event("PostToolUse", Some("Bash"), answered), &asked));
    }

    #[test]
    fn the_end_of_a_turn_resolves_every_request() {
        let ls = request(Some("Bash"), json!({ "command": "ls" }));
        for name in TURN_OVER {
            assert!(resolves(event(name, None, Value::Null), &ls), "{name}");
        }
        for name in ["PreToolUse", "Notification", "SessionStart", "SubagentStop", "PermissionRequest", "StatusLine", "", "stop"] {
            assert_eq!(event(name, Some("Bash"), json!({ "command": "ls" })), None, "{name}");
        }
        assert_eq!(Ending::of(&json!({ "tool_name": "Bash" })), None);
    }

    #[test]
    fn a_missing_tool_is_tool_on_a_request_and_nothing_on_an_event() {
        let unnamed = request(None, Value::Null);
        assert_eq!(unnamed, request(Some("Tool"), Value::Null));
        assert!(resolves(event("PostToolUse", Some("Tool"), Value::Null), &unnamed));
        assert!(!resolves(event("PostToolUse", None, Value::Null), &unnamed));
        assert!(resolves(event("PostToolUse", None, Value::Null), &request(Some(""), Value::Null)));
        assert!(!resolves(event("PostToolUse", Some("Tool"), json!({})), &unnamed), "an empty input is not a missing one");
    }

    #[test]
    fn a_matcher_holds_no_text() {
        let held = format!("{:?}", request(Some("MARKER"), json!({ "command": "MARKER", "path": "C:\\MARKER" })));
        assert!(!held.contains("MARKER"), "{held}");
    }
}
