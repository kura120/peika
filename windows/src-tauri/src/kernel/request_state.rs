// The request window's life, as rules: whether its page can be relied on, when
// it is shown, where, and who may speak for it.
//
// This file is pure and must stay so: no window, no task, no file and no clock.
// Every time is given, as the time since the window was made.
// tests/request-window.test.mjs reads it.

use std::time::Duration;

/// How long the page has to say it is ready.
pub const LOADS_WITHIN: Duration = Duration::from_secs(10);
/// How long it has to ask again after a nudge.
pub const ANSWERS_WITHIN: Duration = Duration::from_millis(1500);

/// The label of the only window that may answer.
pub const LABEL: &str = "request";

/// The window's size, logical pixels.
pub const WIDTH: f64 = 368.0;
pub const MIN_HEIGHT: f64 = 96.0;
pub const MAX_HEIGHT: f64 = 560.0;
/// Its place: just under the closed island, and away from the sides.
pub const MARGIN: Margin = Margin { top: 52.0, side: 12.0 };

/// Whether a call may be answered. `label` is the one the app knows the calling
/// page by, never one a page sends.
pub fn only_here(label: &str, made: bool) -> bool {
    made && label == LABEL
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stage {
    Loading,
    Ready,
    Lost,
}

/// What was heard of the page, or that someone looked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Beat {
    Ready,
    Nudged,
    Pulled,
    Looked,
}

/// What is worth a line in the log.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change {
    Ready,
    NotLoaded,
    Silent,
    Back,
}

/// Whether the page can be relied on to draw a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Health {
    stage: Stage,
    /// It said it was ready, once.
    loaded: bool,
    /// The oldest nudge it has not asked again after.
    nudged: Option<Duration>,
}

impl Default for Health {
    fn default() -> Self {
        Self { stage: Stage::Loading, loaded: false, nudged: None }
    }
}

impl Health {
    /// One change at most for a call.
    pub fn apply(&mut self, beat: Beat, now: Duration) -> Option<Change> {
        match beat {
            // A page that comes late is there all the same.
            Beat::Ready => {
                let was = self.stage;
                *self = Self { stage: Stage::Ready, loaded: true, nudged: None };
                match was {
                    Stage::Loading => Some(Change::Ready),
                    Stage::Lost => Some(Change::Back),
                    Stage::Ready => None,
                }
            }
            Beat::Pulled => {
                self.nudged = None;
                match self.stage {
                    // One that never said it was ready has drawn nothing.
                    Stage::Lost if self.loaded => {
                        self.stage = Stage::Ready;
                        Some(Change::Back)
                    }
                    Stage::Loading | Stage::Ready | Stage::Lost => None,
                }
            }
            Beat::Nudged => {
                let change = self.look(now);
                if self.stage == Stage::Ready && self.nudged.is_none() {
                    self.nudged = Some(now);
                }
                change
            }
            Beat::Looked => self.look(now),
        }
    }

    fn look(&mut self, now: Duration) -> Option<Change> {
        match self.stage {
            Stage::Loading if now > LOADS_WITHIN => {
                self.stage = Stage::Lost;
                Some(Change::NotLoaded)
            }
            Stage::Ready if self.overdue(now) => {
                self.stage = Stage::Lost;
                Some(Change::Silent)
            }
            Stage::Loading | Stage::Ready | Stage::Lost => None,
        }
    }

    fn overdue(&self, now: Duration) -> bool {
        self.nudged.is_some_and(|at| now.saturating_sub(at) > ANSWERS_WITHIN)
    }

    /// The one thing that those who rely on the window ask.
    pub fn usable(&self, now: Duration) -> bool {
        self.stage == Stage::Ready && !self.overdue(now)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Want {
    Show,
    Park,
}

/// Decided from what Peika knows, never from what the page says of itself.
pub fn want(waiting: usize, usable: bool) -> Want {
    if waiting > 0 && usable {
        Want::Show
    } else {
        Want::Park
    }
}

/// The height a page asked for, within the bounds; nothing when it is no number.
pub fn clamp_height(height: f64) -> Option<f64> {
    height.is_finite().then(|| height.clamp(MIN_HEIGHT, MAX_HEIGHT))
}

/// A display's work area, physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Work {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Logical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Size {
    pub width: f64,
    pub height: f64,
}

/// Logical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Margin {
    pub top: f64,
    pub side: f64,
}

/// Where the window is and how large, physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Placed {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// At the top of the work area, centred. A work area that is too small makes the
/// window smaller; it never leaves it.
pub fn place(work: Work, scale: f64, size: Size, margin: Margin) -> Placed {
    let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
    let px = |logical: f64| (logical * scale).round().max(0.0) as u32;

    let sides = px(margin.side).saturating_mul(2);
    let room = if sides < work.width { work.width - sides } else { work.width };
    let width = px(size.width).min(room);
    let top = if px(margin.top) < work.height { px(margin.top) } else { 0 };
    let height = px(size.height).min(work.height - top);
    Placed {
        x: work.x.saturating_add_unsigned((work.width - width) / 2),
        y: work.y.saturating_add_unsigned(top),
        width,
        height,
    }
}

/// Which task keeps the window above the others: the last one started, until it
/// is stopped.
#[derive(Debug, Default)]
pub struct Keeper {
    generation: u64,
    on: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Turn(u64);

impl Keeper {
    pub fn start(&mut self) -> Turn {
        self.generation = self.generation.wrapping_add(1);
        self.on = true;
        Turn(self.generation)
    }

    pub fn stop(&mut self) {
        self.on = false;
    }

    pub fn still(&self, turn: Turn) -> bool {
        self.on && self.generation == turn.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    #[test]
    fn only_the_window_itself_once_it_is_made() {
        assert!(only_here("request", true));
        assert!(!only_here("request", false));
        for label in ["island", "settings", "peika", "toast", "pill", "capture", "", "Request", "request ", "request2", "request-window"] {
            assert!(!only_here(label, true), "{label:?}");
            assert!(!only_here(label, false), "{label:?}");
        }
    }

    #[test]
    fn a_page_that_says_so_is_ready() {
        let mut health = Health::default();
        assert!(!health.usable(ms(0)));
        // It asked once, before it has drawn.
        assert_eq!(health.apply(Beat::Pulled, ms(300)), None);
        assert!(!health.usable(ms(300)));
        assert_eq!(health.apply(Beat::Ready, ms(400)), Some(Change::Ready));
        assert!(health.usable(ms(400)));
        assert_eq!(health.apply(Beat::Ready, ms(500)), None);
        assert_eq!(health.apply(Beat::Looked, ms(60_000)), None);
        assert!(health.usable(ms(60_000)));
    }

    #[test]
    fn a_page_that_does_not_load_is_lost() {
        let mut health = Health::default();
        assert_eq!(health.apply(Beat::Looked, LOADS_WITHIN), None);
        assert_eq!(health.apply(Beat::Looked, LOADS_WITHIN + ms(1)), Some(Change::NotLoaded));
        assert!(!health.usable(LOADS_WITHIN + ms(1)));
        assert_eq!(health.apply(Beat::Looked, ms(20_000)), None);
        // Asking is not being ready.
        assert_eq!(health.apply(Beat::Pulled, ms(20_000)), None);
        assert!(!health.usable(ms(20_000)));
        assert_eq!(health.apply(Beat::Ready, ms(21_000)), Some(Change::Back));
        assert!(health.usable(ms(21_000)));
    }

    #[test]
    fn a_nudge_is_answered_in_time_or_the_page_is_lost() {
        let mut health = Health::default();
        // One sent while it loads is not waited for.
        assert_eq!(health.apply(Beat::Nudged, ms(0)), None);
        let _ = health.apply(Beat::Ready, ms(5000));
        assert!(health.usable(ms(9000)));

        assert_eq!(health.apply(Beat::Nudged, ms(10_000)), None);
        // The first one counts.
        assert_eq!(health.apply(Beat::Nudged, ms(11_000)), None);
        assert!(health.usable(ms(11_500)));
        assert!(!health.usable(ms(11_501)));
        assert_eq!(health.apply(Beat::Pulled, ms(11_400)), None);
        assert!(health.usable(ms(20_000)));

        assert_eq!(health.apply(Beat::Nudged, ms(30_000)), None);
        assert_eq!(health.apply(Beat::Looked, ms(31_500)), None);
        assert_eq!(health.apply(Beat::Looked, ms(31_501)), Some(Change::Silent));
        assert_eq!(health.apply(Beat::Looked, ms(31_502)), None);
        assert_eq!(health.apply(Beat::Nudged, ms(31_600)), None);
        assert!(!health.usable(ms(31_600)));
        assert_eq!(health.apply(Beat::Pulled, ms(40_000)), Some(Change::Back));
        assert_eq!(health.apply(Beat::Pulled, ms(40_001)), None);
        assert!(health.usable(ms(50_000)));
    }

    #[test]
    fn it_is_shown_for_something_that_waits_on_a_page_that_works() {
        assert_eq!(want(0, true), Want::Park);
        assert_eq!(want(0, false), Want::Park);
        assert_eq!(want(1, true), Want::Show);
        assert_eq!(want(64, true), Want::Show);
        assert_eq!(want(1, false), Want::Park);
    }

    #[test]
    fn a_height_is_kept_within_its_bounds() {
        for (asked, got) in [(95.9, 96.0), (-5.0, 96.0), (0.0, 96.0), (96.0, 96.0), (300.5, 300.5), (560.0, 560.0), (1e9, 560.0)] {
            assert_eq!(clamp_height(asked), Some(got), "{asked}");
        }
        for asked in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert_eq!(clamp_height(asked), None);
        }
    }

    const SIZE: Size = Size { width: WIDTH, height: 200.0 };

    #[test]
    fn it_is_centred_at_the_top_at_every_scale() {
        let work = Work { x: 0, y: 0, width: 1920, height: 1080 };
        for (scale, want) in [
            (1.0, Placed { x: 776, y: 52, width: 368, height: 200 }),
            (1.25, Placed { x: 730, y: 65, width: 460, height: 250 }),
            (1.5, Placed { x: 684, y: 78, width: 552, height: 300 }),
            (2.0, Placed { x: 592, y: 104, width: 736, height: 400 }),
        ] {
            assert_eq!(place(work, scale, SIZE, MARGIN), want, "{scale}");
        }
    }

    #[test]
    fn it_follows_the_work_area() {
        let left = Work { x: -2560, y: -300, width: 2560, height: 1400 };
        assert_eq!(place(left, 1.0, SIZE, MARGIN), Placed { x: -1464, y: -248, width: 368, height: 200 });
        // A taskbar at the top.
        let under = Work { x: 0, y: 48, width: 1920, height: 1032 };
        assert_eq!(place(under, 1.0, SIZE, MARGIN), Placed { x: 776, y: 100, width: 368, height: 200 });
    }

    #[test]
    fn it_never_leaves_a_small_work_area() {
        for (width, height) in [(380, 200), (300, 120), (20, 20), (1, 1), (0, 0)] {
            let work = Work { x: -7, y: 9, width, height };
            for scale in [1.0, 1.5, 2.0, 0.0, f64::NAN] {
                let at = place(work, scale, SIZE, MARGIN);
                let inside = at.x >= work.x
                    && at.y >= work.y
                    && i64::from(at.x) + i64::from(at.width) <= i64::from(work.x) + i64::from(width)
                    && i64::from(at.y) + i64::from(at.height) <= i64::from(work.y) + i64::from(height);
                assert!(inside, "{work:?} {scale} {at:?}");
            }
        }
        // Narrower than the window and its margins.
        let narrow = Work { x: 0, y: 0, width: 380, height: 1000 };
        assert_eq!(place(narrow, 1.0, SIZE, MARGIN), Placed { x: 12, y: 52, width: 356, height: 200 });
    }

    #[test]
    fn only_the_last_keeper_keeps_on() {
        let mut keeper = Keeper::default();
        let first = keeper.start();
        assert!(keeper.still(first));
        let second = keeper.start();
        assert!(!keeper.still(first));
        assert!(keeper.still(second));
        keeper.stop();
        assert!(!keeper.still(second));
        let third = keeper.start();
        assert!(keeper.still(third) && !keeper.still(second));
    }
}
