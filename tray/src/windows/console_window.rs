/* The activity console's window, opened from the tray menu: the filter box,
 * the scroll and the clicks, on the message loop's thread. What it shows is
 * console_view.rs, fed by console.rs; what it draws with is paint.rs.
 *
 * It is one of the system's own framed windows, so it moves, resizes and snaps as any
 * other, but its frame is given no room: the drawing covers all of it, see-through
 * outside the outline's round corners.
 */
use std::cell::RefCell;
use std::sync::Arc;
use std::sync::atomic::{AtomicIsize, Ordering};

use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows_sys::Win32::Graphics::Dwm::{
    DWM_BB_BLURREGION, DWM_BB_ENABLE, DWM_BLURBEHIND, DwmEnableBlurBehindWindow, DwmSetWindowAttribute,
};
use windows_sys::Win32::Graphics::Gdi::{
    BeginPaint, BitBlt, CreateFontW, CreateRectRgn, CreateSolidBrush, DT_END_ELLIPSIS, DT_NOPREFIX, DT_SINGLELINE,
    DeleteObject, DrawTextW, EndPaint, GetDC, GetMonitorInfoW, HBRUSH, HDC, HFONT, InvalidateRect,
    MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow, PAINTSTRUCT, ReleaseDC, SRCCOPY,
    SelectObject, SetBkColor, SetBkMode, SetTextColor, TRANSPARENT,
};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SetFocus, TME_LEAVE, TRACKMOUSEEVENT, TrackMouseEvent, VK_ESCAPE};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, CreateWindowExW, DefWindowProcW, EnableMenuItem, GWLP_WNDPROC, GetClientRect, GetSystemMenu, GetWindowRect,
    GetWindowTextLengthW, GetWindowTextW, HTBOTTOM, HTBOTTOMLEFT, HTBOTTOMRIGHT, HTCAPTION, HTCLIENT, HTLEFT, HTRIGHT,
    HTTOP, HTTOPLEFT, HTTOPRIGHT, HideCaret, IDC_ARROW, IDC_HAND, IsIconic, IsWindowVisible, IsZoomed, LWA_ALPHA,
    LoadCursorW, LoadIconW, MF_ENABLED, MF_GRAYED, MINMAXINFO, MSG, MoveWindow, PostMessageW, RegisterClassW,
    SC_MAXIMIZE, SC_MOVE, SC_RESTORE, SC_SIZE, SM_CXPADDEDBORDER, SM_CXSIZEFRAME, SM_CYSIZEFRAME, SPI_GETWORKAREA,
    SW_RESTORE, SW_SHOW, SWP_FRAMECHANGED, SWP_NOZORDER, SendMessageW, SetCursor, SetForegroundWindow,
    SetLayeredWindowAttributes, SetWindowLongPtrW, SetWindowPos, SetWindowTextW, ShowCaret, ShowWindow,
    SystemParametersInfoW, TPM_RETURNCMD, TPM_RIGHTBUTTON, TrackPopupMenu, WM_CLOSE, WM_GETFONT,
    WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCHITTEST, WM_NCRBUTTONUP, WM_SYSCOMMAND,
    WM_COMMAND, WM_DESTROY, WM_DPICHANGED, WM_KEYDOWN, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_PAINT, WM_SETCURSOR,
    WM_SETTINGCHANGE, WNDCLASSW, WS_CHILD, WS_CLIPCHILDREN, WS_EX_LAYERED, WS_OVERLAPPEDWINDOW, WS_TABSTOP, WS_VISIBLE,
};

use super::registry::{self, wide};
use super::{icon, open_link, paint};
use crate::console::{self, OPEN, empty_words, record_url};
use crate::console_view::{self as view, Entry, Hit, Layout, Row};
use crate::App;
use crate::journal::today;
use crate::popup;
use crate::scene::scale_of;

/* in Win32_UI_Controls and friends, features this crate does not take for a few constants */
const WM_SIZE: u32 = 0x0005;
const WM_SETFOCUS: u32 = 0x0007;
const WM_ERASEBKGND: u32 = 0x0014;
const WM_GETMINMAXINFO: u32 = 0x0024;
const WM_SETFONT: u32 = 0x0030;
const WM_CTLCOLOREDIT: u32 = 0x0133;
const WM_MOUSEWHEEL: u32 = 0x020A;
const WM_MOUSELEAVE: u32 = 0x02A3;
const EN_CHANGE: usize = 0x0300;
const ES_AUTOHSCROLL: u32 = 0x0080;
const EM_GETRECT: u32 = 0x00B2;
const EDIT_ID: usize = 1;
const MARGIN: i32 = 12;
/* how far in from an edge a press resizes the window, and along it from a corner */
const GRIP: i32 = 8;
const CORNER: i32 = 22;

/* the text box's own procedure, which paint_box answers before */
static BOX: AtomicIsize = AtomicIsize::new(0);

struct Con {
    app: Arc<App>,
    hwnd: HWND,
    edit: HWND,
    edit_font: HFONT,
    brush: HBRUSH,
    brush_light: bool,
    filter: String,
    entries: Vec<Entry>,
    rows: Vec<Row>,
    layout: Layout,
    scroll: i32,
    hot: Option<Hit>,
    /* what the button went down on */
    pressed: Option<Hit>,
    tracking: bool,
}

thread_local! {
    static CON: RefCell<Option<Con>> = const { RefCell::new(None) };
}

fn light() -> bool {
    icon::taskbar_from(registry::system_uses_light_theme()) == icon::Taskbar::Light
}

/* The menu's half: one window, shown and brought forward when it is already up. */
pub fn open(app: &Arc<App>, tray_hwnd: isize) {
    if let Some(hwnd) = CON.with(|c| c.borrow().as_ref().map(|s| s.hwnd)) {
        show(hwnd);
        unsafe { SetForegroundWindow(hwnd) };
        return;
    }
    if !create(app) {
        app.journal.line("console: could not create the window");
        return;
    }
    console::opened(app, tray_hwnd);
    refresh();
}

/* A hidden launch (lib/tray.mjs spawns with windowsHide) turns the process's
   first ShowWindow of an overlapped window into SW_HIDE; a second call is
   honoured, so a window still hidden is shown again (measured). */
fn show(hwnd: HWND) {
    unsafe {
        let cmd = if IsIconic(hwnd) != 0 { SW_RESTORE } else { SW_SHOW };
        ShowWindow(hwnd, cmd);
        if IsWindowVisible(hwnd) == 0 {
            ShowWindow(hwnd, cmd);
        }
    }
}

fn create(app: &Arc<App>) -> bool {
    unsafe {
        let instance = GetModuleHandleW(std::ptr::null());
        let class = wide("AskerDoConsole");
        let wc = WNDCLASSW {
            style: 0,
            lpfnWndProc: Some(wndproc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: instance,
            /* the exe's own icon resource, 1 by winresource's default */
            hIcon: LoadIconW(instance, 1 as _),
            hCursor: LoadCursorW(std::ptr::null_mut(), IDC_ARROW),
            hbrBackground: std::ptr::null_mut(),
            lpszMenuName: std::ptr::null(),
            lpszClassName: class.as_ptr(),
        };
        RegisterClassW(&wc);
        let title = wide("AskerDo activity");
        let hwnd = CreateWindowExW(0, class.as_ptr(), title.as_ptr(), WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
            0, 0, 1, 1, std::ptr::null_mut(), std::ptr::null_mut(), instance, std::ptr::null());
        if hwnd.is_null() {
            return false;
        }
        see_through(hwnd);
        let edit_class = wide("EDIT");
        let empty = wide("");
        /* a layer of its own, since GDI's text would be see-through in this window */
        let edit = CreateWindowExW(WS_EX_LAYERED, edit_class.as_ptr(), empty.as_ptr(),
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | ES_AUTOHSCROLL,
            0, 0, 1, 1, hwnd, EDIT_ID as _, instance, std::ptr::null());
        SetLayeredWindowAttributes(edit, 0, 255, LWA_ALPHA);
        BOX.store(SetWindowLongPtrW(edit, GWLP_WNDPROC, paint_box as *const () as isize), Ordering::SeqCst);
        CON.with(|c| {
            *c.borrow_mut() = Some(Con {
                app: app.clone(),
                hwnd,
                edit,
                edit_font: std::ptr::null_mut(),
                brush: std::ptr::null_mut(),
                brush_light: false,
                filter: String::new(),
                entries: Vec::new(),
                rows: Vec::new(),
                layout: Layout::default(),
                scroll: 0,
                hot: None,
                pressed: None,
                tracking: false,
            });
        });
        /* sized at the window's own dpi, parked near the tray's corner */
        let dpi = GetDpiForWindow(hwnd);
        let s = scale_of(dpi);
        let px = |n: i32| (n as f32 * s).round() as i32;
        let mut wa = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        SystemParametersInfoW(SPI_GETWORKAREA, 0, (&mut wa as *mut RECT).cast(), 0);
        let w = px(view::WIDTH).min(wa.right - wa.left);
        let h = px(view::HEIGHT).min(wa.bottom - wa.top);
        /* left of the alerts' column, where one that stays would cover the close button and the filter */
        let x = (wa.right - px(2 * MARGIN + popup::WIDTH) - w).max(wa.left);
        SetWindowPos(hwnd, std::ptr::null_mut(), x, wa.bottom - h - px(MARGIN), w, h, SWP_NOZORDER | SWP_FRAMECHANGED);
        theme(hwnd, dpi);
        show(hwnd);
        SetForegroundWindow(hwnd);
        SetFocus(edit);
    }
    true
}

/* The drawing's own alpha counts over the whole window: what the empty region asks for.
   Then the system adds no round corners and no hairline of its own. */
unsafe fn see_through(hwnd: HWND) {
    unsafe {
        let none = CreateRectRgn(0, 0, -1, -1);
        let ask = DWM_BLURBEHIND { dwFlags: DWM_BB_ENABLE | DWM_BB_BLURREGION, fEnable: 1, hRgnBlur: none, fTransitionOnMaximized: 0 };
        DwmEnableBlurBehindWindow(hwnd, &ask);
        DeleteObject(none as _);
        for (what, value) in [(33, 1u32), (34, 0xFFFF_FFFE)] {
            DwmSetWindowAttribute(hwnd, what, (&value as *const u32).cast(), 4);
        }
    }
}

/* What the empty box says, in the window's own muted colour: the system's cue is a gray
   too dark to read here. */
unsafe extern "system" fn paint_box(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        let own = std::mem::transmute::<isize, windows_sys::Win32::UI::WindowsAndMessaging::WNDPROC>(BOX.load(Ordering::SeqCst));
        let done = CallWindowProcW(own, hwnd, msg, wp, lp);
        if msg == WM_PAINT && GetWindowTextLengthW(hwnd) == 0 {
            let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            SendMessageW(hwnd, EM_GETRECT, 0, (&mut r as *mut RECT) as LPARAM);
            let font = SendMessageW(hwnd, WM_GETFONT, 0, 0);
            /* clear of the caret, which stands where the words begin */
            r.left += 2;
            HideCaret(hwnd);
            let dc = GetDC(hwnd);
            let before = SelectObject(dc, font as _);
            SetBkMode(dc, TRANSPARENT as i32);
            SetTextColor(dc, bgr(view::palette(light()).muted));
            DrawTextW(dc, wide(view::CUE).as_ptr(), -1, &mut r, DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
            SelectObject(dc, before);
            ReleaseDC(hwnd, dc);
            ShowCaret(hwnd);
        }
        done
    }
}

/* GDI wants 0x00BBGGRR */
fn bgr(rgb: u32) -> u32 {
    ((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF)
}

/* the filter box's font, which the caller deletes */
unsafe fn edit_font(px: i32) -> HFONT {
    let name = wide("Segoe UI");
    unsafe { CreateFontW(-px, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, name.as_ptr()) }
}

/* the box's font and colours: at create, on a dpi move and on a theme flip */
fn theme(hwnd: HWND, dpi: u32) {
    let lit = light();
    CON.with(|c| {
        let mut b = c.borrow_mut();
        let Some(s) = b.as_mut() else { return };
        unsafe {
            let f = edit_font((view::EDIT_PX as f32 * scale_of(dpi)).round() as i32);
            SendMessageW(s.edit, WM_SETFONT, f as WPARAM, 1);
            if !s.edit_font.is_null() {
                DeleteObject(s.edit_font as _);
            }
            s.edit_font = f;
            if !s.brush.is_null() {
                DeleteObject(s.brush as _);
            }
            s.brush = CreateSolidBrush(bgr(view::palette(lit).field));
            s.brush_light = lit;
        }
    });
    place(hwnd);
}

/* the box into its row and the list laid out at the client size */
fn place(hwnd: HWND) {
    let mut rc = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    unsafe { GetClientRect(hwnd, &mut rc) };
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    let framed = unsafe { IsZoomed(hwnd) } == 0;
    if let Some(edit) = CON.with(|c| c.borrow().as_ref().map(|s| s.edit)) {
        let r = view::edit_rect(rc.right, dpi);
        unsafe { MoveWindow(edit, r.l, r.t, (r.r - r.l).max(1), (r.b - r.t).max(1), 1) };
    }
    CON.with(|c| {
        let mut b = c.borrow_mut();
        let Some(s) = b.as_mut() else { return };
        s.layout = view::layout(&s.rows, rc.right, rc.bottom, s.scroll, dpi, framed);
        s.scroll = s.layout.scroll;
    });
    unsafe { InvalidateRect(hwnd, std::ptr::null(), 0) };
}

/* The feed or the filter moved: the rows again, then the layout. */
pub fn refresh() {
    let Some(hwnd) = CON.with(|c| c.borrow().as_ref().map(|s| s.hwnd)) else {
        return;
    };
    let entries = console::entries();
    let day = today();
    CON.with(|c| {
        if let Some(s) = c.borrow_mut().as_mut() {
            s.rows = view::rows(&entries, &s.filter, &day);
            s.entries = entries;
            s.hot = None;
        }
    });
    place(hwnd);
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_PAINT => {
            paint(hwnd);
            0
        }
        WM_ERASEBKGND => 1,
        /* no frame: the drawing has all of the window, or of the screen when it covers that,
           where the system lets the frame hang over the edges */
        WM_NCCALCSIZE => {
            if wp != 0 && unsafe { IsZoomed(hwnd) } != 0 {
                let r = lp as *mut RECT;
                unsafe {
                    let dpi = GetDpiForWindow(hwnd);
                    let pad = GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
                    let (x, y) = (pad + GetSystemMetricsForDpi(SM_CXSIZEFRAME, dpi), pad + GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi));
                    (*r).left += x;
                    (*r).top += y;
                    (*r).right -= x;
                    (*r).bottom -= y;
                    /* a drawing over the whole screen counts as a full screen app, and a taskbar
                       that hides itself would not come back up over it */
                    if covers_screen(hwnd, &*r) {
                        (*r).bottom -= 1;
                    }
                }
            }
            0
        }
        WM_NCHITTEST => {
            let (x, y) = point(lp);
            part(hwnd, x, y) as LRESULT
        }
        /* -1 keeps the system from drawing a title bar for the new state */
        WM_NCACTIVATE => unsafe { DefWindowProcW(hwnd, msg, wp, -1) },
        /* a title bar of the system's own would show this menu itself */
        WM_NCRBUTTONUP if wp == HTCAPTION as usize => {
            let (x, y) = point(lp);
            system_menu(hwnd, x, y);
            0
        }
        WM_SIZE => {
            place(hwnd);
            0
        }
        WM_SETFOCUS => {
            if let Some(e) = CON.with(|c| c.borrow().as_ref().map(|s| s.edit)) {
                unsafe { SetFocus(e) };
            }
            0
        }
        WM_GETMINMAXINFO => {
            let s = scale_of(unsafe { GetDpiForWindow(hwnd) });
            let mm = lp as *mut MINMAXINFO;
            if !mm.is_null() {
                unsafe {
                    (*mm).ptMinTrackSize.x = (320.0 * s) as i32;
                    (*mm).ptMinTrackSize.y = (240.0 * s) as i32;
                }
            }
            0
        }
        WM_DPICHANGED => {
            let r = lp as *const RECT;
            if !r.is_null() {
                let r = unsafe { *r };
                unsafe { SetWindowPos(hwnd, std::ptr::null_mut(), r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER) };
            }
            theme(hwnd, (wp & 0xFFFF) as u32);
            0
        }
        WM_SETTINGCHANGE => {
            theme(hwnd, unsafe { GetDpiForWindow(hwnd) });
            unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
        }
        WM_COMMAND => {
            if (wp & 0xFFFF) == EDIT_ID && ((wp >> 16) & 0xFFFF) == EN_CHANGE {
                filter_changed();
            }
            0
        }
        WM_CTLCOLOREDIT => {
            let lit = light();
            let p = view::palette(lit);
            let dc = wp as HDC;
            unsafe {
                SetTextColor(dc, bgr(p.text));
                SetBkColor(dc, bgr(p.field));
            }
            CON.with(|c| c.borrow().as_ref().map(|s| s.brush as LRESULT)).unwrap_or(0)
        }
        WM_MOUSEWHEEL => {
            let delta = ((wp >> 16) & 0xFFFF) as i16 as i32;
            CON.with(|c| {
                if let Some(s) = c.borrow_mut().as_mut() {
                    let step = (44.0 * 3.0 * s.layout.scale) as i32;
                    s.scroll -= delta * step / 120;
                }
            });
            place(hwnd);
            0
        }
        WM_MOUSEMOVE => {
            let (x, y) = point(lp);
            let moved = CON.with(|c| {
                let mut b = c.borrow_mut();
                let s = b.as_mut()?;
                if !s.tracking {
                    let mut tme = TRACKMOUSEEVENT {
                        cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                        dwFlags: TME_LEAVE,
                        hwndTrack: hwnd,
                        dwHoverTime: 0,
                    };
                    unsafe { TrackMouseEvent(&mut tme) };
                    s.tracking = true;
                }
                let hot = view::hit(&s.layout, &s.rows, x, y).filter(|h| *h != Hit::Head);
                let moved = hot != s.hot;
                s.hot = hot;
                Some(moved)
            });
            if moved == Some(true) {
                unsafe { InvalidateRect(hwnd, std::ptr::null(), 0) };
            }
            0
        }
        WM_MOUSELEAVE => {
            CON.with(|c| {
                if let Some(s) = c.borrow_mut().as_mut() {
                    s.tracking = false;
                    s.hot = None;
                    s.pressed = None;
                }
            });
            unsafe { InvalidateRect(hwnd, std::ptr::null(), 0) };
            0
        }
        WM_SETCURSOR if (lp & 0xFFFF) as u32 == HTCLIENT && wp as HWND == hwnd => {
            let hot = CON.with(|c| c.borrow().as_ref().and_then(|s| s.hot));
            let shape = if hot.is_some() { IDC_HAND } else { IDC_ARROW };
            unsafe { SetCursor(LoadCursorW(std::ptr::null_mut(), shape)) };
            1
        }
        WM_LBUTTONDOWN => {
            let (x, y) = point(lp);
            CON.with(|c| {
                if let Some(s) = c.borrow_mut().as_mut() {
                    s.pressed = view::hit(&s.layout, &s.rows, x, y);
                }
            });
            0
        }
        WM_LBUTTONUP => {
            let (x, y) = point(lp);
            click(hwnd, x, y);
            0
        }
        WM_DESTROY => {
            OPEN.store(false, Ordering::SeqCst);
            paint::rest();
            CON.with(|c| {
                if let Some(s) = c.borrow_mut().take() {
                    unsafe {
                        DeleteObject(s.edit_font as _);
                        DeleteObject(s.brush as _);
                    }
                }
            });
            0
        }
        _ => unsafe { DefWindowProcW(hwnd, msg, wp, lp) },
    }
}

fn covers_screen(hwnd: HWND, r: &RECT) -> bool {
    let mut m: MONITORINFO = unsafe { std::mem::zeroed() };
    m.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
    let known = unsafe { GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut m) } != 0;
    let s = m.rcMonitor;
    known && r.left <= s.left && r.top <= s.top && r.right >= s.right && r.bottom >= s.bottom
}

/* the part of a window a screen point is on: an edge to pull, the header to move it by, or
   the drawing and its presses */
fn part(hwnd: HWND, x: i32, y: i32) -> u32 {
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    unsafe { GetWindowRect(hwnd, &mut r) };
    let px = |n: i32| (n as f32 * scale_of(unsafe { GetDpiForWindow(hwnd) })).round() as i32;
    let whole = unsafe { IsZoomed(hwnd) } != 0;
    let hit = CON.with(|c| c.borrow().as_ref().and_then(|s| {
        /* the drawing starts inside the frame a window over the screen hangs out */
        let (w, h) = if whole { (r.right - r.left - s.layout.width, r.bottom - r.top - s.layout.height) } else { (0, 0) };
        view::hit(&s.layout, &s.rows, x - r.left - w / 2, y - r.top - h / 2)
    }));
    if hit == Some(Hit::Close) {
        return HTCLIENT;
    }
    let near = |at: i32, from: i32, to: i32, n: i32| (at < from + px(n)) as i32 - (at >= to - px(n)) as i32;
    let (gx, gy) = (near(x, r.left, r.right, GRIP), near(y, r.top, r.bottom, GRIP));
    if !whole && (gx, gy) != (0, 0) {
        return match (near(x, r.left, r.right, CORNER), near(y, r.top, r.bottom, CORNER)) {
            (1, 1) => HTTOPLEFT,
            (-1, 1) => HTTOPRIGHT,
            (1, -1) => HTBOTTOMLEFT,
            (-1, -1) => HTBOTTOMRIGHT,
            _ if gx == 1 => HTLEFT,
            _ if gx == -1 => HTRIGHT,
            _ if gy == 1 => HTTOP,
            _ => HTBOTTOM,
        };
    }
    if hit == Some(Hit::Head) { HTCAPTION } else { HTCLIENT }
}

fn system_menu(hwnd: HWND, x: i32, y: i32) {
    unsafe {
        let menu = GetSystemMenu(hwnd, 0);
        let whole = IsZoomed(hwnd) != 0;
        for (command, on) in [(SC_RESTORE, whole), (SC_MOVE, !whole), (SC_SIZE, !whole), (SC_MAXIMIZE, !whole)] {
            EnableMenuItem(menu, command, if on { MF_ENABLED } else { MF_GRAYED });
        }
        let chose = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, x, y, 0, hwnd, std::ptr::null());
        if chose > 0 {
            PostMessageW(hwnd, WM_SYSCOMMAND, chose as WPARAM, 0);
        }
    }
}

fn point(lp: LPARAM) -> (i32, i32) {
    ((lp & 0xFFFF) as i16 as i32, ((lp >> 16) & 0xFFFF) as i16 as i32)
}

fn filter_changed() {
    let Some(edit) = CON.with(|c| c.borrow().as_ref().map(|s| s.edit)) else {
        return;
    };
    let text = unsafe {
        let n = GetWindowTextLengthW(edit).clamp(0, 400);
        let mut buf = vec![0u16; n as usize + 1];
        let got = GetWindowTextW(edit, buf.as_mut_ptr(), buf.len() as i32);
        String::from_utf16_lossy(&buf[..got.max(0) as usize])
    };
    /* the box paints only what a key changed, and the words of an empty one go or come whole */
    unsafe { InvalidateRect(edit, std::ptr::null(), 1) };
    CON.with(|c| {
        if let Some(s) = c.borrow_mut().as_mut() {
            s.filter = text;
            s.scroll = 0;
        }
    });
    refresh();
}

/* Esc clears the filter, and with none closes the window. The box is a plain EDIT with no
   dialog manager, so the loop asks here before dispatch; true swallows the key. */
pub fn escape(msg: &MSG) -> bool {
    if msg.message != WM_KEYDOWN || msg.wParam != VK_ESCAPE as WPARAM {
        return false;
    }
    let Some((hwnd, edit)) = CON.with(|c| c.borrow().as_ref().map(|s| (s.hwnd, s.edit))) else {
        return false;
    };
    if msg.hwnd != edit && msg.hwnd != hwnd {
        return false;
    }
    if unsafe { GetWindowTextLengthW(edit) } == 0 {
        unsafe { PostMessageW(hwnd, WM_CLOSE, 0, 0) };
        return true;
    }
    let empty = [0u16];
    unsafe { SetWindowTextW(edit, empty.as_ptr()) };
    /* a single-line box sends EN_CHANGE for this; the filter is read again only if it did not */
    if CON.with(|c| c.borrow().as_ref().is_some_and(|s| !s.filter.is_empty())) {
        filter_changed();
    }
    true
}

/* A press counts where it began: a double press on the header fills the screen on its way down,
   and its release falls on whatever line is there by then. */
fn click(hwnd: HWND, x: i32, y: i32) {
    let hit = CON.with(|c| {
        c.borrow_mut().as_mut().and_then(|s| {
            let began = s.pressed.take();
            view::hit(&s.layout, &s.rows, x, y).filter(|h| began == Some(*h))
        })
    });
    if hit == Some(Hit::Close) {
        unsafe { PostMessageW(hwnd, WM_CLOSE, 0, 0) };
        return;
    }
    let Some(Hit::Line(n)) = hit else { return };
    let Some((app, url)) = CON.with(|c| {
        let b = c.borrow();
        let s = b.as_ref()?;
        let e = s.entries.get(n)?;
        Some((s.app.clone(), record_url(&s.app.args.board, e)?))
    }) else {
        return;
    };
    app.journal.line(&format!("console chose {url}"));
    open_link(&url);
}

fn paint(hwnd: HWND) {
    let filtered = CON.with(|c| c.borrow().as_ref().map(|s| !s.filter.trim().is_empty())).unwrap_or(false);
    let empty = empty_words(filtered);
    CON.with(|c| {
        let b = c.borrow();
        let Some(s) = b.as_ref() else { return };
        let mut ps: PAINTSTRUCT = unsafe { std::mem::zeroed() };
        let dc = unsafe { BeginPaint(hwnd, &mut ps) };
        let drawn = paint::painter().and_then(|painter| {
            let scene = view::draw(&s.entries, &s.rows, &s.layout, s.brush_light, s.hot, empty, &*painter);
            painter.image(&scene)
        });
        match drawn {
            Ok(i) => unsafe {
                BitBlt(dc, 0, 0, i.width, i.height, i.dc, 0, 0, SRCCOPY);
            },
            Err(e) => s.app.journal.line(&format!("console: drawing failed: {e}")),
        }
        unsafe { EndPaint(hwnd, &ps) };
    });
}
