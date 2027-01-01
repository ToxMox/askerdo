/* The alert event: the frame read off the stream, and the inbox every alert
 * and retract waits in for the popup, the one surface every alert draws on.
 *
 * The network thread parses; the popup itself lives on the message loop thread
 * like every other window here, reached by this inbox and a post. The server
 * sends `alert` only to an exe that announced it (the x-askerdo-popup header).
 */
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime};

use serde_json::Value;

use crate::popup::{self, Alert, File, Hit, Kind, Stack, Who};
use crate::sys::open_link;
use crate::{App, net, sys, tray};

/* the wire bounds, the server's own: a frame that says more is cut, not trusted */
/* a question's whole ask, which the sender cuts at its own limit */
const TITLE_MAX: usize = 300;
const PLACE_MAX: usize = 80;
const NAMES_MAX: usize = 120;
const PICK_MAX: usize = 80;
const NAME_MAX: usize = 120;

/* alerts and retracts share one queue, so a retract never overtakes the alert
   sent before it, nor clears one sent after it */
pub enum Msg {
    Alert(Alert),
    Retract(String),
}

static INBOX: Mutex<Vec<Msg>> = Mutex::new(Vec::new());

/* what arrived since the message loop last asked, in the order it was sent */
pub fn inbox() -> Vec<Msg> {
    INBOX.lock().map(|mut inbox| std::mem::take(&mut *inbox)).unwrap_or_default()
}

/* ---- the frame ---------------------------------------------------------- */

/* The frame into an Alert, or the reason it is not one. The card must sit under
   this exe's own board root and each file must pass the store's id shape, so
   no frame supplies an external URL. The T3 action resolves on click. */
pub fn parse(data: &str, board: &str) -> Result<Alert, String> {
    let v: Value = serde_json::from_str(data).map_err(|_| "the frame was not JSON".to_string())?;
    let kind = v
        .get("kind")
        .and_then(|x| x.as_str())
        .and_then(Kind::parse)
        .ok_or("the frame named no kind this build draws")?;
    let title = net::cut_chars(&flat(v.get("title").and_then(|x| x.as_str()).unwrap_or("")), TITLE_MAX);
    if title.is_empty() {
        return Err("the frame carried no title".into());
    }
    let card = v.get("card").and_then(|x| x.as_str()).unwrap_or("");
    let card = if card.is_empty() || (card.starts_with(board) && !card.chars().any(char::is_whitespace)) {
        card.to_string()
    } else {
        return Err("the card is not on this board".into());
    };
    let mut files = Vec::new();
    if let Some(list) = v.get("files").and_then(|x| x.as_array()) {
        for f in list {
            let Some(id) = f.get("id").and_then(|x| x.as_str()) else {
                continue;
            };
            let Some(index) = f.get("index").and_then(|x| x.as_u64()) else {
                continue;
            };
            if !net::well_formed_ref(id) || index > net::INDEX_MAX {
                continue;
            }
            let name = net::cut_chars(f.get("name").and_then(|x| x.as_str()).unwrap_or(""), NAME_MAX);
            files.push(File {
                id: id.to_string(),
                index: index as u32,
                name,
            });
            if files.len() == popup::FILES_MAX {
                break;
            }
        }
    }
    let line = |key: &str, max: usize| net::cut_chars(&flat(v.get(key).and_then(|x| x.as_str()).unwrap_or("")), max);
    /* the sender's names where it gave them, its `where` otherwise */
    let names = line("place", NAMES_MAX);
    let question = question_of(&v);
    let owned = matches!(v.get("t3").and_then(Value::as_str), Some("codex" | "claude" | "antigravity"));
    let t3 = owned && !question.is_empty()
        && matches!(kind, Kind::Question | Kind::Blocker) && card == format!("{board}r/{question}");
    let mut place = if names.is_empty() { line("where", PLACE_MAX) } else { names };
    if t3 {
        place = [place.as_str(), &question].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(popup::DOT);
    }
    let chat = if t3 { plain(v.get("t3Title")) } else { String::new() };
    let link = if question.is_empty() && matches!(kind, Kind::NeedsYou | Kind::Depth) {
        v.get("t3Thread").and_then(net::thread_link).unwrap_or_default()
    } else {
        String::new()
    };
    Ok(Alert {
        kind,
        title,
        who: who_of(&v, &chat),
        place,
        pick: line("pick", PICK_MAX),
        arrived: SystemTime::now(),
        blocking: v.get("blocking").and_then(|x| x.as_bool()).unwrap_or(kind == Kind::Blocker),
        card,
        t3_title: chat,
        t3,
        chat: link,
        question,
        wait: wait_of(&v),
        files,
        sound: v.get("sound").and_then(|x| x.as_str()).unwrap_or("").to_string(),
    })
}

/* a question id under `question`, or empty: anything else names nothing */
fn question_of(v: &Value) -> String {
    let q = v.get("question").and_then(|x| x.as_str()).unwrap_or("");
    let digits = q.strip_prefix('Q').unwrap_or("");
    if !digits.is_empty() && digits.len() <= 12 && digits.bytes().all(|b| b.is_ascii_digit()) {
        q.to_string()
    } else {
        String::new()
    }
}

/* a wait's key under `key`, or empty; a question's id is never one */
fn wait_of(v: &Value) -> String {
    let k = v.get("key").and_then(|x| x.as_str()).unwrap_or("");
    let shaped = k.len() <= 64 && k.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'));
    if shaped && !k.starts_with('Q') { k.to_string() } else { String::new() }
}

/* The names under `whereNames`, none for a sender that gives none. The chat's title from this
   PC's own T3 stands in for a thread the sender did not name. */
fn who_of(v: &Value, chat: &str) -> Who {
    let Some(names) = v.get("whereNames").filter(|n| n.is_object()) else {
        return Who::default();
    };
    let of = |key: &str| plain(names.get(key));
    let thread = of("thread");
    Who {
        thread: if thread.is_empty() { chat.to_string() } else { thread },
        track_id: of("trackId"),
        track: of("track"),
        project: of("project"),
        app: of("app"),
        pc: of("pc"),
        woken: of("woken"),
    }
}

/* a name off the wire as plain text: one carrying a control or a bidi override is
   dropped whole, since the PC's stream is not trusted */
fn plain(v: Option<&Value>) -> String {
    let t = v.and_then(Value::as_str).unwrap_or("");
    let bidi = |c: char| matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}');
    if t.chars().any(|c| c.is_control() || bidi(c)) {
        return String::new();
    }
    net::cut_chars(&flat(t), NAME_MAX)
}

/* The retract frame: the question or the wait it names, or the reason it names none. */
pub fn parse_retract(data: &str) -> Result<String, String> {
    let v: Value = serde_json::from_str(data).map_err(|_| "the frame was not JSON".to_string())?;
    let q = question_of(&v);
    let about = if q.is_empty() { wait_of(&v) } else { q };
    if about.is_empty() { Err("the retract named no question and no wait".into()) } else { Ok(about) }
}

fn flat(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/* The network thread's half: leave the alert in the inbox and wake the message
   loop. */
pub fn take(app: &Arc<App>, hwnd: isize, data: &str, arrived: Instant) {
    let alert = match parse(data, &app.args.board) {
        Ok(a) => a,
        Err(why) => {
            app.journal.line(&format!("alert: {why}"));
            return;
        }
    };
    if let Ok(mut inbox) = INBOX.lock() {
        inbox.push(Msg::Alert(alert));
    }
    sys::post(hwnd, sys::ALERT);
    app.journal
        .line(&format!("alert queued {} ms", arrived.elapsed().as_millis()));
}

/* A question settled elsewhere: queued behind the alerts already in, and drawn
   off the popup on the message loop. */
pub fn take_retract(app: &Arc<App>, hwnd: isize, data: &str) {
    let q = match parse_retract(data) {
        Ok(q) => q,
        Err(why) => {
            app.journal.line(&format!("retract: {why}"));
            return;
        }
    };
    if let Ok(mut inbox) = INBOX.lock() {
        inbox.push(Msg::Retract(q));
    }
    sys::post(hwnd, sys::ALERT);
}

/* ---- the popup's window's half, the same on every system --------------- */

pub fn count(list: &[Msg]) -> usize {
    list.iter().filter(|m| matches!(m, Msg::Alert(_))).count()
}

/* one cue per drain, the newest alert's: one audible cue per event, never a burst */
pub fn cue(list: &[Msg]) -> Option<String> {
    list.iter().rev().find_map(|m| match m {
        Msg::Alert(a) => Some(sound_alias(&a.sound)),
        Msg::Retract(_) => None,
    }).flatten()
}

/* What arrived, into the stack; true when a retract took a card. */
pub fn absorb(app: &App, stack: &mut Stack, list: Vec<Msg>) -> bool {
    let mut taken = false;
    for m in list {
        match m {
            Msg::Alert(a) => {
                app.journal.line(&format!("popup {} {}", kind_name(a.kind), a.card));
                for dropped in stack.push(a) {
                    app.journal
                        .line(&format!("popup queue full: dropped {}", dropped.card));
                }
            }
            Msg::Retract(q) => {
                let n = stack.retract(&q);
                if n > 0 {
                    taken = true;
                    app.journal.line(&format!("popup retract {q}: {n} cards left"));
                }
            }
        }
    }
    taken
}

/* the card a hit is on, none for the "+N more" pill */
pub fn card_of(hit: Hit) -> Option<u64> {
    match hit {
        Hit::Close(k) | Hit::Action(k) | Hit::Board(k) | Hit::Files(k) | Hit::Body(k) => Some(k),
        Hit::More => None,
    }
}

/* what the window does once a click is answered */
pub enum After {
    Dismiss(u64),
    /* open its file, or offer the list when it has several */
    Files(Alert),
    Nothing,
}

/* One click, one obvious thing: the card (or the board) opens and the card
   leaves; the files pill opens the record's files through the board's own open
   route, the tray menu's path, and leaves the card where it is. */
pub fn press(app: &Arc<App>, hit: Hit, card: Option<Alert>) -> After {
    match (hit, card) {
        (Hit::More, _) => {
            app.journal.line("popup chose the board");
            open_link(&app.args.board);
            After::Nothing
        }
        (Hit::Close(k), _) => After::Dismiss(k),
        (Hit::Action(k) | Hit::Body(k), Some(a)) if a.t3 => {
            net::open_question_owner(app.clone(), a.question, a.card);
            After::Dismiss(k)
        }
        (Hit::Action(k) | Hit::Body(k), Some(a)) if !a.chat.is_empty() => {
            app.journal.line("popup chose the thread");
            let board = if a.card.is_empty() { &app.args.board } else { &a.card };
            net::open_owner_or_card(Some(a.chat), board, open_link);
            After::Dismiss(k)
        }
        (Hit::Action(k) | Hit::Body(k) | Hit::Board(k), Some(a)) => {
            let url = if a.card.is_empty() { &app.args.board } else { &a.card };
            app.journal.line("popup chose the board card");
            open_link(url);
            After::Dismiss(k)
        }
        (Hit::Files(_), Some(a)) => After::Files(a),
        _ => After::Nothing,
    }
}

pub fn open_file(app: &Arc<App>, f: &File) {
    let url = tray::open_url(&app.args.board, &f.id, f.index);
    app.journal.line(&format!("popup chose file {url}"));
    net::open_ref(app.clone(), &url);
}

/* the settings' sound name (`Default`, `Looping.Alarm2`) as Windows' system sound
   alias; '' and 'silent' are no sound, and anything not shaped like a name is refused */
pub fn sound_alias(sound: &str) -> Option<String> {
    if sound.is_empty() || sound == "silent" || sound.len() > 32 {
        return None;
    }
    if !sound.chars().all(|c| c.is_ascii_alphanumeric() || c == '.') {
        return None;
    }
    Some(format!("Notification.{sound}"))
}

pub fn kind_name(k: Kind) -> &'static str {
    match k {
        Kind::Question => "question",
        Kind::Blocker => "blocker",
        Kind::Answer => "answer",
        Kind::Track => "track",
        Kind::Handoff => "handoff",
        Kind::Done => "done",
        Kind::Dropped => "dropped",
        Kind::Closed => "closed",
        Kind::Depth => "depth",
        Kind::Info => "info",
        Kind::NeedsYou => "needs-you",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOARD: &str = "http://127.0.0.1:4321/s/";

    #[test]
    fn a_frame_reads_into_an_alert_and_the_card_stays_on_the_board() {
        let a = parse(
            r#"{"kind":"blocker","title":"  Q12 needs\nyou ","where":"WS-11","blocking":true,"question":"Q12",
               "card":"http://127.0.0.1:4321/s/q/Q12",
               "files":[{"id":"Q12","index":0,"name":"a.md"},{"id":"../x","index":1,"name":"b"},
                        {"id":"T-3","index":99999,"name":"c"},{"id":"T-3","index":2,"name":"d.md"}],
               "sound":"Default"}"#,
            BOARD,
        )
        .unwrap();
        assert_eq!(a.kind, Kind::Blocker);
        assert_eq!(a.title, "Q12 needs you");
        assert_eq!(a.place, "WS-11");
        assert!(a.blocking);
        assert_eq!(a.files.len(), 2, "a bad id and an index out of range are dropped");
        assert_eq!(a.files[1].name, "d.md");
        let frame = r#"{"kind":"blocker","title":"Size","question":"Q12","t3":"codex","card":"http://127.0.0.1:4321/s/r/Q12"}"#;
        let popup = parse(frame, BOARD).unwrap();
        assert!(popup.t3 && popup.place.contains("Q12"));
        assert!(!parse(&frame.replace("r/Q12", "r/Q13"), BOARD).unwrap().t3);
        assert!(popup.t3_title.is_empty(), "no chat title, no line");

        /* the chat title rides only the validated T3 path, as plain text */
        let titled = |t: &str| frame.replace(r#""t3":"codex""#, &format!(r#""t3":"codex","t3Title":{t}"#));
        let ok = parse(&titled(r#""  Gauge   feeds  ""#), BOARD).unwrap();
        assert_eq!(ok.t3_title, "Gauge feeds");
        assert_eq!(ok.place, popup.place, "the board context stays as it was");
        assert_eq!((ok.title.as_str(), ok.card.as_str(), ok.question.as_str()), ("Size", popup.card.as_str(), "Q12"));
        let long = parse(&titled(&format!(r#""{}""#, "\u{00E9}".repeat(300))), BOARD).unwrap();
        assert_eq!(long.t3_title.chars().count(), NAME_MAX);
        for bad in [r#""a\nb""#, r#""a\u0007b""#, r#""a\u202Eb""#, "42", "null"] {
            let a = parse(&titled(bad), BOARD).unwrap();
            assert!(a.t3 && a.t3_title.is_empty(), "{bad} falls back to no chat title");
        }
        let untrusted = parse(&titled(r#""Gauge feeds""#).replace("r/Q12", "r/Q13"), BOARD).unwrap();
        assert!(!untrusted.t3 && untrusted.t3_title.is_empty(), "a card off the T3 path carries no chat title");
        let plain = parse(r#"{"kind":"info","title":"x","t3Title":"Gauge feeds"}"#, BOARD).unwrap();
        assert!(plain.t3_title.is_empty());

        for bad in [
            r#"{"kind":"blocker","title":"x","card":"https://example.com/"}"#,
            r#"{"kind":"blocker","title":"x","card":"http://127.0.0.1:9999/s/q/Q1"}"#,
            r#"{"kind":"blocker","title":"x","card":"http://127.0.0.1:4321/s/q/Q1 x"}"#,
            r#"{"kind":"nope","title":"x"}"#,
            r#"{"kind":"info","title":"   "}"#,
            "not json",
        ] {
            assert!(parse(bad, BOARD).is_err(), "{bad}");
        }
        let bare = parse(r#"{"kind":"blocker","title":"x"}"#, BOARD).unwrap();
        assert!(bare.blocking, "a blocker blocks unless it says otherwise");
        assert!(bare.card.is_empty());
        assert_eq!(a.question, "Q12");
        assert!(bare.question.is_empty());
        assert_eq!(parse_retract(r#"{"question":"Q12"}"#).as_deref(), Ok("Q12"));
        assert!(parse_retract(r#"{"question":"T-3"}"#).is_err());

        /* a wait has no question: its thread opens from the link, checked as the relay's answer is */
        let wait = r#"{"kind":"needs-you","title":"Asks","key":"t3-1a","t3Thread":{"environmentId":"env-1","threadId":"mcp:1"}}"#;
        let a = parse(wait, BOARD).unwrap();
        assert_eq!((a.chat.as_str(), a.wait.as_str()), ("t3code://threads/env-1/mcp%3A1", "t3-1a"));
        for other in [wait.replace("mcp:1", "../x"), wait.replace("needs-you", "info"), wait.replace(r#""key":"#, r#""question":"Q12","key":"#)] {
            assert!(parse(&other, BOARD).unwrap().chat.is_empty(), "{other}");
        }
        assert_eq!(parse_retract(r#"{"key":"t3-1a"}"#).as_deref(), Ok("t3-1a"));
        assert!(parse_retract(r#"{"key":"a b"}"#).is_err());
    }

    #[test]
    fn the_names_beat_the_codes_and_the_pick_rides_along() {
        let named = parse(
            r#"{"kind":"blocker","title":"x","where":"Q12, blocks work, WS-11",
               "place":"tidewatch, the board","pick":"  the output\nstyle "}"#,
            BOARD,
        )
        .unwrap();
        assert_eq!(named.place, "tidewatch, the board");
        assert_eq!(named.pick, "the output style");
        let old = parse(r#"{"kind":"thread","title":"x","where":"mod core","place":"  "}"#, BOARD).unwrap();
        assert_eq!(old.place, "mod core", "a frame without names keeps its where");
        assert_eq!(old.pick, "");
        let long = parse(&format!(r#"{{"kind":"info","title":"x","place":"{}","pick":"{}"}}"#, "p".repeat(300), "q".repeat(300)), BOARD).unwrap();
        assert_eq!((long.place.chars().count(), long.pick.chars().count()), (NAMES_MAX, PICK_MAX));
    }

    #[test]
    fn who_asks_is_read_from_the_names_and_a_frame_without_them_is_the_older_card() {
        let frame = |names: &str| {
            format!(r#"{{"kind":"blocker","title":"x","question":"Q12","t3":"codex","t3Title":"Gauge feeds","card":"{BOARD}r/Q12"{names}}}"#)
        };
        let old = parse(&frame(""), BOARD).unwrap();
        assert!(old.who == Who::default() && old.t3_title == "Gauge feeds");
        let all = r#","whereNames":{"thread":"Spring posters","trackId":"TR-12","track":"Poster layout","project":"Poster shop","app":"T3","pc":"Studio PC"}"#;
        let who = parse(&frame(all), BOARD).unwrap().who;
        assert_eq!(
            [who.thread, who.track_id, who.track, who.project, who.app, who.pc],
            ["Spring posters", "TR-12", "Poster layout", "Poster shop", "T3", "Studio PC"]
        );
        /* a name that is no plain text is no name, and this PC's own chat title stands in */
        let bad = parse(&frame(r#","whereNames":{"thread":"a\u202Eb","track":7,"project":"Poster shop"}"#), BOARD).unwrap().who;
        assert_eq!((bad.thread.as_str(), bad.track.as_str(), bad.project.as_str()), ("Gauge feeds", "", "Poster shop"));
    }

    #[test]
    fn six_files_are_five() {
        let files: Vec<String> = (0..7)
            .map(|n| format!(r#"{{"id":"Q1","index":{n},"name":"f{n}"}}"#))
            .collect();
        let a = parse(&format!(r#"{{"kind":"info","title":"x","files":[{}]}}"#, files.join(",")), BOARD).unwrap();
        assert_eq!(a.files.len(), popup::FILES_MAX);
    }

    #[test]
    fn the_sound_is_an_alias_or_nothing() {
        assert_eq!(sound_alias("Default").as_deref(), Some("Notification.Default"));
        assert_eq!(sound_alias("Looping.Alarm2").as_deref(), Some("Notification.Looping.Alarm2"));
        assert_eq!(sound_alias(""), None);
        assert_eq!(sound_alias("silent"), None);
        assert_eq!(sound_alias("C:\\x.wav"), None);
        assert_eq!(sound_alias(&"a".repeat(40)), None);
    }
}
