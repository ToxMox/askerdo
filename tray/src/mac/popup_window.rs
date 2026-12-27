/* The popup's panel: at the top right under the menu bar, over a full screen app and on
 * every space, its clicks and its timer. It is see-through between the bubbles, where a
 * click goes to what lies below, and it never takes the focus. What it shows is
 * popup.rs; what it draws with is paint.rs.
 */
use std::cell::RefCell;
use std::sync::Arc;
use std::time::{Instant, SystemTime};

use objc2::rc::Retained;
use objc2::{MainThreadMarker, MainThreadOnly, sel};
use objc2_app_kit::{
    NSAnimatablePropertyContainer, NSAnimationContext, NSBackingStoreType, NSBeep, NSColor, NSEvent, NSMenu, NSPanel, NSScreen, NSStatusWindowLevel,
    NSWindowAnimationBehavior, NSWindowCollectionBehavior, NSWindowStyleMask,
};
use objc2_core_graphics::CGContext;
use objc2_foundation::{NSPoint, NSRect, NSSize, NSTimer};

use super::canvas::{Canvas, Face, Point};
use super::paint::painter;
use super::tray_window::item;
use crate::alert::{self, After};
use crate::popup::{self, Alert, File, Hit, Layout, Stack};
use crate::{App, tray};

const TICK: f64 = 0.5;
/* while only blockers show, the timer just keeps the label's age current */
const AGE: f64 = 15.0;
/* the gap to the screen's corner, points */
pub const MARGIN: f64 = 12.0;
/* how long the first bubble takes to come in, seconds */
const FADE: f64 = 0.15;

static FACE: Face = Face {
    draw,
    moved,
    grab: |_| false,
    click,
    dismiss: |at| {
        if let Some(k) = hit_at(at).and_then(alert::card_of) {
            dismiss(k);
        }
    },
    scroll: |_| {},
    changed: refresh,
    tick,
    typed: || {},
    chose,
    closed: || {},
    escape: || false,
};

struct Pop {
    app: Arc<App>,
    panel: Retained<NSPanel>,
    view: Retained<Canvas>,
    stack: Stack,
    layout: Layout,
    hot: Option<Hit>,
    over: bool,
    /* the running timer and its period */
    timer: Option<(Retained<NSTimer>, f64)>,
    /* the label lines last painted, so the age timer repaints only on a change */
    labels: Vec<String>,
    /* the files of the menu that is up */
    files: Vec<File>,
}

thread_local! {
    static POP: RefCell<Option<Pop>> = const { RefCell::new(None) };
}

/* No AppKit call runs inside this: one can call straight back into the view. */
fn with<R>(f: impl FnOnce(&mut Pop) -> R) -> Option<R> {
    POP.with(|c| c.try_borrow_mut().ok()?.as_mut().map(f))
}

/* The inbox into the stack, the panel made the first time it is needed. */
pub fn drain(app: &Arc<App>) {
    let list = alert::inbox();
    /* retracts alone never open the panel: with none made, no card is up */
    if with(|_| ()).is_none() {
        if alert::count(&list) == 0 {
            return;
        }
        let Some(mtm) = MainThreadMarker::new() else { return };
        make(app, mtm);
    }
    let sound = alert::cue(&list).is_some();
    with(|p| {
        if alert::absorb(app, &mut p.stack, list) {
            p.hot = None;
        }
    });
    if sound {
        /* the alert sound the person chose in System Settings */
        NSBeep();
    }
    refresh();
}

fn make(app: &Arc<App>, mtm: MainThreadMarker) {
    let view = Canvas::new(mtm, &FACE);
    let panel = NSPanel::initWithContentRect_styleMask_backing_defer(
        NSPanel::alloc(mtm),
        NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1.0, 1.0)),
        NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel,
        NSBackingStoreType::Buffered,
        true,
    );
    unsafe { panel.setReleasedWhenClosed(false) };
    panel.setContentView(Some(&view));
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setHasShadow(false);
    /* refresh() fades it in: no behavior of the system's own fades a panel without a zoom */
    panel.setAnimationBehavior(NSWindowAnimationBehavior::None);
    /* a panel hides with its app by default, and this app is hardly ever the active one */
    panel.setHidesOnDeactivate(false);
    panel.setCanHide(false);
    panel.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    panel.setLevel(NSStatusWindowLevel);
    POP.with(|c| {
        *c.borrow_mut() = Some(Pop {
            app: app.clone(),
            panel,
            view,
            stack: Stack::default(),
            layout: Layout::default(),
            hot: None,
            over: false,
            timer: None,
            labels: Vec::new(),
            files: Vec::new(),
        });
    });
}

/* the drawn cards' label lines, the only text that changes with time */
fn labels(p: &Pop, now: SystemTime) -> Vec<String> {
    p.layout.cards.iter().filter_map(|c| p.stack.get(c.key)).map(|a| popup::label_line(a, now)).collect()
}

/* Newest first, since the stack hangs from the top here: the shared layout picks what fits
   in its own order, then lays those out the other way round. */
fn lay_out(stack: &Stack, dpi: u32, room: i32) -> Layout {
    let m = painter();
    let mut view = stack.visible();
    let first = popup::layout(&view, stack.hidden(), dpi, room, &*m);
    view.retain(|(k, _)| first.cards.iter().any(|c| c.key == *k));
    view.reverse();
    popup::layout(&view, first.hidden, dpi, 0, &*m)
}

/* Lays the stack out for the main screen, places or hides the panel, and keeps a timer
   while anything shows: a fast one while a card can expire, a slow one for the age alone. */
fn refresh() {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let Some((panel, view)) = with(|p| (p.panel.clone(), p.view.clone())) else { return };
    /* the first screen is the one with the menu bar; between two screens there is none */
    let Some(screen) = NSScreen::screens(mtm).firstObject() else { return };
    let work = screen.visibleFrame();
    let scale = screen.backingScaleFactor();
    let room = ((work.size.height - 2.0 * MARGIN) * scale).max(1.0) as i32;
    let now = Instant::now();
    let plan = with(|p| {
        let had = p.timer.take();
        if p.stack.is_empty() {
            p.hot = None;
            p.over = false;
            p.stack.set_hover(false, now);
            return (None, None, had);
        }
        p.layout = lay_out(&p.stack, (96.0 * scale).round() as u32, room);
        let drawn: Vec<u64> = p.layout.cards.iter().map(|c| c.key).collect();
        p.stack.mark_drawn(&drawn, now);
        p.labels = labels(p, SystemTime::now());
        let every = if p.stack.needs_timer() { TICK } else { AGE };
        (Some((p.layout.width as f64 / scale, p.layout.height as f64 / scale)), Some(every), had)
    });
    let Some((size, every, had)) = plan else { return };
    let timer = match (had, every) {
        (Some((t, ran)), Some(want)) if ran == want => Some((t, ran)),
        (had, want) => {
            if let Some((t, _)) = had {
                t.invalidate();
            }
            want.map(|secs| (view.timer(secs), secs))
        }
    };
    with(|p| p.timer = timer);
    let Some((w, h)) = size else {
        panel.orderOut(None);
        return;
    };
    let was = panel.frame();
    let x = work.origin.x + work.size.width - MARGIN - w;
    let y = work.origin.y + work.size.height - MARGIN - h;
    let next = NSRect::new(NSPoint::new(x, y), NSSize::new(w, h));
    if was != next {
        panel.setFrame_display(next, false);
    }
    view.setNeedsDisplay(true);
    let first = !panel.isVisible();
    if first {
        panel.setAlphaValue(0.0);
    }
    panel.orderFrontRegardless();
    if first {
        NSAnimationContext::beginGrouping();
        NSAnimationContext::currentContext().setDuration(FADE);
        panel.animator().setAlphaValue(1.0);
        NSAnimationContext::endGrouping();
    }
}

fn draw(cg: &CGContext, light: bool) {
    let scene = with(|p| {
        let m = painter();
        popup::draw(&p.stack.visible(), &p.layout, light, p.hot, SystemTime::now(), &*m)
    });
    if let Some(scene) = scene {
        painter().in_points(cg, &scene);
    }
}

fn repaint() {
    if let Some(v) = with(|p| p.view.clone()) {
        v.setNeedsDisplay(true);
    }
}

fn hit_at(at: Point) -> Option<Hit> {
    with(|p| {
        let k = p.layout.scale as f64;
        popup::hit(&p.layout, (at.0 * k) as i32, (at.1 * k) as i32)
    })?
}

fn moved(at: Option<Point>) -> bool {
    let hot = at.and_then(hit_at);
    let changed = with(|p| {
        /* the air between two bubbles is nobody's */
        if p.over != hot.is_some() {
            p.over = hot.is_some();
            p.stack.set_hover(p.over, Instant::now());
        }
        let changed = p.hot != hot;
        p.hot = hot;
        changed
    });
    if changed == Some(true) {
        repaint();
    }
    hot.is_some()
}

fn tick() {
    /* a panel that moved from under a still pointer hears no exit, and a hover left on
       would hold its cards for ever */
    if let Some(panel) = with(|p| p.over.then(|| p.panel.clone())).flatten() {
        let (at, f) = (NSEvent::mouseLocation(), panel.frame());
        let inside = at.x >= f.origin.x
            && at.x <= f.origin.x + f.size.width
            && at.y >= f.origin.y
            && at.y <= f.origin.y + f.size.height;
        if !inside {
            moved(None);
        }
    }
    let now = Instant::now();
    let (gone, aged) = with(|p| {
        if p.stack.expire(now) {
            return (true, false);
        }
        let fresh = labels(p, SystemTime::now());
        let aged = fresh != p.labels;
        p.labels = fresh;
        (false, aged)
    })
    .unwrap_or_default();
    if gone {
        refresh();
    } else if aged {
        repaint();
    }
}

fn dismiss(key: u64) {
    with(|p| {
        p.stack.dismiss(key);
        p.hot = None;
    });
    refresh();
}

fn click(at: Point) {
    let Some(hit) = hit_at(at) else { return };
    let Some((app, card)) = with(|p| (p.app.clone(), alert::card_of(hit).and_then(|k| p.stack.get(k)).cloned())) else {
        return;
    };
    match alert::press(&app, hit, card) {
        After::Dismiss(k) => dismiss(k),
        After::Files(a) => open_files(&app, &a, at),
        After::Nothing => {}
    }
}

/* the one file, or a menu of them by the pointer */
fn open_files(app: &Arc<App>, a: &Alert, at: Point) {
    if let [only] = a.files.as_slice() {
        alert::open_file(app, only);
        return;
    }
    let Some(view) = with(|p| {
        p.files = a.files.clone();
        p.view.clone()
    }) else {
        return;
    };
    let mtm = view.mtm();
    let menu = NSMenu::new(mtm);
    menu.setAutoenablesItems(false);
    for (n, f) in a.files.iter().enumerate() {
        let i = item(mtm, &tray::menu_label(&tray::cut(&f.name, 40)), Some(sel!(chose:)), "");
        i.setTag(n as isize);
        unsafe { i.setTarget(Some(&view)) };
        menu.addItem(&i);
    }
    menu.popUpMenuPositioningItem_atLocation_inView(None, NSPoint::new(at.0, at.1), Some(&view));
}

fn chose(n: isize) {
    if let Some((app, Some(f))) = with(|p| (p.app.clone(), p.files.get(n as usize).cloned())) {
        alert::open_file(&app, &f);
    }
}
