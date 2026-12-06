// Made-up requests, to look at the request window with. Debug builds only.
//
// `PEIKA_REQUEST_DEMO=1` shows six of them, three at a time; `=silent` does the
// same and takes no word that the page is ready, to try that path. They go
// through the bounds a real one would, and an answer only removes one: nothing
// here reaches an agent. Asked for, it is installed before the real requests'
// feed (request_window.rs), and the real requests go to the island meanwhile.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::json;
use tauri::AppHandle;

use super::request_face::{About, Answer, Changes, Choice, Face, Head, Question, Refusal, What};
use super::request_window::{self, Feed};
use super::requests::Kind;
use super::requests_host::sentence;
use crate::lock::MutexExt;

const VARIABLE: &str = "PEIKA_REQUEST_DEMO";
/// How long nothing waits before the next ones come.
const REFILL_AFTER: Duration = Duration::from_secs(3);
const AT_ONCE: usize = 3;
const FOLDER: &str = "C:\\Users\\you\\projects\\peika";

pub struct Demo {
    pub feed: Arc<dyn Feed>,
    /// The page's word that it is ready is not taken.
    pub silent: bool,
}

/// Nothing without the variable.
pub fn start(app: &AppHandle) -> Option<Demo> {
    let silent = asked(|| std::env::var(VARIABLE).ok())?;
    let script = Arc::new(Script::new());
    let (app, again) = (app.clone(), Arc::downgrade(&script));
    script.later(move || {
        let (app, again) = (app.clone(), again.clone());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(REFILL_AFTER).await;
            if let Some(script) = again.upgrade() {
                script.refill();
                request_window::changed(&app);
            }
        });
    });
    Some(Demo { feed: script, silent })
}

/// Whether it is the silent one; nothing when it was not asked for.
fn asked(variable: impl FnOnce() -> Option<String>) -> Option<bool> {
    let value = variable()?;
    if value == "silent" {
        Some(true)
    } else {
        (value == "1").then_some(false)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Item {
    Short,
    Long,
    Hidden,
    Edit,
    Other,
    Question,
}

const ITEMS: [Item; 6] = [Item::Short, Item::Long, Item::Hidden, Item::Edit, Item::Other, Item::Question];

impl Item {
    fn head(self, id: &str) -> Option<Head> {
        let (kind, tool) = match self {
            Item::Short | Item::Long | Item::Hidden => (Kind::Command, "Bash"),
            Item::Edit => (Kind::Edit, "Edit"),
            Item::Other => (Kind::Other, "mcp__notes__add"),
            Item::Question => (Kind::Question, "AskUserQuestion"),
        };
        let title = crate::i18n::tf(sentence(kind), &[("agent", "Claude Code")]);
        let about = About { id, title: &title, folder: FOLDER, tool };
        let command = |text: &str| What::of_input(&json!({ "command": text }));
        match self {
            Item::Short => Head::permission(&about, command("npm run test -- flow"), None, Some("Bash(npm run test:*)")),
            Item::Long => {
                let mut long = (1..).map(|n| format!("echo step {n} && ")).take(300).collect::<String>();
                long.truncate(2500);
                Head::permission(&about, command(&long), None, None)
            }
            Item::Hidden => {
                let hidden = "cp notes.txt \u{202e}txt.exe\u{202c} && printf '\u{1b}[2K' && rm -rf ./bu\u{200b}ild";
                Head::permission(&about, command(hidden), None, None)
            }
            Item::Edit => {
                let path = "C:\\Users\\you\\projects\\peika\\src\\greeting.ts";
                let old = "export function greet(name: string) {\n  return \"Hello \" + name;\n}";
                let new = "export function greet(name: string) {\n  const who = name.trim();\n  return `Hello ${who}!`;\n}";
                let what = What::of_input(&json!({ "file_path": path, "old_string": old, "new_string": new }));
                Head::permission(&about, what, Some(Changes::between(path, old, new, false)), None)
            }
            Item::Other => {
                let input = json!({ "title": "Ship the window", "tags": ["todo", "peika"], "pinned": true });
                Head::permission(&about, What::of_input(&input), None, Some("mcp__notes__add"))
            }
            Item::Question => Head::question(
                &about,
                vec![
                    Question::new(
                        "Where should the new window open?",
                        false,
                        vec![
                            Choice::new("Top centre", "Just under the closed island."),
                            Choice::new("In the corner", "Where the short notes are."),
                        ],
                    ),
                    Question::new(
                        "Which checks should run before it ships?",
                        true,
                        vec![
                            Choice::new("Unit tests", "The fast ones."),
                            Choice::new("Type check", ""),
                            Choice::new("A look in both themes", "Light and dark, side by side."),
                        ],
                    ),
                ],
            ),
        }
    }
}

#[derive(Default)]
struct State {
    waiting: Vec<(u64, Item)>,
    /// How many were ever made, which is the last one's number.
    made: u64,
    revision: u64,
}

impl State {
    fn refill(&mut self) {
        let from = usize::try_from(self.made).unwrap_or_default();
        for item in ITEMS.iter().cycle().skip(from % ITEMS.len()).take(AT_ONCE) {
            self.made += 1;
            self.waiting.push((self.made, *item));
        }
        self.revision += 1;
    }
}

struct Script {
    state: Mutex<State>,
    /// Asked once the list is empty: to have it refilled later.
    later: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

impl Script {
    fn new() -> Script {
        let mut state = State::default();
        state.refill();
        Script { state: Mutex::new(state), later: Mutex::default() }
    }

    fn later(&self, ask: impl Fn() + Send + Sync + 'static) {
        *self.later.locked() = Some(Arc::new(ask));
    }

    fn refill(&self) {
        let mut state = self.state.locked();
        if state.waiting.is_empty() {
            state.refill();
        }
    }

    fn remove(&self, id: &str) -> Result<(), Refusal> {
        let empty = {
            let mut state = self.state.locked();
            let oldest = state.waiting.first().map(|(n, _)| format!("r-{n}"));
            if oldest.as_deref() != Some(id) {
                return Err(Refusal::NoSuchRequest);
            }
            state.waiting.remove(0);
            state.revision += 1;
            state.waiting.is_empty()
        };
        let later = self.later.locked().clone();
        if let Some(ask) = later.filter(|_| empty) {
            ask();
        }
        Ok(())
    }
}

impl Feed for Script {
    fn waiting(&self) -> usize {
        self.state.locked().waiting.len()
    }

    fn revision(&self) -> u64 {
        self.state.locked().revision
    }

    fn face(&self) -> Face {
        let (total, oldest) = {
            let state = self.state.locked();
            (state.waiting.len(), state.waiting.first().copied())
        };
        Face::new(total, oldest.and_then(|(n, item)| item.head(&format!("r-{n}"))))
    }

    fn answer(&self, id: &str, _answer: &Answer) -> Result<(), Refusal> {
        self.remove(id)?;
        note();
        Ok(())
    }

    /// Nothing reaches an agent: there is nobody to give them to.
    fn failed(&self) {}

    fn shown(&self, _revision: u64) {}
}

/// Never what was answered. Tests must not write to the real log.
fn note() {
    #[cfg(not(test))]
    crate::log::line("request window: a demo request was answered");
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use serde_json::Value;

    use super::super::request_face::{check, parse_answer, MAX_WHAT};
    use super::*;

    fn written(item: Item) -> Value {
        serde_json::to_value(item.head("r-1")).unwrap_or_default()
    }

    fn text(value: &Value, path: &str) -> String {
        value.pointer(path).and_then(Value::as_str).unwrap_or_default().to_string()
    }

    #[test]
    fn it_is_asked_for_by_the_variable_which_is_read_once() {
        let read = Cell::new(0);
        let with = |value: Option<&str>| {
            asked(|| {
                read.set(read.get() + 1);
                value.map(str::to_string)
            })
        };
        assert_eq!(with(None), None);
        assert_eq!(read.get(), 1);
        assert_eq!(with(Some("1")), Some(false));
        assert_eq!(with(Some("silent")), Some(true));
        for other in ["", "0", "true", "Silent"] {
            assert_eq!(with(Some(other)), None, "{other:?}");
        }
    }

    #[test]
    fn the_items_are_what_a_real_request_would_be() {
        for item in ITEMS {
            assert!(item.head("r-1").is_some(), "{item:?}");
            assert!(written(item).to_string().len() < 30_000);
        }
        assert_eq!(text(&written(Item::Short), "/title"), "Claude Code wants to run a command");
        assert_eq!(text(&written(Item::Short), "/folder"), "peika");
        let long = written(Item::Long);
        assert_eq!((text(&long, "/what/text").chars().count(), &long["what"]["cut"]), (MAX_WHAT, &json!(true)));
        let hidden = text(&written(Item::Hidden), "/what/text");
        assert!(['\u{202e}', '\u{1b}', '\u{200b}'].iter().all(|c| hidden.contains(*c)));
        let edit = written(Item::Edit);
        assert_eq!((&edit["changes"]["added"], &edit["changes"]["removed"]), (&json!(2), &json!(1)));
        assert!(text(&written(Item::Other), "/what/text").starts_with('{'));
        let asked = written(Item::Question);
        assert_eq!((&asked["questions"][0]["multi"], &asked["questions"][1]["multi"]), (&json!(false), &json!(true)));
    }

    #[test]
    fn the_items_take_the_answers_they_offer() {
        let takes = |item: Item, answer: Value| {
            let (head, answer) = (item.head("r-1"), parse_answer(&answer));
            head.zip(answer).is_some_and(|(head, answer)| check(&head, &answer).is_ok())
        };
        for item in [Item::Short, Item::Long, Item::Hidden, Item::Edit, Item::Other] {
            assert!(takes(item, json!({ "kind": "allow" })) && takes(item, json!({ "kind": "deny" })), "{item:?}");
            let always = matches!(item, Item::Short | Item::Other);
            assert_eq!(takes(item, json!({ "kind": "always" })), always, "{item:?}");
        }
        let picked = json!({ "kind": "answers", "answers": [
            { "question": "Where should the new window open?", "picked": ["Top centre"] },
            { "question": "Which checks should run before it ships?", "picked": ["Type check", "Unit tests"] },
        ] });
        assert!(takes(Item::Question, picked));
        assert!(!takes(Item::Question, json!({ "kind": "allow" })));
    }

    #[test]
    fn an_answer_removes_the_oldest_and_the_list_comes_back() {
        let script = Script::new();
        let asks = Arc::new(AtomicUsize::new(0));
        let counted = asks.clone();
        script.later(move || {
            counted.fetch_add(1, Ordering::SeqCst);
        });
        let oldest = |script: &Script| script.face().head().map(|head| head.id().to_string());
        assert_eq!((script.waiting(), oldest(&script).as_deref()), (3, Some("r-1")));
        assert_eq!(script.answer("r-2", &Answer::Deny), Err(Refusal::NoSuchRequest));
        for (id, left) in [("r-1", 2), ("r-2", 1), ("r-3", 0)] {
            assert_eq!(asks.load(Ordering::SeqCst), 0);
            let before = script.revision();
            assert_eq!(script.answer(id, &Answer::Allow), Ok(()));
            assert_eq!(script.waiting(), left);
            assert!(script.revision() > before);
        }
        // Asked for once, after the delay that the app gives it.
        assert_eq!(asks.load(Ordering::SeqCst), 1);
        assert_eq!((script.face(), oldest(&script)), (Face::default(), None));
        assert_eq!(script.answer("r-3", &Answer::Deny), Err(Refusal::NoSuchRequest));
        script.refill();
        assert_eq!((script.waiting(), oldest(&script).as_deref()), (3, Some("r-4")));
        // Never more than three.
        script.refill();
        assert_eq!(script.waiting(), 3);
        for id in ["r-4", "r-5", "r-6"] {
            assert_eq!(script.answer(id, &Answer::Deny), Ok(()));
        }
        script.refill();
        assert_eq!(oldest(&script).as_deref(), Some("r-7"));
        assert_eq!(serde_json::to_value(script.face().head()).map(|head| text(&head, "/what/text")).ok().as_deref(), Some("npm run test -- flow"));
        assert_eq!(REFILL_AFTER, Duration::from_secs(3));
    }
}
