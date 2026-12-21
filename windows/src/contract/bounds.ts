// The bounds of everything in the new areas. Lengths are UTF-16 units
// (`text.length`); Rust counts bytes and cuts earlier, which is safe.
// Where a number is also fixed in Rust, the Rust name is in the comment.

/** An id: at most this long, and only [A-Za-z0-9._:-]. */
export const MAX_ID = 64;
/** A name or short title. */
export const MAX_NAME = 80;
/** One line of words. */
export const MAX_LINE = 200;
/** A reason. */
export const MAX_REASON = 160;
/** A question (Rust MAX_QUESTION). */
export const MAX_QUESTION_TEXT = 500;
/** A choice (Rust MAX_LABEL). */
export const MAX_CHOICE_LABEL = 120;
/** A choice's note (Rust MAX_DESCRIPTION). */
export const MAX_CHOICE_NOTE = 300;

/** The levels of a request's risk, from least to most. */
export const REQUEST_RISKS = ["read", "edit", "run", "net", "ask"] as const;

/** Uses per light. */
export const MAX_USES = 8;
/** Jobs at once. */
export const MAX_JOBS = 32;
/** Open questions at once. */
export const MAX_QUESTIONS = 8;
/** Choices in one question (Rust MAX_OPTIONS). */
export const MAX_CHOICES = 8;

/** People at once. */
export const MAX_PEOPLE = 16;
/** Items in what happened. */
export const MAX_HAPPENED = 50;
/** Items on the shelf. */
export const MAX_SHELF = 24;
/** The longest screenshot preview a snapshot carries, in characters of its data URL (a 320 px wide PNG is far less). */
export const MAX_THUMB = 600_000;
/** Notes about requests held (Rust MAX_REQUESTS). */
export const MAX_REQUEST_NOTES = 16;

/** Words in one `send-words`. */
export const MAX_SENT_WORDS = 4000;

/**
 * The most a host tells a theme about one area, per second. The real host
 * flushes every 100 ms, so ten; it is a promise to the theme, and a test.
 */
export const MAX_CHANGES_PER_SECOND = 10;

// ---- the rest of the new island: music, timers, usage, today, conversations,
// the ask line, voice, quick controls, the bar's choices, find and geometry ----

/** Timers at once. */
export const MAX_TIMERS = 8;
/** Usage meters. */
export const MAX_METERS = 8;
/** Cards for today. */
export const MAX_CARDS = 12;
/** Past conversations listed. */
export const MAX_CONVERSATIONS = 12;
/** Things a question goes with, besides the words. */
export const MAX_GOES_WITH = 8;
/** Looks to choose from. */
export const MAX_LOOKS = 8;
/** Choices of the bar: one per part. */
export const MAX_BAR = 11;
/** Results of one `find`. */
export const MAX_FOUND = 8;
/** The query of `find`, in units. */
export const MAX_QUERY = 200;
/** The voice's words so far; the end is kept. */
export const MAX_WORDS = 500;
/** Press areas for one size. */
export const MAX_AREAS = 16;
/** The largest x, y, width or height, in logical pixels. */
export const MAX_COORD = 4000;
/** The longest timer a theme may start, in minutes. */
export const MAX_TIMER_MINUTES = 1440;
/** Voice loudness samples a second, at most. They are not state. */
export const MAX_LEVEL_PER_SECOND = 60;
/** `find` calls a second, at most. */
export const MAX_FIND_PER_SECOND = 10;
/** Cursor points a second, at most. They are not state. */
export const MAX_CURSOR_PER_SECOND = 30;
/** Auto-shrink after, in seconds: never (0), or one of these. */
export const SHRINK_CHOICES: readonly number[] = [0, 30, 60, 300];
/** Size, in percent: at least, at most, in steps of, and when not fed. */
export const SIZE_MIN = 90;
export const SIZE_MAX = 130;
export const SIZE_STEP = 5;
export const SIZE_DEFAULT = 100;
/** The sources of the cards under the bar, one switch each. */
export const NOTE_SOURCES = ["finished", "failed", "timer", "mail", "shelf", "peika"] as const;
/** Quiet hours: none, 10 PM to 7 AM, 11 PM to 8 AM, or the weekends. */
export const QUIET_HOURS = ["off", "22", "23", "weekends"] as const;
/** The sound an agent's request makes. */
export const NEEDS_SOUNDS = ["chime", "knock", "two", "none"] as const;
/** The interface sounds' volume, in percent, in steps of 5. */
export const VOLUME_MAX = 100;
/** The longest Peika may be hidden for, in minutes. */
export const MAX_HIDE_MINUTES = 1440;

// ---- one ask: Listening, Thinking, Done ----

/** Steps of one turn. */
export const MAX_STEPS = 8;
/** An answer's text, in units; the start is kept. */
export const MAX_ANSWER = 2000;
/** What the user said or typed, in units; the end is kept. */
export const MAX_SAID = 500;
/** Done folds away after this many seconds: at least, at most, and when not fed. */
export const FOLD_MIN = 3;
export const FOLD_MAX = 15;
export const FOLD_DEFAULT = 6;
/** The voice's loudness bands, low to high. */
export const LEVEL_BANDS = 6;

// ---- a session's detail and Chats ----

/** Sessions with a detail at once. */
export const MAX_DETAILS = 16;
/** Chats listed. */
export const MAX_CHATS = 40;
/** Parts of one conversation; when more, the oldest are left out. */
export const MAX_PARTS = 60;
/** One user message or agent answer, in units; an answer keeps its start. */
export const MAX_PART_TEXT = 4000;
/** What a tool printed, in units. */
export const MAX_TOOL_OUTPUT = 2000;
/** A tool's label or result, in units. */
export const MAX_TOOL_LABEL = 160;
/** Files in one part's edits. */
export const MAX_EDITS = 8;
/** Files a session touched. */
export const MAX_TOUCHED = 24;
/** Lines of one file's diff. */
export const MAX_DIFF_LINES = 60;
/** One line of a diff, in units. */
export const MAX_DIFF_TEXT = 200;
/** A project-relative path, in units; an absolute path is cut to its last two parts. */
export const MAX_PATH = 160;
/** Providers, and the models of one. */
export const MAX_PROVIDERS = 12;
export const MAX_MODELS = 60;
/** Recent folders, and pull requests listed. */
export const MAX_FOLDERS = 40;
export const MAX_PULLS = 16;
