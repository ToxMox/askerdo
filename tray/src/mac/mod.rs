/* What only a Mac has: the menu bar item, the popup's panel and the activity window, what
 * draws in them, and the system's opens. It answers what windows/mod.rs does, since the
 * shared files ask `sys` (docs/t3/mac.md, "The menu bar app").
 */
pub mod away;
mod canvas;
pub mod console_window;
mod install;
mod mark;
pub mod opener;
mod paint;
mod popup_window;
mod tray_window;

use std::ffi::c_void;
use std::sync::Arc;

use objc2::rc::autoreleasepool;
use objc2_app_kit::NSWorkspace;
use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString, NSURL, ns_string};

pub use tray_window::Window;

use crate::App;

/* the command line has no mode of a Mac's own */
pub const MODES: &[&str] = &[];

/* The server always passes arguments. Finder passes none, and then this may be the install app. */
pub fn mode(argv: &[String]) -> Option<i32> {
    if !argv.is_empty() {
        return None;
    }
    install::script().map(install::start)
}

/* the messages other threads post to the main one: the face moved, leave, the inbox grew,
   the feed moved */
pub const UPDATE: u32 = 1;
pub const QUIT: u32 = 2;
pub const ALERT: u32 = 3;
pub const CONSOLE: u32 = 4;

/* libdispatch, part of the system library every program links: dispatch_get_main_queue()
   is a macro for this address */
unsafe extern "C" {
    static _dispatch_main_q: c_void;
    fn dispatch_async_f(queue: *const c_void, context: *mut c_void, work: extern "C" fn(*mut c_void));
}

extern "C" fn heard(message: *mut c_void) {
    tray_window::heard(message as usize as u32);
}

/* The main queue runs in the app's loop, an open menu's included. There is one app and no
   handle, so the first argument says nothing here. */
pub fn post(_: isize, message: u32) {
    unsafe { dispatch_async_f(&raw const _dispatch_main_q, message as usize as *mut c_void, heard) };
}

/* year, month, day, hour, minute, second, millisecond */
pub fn local_time() -> [u16; 7] {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    let secs = now.as_secs() as libc::time_t;
    let mut t: libc::tm = unsafe { std::mem::zeroed() };
    unsafe { libc::localtime_r(&secs, &mut t) };
    [
        (t.tm_year + 1900) as u16,
        (t.tm_mon + 1) as u16,
        t.tm_mday as u16,
        t.tm_hour as u16,
        t.tm_min as u16,
        t.tm_sec as u16,
        now.subsec_millis() as u16,
    ]
}

/* a program here keeps the terminal that ran it */
pub fn attach_console() {}

/* Whether anything took the url. The network thread asks too, hence the pool. */
pub fn open_link(url: &str) -> bool {
    autoreleasepool(|_| {
        NSURL::URLWithString(&NSString::from_str(url)).is_some_and(|u| NSWorkspace::sharedWorkspace().openURL(&u))
    })
}

/* App Nap slows a program that shows no window, and an alert would come late, so this
   holds it off for the whole run. The Mac still sleeps as it likes. */
pub fn before_the_icon(_app: &Arc<App>) {
    let held = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
        ns_string!("AskerDo shows alerts as they arrive"),
    );
    std::mem::forget(held);
}
