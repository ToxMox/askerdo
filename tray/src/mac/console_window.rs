/* The activity window, opened from the menu: the system's own search field, the scroll and
 * the clicks. What it shows is console_view.rs, fed by console.rs; what it draws with is
 * paint.rs. Closed, it is kept for the next time.
 *
 * It is a titled window, so the system resizes and tiles it, with the title bar hidden and
 * the drawing under it: see-through outside the outline's round corners.
 */
use std::cell::RefCell;
use std::sync::Arc;
use std::sync::atomic::Ordering;

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject};
use objc2::{AnyThread, ClassType, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationOptions, NSAppearanceCustomization, NSBackingStoreType, NSColor, NSEvent, NSFocusRingType, NSFont,
    NSFontAttributeName, NSForegroundColorAttributeName, NSRunningApplication, NSScreen, NSSearchField, NSSearchFieldCell, NSText, NSView, NSWindow,
    NSWindowButton, NSWindowCollectionBehavior, NSWindowStyleMask, NSWindowTitleVisibility, NSWorkspace,
};
use objc2_core_graphics::CGContext;
use objc2_foundation::{NSAttributedString, NSDictionary, NSPoint, NSRect, NSSize, NSString, ns_string};

use super::canvas::{Canvas, Face, Point, light};
use super::open_link;
use super::paint::painter;
use super::popup_window::MARGIN;
use crate::App;
use crate::console::{self, OPEN, empty_words, record_url};
use crate::console_view::{self as view, Entry, Hit, Layout, Row};
use crate::journal::today;
use crate::popup;

/* A search field with no bezel lays the words being typed over its two buttons: the
   magnifier shows through them, and the clear button takes no click. */
define_class!(
    // SAFETY: the two overrides pass on what they were given, and this one has no Drop.
    #[unsafe(super = NSSearchFieldCell)]
    #[thread_kind = MainThreadOnly]
    #[name = "AskerDoFilterCell"]
    struct FilterCell;

    impl FilterCell {
        #[unsafe(method(editWithFrame:inView:editor:delegate:event:))]
        fn edit(&self, rect: NSRect, view: &NSView, text: &NSText, delegate: Option<&AnyObject>, event: Option<&NSEvent>) {
            let rect = self.searchTextRectForBounds(rect);
            let _: () = unsafe {
                msg_send![super(self), editWithFrame: rect, inView: view, editor: text, delegate: delegate, event: event]
            };
        }

        #[unsafe(method(selectWithFrame:inView:editor:delegate:start:length:))]
        fn select(&self, rect: NSRect, view: &NSView, text: &NSText, delegate: Option<&AnyObject>, start: isize, length: isize) {
            let rect = self.searchTextRectForBounds(rect);
            let _: () = unsafe {
                msg_send![super(self), selectWithFrame: rect, inView: view, editor: text, delegate: delegate, start: start, length: length]
            };
        }
    }
);

define_class!(
    // SAFETY: NSSearchField asks nothing of a subclass, and this one has no Drop.
    #[unsafe(super = NSSearchField)]
    #[thread_kind = MainThreadOnly]
    #[name = "AskerDoFilter"]
    struct Filter;

    impl Filter {
        #[unsafe(method(cellClass))]
        fn cell_class() -> Option<&'static AnyClass> {
            Some(FilterCell::class())
        }
    }
);

static FACE: Face = Face {
    draw,
    moved,
    grab: |at| hit_at(at) == Some(Hit::Head),
    click,
    dismiss: |_| {},
    scroll,
    changed: place,
    tick: || {},
    typed,
    chose: |_| {},
    closed,
    escape: || {
        /* with words in it the field clears itself */
        let window = with(|s| s.filter.is_empty().then(|| s.window.clone())).flatten();
        window.map(|w| w.close()).is_some()
    },
};

struct Con {
    app: Arc<App>,
    window: Retained<NSWindow>,
    view: Retained<Canvas>,
    search: Retained<NSSearchField>,
    /* the app that was in front, given the focus back at the close */
    before: Option<Retained<NSRunningApplication>>,
    filter: String,
    entries: Vec<Entry>,
    rows: Vec<Row>,
    layout: Layout,
    /* device pixels, with the part of one a slow trackpad swipe adds up */
    scroll: f64,
    hot: Option<Hit>,
    /* the look the field's cue was last coloured for */
    lit: Option<bool>,
}

thread_local! {
    static CON: RefCell<Option<Con>> = const { RefCell::new(None) };
}

/* No AppKit call runs inside this: one can call straight back into the view. */
fn with<R>(f: impl FnOnce(&mut Con) -> R) -> Option<R> {
    CON.with(|c| c.try_borrow_mut().ok()?.as_mut().map(f))
}

/* The menu's half: one window, made the first time and brought forward after that. */
pub fn open(app: &Arc<App>, tray: isize) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    if with(|_| ()).is_none() {
        make(app, mtm);
    }
    let Some((window, search)) = with(|s| (s.window.clone(), s.search.clone())) else { return };
    if !OPEN.load(Ordering::SeqCst) {
        let front = NSWorkspace::sharedWorkspace().frontmostApplication();
        with(|s| s.before = front);
        console::opened(app, tray);
    }
    let ns = NSApplication::sharedApplication(mtm);
    /* the newer activate() only asks, and a menu's click is the person asking */
    #[allow(deprecated)]
    ns.activateIgnoringOtherApps(true);
    if window.isMiniaturized() {
        window.deminiaturize(None);
    }
    window.makeKeyAndOrderFront(None);
    window.makeFirstResponder(Some(&search));
    refresh();
}

fn make(app: &Arc<App>, mtm: MainThreadMarker) {
    let canvas = Canvas::new(mtm, &FACE);
    let size = NSSize::new(view::WIDTH as f64, view::HEIGHT as f64);
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(mtm),
            NSRect::new(NSPoint::new(0.0, 0.0), size),
            NSWindowStyleMask::Titled
                | NSWindowStyleMask::Closable
                | NSWindowStyleMask::Miniaturizable
                | NSWindowStyleMask::Resizable
                | NSWindowStyleMask::FullSizeContentView,
            NSBackingStoreType::Buffered,
            true,
        )
    };
    unsafe { window.setReleasedWhenClosed(false) };
    window.setTitle(ns_string!("AskerDo activity"));
    window.setTitlebarAppearsTransparent(true);
    window.setTitleVisibility(NSWindowTitleVisibility::Hidden);
    for part in [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton] {
        if let Some(b) = window.standardWindowButton(part) {
            b.setHidden(true);
        }
    }
    window.setOpaque(false);
    window.setBackgroundColor(Some(&NSColor::clearColor()));
    window.setHasShadow(false);
    window.setContentMinSize(NSSize::new(320.0, 240.0));
    window.setCollectionBehavior(NSWindowCollectionBehavior::MoveToActiveSpace);

    /* bare, since console_view.rs draws the box around it */
    let search: Retained<Filter> = unsafe { msg_send![Filter::alloc(mtm), init] };
    let search = search.into_super();
    search.setBezeled(false);
    search.setBordered(false);
    search.setDrawsBackground(false);
    search.setFocusRingType(NSFocusRingType::None);
    search.setFont(Some(&NSFont::systemFontOfSize(view::EDIT_PX as f64)));
    search.setSendsSearchStringImmediately(true);
    /* one line that runs on under the caret, never a second one out of sight */
    if let Some(cell) = search.cell() {
        cell.setScrollable(true);
    }
    unsafe {
        search.setTarget(Some(&canvas));
        search.setAction(Some(sel!(typed:)));
        search.setDelegate(Some(canvas.as_field_delegate()));
    }
    canvas.addSubview(&search);

    CON.with(|c| {
        *c.borrow_mut() = Some(Con {
            app: app.clone(),
            window: window.clone(),
            view: canvas.clone(),
            search,
            before: None,
            filter: String::new(),
            entries: Vec::new(),
            rows: Vec::new(),
            layout: Layout::default(),
            scroll: 0.0,
            hot: None,
            lit: None,
        });
    });
    /* from here the view hears its size, and the list is there to be laid out */
    window.setContentView(Some(&canvas));
    window.setDelegate(Some(canvas.as_delegate()));
    if let Some(screen) = NSScreen::screens(mtm).firstObject() {
        let work = screen.visibleFrame();
        let mut f = window.frame();
        f.size.height = f.size.height.min(work.size.height);
        /* beside the alerts' column, since a bubble that stays would cover the close button and the field */
        let right = work.origin.x + work.size.width - 2.0 * MARGIN - popup::WIDTH as f64;
        f.origin.x = (right - f.size.width).max(work.origin.x);
        f.origin.y = (work.origin.y + work.size.height - MARGIN - f.size.height).max(work.origin.y);
        window.setFrame_display(f, false);
    }
}

fn closed() {
    OPEN.store(false, Ordering::SeqCst);
    let Some(before) = with(|s| {
        s.hot = None;
        s.before.take()
    }) else {
        return;
    };
    /* only when the focus was still here: an app the person went on to keeps it */
    let active = MainThreadMarker::new().is_some_and(|mtm| NSApplication::sharedApplication(mtm).isActive());
    if let Some(app) = before.filter(|_| active) {
        app.activateWithOptions(NSApplicationActivationOptions::empty());
    }
}

/* What the empty field says, in the window's own muted colour: the system's is too faint
   on this back. */
fn cue(search: &NSSearchField, lit: bool) {
    let rgb = view::palette(lit).muted;
    let part = |shift: u32| ((rgb >> shift) & 0xFF) as f64 / 255.0;
    let ink = NSColor::colorWithSRGBRed_green_blue_alpha(part(16), part(8), part(0), 1.0);
    let font = NSFont::systemFontOfSize(view::EDIT_PX as f64);
    let (ink, font): (&AnyObject, &AnyObject) = (&ink, &font);
    let looks = unsafe { NSDictionary::from_slices(&[NSForegroundColorAttributeName, NSFontAttributeName], &[ink, font]) };
    let words = unsafe {
        NSAttributedString::initWithString_attributes(NSAttributedString::alloc(), &NSString::from_str(view::CUE), Some(&looks))
    };
    search.setPlaceholderAttributedString(Some(&words));
}

/* the field into its box and the list laid out at the view's size */
fn place() {
    let Some((window, canvas, search)) = with(|s| (s.window.clone(), s.view.clone(), s.search.clone())) else {
        return;
    };
    let scale = window.backingScaleFactor().max(1.0);
    let size = canvas.bounds().size;
    let dpi = (96.0 * scale).round() as u32;
    let (w, h) = ((size.width * scale).round() as i32, (size.height * scale).round() as i32);
    let lit = light(&canvas.effectiveAppearance());
    if with(|s| s.lit.replace(lit)) != Some(Some(lit)) {
        cue(&search, lit);
    }
    with(|s| {
        s.layout = view::layout(&s.rows, w, h, s.scroll as i32, dpi, true);
        /* back inside the list when the wheel ran past an end */
        if s.scroll as i32 != s.layout.scroll {
            s.scroll = s.layout.scroll as f64;
        }
    });
    /* the middle of the drawn field at the system's own height: a taller one sets its words
       above its icons */
    let (r, field) = (view::edit_rect(w, dpi), view::field_rect(w, scale as f32));
    let edge = |n: i32| n as f64 / scale;
    let tall = search.sizeThatFits(NSSize::new(0.0, 0.0)).height;
    search.setFrame(NSRect::new(
        NSPoint::new(edge(r.l), edge(((field.t + field.b) as f64 / 2.0 - tall * scale / 2.0).round() as i32)),
        NSSize::new(edge(r.r - r.l).max(1.0), tall),
    ));
    canvas.setNeedsDisplay(true);
}

/* The feed or the filter moved: the rows again, then the layout. */
pub fn refresh() {
    let entries = console::entries();
    let day = today();
    let there = with(|s| {
        s.rows = view::rows(&entries, &s.filter, &day);
        s.entries = entries;
        s.hot = None;
    });
    if there.is_some() {
        place();
    }
}

fn typed() {
    let Some(search) = with(|s| s.search.clone()) else { return };
    let text: String = search.stringValue().to_string().chars().take(400).collect();
    let moved = with(|s| {
        let moved = s.filter != text;
        s.filter = text;
        if moved {
            s.scroll = 0.0;
        }
        moved
    });
    if moved == Some(true) {
        refresh();
    }
}

fn scroll(points: f64) {
    with(|s| s.scroll += points * s.layout.scale as f64);
    place();
}

fn hit_at(at: Point) -> Option<Hit> {
    with(|s| {
        let k = s.layout.scale as f64;
        view::hit(&s.layout, &s.rows, (at.0 * k) as i32, (at.1 * k) as i32)
    })?
}

fn moved(at: Option<Point>) -> bool {
    let hot = at.and_then(hit_at).filter(|h| *h != Hit::Head);
    let canvas = with(|s| {
        let changed = s.hot != hot;
        s.hot = hot;
        changed.then(|| s.view.clone())
    });
    if let Some(Some(v)) = canvas {
        v.setNeedsDisplay(true);
    }
    hot.is_some()
}

fn click(at: Point) {
    let n = match hit_at(at) {
        Some(Hit::Line(n)) => n,
        Some(Hit::Close) => {
            if let Some(w) = with(|s| s.window.clone()) {
                w.close();
            }
            return;
        }
        _ => return,
    };
    let Some(Some((app, url))) = with(|s| Some((s.app.clone(), record_url(&s.app.args.board, s.entries.get(n)?)?))) else {
        return;
    };
    app.journal.line(&format!("console chose {url}"));
    open_link(&url);
}

fn draw(cg: &CGContext, light: bool) {
    let filtered = with(|s| !s.filter.trim().is_empty()).unwrap_or(false);
    let empty = empty_words(filtered);
    let scene = with(|s| {
        let m = painter();
        view::draw(&s.entries, &s.rows, &s.layout, light, s.hot, empty, &*m)
    });
    if let Some(scene) = scene {
        painter().in_points(cg, &scene);
    }
}
