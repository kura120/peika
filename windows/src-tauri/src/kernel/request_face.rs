// What the request window draws, and what it may answer: the bounds, the shapes
// and the checks.
//
// This file is pure and must stay so: no window, no task, no file and no clock.
// Whatever is drawn is built by a function here that cuts it to its bounds, and
// nothing here is read from text by a derive. `Debug` says how long a text is
// and never what it is. tests/request-window.test.mjs reads this file.

// Nothing feeds the window in a release build yet.
#![cfg_attr(not(debug_assertions), allow(dead_code))]

use std::fmt;

use serde::Serialize;
use serde_json::{Map, Value};

const VERSION: u32 = 1;

// The bounds, in characters or in pieces.
pub const MAX_WHAT: usize = 2000;
const MAX_PATH: usize = 400;
const MAX_FOLDER: usize = 120;
const MAX_TOOL: usize = 64;
pub(super) const MAX_ALWAYS: usize = 200;
const MAX_TITLE: usize = 200;
pub(super) const MAX_LINES: usize = 40;
const MAX_LINE: usize = 300;
pub(super) const MAX_QUESTIONS: usize = 4;
pub(super) const MAX_QUESTION: usize = 500;
pub(super) const MAX_OPTIONS: usize = 8;
pub(super) const MAX_LABEL: usize = 120;
const MAX_DESCRIPTION: usize = 300;

/// Where a tool says what it works on, the first one that is text
/// (`approvalTarget` in src/island/hooks.ts).
pub(super) const TARGETS: [&str; 7] = ["command", "file_path", "path", "url", "query", "pattern", "prompt"];

/// The first `max` characters, and whether there were more. A text that the
/// relay cut has 2000 of them and a `…`, so it has more than any bound here.
fn first(text: &str, max: usize) -> (String, bool) {
    match text.char_indices().nth(max) {
        Some((at, _)) => (text.get(..at).unwrap_or_default().to_string(), true),
        None => (text.to_string(), false),
    }
}

/// The same, for a text that has no mark of its own for the cut: it ends with `…`.
fn short(text: &str, max: usize) -> String {
    match first(text, max) {
        (whole, false) => whole,
        (_, true) => first(text, max.saturating_sub(1)).0 + "…",
    }
}

fn length(text: &str) -> usize {
    text.chars().count()
}

/// A public id: `r-` and a number, the one way it is written.
pub fn is_public_id(id: &str) -> bool {
    id.strip_prefix("r-").is_some_and(|n| {
        (1..=20).contains(&n.len()) && n.bytes().all(|c| c.is_ascii_digit()) && !n.starts_with('0')
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Permission,
    Question,
}

/// The command, the file or the address, as it was given.
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct What {
    text: String,
    pub(super) cut: bool,
}

impl What {
    pub fn new(text: &str) -> What {
        let (text, cut) = first(text, MAX_WHAT);
        What { text, cut }
    }

    /// From a tool's input: what it works on, or all of it when no field says.
    pub fn of_input(input: &Value) -> What {
        let target = TARGETS.iter().find_map(|name| input.get(name).and_then(Value::as_str));
        match target {
            Some(target) => What::new(target),
            None => What::new(&input.to_string()),
        }
    }
}

impl fmt::Debug for What {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "What({}, cut: {})", length(&self.text), self.cut)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum LineKind {
    Added,
    Removed,
}

#[derive(Clone, PartialEq, Eq, Serialize)]
pub(super) struct Line {
    kind: LineKind,
    text: String,
}

impl fmt::Debug for Line {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}({})", self.kind, length(&self.text))
    }
}

/// What an edit changes: the old lines, then the new ones.
#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    path: String,
    pub(super) added: usize,
    pub(super) removed: usize,
    is_new: bool,
    pub(super) cut: bool,
    pub(super) lines: Vec<Line>,
}

impl Changes {
    /// The lines that both share at their start and at their end are left out.
    pub fn between(path: &str, old: &str, new: &str, is_new: bool) -> Changes {
        let (old, new): (Vec<&str>, Vec<&str>) = (old.lines().collect(), new.lines().collect());
        let start = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
        let left = |lines: &[&str]| lines.len().saturating_sub(start);
        let most = left(&old).min(left(&new));
        let end = old.iter().rev().zip(new.iter().rev()).take(most).take_while(|(a, b)| a == b).count();
        let (removed, added) = (left(&old).saturating_sub(end), left(&new).saturating_sub(end));

        let gone = old.iter().skip(start).take(removed).map(|text| (LineKind::Removed, *text));
        let come = new.iter().skip(start).take(added).map(|text| (LineKind::Added, *text));
        let mut cut = removed.saturating_add(added) > MAX_LINES;
        let lines = gone
            .chain(come)
            .take(MAX_LINES)
            .map(|(kind, text)| {
                let (text, longer) = first(text, MAX_LINE);
                cut |= longer;
                Line { kind, text }
            })
            .collect();
        Changes { path: short(path, MAX_PATH), added, removed, is_new, cut, lines }
    }
}

impl fmt::Debug for Changes {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Changes(+{} -{}, cut: {}, {:?})", self.added, self.removed, self.cut, self.lines)
    }
}

/// One answer a question offers.
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct Choice {
    label: String,
    description: String,
}

impl Choice {
    pub fn new(label: &str, description: &str) -> Choice {
        Choice { label: short(label, MAX_LABEL), description: short(description, MAX_DESCRIPTION) }
    }
}

impl fmt::Debug for Choice {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Choice({}, {})", length(&self.label), length(&self.description))
    }
}

#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct Question {
    pub(super) text: String,
    pub(super) multi: bool,
    options: Vec<Choice>,
}

impl Question {
    pub fn new(text: &str, multi: bool, options: Vec<Choice>) -> Question {
        Question { text: short(text, MAX_QUESTION), multi, options: options.into_iter().take(MAX_OPTIONS).collect() }
    }
}

impl fmt::Debug for Question {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Question({}, multi: {}, {:?})", length(&self.text), self.multi, self.options)
    }
}

/// What every request has.
pub struct About<'a> {
    pub id: &'a str,
    pub title: &'a str,
    /// The session's folder, in full.
    pub folder: &'a str,
    pub tool: &'a str,
}

/// The oldest request: all that is drawn of it.
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct Head {
    id: String,
    kind: Kind,
    title: String,
    folder: String,
    path: String,
    tool: String,
    what: What,
    changes: Option<Changes>,
    always: Option<String>,
    questions: Vec<Question>,
}

impl Head {
    /// Nothing when the id is not a public one.
    pub fn permission(about: &About, what: What, changes: Option<Changes>, always: Option<&str>) -> Option<Head> {
        let always = always.map(|rule| short(rule, MAX_ALWAYS));
        Head::of(about, Kind::Permission, what, changes, always, Vec::new())
    }

    /// Nothing when the id is not a public one, or nothing is asked.
    pub fn question(about: &About, questions: Vec<Question>) -> Option<Head> {
        if questions.is_empty() {
            return None;
        }
        let questions = questions.into_iter().take(MAX_QUESTIONS).collect();
        Head::of(about, Kind::Question, What::new(""), None, None, questions)
    }

    fn of(
        about: &About,
        kind: Kind,
        what: What,
        changes: Option<Changes>,
        always: Option<String>,
        questions: Vec<Question>,
    ) -> Option<Head> {
        let last = about.folder.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or_default();
        is_public_id(about.id).then(|| Head {
            id: about.id.to_string(),
            kind,
            title: short(about.title, MAX_TITLE),
            folder: short(last, MAX_FOLDER),
            path: short(about.folder, MAX_PATH),
            tool: short(about.tool, MAX_TOOL),
            what,
            changes,
            always,
            questions,
        })
    }

    pub fn id(&self) -> &str {
        &self.id
    }
}

impl fmt::Debug for Head {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Head")
            .field("id", &self.id)
            .field("kind", &self.kind)
            .field("title", &length(&self.title))
            .field("folder", &length(&self.folder))
            .field("path", &length(&self.path))
            .field("tool", &length(&self.tool))
            .field("what", &self.what)
            .field("changes", &self.changes)
            .field("always", &self.always.as_deref().map(length))
            .field("questions", &self.questions)
            .finish()
    }
}

/// What waits: the oldest, whole, and how many there are.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Face {
    total: usize,
    head: Option<Head>,
}

impl Face {
    pub fn new(total: usize, head: Option<Head>) -> Face {
        // Never a request that is not counted.
        let total = total.max(usize::from(head.is_some()));
        Face { total, head }
    }

    pub fn head(&self) -> Option<&Head> {
        self.head.as_ref()
    }
}

/// The page's words, in the language in force.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Words {
    pub allow: String,
    pub deny: String,
    pub always: String,
    pub always_allow: String,
    pub position: String,
    pub cut: String,
    pub hidden: String,
    pub more: String,
    pub announce: String,
    pub send: String,
    pub choose_one: String,
    pub choose_many: String,
}

/// What the page is given when it asks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Pull {
    version: u32,
    revision: u64,
    placement: u64,
    language: &'static str,
    dir: &'static str,
    words: Words,
    total: usize,
    head: Option<Head>,
}

impl Pull {
    pub fn new(revision: u64, placement: u64, language: &'static str, words: Words, face: Face) -> Pull {
        let dir = if language == "ar" { "rtl" } else { "ltr" };
        Pull { version: VERSION, revision, placement, language, dir, words, total: face.total, head: face.head }
    }
}

/// Why an answer is not taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    NotTheWindow,
    NoSuchRequest,
    NotOffered,
    NotUnderstood,
}

impl Refusal {
    pub fn words(self) -> &'static str {
        match self {
            Refusal::NotTheWindow => "not the request window",
            Refusal::NoSuchRequest => "no such request",
            Refusal::NotOffered => "not offered",
            Refusal::NotUnderstood => "not understood",
        }
    }
}

/// What was picked for one question.
#[derive(Clone, PartialEq, Eq)]
pub struct Picked {
    pub(super) question: String,
    pub(super) labels: Vec<String>,
}

impl fmt::Debug for Picked {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Picked({}, {} labels)", length(&self.question), self.labels.len())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    Allow,
    Deny,
    Always,
    Answers(Vec<Picked>),
}

/// What a page sent, read here once: one of the four forms, with nothing more
/// and nothing less.
pub fn parse_answer(value: &Value) -> Option<Answer> {
    let sent = value.as_object()?;
    let kind = sent.get("kind")?.as_str()?;
    if kind == "answers" {
        let answers = sent.get("answers")?.as_array()?;
        if sent.len() != 2 || answers.len() > MAX_QUESTIONS {
            return None;
        }
        return answers.iter().map(parse_picked).collect::<Option<_>>().map(Answer::Answers);
    }
    let click = [("allow", Answer::Allow), ("deny", Answer::Deny), ("always", Answer::Always)]
        .into_iter()
        .find_map(|(name, answer)| (name == kind).then_some(answer));
    click.filter(|_| sent.len() == 1)
}

fn parse_picked(value: &Value) -> Option<Picked> {
    let sent: &Map<String, Value> = value.as_object()?;
    let labels = sent.get("picked")?.as_array()?;
    if sent.len() != 2 || labels.len() > MAX_OPTIONS {
        return None;
    }
    Some(Picked {
        question: bounded(sent.get("question")?, MAX_QUESTION)?,
        labels: labels.iter().map(|label| bounded(label, MAX_LABEL)).collect::<Option<_>>()?,
    })
}

/// A text that is not longer than `max`.
fn bounded(value: &Value, max: usize) -> Option<String> {
    let text = value.as_str()?;
    text.char_indices().nth(max).is_none().then(|| text.to_string())
}

/// Whether the request offers that answer.
pub fn check(head: &Head, answer: &Answer) -> Result<(), Refusal> {
    let offered = match (head.kind, answer) {
        (Kind::Permission, Answer::Allow | Answer::Deny) => true,
        (Kind::Permission, Answer::Always) => head.always.is_some(),
        (Kind::Question, Answer::Answers(answers)) => answered(&head.questions, answers),
        (Kind::Permission, Answer::Answers(_)) => false,
        (Kind::Question, Answer::Allow | Answer::Deny | Answer::Always) => false,
    };
    if offered {
        Ok(())
    } else {
        Err(Refusal::NotOffered)
    }
}

/// Each question once, with labels it offers.
fn answered(questions: &[Question], answers: &[Picked]) -> bool {
    let mut left: Vec<&Picked> = answers.iter().collect();
    let all = questions.iter().all(|question| {
        let Some(at) = left.iter().position(|picked| picked.question == question.text) else { return false };
        fits(question, left.remove(at))
    });
    all && left.is_empty()
}

fn fits(question: &Question, picked: &Picked) -> bool {
    let labels = &picked.labels;
    let offered = labels.iter().all(|label| question.options.iter().any(|option| option.label == *label));
    let twice = labels.iter().enumerate().any(|(at, label)| labels.iter().take(at).any(|before| before == label));
    let enough = if question.multi { !labels.is_empty() } else { labels.len() == 1 };
    offered && !twice && enough
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const ABOUT: About = About { id: "r-3", title: "Claude Code wants to run a command", folder: "C:\\work\\app\\", tool: "Bash" };

    fn many(text: &str, count: usize) -> String {
        text.repeat(count)
    }

    fn written(value: &impl Serialize) -> Value {
        serde_json::to_value(value).unwrap_or_default()
    }

    fn at(value: &Value, path: &str) -> Value {
        value.pointer(path).cloned().unwrap_or_default()
    }

    fn permission(always: Option<&str>) -> Option<Head> {
        Head::permission(&ABOUT, What::new("npm test"), None, always)
    }

    fn question() -> Option<Head> {
        let options = || vec![Choice::new("A", "the first"), Choice::new("B", "")];
        Head::question(&ABOUT, vec![Question::new("One?", false, options()), Question::new("Several?", true, options())])
    }

    /// `check`, for a head that is there.
    fn checked(head: Option<Head>, answer: &Value) -> Option<Result<(), Refusal>> {
        Some(check(&head?, &parse_answer(answer)?))
    }

    const NOT_OFFERED: Option<Result<(), Refusal>> = Some(Err(Refusal::NotOffered));

    #[test]
    fn a_text_is_cut_by_characters_and_never_inside_one() {
        for one in ["a", "é", "語", "🦊"] {
            let exact = What::new(&many(one, MAX_WHAT));
            assert_eq!((exact.text, exact.cut), (many(one, MAX_WHAT), false), "{one}");
            let more = What::new(&many(one, MAX_WHAT + 1));
            assert_eq!((more.text, more.cut), (many(one, MAX_WHAT), true), "{one}");
        }
        // As the relay cuts one.
        let relay = What::new(&format!("{}…", many("a", MAX_WHAT)));
        assert_eq!((relay.text, relay.cut), (many("a", MAX_WHAT), true));
        assert_eq!(What::new("wait…"), What { text: "wait…".into(), cut: false });
        assert_eq!(What::new(""), What { text: String::new(), cut: false });
    }

    #[test]
    fn every_other_text_is_bounded_and_ends_with_a_mark() {
        for one in ["a", "語", "🦊"] {
            let long = |max: usize| (many(one, max), many(one, max + 1), many(one, max - 1) + "…");

            for (path, max) in [("/title", MAX_TITLE), ("/folder", MAX_FOLDER), ("/path", MAX_PATH), ("/tool", MAX_TOOL), ("/always", MAX_ALWAYS)] {
                let (whole, over, cut) = long(max);
                for (given, got) in [(&whole, &whole), (&over, &cut)] {
                    let about = About { id: "r-1", title: given, folder: given, tool: given };
                    let made = written(&Head::permission(&about, What::new("x"), None, Some(given)));
                    assert_eq!(at(&made, path), json!(got), "{path}");
                }
            }

            for (path, max) in [("/label", MAX_LABEL), ("/description", MAX_DESCRIPTION)] {
                let (whole, over, cut) = long(max);
                assert_eq!(at(&written(&Choice::new(&whole, &whole)), path), json!(whole));
                assert_eq!(at(&written(&Choice::new(&over, &over)), path), json!(cut));
            }
            let (whole, over, cut) = long(MAX_QUESTION);
            assert_eq!(Question::new(&whole, false, vec![]).text, whole);
            assert_eq!(Question::new(&over, false, vec![]).text, cut);
        }
    }

    #[test]
    fn there_are_only_so_many_lines_questions_and_options() {
        let options = vec![Choice::new("a", "b"); MAX_OPTIONS + 1];
        assert_eq!(Question::new("?", true, options).options.len(), MAX_OPTIONS);
        let asked = vec![Question::new("?", true, vec![]); MAX_QUESTIONS + 1];
        assert_eq!(Head::question(&ABOUT, asked).map(|head| head.questions.len()), Some(MAX_QUESTIONS));
        assert_eq!(Head::question(&ABOUT, vec![]), None);

        let exact = Changes::between("f", "", &many("x\n", MAX_LINES), true);
        assert_eq!((exact.added, exact.lines.len(), exact.cut), (MAX_LINES, MAX_LINES, false));
        let more = Changes::between("f", "", &many("x\n", MAX_LINES + 1), true);
        assert_eq!((more.added, more.lines.len(), more.cut), (MAX_LINES + 1, MAX_LINES, true));

        let wide = Changes::between("f", &many("語", MAX_LINE), "", false);
        assert_eq!((wide.lines.first().map(|line| length(&line.text)), wide.cut), (Some(MAX_LINE), false));
        let wider = Changes::between("f", &many("語", MAX_LINE + 1), "", false);
        assert_eq!((wider.lines.first().map(|line| length(&line.text)), wider.cut), (Some(MAX_LINE), true));
        assert_eq!(length(&Changes::between(&many("a", MAX_PATH + 1), "", "", false).path), MAX_PATH);
    }

    #[test]
    fn a_whole_request_at_every_bound_is_small() {
        let wide = |max: usize| many("a", max + 5);
        let (title, folder, tool) = (wide(MAX_TITLE), wide(MAX_PATH), wide(MAX_TOOL));
        let about = About { id: "r-1", title: &title, folder: &folder, tool: &tool };
        let lines = many(&format!("{}\n", wide(MAX_LINE)), MAX_LINES + 5);
        let changes = Changes::between(&folder, "", &lines, false);
        let head = Head::permission(&about, What::new(&wide(MAX_WHAT)), Some(changes), Some(&wide(MAX_ALWAYS)));
        assert!(written(&head).to_string().len() < 30_000);

        let options = vec![Choice::new(&wide(MAX_LABEL), &wide(MAX_DESCRIPTION)); MAX_OPTIONS];
        let questions = vec![Question::new(&wide(MAX_QUESTION), true, options); MAX_QUESTIONS];
        assert!(written(&Head::question(&about, questions)).to_string().len() < 30_000);
    }

    #[test]
    fn an_edit_shows_the_lines_that_differ() {
        let changes = Changes::between("a.rs", "one\ntwo\nthree\nfour", "one\n2\n2b\nfour", false);
        let lines: Vec<_> = changes.lines.iter().map(|line| (line.kind, line.text.as_str())).collect();
        assert_eq!(
            lines,
            [(LineKind::Removed, "two"), (LineKind::Removed, "three"), (LineKind::Added, "2"), (LineKind::Added, "2b")]
        );
        assert_eq!((changes.added, changes.removed, changes.cut), (2, 2, false));
        // A line repeated: nothing is counted from both ends.
        let again = Changes::between("a", "x\nx", "x\nx\nx", false);
        assert_eq!((again.added, again.removed, again.lines.len()), (1, 0, 1));
        let same = Changes::between("a", "x\ny", "x\ny", false);
        assert_eq!((same.added, same.removed, same.lines.len()), (0, 0, 0));
    }

    #[test]
    fn a_tool_is_drawn_by_what_it_works_on_or_by_its_input() {
        assert_eq!(What::of_input(&json!({ "url": "u", "command": "c" })), What::new("c"));
        assert_eq!(What::of_input(&json!({ "command": 3, "pattern": "p" })), What::new("p"));
        assert_eq!(What::of_input(&json!({ "title": "t" })), What::new(r#"{"title":"t"}"#));
        assert_eq!(What::of_input(&Value::Null), What::new("null"));
        assert!(What::of_input(&json!({ "title": many("x", MAX_WHAT) })).cut);
    }

    #[test]
    fn a_public_id_is_written_one_way() {
        for good in ["r-1", "r-10", "r-3", "r-18446744073709551615"] {
            assert!(is_public_id(good), "{good}");
        }
        for bad in ["", "r-", "r-0", "r-01", "R-1", "r-1 ", " r-1", "1234-5", "r-1a", "r--1", "r-+1", "r-١", "r-184467440737095516150"] {
            assert!(!is_public_id(bad), "{bad:?}");
            let about = About { id: bad, ..ABOUT };
            assert_eq!(Head::permission(&about, What::new("x"), None, None), None, "{bad:?}");
        }
    }

    #[test]
    fn an_answer_is_one_of_four_forms() {
        assert_eq!(parse_answer(&json!({ "kind": "allow" })), Some(Answer::Allow));
        assert_eq!(parse_answer(&json!({ "kind": "deny" })), Some(Answer::Deny));
        assert_eq!(parse_answer(&json!({ "kind": "always" })), Some(Answer::Always));
        let picked = Picked { question: "q".into(), labels: vec!["a".into(), "b".into()] };
        assert_eq!(
            parse_answer(&json!({ "kind": "answers", "answers": [{ "question": "q", "picked": ["a", "b"] }] })),
            Some(Answer::Answers(vec![picked]))
        );

        let one = |question: &str, picked: Value| json!({ "kind": "answers", "answers": [{ "question": question, "picked": picked }] });
        assert!(parse_answer(&one(&many("語", MAX_QUESTION), json!([many("語", MAX_LABEL)]))).is_some());
        let entry = json!({ "question": "q", "picked": ["a"] });
        for bad in [
            json!(null),
            json!("allow"),
            json!(["allow"]),
            json!({}),
            json!({ "kind": "Allow" }),
            json!({ "kind": "yes" }),
            json!({ "kind": 1 }),
            json!({ "kind": "allow", "id": "r-1" }),
            json!({ "kind": "allow", "answers": [] }),
            json!({ "kind": "answers" }),
            json!({ "kind": "answers", "answers": {} }),
            json!({ "kind": "answers", "answers": [entry.clone()], "more": 1 }),
            json!({ "kind": "answers", "answers": ["q"] }),
            json!({ "kind": "answers", "answers": [{ "question": "q" }] }),
            json!({ "kind": "answers", "answers": [{ "picked": ["a"] }] }),
            json!({ "kind": "answers", "answers": [{ "question": "q", "picked": ["a"], "x": 1 }] }),
            json!({ "kind": "answers", "answers": [{ "question": 1, "picked": ["a"] }] }),
            json!({ "kind": "answers", "answers": vec![entry; MAX_QUESTIONS + 1] }),
            one("q", json!("a")),
            one("q", json!([1])),
            one("q", json!(vec!["a"; MAX_OPTIONS + 1])),
            one("q", json!([many("a", MAX_LABEL + 1)])),
            one(&many("a", MAX_QUESTION + 1), json!(["a"])),
        ] {
            assert_eq!(parse_answer(&bad), None, "{bad}");
        }
    }

    #[test]
    fn a_permission_takes_what_it_offers() {
        for kind in ["allow", "deny"] {
            assert_eq!(checked(permission(None), &json!({ "kind": kind })), Some(Ok(())));
            assert_eq!(checked(question(), &json!({ "kind": kind })), NOT_OFFERED);
        }
        assert_eq!(checked(permission(Some("Bash(x)")), &json!({ "kind": "always" })), Some(Ok(())));
        assert_eq!(checked(permission(None), &json!({ "kind": "always" })), NOT_OFFERED);
        assert_eq!(checked(question(), &json!({ "kind": "always" })), NOT_OFFERED);
        assert_eq!(checked(permission(None), &json!({ "kind": "answers", "answers": [] })), NOT_OFFERED);
    }

    #[test]
    fn a_question_takes_an_answer_to_each_of_its_questions() {
        let answers = |one: Value, several: Value| {
            json!({ "kind": "answers", "answers": [
                { "question": "One?", "picked": one }, { "question": "Several?", "picked": several },
            ] })
        };
        assert_eq!(checked(question(), &answers(json!(["A"]), json!(["A", "B"]))), Some(Ok(())));
        assert_eq!(checked(question(), &answers(json!(["B"]), json!(["B"]))), Some(Ok(())));
        for bad in [
            answers(json!(["C"]), json!(["A"])),
            answers(json!(["A", "B"]), json!(["A"])),
            answers(json!(["A", "A"]), json!(["A"])),
            answers(json!([]), json!(["A"])),
            answers(json!(["A"]), json!([])),
            answers(json!(["A"]), json!(["A", "A"])),
            answers(json!(["A"]), json!(["A", "C"])),
            json!({ "kind": "answers", "answers": [] }),
            json!({ "kind": "answers", "answers": [{ "question": "One?", "picked": ["A"] }] }),
            json!({ "kind": "answers", "answers": [
                { "question": "One?", "picked": ["A"] }, { "question": "Other?", "picked": ["A"] },
            ] }),
            json!({ "kind": "answers", "answers": [
                { "question": "One?", "picked": ["A"] }, { "question": "One?", "picked": ["A"] },
                { "question": "Several?", "picked": ["A"] },
            ] }),
        ] {
            assert_eq!(checked(question(), &bad), NOT_OFFERED, "{bad}");
        }
    }

    #[test]
    fn an_empty_pull_is_written_as_the_page_reads_it() {
        let empty = Pull::new(0, 0, "en", Words::default(), Face::default());
        assert_eq!(
            serde_json::to_string(&empty).unwrap_or_default(),
            concat!(
                r#"{"version":1,"revision":0,"placement":0,"language":"en","dir":"ltr","words":{"allow":"","deny":"","#,
                r#""always":"","alwaysAllow":"","position":"","cut":"","hidden":"","more":"","announce":"","send":"","#,
                r#""chooseOne":"","chooseMany":""},"total":0,"head":null}"#
            )
        );
        let arabic = written(&Pull::new(7, 2, "ar", Words::default(), Face::new(0, permission(None))));
        assert_eq!((at(&arabic, "/dir"), at(&arabic, "/total")), (json!("rtl"), json!(1)));
    }

    #[test]
    fn a_request_has_the_keys_the_page_reads_and_no_other() {
        let changes = Changes::between("f", "a", "b", false);
        assert_eq!(
            written(&Head::permission(&ABOUT, What::new("f"), Some(changes), Some("Edit"))),
            json!({
                "id": "r-3", "kind": "permission", "title": "Claude Code wants to run a command",
                "folder": "app", "path": "C:\\work\\app\\", "tool": "Bash",
                "what": { "text": "f", "cut": false },
                "changes": { "path": "f", "added": 1, "removed": 1, "isNew": false, "cut": false,
                    "lines": [{ "kind": "removed", "text": "a" }, { "kind": "added", "text": "b" }] },
                "always": "Edit", "questions": [],
            })
        );
        let asked = written(&question());
        assert_eq!(at(&asked, "/kind"), json!("question"));
        assert_eq!(
            at(&asked, "/questions/0"),
            json!({ "text": "One?", "multi": false, "options": [
                { "label": "A", "description": "the first" }, { "label": "B", "description": "" },
            ] })
        );
        assert_eq!(at(&written(&permission(None)), "/changes"), Value::Null);
    }

    #[test]
    fn debug_says_nothing_of_a_request() {
        let about = About { id: "r-1", title: "MARKER", folder: "/MARKER/MARKER", tool: "MARKER" };
        let changes = Changes::between("MARKER", "MARKER", "x MARKER", false);
        let choice = Choice::new("MARKER", "MARKER");
        let asked = Question::new("MARKER", false, vec![choice.clone()]);
        let head = Head::permission(&about, What::new("MARKER"), Some(changes.clone()), Some("MARKER"));
        let pull = Pull::new(1, 1, "en", Words::default(), Face::new(1, Head::question(&about, vec![asked.clone()])));
        let answer = parse_answer(&json!({ "kind": "answers", "answers": [{ "question": "MARKER", "picked": ["MARKER"] }] }));
        assert!(answer.is_some() && head.is_some());
        for said in [
            format!("{:?}", What::new("MARKER")),
            format!("{changes:?}"),
            format!("{choice:?}"),
            format!("{asked:?}"),
            format!("{:?}", Face::new(1, head.clone())),
            format!("{head:?}"),
            format!("{pull:?}"),
            format!("{answer:?}"),
        ] {
            assert!(!said.contains("MARKER"), "{said}");
        }
    }

    #[test]
    fn a_refusal_is_a_few_fixed_words() {
        assert_eq!(Refusal::NotTheWindow.words(), "not the request window");
        assert_eq!(Refusal::NoSuchRequest.words(), "no such request");
        assert_eq!(Refusal::NotOffered.words(), "not offered");
        assert_eq!(Refusal::NotUnderstood.words(), "not understood");
    }
}
