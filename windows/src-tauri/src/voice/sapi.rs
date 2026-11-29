// Windows' own speech recogniser (SAPI 5), in this process, with a fixed
// grammar: the wake phrases and nothing else. A fixed grammar can only hear
// the sentences it was given, so it is not asked to hear a command: that is
// free speech, written down by the bundled engine (mod.rs). It ships with
// Windows, runs on the machine and needs no download — only the English
// speech pack, which an English Windows has.
//
// SAPI opens the microphone itself and closes it when told to stop: there is
// no audio in this file, and none is kept anywhere.

use std::ffi::c_void;
use std::time::Duration;

use windows::core::{w, Interface, IUnknown, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Media::Speech::{
    ISpObjectToken, ISpObjectTokenCategory, ISpRecoContext, ISpRecoGrammar, ISpRecoResult, ISpRecognizer,
    SpInprocRecognizer, SpObjectToken, SpObjectTokenCategory, SPCAT_AUDIOIN, SPCAT_RECOGNIZERS,
    SPEI_FALSE_RECOGNITION, SPEI_HYPOTHESIS, SPEI_RECOGNITION, SPET_LPARAM_IS_OBJECT, SPEVENT, SPEVENTENUM,
    SPRAF_TopLevel, SPRST_ACTIVE, SPRST_INACTIVE, SPRS_ACTIVE, SPSTATEHANDLE, SPWT_LEXICAL,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
};

use super::session::{Listen, Raw, Rule, WAKE_PHRASES};
use super::Unavailable;

const RULE_WAKE: u32 = 1;
/// "Every element of the phrase" (SPPR_ALL_ELEMENTS).
const WHOLE_PHRASE: u32 = u32::MAX;

/// CoUninitialize once everything made on this thread is gone.
struct Com;

impl Drop for Com {
    fn drop(&mut self) {
        // SAFETY: a `Com` exists only after this thread's `CoInitializeEx` succeeded in `open_on`, and it is the last field of `Recogniser`,
        // so every interface is already released when it drops; this is the matching call, made once. The recogniser is opened
        // and dropped by the listener thread that owns it (mod.rs `listen`), so it is the same thread.
        unsafe { CoUninitialize() };
    }
}

pub struct Recogniser {
    recognizer: ISpRecognizer,
    context: ISpRecoContext,
    grammar: ISpRecoGrammar,
    /// How long into its sentence the last wake phrase heard ended.
    wake_length: Duration,
    // Last: the fields above are released first.
    _com: Com,
}

/// SPFEI(): the bit of an event in an interest mask, with the two reserved
/// bits SAPI checks for.
const fn interest(event: SPEVENTENUM) -> u64 {
    (1u64 << event.0) | (1u64 << 30) | (1u64 << 33)
}

impl Recogniser {
    /// The recogniser, ready and silent: the microphone opens on `listen`.
    /// The wake phrase may be followed by anything in the same breath ("OK
    /// Peika, next track"). It is reported as the wake phrase either way;
    /// `wake_length` says where in the sentence it ended.
    pub fn open() -> Result<Self, Unavailable> {
        Self::open_on(None)
    }

    /// How long into its sentence the last wake phrase heard ended.
    pub fn wake_length(&self) -> Duration {
        self.wake_length
    }

    /// `recording`: a WAV file to listen to instead of the microphone (tests).
    pub(super) fn open_on(recording: Option<&std::path::Path>) -> Result<Self, Unavailable> {
        // SAFETY: COM is initialised on this thread first and a `Com` guard is made right after, so it is uninitialised once, after every
        // interface below has been dropped (locals drop in reverse order; on success the guard moves into `Self` as its last
        // field). The helpers called here need exactly that. The `HSTRING` for a recording is a temporary that outlives
        // its call, and every other argument is a value, a reference to a live interface, or a `w!` literal (a static
        // NUL-terminated string).
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().map_err(Unavailable::error)?;
            let com = Com;

            let recognizer: ISpRecognizer =
                CoCreateInstance(&SpInprocRecognizer, None, CLSCTX_ALL).map_err(Unavailable::error)?;

            // An English recogniser, whatever the system's default one is.
            let english = first_token(SPCAT_RECOGNIZERS, w!("Language=409")).ok_or(Unavailable::NoRecogniser)?;
            recognizer.SetRecognizer(&english).map_err(Unavailable::error)?;

            if let Some(file) = recording {
                use windows::Win32::Media::Speech::{ISpStream, SpStream, SPFM_OPEN_READONLY};
                let stream: ISpStream = CoCreateInstance(&SpStream, None, CLSCTX_ALL).map_err(Unavailable::error)?;
                stream
                    .BindToFile(&HSTRING::from(file.as_os_str()), SPFM_OPEN_READONLY, None, None, 0)
                    .map_err(Unavailable::error)?;
                recognizer.SetInput(&stream, true).map_err(Unavailable::error)?;
            } else {
                let microphone = default_microphone().ok_or(Unavailable::Microphone)?;
                recognizer.SetInput(&microphone, true).map_err(|_| Unavailable::Microphone)?;
            }
            recognizer.SetRecoState(SPRST_INACTIVE).map_err(Unavailable::error)?;

            let context = recognizer.CreateRecoContext().map_err(Unavailable::error)?;
            context.SetNotifyWin32Event().map_err(Unavailable::error)?;
            let events = interest(SPEI_RECOGNITION) | interest(SPEI_HYPOTHESIS) | interest(SPEI_FALSE_RECOGNITION);
            context.SetInterest(events, events).map_err(Unavailable::error)?;

            let grammar = context.CreateGrammar(1).map_err(Unavailable::error)?;
            add_wake_rule(&grammar).map_err(Unavailable::error)?;
            grammar.Commit(0).map_err(Unavailable::error)?;

            Ok(Self { recognizer, context, grammar, wake_length: Duration::ZERO, _com: com })
        }
    }

    /// Turns the ear to the wake phrase, or closes this recogniser's
    /// microphone: the wake phrase is all it ever hears.
    pub fn listen(&mut self, what: Listen) -> Result<(), Unavailable> {
        // SAFETY: these are calls on the interfaces `self` holds, which stay alive as long as `self`; they take values only.
        unsafe {
            if what != Listen::Wake {
                return self.recognizer.SetRecoState(SPRST_INACTIVE).map_err(Unavailable::error);
            }
            self.grammar.SetRuleIdState(RULE_WAKE, SPRS_ACTIVE).map_err(Unavailable::error)?;
            // Opening the audio is where a microphone that is missing, or
            // refused in Windows' privacy settings, says so.
            self.recognizer.SetRecoState(SPRST_ACTIVE).map_err(|_| Unavailable::Microphone)
        }
    }

    /// The next thing heard, waiting at most `wait` for it.
    pub fn next(&mut self, wait: Duration) -> Option<Raw> {
        // SAFETY: the calls are on the interfaces `self` holds, and `take_event` fills a local. Only the three events asked for in
        // `open_on` (recognition, hypothesis, false recognition) come, and each carries an `ISpRecoResult` in `lParam`; the check
        // that the event's type says an object and that `lParam` is not 0 comes before `IUnknown::from_raw`, which takes over the
        // reference the event holds, so it is released once, when `unknown` or `result` drops, on every path below.
        unsafe {
            let event = match self.take_event() {
                Some(event) => event,
                None => {
                    let _ = self.context.WaitForNotifyEvent(wait.as_millis() as u32);
                    self.take_event()?
                }
            };
            let id = event._bitfield & 0xFFFF;
            let kind = (event._bitfield >> 16) & 0xFFFF;
            // The event's object is ours to release, whatever the event is.
            let result = (kind == SPET_LPARAM_IS_OBJECT.0 && event.lParam.0 != 0)
                .then(|| IUnknown::from_raw(event.lParam.0 as *mut c_void))
                .and_then(|unknown| unknown.cast::<ISpRecoResult>().ok());

            if id == SPEI_FALSE_RECOGNITION.0 {
                return Some(Raw::Rejected);
            }
            let (rule, text, confidence, said) = read(&result?)?;
            if id == SPEI_RECOGNITION.0 {
                if rule == Rule::Wake {
                    self.wake_length = said;
                }
                Some(Raw::Phrase { rule, text, confidence })
            } else if id == SPEI_HYPOTHESIS.0 {
                Some(Raw::Hypothesis { rule, text })
            } else {
                None
            }
        }
    }

    unsafe fn take_event(&self) -> Option<SPEVENT> {
        let mut event = SPEVENT::default();
        let mut fetched = 0u32;
        // SAFETY: `context` is alive; one event is asked for, and `event` and `fetched` are locals that outlive the call, with room for
        // that one `SPEVENT`.
        unsafe { self.context.GetEvents(1, &mut event, &mut fetched).ok()? };
        (fetched == 1).then_some(event)
    }
}

/// Every wake phrase is two words.
const WAKE_WORDS: usize = 2;

/// Which rule a result matched, its words, how sure the engine is (0…1), and
/// how long into the sentence its first two words ended.
unsafe fn read(result: &ISpRecoResult) -> Option<(Rule, String, f32, Duration)> {
    // SAFETY: `GetPhrase` returns a block allocated for us (to be freed with `CoTaskMemFree`); it is checked non-null and is read
    // only before it is freed once, below. The phrase's element array is in that same block and its length is the rule's
    // `ulCountOfElements`, of which at most `WAKE_WORDS` are read, and a null array is not read. After the free only plain
    // numbers copied out of it are used (`matched.ulId`, `SREngineConfidence`, `said`). `GetText` writes a block we free
    // the same way after copying it, and the null `words` of a failed call is never read or freed.
    unsafe {
        let phrase = result.GetPhrase().ok()?;
        if phrase.is_null() {
            return None;
        }
        let matched = (*phrase).Base.Rule;
        // When the wake phrase's last word ended, from the start of the
        // sentence: its first two elements, whatever was said after them.
        let elements = (*phrase).Base.pElements;
        let said = if elements.is_null() {
            0
        } else {
            std::slice::from_raw_parts(elements, (matched.ulCountOfElements as usize).min(WAKE_WORDS))
                .iter()
                .map(|e| e.ulAudioTimeOffset + e.ulAudioSizeTime)
                .max()
                .unwrap_or(0)
        };
        CoTaskMemFree(Some(phrase as *const c_void));
        if matched.ulId != RULE_WAKE {
            return None;
        }
        let rule = Rule::Wake;
        let mut words = PWSTR::null();
        result.GetText(WHOLE_PHRASE, WHOLE_PHRASE, true, &mut words, None).ok()?;
        let text = words.to_string().unwrap_or_default();
        CoTaskMemFree(Some(words.0 as *const c_void));
        // SAPI counts time in 100 ns.
        Some((rule, text, matched.SREngineConfidence, Duration::from_micros(u64::from(said) / 10)))
    }
}

/// Where a rule ends.
const END: SPSTATEHANDLE = SPSTATEHANDLE(std::ptr::null_mut());

/// The first state of a rule the recogniser listens for by itself, left inactive.
unsafe fn rule(grammar: &ISpRecoGrammar, name: &str, id: u32) -> windows::core::Result<SPSTATEHANDLE> {
    // SAFETY: `grammar` is a live interface; the `HSTRING` is a temporary that outlives the call, and `start` is a local the call writes to.
    unsafe {
        let mut start = END;
        grammar.GetRule(&HSTRING::from(name), id, SPRAF_TopLevel.0 as u32, true, &mut start)?;
        Ok(start)
    }
}

unsafe fn say(grammar: &ISpRecoGrammar, from: SPSTATEHANDLE, to: SPSTATEHANDLE, words: &str) -> windows::core::Result<()> {
    // SAFETY: `from` and `to` are states of this grammar (made by `rule` or `CreateNewState`, or the end state); the `HSTRING` is a
    // temporary and the separator a `w!` static, both NUL-terminated and alive for the call; no properties (null) are
    // passed, as allowed.
    unsafe { grammar.AddWordTransition(from, to, &HSTRING::from(words), w!(" "), SPWT_LEXICAL, 1.0, std::ptr::null()) }
}

/// SPRULETRANS_WILDCARD: a transition that matches any words at all.
const ANYTHING: SPSTATEHANDLE = SPSTATEHANDLE(-1isize as *mut c_void);

unsafe fn add_wake_rule(grammar: &ISpRecoGrammar) -> windows::core::Result<()> {
    // SAFETY: `grammar` is a live interface and `start` is a state it just gave us; `said` is a local the call writes to. The null
    // word means an empty transition and the null properties mean none, both allowed; `ANYTHING` is the documented
    // wildcard rule handle; the separator is a `w!` static string.
    unsafe {
        let start = rule(grammar, "wake", RULE_WAKE)?;
        for phrase in WAKE_PHRASES {
            // The phrase, then either nothing or anything.
            let mut said = END;
            grammar.CreateNewState(start, &mut said)?;
            say(grammar, start, said, phrase)?;
            grammar.AddWordTransition(said, END, PCWSTR::null(), w!(" "), SPWT_LEXICAL, 1.0, std::ptr::null())?;
            grammar.AddRuleTransition(said, END, ANYTHING, 1.0, std::ptr::null())?;
        }
        Ok(())
    }
}

unsafe fn category(id: PCWSTR) -> Option<ISpObjectTokenCategory> {
    // SAFETY: `id` is a NUL-terminated string, which every caller passes as a static (`SPCAT_RECOGNIZERS`, `SPCAT_AUDIOIN`); COM is
    // initialised on this thread by the callers (open_on).
    unsafe {
        let category: ISpObjectTokenCategory = CoCreateInstance(&SpObjectTokenCategory, None, CLSCTX_ALL).ok()?;
        category.SetId(id, false).ok()?;
        Some(category)
    }
}

unsafe fn first_token(category_id: PCWSTR, required: PCWSTR) -> Option<ISpObjectToken> {
    // SAFETY: `category_id` and `required` are NUL-terminated strings that outlive the call (statics, from the callers) and the
    // null is the optional attribute filter; `token` is a local holding one slot, which is all `Next(1, ..)` writes, and
    // the count is not asked for. COM is initialised on this thread by the caller (open_on).
    unsafe {
        let tokens = category(category_id)?.EnumTokens(required, PCWSTR::null()).ok()?;
        let mut token = None;
        tokens.Next(1, &mut token, None).ok()?;
        token
    }
}

/// The microphone Windows uses by default, as SAPI names it.
unsafe fn default_microphone() -> Option<ISpObjectToken> {
    // SAFETY: `GetDefaultTokenId` gives a string allocated for us; `SetId` reads it (the closure runs at once), and it is freed once
    // afterwards with `CoTaskMemFree`, not used after. The null category means none. COM is initialised on this thread by
    // the caller (open_on).
    unsafe {
        let id = category(SPCAT_AUDIOIN)?.GetDefaultTokenId().ok()?;
        let token: windows::core::Result<ISpObjectToken> = CoCreateInstance(&SpObjectToken, None, CLSCTX_ALL);
        let set = token.and_then(|token| token.SetId(PCWSTR::null(), PCWSTR(id.0), false).map(|()| token));
        CoTaskMemFree(Some(id.0 as *const c_void));
        set.ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the recogniser makes of a recorded sentence, with the one-breath
    /// wake rule. `PEIKA_VOICE_CLIPS` is a folder of 16-bit WAV files:
    /// `alone.wav` (the wake phrase), `with-command.wav` (the wake phrase and a
    /// command in one breath) and `other.wav` (neither).
    /// `cargo test -p peika voice::sapi -- --ignored --nocapture`
    #[test]
    #[ignore = "needs recorded clips"]
    fn the_wake_phrase_is_heard_alone_and_with_a_command_after_it() {
        let folder = std::path::PathBuf::from(std::env::var("PEIKA_VOICE_CLIPS").expect("PEIKA_VOICE_CLIPS"));
        let hear = |file: &str| -> Option<Raw> {
            let mut recogniser = Recogniser::open_on(Some(&folder.join(file))).expect("recogniser");
            recogniser.listen(Listen::Wake).expect("listen");
            let started = std::time::Instant::now();
            while started.elapsed() < Duration::from_secs(8) {
                match recogniser.next(Duration::from_millis(200)) {
                    Some(Raw::Hypothesis { .. }) | None => {}
                    Some(other) => {
                        println!("  the wake phrase ended {:?} into the sentence", recogniser.wake_length());
                        return Some(other);
                    }
                }
            }
            None
        };
        let alone = hear("alone.wav");
        println!("alone: {alone:?}");
        let with_command = hear("with-command.wav");
        println!("with a command: {with_command:?}");
        let other = hear("other.wav");
        println!("other: {other:?}");
        use crate::voice::session::WAKE_FLOOR;
        assert!(matches!(&alone, Some(Raw::Phrase { rule: Rule::Wake, confidence, .. }) if *confidence >= WAKE_FLOOR));
        assert!(matches!(&with_command, Some(Raw::Phrase { rule: Rule::Wake, confidence, .. }) if *confidence >= WAKE_FLOOR));
        assert!(!matches!(&other, Some(Raw::Phrase { rule: Rule::Wake, confidence, .. }) if *confidence >= WAKE_FLOOR));
    }

    /// Opens the real recogniser and the real microphone for a moment:
    /// `cargo test -p peika voice::sapi -- --ignored`.
    #[test]
    #[ignore = "opens the microphone"]
    fn the_recogniser_opens_listens_and_closes() {
        let mut recogniser = Recogniser::open().expect("recogniser");
        recogniser.listen(Listen::Wake).expect("wake");
        let _ = recogniser.next(Duration::from_millis(500));
        // A command is not this recogniser's to hear: its microphone closes.
        recogniser.listen(Listen::Command).expect("command");
        assert_eq!(recogniser.next(Duration::from_millis(300)), None);
        recogniser.listen(Listen::Nothing).expect("closed");
    }
}
