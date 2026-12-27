/* The away report: how long since the last keyboard or mouse input, and whether
 * the session is locked, sent as two request headers on every ping so the local
 * server can tell an away person from one at the desk (none when the idle is
 * unreadable and the session unlocked).
 * Reading the two is each system's.
 */
use crate::sys::away::{idle, locked};

pub const IDLE_HEADER: &str = "x-askerdo-idle";
pub const LOCKED_HEADER: &str = "x-askerdo-locked";

/* The headers as they go on the wire. An unreadable idle sends none, so the
   server's last report ages out to unknown; a locked PC is away whatever its idle. */
pub fn headers(idle: Option<u64>, locked: bool) -> Vec<(&'static str, String)> {
    let idle = match (idle, locked) {
        (Some(secs), _) => secs,
        (None, true) => 0,
        (None, false) => return Vec::new(),
    };
    vec![
        (IDLE_HEADER, idle.to_string()),
        (LOCKED_HEADER, if locked { "1" } else { "0" }.to_string()),
    ]
}

/* The report as it stands now. */
pub fn now() -> Vec<(&'static str, String)> {
    headers(idle(), locked())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_report_is_two_headers_of_digits() {
        let both = headers(Some(42), true);
        assert_eq!(both, vec![(IDLE_HEADER, "42".to_string()), (LOCKED_HEADER, "1".to_string())]);
        assert!(headers(None, false).is_empty(), "an unreadable idle reports nothing");
        assert_eq!(headers(None, true)[1].1, "1", "a locked PC still reports locked");
    }
}
