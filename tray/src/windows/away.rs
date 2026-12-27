/* What the away report asks of Windows: the last input, and the session's lock from
 * WM_WTSSESSION_CHANGE on the tray's hidden window, which exists under --no-icon too; the
 * start value is read once from the session's own flags, so a tray started while locked
 * does not report 0 until an unlock.
 */
use std::sync::atomic::{AtomicBool, Ordering};

use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::System::RemoteDesktop::{
    NOTIFY_FOR_THIS_SESSION, WTS_CURRENT_SERVER_HANDLE, WTS_CURRENT_SESSION, WTS_SESSIONSTATE_LOCK,
    WTSFreeMemory, WTSINFOEXW, WTSQuerySessionInformationW, WTSRegisterSessionNotification,
    WTSSessionInfoEx, WTSUnRegisterSessionNotification,
};
use windows_sys::Win32::System::SystemInformation::GetTickCount;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows_sys::Win32::UI::WindowsAndMessaging::{WTS_SESSION_LOCK, WTS_SESSION_UNLOCK};

static LOCKED: AtomicBool = AtomicBool::new(false);

/* Whole seconds between two tick counts; both are GetTickCount's u32
   milliseconds, which wrap every 49.7 days, so the difference wraps too. */
pub fn idle_secs(now_tick: u32, last_input_tick: u32) -> u64 {
    (now_tick.wrapping_sub(last_input_tick) / 1000) as u64
}

pub fn idle() -> Option<u64> {
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    if unsafe { GetLastInputInfo(&mut info) } == 0 {
        return None;
    }
    Some(idle_secs(unsafe { GetTickCount() }, info.dwTime))
}

/* A session-change wParam moves the lock; every other code leaves it. */
pub fn session_change(code: u32) -> Option<bool> {
    match code {
        WTS_SESSION_LOCK => Some(true),
        WTS_SESSION_UNLOCK => Some(false),
        _ => None,
    }
}

pub fn locked() -> bool {
    LOCKED.load(Ordering::SeqCst)
}

pub fn set_locked(locked: bool) {
    LOCKED.store(locked, Ordering::SeqCst);
}

/* Registers the window for this session's changes and reads the lock as it
   stands. Returns false when the registration was refused. */
pub fn register(hwnd: HWND) -> bool {
    set_locked(locked_at_start());
    unsafe { WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) != 0 }
}

pub fn unregister(hwnd: HWND) {
    unsafe { WTSUnRegisterSessionNotification(hwnd) };
}

/* WTSSessionInfoEx's SessionFlags: WTS_SESSIONSTATE_LOCK means locked on
   Windows 8 and later (Windows 7 swapped the two values; this exe needs 10). */
fn locked_at_start() -> bool {
    let mut buf: windows_sys::core::PWSTR = std::ptr::null_mut();
    let mut len = 0u32;
    let ok = unsafe {
        WTSQuerySessionInformationW(
            WTS_CURRENT_SERVER_HANDLE,
            WTS_CURRENT_SESSION,
            WTSSessionInfoEx,
            &mut buf,
            &mut len,
        )
    };
    if ok == 0 || buf.is_null() {
        return false;
    }
    let locked = if (len as usize) >= std::mem::size_of::<WTSINFOEXW>() {
        let info = unsafe { &*(buf as *const WTSINFOEXW) };
        info.Level == 1
            && unsafe { info.Data.WTSInfoExLevel1.SessionFlags } as u32 == WTS_SESSIONSTATE_LOCK
    } else {
        false
    };
    unsafe { WTSFreeMemory(buf as _) };
    locked
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_is_whole_seconds_across_the_tick_wrap() {
        assert_eq!(idle_secs(10_999, 1_000), 9);
        assert_eq!(idle_secs(500, 500), 0);
        /* last input just before the wrap, now just after it */
        assert_eq!(idle_secs(2_000, u32::MAX - 2_999), 5);
    }

    #[test]
    fn only_the_two_lock_codes_move_the_lock() {
        assert_eq!(session_change(WTS_SESSION_LOCK), Some(true));
        assert_eq!(session_change(WTS_SESSION_UNLOCK), Some(false));
        assert_eq!(session_change(1), None);
    }
}
