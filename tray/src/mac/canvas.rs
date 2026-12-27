/* The view both windows draw in: a drawing list on the way out, and the pointer, the
 * wheel, the timer and the screen's changes on the way in. Each window hands it a Face,
 * and every place in one is in points from the top left.
 */
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObjectProtocol, ProtocolObject, Sel};
use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua,
    NSApplicationDidChangeScreenParametersNotification, NSControl, NSControlTextEditingDelegate, NSCursor, NSEvent, NSEventModifierFlags, NSGraphicsContext,
    NSMenuItem, NSSearchFieldDelegate, NSTextFieldDelegate, NSTrackingArea, NSTrackingAreaOptions, NSView, NSWindowDelegate,
};
use objc2_core_graphics::CGContext;
use objc2_foundation::{
    NSArray, NSNotification, NSNotificationCenter, NSPoint, NSRect, NSRunLoop, NSRunLoopCommonModes, NSSize, NSTimer,
};

pub type Point = (f64, f64);

pub struct Face {
    pub draw: fn(&CGContext, light: bool),
    /* the pointer's place, or None once it left; true while it is over something to press */
    pub moved: fn(Option<Point>) -> bool,
    /* whether a press there moves the window */
    pub grab: fn(Point) -> bool,
    pub click: fn(Point),
    pub dismiss: fn(Point),
    /* points, downwards */
    pub scroll: fn(f64),
    /* the view's size, its look, its screen's scale or the screens themselves moved */
    pub changed: fn(),
    pub tick: fn(),
    /* the search field's words may have moved */
    pub typed: fn(),
    /* a line of a menu this view put up, by its tag */
    pub chose: fn(isize),
    pub closed: fn(),
    /* Escape in the search field; true when the window has taken it */
    pub escape: fn() -> bool,
}

/* whether an appearance is a light one */
pub fn light(look: &NSAppearance) -> bool {
    let (aqua, dark) = unsafe { (NSAppearanceNameAqua, NSAppearanceNameDarkAqua) };
    let best = look.bestMatchFromAppearancesWithNames(&NSArray::from_slice(&[aqua, dark]));
    best.is_none_or(|name| !name.isEqualToString(dark))
}

define_class!(
    // SAFETY: NSView asks nothing of a subclass, and this one has no Drop.
    #[unsafe(super = NSView)]
    #[thread_kind = MainThreadOnly]
    #[name = "AskerDoCanvas"]
    #[ivars = &'static Face]
    pub struct Canvas;

    impl Canvas {
        #[unsafe(method(isFlipped))]
        fn is_flipped(&self) -> bool {
            true
        }

        /* the click that wakes a window counts: the popup's app is never the active one */
        #[unsafe(method(acceptsFirstMouse:))]
        fn accepts_first_mouse(&self, _event: Option<&NSEvent>) -> bool {
            true
        }

        #[unsafe(method(drawRect:))]
        fn draw_rect(&self, _dirty: NSRect) {
            if let Some(g) = NSGraphicsContext::currentContext() {
                (self.ivars().draw)(&g.CGContext(), light(&self.effectiveAppearance()));
            }
        }

        #[unsafe(method(viewDidChangeEffectiveAppearance))]
        fn look_changed(&self) {
            (self.ivars().changed)();
            self.setNeedsDisplay(true);
        }

        #[unsafe(method(viewDidChangeBackingProperties))]
        fn scale_changed(&self) {
            (self.ivars().changed)();
        }

        #[unsafe(method(setFrameSize:))]
        fn set_frame_size(&self, size: NSSize) {
            let _: () = unsafe { msg_send![super(self), setFrameSize: size] };
            (self.ivars().changed)();
        }

        #[unsafe(method(screensChanged:))]
        fn screens_changed(&self, _note: &NSNotification) {
            (self.ivars().changed)();
        }

        /* taken here, or the view would never hear the button come up */
        #[unsafe(method(mouseDown:))]
        fn mouse_down(&self, event: &NSEvent) {
            if (self.ivars().grab)(self.place(event))
                && let Some(w) = self.window()
            {
                w.performWindowDragWithEvent(event);
            }
        }

        #[unsafe(method(rightMouseDown:))]
        fn right_mouse_down(&self, _event: &NSEvent) {}

        /* Control with a click is a Mac's right click */
        #[unsafe(method(mouseUp:))]
        fn mouse_up(&self, event: &NSEvent) {
            let at = self.place(event);
            if event.modifierFlags().contains(NSEventModifierFlags::Control) {
                (self.ivars().dismiss)(at);
            } else {
                (self.ivars().click)(at);
            }
        }

        #[unsafe(method(rightMouseUp:))]
        fn right_mouse_up(&self, event: &NSEvent) {
            (self.ivars().dismiss)(self.place(event));
        }

        #[unsafe(method(mouseEntered:))]
        fn mouse_entered(&self, event: &NSEvent) {
            self.pointer(event);
        }

        #[unsafe(method(mouseMoved:))]
        fn mouse_moved(&self, event: &NSEvent) {
            self.pointer(event);
        }

        #[unsafe(method(mouseExited:))]
        fn mouse_exited(&self, _event: &NSEvent) {
            (self.ivars().moved)(None);
            NSCursor::arrowCursor().set();
        }

        /* a trackpad reports points and a wheel reports lines */
        #[unsafe(method(scrollWheel:))]
        fn scroll_wheel(&self, event: &NSEvent) {
            let step = if event.hasPreciseScrollingDeltas() { 1.0 } else { 20.0 };
            (self.ivars().scroll)(-event.scrollingDeltaY() * step);
        }

        #[unsafe(method(tick:))]
        fn tick(&self, _timer: &NSTimer) {
            (self.ivars().tick)();
        }

        #[unsafe(method(typed:))]
        fn typed(&self, _sender: Option<&AnyObject>) {
            (self.ivars().typed)();
        }

        #[unsafe(method(chose:))]
        fn chose(&self, item: &NSMenuItem) {
            (self.ivars().chose)(item.tag());
        }
    }

    unsafe impl NSObjectProtocol for Canvas {}

    unsafe impl NSWindowDelegate for Canvas {
        #[unsafe(method(windowWillClose:))]
        fn will_close(&self, _note: &NSNotification) {
            (self.ivars().closed)();
        }
    }

    unsafe impl NSControlTextEditingDelegate for Canvas {
        #[unsafe(method(control:textView:doCommandBySelector:))]
        fn command(&self, _field: &NSControl, _text: &AnyObject, what: Sel) -> bool {
            what == sel!(cancelOperation:) && (self.ivars().escape)()
        }
    }

    unsafe impl NSTextFieldDelegate for Canvas {}
    unsafe impl NSSearchFieldDelegate for Canvas {}
);

impl Canvas {
    pub fn new(mtm: MainThreadMarker, face: &'static Face) -> Retained<Canvas> {
        let zero = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1.0, 1.0));
        let this = Self::alloc(mtm).set_ivars(face);
        let this: Retained<Canvas> = unsafe { msg_send![super(this), initWithFrame: zero] };
        /* always, since this app is hardly ever the active one */
        let options = NSTrackingAreaOptions::MouseEnteredAndExited
            | NSTrackingAreaOptions::MouseMoved
            | NSTrackingAreaOptions::ActiveAlways
            | NSTrackingAreaOptions::InVisibleRect;
        let area = unsafe {
            NSTrackingArea::initWithRect_options_owner_userInfo(NSTrackingArea::alloc(), zero, options, Some(&this), None)
        };
        this.addTrackingArea(&area);
        unsafe {
            NSNotificationCenter::defaultCenter().addObserver_selector_name_object(
                &this,
                sel!(screensChanged:),
                Some(NSApplicationDidChangeScreenParametersNotification),
                None,
            );
        }
        this
    }

    pub fn as_field_delegate(&self) -> &ProtocolObject<dyn NSSearchFieldDelegate> {
        ProtocolObject::from_ref(self)
    }

    pub fn as_delegate(&self) -> &ProtocolObject<dyn NSWindowDelegate> {
        ProtocolObject::from_ref(self)
    }

    /* a repeating timer that also runs while a menu is open; the caller ends it */
    pub fn timer(&self, secs: f64) -> Retained<NSTimer> {
        unsafe {
            let t = NSTimer::timerWithTimeInterval_target_selector_userInfo_repeats(secs, self, sel!(tick:), None, true);
            NSRunLoop::mainRunLoop().addTimer_forMode(&t, NSRunLoopCommonModes);
            t
        }
    }

    fn place(&self, event: &NSEvent) -> Point {
        let p = self.convertPoint_fromView(event.locationInWindow(), None);
        (p.x, p.y)
    }

    fn pointer(&self, event: &NSEvent) {
        let hand = (self.ivars().moved)(Some(self.place(event)));
        if hand { NSCursor::pointingHandCursor() } else { NSCursor::arrowCursor() }.set();
    }
}
