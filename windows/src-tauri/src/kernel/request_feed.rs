// What is kept of a request while it waits, so that the request window can draw
// it and answer it: read once from the hook's payload, with the island's rules
// (src/island/hooks.ts, src/core/diff.ts) and the window's bounds.
//
// This file is pure and must stay so: no window, no task, no file and no clock.
// A request that cannot be shown whole has no body and is left to the island.
// `Debug` says how long a text is and never what it is.
// tests/request-window-feed.test.mjs reads this file.

// Nothing keeps a text in a release build yet.
#![cfg_attr(not(debug_assertions), allow(dead_code))]

use std::collections::{HashMap, HashSet};
use std::fmt::{self, Write as _};
use std::io;
use std::ops::RangeInclusive;
use std::sync::Mutex;

use serde_json::Value;

use super::request_face::{
    About, Answer, Changes, Choice, Head, Question, What, MAX_ALWAYS, MAX_LABEL, MAX_LINES, MAX_OPTIONS, MAX_QUESTION, MAX_QUESTIONS,
    MAX_WHAT, TARGETS,
};
use super::requests::RequestId;
use super::sessions::Agent;
use crate::lock::MutexExt;

/// What a body may take, in bytes of what is written of it.
const MAX_BODY: usize = 30_000;
/// The longest folder that is kept, in bytes: the window needs its end too.
const MAX_FOLDER: usize = 2003;
/// More than is drawn of a tool's name, so that it is seen to be longer.
const MAX_NAME: usize = 100;
/// How long a string that the relay cut is, in bytes: 2000 or a little less,
/// where a character begins, and its `…`.
const CUT_AT: RangeInclusive<usize> = 2000..=2003;
/// Where Claude Code may keep a rule (`RULE_DESTINATIONS` of the island).
const DESTINATIONS: [&str; 4] = ["session", "localSettings", "projectSettings", "userSettings"];

#[derive(Clone, PartialEq, Eq)]
enum Asked {
    Permission { what: What, changes: Option<Changes>, always: Option<String> },
    Questions(Vec<Question>),
}

/// The text of a request that waits.
#[derive(Clone, PartialEq, Eq)]
pub struct Body {
    tool: String,
    folder: String,
    asked: Asked,
}

impl fmt::Debug for Body {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut said = f.debug_struct("Body");
        said.field("tool", &length(&self.tool)).field("folder", &length(&self.folder));
        match &self.asked {
            Asked::Permission { what, changes, always } => {
                said.field("what", what).field("changes", changes).field("always", &always.as_deref().map(length))
            }
            Asked::Questions(questions) => said.field("questions", questions),
        };
        said.finish()
    }
}

/// An answer, as pipe.rs takes it.
#[derive(Clone, PartialEq, Eq)]
pub enum Said {
    /// `allow`, `deny` or `always`.
    Decision(&'static str),
    /// Each question with its label, or with its labels when several may be picked.
    Answers(HashMap<String, Value>),
}

impl Body {
    /// Nothing when the id is not a public one.
    pub fn head(&self, id: &str, title: &str) -> Option<Head> {
        let about = About { id, title, folder: &self.folder, tool: &self.tool };
        match &self.asked {
            Asked::Permission { what, changes, always } => Head::permission(&about, what.clone(), changes.clone(), always.as_deref()),
            Asked::Questions(questions) => Head::question(&about, questions.clone()),
        }
    }

    /// For an answer that `check` let through.
    pub fn said(&self, answer: &Answer) -> Said {
        let picked = match answer {
            Answer::Allow => return Said::Decision("allow"),
            Answer::Deny => return Said::Decision("deny"),
            Answer::Always => return Said::Decision("always"),
            Answer::Answers(picked) => picked,
        };
        let several = |text: &str| match &self.asked {
            Asked::Permission { .. } => false,
            Asked::Questions(questions) => questions.iter().any(|question| question.multi && question.text == text),
        };
        let answers = picked.iter().map(|one| {
            let mut labels = one.labels.iter().cloned().map(Value::String);
            let label = if several(&one.question) { Value::Array(labels.collect()) } else { labels.next().unwrap_or_default() };
            (one.question.clone(), label)
        });
        Said::Answers(answers.collect())
    }

    fn bytes(&self) -> Option<usize> {
        let mut count = Count(0);
        match &self.asked {
            Asked::Permission { what, changes, always } => serde_json::to_writer(&mut count, &(what, changes, always)),
            Asked::Questions(questions) => serde_json::to_writer(&mut count, questions),
        }
        .ok()?;
        Some(count.0.saturating_add(self.tool.len()).saturating_add(self.folder.len()))
    }
}

/// The bodies of the requests that wait, by the relay's id.
#[derive(Default)]
pub struct Bodies(Mutex<HashMap<RequestId, Body>>);

impl Bodies {
    /// The only place the lock is taken; it is free again when this returns.
    pub fn with<T>(&self, work: impl FnOnce(&mut HashMap<RequestId, Body>) -> T) -> T {
        work(&mut self.0.locked())
    }
}

/// From the payload of a `PermissionRequest`. Nothing when the window could not
/// show the request whole.
pub fn body_of(payload: &Value, agent: &Agent) -> Option<Body> {
    let tool = text(payload, "tool_name").unwrap_or("Tool");
    let input = payload.get("tool_input").unwrap_or(&Value::Null);
    let folder = text(payload, "cwd").unwrap_or_default();
    if folder.len() > MAX_FOLDER {
        return None;
    }
    let asked = match questions(tool, input, agent) {
        Some(questions) => Asked::Questions(drawable(&questions)?),
        None => {
            let what = target(tool, input);
            let changes = changes(tool, input).ok()?;
            let cut = what.cut || changes.as_ref().is_some_and(|changes| changes.cut);
            let always = match agent {
                Agent::ClaudeCode if !cut => always_rule(payload.get("permission_suggestions")),
                Agent::ClaudeCode | Agent::Tagged(_) => None,
            };
            Asked::Permission { what, changes, always: always.filter(|rule| length(rule) <= MAX_ALWAYS) }
        }
    };
    let body = Body { tool: tool.chars().take(MAX_NAME).collect(), folder: folder.to_string(), asked };
    body.bytes().is_some_and(|bytes| bytes <= MAX_BODY).then_some(body)
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn length(text: &str) -> usize {
    text.chars().count()
}

/// `wasCut` of src/core/diff.ts, and a cut that leaves exactly 2000 bytes.
fn was_cut(text: &str) -> bool {
    text.ends_with('…') && CUT_AT.contains(&text.len())
}

/// Whether any string in it was.
fn holds_a_cut(value: &Value) -> bool {
    match value {
        Value::String(text) => was_cut(text),
        Value::Array(items) => items.iter().any(holds_a_cut),
        Value::Object(map) => map.values().any(holds_a_cut),
        Value::Null | Value::Bool(_) | Value::Number(_) => false,
    }
}

/// What the tool works on (`approvalTarget`), else its input, else its name.
fn target(tool: &str, input: &Value) -> What {
    let named = TARGETS.iter().filter_map(|name| text(input, name)).find(|text| !text.trim().is_empty());
    if let Some(named) = named {
        let cut = was_cut(named);
        let seen = if cut { named.strip_suffix('…').unwrap_or(named) } else { named };
        let mut what = What::new(seen.trim());
        what.cut |= cut;
        return what;
    }
    if input.is_null() {
        return What::new(tool);
    }
    let mut start = Start { text: String::new(), left: MAX_WHAT + 1 };
    // It ends early when there is more than is drawn, which `What` then says.
    let _ = write!(start, "{input}");
    let mut what = What::new(&start.text);
    what.cut |= holds_a_cut(input);
    what
}

/// The first characters of what is written.
struct Start {
    text: String,
    left: usize,
}

impl fmt::Write for Start {
    fn write_str(&mut self, more: &str) -> fmt::Result {
        for c in more.chars() {
            self.left = self.left.checked_sub(1).ok_or(fmt::Error)?;
            self.text.push(c);
        }
        Ok(())
    }
}

/// How much is written, and not what.
struct Count(usize);

impl io::Write for Count {
    fn write(&mut self, some: &[u8]) -> io::Result<usize> {
        self.0 = self.0.saturating_add(some.len());
        Ok(some.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// `askedQuestions` of the island: nothing unless each can be answered by its
/// options.
fn questions(tool: &str, input: &Value, agent: &Agent) -> Option<Vec<Asking>> {
    match agent {
        Agent::ClaudeCode => (),
        Agent::Tagged(_) => return None,
    }
    if tool != "AskUserQuestion" {
        return None;
    }
    let asked = input.get("questions")?.as_array()?.iter().map(Asking::of).collect::<Option<Vec<_>>>()?;
    (!asked.is_empty()).then_some(asked)
}

struct Asking {
    text: String,
    several: bool,
    /// Labels and descriptions.
    options: Vec<(String, String)>,
}

impl Asking {
    fn of(raw: &Value) -> Option<Asking> {
        let question = text(raw, "question").filter(|text| !text.is_empty() && !text.ends_with('…'))?;
        let options: Vec<_> = raw
            .get("options")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|option| {
                let label = text(option, "label").filter(|label| !label.is_empty())?;
                Some((label.to_string(), text(option, "description").unwrap_or_default().to_string()))
            })
            .collect();
        let several = raw.get("multiSelect") == Some(&Value::Bool(true));
        (options.len() >= 2).then(|| Asking { text: question.to_string(), several, options })
    }

    /// With the text and the labels whole: they are what is sent back.
    fn fits(&self) -> bool {
        length(&self.text) <= MAX_QUESTION
            && self.options.len() <= MAX_OPTIONS
            && self.options.iter().all(|(label, _)| length(label) <= MAX_LABEL)
    }
}

/// Nothing when one would not be shown whole, or two have the same text: an
/// answer names its question by it.
fn drawable(asked: &[Asking]) -> Option<Vec<Question>> {
    let texts: HashSet<&str> = asked.iter().map(|asking| asking.text.as_str()).collect();
    if asked.len() > MAX_QUESTIONS || texts.len() < asked.len() || !asked.iter().all(Asking::fits) {
        return None;
    }
    let drawn = asked.iter().map(|asking| {
        let options = asking.options.iter().map(|(label, description)| Choice::new(label, description)).collect();
        Question::new(&asking.text, asking.several, options)
    });
    Some(drawn.collect())
}

/// `alwaysRuleOf` of the island: the rules that Claude Code suggests to allow.
fn always_rule(suggestions: Option<&Value>) -> Option<String> {
    let names: Vec<String> = suggestions?.as_array()?.iter().filter_map(allow_rules).flatten().collect();
    (!names.is_empty()).then(|| names.join(", "))
}

/// Nothing unless each of the entry's rules is well formed.
fn allow_rules(entry: &Value) -> Option<Vec<String>> {
    let allows = text(entry, "type")? == "addRules" && text(entry, "behavior")? == "allow";
    if !allows || !DESTINATIONS.contains(&text(entry, "destination")?) {
        return None;
    }
    entry.get("rules")?.as_array()?.iter().map(rule_name).collect()
}

fn rule_name(rule: &Value) -> Option<String> {
    let tool = text(rule, "toolName").filter(|tool| !tool.is_empty())?;
    match rule.get("ruleContent") {
        None | Some(Value::Null) => Some(tool.to_string()),
        Some(Value::String(content)) => Some(format!("{tool}({content})")),
        Some(Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => None,
    }
}

/// An edit changes something, and nothing of it can be shown.
struct Unseen;

/// What an edit changes (`approvalPreview`); nothing for what is no edit, or
/// changes nothing.
fn changes(tool: &str, input: &Value) -> Result<Option<Changes>, Unseen> {
    let Some(path) = text(input, "file_path") else { return Ok(None) };
    let mut edits = Edits { path, all: None, cut: false };
    match tool {
        "Edit" => {
            if let Some((old, new)) = edit_of(input) {
                edits.add(old, new, false);
            }
        }
        "MultiEdit" => {
            for edit in input.get("edits").and_then(Value::as_array).into_iter().flatten() {
                match edit_of(edit) {
                    Some((old, new)) => edits.add(old, new, false),
                    // It is not drawn, and the window says that there is more.
                    None => edits.cut = true,
                }
            }
        }
        "Write" => edits.add("", text(input, "content").unwrap_or_default(), true),
        _other => return Ok(None),
    }
    match edits.all {
        Some(mut all) => {
            all.cut |= edits.cut;
            Ok(Some(all))
        }
        None if edits.cut => Err(Unseen),
        None => Ok(None),
    }
}

fn edit_of(value: &Value) -> Option<(&str, &str)> {
    Some((text(value, "old_string")?, text(value, "new_string")?))
}

/// The edits of one request, one after the other.
struct Edits<'a> {
    path: &'a str,
    all: Option<Changes>,
    cut: bool,
}

impl Edits<'_> {
    fn add(&mut self, old: &str, new: &str, is_new: bool) {
        self.cut |= was_cut(old) || was_cut(new);
        if old.lines().eq(new.lines()) {
            return;
        }
        let more = Changes::between(self.path, old, new, is_new);
        let Some(all) = &mut self.all else {
            self.all = Some(more);
            return;
        };
        all.added = all.added.saturating_add(more.added);
        all.removed = all.removed.saturating_add(more.removed);
        all.cut |= more.cut || all.added.saturating_add(all.removed) > MAX_LINES;
        all.lines.extend(more.lines);
        all.lines.truncate(MAX_LINES);
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::request_face::{check, parse_answer, Refusal};
    use super::*;

    const OK: Option<Result<(), Refusal>> = Some(Ok(()));
    const NOT_OFFERED: Option<Result<(), Refusal>> = Some(Err(Refusal::NotOffered));

    fn many(text: &str, count: usize) -> String {
        text.repeat(count)
    }

    /// As the relay cuts a text.
    fn relayed(text: &str) -> String {
        let end = (0..=2000).rev().find(|at| text.is_char_boundary(*at)).unwrap_or_default();
        format!("{}…", text.get(..end).unwrap_or_default())
    }

    /// Short lines, more than the relay lets through.
    fn long_text() -> String {
        relayed(&many(&format!("{}\n", many("0123456789", 7)), 200))
    }

    fn payload(tool: &str, input: Value) -> Value {
        json!({ "tool_name": tool, "tool_input": input, "cwd": "C:\\work\\app" })
    }

    fn claude(payload: &Value) -> Option<Body> {
        body_of(payload, &Agent::ClaudeCode)
    }

    /// What the page would be given of it.
    fn drawn(body: &Option<Body>) -> Value {
        let head = body.as_ref().and_then(|body| body.head("r-1", "title"));
        serde_json::to_value(head).unwrap_or_default()
    }

    fn at(body: &Option<Body>, path: &str) -> Value {
        drawn(body).pointer(path).cloned().unwrap_or_default()
    }

    fn checked(body: &Option<Body>, answer: Value) -> Option<Result<(), Refusal>> {
        Some(check(&body.as_ref()?.head("r-1", "")?, &parse_answer(&answer)?))
    }

    fn takes(body: &Option<Body>, kind: &str) -> bool {
        let taken = checked(body, json!({ "kind": kind }));
        assert!(taken == OK || taken == NOT_OFFERED, "{kind}");
        taken == OK
    }

    fn target_of(input: Value) -> Value {
        at(&claude(&payload("Tool", input)), "/what/text")
    }

    #[test]
    fn the_target_is_the_first_field_that_says_something() {
        for name in TARGETS {
            let mut input = json!({ "z": "no" });
            input[name] = json!(" it \n");
            assert_eq!(target_of(input), json!("it"), "{name}");
        }
        assert_eq!(target_of(json!({ "prompt": "p", "path": "f", "command": "c" })), json!("c"));
        assert_eq!(target_of(json!({ "prompt": "p", "path": "f" })), json!("f"));
        assert_eq!(target_of(json!({ "command": " \n\t", "url": "u" })), json!("u"));
        assert_eq!(target_of(json!({ "command": ["x"], "file_path": 3, "pattern": "p" })), json!("p"));
        assert_eq!(target_of(json!({ "title": "t", "n": 1 })), json!(r#"{"title":"t","n":1}"#));
        let none = [
            (json!({ "tool_name": "Bash" }), "Bash"),
            (json!({ "tool_name": "Bash", "tool_input": null }), "Bash"),
            (json!({}), "Tool"),
        ];
        for (payload, name) in none {
            let body = claude(&payload);
            assert_eq!((at(&body, "/what/text"), at(&body, "/tool"), at(&body, "/what/cut")), (json!(name), json!(name), json!(false)));
        }
    }

    #[test]
    fn a_target_that_is_not_all_there_says_so() {
        let of = |command: &str| {
            let body = claude(&payload("Bash", json!({ "command": command })));
            (at(&body, "/what/text"), at(&body, "/what/cut"))
        };
        assert_eq!(of(&many("a", 2000)), (json!(many("a", 2000)), json!(false)));
        assert_eq!(of(&many("a", 2500)), (json!(many("a", 2000)), json!(true)));
        assert_eq!(of(&relayed(&many("a", 2500))), (json!(many("a", 2000)), json!(true)));
        // In fewer characters than are drawn, wherever the relay's cut falls.
        for (one, kept) in [("é", 1000), ("語", 666), ("🦊", 500)] {
            for before in ["", "a", "ab", "abc"] {
                let (text, cut) = of(&relayed(&format!("{before}{}", many(one, 3000))));
                assert_eq!(cut, json!(true), "{before}{one}");
                let text = text.as_str().unwrap_or_default();
                assert!(text.starts_with(before) && text.ends_with(one) && length(text) <= kept + before.len(), "{before}{one}");
            }
        }
        assert_eq!(of("wait…"), (json!("wait…"), json!(false)));

        let input = |input: Value| at(&claude(&payload("Tool", input)), "/what/cut");
        assert_eq!(input(json!({ "a": many("x", 100) })), json!(false));
        assert_eq!(input(json!({ "a": many("x", 2000) })), json!(true));
        assert_eq!(input(json!({ "a": [{ "b": relayed(&many("語", 2000)) }] })), json!(true));
        assert_eq!(input(json!({ "a": many("x", 900_000) })), json!(true));
    }

    fn suggested(entries: Value) -> Value {
        let mut asked = payload("Bash", json!({ "command": "npm test" }));
        asked["permission_suggestions"] = entries;
        asked
    }

    fn rule(destination: &str, rules: Value) -> Value {
        json!({ "type": "addRules", "behavior": "allow", "destination": destination, "rules": rules })
    }

    fn bash(content: &str) -> Value {
        json!([{ "toolName": "Bash", "ruleContent": content }])
    }

    #[test]
    fn always_is_what_claude_code_suggests_to_allow() {
        let label = |entries: Value| {
            let body = claude(&suggested(entries));
            let always = at(&body, "/always");
            assert_eq!(takes(&body, "always"), always.is_string());
            assert!(takes(&body, "allow") && takes(&body, "deny"));
            always
        };
        for destination in DESTINATIONS {
            assert_eq!(label(json!([rule(destination, bash("npm test:*"))])), json!("Bash(npm test:*)"));
        }
        let none = [
            json!(null),
            json!([]),
            json!({}),
            json!("x"),
            json!([null, 1, "x"]),
            json!([{ "type": "addRules", "behavior": "deny", "destination": "session", "rules": bash("a") }]),
            json!([{ "type": "addRules", "destination": "session", "rules": bash("a") }]),
            json!([{ "type": "addRules", "behavior": "allow", "rules": bash("a") }]),
            json!([rule("cliArg", bash("a"))]),
            json!([rule("session", json!([]))]),
            json!([rule("session", json!({}))]),
            json!([rule("session", json!([{ "toolName": "" }]))]),
            json!([rule("session", json!([{ "ruleContent": "a" }]))]),
            json!([rule("session", json!([{ "toolName": "Bash", "ruleContent": 3 }]))]),
            json!([rule("session", json!([{ "toolName": "Bash" }, { "toolName": "Bash", "ruleContent": ["a"] }]))]),
            json!([{ "type": "setMode", "mode": "acceptEdits", "destination": "session" }]),
            json!([{ "type": "addDirectories", "directories": ["/"], "destination": "session" }]),
        ];
        for entries in none {
            assert_eq!(label(entries.clone()), Value::Null, "{entries}");
        }
        assert_eq!(label(json!([rule("session", json!([{ "toolName": "Read" }]))])), json!("Read"));
        assert_eq!(label(json!([rule("session", json!([{ "toolName": "Read", "ruleContent": null }]))])), json!("Read"));
        // As on the island, an entry with a rule of a wrong shape is left out alone.
        let two = json!([{ "toolName": "A" }, { "toolName": "B", "ruleContent": "" }]);
        let wrong = rule("session", json!([{ "toolName": "X", "ruleContent": 1 }]));
        assert_eq!(label(json!([rule("session", two), wrong, rule("userSettings", bash("c"))])), json!("A, B(), Bash(c)"));
        assert_eq!(at(&claude(&payload("Bash", json!({ "command": "x" }))), "/always"), Value::Null);
    }

    #[test]
    fn always_is_not_offered_for_what_was_not_read_whole() {
        let label = |asked: &Value, agent: &Agent| at(&body_of(asked, agent), "/always");
        let exact = many("語", MAX_ALWAYS - "Bash()".len());
        assert_eq!(label(&suggested(json!([rule("session", bash(&exact))])), &Agent::ClaudeCode), json!(format!("Bash({exact})")));
        assert_eq!(label(&suggested(json!([rule("session", bash(&format!("{exact}x")))])), &Agent::ClaudeCode), Value::Null);

        let good = suggested(json!([rule("session", bash("a"))]));
        assert!(label(&good, &Agent::ClaudeCode).is_string());
        assert_eq!(label(&good, &Agent::of(Some("codex"))), Value::Null);
        assert_eq!(label(&good, &Agent::of(Some("claude-code"))), json!("Bash(a)"));

        let with = |tool: &str, input: Value| {
            let mut asked = good.clone();
            asked["tool_name"] = json!(tool);
            asked["tool_input"] = input;
            let body = claude(&asked);
            assert!(takes(&body, "allow"));
            takes(&body, "always")
        };
        assert!(with("Bash", json!({ "command": many("a", 2000) })));
        assert!(!with("Bash", json!({ "command": many("a", 2001) })));
        assert!(!with("Bash", json!({ "command": relayed(&many("語", 3000)) })));
        let write = |content: String| with("Write", json!({ "file_path": "f", "content": content }));
        assert!(write(many("a\n", 40)));
        assert!(!write(many("a\n", 41)));
        assert!(!write(long_text()));
    }

    fn question(text: &str, options: usize) -> Value {
        let options: Vec<Value> = (0..options).map(|n| json!({ "label": format!("L{n}"), "description": "d" })).collect();
        json!({ "question": text, "options": options })
    }

    fn asks(questions: Value) -> Value {
        payload("AskUserQuestion", json!({ "questions": questions }))
    }

    #[test]
    fn a_question_is_one_that_can_be_answered_here() {
        let body = claude(&asks(json!([question("Which?", 2)])));
        let options = json!([{ "label": "L0", "description": "d" }, { "label": "L1", "description": "d" }]);
        assert_eq!(at(&body, "/questions"), json!([{ "text": "Which?", "multi": false, "options": options }]));
        assert_eq!((at(&body, "/kind"), at(&body, "/always"), at(&body, "/changes")), (json!("question"), Value::Null, Value::Null));
        let picked = |labels: Value| json!({ "kind": "answers", "answers": [{ "question": "Which?", "picked": labels }] });
        assert_eq!(checked(&body, picked(json!(["L1"]))), OK);
        for bad in [json!(["L2"]), json!(["L0", "L1"]), json!([])] {
            assert_eq!(checked(&body, picked(bad)), NOT_OFFERED);
        }
        for kind in ["allow", "deny", "always"] {
            assert!(!takes(&body, kind));
        }

        for (flag, multi) in [(json!(true), true), (json!(false), false), (json!("true"), false), (json!(1), false)] {
            let mut several = question("Which?", 3);
            several["multiSelect"] = flag;
            let body = claude(&asks(json!([several])));
            assert_eq!(at(&body, "/questions/0/multi"), json!(multi));
            assert_eq!(checked(&body, picked(json!(["L0", "L2"]))) == OK, multi);
        }
        // The options that have no label are not counted.
        let options = json!([{ "label": "A" }, { "label": "" }, { "label": 2 }, null, { "label": "B", "description": 1 }]);
        assert_eq!(
            at(&claude(&asks(json!([{ "question": "?", "options": options }]))), "/questions/0/options"),
            json!([{ "label": "A", "description": "" }, { "label": "B", "description": "" }])
        );
    }

    #[test]
    fn any_other_question_is_a_permission() {
        let no_labels = json!([{ "question": "?", "options": [{ "label": "" }, {}, "A"] }]);
        let permissions = [
            asks(json!([question("?", 1)])),
            asks(json!([question("?", 0)])),
            asks(json!([question("", 2)])),
            asks(json!([{ "question": 3, "options": [] }])),
            asks(json!([question("Which of…", 2)])),
            asks(no_labels),
            asks(json!([])),
            asks(json!({})),
            asks(json!([null])),
            asks(json!([question("?", 2), question("!", 1)])),
            payload("AskUser", json!({ "questions": [question("?", 2)] })),
        ];
        for asked in permissions {
            let body = claude(&asked);
            assert_eq!(at(&body, "/kind"), json!("permission"), "{asked}");
            assert!(takes(&body, "allow") && takes(&body, "deny") && !takes(&body, "always"));
        }
        let codex = body_of(&asks(json!([question("?", 2)])), &Agent::of(Some("codex")));
        assert_eq!((at(&codex, "/kind"), at(&codex, "/questions")), (json!("permission"), json!([])));
        assert!(takes(&codex, "allow"));
    }

    #[test]
    fn a_question_past_the_bounds_is_left_to_the_island() {
        let of = |count: usize, options: usize| {
            let asked: Vec<Value> = (0..count).map(|n| question(&format!("{n}?"), options)).collect();
            claude(&asks(json!(asked))).is_some()
        };
        assert!(of(4, 8) && !of(5, 2) && !of(1, 9));
        assert!(claude(&asks(json!([question(&many("é", MAX_QUESTION), 2)]))).is_some());
        assert_eq!(claude(&asks(json!([question(&many("é", MAX_QUESTION + 1), 2)]))), None);
        let label = |label: String| claude(&asks(json!([{ "question": "?", "options": [{ "label": "A" }, { "label": label }] }])));
        assert!(label(many("é", MAX_LABEL)).is_some());
        assert_eq!(label(many("é", MAX_LABEL + 1)), None);
        // A description is only cut.
        let told = json!([{ "question": "?", "options": [{ "label": "A", "description": many("d", 900) }, { "label": "B" }] }]);
        assert!(claude(&asks(told)).is_some());
        assert_eq!(claude(&asks(json!([question("Same?", 2), question("Same?", 3)]))), None);
    }

    fn lines(body: &Option<Body>) -> Vec<String> {
        let one = |line: &Value| {
            let sign = if line["kind"] == json!("added") { '+' } else { '-' };
            format!("{sign}{}", line["text"].as_str().unwrap_or_default())
        };
        at(body, "/changes/lines").as_array().map(|lines| lines.iter().map(one).collect()).unwrap_or_default()
    }

    /// Added, removed and cut.
    fn counts(body: &Option<Body>) -> (Value, Value, Value) {
        (at(body, "/changes/added"), at(body, "/changes/removed"), at(body, "/changes/cut"))
    }

    fn edit(old: &str, new: &str) -> Value {
        json!({ "file_path": "src/a.rs", "old_string": old, "new_string": new })
    }

    #[test]
    fn an_edit_shows_what_it_changes() {
        let old: Vec<String> = (0..10).map(|n| format!("line {n}")).collect();
        let body = claude(&payload("Edit", edit(&old.join("\n"), &old.join("\r\n").replace("line 4", "four"))));
        assert_eq!(lines(&body), ["-line 4", "+four"]);
        assert_eq!(counts(&body), (json!(1), json!(1), json!(false)));
        assert_eq!((at(&body, "/changes/path"), at(&body, "/what/text")), (json!("src/a.rs"), json!("src/a.rs")));
        assert_eq!(at(&body, "/changes/isNew"), json!(false));

        let edits = json!({ "file_path": "f", "edits": [edit("a\nb", "a\nB"), edit("", "x"), edit("x", ""), edit("same", "same")] });
        let body = claude(&payload("MultiEdit", edits));
        assert_eq!(lines(&body), ["-b", "+B", "+x", "-x"]);
        assert_eq!(counts(&body), (json!(2), json!(2), json!(false)));
        let odd = claude(&payload("MultiEdit", json!({ "file_path": "f", "edits": [edit("a", "b"), { "old_string": "c" }] })));
        assert_eq!((lines(&odd).len(), counts(&odd).2), (2, json!(true)));

        let body = claude(&payload("Write", json!({ "file_path": "f", "content": "one\ntwo\n" })));
        assert_eq!(lines(&body), ["+one", "+two"]);
        assert_eq!(at(&body, "/changes/isNew"), json!(true));

        for (tool, input) in [
            ("Edit", edit("a", "a")),
            ("Edit", edit("a", "a\n")),
            ("Edit", edit("", "")),
            ("Edit", json!({ "file_path": "f", "old_string": "a" })),
            ("Edit", json!({ "old_string": "a", "new_string": "b" })),
            ("MultiEdit", json!({ "file_path": "f", "edits": [edit("a", "a")] })),
            ("MultiEdit", json!({ "file_path": "f", "edits": [] })),
            ("Write", json!({ "file_path": "f", "content": "" })),
            ("Write", json!({ "file_path": "f" })),
            ("NotebookEdit", edit("a", "b")),
        ] {
            let body = claude(&payload(tool, input));
            assert!(body.is_some());
            assert_eq!(at(&body, "/changes"), Value::Null, "{tool}");
        }
    }

    #[test]
    fn an_edit_that_is_not_all_there_says_so() {
        let write = |content: &str| claude(&payload("Write", json!({ "file_path": "f", "content": content })));
        let body = write(&many("x\n", 41));
        assert_eq!((lines(&body).len(), counts(&body)), (40, (json!(41), json!(0), json!(true))));
        let edits: Vec<Value> = (0..30).map(|n| edit(&format!("old {n}"), &format!("new {n}"))).collect();
        let body = claude(&payload("MultiEdit", json!({ "file_path": "f", "edits": edits })));
        assert_eq!((lines(&body).len(), counts(&body)), (40, (json!(30), json!(30), json!(true))));
        let body = write(&many("x", 301));
        assert_eq!((lines(&body), counts(&body).2), (vec![format!("+{}", many("x", 300))], json!(true)));

        // Cut by the relay, in few and short lines.
        let long = long_text();
        let body = write(&long);
        assert!(lines(&body).len() < MAX_LINES && counts(&body).2 == json!(true));
        for (old, new) in [(long.as_str(), "b"), ("a", long.as_str())] {
            let body = claude(&payload("Edit", edit(old, new)));
            assert_eq!(counts(&body).2, json!(true));
            assert!(takes(&body, "allow") && takes(&body, "deny"));
            let body = claude(&payload("MultiEdit", json!({ "file_path": "f", "edits": [edit("a", "b"), edit(old, new)] })));
            assert_eq!(counts(&body).2, json!(true));
        }
        // What differs is past the cut: nothing of it could be shown.
        assert_eq!(claude(&payload("Edit", edit(&long, &long))), None);
        assert_eq!(claude(&payload("MultiEdit", json!({ "file_path": "f", "edits": [edit(&long, &long)] }))), None);
    }

    #[test]
    fn the_folder_is_the_sessions() {
        let of = |cwd: Value| {
            let body = claude(&json!({ "tool_name": "Bash", "tool_input": { "command": "ls" }, "cwd": cwd }));
            (at(&body, "/folder"), at(&body, "/path"))
        };
        assert_eq!(of(json!("C:\\work\\app\\")), (json!("app"), json!("C:\\work\\app\\")));
        assert_eq!(of(json!("/home/me/app")), (json!("app"), json!("/home/me/app")));
        for none in [json!(null), json!(3), json!("")] {
            assert_eq!(of(none), (json!(""), json!("")));
        }
        let deep = format!("/{}/app", many("d", 1500));
        assert_eq!(of(json!(deep)).0, json!("app"));
        assert_eq!(of(json!(many("d", MAX_FOLDER + 1))), (Value::Null, Value::Null));
    }

    #[test]
    fn a_body_is_small() {
        let bytes = |body: &Option<Body>| body.as_ref().and_then(Body::bytes).unwrap_or(usize::MAX);
        let name = many("n", 5000);
        let wide = many(&format!("{}\n", many("a", 400)), 50);
        for (tool, input) in [
            (name.as_str(), json!({ "command": many("a", 5000) })),
            ("Write", json!({ "file_path": many("f", 5000), "content": wide })),
            ("MultiEdit", json!({ "file_path": "f", "edits": vec![edit(&wide, "b"); 50] })),
        ] {
            let body = claude(&payload(tool, input));
            assert!(body.is_some() && bytes(&body) < MAX_BODY, "{tool}");
        }
        let body = claude(&payload(&name, json!({ "command": "a" })));
        assert_eq!(at(&body, "/tool").as_str().map(length), Some(64));
        let whole: Vec<Value> = (0..MAX_QUESTIONS)
            .map(|n| {
                let options = vec![json!({ "label": many("l", MAX_LABEL), "description": many("d", 2000) }); MAX_OPTIONS];
                json!({ "question": format!("{n}{}", many("q", MAX_QUESTION - 1)), "options": options })
            })
            .collect();
        let body = claude(&asks(json!(whole)));
        assert!(body.is_some() && bytes(&body) < MAX_BODY);
        // More bytes than characters: past the bound there is no body.
        let heavy = many(&format!("{}\n", many("🦊", 300)), 40);
        assert_eq!(claude(&payload("Write", json!({ "file_path": "f", "content": heavy }))), None);
    }

    /// Every text that is sent back is drawn whole.
    #[test]
    fn what_is_sent_back_is_what_was_asked() {
        let (text, label) = (many("q", MAX_QUESTION), many("l", MAX_LABEL));
        let body = claude(&asks(json!([{ "question": text, "options": [{ "label": label }, { "label": "B" }] }])));
        assert_eq!((at(&body, "/questions/0/text"), at(&body, "/questions/0/options/0/label")), (json!(text), json!(label)));
        let answer = json!({ "kind": "answers", "answers": [{ "question": text, "picked": [label] }] });
        assert_eq!(checked(&body, answer), OK);
    }

    #[test]
    fn an_answer_is_said_as_the_island_says_it() {
        let mut several = question("Several?", 3);
        several["multiSelect"] = json!(true);
        let body = claude(&asks(json!([question("One?", 2), several])));
        let said = |answer: Value| body.as_ref().zip(parse_answer(&answer)).map(|(body, answer)| body.said(&answer));
        let answers = json!({ "kind": "answers", "answers": [
            { "question": "Several?", "picked": ["L2", "L0"] }, { "question": "One?", "picked": ["L1"] },
        ] });
        assert_eq!(checked(&body, answers.clone()), OK);
        let map = HashMap::from([("One?".to_string(), json!("L1")), ("Several?".to_string(), json!(["L2", "L0"]))]);
        assert!(said(answers) == Some(Said::Answers(map)));
        for word in ["allow", "deny", "always"] {
            assert!(said(json!({ "kind": word })) == Some(Said::Decision(word)));
        }
    }

    #[test]
    fn debug_says_nothing_of_a_body() {
        let mut asked = suggested(json!([rule("session", bash("MARKER"))]));
        asked["cwd"] = json!("/MARKER/MARKER");
        asked["tool_name"] = json!("MARKER");
        asked["tool_input"] = json!({ "command": "MARKER" });
        let options = json!([{ "label": "MARKER", "description": "MARKER" }, { "label": "B" }]);
        let bodies = [
            claude(&asked),
            claude(&payload("MARKER", json!({ "MARKER": "MARKER" }))),
            claude(&payload("Edit", json!({ "file_path": "MARKER", "old_string": "MARKER", "new_string": "x MARKER" }))),
            claude(&payload("Write", json!({ "file_path": "MARKER", "content": "MARKER" }))),
            claude(&asks(json!([{ "question": "MARKER", "options": options }]))),
        ];
        for body in bodies {
            let said = format!("{body:?}");
            assert!(body.is_some() && drawn(&body).to_string().contains("MARKER"));
            assert!(!said.contains("MARKER"), "{said}");
        }
    }
}
