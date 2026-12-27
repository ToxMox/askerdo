/* What an open frame runs on Windows: the shell for a verb or a url, a process for a
 * program with its arguments. The frame is read and checked in the shared opener.rs. */
use std::os::windows::process::CommandExt;
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{GetLastError, HWND, LPARAM};
use windows_sys::Win32::System::Com::CoUninitialize;
use windows_sys::Win32::System::Threading::{
    CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW, DETACHED_PROCESS, PROCESS_CREATION_FLAGS,
};
use windows_sys::Win32::UI::Shell::{
    SEE_MASK_INVOKEIDLIST, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW, ShellExecuteExW, ShellExecuteW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextW, IsWindowVisible, SW_SHOWNORMAL, SetForegroundWindow,
};

use super::registry::wide;
use super::{SHELL_OK, com_apartment, shell_open};
use crate::App;
use crate::opener::Frame;

/* serve.rs's own constant and reasoning: this image owns no console, so a
 * console child would make one. CREATE_NO_WINDOW is ignored beside the detach
 * and named anyway, so dropping the detach cannot silently lose it. */
pub const FLAGS: PROCESS_CREATION_FLAGS =
    CREATE_NO_WINDOW | DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;

/* The picker is the shell's context-menu route, which comes
 * up with or without an association, and NOASYNC is the documented flag for a
 * caller that has no message loop and returns at once. */
const PICKER_KIND: &str = "openwith";
pub const PICKER_MASK: u32 = SEE_MASK_INVOKEIDLIST | SEE_MASK_NOASYNC;

/* The call this frame becomes, as a VALUE, so a test pins the mask and the
 * verb per opener without a shell or a desktop under it. */
#[derive(Debug, PartialEq, Eq)]
pub enum Call {
    Shell { verb: String, path: String },
    Picker { mask: u32, verb: String, path: String },
    Url { url: String },
    Exec { exe: String, args: Vec<String>, flags: PROCESS_CREATION_FLAGS },
}

/* the window an open starts comes to the front, since a person
 * just asked for it. The plain call is the one a probe measured; the
 * bound is where the poll for the window gives up. */
pub const FRONT_CALL: &str = "SetForegroundWindow";
pub const FRONT_WAIT_MS: u64 = 2000;

#[derive(Debug, PartialEq, Eq)]
pub struct Front {
    pub call: &'static str,
    pub wait_ms: u64,
}

/* Every shape puts a window on screen that a person just asked for, so every
 * shape raises it; the match is spelled out so a fourth shape has to decide. */
pub fn front(call: &Call) -> Option<Front> {
    match call {
        Call::Shell { .. } | Call::Picker { .. } | Call::Url { .. } | Call::Exec { .. } => {
            Some(Front { call: FRONT_CALL, wait_ms: FRONT_WAIT_MS })
        }
    }
}

/* The `openwith` kind alone goes through the context-menu route, and
 * every other verb keeps the plain call. Pure, so the tests read it. */
pub fn plan(frame: &Frame) -> Call {
    match frame {
        Frame::Verb { kind, verb, path } if kind == PICKER_KIND => Call::Picker {
            mask: PICKER_MASK,
            verb: verb.clone(),
            path: path.clone(),
        },
        Frame::Verb { verb, path, .. } => {
            Call::Shell { verb: verb.clone(), path: path.clone() }
        }
        Frame::Url { url, .. } => Call::Url { url: url.clone() },
        Frame::Exec { exe, args, .. } => Call::Exec {
            exe: exe.clone(),
            args: args.clone(),
            flags: FLAGS,
        },
    }
}

fn shell_verb(verb: &str, path: &str) -> isize {
    unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            wide(verb).as_ptr(),
            wide(path).as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        ) as isize
    }
}

/* The ExW call is the one that instantiates a shell extension, which is
 * why the whole frame runs on an STA of its own. */
fn shell_picker(mask: u32, verb: &str, path: &str) -> (bool, u32) {
    let verb_w = wide(verb);
    let path_w = wide(path);
    let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask = mask;
    info.lpVerb = verb_w.as_ptr();
    info.lpFile = path_w.as_ptr();
    info.nShow = SW_SHOWNORMAL;
    let ok = unsafe { ShellExecuteExW(&mut info) } != 0;
    let code = if ok { 0 } else { unsafe { GetLastError() } };
    (ok, code)
}

fn failed(code: isize) -> &'static str {
    if code > SHELL_OK { "" } else { " (a failure)" }
}

/* A titled visible top-level window is the only kind a person sees, and an
 * eight character read is enough to know a title is there. */
fn titled(hwnd: HWND) -> bool {
    let mut buf = [0u16; 8];
    unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) > 0 }
}

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> i32 {
    let list = unsafe { &mut *(lparam as *mut Vec<isize>) };
    if unsafe { IsWindowVisible(hwnd) } != 0 && titled(hwnd) {
        list.push(hwnd as isize);
    }
    1
}

fn top_windows() -> Vec<isize> {
    let mut list: Vec<isize> = Vec::new();
    unsafe { EnumWindows(Some(collect), &mut list as *mut Vec<isize> as LPARAM) };
    list
}

/* THE WINDOW IS FOUND BY DIFFERENCE, not by pid: a folder open is served by a
 * file manager that was already running, so the shell answers no process to
 * match (measured). One journal word when none appears. */
fn raise_new(before: &[isize], front: &Front) -> String {
    let deadline = Instant::now() + Duration::from_millis(front.wait_ms);
    loop {
        if let Some(hwnd) = top_windows().into_iter().find(|h| !before.contains(h)) {
            let ok = unsafe { SetForegroundWindow(hwnd as HWND) };
            return format!(", {} returned {ok}", front.call);
        }
        if Instant::now() >= deadline {
            return ", no window".into();
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/* The journal tail for one call, and the only place a Win32 opener runs. The
 * url shape reads its answer like the verb shape does, so a scheme with no
 * handler is visible rather than silent. */
fn call_out(call: &Call) -> String {
    /* the snapshot is taken BEFORE the call, since the window the call makes
       is the one that is new after it. */
    let front = front(call);
    let before = if front.is_some() { top_windows() } else { Vec::new() };
    let tail = match call {
        Call::Shell { verb, path } => {
            let code = shell_verb(verb, path);
            format!("ShellExecuteW {verb} returned {code}{}", failed(code))
        }
        Call::Picker { mask, verb, path } => {
            let (ok, code) = shell_picker(*mask, verb, path);
            format!("ShellExecuteExW {verb} returned {ok} (error {code})")
        }
        Call::Url { url } => {
            let code = shell_open(url);
            format!("ShellExecuteW open returned {code}{} {url}", failed(code))
        }
        Call::Exec { exe, args, flags } => {
            /* THE ARGV IS AN ARRAY END TO END, so Rust's std does the Windows
               quoting and lib/open-in.mjs's redline holds on both sides. The
               three handles are null, so the control pipe goes no further. */
            match std::process::Command::new(exe)
                .args(args)
                .creation_flags(*flags)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                Ok(_) => format!("started {exe}"),
                Err(e) => format!("{exe} would not start: {e}"),
            }
        }
    };
    match front {
        Some(f) => tail + &raise_new(&before, &f),
        None => tail,
    }
}

/* ONE JOURNAL LINE PER OPEN. The shell shapes run on a SHORT-LIVED STA OF
 * THEIR OWN (shortcut.rs's precedent), because the network thread is
 * COINIT_MULTITHREADED and the picker route instantiates a shell extension.
 * The command shape runs on that thread too: its wait for the window must
 * not sit on the network thread. */
pub fn run(app: Arc<App>, frame: Frame) {
    let kind = frame.kind().to_string();
    let call = plan(&frame);
    std::thread::spawn(move || {
        let hr = com_apartment();
        if hr < 0 {
            app.journal
                .line(&format!("open {kind}: no apartment (0x{:08x})", hr as u32));
        }
        app.journal.line(&format!("open {kind}: {}", call_out(&call)));
        unsafe { CoUninitialize() };
    });
}

/* WHAT IS PINNED HERE is the CALL each frame plans: every decision made before a Win32
 * call. The calls themselves need a shell and a desktop; the plan does not. */
#[cfg(test)]
mod tests {
    use super::*;
    use crate::opener::parse;

    /* THE FLAGS, pinned by value beside serve.rs's own pin, so a rename or a
       refactor cannot quietly put a console window back. */
    #[test]
    fn the_creation_flags_carry_no_new_console() {
        assert_eq!(FLAGS, 0x0800_0208);
        assert_eq!(FLAGS & 0x0000_0010, 0, "CREATE_NEW_CONSOLE is not set");
    }

    /* The call per opener BY VALUE, which is the shape a test
       can pin without a shell. */
    #[test]
    fn the_picker_is_the_context_menu_route_and_nothing_else_is() {
        assert_eq!(
            plan(&parse(r#"{"kind":"openwith","verb":"openas","path":"C:\\x\\a.md"}"#).unwrap()),
            Call::Picker {
                mask: 0x0000_010C,
                verb: "openas".into(),
                path: "C:\\x\\a.md".into(),
            }
        );
        assert_eq!(PICKER_MASK, 0x0000_010C, "SEE_MASK_INVOKEIDLIST | SEE_MASK_NOASYNC");
        assert_eq!(
            plan(&parse(r#"{"kind":"open","verb":"open","path":"C:\\x\\a.md"}"#).unwrap()),
            Call::Shell { verb: "open".into(), path: "C:\\x\\a.md".into() }
        );
        assert_eq!(
            plan(&parse(r#"{"kind":"reveal","verb":"open","path":"C:\\x"}"#).unwrap()),
            Call::Shell { verb: "open".into(), path: "C:\\x".into() }
        );
    }

    #[test]
    fn the_url_and_command_shapes_plan_the_calls_they_name() {
        assert_eq!(
            plan(&parse(r#"{"kind":"claude","url":"claude://code/new?folder=C%3A%2Fx"}"#).unwrap()),
            Call::Url { url: "claude://code/new?folder=C%3A%2Fx".into() }
        );
        assert_eq!(
            plan(&parse(r#"{"kind":"terminal","exe":"wt.exe","args":["-d","C:\\x"]}"#).unwrap()),
            Call::Exec {
                exe: "wt.exe".into(),
                args: vec!["-d".into(), "C:\\x".into()],
                flags: FLAGS,
            }
        );
    }

    /* every shape brings its window to the front, with the call's
       name and the poll's bound pinned by value and no desktop under them. */
    #[test]
    fn every_shape_plans_the_same_foreground_call() {
        for shape in [
            r#"{"kind":"reveal","verb":"open","path":"C:\\x"}"#,
            r#"{"kind":"openwith","verb":"openas","path":"C:\\x\\a.md"}"#,
            r#"{"kind":"editor","url":"vscode://file/C:/x/a.md:42:7"}"#,
            r#"{"kind":"terminal","exe":"wt.exe","args":["-d","C:\\x"]}"#,
        ] {
            assert_eq!(
                front(&plan(&parse(shape).unwrap())),
                Some(Front { call: "SetForegroundWindow", wait_ms: 2000 }),
                "{shape}"
            );
        }
        assert_eq!(FRONT_CALL, "SetForegroundWindow");
        assert_eq!(FRONT_WAIT_MS, 2000);
    }
}
