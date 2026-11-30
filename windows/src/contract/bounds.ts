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
/** Notes about requests held (Rust MAX_REQUESTS). */
export const MAX_REQUEST_NOTES = 16;

/** Words in one `send-words`. */
export const MAX_SENT_WORDS = 4000;

/**
 * The most a host tells a theme about one area, per second. The real host
 * flushes every 100 ms, so ten; it is a promise to the theme, and a test.
 */
export const MAX_CHANGES_PER_SECOND = 10;
