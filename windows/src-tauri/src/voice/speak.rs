// Peika's voice: what a command did, the answer to a question, or the question
// he asks, said out loud. Off by default, and only once the voice has been
// downloaded (engine.rs). Made on this machine, in memory, and handed to the
// island, which plays it like its other sounds — nothing is written to disk.
//
// One thread owns the voice. It is loaded the first time something is said and
// let go when speaking is turned off. A sentence asked for while another is
// being made replaces it: the last thing to say is the one worth hearing.
//
// The supervisor (supervisor.rs) starts that thread, but never by itself: one
// that panics or cannot load the voice loses its sentence, and the next sentence
// starts another. After three in a row that said nothing, nothing more is said
// until speaking is turned off and on.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::lock::MutexExt;
use crate::speech::engine::{self, Part};
use crate::speech::sherpa::{Speaker, Voice};
use crate::island::WINDOW_LABEL;
use crate::supervisor::{self, How, NotStarted, Point, Reason, Run};

const EVENT: &str = "voice-speech";
/// A sentence or two: longer answers are shown, not read.
const MAX_CHARS: usize = 220;
/// The room goes on ringing a moment after the last sample.
const TAIL: Duration = Duration::from_millis(350);
/// Failures in a row after which nothing more is said.
const TRIES: usize = 3;

struct Job {
    text: String,
    voice: Voice,
}

struct Speaking {
    /// Bumped for every thread: what an older one says of itself is for nobody.
    generation: u64,
    tx: Option<Sender<Job>>,
    /// The sentences for the thread that is about to start.
    waiting: Option<Receiver<Job>>,
    /// Threads in a row that failed with nothing said.
    failures: usize,
}

impl Speaking {
    const fn new() -> Self {
        Self { generation: 0, tx: None, waiting: None, failures: 0 }
    }

    /// Gives `job` to the thread there is, or to one to be started: then true.
    fn give(&mut self, mut job: Job) -> bool {
        if self.gave_up() {
            return false;
        }
        if let Some(tx) = self.tx.as_ref() {
            match tx.send(job) {
                Ok(()) => return false,
                // The thread is gone: start another.
                Err(mpsc::SendError(unsent)) => job = unsent,
            }
        }
        let (tx, rx) = mpsc::channel();
        let _ = tx.send(job);
        self.tx = Some(tx);
        self.waiting = Some(rx);
        true
    }

    /// A thread takes up what waits.
    fn begin(&mut self) -> Option<(u64, Receiver<Job>)> {
        let rx = self.waiting.take()?;
        self.generation += 1;
        Some((self.generation, rx))
    }

    fn spoke(&mut self, generation: u64) {
        if self.generation == generation {
            self.failures = 0;
        }
    }

    /// The thread failed. True when that was one too many.
    fn failed(&mut self, generation: u64) -> bool {
        if self.generation != generation || self.gave_up() {
            return false;
        }
        self.failures += 1;
        self.gave_up()
    }

    fn gave_up(&self) -> bool {
        self.failures >= TRIES
    }

    /// The thread ends, and nothing is held against the next one.
    fn unload(&mut self) {
        *self = Self { generation: self.generation + 1, ..Self::new() };
    }
}

static SPEAKING: Mutex<Speaking> = Mutex::new(Speaking::new());

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Speech {
    sample_rate: u32,
    /// 16-bit mono samples, little-endian, in base64.
    pcm: String,
}

/// "female" or "male", as Settings stores it; anything else is the first.
pub fn voice_named(name: &str) -> Voice {
    if name == "male" { Voice::MALE } else { Voice::FEMALE }
}

/// What may be read out: one line of plain words, not too long. Empty when
/// there is nothing in it to say.
pub fn sayable(text: &str) -> String {
    let line: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = line.chars().take(MAX_CHARS).collect();
    if cut.chars().any(char::is_alphanumeric) { cut } else { String::new() }
}

/// Says `text`. Does nothing when the voice is not installed.
pub fn say(text: &str, voice: Voice) {
    let text = sayable(text);
    if text.is_empty() || !engine::installed(Part::Speaking) {
        return;
    }
    let mut speaking = SPEAKING.locked();
    if speaking.give(Job { text, voice }) {
        supervisor::renew(supervisor::SPEAKER);
    }
}

/// Lets go of the voice: speaking was turned off, or it is being removed.
pub fn unload() {
    let mut speaking = SPEAKING.locked();
    // Before its thread is told to end.
    supervisor::want(supervisor::SPEAKER, false);
    speaking.unload();
}

/// The voice that speaks, as the supervisor knows it.
pub fn part() -> supervisor::Part<AppHandle> {
    supervisor::Part { name: supervisor::SPEAKER, start, release, failed: |_, _| {} }
}

fn start(app: &AppHandle, run: Run) -> Result<(), NotStarted> {
    let begun = {
        let mut speaking = SPEAKING.locked();
        // Turned off since the supervisor took it up.
        if !run.current() {
            return Ok(());
        }
        speaking.begin()
    };
    let Some((generation, rx)) = begun else {
        // Nothing to say: the next sentence starts it.
        supervisor::hold(supervisor::SPEAKER);
        return Ok(());
    };
    let app = app.clone();
    run.thread(move || {
        // Its failures are counted here (a sentence in between starts the count
        // over), so to the supervisor every run ends as one that was stopped.
        let failure = match catch_unwind(AssertUnwindSafe(move || speak(&app, generation, rx))) {
            Ok(Ok(())) => return How::Stopped,
            Ok(Err(Silent)) => Reason::NotStarted,
            Err(_) => Reason::Panicked,
        };
        if SPEAKING.locked().failed(generation) {
            crate::log::line(format!("part {}: failed ({})", supervisor::SPEAKER, failure.phrase()));
        }
        How::Stopped
    })
}

/// It could not be started at all: nothing waits to be tried again but the next
/// sentence.
fn release(_app: &AppHandle, _down: Option<Duration>) -> Option<Duration> {
    let mut speaking = SPEAKING.locked();
    speaking.tx = None;
    speaking.waiting = None;
    supervisor::hold(supervisor::SPEAKER);
    None
}

/// The voice could not be loaded.
struct Silent;

fn speak(app: &AppHandle, generation: u64, rx: Receiver<Job>) -> Result<(), Silent> {
    supervisor::trip(supervisor::SPEAKER, Point::Start);
    let speaker = match Speaker::load(&engine::runtime_dir(), &engine::model_dir(Part::Speaking)) {
        Ok(speaker) => speaker,
        Err(why) => {
            crate::log::line(format!("voice: cannot speak: {why}"));
            return Err(Silent);
        }
    };
    crate::log::line("voice: speaking on");
    // Ends when `unload` drops the sender.
    while let Ok(mut job) = rx.recv() {
        while let Ok(newer) = rx.try_recv() {
            job = newer;
        }
        supervisor::trip(supervisor::SPEAKER, Point::Work);
        let (samples, sample_rate) = speaker.say(&job.text, job.voice);
        if samples.is_empty() || sample_rate == 0 {
            continue;
        }
        let seconds = samples.len() as f64 / f64::from(sample_rate);
        // Peika does not listen to himself.
        super::hush(Duration::from_secs_f64(seconds) + TAIL);
        let _ = app.emit_to(WINDOW_LABEL, EVENT, Speech { sample_rate, pcm: base64(&pcm16(&samples)) });
        SPEAKING.locked().spoke(generation);
    }
    crate::log::line("voice: speaking off");
    Ok(())
}

fn pcm16(samples: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(samples.len() * 2);
    for sample in samples {
        let value = (sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)) as i16;
        out.extend_from_slice(&value.to_le_bytes());
    }
    out
}

fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = u32::from(chunk[0]) << 16 | u32::from(*chunk.get(1).unwrap_or(&0)) << 8 | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(ALPHABET[(n >> 18) as usize & 63] as char);
        out.push(ALPHABET[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { ALPHABET[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { ALPHABET[n as usize & 63] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job() -> Job {
        Job { text: "Done.".into(), voice: Voice::FEMALE }
    }

    /// A sentence starts a thread, which dies without a word.
    fn dies(s: &mut Speaking) -> bool {
        assert!(s.give(job()));
        let (generation, rx) = s.begin().expect("a sentence waits");
        assert!(rx.try_recv().is_ok());
        drop(rx);
        s.failed(generation)
    }

    #[test]
    fn a_thread_that_died_is_replaced_at_the_next_sentence() {
        let mut s = Speaking::new();
        assert!(!dies(&mut s));
        // Not before it.
        assert!(s.begin().is_none());
        assert!(s.give(job()));
        let (_, rx) = s.begin().expect("a sentence waits");
        // Alive: it is given the next one, and no other is started.
        assert!(!s.give(job()));
        assert_eq!(rx.try_iter().count(), 2);
    }

    #[test]
    fn three_failures_in_a_row_stop_it_until_it_is_turned_off() {
        let mut s = Speaking::new();
        assert_eq!([dies(&mut s), dies(&mut s), dies(&mut s)], [false, false, true]);
        // Said once; after that nothing starts, and nothing is said again.
        assert!(!s.give(job()) && s.begin().is_none());
        assert!(!s.failed(s.generation));
        s.unload();
        assert!(s.tx.is_none() && s.waiting.is_none());
        assert!(!dies(&mut s));
    }

    #[test]
    fn a_sentence_said_in_between_starts_the_count_over() {
        let mut s = Speaking::new();
        assert!(!dies(&mut s) && !dies(&mut s));
        assert!(s.give(job()));
        let (generation, rx) = s.begin().expect("a sentence waits");
        s.spoke(generation);
        drop(rx);
        assert!(!s.failed(generation));
        assert!(!dies(&mut s));
        assert!(dies(&mut s));
    }

    #[test]
    fn what_an_older_thread_says_of_itself_is_for_nobody() {
        let mut s = Speaking::new();
        assert!(s.give(job()));
        let (old, _rx) = s.begin().expect("a sentence waits");
        s.unload();
        assert!(!s.failed(old));
        assert_eq!(s.failures, 0);
        assert!(!dies(&mut s) && !dies(&mut s));
        s.spoke(old);
        assert!(dies(&mut s));
    }

    #[test]
    fn base64_is_the_standard_one() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64(&[0xff, 0xfe, 0xfd, 0x00]), "//79AA==");
    }

    #[test]
    fn samples_become_sixteen_bit_and_never_wrap() {
        assert_eq!(pcm16(&[0.0, 1.0, -1.0]), [0, 0, 0xff, 0x7f, 0x01, 0x80]);
        // Past full scale is held at full scale, not wrapped round to the other side.
        assert_eq!(pcm16(&[2.5, -9.0]), [0xff, 0x7f, 0x01, 0x80]);
    }

    #[test]
    fn what_is_said_is_one_short_line_of_words() {
        assert_eq!(sayable("  GitHub\n added.  "), "GitHub added.");
        assert_eq!(sayable("…"), "");
        assert_eq!(sayable(""), "");
        assert_eq!(sayable(&"word ".repeat(200)).chars().count(), MAX_CHARS);
    }

    #[test]
    fn the_voice_is_the_one_settings_names() {
        assert_eq!(voice_named("female"), Voice::FEMALE);
        assert_eq!(voice_named("male"), Voice::MALE);
        assert_eq!(voice_named(""), Voice::FEMALE);
        assert_eq!(voice_named("robot"), Voice::FEMALE);
        // The same calm pace for both.
        assert_eq!(Voice::FEMALE.speed, Voice::MALE.speed);
        const { assert!(Voice::FEMALE.speed < 1.0) };
    }
}
