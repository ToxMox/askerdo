/* The app itself, its item in the menu bar and the menu. The main thread owns all of it,
 * and other threads reach it by sys::post alone.
 *
 * The item's image is a template, which the system colours for the bar it is on; the
 * state's marker is a small view over it, since a template carries no colour of its own.
 */
use std::cell::{Cell, RefCell};
use std::sync::Arc;

use objc2::rc::Retained;
use objc2::runtime::{NSObjectProtocol, ProtocolObject, Sel};
use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{
    NSAppearanceCustomization, NSApplication, NSApplicationActivationPolicy, NSAutoresizingMaskOptions,
    NSBitmapImageRep, NSGraphicsContext, NSImage, NSMenu, NSMenuDelegate, NSMenuItem, NSSquareStatusItemLength,
    NSStatusBar, NSStatusItem, NSView,
};
use objc2_core_foundation::CGPoint;
use objc2_core_graphics::CGSessionCopyCurrentDictionary;
use objc2_foundation::{NSObject, NSPoint, NSRect, NSSize, NSString, ns_string};

use super::canvas::light;
use super::{ALERT, CONSOLE, QUIT, UPDATE, console_window, mark, popup_window, post};
use crate::App;
use crate::tray::{Frozen, Line, art_index, command, open_menu, tooltip};

define_class!(
    // SAFETY: NSView asks nothing of a subclass, and this one has no Drop.
    #[unsafe(super = NSView)]
    #[thread_kind = MainThreadOnly]
    #[name = "AskerDoMarker"]
    #[ivars = Cell<usize>]
    struct Marker;

    impl Marker {
        #[unsafe(method(isFlipped))]
        fn is_flipped(&self) -> bool {
            true
        }

        /* the button under it takes every click */
        #[unsafe(method_id(hitTest:))]
        fn hit_test(&self, _point: NSPoint) -> Option<Retained<NSView>> {
            None
        }

        #[unsafe(method(drawRect:))]
        fn draw_rect(&self, _dirty: NSRect) {
            let Some(g) = NSGraphicsContext::currentContext() else { return };
            /* the button centres its image, so the marker's mark is centred too */
            let b = self.bounds();
            let at = CGPoint { x: (b.size.width - mark::SIDE) / 2.0, y: (b.size.height - mark::SIDE) / 2.0 };
            mark::marker(&g.CGContext(), at, mark::SIDE, self.ivars().get(), light(&self.effectiveAppearance()));
        }

        #[unsafe(method(viewDidChangeEffectiveAppearance))]
        fn look_changed(&self) {
            self.setNeedsDisplay(true);
        }
    }
);

define_class!(
    // SAFETY: NSObject asks nothing of a subclass, and this one has no Drop.
    #[unsafe(super = NSObject)]
    #[thread_kind = MainThreadOnly]
    #[name = "AskerDoMenu"]
    struct Ears;

    impl Ears {
        #[unsafe(method(pick:))]
        fn pick(&self, item: &NSMenuItem) {
            chosen(item.tag() as usize);
        }
    }

    unsafe impl NSObjectProtocol for Ears {}

    unsafe impl NSMenuDelegate for Ears {
        /* asked before each opening, so the menu is built from the state of that moment */
        #[unsafe(method(menuNeedsUpdate:))]
        fn needs_update(&self, menu: &NSMenu) {
            fill(menu, self);
        }
    }
);

struct Item {
    status: Retained<NSStatusItem>,
    marker: Retained<Marker>,
}

struct State {
    app: Arc<App>,
    ears: Retained<Ears>,
    item: Option<Item>,
    /* the art and the words last shown, so an unchanged beat draws nothing */
    shown: Option<(usize, String)>,
    /* what the open menu's clicks do, filled before it is shown */
    frozen: Frozen,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
}

pub struct Window {
    ns: Retained<NSApplication>,
}

impl Window {
    pub fn create(app: Arc<App>) -> Result<Window, String> {
        let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
        /* a login over ssh has no menu bar to stand in, and AppKit would end the program */
        if CGSessionCopyCurrentDictionary().is_none() {
            return Err("no one is logged in at this Mac's screen".into());
        }
        let ns = NSApplication::sharedApplication(mtm);
        /* no Dock icon and no menu of its own in the bar, bundled or not */
        ns.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
        ns.setMainMenu(Some(&keys(mtm)));
        let ears: Retained<Ears> = unsafe { msg_send![super(Ears::alloc(mtm).set_ivars(())), init] };
        STATE.with(|c| {
            *c.borrow_mut() = Some(State { app, ears, item: None, shown: None, frozen: Frozen::default() });
        });
        /* the item waits for the loop: one made before it misbehaves over full screen apps */
        post(0, UPDATE);
        Ok(Window { ns })
    }

    pub fn handle(&self) -> isize {
        0
    }

    pub fn run(&self) {
        self.ns.run();
    }
}

/* A message another thread posted, on the main thread. */
pub fn heard(message: u32) {
    let Some(app) = STATE.with(|c| c.borrow().as_ref().map(|s| s.app.clone())) else {
        return;
    };
    match message {
        UPDATE => refresh(),
        ALERT => popup_window::drain(&app),
        CONSOLE => console_window::refresh(),
        QUIT => {
            let item = STATE.with(|c| c.borrow_mut().as_mut().and_then(|s| s.item.take()));
            if let Some(i) = item {
                NSStatusBar::systemStatusBar().removeStatusItem(&i.status);
            }
            crate::leave(&app);
        }
        _ => {}
    }
}

/* ---- the item ------------------------------------------------------------ */

fn image() -> Retained<NSImage> {
    let size = NSSize::new(mark::SIDE, mark::SIDE);
    let image = NSImage::initWithSize(NSImage::alloc(), size);
    for scale in [1, 2] {
        if let Some(cut) = mark::template(mark::SIDE as usize * scale) {
            let rep = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &cut);
            /* pixels over points: what makes the second one the Retina cut */
            rep.setSize(size);
            image.addRepresentation(&rep);
        }
    }
    image.setTemplate(true);
    image.setAccessibilityDescription(Some(ns_string!("AskerDo")));
    image
}

fn make_item(mtm: MainThreadMarker, ears: &Ears) -> Option<Item> {
    let status = NSStatusBar::systemStatusBar().statusItemWithLength(NSSquareStatusItemLength);
    let button = status.button(mtm)?;
    button.setImage(Some(&image()));
    let marker = Marker::alloc(mtm).set_ivars(Cell::new(0));
    let marker: Retained<Marker> = unsafe { msg_send![super(marker), initWithFrame: button.bounds()] };
    marker.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
    button.addSubview(&marker);
    let menu = NSMenu::new(mtm);
    /* a line is grey because the model says so, never because AppKit found no taker */
    menu.setAutoenablesItems(false);
    menu.setDelegate(Some(ProtocolObject::from_ref(ears)));
    status.setMenu(Some(&menu));
    Some(Item { status, marker })
}

/* Brings the item up to the face, when something it shows moved. */
fn refresh() {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let Some((app, ears, up)) = STATE.with(|c| c.borrow().as_ref().map(|s| (s.app.clone(), s.ears.clone(), s.item.is_some()))) else {
        return;
    };
    if !app.args.icon {
        return;
    }
    if !up {
        let Some(item) = make_item(mtm, &ears) else {
            app.journal.line("menu bar: the item has no button");
            return;
        };
        STATE.with(|c| {
            if let Some(s) = c.borrow_mut().as_mut() {
                s.item = Some(item);
            }
        });
    }
    let (dot, art, tip) = {
        let Ok(face) = app.face.lock() else { return };
        (
            face.dot,
            art_index(face.dot, face.asleep),
            tooltip(face.dot, face.blocking, face.asleep, &face.asleep_cards, &app.args.version),
        )
    };
    let held = STATE.with(|c| {
        let mut b = c.borrow_mut();
        let s = b.as_mut()?;
        let want = (art, tip.clone());
        if s.shown.as_ref() == Some(&want) {
            return None;
        }
        s.shown = Some(want);
        s.item.as_ref().map(|i| (i.status.clone(), i.marker.clone()))
    });
    let Some((status, marker)) = held else { return };
    marker.ivars().set(art);
    marker.setNeedsDisplay(true);
    if let Some(b) = status.button(mtm) {
        b.setToolTip(Some(&NSString::from_str(&tip)));
    }
    app.journal.line(&format!("icon {}{} tip {}", dot.name(), if art >= 3 { " asleep" } else { "" }, tip));
}

/* ---- the menu ------------------------------------------------------------ */

fn fill(menu: &NSMenu, ears: &Ears) {
    let app = STATE.with(|c| c.borrow().as_ref().map(|s| s.app.clone()));
    let Some((model, frozen)) = app.and_then(|app| open_menu(&app)) else { return };
    STATE.with(|c| {
        if let Some(s) = c.borrow_mut().as_mut() {
            s.frozen = frozen;
        }
    });
    menu.removeAllItems();
    for line in &model.lines {
        append(menu, line, ears);
    }
}

/* One line of a menu. The model doubles an ampersand for Windows; a Mac draws it as it is. */
pub fn item(mtm: MainThreadMarker, label: &str, action: Option<Sel>, key: &str) -> Retained<NSMenuItem> {
    let title = NSString::from_str(&label.replace("&&", "&"));
    unsafe {
        NSMenuItem::initWithTitle_action_keyEquivalent(NSMenuItem::alloc(mtm), &title, action, &NSString::from_str(key))
    }
}

fn append(menu: &NSMenu, line: &Line, ears: &Ears) {
    let mtm = ears.mtm();
    match line {
        Line::Separator => menu.addItem(&NSMenuItem::separatorItem(mtm)),
        Line::Counts(label) | Line::Grayed(label) => {
            let i = item(mtm, label, None, "");
            i.setEnabled(false);
            menu.addItem(&i);
        }
        Line::Item { id, label } | Line::Card { id, label, .. } | Line::Press { id, label, .. } => {
            let i = item(mtm, label, Some(sel!(pick:)), "");
            i.setTag(*id as isize);
            unsafe { i.setTarget(Some(ears)) };
            menu.addItem(&i);
        }
        Line::Submenu { label, entries } => {
            let sub = NSMenu::new(mtm);
            sub.setAutoenablesItems(false);
            for e in entries {
                append(&sub, e, ears);
            }
            let i = item(mtm, label, None, "");
            i.setSubmenu(Some(&sub));
            menu.addItem(&i);
        }
    }
}

fn chosen(id: usize) {
    let held = STATE.with(|c| c.borrow().as_ref().map(|s| (s.app.clone(), s.frozen.clone())));
    if let Some((app, frozen)) = held {
        command(app, 0, &frozen, id);
    }
}

/* The keys the activity window answers. An app with no Dock icon never shows this menu,
   but a Mac still finds Command with C, V and W through it. */
fn keys(mtm: MainThreadMarker) -> Retained<NSMenu> {
    let edit = NSMenu::new(mtm);
    for (label, action, key) in [
        ("Undo", sel!(undo:), "z"),
        ("Redo", sel!(redo:), "Z"),
        ("Cut", sel!(cut:), "x"),
        ("Copy", sel!(copy:), "c"),
        ("Paste", sel!(paste:), "v"),
        ("Select All", sel!(selectAll:), "a"),
        ("Close", sel!(performClose:), "w"),
    ] {
        edit.addItem(&item(mtm, label, Some(action), key));
    }
    let holder = item(mtm, "Edit", None, "");
    holder.setSubmenu(Some(&edit));
    let bar = NSMenu::new(mtm);
    bar.addItem(&holder);
    bar
}
