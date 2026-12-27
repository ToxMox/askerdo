/* The popup's window: its place by the tray's corner, its clicks and its
 * timers, on the message loop's thread. It is a layered window with the drawing's own
 * see-through parts, where a click goes to what lies below, and it never takes the focus. What it shows is
 * popup.rs; what it draws with is paint.rs.
 */
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Instant, SystemTime};

use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows_sys::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
use windows_sys::Win32::Graphics::Gdi::{AC_SRC_ALPHA, AC_SRC_OVER, BLENDFUNCTION};
use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ALIAS, SND_ASYNC, SND_NODEFAULT};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{TME_LEAVE, TRACKMOUSEEVENT, TrackMouseEvent};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu,
    EnumWindows, GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId, HTCLIENT, IDC_ARROW, IDC_HAND, IsIconic, IsWindowVisible, KillTimer, LoadCursorW, MA_NOACTIVATE, MF_STRING,
    PostMessageW, RegisterClassW, SPI_GETCLIENTAREAANIMATION, SPI_GETWORKAREA, SW_HIDE, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SetCursor, SetForegroundWindow, SetTimer, SetWindowPos, ShowWindow, SystemParametersInfoW,
    TPM_RETURNCMD, TPM_RIGHTBUTTON, TrackPopupMenu, ULW_ALPHA, UpdateLayeredWindow, WM_DISPLAYCHANGE, WM_DPICHANGED, WM_LBUTTONUP, WM_MOUSEACTIVATE,
    WM_MOUSEMOVE, WM_NULL, WM_RBUTTONUP, WM_SETCURSOR, WM_TIMER,
    WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
};

use super::registry::{self, wide};
use super::{icon, paint};
use crate::alert::{self, After};
use crate::popup::{self, Alert, Hit, Layout, Stack};
use crate::scene::scale_of;
use crate::{App, tray};

/* in Win32_UI_Controls, a feature this crate does not take for one constant */
const WM_MOUSELEAVE: u32 = 0x02A3;
const TIMER_ID: usize = 1;
const TIMER_MS: u32 = 500;
/* while only blockers show, the timer just keeps the label's age current */
const AGE_MS: u32 = 15_000;
/* the first bubbles come in over this many steps, from this far below, logical pixels */
const FADE_ID: usize = 2;
const FADE_MS: u32 = 15;
const STEPS: i32 = 10;
const RISE: f32 = 10.0;
/* the gap between the popup and the work area's corner, logical pixels */
const MARGIN: i32 = 12;

struct Pop {
    app: Arc<App>,
    hwnd: HWND,
    stack: Stack,
    layout: Layout,
    hot: Option<Hit>,
    tracking: bool,
    /* the window's top left, where it stands once it is in */
    at: (i32, i32),
    shown: bool,
    /* how far it has come in, and the picture kept until it has */
    step: i32,
    image: Option<Rc<paint::Image>>,
    /* the running timer's period in ms, 0 for none */
    timer: u32,
    /* the label lines last painted, so the age timer repaints only on a change */
    labels: Vec<String>,
    /* the placement's journal line last written, empty while nothing shows */
    placed: String,
}

thread_local! {
    static POP: RefCell<Option<Pop>> = const { RefCell::new(None) };
}

/* The message loop's half: the inbox into the stack, the window made the first
   time it is needed. A window that will not come up costs the alerts one line. */
pub fn drain(app: &Arc<App>) {
    let list = alert::inbox();
    let alerts = alert::count(&list);
    /* retracts alone never open the window: with none made, no card is up */
    if alerts == 0 && POP.with(|c| c.borrow().is_none()) {
        return;
    }
    if !ensure_window(app) {
        app.journal
            .line(&format!("popup: the window would not open: {alerts} alerts dropped"));
        return;
    }
    let sound = alert::cue(&list);
    POP.with(|c| {
        if let Some(p) = c.borrow_mut().as_mut()
            && alert::absorb(app, &mut p.stack, list)
        {
            p.hot = None;
        }
    });
    if let Some(alias) = sound {
        let w = wide(&alias);
        unsafe { PlaySoundW(w.as_ptr(), std::ptr::null_mut(), SND_ALIAS | SND_ASYNC | SND_NODEFAULT) };
    }
    refresh();
}

fn ensure_window(app: &Arc<App>) -> bool {
    if POP.with(|c| c.borrow().is_some()) {
        return true;
    }
    if let Err(e) = paint::painter() {
        app.journal.line(&format!("popup: nothing to draw with: {e}"));
        return false;
    }
    unsafe {
        let instance = GetModuleHandleW(std::ptr::null());
        let class = wide("AskerDoPopup");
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
        /* a second attempt after a failed create finds the class already there,
           so only the create below decides */
        RegisterClassW(&wc);
        let title = wide("AskerDo");
        let hwnd = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED,
            class.as_ptr(),
            title.as_ptr(),
            WS_POPUP,
            0,
            0,
            1,
            1,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            instance,
            std::ptr::null(),
        );
        if hwnd.is_null() {
            app.journal.line("popup: could not create the window");
            return false;
        }
        POP.with(|c| {
            *c.borrow_mut() = Some(Pop {
                app: app.clone(),
                hwnd,
                stack: Stack::default(),
                layout: Layout::default(),
                hot: None,
                tracking: false,
                at: (0, 0),
                shown: false,
                step: STEPS,
                image: None,
                timer: 0,
                labels: Vec::new(),
                placed: String::new(),
            });
        });
    }
    true
}

/* whether the person lets windows move at all (Settings, Accessibility, Animation effects) */
fn motion() -> bool {
    let mut on = 0i32;
    unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, (&mut on as *mut i32).cast(), 0) != 0 && on != 0 }
}

fn light() -> bool {
    icon::taskbar_from(registry::system_uses_light_theme()) == icon::Taskbar::Light
}

/* Electron's top-level windows; the exe check runs after, once per process */
unsafe extern "system" fn electron(hwnd: HWND, lp: LPARAM) -> i32 {
    let list = unsafe { &mut *(lp as *mut Vec<isize>) };
    let mut class = [0u16; 64];
    let n = unsafe { GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32) }.max(0) as usize;
    if String::from_utf16_lossy(&class[..n]) == "Chrome_WidgetWin_1" {
        list.push(hwnd as isize);
    }
    1
}

fn is_claude(pid: u32) -> bool {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return false;
        }
        let mut path = [0u16; 1024];
        let mut len = path.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut len);
        CloseHandle(h);
        let path = String::from_utf16_lossy(&path[..len.min(1024) as usize]);
        ok != 0 && path.rsplit(['\\', '/']).next().unwrap_or("").eq_ignore_ascii_case("claude.exe")
    }
}

/* the frame bounds leave out a maximized window's invisible resize border */
fn frame(hwnd: HWND) -> Option<popup::Rect> {
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    let size = std::mem::size_of::<RECT>() as u32;
    unsafe {
        if DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS as _, (&mut r as *mut RECT).cast(), size) != 0
            && GetWindowRect(hwnd, &mut r) == 0
        {
            return None;
        }
    }
    Some(popup::Rect { l: r.left, t: r.top, r: r.right, b: r.bottom })
}

/* Every top-level window of the Claude desktop app (its exe and Electron's class)
   as the corner reads it, foreground or not: the app can show its toast
   while another window has the focus. */
fn app_windows() -> Vec<popup::AppWin> {
    let mut list: Vec<isize> = Vec::new();
    unsafe { EnumWindows(Some(electron), &mut list as *mut Vec<isize> as LPARAM) };
    let fg = unsafe { GetForegroundWindow() } as isize;
    let mut claude: HashMap<u32, bool> = HashMap::new();
    let mut out = Vec::new();
    for h in list {
        let hwnd = h as HWND;
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        if !*claude.entry(pid).or_insert_with(|| is_claude(pid)) {
            continue;
        }
        let Some(rect) = frame(hwnd) else { continue };
        let mut cloaked = 0u32;
        let read = unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as _, (&mut cloaked as *mut u32).cast(), 4) };
        out.push(popup::AppWin {
            rect,
            shown: unsafe { IsWindowVisible(hwnd) } != 0 && !(read == 0 && cloaked != 0),
            minimized: unsafe { IsIconic(hwnd) } != 0,
            foreground: h == fg,
        });
    }
    out
}

/* Lays the stack out at the window's DPI and the work area's height, parks it
   on the corner, shows or hides it, and keeps a timer while anything shows: a
   fast one while a card can expire, a slow one for the age alone. The window
   calls run after the borrow ends: a move can send WM_DPICHANGED back into
   this module. */
fn refresh() {
    let Some((hwnd, dpi)) = POP.with(|c| {
        c.borrow().as_ref().map(|p| (p.hwnd, unsafe { GetDpiForWindow(p.hwnd) }))
    }) else {
        return;
    };
    let mut wa = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    unsafe { SystemParametersInfoW(SPI_GETWORKAREA, 0, (&mut wa as *mut RECT).cast(), 0) };
    let s = scale_of(dpi);
    let m = (MARGIN as f32 * s).round() as i32;
    let work = popup::Rect { l: wa.left, t: wa.top, r: wa.right, b: wa.bottom };
    let zone = (popup::APP_TOAST_ZONE as f32 * s).round() as i32;
    let (right, bottom, why) = popup::corner(work, m, &app_windows(), zone);
    let room = (bottom - wa.top - m).max(0);
    let now = Instant::now();
    let motion = motion();
    let plan = POP.with(|c| {
        let mut b = c.borrow_mut();
        let p = b.as_mut()?;
        let had = p.timer;
        if p.stack.is_empty() {
            p.hot = None;
            p.timer = 0;
            p.placed.clear();
            p.shown = false;
            p.image = None;
            return Some((None, 0, had));
        }
        /* one line per placement shown, so a rerun reads why the stack stood where it did */
        let placed = format!("popup placed at {right},{bottom}: {why}");
        if placed != p.placed {
            p.app.journal.line(&placed);
            p.placed = placed;
        }
        let view = p.stack.visible();
        let painter = paint::painter().ok()?;
        p.layout = popup::layout(&view, p.stack.hidden(), dpi, room, &*painter);
        let drawn: Vec<u64> = p.layout.cards.iter().map(|c| c.key).collect();
        p.stack.mark_drawn(&drawn, now);
        p.labels = labels(p, SystemTime::now());
        p.timer = if p.stack.needs_timer() { TIMER_MS } else { AGE_MS };
        p.at = (right - p.layout.width, bottom - p.layout.height);
        let first = !p.shown;
        p.shown = true;
        if first {
            p.step = if motion { 1 } else { STEPS };
        }
        Some((Some(first && motion), p.timer, had))
    });
    let Some((shows, want, had)) = plan else { return };
    unsafe {
        match shows {
            None => {
                KillTimer(hwnd, FADE_ID);
                ShowWindow(hwnd, SW_HIDE);
                paint::rest();
            }
            Some(comes_in) => {
                present();
                ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                /* HWND_TOPMOST each time, since a full-screen app can push a topmost down */
                SetWindowPos(hwnd, -1isize as HWND, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE);
                if comes_in {
                    SetTimer(hwnd, FADE_ID, FADE_MS, None);
                }
            }
        }
        if want != had {
            if want == 0 {
                KillTimer(hwnd, TIMER_ID);
            } else {
                /* a live id's period is replaced in place */
                SetTimer(hwnd, TIMER_ID, want, None);
            }
        }
    }
}

/* The stack drawn anew and shown. The window call runs after the borrow ends, since a move
   can send WM_DPICHANGED back into this module. */
fn present() {
    let Some((hwnd, drawn)) = POP.with(|c| {
        let mut b = c.borrow_mut();
        let p = b.as_mut().filter(|p| p.shown)?;
        let drawn = paint::painter().and_then(|painter| {
            let scene = popup::draw(&p.stack.visible(), &p.layout, light(), p.hot, SystemTime::now(), &*painter);
            painter.image(&scene)
        });
        let drawn = drawn.map(Rc::new).map_err(|e| p.app.journal.line(&format!("popup: drawing failed: {e}")));
        p.image = drawn.as_ref().ok().filter(|_| p.step < STEPS).cloned();
        Some((p.hwnd, drawn))
    }) else {
        return;
    };
    if let Ok(image) = drawn {
        show(hwnd, &image);
    }
}

/* The picture onto the screen, as far in as it has come. */
fn show(hwnd: HWND, image: &paint::Image) {
    let Some((at, step, scale)) = POP.with(|c| c.borrow().as_ref().map(|p| (p.at, p.step, p.layout.scale))) else {
        return;
    };
    let left = (STEPS - step) as f32 / STEPS as f32;
    let to = POINT { x: at.0, y: at.1 + (RISE * scale * left * left).round() as i32 };
    let size = SIZE { cx: image.width, cy: image.height };
    let from = POINT { x: 0, y: 0 };
    let blend = BLENDFUNCTION {
        BlendOp: AC_SRC_OVER as u8,
        BlendFlags: 0,
        SourceConstantAlpha: (255 * step / STEPS) as u8,
        AlphaFormat: AC_SRC_ALPHA as u8,
    };
    let done = unsafe { UpdateLayeredWindow(hwnd, std::ptr::null_mut(), &to, &size, image.dc, &from, 0, &blend, ULW_ALPHA) };
    if done == 0 {
        POP.with(|c| {
            if let Some(p) = c.borrow().as_ref() {
                p.app.journal.line(&format!("popup: not shown: {}", std::io::Error::last_os_error()));
            }
        });
    }
}

fn come_in(hwnd: HWND) {
    let image = POP.with(|c| {
        let mut b = c.borrow_mut();
        let p = b.as_mut()?;
        p.step = (p.step + 1).min(STEPS);
        if p.step == STEPS { p.image.take() } else { p.image.clone() }
    });
    match image {
        Some(image) => show(hwnd, &image),
        None => unsafe {
            KillTimer(hwnd, FADE_ID);
        },
    }
}

/* the drawn cards' label lines, the only text that changes with time */
fn labels(p: &Pop, now: SystemTime) -> Vec<String> {
    p.layout
        .cards
        .iter()
        .filter_map(|c| p.stack.get(c.key))
        .map(|a| popup::label_line(a, now))
        .collect()
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_MOUSEMOVE => {
            let (x, y) = point(lp);
            let moved = POP.with(|c| {
                let mut b = c.borrow_mut();
                let p = b.as_mut()?;
                if !p.tracking {
                    let mut tme = TRACKMOUSEEVENT {
                        cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                        dwFlags: TME_LEAVE,
                        hwndTrack: hwnd,
                        dwHoverTime: 0,
                    };
                    unsafe { TrackMouseEvent(&mut tme) };
                    p.tracking = true;
                    p.stack.set_hover(true, Instant::now());
                }
                let hot = popup::hit(&p.layout, x, y);
                let moved = hot != p.hot;
                p.hot = hot;
                Some(moved)
            });
            if moved == Some(true) {
                present();
            }
            0
        }
        WM_MOUSELEAVE => {
            POP.with(|c| {
                if let Some(p) = c.borrow_mut().as_mut() {
                    p.tracking = false;
                    p.hot = None;
                    p.stack.set_hover(false, Instant::now());
                }
            });
            present();
            0
        }
        WM_SETCURSOR if (lp & 0xFFFF) as u32 == HTCLIENT => {
            let hot = POP.with(|c| c.borrow().as_ref().and_then(|p| p.hot));
            let shape = if hot.is_some() { IDC_HAND } else { IDC_ARROW };
            unsafe { SetCursor(LoadCursorW(std::ptr::null_mut(), shape)) };
            1
        }
        WM_LBUTTONUP => {
            let (x, y) = point(lp);
            click(hwnd, x, y);
            0
        }
        /* a right click is the quick dismiss */
        WM_RBUTTONUP => {
            let (x, y) = point(lp);
            let key = POP.with(|c| {
                let b = c.borrow();
                let p = b.as_ref()?;
                alert::card_of(popup::hit(&p.layout, x, y)?)
            });
            if let Some(k) = key {
                dismiss(k);
            }
            0
        }
        WM_TIMER if wp == FADE_ID => {
            come_in(hwnd);
            0
        }
        WM_TIMER => {
            let now = Instant::now();
            let (gone, aged) = POP.with(|c| {
                let mut b = c.borrow_mut();
                let Some(p) = b.as_mut() else { return (false, false) };
                if p.stack.expire(now) {
                    return (true, false);
                }
                let fresh = labels(p, SystemTime::now());
                let aged = fresh != p.labels;
                p.labels = fresh;
                (false, aged)
            });
            if gone {
                refresh();
            } else if aged {
                present();
            } else {
                paint::rest_when_idle();
            }
            0
        }
        WM_DPICHANGED | WM_DISPLAYCHANGE => {
            refresh();
            0
        }
        _ => unsafe { DefWindowProcW(hwnd, msg, wp, lp) },
    }
}

fn point(lp: LPARAM) -> (i32, i32) {
    ((lp & 0xFFFF) as i16 as i32, ((lp >> 16) & 0xFFFF) as i16 as i32)
}

fn dismiss(key: u64) {
    POP.with(|c| {
        if let Some(p) = c.borrow_mut().as_mut() {
            p.stack.dismiss(key);
            p.hot = None;
        }
    });
    refresh();
}

fn click(hwnd: HWND, x: i32, y: i32) {
    let Some((app, hit, card)) = POP.with(|c| {
        let b = c.borrow();
        let p = b.as_ref()?;
        let hit = popup::hit(&p.layout, x, y)?;
        Some((p.app.clone(), hit, alert::card_of(hit).and_then(|k| p.stack.get(k)).cloned()))
    }) else {
        return;
    };
    match alert::press(&app, hit, card) {
        After::Dismiss(k) => dismiss(k),
        After::Files(a) => open_files(&app, hwnd, &a),
        After::Nothing => {}
    }
}

fn open_files(app: &Arc<App>, hwnd: HWND, a: &Alert) {
    let pick = if a.files.len() == 1 {
        Some(0)
    } else {
        unsafe {
            let menu = CreatePopupMenu();
            if menu.is_null() {
                return;
            }
            for (n, f) in a.files.iter().enumerate() {
                let label = tray::menu_label(&tray::cut(&f.name, 40));
                AppendMenuW(menu, MF_STRING, n + 1, wide(&label).as_ptr());
            }
            let mut pt = POINT { x: 0, y: 0 };
            GetCursorPos(&mut pt);
            /* a menu closes on a press elsewhere only for the window in front; the keyboard goes
               back after it, unless that press gave it to another window */
            let before = GetForegroundWindow();
            SetForegroundWindow(hwnd);
            let chose = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, pt.x, pt.y, 0, hwnd, std::ptr::null());
            DestroyMenu(menu);
            PostMessageW(hwnd, WM_NULL, 0, 0);
            if GetForegroundWindow() == hwnd && !before.is_null() {
                SetForegroundWindow(before);
            }
            if chose > 0 { Some(chose as usize - 1) } else { None }
        }
    };
    if let Some(f) = pick.and_then(|n| a.files.get(n)) {
        alert::open_file(app, f);
    }
}
