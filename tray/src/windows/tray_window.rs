/* The window, the notify icon, the menu, and the message loop that owns them.
 *
 * ONE THREAD owns every handle in this file. A HICON, a HWND and the shell's
 * notify-icon slot are all thread affine in practice, and the network thread
 * has no business blocking on a menu, so the two never share anything but a
 * mutex and a PostMessage.
 *
 * The window is a real top-level window that is never shown, rather than a
 * message-only one: the shell broadcasts `TaskbarCreated` to top-level windows
 * only, and that message is how a tray survives an Explorer restart.
 *
 * NEVER A BALLOON TIP. The popup (alert.rs) is the notification surface, and a
 * shown balloon auto-creates an HKCU NotifyIconGeneratedAumid entry of its own
 * (measured, docs/desktop-capabilities.md:147), which would be a second
 * identity beside the AUMID this exe wears on purpose. NIF_INFO appears
 * nowhere below.
 */
use std::cell::RefCell;
use std::sync::Arc;

use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows_sys::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};
use windows_sys::Win32::UI::Shell::{
    NIF_ICON, NIF_MESSAGE, NIF_TIP, NIM_ADD, NIM_DELETE, NIM_MODIFY, NOTIFYICONDATAW, Shell_NotifyIconW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyIcon, DestroyMenu,
    DispatchMessageW, GetCursorPos, GetMessageW, HICON, HMENU, IDC_ARROW, LoadCursorW, MF_GRAYED,
    MF_POPUP, MF_SEPARATOR, MF_STRING, MSG,
    PostMessageW, PostQuitMessage, RegisterClassW, RegisterWindowMessageW,
    SetForegroundWindow, TPM_BOTTOMALIGN, TPM_RIGHTALIGN, TPM_RIGHTBUTTON, TrackPopupMenu,
    TranslateMessage, WM_COMMAND, WM_DESTROY, WM_DPICHANGED, WM_DISPLAYCHANGE, WM_LBUTTONDBLCLK,
    WM_NULL, WM_RBUTTONUP, WM_SETTINGCHANGE, WM_WTSSESSION_CHANGE, WNDCLASSW,
};

use super::registry::{self, wide};
use super::{ALERT, CONSOLE, QUIT, UPDATE, away, console_window, icon, open_link, paint, popup_window};
use crate::App;
use crate::tray::{Frozen, Line, TIP_MAX, art_index, command, open_menu, tooltip};

const WM_TRAY_ICON: u32 = 0x0400 + 1;
const ICON_ID: u32 = 1;

struct State {
    app: Arc<App>,
    hwnd: HWND,
    /* `--no-icon`: everything else runs, and the shell's notify-icon slot
       is simply never asked for. Read in the three functions that touch it and
       nowhere else, so there is one switch and not a condition per call site. */
    icon_on: bool,
    /* both sets, parsed once at start: ten .ico files are 193 KB of frames and
       parsing one on every theme flip would be work done at the worst moment */
    dark: [Vec<icon::Frame>; 5],
    light: [Vec<icon::Frame>; 5],
    theme: icon::Taskbar,
    size: u32,
    current: HICON,
    /* What was last put on the shell, so an unchanged beat draws nothing: the
       face's art index, the tooltip's words (its counts and asleep names, puts no count on the icon), the size and the theme. */
    shown: Option<(usize, String, u32, icon::Taskbar)>,
    taskbar_created: u32,
    /* what the open menu's clicks do, filled before it is shown */
    frozen: Frozen,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
}

pub struct Window {
    hwnd: HWND,
}

impl Window {
    pub fn create(app: Arc<App>) -> Result<Window, String> {
        unsafe {
            /* v2 rather than the older per-monitor context: it is the one that
               keeps non-client scaling and the DPI-aware system metrics this
               file reads for the icon size. Before any window exists. */
            SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            /* ShellExecuteW wants an initialized apartment, and this thread is
               the only one that ever calls it in a resident run (the `--open`
               process initializes its own, in shell_open below) */
            CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32);

            let instance = GetModuleHandleW(std::ptr::null());
            let class = wide("TAskAndDingTrayWindow");
            let wc = WNDCLASSW {
                style: 0,
                lpfnWndProc: Some(wndproc),
                cbClsExtra: 0,
                cbWndExtra: 0,
                hInstance: instance,
                hIcon: std::ptr::null_mut(),
                hCursor: LoadCursorW(std::ptr::null_mut(), IDC_ARROW),
                hbrBackground: std::ptr::null_mut(),
                lpszMenuName: std::ptr::null(),
                lpszClassName: class.as_ptr(),
            };
            if RegisterClassW(&wc) == 0 {
                return Err("could not register the window class".into());
            }
            let title = wide("AskerDo");
            let hwnd = CreateWindowExW(
                0,
                class.as_ptr(),
                title.as_ptr(),
                0,
                0,
                0,
                0,
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                instance,
                std::ptr::null(),
            );
            if hwnd.is_null() {
                return Err("could not create the window".into());
            }

            let taskbar_created = RegisterWindowMessageW(wide("TaskbarCreated").as_ptr());
            let icon_on = app.args.icon;
            /* THE THEME AT START, read once here and again on every
               ImmersiveColorSet broadcast (wndproc below). */
            let theme = icon::taskbar_from(registry::system_uses_light_theme());
            app.journal
                .line(&format!("taskbar theme {} at start", theme.name()));
            STATE.with(|cell| {
                *cell.borrow_mut() = Some(State {
                    app,
                    hwnd,
                    icon_on,
                    dark: icon::ART_DARK.map(icon::parse),
                    light: icon::ART_LIGHT.map(icon::parse),
                    theme,
                    size: icon::small_icon_size(),
                    current: std::ptr::null_mut(),
                    shown: None,
                    taskbar_created,
                    frozen: Frozen::default(),
                });
            });
            /* the away report's lock: this window exists under --no-icon too */
            if !away::register(hwnd) {
                STATE.with(|c| {
                    if let Some(s) = c.borrow().as_ref() {
                        s.app.journal.line("session-change registration refused: locked reads 0");
                    }
                });
            }
            add_icon();
            refresh(true);
            Ok(Window { hwnd })
        }
    }

    pub fn handle(&self) -> isize {
        self.hwnd as isize
    }

    pub fn run(&self) {
        unsafe {
            let mut msg: MSG = std::mem::zeroed();
            loop {
                let got = GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0);
                if got == 0 || got == -1 {
                    break;
                }
                if console_window::escape(&msg) {
                    continue;
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        /* let go here: left to the process's end, it is freed after Direct2D is gone, a crash */
        paint::rest();
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let taskbar = STATE.with(|c| c.borrow().as_ref().map(|s| s.taskbar_created).unwrap_or(0));
    if taskbar != 0 && msg == taskbar {
        /* Explorer restarted and took every tray icon with it */
        add_icon();
        refresh(true);
        return 0;
    }
    match msg {
        UPDATE => {
            refresh(false);
            0
        }
        CONSOLE => {
            console_window::refresh();
            0
        }
        ALERT => {
            let app = STATE.with(|c| c.borrow().as_ref().map(|s| s.app.clone()));
            if let Some(app) = app {
                popup_window::drain(&app);
            }
            0
        }
        WM_WTSSESSION_CHANGE => {
            if let Some(locked) = away::session_change(wp as u32) {
                away::set_locked(locked);
            }
            0
        }
        QUIT => {
            away::unregister(hwnd);
            remove_icon();
            unsafe { PostQuitMessage(0) };
            0
        }
        /* the icon metric moves with the DPI and with a theme or metric
           change, and the art is re-cut for the new size rather than
           stretched by the shell. WM_SETTINGCHANGE is ALSO the light-or-dark
           broadcast: lParam names `ImmersiveColorSet` when the taskbar's
           theme moved, and that is the one message this exe has to answer to
           keep a cream check off a white taskbar. */
        WM_DPICHANGED | WM_DISPLAYCHANGE | WM_SETTINGCHANGE => {
            let next = icon::small_icon_size();
            let colours = msg == WM_SETTINGCHANGE
                && icon::names_the_colour_set(unsafe { wide_at(lp) }.as_deref());
            STATE.with(|c| {
                if let Some(s) = c.borrow_mut().as_mut() {
                    if s.size != next {
                        s.size = next;
                        s.shown = None;
                    }
                    if colours {
                        let theme = icon::taskbar_from(registry::system_uses_light_theme());
                        if theme != s.theme {
                            s.app
                                .journal
                                .line(&format!("taskbar theme {} on ImmersiveColorSet", theme.name()));
                            s.theme = theme;
                            s.shown = None;
                        }
                    }
                }
            });
            refresh(false);
            unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
        }
        WM_TRAY_ICON => {
            match lp as u32 {
                WM_RBUTTONUP => menu(hwnd),
                WM_LBUTTONDBLCLK => open_board(),
                _ => {}
            }
            0
        }
        WM_COMMAND => {
            chosen(wp & 0xffff);
            0
        }
        WM_DESTROY => {
            unsafe { PostQuitMessage(0) };
            0
        }
        _ => unsafe { DefWindowProcW(hwnd, msg, wp, lp) },
    }
}

/* The lParam of a WM_SETTINGCHANGE, which Windows documents as either null or
   a pointer to a null-terminated wide string naming the area that moved. The
   read is BOUNDED at 64 units: the names this message carries are short words
   like `ImmersiveColorSet` and `Environment`, and a sender that passed
   something else must not be able to walk this process off the end of a page
   looking for a terminator. Null is None, which names_the_colour_set reads as
   a yes. */
unsafe fn wide_at(lp: LPARAM) -> Option<String> {
    let ptr = lp as *const u16;
    if ptr.is_null() {
        return None;
    }
    let mut units: Vec<u16> = Vec::new();
    for i in 0..64 {
        let unit = unsafe { *ptr.add(i) };
        if unit == 0 {
            break;
        }
        units.push(unit);
    }
    Some(String::from_utf16_lossy(&units))
}
/* ---- the walker -------------------------------------------------------- */

fn menu(hwnd: HWND) {
    let app = STATE.with(|c| c.borrow().as_ref().map(|s| s.app.clone()));
    let Some((model, frozen)) = app.and_then(|app| open_menu(&app)) else {
        return;
    };
    /* FROZEN BEFORE THE MENU IS EVEN SHOWN, and certainly before
       TrackPopupMenu returns: see tray::Frozen */
    STATE.with(|c| {
        if let Some(s) = c.borrow_mut().as_mut() {
            s.frozen = frozen;
        }
    });

    unsafe {
        let mut pt = POINT { x: 0, y: 0 };
        GetCursorPos(&mut pt);
        let menu = CreatePopupMenu();
        if menu.is_null() {
            return;
        }
        /* A FRESH POPUP PER OPEN, which is why there is no WM_INITMENUPOPUP
           anywhere here: the whole menu is built microseconds before
           TrackPopupMenu, so there is nothing left to update afterwards. */
        for l in &model.lines {
            append(menu, l);
        }
        /* the documented dance: the menu belongs to the foreground window, and
           the null post is what lets it dismiss on a click elsewhere. NO
           TPM_RETURNCMD: the WM_COMMAND path is the one this exe has, and that
           TPM_RETURNCMD suppresses WM_COMMAND is not documented. */
        SetForegroundWindow(hwnd);
        TrackPopupMenu(
            menu,
            TPM_RIGHTBUTTON | TPM_RIGHTALIGN | TPM_BOTTOMALIGN,
            pt.x,
            pt.y,
            0,
            hwnd,
            std::ptr::null(),
        );
        /* ONE DestroyMenu, ON THE PARENT: the docs say it is recursive and
           takes every submenu with it. */
        DestroyMenu(menu);
        PostMessageW(hwnd, WM_NULL, 0, 0);
    }
}

/* One line to one AppendMenuW, and the ONLY place a menu flag is chosen. */
unsafe fn append(menu: HMENU, line: &Line) {
    unsafe {
        match line {
            Line::Separator => {
                AppendMenuW(menu, MF_SEPARATOR, 0, std::ptr::null());
            }
            Line::Counts(label) | Line::Grayed(label) => {
                AppendMenuW(menu, MF_GRAYED | MF_STRING, 0, wide(label).as_ptr());
            }
            Line::Item { id, label } | Line::Card { id, label, .. } | Line::Press { id, label, .. } => {
                AppendMenuW(menu, MF_STRING, *id, wide(label).as_ptr());
            }
            Line::Submenu { label, entries } => {
                let sub = CreatePopupMenu();
                if sub.is_null() {
                    return;
                }
                for e in entries {
                    append(sub, e);
                }
                AppendMenuW(menu, MF_POPUP | MF_STRING, sub as usize, wide(label).as_ptr());
            }
        }
    }
}

fn chosen(id: usize) {
    let held = STATE.with(|c| c.borrow().as_ref().map(|s| (s.app.clone(), s.hwnd as isize, s.frozen.clone())));
    if let Some((app, hwnd, frozen)) = held {
        command(app, hwnd, &frozen, id);
    }
}

/* The click: a shell open of the loopback board URL, so the default browser decides everything. */
fn open_board() {
    let url = STATE.with(|c| c.borrow().as_ref().map(|s| s.app.args.board.clone()));
    let Some(url) = url else { return };
    open_link(&url);
}

fn base_nid(hwnd: HWND) -> NOTIFYICONDATAW {
    let mut nid: NOTIFYICONDATAW = unsafe { std::mem::zeroed() };
    nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
    nid.hWnd = hwnd;
    nid.uID = ICON_ID;
    nid
}

fn add_icon() {
    STATE.with(|c| {
        let state = c.borrow();
        let Some(s) = state.as_ref() else { return };
        if !s.icon_on {
            return;
        }
        let mut nid = base_nid(s.hwnd);
        nid.uFlags = NIF_MESSAGE;
        nid.uCallbackMessage = WM_TRAY_ICON;
        /* a NIM_ADD that fails is an INVISIBLE tray, which is the one failure
           nobody would ever notice, so it is said out loud when there is a log */
        if unsafe { Shell_NotifyIconW(NIM_ADD, &nid) } == 0 {
            s.app.journal.line("tray icon: Shell_NotifyIcon NIM_ADD refused");
        }
    });
}

fn remove_icon() {
    STATE.with(|c| {
        let mut state = c.borrow_mut();
        let Some(s) = state.as_mut() else { return };
        if !s.icon_on {
            return;
        }
        let nid = base_nid(s.hwnd);
        unsafe { Shell_NotifyIconW(NIM_DELETE, &nid) };
        if !s.current.is_null() {
            unsafe { DestroyIcon(s.current) };
            s.current = std::ptr::null_mut();
        }
    });
}

/* Redraws the icon and the tooltip, and ONLY when something they show
   actually moved: the shell repaints on every NIM_MODIFY, so a tray that
   modified on every beat would flicker for nothing. */
fn refresh(force: bool) {
    STATE.with(|c| {
        let mut state = c.borrow_mut();
        let Some(s) = state.as_mut() else { return };
        if !s.icon_on {
            return;
        }
        let (dot, art_at, tip) = {
            let face = s.app.face.lock().unwrap();
            (
                face.dot,
                art_index(face.dot, face.asleep),
                tooltip(face.dot, face.blocking, face.asleep, &face.asleep_cards, &s.app.args.version),
            )
        };
        let want = (art_at, tip, s.size, s.theme);
        if !force && s.shown.as_ref() == Some(&want) {
            return;
        }
        let tip = want.1.clone();

        let set = match s.theme {
            icon::Taskbar::Dark => &s.dark,
            icon::Taskbar::Light => &s.light,
        };
        let art = &set[art_at];
        /* the delivered frame, untouched: nothing is composited over it */
        let px = icon::face(art, s.size);
        let next = icon::to_hicon(&px, s.size);
        /* GDI ran out of something. Handing NIM_MODIFY a null hIcon would put
           a BLANK square in the tray, and recording `shown` here would mean
           the next change to this same state saw nothing to do and never
           retried. So: keep the icon that is up, keep the state that drew it,
           and let the next change cut a fresh handle. */
        if next.is_null() {
            s.app
                .journal
                .line("tray icon: no icon handle from GDI, keeping the one on screen");
            return;
        }
        s.shown = Some(want);

        let mut nid = base_nid(s.hwnd);
        nid.uFlags = NIF_ICON | NIF_TIP;
        nid.hIcon = next;
        for (i, unit) in wide(&tip).into_iter().take(TIP_MAX).enumerate() {
            nid.szTip[i] = unit;
        }
        if unsafe { Shell_NotifyIconW(NIM_MODIFY, &nid) } == 0 {
            s.app.journal.line("tray icon: Shell_NotifyIcon NIM_MODIFY refused");
        }

        if !s.current.is_null() {
            unsafe { DestroyIcon(s.current) };
        }
        s.current = next;

        if s.app.journal.on() {
            /* the icon's own three facts, and then the tooltip verbatim: the
               icon carries no count, so the words are where the
               count is read back */
            s.app.journal.line(&format!(
                "icon {}{} size {} faces {} tip {}",
                dot.name(),
                if art_at >= 3 { " asleep" } else { "" },
                s.size,
                s.theme.name(),
                tip
            ));
        }
    });
}
