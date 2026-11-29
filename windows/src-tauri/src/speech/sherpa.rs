// The bundled speech engine: sherpa-onnx with the hearing model the user chose
// (Moonshine or Parakeet, engine.rs), which writes down a whole sentence
// once it has been said. Unlike Windows' grammar
// recogniser it hears anything, not a list — so this is what lets a command
// be said freely.
//
// It is not part of the installer: the user asks for it in Settings and it is
// downloaded then (engine.rs). The library is loaded from that folder at
// run time, through its C API, with nothing linked at build time.
//
// The structs below are `c-api.h` of sherpa-onnx 1.13.8, field for field: the
// version is pinned because this layout is its ABI. A sentence goes in as
// samples in memory and comes out as text; nothing is written anywhere.

use std::ffi::{c_char, c_void, CStr, CString};
use std::path::Path;

use super::engine::Family;

/// The release whose `c-api.h` the structs here are.
pub const VERSION: &str = "1.13.8";

#[repr(C)]
#[derive(Default)]
struct FeatureConfig {
    sample_rate: i32,
    feature_dim: i32,
}

type Text = *const c_char;

#[repr(C)]
struct Transducer {
    encoder: Text,
    decoder: Text,
    joiner: Text,
}

#[repr(C)]
struct Whisper {
    encoder: Text,
    decoder: Text,
    language: Text,
    task: Text,
    tail_paddings: i32,
    enable_token_timestamps: i32,
    enable_segment_timestamps: i32,
}

#[repr(C)]
struct SenseVoice {
    model: Text,
    language: Text,
    use_itn: i32,
}

#[repr(C)]
struct Moonshine {
    preprocessor: Text,
    encoder: Text,
    uncached_decoder: Text,
    cached_decoder: Text,
    merged_decoder: Text,
}

#[repr(C)]
struct FireRedAsr {
    encoder: Text,
    decoder: Text,
}

#[repr(C)]
struct Canary {
    encoder: Text,
    decoder: Text,
    src_lang: Text,
    tgt_lang: Text,
    use_pnc: i32,
}

#[repr(C)]
struct FunAsrNano {
    encoder_adaptor: Text,
    llm: Text,
    embedding: Text,
    tokenizer: Text,
    system_prompt: Text,
    user_prompt: Text,
    max_new_tokens: i32,
    temperature: f32,
    top_p: f32,
    seed: i32,
    language: Text,
    itn: i32,
    hotwords: Text,
}

#[repr(C)]
struct Qwen3Asr {
    conv_frontend: Text,
    encoder: Text,
    decoder: Text,
    tokenizer: Text,
    max_total_len: i32,
    max_new_tokens: i32,
    temperature: f32,
    top_p: f32,
    seed: i32,
    hotwords: Text,
}

#[repr(C)]
struct CohereTranscribe {
    encoder: Text,
    decoder: Text,
    language: Text,
    use_punct: i32,
    use_itn: i32,
}

#[repr(C)]
struct ModelConfig {
    transducer: Transducer,
    paraformer: Text,
    nemo_ctc: Text,
    whisper: Whisper,
    tdnn: Text,
    tokens: Text,
    num_threads: i32,
    debug: i32,
    provider: Text,
    model_type: Text,
    modeling_unit: Text,
    bpe_vocab: Text,
    telespeech_ctc: Text,
    sense_voice: SenseVoice,
    moonshine: Moonshine,
    fire_red_asr: FireRedAsr,
    dolphin: Text,
    zipformer_ctc: Text,
    canary: Canary,
    wenet_ctc: Text,
    omnilingual: Text,
    medasr: Text,
    funasr_nano: FunAsrNano,
    fire_red_asr_ctc: Text,
    qwen3_asr: Qwen3Asr,
    cohere_transcribe: CohereTranscribe,
}

#[repr(C)]
struct LmConfig {
    model: Text,
    scale: f32,
}

#[repr(C)]
struct HomophoneReplacer {
    dict_dir: Text,
    lexicon: Text,
    rule_fsts: Text,
}

#[repr(C)]
struct RecognizerConfig {
    feat_config: FeatureConfig,
    model_config: ModelConfig,
    lm_config: LmConfig,
    decoding_method: Text,
    max_active_paths: i32,
    hotwords_file: Text,
    hotwords_score: f32,
    rule_fsts: Text,
    rule_fars: Text,
    blank_penalty: f32,
    hr: HomophoneReplacer,
}

/// `SherpaOnnxOfflineRecognizerResult`, as far as it is read: the text, and
/// for each token how probable the model found it (transducers only; null
/// for the other models).
#[repr(C)]
struct RecognizerResult {
    text: Text,
    timestamps: *const f32,
    count: i32,
    tokens: Text,
    tokens_arr: *const Text,
    json: Text,
    lang: Text,
    emotion: Text,
    event: Text,
    durations: *const f32,
    ys_log_probs: *const f32,
}

/// For each word of `text`, the probability of the least sure of its tokens
/// (0…1). A token that starts a word starts with a space; punctuation is not
/// part of how sure a word is. Empty when the tokens are not the words of the
/// text one for one: then nothing is known, which is not the same as unsure.
pub fn words_sure(text: &str, tokens: &[(String, f32)]) -> Vec<f32> {
    let mut words: Vec<f32> = Vec::new();
    let mut open = false;
    for (token, log_prob) in tokens {
        let starts = token.starts_with(' ') || token.starts_with('\u{2581}');
        if !token.chars().any(char::is_alphanumeric) {
            // "." closes nothing and opens nothing; a space alone opens the next word.
            open = open && !starts;
            continue;
        }
        let sure = log_prob.exp().clamp(0.0, 1.0);
        match words.last_mut() {
            Some(last) if open && !starts => *last = last.min(sure),
            _ => words.push(sure),
        }
        open = true;
    }
    let written = text.split_whitespace().filter(|word| word.chars().any(char::is_alphanumeric)).count();
    if words.len() == written && written == text.split_whitespace().count() { words } else { Vec::new() }
}

type Create = unsafe extern "C" fn(*const RecognizerConfig) -> *const c_void;
type Destroy = unsafe extern "C" fn(*const c_void);
type CreateStream = unsafe extern "C" fn(*const c_void) -> *const c_void;
type Accept = unsafe extern "C" fn(*const c_void, i32, *const f32, i32);
type Decode = unsafe extern "C" fn(*const c_void, *const c_void);
type GetResult = unsafe extern "C" fn(*const c_void) -> *const RecognizerResult;
type DestroyResult = unsafe extern "C" fn(*const RecognizerResult);

pub struct Engine {
    recognizer: *const c_void,
    destroy: Destroy,
    create_stream: CreateStream,
    destroy_stream: Destroy,
    accept: Accept,
    decode: Decode,
    get_result: GetResult,
    destroy_result: DestroyResult,
    // Kept loaded for as long as the functions above may be called.
    _library: Library,
}

// SAFETY: `recognizer` is a heap object `load` made and only `Drop` destroys; the pointer is never copied out of the struct, so
// the `Engine` is its one owner and moving it to another thread moves that ownership. c-api.h (1.13.8) ties no recogniser
// to the thread that made it, `Library` is a module handle and the rest are plain function pointers, and `Engine` is not
// `Sync`, so only one thread at a time ever calls into it.
// Used from the one voice thread; the recogniser itself has no thread affinity.
unsafe impl Send for Engine {}

impl Engine {
    /// Loads the library from `runtime` and the model from `model`. Slow (the
    /// model is read): done once, when listening starts.
    pub fn load(runtime: &Path, model: &Path, family: Family) -> Result<Self, String> {
        let library = Library::open(&runtime.join(LIBRARY))?;
        let text = |name: &str| CString::new(model.join(name).to_string_lossy().as_bytes()).map_err(|_| "a path has a NUL".to_string());
        let (encoder, decoder) = match family {
            Family::Moonshine => (text("encoder_model.ort")?, text("decoder_model_merged.ort")?),
            Family::Transducer => (text("encoder.int8.onnx")?, text("decoder.int8.onnx")?),
        };
        let joiner = text("joiner.int8.onnx")?;
        let tokens = text("tokens.txt")?;
        let provider = CString::new("cpu").unwrap();
        let greedy = CString::new("greedy_search").unwrap();
        let kind = CString::new("nemo_transducer").unwrap();
        let needed: &[&CString] = match family {
            Family::Moonshine => &[&encoder, &decoder, &tokens],
            Family::Transducer => &[&encoder, &decoder, &joiner, &tokens],
        };
        for file in needed {
            if !Path::new(file.to_str().unwrap_or_default()).is_file() {
                return Err("the speech model is incomplete".into());
            }
        }
        // SAFETY: `library` is the pinned 1.13.8 build (engine.rs checks its SHA-256 when it is downloaded) and stays loaded for as long as
        // the functions taken from it can be called (`_library` is a field of `Engine`, dropped after the `Drop` that destroys the
        // recogniser). Each function type here or in the struct below is the C signature of its symbol in that header, which is
        // what `function` requires. `config` is zeroed as c-api.h asks (all its fields are integers, floats or pointers, for
        // which zero is valid) and then set from CStrings that stay alive until after `create` returns; its `#[repr(C)]` layout
        // is the header's, checked by `the_layout_is_the_headers`. A null result is refused, so `recognizer` is a live recogniser.
        unsafe {
            // Zeroed, as c-api.h asks; then only what this model needs.
            let mut config: RecognizerConfig = std::mem::zeroed();
            config.feat_config = FeatureConfig { sample_rate: 16000, feature_dim: 80 };
            match family {
                Family::Moonshine => {
                    config.model_config.moonshine.encoder = encoder.as_ptr();
                    config.model_config.moonshine.merged_decoder = decoder.as_ptr();
                }
                Family::Transducer => {
                    config.model_config.transducer =
                        Transducer { encoder: encoder.as_ptr(), decoder: decoder.as_ptr(), joiner: joiner.as_ptr() };
                    config.model_config.model_type = kind.as_ptr();
                }
            }
            config.model_config.tokens = tokens.as_ptr();
            config.model_config.num_threads = 2;
            config.model_config.provider = provider.as_ptr();
            config.decoding_method = greedy.as_ptr();

            let create: Create = library.function("SherpaOnnxCreateOfflineRecognizer")?;
            let mut engine = Self {
                recognizer: std::ptr::null(),
                destroy: library.function("SherpaOnnxDestroyOfflineRecognizer")?,
                create_stream: library.function("SherpaOnnxCreateOfflineStream")?,
                destroy_stream: library.function("SherpaOnnxDestroyOfflineStream")?,
                accept: library.function("SherpaOnnxAcceptWaveformOffline")?,
                decode: library.function("SherpaOnnxDecodeOfflineStream")?,
                get_result: library.function("SherpaOnnxGetOfflineStreamResult")?,
                destroy_result: library.function("SherpaOnnxDestroyOfflineRecognizerResult")?,
                _library: library,
            };
            engine.recognizer = create(&config);
            if engine.recognizer.is_null() {
                return Err("the speech model could not be loaded".into());
            }
            Ok(engine)
        }
    }

    /// What was said in these samples (mono, -1…1). Empty when nothing was.
    #[cfg(test)]
    pub fn transcribe(&self, sample_rate: u32, samples: &[f32]) -> String {
        self.transcribe_sure(sample_rate, samples).0
    }

    /// The same, and how sure the model was of each word (0…1, one for each
    /// word of the text) — empty when the model does not say (`words_sure`).
    pub fn transcribe_sure(&self, sample_rate: u32, samples: &[f32]) -> (String, Vec<f32>) {
        if samples.is_empty() {
            return (String::new(), Vec::new());
        }
        // SAFETY: `self.recognizer` is the non-null recogniser from `load`, alive until `Drop`, and every pointer below comes from the
        // library for it. `samples` is a live slice and its length is what `accept` is told (as an `i32`: a sentence is far
        // shorter than 2^31 samples). The result is checked non-null, and `text` non-null before it is read as a C string; `count`
        // is the length of `tokens_arr` and of `ys_log_probs` (c-api.h), and the loop stays below it, taking each token pointer
        // only if non-null. The result struct here is a prefix of the header's (size and offsets are tested), so reading it through
        // this type stays inside the allocation. Everything is copied into owned `String`s and `Vec`s before `destroy_result` and
        // `destroy_stream` free it, once each, and nothing from it is used afterwards.
        unsafe {
            let stream = (self.create_stream)(self.recognizer);
            if stream.is_null() {
                return (String::new(), Vec::new());
            }
            (self.accept)(stream, sample_rate as i32, samples.as_ptr(), samples.len() as i32);
            (self.decode)(self.recognizer, stream);
            let result = (self.get_result)(stream);
            let heard = if result.is_null() || (*result).text.is_null() {
                (String::new(), Vec::new())
            } else {
                let result = &*result;
                let text = CStr::from_ptr(result.text).to_string_lossy().trim().to_string();
                let mut tokens = Vec::new();
                if !result.ys_log_probs.is_null() && !result.tokens_arr.is_null() && result.count > 0 {
                    for at in 0..result.count as usize {
                        let token = *result.tokens_arr.add(at);
                        if token.is_null() {
                            tokens.clear();
                            break;
                        }
                        tokens.push((CStr::from_ptr(token).to_string_lossy().into_owned(), *result.ys_log_probs.add(at)));
                    }
                }
                let sure = words_sure(&text, &tokens);
                (text, sure)
            };
            if !result.is_null() {
                (self.destroy_result)(result);
            }
            (self.destroy_stream)(stream);
            heard
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        if !self.recognizer.is_null() {
            // SAFETY: `recognizer` is non-null (checked) and is the pointer `create` returned; `Drop` runs once, so it is destroyed once, and
            // `_library`, which holds `destroy`'s code, is dropped only after this returns.
            unsafe { (self.destroy)(self.recognizer) };
        }
    }
}

// ── Is someone speaking ───────────────────────────────────────────────────────

#[repr(C)]
struct SileroVad {
    model: Text,
    threshold: f32,
    min_silence_duration: f32,
    min_speech_duration: f32,
    window_size: i32,
    max_speech_duration: f32,
}

#[repr(C)]
struct TenVad {
    model: Text,
    threshold: f32,
    min_silence_duration: f32,
    min_speech_duration: f32,
    window_size: i32,
    max_speech_duration: f32,
}

#[repr(C)]
struct VadConfig {
    silero_vad: SileroVad,
    sample_rate: i32,
    num_threads: i32,
    provider: Text,
    debug: i32,
    ten_vad: TenVad,
}

type CreateVad = unsafe extern "C" fn(*const VadConfig, f32) -> *const c_void;
type AcceptVad = unsafe extern "C" fn(*const c_void, *const f32, i32);
type Detected = unsafe extern "C" fn(*const c_void) -> i32;

/// The bundled engine's voice detector: Silero VAD, a small model that tells a
/// voice from a keyboard, a click or a fan — which loudness alone cannot.
pub struct Detector {
    vad: *const c_void,
    destroy: Destroy,
    accept: AcceptVad,
    detected: Detected,
    clear: Destroy,
    reset: Destroy,
    _library: Library,
}

// SAFETY: `vad` is a heap object `load` made and only `Drop` destroys; the pointer is never copied out of the struct, so the
// `Detector` is its one owner and moving it to another thread moves that ownership. c-api.h (1.13.8) ties no detector to
// the thread that made it, and `Detector` is not `Sync`, so only one thread at a time ever calls into it.
unsafe impl Send for Detector {}

impl Detector {
    /// The samples the model looks at in one go.
    const WINDOW: usize = 512;
    /// This much voice before it says someone is speaking: less is a noise.
    const SHORTEST_SPEECH: f32 = 0.25;
    /// How long after a voice began it is said to be one: the time above, and
    /// the windows on either side of it.
    pub const LATE: usize = 4000 + 2 * Self::WINDOW;

    /// `silence`: how many seconds without a voice end a sentence.
    pub fn load(runtime: &Path, model: &Path, silence: f32) -> Result<Self, String> {
        let library = Library::open(&runtime.join(LIBRARY))?;
        if !model.is_file() {
            return Err("the voice detector is not installed".into());
        }
        let model = CString::new(model.to_string_lossy().as_bytes()).map_err(|_| "a path has a NUL".to_string())?;
        let provider = CString::new("cpu").unwrap();
        // SAFETY: `library` is the pinned 1.13.8 build (engine.rs checks its SHA-256 when it is downloaded) and stays loaded as long as
        // the functions taken from it can be called (`_library` is a field of `Detector`). Each function type is the C signature
        // of its symbol in that header, which is what `function` requires. `config` is zeroed (integers, floats and pointers only,
        // for which zero is valid), then set from a `CString` that outlives `create`; its layout is the header's, checked by
        // `the_layout_is_the_headers`. A null result is refused, so `vad` is a live detector.
        unsafe {
            let mut config: VadConfig = std::mem::zeroed();
            config.silero_vad = SileroVad {
                model: model.as_ptr(),
                threshold: 0.5,
                min_silence_duration: silence,
                min_speech_duration: Self::SHORTEST_SPEECH,
                window_size: Self::WINDOW as i32,
                // Sentences are cut where they are put together (vad.rs).
                max_speech_duration: 30.0,
            };
            config.sample_rate = 16000;
            config.num_threads = 1;
            config.provider = provider.as_ptr();

            let create: CreateVad = library.function("SherpaOnnxCreateVoiceActivityDetector")?;
            let mut detector = Self {
                vad: std::ptr::null(),
                destroy: library.function("SherpaOnnxDestroyVoiceActivityDetector")?,
                accept: library.function("SherpaOnnxVoiceActivityDetectorAcceptWaveform")?,
                detected: library.function("SherpaOnnxVoiceActivityDetectorDetected")?,
                clear: library.function("SherpaOnnxVoiceActivityDetectorClear")?,
                reset: library.function("SherpaOnnxVoiceActivityDetectorReset")?,
                _library: library,
            };
            // It keeps the sound of the sentence being said, to hand it over;
            // here it is only asked whether someone speaks.
            detector.vad = create(&config, 20.0);
            if detector.vad.is_null() {
                return Err("the voice detector could not be loaded".into());
            }
            Ok(detector)
        }
    }

    /// More sound (16 kHz mono). Is someone speaking, now that it has heard it?
    pub fn feed(&self, samples: &[f32]) -> bool {
        // SAFETY: `self.vad` is the non-null detector from `load`, alive until `Drop`; `samples` is a live slice and its length is what
        // the library is told (as an `i32`: far less than 2^31 samples are ever fed at once).
        unsafe {
            (self.accept)(self.vad, samples.as_ptr(), samples.len() as i32);
            let speaking = (self.detected)(self.vad) != 0;
            if !speaking {
                // The sentences it cut out itself are not wanted.
                (self.clear)(self.vad);
            }
            speaking
        }
    }

    /// Nobody is speaking, whatever was being said.
    pub fn reset(&self) {
        // SAFETY: `self.vad` is the non-null detector from `load`, alive until `Drop`.
        unsafe { (self.reset)(self.vad) };
    }
}

impl Drop for Detector {
    fn drop(&mut self) {
        if !self.vad.is_null() {
            // SAFETY: `vad` is non-null (checked) and is the pointer `create` returned; `Drop` runs once, so it is destroyed once, and
            // `_library`, which holds `destroy`'s code, is dropped only after this returns.
            unsafe { (self.destroy)(self.vad) };
        }
    }
}

// ── Saying a sentence ─────────────────────────────────────────────────────────

#[repr(C)]
struct TtsVits {
    model: Text,
    lexicon: Text,
    tokens: Text,
    data_dir: Text,
    noise_scale: f32,
    noise_scale_w: f32,
    length_scale: f32,
    dict_dir: Text,
}

#[repr(C)]
struct TtsMatcha {
    acoustic_model: Text,
    vocoder: Text,
    lexicon: Text,
    tokens: Text,
    data_dir: Text,
    noise_scale: f32,
    length_scale: f32,
    dict_dir: Text,
}

#[repr(C)]
struct TtsKokoro {
    model: Text,
    voices: Text,
    tokens: Text,
    data_dir: Text,
    length_scale: f32,
    dict_dir: Text,
    lexicon: Text,
    lang: Text,
}

#[repr(C)]
struct TtsKitten {
    model: Text,
    voices: Text,
    tokens: Text,
    data_dir: Text,
    length_scale: f32,
}

#[repr(C)]
struct TtsZipvoice {
    tokens: Text,
    encoder: Text,
    decoder: Text,
    vocoder: Text,
    data_dir: Text,
    lexicon: Text,
    feat_scale: f32,
    t_shift: f32,
    target_rms: f32,
    guidance_scale: f32,
}

#[repr(C)]
struct TtsPocket {
    lm_flow: Text,
    lm_main: Text,
    encoder: Text,
    decoder: Text,
    text_conditioner: Text,
    vocab_json: Text,
    token_scores_json: Text,
    voice_embedding_cache_capacity: i32,
}

#[repr(C)]
struct TtsSupertonic {
    duration_predictor: Text,
    text_encoder: Text,
    vector_estimator: Text,
    vocoder: Text,
    tts_json: Text,
    unicode_indexer: Text,
    voice_style: Text,
}

#[repr(C)]
struct TtsModelConfig {
    vits: TtsVits,
    num_threads: i32,
    debug: i32,
    provider: Text,
    matcha: TtsMatcha,
    kokoro: TtsKokoro,
    kitten: TtsKitten,
    zipvoice: TtsZipvoice,
    pocket: TtsPocket,
    supertonic: TtsSupertonic,
}

#[repr(C)]
struct TtsConfig {
    model: TtsModelConfig,
    rule_fsts: Text,
    max_num_sentences: i32,
    rule_fars: Text,
    silence_scale: f32,
}

#[repr(C)]
struct GenerationConfig {
    silence_scale: f32,
    speed: f32,
    sid: i32,
    reference_audio: *const f32,
    reference_audio_len: i32,
    reference_sample_rate: i32,
    reference_text: Text,
    num_steps: i32,
    extra: Text,
}

#[repr(C)]
struct GeneratedAudio {
    samples: *const f32,
    n: i32,
    sample_rate: i32,
}

type CreateTts = unsafe extern "C" fn(*const TtsConfig) -> *const c_void;
type Generate =
    unsafe extern "C" fn(*const c_void, Text, *const GenerationConfig, *const c_void, *mut c_void) -> *const GeneratedAudio;
type DestroyAudio = unsafe extern "C" fn(*const GeneratedAudio);

/// One of the model's voices, and how fast it speaks.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Voice {
    /// The speaker in Supertonic's voice file.
    pub speaker: i32,
    /// 1 is the model's own pace; under it is slower.
    pub speed: f32,
}

impl Voice {
    /// The voice picked by ear for being calm, a little faster than it was first heard.
    pub const FEMALE: Voice = Voice { speaker: 4, speed: 0.76 };
    /// The model's male voice at the same pace.
    pub const MALE: Voice = Voice { speaker: 8, speed: 0.76 };
}

/// What the model was heard with; fewer is faster and rougher.
const STEPS: i32 = 8;

/// The bundled engine's voice: Supertonic. A sentence goes in as text and
/// comes out as samples in memory.
pub struct Speaker {
    tts: *const c_void,
    destroy: Destroy,
    generate: Generate,
    destroy_audio: DestroyAudio,
    _library: Library,
}

// SAFETY: `tts` is a heap object `load` made and only `Drop` destroys; the pointer is never copied out of the struct, so the
// `Speaker` is its one owner and moving it to another thread moves that ownership. c-api.h (1.13.8) ties no synthesiser to
// the thread that made it, and `Speaker` is not `Sync`, so only one thread at a time ever calls into it.
unsafe impl Send for Speaker {}

impl Speaker {
    pub fn load(runtime: &Path, model: &Path) -> Result<Self, String> {
        let library = Library::open(&runtime.join(LIBRARY))?;
        let file = |name: &str| -> Result<CString, String> {
            let path = model.join(name);
            if !path.is_file() {
                return Err("the voice is incomplete".into());
            }
            CString::new(path.to_string_lossy().as_bytes()).map_err(|_| "a path has a NUL".to_string())
        };
        let duration_predictor = file("duration_predictor.int8.onnx")?;
        let text_encoder = file("text_encoder.int8.onnx")?;
        let vector_estimator = file("vector_estimator.int8.onnx")?;
        let vocoder = file("vocoder.int8.onnx")?;
        let tts_json = file("tts.json")?;
        let unicode_indexer = file("unicode_indexer.bin")?;
        let voice_style = file("voice.bin")?;
        let provider = CString::new("cpu").unwrap();
        // SAFETY: `library` is the pinned 1.13.8 build (engine.rs checks its SHA-256 when it is downloaded) and stays loaded as long as
        // the functions taken from it can be called (`_library` is a field of `Speaker`). Each function type is the C signature of
        // its symbol in that header, which is what `function` requires. `config` is zeroed (integers, floats and pointers only,
        // for which zero is valid), then set from `CString`s that outlive `create`; its layout is the header's, checked by
        // `the_voices_layout_is_the_headers`. A null result is refused, so `tts` is a live synthesiser.
        unsafe {
            let mut config: TtsConfig = std::mem::zeroed();
            config.model.supertonic = TtsSupertonic {
                duration_predictor: duration_predictor.as_ptr(),
                text_encoder: text_encoder.as_ptr(),
                vector_estimator: vector_estimator.as_ptr(),
                vocoder: vocoder.as_ptr(),
                tts_json: tts_json.as_ptr(),
                unicode_indexer: unicode_indexer.as_ptr(),
                voice_style: voice_style.as_ptr(),
            };
            config.model.num_threads = 2;
            config.model.provider = provider.as_ptr();
            config.max_num_sentences = 1;
            config.silence_scale = 0.2;

            let create: CreateTts = library.function("SherpaOnnxCreateOfflineTts")?;
            let mut speaker = Self {
                tts: std::ptr::null(),
                destroy: library.function("SherpaOnnxDestroyOfflineTts")?,
                generate: library.function("SherpaOnnxOfflineTtsGenerateWithConfig")?,
                destroy_audio: library.function("SherpaOnnxDestroyOfflineTtsGeneratedAudio")?,
                _library: library,
            };
            speaker.tts = create(&config);
            if speaker.tts.is_null() {
                return Err("the voice could not be loaded".into());
            }
            Ok(speaker)
        }
    }

    /// The sentence as sound: mono samples (-1…1) and their rate. Empty when
    /// there is nothing to say or it could not be said.
    pub fn say(&self, text: &str, voice: Voice) -> (Vec<f32>, u32) {
        let Ok(text) = CString::new(text.trim()) else { return (Vec::new(), 0) };
        if text.as_bytes().is_empty() {
            return (Vec::new(), 0);
        }
        // SAFETY: `self.tts` is the non-null synthesiser from `load`, alive until `Drop`. `config` is zeroed (a plain `#[repr(C)]` struct
        // of integers, floats and pointers, for which zero is valid) and its reference pointer is left null with a length of 0;
        // `text` is a `CString` that outlives the call, and the callback and its argument are null, which the API allows. The
        // audio is checked non-null, and `samples` non-null with `n > 0` before the slice of `n` floats is made; it is copied into
        // a `Vec` before `destroy_audio` frees it, once, and nothing from it is used afterwards.
        unsafe {
            let mut config: GenerationConfig = std::mem::zeroed();
            config.silence_scale = 0.2;
            config.speed = voice.speed;
            config.sid = voice.speaker;
            config.num_steps = STEPS;
            let audio = (self.generate)(self.tts, text.as_ptr(), &config, std::ptr::null(), std::ptr::null_mut());
            if audio.is_null() {
                return (Vec::new(), 0);
            }
            let out = if (*audio).samples.is_null() || (*audio).n <= 0 {
                (Vec::new(), 0)
            } else {
                (std::slice::from_raw_parts((*audio).samples, (*audio).n as usize).to_vec(), (*audio).sample_rate.max(0) as u32)
            };
            (self.destroy_audio)(audio);
            out
        }
    }
}

impl Drop for Speaker {
    fn drop(&mut self) {
        if !self.tts.is_null() {
            // SAFETY: `tts` is non-null (checked) and is the pointer `create` returned; `Drop` runs once, so it is destroyed once, and
            // `_library`, which holds `destroy`'s code, is dropped only after this returns.
            unsafe { (self.destroy)(self.tts) };
        }
    }
}

// ── Loading the library ───────────────────────────────────────────────────────

#[cfg(windows)]
pub(crate) const LIBRARY: &str = "sherpa-onnx-c-api.dll";
#[cfg(not(windows))]
pub(crate) const LIBRARY: &str = "libsherpa-onnx-c-api.so";

#[cfg(windows)]
pub(crate) struct Library(windows::Win32::Foundation::HMODULE);

#[cfg(windows)]
impl Library {
    /// By its full path, and its own folder searched for what it needs
    /// (onnxruntime.dll) — never the current directory or PATH.
    pub(crate) fn open(path: &Path) -> Result<Self, String> {
        use windows::core::HSTRING;
        use windows::Win32::System::LibraryLoader::{LoadLibraryExW, LOAD_WITH_ALTERED_SEARCH_PATH};
        if !path.is_absolute() || !path.is_file() {
            return Err("the speech engine is not installed".into());
        }
        // SAFETY: `path` is absolute and a file (checked above), so the call loads exactly that DLL (and, with the altered search path,
        // looks for what it needs in its own folder), never the current directory or `PATH`. The `HSTRING` is a temporary that
        // outlives the call. The file is the runtime engine.rs downloaded and checked against its SHA-256.
        unsafe { LoadLibraryExW(&HSTRING::from(path.as_os_str()), None, LOAD_WITH_ALTERED_SEARCH_PATH) }
            .map(Self)
            .map_err(|err| format!("the speech engine could not be loaded: {:#010x}", err.code().0))
    }

    /// `T` must be the function pointer type of that symbol.
    pub(crate) unsafe fn function<T: Copy>(&self, name: &str) -> Result<T, String> {
        use windows::core::PCSTR;
        use windows::Win32::System::LibraryLoader::GetProcAddress;
        let symbol = CString::new(name).map_err(|_| "bad name".to_string())?;
        // SAFETY: `self.0` is the module `open` loaded, which stays loaded until `Drop`, and `symbol` is a NUL-terminated `CString` that
        // outlives the call.
        let address = unsafe { GetProcAddress(self.0, PCSTR(symbol.as_ptr().cast())) }.ok_or_else(|| format!("{name} is missing from the speech engine"))?;
        assert_eq!(std::mem::size_of::<T>(), std::mem::size_of_val(&address));
        // SAFETY: the assertion on the line above makes `T` and the function pointer `address` the same size, so the copy reads no more
        // than `address` holds; that `T` is the function pointer type of this symbol is what the caller promises (see the
        // function's doc), and every caller uses one of the `unsafe extern "C" fn` aliases declared against the 1.13.8 header.
        Ok(unsafe { std::mem::transmute_copy(&address) })
    }
}

#[cfg(windows)]
impl Drop for Library {
    fn drop(&mut self) {
        // SAFETY: `self.0` is the module `open` loaded, `Drop` runs once, so it is freed once, and it is not used afterwards; the
        // structs that hold a `Library` have already destroyed their objects and stop calling its functions by this point.
        let _ = unsafe { windows::Win32::Foundation::FreeLibrary(self.0) };
    }
}

/// Linux comes with its own step of the plan.
#[cfg(not(windows))]
pub(crate) struct Library;

#[cfg(not(windows))]
impl Library {
    pub(crate) fn open(_path: &Path) -> Result<Self, String> {
        Err("the speech engine is not available on this system yet".into())
    }

    pub(crate) unsafe fn function<T: Copy>(&self, name: &str) -> Result<T, String> {
        Err(format!("{name} is missing"))
    }
}

/// The kind of model `PEIKA_VOICE_MODEL` holds, for the tests that load one:
/// `PEIKA_VOICE_FAMILY=transducer` for a Parakeet, Moonshine otherwise.
#[cfg(test)]
pub fn test_family() -> Family {
    match std::env::var("PEIKA_VOICE_FAMILY").as_deref() {
        Ok("transducer") => Family::Transducer,
        _ => Family::Moonshine,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_word_is_as_sure_as_the_least_sure_of_its_tokens() {
        let tokens = |list: &[(&str, f32)]| list.iter().map(|(t, p)| (t.to_string(), p.ln())).collect::<Vec<_>>();
        // "Open this squad." as Parakeet 0.6b wrote the user's "open discord".
        let heard = tokens(&[(" O", 0.84), ("p", 1.0), ("en", 1.0), (" this", 0.38), (" s", 0.79), ("qu", 1.0), ("ad", 0.99), (".", 0.68)]);
        let sure = words_sure("Open this squad.", &heard);
        assert_eq!(sure.len(), 3);
        assert!((sure[0] - 0.84).abs() < 1e-3 && (sure[1] - 0.38).abs() < 1e-3 && (sure[2] - 0.79).abs() < 1e-3, "{sure:?}");
        // Punctuation is no part of a word, wherever it stands.
        assert_eq!(words_sure("No, Discord.", &tokens(&[(" No", 0.9), (",", 0.2), (" D", 0.7), ("iscord", 0.8), (".", 0.1)])), [0.9, 0.7]);
        // Not the words of the text one for one, or no tokens: nothing is known.
        assert!(words_sure("open discord", &tokens(&[(" open", 0.9)])).is_empty());
        assert!(words_sure("open discord", &[]).is_empty());
        assert!(words_sure("", &[]).is_empty());
    }

    /// The struct sizes c-api.h 1.13.8 gives on a 64-bit target: a field added,
    /// dropped or reordered here would move every pointer after it.
    #[test]
    #[cfg(target_pointer_width = "64")]
    fn the_layout_is_the_headers() {
        assert_eq!(std::mem::size_of::<Whisper>(), 48);
        assert_eq!(std::mem::size_of::<Moonshine>(), 40);
        assert_eq!(std::mem::size_of::<FunAsrNano>(), 88);
        assert_eq!(std::mem::size_of::<Qwen3Asr>(), 64);
        assert_eq!(std::mem::size_of::<ModelConfig>(), 504);
        assert_eq!(std::mem::size_of::<RecognizerConfig>(), 608);
        // Read up to `ys_log_probs`, the eleventh field of the result.
        assert_eq!(std::mem::offset_of!(RecognizerResult, ys_log_probs), 80);
        assert_eq!(std::mem::size_of::<SileroVad>(), 32);
        assert_eq!(std::mem::size_of::<VadConfig>(), 88);
    }

    /// With the real engine and voice on disk (`PEIKA_VOICE_RUNTIME`,
    /// `PEIKA_VOICE_SPEAKER`), a sentence comes out as sound, and when
    /// `PEIKA_VOICE_MODEL` is there too, it is heard back as its words.
    /// `cargo test -p peika speech::sherpa -- --ignored --nocapture`
    #[test]
    #[ignore = "needs the downloaded engine"]
    fn a_sentence_is_said_and_heard_back() {
        let var = |name: &str| std::path::PathBuf::from(std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set")));
        let speaker = Speaker::load(&var("PEIKA_VOICE_RUNTIME"), &var("PEIKA_VOICE_SPEAKER")).expect("speaker");
        for voice in [Voice::FEMALE, Voice::MALE] {
            let started = std::time::Instant::now();
            let (samples, rate) = speaker.say("GitHub is added.", voice);
            let seconds = samples.len() as f64 / f64::from(rate.max(1));
            println!("said {seconds:.2} s at {rate} Hz in {:?}", started.elapsed());
            assert!(rate >= 16_000 && (0.6..4.0).contains(&seconds), "{seconds} s at {rate}");
            assert!(samples.iter().all(|s| s.is_finite() && s.abs() <= 1.5));
            assert!(samples.iter().any(|s| s.abs() > 0.05), "it is not silence");
            if let Ok(model) = std::env::var("PEIKA_VOICE_MODEL") {
                let engine = Engine::load(&var("PEIKA_VOICE_RUNTIME"), Path::new(&model), test_family()).expect("engine");
                let heard = engine.transcribe(rate, &samples).to_lowercase();
                println!("heard back: {heard:?}");
                assert!(heard.contains("added"), "{heard:?}");
            }
        }
        assert_eq!(speaker.say("   ", Voice::FEMALE).0.len(), 0);
    }

    /// The struct sizes c-api.h 1.13.8 gives on a 64-bit target, for the voice.
    #[test]
    #[cfg(target_pointer_width = "64")]
    fn the_voices_layout_is_the_headers() {
        assert_eq!(std::mem::size_of::<TtsVits>(), 56);
        assert_eq!(std::mem::size_of::<TtsMatcha>(), 56);
        assert_eq!(std::mem::size_of::<TtsKokoro>(), 64);
        assert_eq!(std::mem::size_of::<TtsKitten>(), 40);
        assert_eq!(std::mem::size_of::<TtsZipvoice>(), 64);
        assert_eq!(std::mem::size_of::<TtsPocket>(), 64);
        assert_eq!(std::mem::size_of::<TtsSupertonic>(), 56);
        assert_eq!(std::mem::size_of::<TtsModelConfig>(), 416);
        assert_eq!(std::mem::size_of::<TtsConfig>(), 448);
        assert_eq!(std::mem::size_of::<GenerationConfig>(), 56);
    }

    /// With the real engine and model on disk, a spoken sentence comes back as
    /// its words: `PEIKA_VOICE_RUNTIME`, `PEIKA_VOICE_MODEL` and
    /// `PEIKA_VOICE_WAV` (16-bit mono) say where they are.
    /// `cargo test -p peika speech::sherpa -- --ignored --nocapture`
    #[test]
    #[ignore = "needs the downloaded engine"]
    fn a_spoken_sentence_is_written_down() {
        let var = |name: &str| std::path::PathBuf::from(std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set")));
        let engine = Engine::load(&var("PEIKA_VOICE_RUNTIME"), &var("PEIKA_VOICE_MODEL"), test_family()).expect("engine");
        let bytes = std::fs::read(var("PEIKA_VOICE_WAV")).expect("wav");
        let rate = u32::from_le_bytes(bytes[24..28].try_into().unwrap());
        let data = bytes.windows(4).position(|w| w == b"data").expect("data chunk") + 8;
        let samples: Vec<f32> = bytes[data..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
        let started = std::time::Instant::now();
        let (text, sure) = engine.transcribe_sure(rate, &samples);
        // How sure of each word: a transducer says, the other models do not.
        println!("sure of each word: {:?}", sure.iter().map(|p| (p * 100.0).round() / 100.0).collect::<Vec<_>>());
        assert!(sure.is_empty() || sure.len() == text.split_whitespace().count());
        assert!(sure.iter().all(|p| (0.0..=1.0).contains(p)));
        println!("heard: {text:?} in {:?} ({} samples at {rate} Hz)", started.elapsed(), samples.len());
        let expected = std::env::var("PEIKA_VOICE_EXPECT").unwrap_or_default().to_lowercase();
        assert!(!text.is_empty());
        for word in expected.split_whitespace() {
            assert!(text.to_lowercase().contains(word), "{word:?} not in {text:?}");
        }
        // Twice: a recogniser is reused for every sentence.
        assert_eq!(engine.transcribe(rate, &samples), text);
        assert_eq!(engine.transcribe(rate, &[]), "");
    }
}
