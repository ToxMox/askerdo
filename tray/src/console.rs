/* The activity console's feed: the network thread merges the stream's
 * activity lines into it and posts; a short-lived thread fetches api/activity when
 * the window opens. Its rows, layout and drawing are console_view.rs; the window
 * lives on the message loop's thread, beside each system's painter.
 */
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;

use crate::console_view::{self as view, Entry};
use crate::{App, http, net, sys, url};

/* the newest page api/activity answers (its cap), and what the console holds */
const PAGE: u32 = 200;
const HELD_MAX: usize = 1000;
const BODY_MAX: usize = 4 * 1024 * 1024;
const FETCH_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Default)]
struct Feed {
    entries: Vec<Entry>,
    names: HashMap<String, String>,
    /* a page was asked for since the stream last attached */
    loaded: bool,
    failed: bool,
}

static FEED: Mutex<Option<Feed>> = Mutex::new(None);
/* whether the window is up, for the network thread's reconnect */
pub static OPEN: AtomicBool = AtomicBool::new(false);

fn with_feed<R>(f: impl FnOnce(&mut Feed) -> R) -> Option<R> {
    let mut g = FEED.lock().ok()?;
    Some(f(g.get_or_insert_with(Feed::default)))
}

/* Rows out of a page or a frame, and the page's workstream names. */
fn read_lines(v: &Value, key: &str) -> (Vec<Entry>, HashMap<String, String>) {
    let lines = v
        .get(key)
        .and_then(|x| x.as_array())
        .map(|a| a.iter().filter_map(view::entry_from).collect())
        .unwrap_or_default();
    let mut names = HashMap::new();
    if let Some(m) = v.get("wsNames").and_then(|x| x.as_object()) {
        for (k, n) in m {
            if let Some(n) = n.as_str() {
                names.insert(k.clone(), net::cut_chars(n, 80));
            }
        }
    }
    (lines, names)
}

fn absorb(lines: Vec<Entry>, names: HashMap<String, String>) {
    with_feed(|f| {
        f.names.extend(names);
        view::merge(&mut f.entries, lines, &f.names, HELD_MAX);
    });
}

/* The network thread's half: a hello or change frame's activity lines into the
   feed once a page is held (before that, the page will carry them). */
pub fn take(hwnd: isize, frame: &Value) {
    let (lines, names) = read_lines(frame, "activity");
    if lines.is_empty() || with_feed(|f| f.loaded) != Some(true) {
        return;
    }
    absorb(lines, names);
    sys::post(hwnd, sys::CONSOLE);
}

/* A fresh stream may have missed lines: an open console asks for the page
   again, a closed one asks when it next opens. */
pub fn attached(app: &Arc<App>, hwnd: isize) {
    with_feed(|f| f.loaded = false);
    if OPEN.load(Ordering::SeqCst) {
        fetch(app.clone(), hwnd);
    }
}

/* api/activity's newest page, off the message loop and off the stream's
   thread; the answer lands in the feed and the tray window is posted. */
fn fetch(app: Arc<App>, hwnd: isize) {
    with_feed(|f| {
        f.loaded = true;
        f.failed = false;
    });
    std::thread::spawn(move || {
        let raw = format!("{}api/activity?limit={PAGE}", app.args.board);
        let got = (|| -> Result<Value, String> {
            let target = url::parse(&raw).ok_or("the activity url will not parse")?;
            let headers = [("User-Agent", format!("askerdo-tray/{}", app.args.version))];
            let req = http::Request {
                method: "GET",
                url: &target,
                headers: &headers,
                body: None,
                connect_timeout: FETCH_TIMEOUT,
                io_timeout: FETCH_TIMEOUT,
            };
            let mut resp = http::send(req).map_err(|e| e.to_string())?;
            if resp.status != 200 {
                return Err(format!("answered {}", resp.status));
            }
            serde_json::from_slice(&resp.drain(BODY_MAX)).map_err(|_| "the answer was not JSON".to_string())
        })();
        match got {
            Ok(v) => {
                let (lines, names) = read_lines(&v, "lines");
                app.journal.line(&format!("console fetched {} lines", lines.len()));
                absorb(lines, names);
            }
            Err(why) => {
                app.journal.line(&format!("console fetch failed: {why}"));
                with_feed(|f| {
                    f.failed = true;
                    f.loaded = false;
                });
            }
        }
        sys::post(hwnd, sys::CONSOLE);
    });
}

/* what the window shows, copied out so the network thread is never held up */
pub fn entries() -> Vec<Entry> {
    with_feed(|f| f.entries.clone()).unwrap_or_default()
}

/* An opened window asks for the newest page unless the feed holds one. */
pub fn opened(app: &Arc<App>, hwnd: isize) {
    OPEN.store(true, Ordering::SeqCst);
    if with_feed(|f| f.loaded) != Some(true) {
        fetch(app.clone(), hwnd);
    }
}

pub fn empty_words(filtered: bool) -> &'static str {
    match with_feed(|f| (f.failed, f.loaded, f.entries.is_empty())) {
        Some((true, _, _)) => "The board did not answer. Close and open the console to try again.",
        _ if filtered => "Nothing matches the filter.",
        Some((_, _, true)) => "No activity yet.",
        _ => "",
    }
}

/* The record's issue through the board's own redirect, by key where the line
   carries one; like every URL this exe opens, it must sit under the board root. */
pub fn record_url(board: &str, e: &Entry) -> Option<String> {
    let id = if net::well_formed_key(&e.key) {
        &e.key
    } else if net::well_formed_ref(&e.id) {
        &e.id
    } else {
        return None;
    };
    let url = format!("{board}r/{id}");
    (url.starts_with(board) && !url.chars().any(char::is_whitespace)).then_some(url)
}
