// Taking a lock, also after a panic.
//
// The app unwinds on a panic, and a thread that panics while it holds a standard
// lock leaves it poisoned: every `lock().unwrap()` after that panics too, and
// one panic spreads to everything that uses the lock. The calls here give the
// data back all the same, clear the poison, and write one line in the log that
// names the place. It is a safety net: a panic is still a bug, and what is
// changed under a lock must not be left half changed by one (build the new
// value first, then put it in). tests/no-lock-unwrap.test.mjs keeps the other
// ways out.

use std::panic::{catch_unwind, AssertUnwindSafe, Location};
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError, RwLock, RwLockReadGuard, RwLockWriteGuard};

pub trait MutexExt<T: ?Sized> {
    /// The lock's data, whether or not a holder before panicked.
    #[track_caller]
    fn locked(&self) -> MutexGuard<'_, T>;
}

impl<T: ?Sized> MutexExt<T> for Mutex<T> {
    #[track_caller]
    fn locked(&self) -> MutexGuard<'_, T> {
        locked_with(self, note)
    }
}

pub trait RwLockExt<T: ?Sized> {
    #[track_caller]
    fn reading(&self) -> RwLockReadGuard<'_, T>;
    #[track_caller]
    fn writing(&self) -> RwLockWriteGuard<'_, T>;
}

impl<T: ?Sized> RwLockExt<T> for RwLock<T> {
    #[track_caller]
    fn reading(&self) -> RwLockReadGuard<'_, T> {
        reading_with(self, note)
    }

    #[track_caller]
    fn writing(&self) -> RwLockWriteGuard<'_, T> {
        writing_with(self, note)
    }
}

pub trait CondvarExt {
    /// Waits with `guard`. The poison, if there is any, is cleared by the
    /// lock's next `locked()`: from here there is only the guard.
    #[track_caller]
    fn wait_recovered<'a, T>(&self, guard: MutexGuard<'a, T>) -> MutexGuard<'a, T>;
}

impl CondvarExt for Condvar {
    #[track_caller]
    fn wait_recovered<'a, T>(&self, guard: MutexGuard<'a, T>) -> MutexGuard<'a, T> {
        wait_with(self, guard, note)
    }
}

/// `locked()`, with the line handed to `say`. For the log's own lock too, which
/// must not be taken again while it is held.
#[track_caller]
pub fn locked_with<'a, T: ?Sized>(lock: &'a Mutex<T>, say: impl FnOnce(&str)) -> MutexGuard<'a, T> {
    let at = Location::caller();
    lock.lock().unwrap_or_else(|poisoned| recovered(poisoned, at, || lock.clear_poison(), say))
}

#[track_caller]
fn reading_with<'a, T: ?Sized>(lock: &'a RwLock<T>, say: impl FnOnce(&str)) -> RwLockReadGuard<'a, T> {
    let at = Location::caller();
    lock.read().unwrap_or_else(|poisoned| recovered(poisoned, at, || lock.clear_poison(), say))
}

#[track_caller]
fn writing_with<'a, T: ?Sized>(lock: &'a RwLock<T>, say: impl FnOnce(&str)) -> RwLockWriteGuard<'a, T> {
    let at = Location::caller();
    lock.write().unwrap_or_else(|poisoned| recovered(poisoned, at, || lock.clear_poison(), say))
}

#[track_caller]
fn wait_with<'a, T>(cv: &Condvar, guard: MutexGuard<'a, T>, say: impl FnOnce(&str)) -> MutexGuard<'a, T> {
    let at = Location::caller();
    cv.wait(guard).unwrap_or_else(|poisoned| recovered(poisoned, at, || (), say))
}

#[cold]
fn recovered<G>(poisoned: PoisonError<G>, at: &Location<'_>, clear: impl FnOnce(), say: impl FnOnce(&str)) -> G {
    let guard = poisoned.into_inner();
    clear();
    // Writing the line is guarded: it may not poison this lock again, nor end a
    // `Drop` that takes a lock while its thread unwinds.
    let _ = catch_unwind(AssertUnwindSafe(|| say(&line(at))));
    guard
}

/// The place only: never the panic's message, never what the lock holds.
fn line(at: &Location<'_>) -> String {
    format!("a lock was recovered at {}:{}", place(at.file()), at.line())
}

/// "voice/mod.rs", without the folders before `src/`.
fn place(file: &str) -> String {
    let file = file.replace('\\', "/");
    match file.rfind("src/") {
        Some(at) => file[at + "src/".len()..].to_string(),
        None => file,
    }
}

/// One line in peika.log. Tests must never write to the real one.
fn note(line: &str) {
    #[cfg(not(test))]
    crate::log::line(line);
    #[cfg(test)]
    eprintln!("{line}");
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Duration;

    use super::*;

    const SECRET: &str = "what the panic said";

    /// Panics on a thread of its own, in `f`.
    fn panic_in(f: impl FnOnce() + Send + 'static) {
        assert!(std::thread::spawn(f).join().is_err());
    }

    fn poisoned_mutex() -> Arc<Mutex<Vec<u8>>> {
        let lock = Arc::new(Mutex::new(vec![1, 2]));
        let held = lock.clone();
        panic_in(move || {
            let mut data = held.lock().unwrap();
            data.push(3);
            panic!("{SECRET}");
        });
        assert!(lock.is_poisoned());
        lock
    }

    fn poisoned_rwlock() -> Arc<RwLock<u8>> {
        let lock = Arc::new(RwLock::new(7));
        let held = lock.clone();
        panic_in(move || {
            let _data = held.write().unwrap();
            panic!("{SECRET}");
        });
        assert!(lock.is_poisoned());
        lock
    }

    /// One line, which names this file and `line` and says nothing of the panic.
    fn assert_line(lines: &[String], line: u32) {
        assert_eq!(lines, [format!("a lock was recovered at lock.rs:{line}")]);
        assert!(!lines[0].contains(SECRET));
    }

    #[test]
    fn a_poisoned_mutex_gives_its_data_is_cleared_and_says_where() {
        let lock = poisoned_mutex();
        let mut lines = Vec::new();
        let here = line!() + 1;
        assert_eq!(*locked_with(&lock, |l| lines.push(l.to_string())), [1, 2, 3]);
        assert!(!lock.is_poisoned());
        assert_line(&lines, here);
        // The next call has nothing left to say.
        drop(locked_with(&lock, |l| lines.push(l.to_string())));
        assert_eq!(lines.len(), 1);
    }

    #[test]
    fn the_trait_recovers_as_well() {
        let lock = poisoned_mutex();
        lock.locked().push(4);
        assert!(!lock.is_poisoned());
        assert_eq!(*lock.locked(), [1, 2, 3, 4]);
    }

    #[test]
    fn a_poisoned_rwlock_recovers_for_reading_and_for_writing() {
        let lock = poisoned_rwlock();
        let mut lines = Vec::new();
        let here = line!() + 1;
        assert_eq!(*reading_with(&lock, |l| lines.push(l.to_string())), 7);
        assert!(!lock.is_poisoned());
        assert_line(&lines, here);

        let lock = poisoned_rwlock();
        let mut lines = Vec::new();
        let here = line!() + 1;
        *writing_with(&lock, |l| lines.push(l.to_string())) = 8;
        assert!(!lock.is_poisoned());
        assert_line(&lines, here);
        assert_eq!(*lock.reading(), 8);

        let lock = poisoned_rwlock();
        *lock.writing() = 9;
        assert!(!lock.is_poisoned());
    }

    #[test]
    fn a_wait_gets_the_guard_back_when_the_lock_is_poisoned_meanwhile() {
        let pair = Arc::new((Mutex::new(false), Condvar::new()));
        let other = pair.clone();
        // Held until the wait below lets go of it.
        let mut guard = pair.0.lock().unwrap();
        let waker = std::thread::spawn(move || {
            let mut on = other.0.lock().unwrap();
            *on = true;
            other.1.notify_all();
            panic!("{SECRET}");
        });
        let mut lines = Vec::new();
        let mut here = 0;
        while !*guard {
            here = line!() + 1;
            guard = wait_with(&pair.1, guard, |l| lines.push(l.to_string()));
        }
        drop(guard);
        assert!(waker.join().is_err());
        assert_line(&lines, here);
        // Cleared by the next one to take it.
        assert!(pair.0.is_poisoned());
        assert!(*pair.0.locked());
        assert!(!pair.0.is_poisoned());
    }

    #[test]
    fn without_a_panic_nothing_is_said() {
        let mut lines = Vec::new();
        let lock = Mutex::new(1);
        drop(locked_with(&lock, |l| lines.push(l.to_string())));
        let rw = RwLock::new(1);
        drop(reading_with(&rw, |l| lines.push(l.to_string())));
        drop(writing_with(&rw, |l| lines.push(l.to_string())));
        let pair = Arc::new((Mutex::new(false), Condvar::new()));
        let other = pair.clone();
        let mut guard = pair.0.locked();
        let waker = std::thread::spawn(move || {
            *other.0.locked() = true;
            other.1.notify_all();
        });
        while !*guard {
            guard = wait_with(&pair.1, guard, |l| lines.push(l.to_string()));
        }
        drop(guard);
        waker.join().unwrap();
        assert!(lines.is_empty());
    }

    #[test]
    fn a_line_that_cannot_be_written_does_not_panic_nor_poison_again() {
        let lock = poisoned_mutex();
        assert_eq!(locked_with(&lock, |_| panic!("the log")).len(), 3);
        assert!(!lock.is_poisoned());
    }

    #[test]
    fn it_works_in_a_drop_while_its_thread_unwinds() {
        struct Clears(Arc<Mutex<Vec<u8>>>);
        impl Drop for Clears {
            fn drop(&mut self) {
                self.0.locked().clear();
            }
        }
        let lock = poisoned_mutex();
        let held = Clears(lock.clone());
        panic_in(move || {
            let _held = held;
            panic!("{SECRET}");
        });
        assert!(lock.locked().is_empty());
        assert!(!lock.is_poisoned());
    }

    #[test]
    fn the_place_is_the_file_under_src() {
        assert_eq!(place(r"src-tauri\src\voice\mod.rs"), "voice/mod.rs");
        assert_eq!(place("/home/someone/peika/windows/src-tauri/src/pipe.rs"), "pipe.rs");
        assert_eq!(place("pipe.rs"), "pipe.rs");
    }

    #[test]
    fn the_trait_waits_until_it_is_woken() {
        // `wait_recovered` through the trait, woken by the other side.
        let pair = Arc::new((Mutex::new(0), Condvar::new()));
        let other = pair.clone();
        let waker = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(5));
            *other.0.locked() = 1;
            other.1.notify_all();
        });
        let mut guard = pair.0.locked();
        while *guard == 0 {
            guard = pair.1.wait_recovered(guard);
        }
        assert_eq!(*guard, 1);
        drop(guard);
        waker.join().unwrap();
    }
}
