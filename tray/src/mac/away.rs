/* The away report's two readings on a Mac. */
use objc2_core_graphics::{CGEventSource, CGEventSourceStateID, CGEventType};

/* kCGAnyInputEventType, a macro of the header's and so in no binding */
const ANY_INPUT: CGEventType = CGEventType(!0);

/* whole seconds since the last keyboard, mouse or trackpad input; it needs no permission */
pub fn idle() -> Option<u64> {
    let secs = CGEventSource::seconds_since_last_event_type(CGEventSourceStateID::CombinedSessionState, ANY_INPUT);
    (secs.is_finite() && secs >= 0.0).then_some(secs as u64)
}

/* Apple documents no way to read the lock, so the idle time alone says away. */
pub fn locked() -> bool {
    false
}
