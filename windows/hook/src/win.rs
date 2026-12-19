//! The little bit of Win32 the relay needs: who we are, and who is on the other
//! end of the pipe.
//!
//! Named pipes live in a machine-wide namespace, so `\\.\pipe\peika-<name>` can
//! be created by *any* account that gets there first. Two defences, both cheap:
//! the pipe name carries our SID, and once connected we check the server process
//! really belongs to us before sending anything.

use std::time::{Duration, Instant};

use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE, LocalFree, HLOCAL};
use windows::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
use windows::Win32::System::Pipes::GetNamedPipeServerProcessId;
use windows::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
};

use crate::CONNECT_TIMEOUT;

/// `ERROR_PIPE_BUSY` — every instance is serving someone else right now. This is
/// the one error worth retrying: the server exists and a slot will free up.
const ERROR_PIPE_BUSY: i32 = 231;

/// `\\.\pipe\peika-<sid>`. The SID keeps two accounts on the same machine from
/// ever meeting on the same pipe; the name falls back to the user name only if
/// the SID cannot be read at all, which should not happen.
fn pipe_path() -> String {
    let key = current_user_sid()
        .unwrap_or_else(|| std::env::var("USERNAME").unwrap_or_else(|_| "user".into()));
    format!(r"\\.\pipe\peika-{key}")
}

/// Opens the pipe. Retries only while the server is busy: any other error means
/// there is nothing to talk to, and waiting would only delay Claude Code.
pub fn connect() -> Option<std::fs::File> {
    use std::os::windows::io::AsRawHandle;
    let path = pipe_path();
    let deadline = Instant::now() + CONNECT_TIMEOUT;
    loop {
        match std::fs::OpenOptions::new().read(true).write(true).open(&path) {
            Ok(file) => {
                let handle = HANDLE(file.as_raw_handle());
                // Somebody else's server on our pipe name gets nothing from us.
                return pipe_server_is_same_user(handle).then_some(file);
            }
            Err(err) => {
                if err.raw_os_error() != Some(ERROR_PIPE_BUSY) || Instant::now() >= deadline {
                    return None;
                }
                std::thread::sleep(Duration::from_millis(15));
            }
        }
    }
}

/// The SID of the account this process runs as, as `S-1-5-21-…`.
pub fn current_user_sid() -> Option<String> {
    // SAFETY: `GetCurrentProcess` takes nothing and returns the always-valid pseudo handle of this process; `token_sid` only
    // borrows it (it never closes `process`), and the pseudo handle needs no closing.
    unsafe { token_sid(GetCurrentProcess()) }
}

/// True when the process serving `handle` runs as the same user we do.
///
/// A failure to answer is treated as "not ours": refusing to talk to a pipe we
/// cannot vouch for costs one hook event, while trusting it could hand another
/// account on this machine the contents of every tool call.
pub fn pipe_server_is_same_user(handle: HANDLE) -> bool {
    let Some(mine) = current_user_sid() else { return false };
    // SAFETY: `handle` is the client end of the pipe that `connect` opened and still owns (`file` is moved out only after this
    // call returns), and `pid` is a local the call writes through. `OpenProcess` hands back a handle we own, which is
    // closed below after `token_sid` has only borrowed it, so it is neither used after the close nor closed twice.
    unsafe {
        let mut pid = 0u32;
        if GetNamedPipeServerProcessId(handle, &mut pid).is_err() || pid == 0 {
            return false;
        }
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };
        let theirs = token_sid(process);
        let _ = CloseHandle(process);
        theirs.as_deref() == Some(mine.as_str())
    }
}

/// The user SID behind a process handle. `process` is borrowed, never closed.
///
/// # Safety
/// `process` must be a valid process handle with `PROCESS_QUERY_LIMITED_INFORMATION`.
unsafe fn token_sid(process: HANDLE) -> Option<String> {
    let mut token = HANDLE::default();
    // SAFETY: the caller guarantees `process` is valid; `token` is a local the call fills.
    unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) }.ok()?;

    // First call sizes the buffer, second fills it.
    let mut needed = 0u32;
    // SAFETY: `token` was just opened with TOKEN_QUERY; with no buffer the call only writes `needed`.
    let _ = unsafe { GetTokenInformation(token, TokenUser, None, 0, &mut needed) };
    if needed == 0 {
        // SAFETY: `token` is ours and closed once.
        let _ = unsafe { CloseHandle(token) };
        return None;
    }
    let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
    // SAFETY: `buf` holds at least `needed` bytes and lives across the call; `token` is still open.
    let ok = unsafe { GetTokenInformation(token, TokenUser, Some(buf.as_mut_ptr().cast()), needed, &mut needed) }.is_ok();
    // SAFETY: `token` is ours and closed once, after its last use.
    let _ = unsafe { CloseHandle(token) };
    if !ok {
        return None;
    }

    // SAFETY: the call succeeded, so `buf`, which holds at least the bytes it asked for and is aligned for `TOKEN_USER` (no more
    // than 8, which a test checks), starts with one. Its SID points into `buf`, which outlives its use.
    let user = unsafe { &*(buf.as_ptr() as *const TOKEN_USER) };
    let mut text = PWSTR::null();
    // SAFETY: `user.User.Sid` points into `buf`, still alive; `text` is a local the call fills with a LocalAlloc'd string.
    unsafe { ConvertSidToStringSidW(user.User.Sid, &mut text) }.ok()?;
    // SAFETY: the call succeeded, so `text` is a NUL-terminated wide string, read before it is freed.
    let sid = unsafe { text.to_string() }.ok();
    // SAFETY: `text` came from ConvertSidToStringSidW, which says to free it with LocalFree, once.
    let _ = unsafe { LocalFree(Some(HLOCAL(text.0 as *mut _))) };
    sid
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_account_is_read_from_a_buffer_aligned_for_it() {
        assert!(std::mem::align_of::<TOKEN_USER>() <= std::mem::align_of::<u64>());
        assert!(current_user_sid().is_some_and(|sid| sid.starts_with("S-1-")));
    }
}
