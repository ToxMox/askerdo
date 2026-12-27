/* What only Windows has: the tray window and its icon, the popup's and the activity
 * window, what draws in them, the shell's opens, the Start Menu shortcut, the registry
 * and the scheduled task's action. main.rs names this folder `sys`, so the shared files
 * ask `sys` and mac/mod.rs answers the same questions there.
 */
pub mod away;
pub mod console_window;
pub mod icon;
pub mod opener;
pub mod paint;
pub mod popup_window;
pub mod registry;
pub mod serve;
pub mod shortcut;
mod tray_window;

use std::sync::Arc;

use windows_sys::Win32::Foundation::{HWND, SYSTEMTIME};
use windows_sys::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
use windows_sys::Win32::System::Console::{ATTACH_PARENT_PROCESS, AttachConsole};
use windows_sys::Win32::System::SystemInformation::GetLocalTime;
use windows_sys::Win32::UI::Shell::{SetCurrentProcessExplicitAppUserModelID, ShellExecuteW};
use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, SW_SHOWNORMAL};
use windows_sys::core::HRESULT;

pub use tray_window::Window;

use crate::journal::Journal;
use crate::{App, EXIT_OK, EXIT_REGISTER, open, say};
use registry::wide;

/* The identity the tray's windows wear and the Start Menu shortcut carries, so
   the shell takes the two for one app. */
pub const AUMID: &str = "ToxMox.AskerDo";
/* The app's mark: the package's app.ico, the same drawing build.rs embeds as
   the exe's own resource icon, committed beside the exe in assets/. The Start
   Menu shortcut wears it. */
pub const ICON_FILE: &str = "app.ico";
/* The Start Menu shortcut's file name, which is the name Start shows. */
pub const DISPLAY_NAME: &str = "AskerDo";

/* the modes this system adds to the command line */
pub const MODES: &[&str] = &[
    "askerdo-tray --register | --unregister",
    "askerdo-tray --serve --root <store root> [--node <node.exe>] [--log <path>]",
];

/* the messages other threads post to the tray window: the face moved, leave, the inbox
   grew, the feed moved */
pub const UPDATE: u32 = 0x0400 + 2;
pub const QUIT: u32 = 0x0400 + 3;
pub const ALERT: u32 = 0x0400 + 4;
pub const CONSOLE: u32 = 0x0400 + 5;

pub fn post(hwnd: isize, message: u32) {
    unsafe { PostMessageW(hwnd as HWND, message, 0, 0) };
}

/* year, month, day, hour, minute, second, millisecond */
pub fn local_time() -> [u16; 7] {
    let mut t: SYSTEMTIME = unsafe { std::mem::zeroed() };
    unsafe { GetLocalTime(&mut t) };
    [t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, t.wMilliseconds]
}

/* A windows-subsystem binary owns no console, so the hand flags borrow
   the one that launched them. A redirected stdout (every test, and the
   server) already works without this; a person typing the flag at a prompt
   would otherwise see nothing at all. */
pub fn attach_console() {
    unsafe { AttachConsole(ATTACH_PARENT_PROCESS) };
}

/* ShellExecuteW wants an apartment, and the ANSWER comes back because the
   same kind answers S_FALSE, but a thread already in the MTA answers
   RPC_E_CHANGED_MODE and stays there, so opener.rs runs on an STA of its own. */
pub fn com_apartment() -> HRESULT {
    unsafe { CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32) }
}

/* Greater than 32 is success, which is the whole of ShellExecuteW's contract:
 * anything at or below it is an error code in a pointer's clothing. */
pub const SHELL_OK: isize = 32;

/* The answer is handed back, since a scheme with no handler is otherwise
   silent end to end. */
pub fn shell_open(url: &str) -> isize {
    com_apartment();
    unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            wide("open").as_ptr(),
            wide(url).as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        ) as isize
    }
}

/* whether anything took the url */
pub fn open_link(url: &str) -> bool {
    shell_open(url) > SHELL_OK
}

/* The AppUserModelId key older releases wrote: its only reader was the
   notification platform, so a start removes it when present. A failure is one
   line and never an exit. */
fn drop_the_toast_key(mut line: impl FnMut(&str)) {
    match registry::remove() {
        Ok(true) => line(&format!("removed the notification key {AUMID}")),
        Ok(false) => {}
        Err(e) => line(&format!("notification key removal failed: {e}")),
    }
}

/* The modes that are Windows' own, each its exit code, or None for a run of another kind. */
pub fn mode(argv: &[String]) -> Option<i32> {
    /* The two hand-and-test flags, before anything else: they touch the Start
       Menu and the registry and exit, and they show a window of no kind. */
    if argv.iter().any(|a| a == "--unregister") {
        attach_console();
        let mut code = EXIT_OK;
        if let Err(e) = registry::remove() {
            say(&format!("notification key removal failed: {e}"));
            code = EXIT_REGISTER;
        }
        if let Err(e) = shortcut::uninstall() {
            say(&format!("shortcut removal failed: {e}"));
            code = EXIT_REGISTER;
        }
        return Some(code);
    }
    if argv.iter().any(|a| a == "--register") {
        attach_console();
        let mut code = EXIT_OK;
        drop_the_toast_key(say);
        /* strict where the resident start is not: a person running --register
           is asking whether the shortcut is whole */
        if let Err(e) = shortcut::install() {
            say(&format!("shortcut failed: {e}"));
            code = EXIT_REGISTER;
        }
        if code == EXIT_OK {
            say("registered");
        }
        return Some(code);
    }
    /* THE SCHEDULED TASK'S ACTION. The board is launched by a
       per-user scheduled task rather than by the session that noticed it was
       down, so it lands outside every Claude job; this exe is the task's
       action because a GUI-subsystem image gets no console and a task whose
       action is node.exe shows a real window. It creates the server, closes
       both handles and exits: no icon, no stream, no registry, no shortcut,
       nothing written anywhere. A shortcut's --open comes before it, as it always has. */
    if serve::requested(argv) && !open::requested(argv) {
        return Some(serve::run(&Journal::open(serve::log_path(argv)), argv));
    }
    None
}

/* What a resident start does before its icon. */
pub fn before_the_icon(app: &Arc<App>) {
    /* Before any icon exists: the process wears the identity, and the key
       older releases left behind goes. */
    unsafe { SetCurrentProcessExplicitAppUserModelID(wide(AUMID).as_ptr()) };
    drop_the_toast_key(|line| app.journal.line(line));

    /* The Start Menu shortcut, on a thread of its OWN and never in the start
       sequence: writing the link the FIRST time took 21 seconds (measured
       2026-09-08), far past the 500 ms the server gives the exe to attach, and
       a missing shortcut costs Start its entry and nothing else. Every later
       start finds the link already right and costs one file read. */
    let scribe = app.clone();
    if shortcut::from_other_store(open::store_root().as_deref()) {
        scribe.journal.line("shortcut left alone: this copy runs from another store");
    } else {
        std::thread::spawn(move || match shortcut::install() {
            Ok(()) => scribe.journal.line("shortcut ok"),
            Err(e) => scribe.journal.line(&format!("shortcut failed: {e}")),
        });
    }
}
