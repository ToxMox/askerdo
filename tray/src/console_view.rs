/* The activity console's model, layout and drawing: activity lines grouped by
 * day, newest first, along one thick line with a sign for each event, in a window that wears
 * the outline of AskerDo's mark; one filter over project, workstream, kind and name words.
 *
 * It fills scene.rs's drawing list as popup.rs does, and examples/console_preview.rs
 * renders it offscreen. The feed is console.rs; the window and its clicks live beside
 * each system's painter.
 */
use std::collections::HashMap;

use serde_json::Value;

use crate::popup;
use crate::scene::{Align, Color, Fill, Measure, Op, Rect, Scene, Shape, Style, scale_of};

/* logical pixels at 96 dpi, scaled at layout time */
pub const WIDTH: i32 = 520;
pub const HEIGHT: i32 = 640;
/* the outline */
const LINE: i32 = 7;
/* the header: the window's name, the filter's round field, where the list begins */
const HEAD_X: i32 = 30;
const FIELD_X: i32 = 130;
const FIELD_Y: i32 = 43;
const FIELD_H: i32 = 34;
const HEAD_H: i32 = 89;
/* the list ends this far over the window's foot, inside the outline */
const FOOT: i32 = 13;
const DAY_H: i32 = 36;
const ROW_H: i32 = 48;
/* the line through the events, the words beside it, and their right edge */
const TRACK_X: i32 = 40;
const TRACK: i32 = 6;
const TEXT_X: i32 = 66;
const PAD_R: i32 = 28;
const BAR: i32 = 4;
const HEAD: Style = Style::new(20, 700);
const TITLE: Style = Style::new(14, 600);
const SMALL: Style = Style::new(12, 400);
const DAY: Style = Style::new(13, 700);
/* the filter's own text, the system's control */
pub const EDIT_PX: i32 = 13;
pub const CUE: &str = "Filter by project, workstream or kind";
const DOT: &str = " \u{00B7} ";

/* One activity line as the console shows it. */
#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct Entry {
    /* the log position (`<month>#<line>`), the dedupe key */
    pub at: String,
    pub ts: String,
    pub kind: String,
    pub verb: String,
    pub id: String,
    pub key: String,
    pub name: String,
    /* the project directory's last segment */
    pub project: String,
    pub ws: String,
    pub ws_name: String,
    /* the status it moved to, when it moved one */
    pub status: String,
    /* an override's act, worded from its changes; empty for every other line */
    pub word: String,
    /* a session run or an old edit that moved the hand: "taken in hand", "taken over" or "let go" */
    pub hand: String,
}

/* One api/activity or stream row into an Entry; anything without a stamp, a
   kind and an id is not a line the console can show. */
pub fn entry_from(v: &Value) -> Option<Entry> {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let ts = s("ts");
    if ts.len() < 16 || !ts.is_char_boundary(16) || s("kind").is_empty() || s("id").is_empty() {
        return None;
    }
    let project = s("project").replace('\\', "/");
    let status = v
        .get("changes")
        .and_then(|c| c.get("status"))
        .and_then(|p| p.get(1))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let word = if s("kind") == "override" && s("verb") == "override" {
        override_word(v.get("changes"))
    } else if s("verb") == "join" {
        join_word(v.get("changes"))
    } else {
        String::new()
    };
    let hand = match s("verb").as_str() {
        "edit" => hand_word(v.get("changes"), &status),
        "run" => run_word(v.get("changes")),
        _ => "",
    };
    let at = s("at");
    /* a thread's old lines read as the track it became */
    let kind = if s("kind") == "thread" { "track".to_string() } else { s("kind") };
    Some(Entry {
        at: if at.is_empty() { format!("{ts} {} {}", s("id"), s("verb")) } else { at },
        kind,
        verb: s("verb"),
        id: s("id"),
        key: s("key"),
        name: flat(&s("name")),
        project: project.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_string(),
        ws: s("ws"),
        ws_name: String::new(),
        status,
        word,
        hand: hand.to_string(),
        ts,
    })
}

/* the feed's handWord: an edit's inHand move in the hand's words;
   a let-go an ending carries is no hand move, as work.mjs answers it */
fn hand_word(changes: Option<&Value>, status: &str) -> &'static str {
    let Some(pair) = changes.and_then(|c| c.get("inHand")).and_then(|p| p.as_array()) else {
        return "";
    };
    let held = |i: usize| pair.get(i).is_some_and(|x| x.as_str().is_some_and(|s| !s.is_empty()));
    match (held(0), held(1)) {
        (true, true) => "taken over",
        (false, true) => "taken in hand",
        (true, false) if !["done", "completed", "dropped"].contains(&status) => "let go",
        _ => "",
    }
}

/* the feed's runWord: a session run's open is a take, its end handed on a let go,
   taken over a take-over; a close's end is no hand move */
fn run_word(changes: Option<&Value>) -> &'static str {
    let at = |k: &str, i: usize| changes?.get(k)?.get(i).filter(|x| !x.is_null());
    let worker = at("worker", 0).or_else(|| at("worker", 1)).and_then(|x| x.as_str());
    if worker != Some("session") || !changes.and_then(|c| c.get("run")).is_some_and(|r| r.is_array()) {
        return "";
    }
    if at("run", 1).is_some() {
        return "taken in hand";
    }
    match at("how", 1).and_then(|x| x.as_str()) {
        Some("taken_over") => "taken over",
        Some("handed_on") => "let go",
        Some("closed_idle") => "let go, closed by the app",
        _ => "",
    }
}

/* the status a hand move brings with it, which its row leaves unsaid */
fn hand_status(hand: &str) -> &'static str {
    match hand {
        "taken in hand" | "taken over" => "in progress",
        "let go" | "let go, closed by the app" => "open",
        _ => "",
    }
}

/* the feed's overrideWord (server/web/feed.mjs): the first of its changes that is set names the act */
fn override_word(changes: Option<&Value>) -> String {
    let now = |k: &str| {
        let v = changes?.get(k)?;
        let n = if v.is_array() { v.get(1)? } else { v };
        if n.is_null() { None } else { Some(n.clone()) }
    };
    if now("asked").is_some() {
        return "asked".into();
    }
    if let Some(d) = now("decided") {
        return if d.as_str() == Some("allow") { "allowed" } else { "kept as written" }.into();
    }
    if now("changed").is_some() {
        return "refused, changed since asked".into();
    }
    if now("dropped").is_some() {
        return "closed unanswered".into();
    }
    "changed".into()
}

/* a device's join names the PC whose code it used */
fn join_word(changes: Option<&Value>) -> String {
    let by = changes
        .and_then(|c| c.get("mintedBy"))
        .and_then(|p| p.get(1))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    if by.is_empty() { "joined".into() } else { format!("joined, with a code from {by}") }
}

fn flat(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/* New lines into the held list: deduped by position, newest first, capped. */
pub fn merge(held: &mut Vec<Entry>, fresh: Vec<Entry>, names: &HashMap<String, String>, cap: usize) {
    for e in fresh {
        if !held.iter().any(|h| h.at == e.at) {
            held.push(e);
        }
    }
    for e in held.iter_mut() {
        if let Some(n) = names.get(&e.ws) {
            e.ws_name = n.clone();
        }
    }
    held.sort_by(|a, b| b.ts.cmp(&a.ts));
    held.truncate(cap);
}

/* the web feed's past tenses (server/web/feed.mjs VERB_WORDS), kept equal by hand */
fn verb_word(verb: &str) -> &str {
    match verb {
        "create" => "created",
        "update" => "updated",
        "edit" => "edited",
        "answer" => "answered",
        "amend" => "amended",
        "close" => "closed",
        "reopen" => "reopened",
        "note" => "noted",
        "drop" => "dropped",
        "take-back" => "taken back",
        "snooze" => "snoozed",
        "wake" => "woke",
        "surface" => "surfaced",
        "subscribe" => "subscribed",
        "link" => "linked",
        "unlink" => "unlinked",
        "delete" => "deleted",
        "bind" => "bound",
        "handoff" => "handed off",
        "join" => "joined",
        /* a profile line's kind is profile, so its verb words only the act */
        "profile-define" => "defined",
        "profile-edit" => "edited",
        "profile-add" => "added",
        "profile-remove" => "removed",
        other => other,
    }
}

/* what happened: the kind, the verb or the hand, the status it moved to when that says more */
fn act(e: &Entry) -> String {
    let word = [e.hand.as_str(), e.word.as_str()].into_iter().find(|w| !w.is_empty()).unwrap_or(verb_word(&e.verb));
    let mut out = format!("{} {}", e.kind, word);
    let status = e.status.replace('_', " ");
    if !status.is_empty() && !matches!(e.verb.as_str(), "create" | "take-back") && !word.contains(status.as_str()) && status != hand_status(&e.hand) {
        out.push_str(", now ");
        out.push_str(&status);
    }
    out
}

/* the second line's words: what happened, how many lines it stands for, then where */
pub fn what(e: &Entry, count: u32) -> String {
    let mut out = act(e);
    if count > 1 {
        out.push_str(&format!(", {count} times"));
    }
    for part in [&e.project, if e.ws_name.is_empty() { &e.ws } else { &e.ws_name }] {
        if !part.is_empty() {
            out.push_str(DOT);
            out.push_str(part);
        }
    }
    out
}

/* a name that only repeats the id (a profile's) draws once */
pub fn title(e: &Entry) -> String {
    if e.name.is_empty() || e.name == e.id { e.id.clone() } else { format!("{} {}", e.id, e.name) }
}

/* Every word of the box must appear in the line's project, workstream, kind,
   verb, id or name, case aside. */
pub fn matches(e: &Entry, filter: &str) -> bool {
    let hay = [
        e.project.as_str(),
        e.ws.as_str(),
        e.ws_name.as_str(),
        e.kind.as_str(),
        e.verb.as_str(),
        verb_word(&e.verb),
        e.hand.as_str(),
        e.status.as_str(),
        e.id.as_str(),
        e.name.as_str(),
    ]
    .join(" ")
    .to_lowercase();
    filter.split_whitespace().all(|w| hay.contains(&w.to_lowercase()))
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Row {
    Day(String),
    /* an index into the held entries, and how many lines it stands for */
    Line(usize, u32),
}

/* a plain echo (no status) of the line that says what the record moved to */
fn echo(plain: &Entry, told: &Entry) -> bool {
    plain.status.is_empty() && !told.status.is_empty() && act(told).starts_with(&act(plain))
}

/* upkeep's status line after a hand move, the status that move brings */
fn follows(plain: &Entry, hand: &Entry) -> bool {
    plain.hand.is_empty() && !plain.status.is_empty() && plain.status.replace('_', " ") == hand_status(&hand.hand)
}

/* The held entries (newest first) through the filter, a day heading before each
   day's first line (`today` local, YYYY-MM-DD); one row per change, merged as the
   web feed merges, so the console and the feed read the same. */
pub fn rows(entries: &[Entry], filter: &str, today: &str) -> Vec<Row> {
    let mut kept: Vec<(usize, u32)> = Vec::new();
    let mut last: HashMap<String, usize> = HashMap::new();
    let mut folded: Option<usize> = None;
    for (n, e) in entries.iter().enumerate() {
        if !matches(e, filter) {
            continue;
        }
        /* a take-over is two run lines, the old run's end and the new one's open: one row */
        if let Some(&(pn, _)) = kept.last().filter(|_| folded != Some(kept.len() - 1)) {
            let p = &entries[pn];
            let mut pair = [p.hand.as_str(), e.hand.as_str()];
            pair.sort_unstable();
            if pair == ["taken in hand", "taken over"] && p.key == e.key && p.id == e.id && p.ts[..16] == e.ts[..16] {
                let i = kept.len() - 1;
                kept[i] = (if e.hand == "taken over" { n } else { pn }, 1);
                folded = Some(i);
                continue;
            }
        }
        let rec = if e.key.is_empty() { &e.kind } else { &e.key };
        /* a run's hand move merges with the upkeep status that follows it, as an edit's did */
        let verb = if e.hand.is_empty() { e.verb.as_str() } else { "edit" };
        let k = format!("{rec}\n{}\n{verb}\n{}", e.id, &e.ts[..16]);
        if let Some(&i) = last.get(&k).filter(|&&i| entries[kept[i].0].hand.is_empty() || e.hand.is_empty()) {
            let p = &entries[kept[i].0];
            if follows(e, p) {
                continue;
            }
            if follows(p, e) {
                kept[i] = (n, 1);
                continue;
            }
            if act(p) == act(e) {
                kept[i].1 += 1;
                continue;
            }
            if echo(e, p) {
                continue;
            }
            if echo(p, e) {
                kept[i] = (n, 1);
                continue;
            }
        }
        last.insert(k, kept.len());
        kept.push((n, 1));
    }
    let mut out = Vec::new();
    let mut day = "";
    for (n, count) in kept {
        let d = &entries[n].ts[..10];
        if d != day {
            day = d;
            out.push(Row::Day(day_label(d, today)));
        }
        out.push(Row::Line(n, count));
    }
    out
}

fn ymd(s: &str) -> Option<(i64, i64, i64)> {
    let mut it = s.splitn(3, '-').map(|p| p.parse::<i64>().ok());
    Some((it.next()??, it.next()??, it.next()??))
}

/* days since 1970-01-01, Howard Hinnant's civil algorithm */
fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

pub fn day_label(day: &str, today: &str) -> String {
    let (Some((y, m, d)), Some((ty, tm, td))) = (ymd(day), ymd(today)) else {
        return day.to_string();
    };
    let (n, t) = (days(y, m, d), days(ty, tm, td));
    if n == t {
        return "Today".into();
    }
    if n + 1 == t {
        return "Yesterday".into();
    }
    const WEEK: [&str; 7] = ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"];
    const MONTH: [&str; 12] = [
        "January", "February", "March", "April", "May", "June", "July", "August", "September",
        "October", "November", "December",
    ];
    let wd = WEEK[n.rem_euclid(7) as usize];
    let mon = MONTH[((m - 1).clamp(0, 11)) as usize];
    if y == ty { format!("{wd} {d} {mon}") } else { format!("{wd} {d} {mon} {y}") }
}

/* An event's sign where the line passes it. */
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Sign {
    Asked,
    Waits,
    Settled,
    Handoff,
    Other,
}

pub fn sign(e: &Entry) -> Sign {
    match (e.kind.as_str(), e.verb.as_str(), e.status.as_str()) {
        (_, _, "blocked" | "waiting") => Sign::Waits,
        ("handoff", ..) | (_, "handoff", _) => Sign::Handoff,
        (_, "answer" | "close", _) | (_, _, "done" | "completed" | "closed" | "answered") => Sign::Settled,
        ("question", "create" | "reopen", _) => Sign::Asked,
        _ => Sign::Other,
    }
}

/* ---- layout and hit test ------------------------------------------------ */

#[derive(Clone, PartialEq, Debug, Default)]
pub struct Layout {
    pub scale: f32,
    pub width: i32,
    pub height: i32,
    /* false for a window over the whole screen, which has no outline and no round corners */
    pub framed: bool,
    pub close: Rect,
    /* the list's edges, under the header and over the foot */
    pub top: i32,
    pub bottom: i32,
    /* the whole list's height and the clamped scroll into it */
    pub total: i32,
    pub scroll: i32,
    /* the rows on screen: (index into the rows, its rect) */
    pub items: Vec<(usize, Rect)>,
    /* whether the line goes on past the rows on screen */
    pub above: bool,
    pub below: bool,
}

/* The rows on screen in a window `width` by `height` device pixels,
   scrolled `scroll` pixels down (clamped to the list). */
pub fn layout(rows: &[Row], width: i32, height: i32, scroll: i32, dpi: u32, framed: bool) -> Layout {
    let s = scale_of(dpi);
    let px = |n: i32| (n as f32 * s).round() as i32;
    let (top, bottom) = (px(HEAD_H), height - px(FOOT));
    let h_of = |r: &Row| if matches!(r, Row::Day(_)) { px(DAY_H) } else { px(ROW_H) };
    let total: i32 = rows.iter().map(h_of).sum();
    let scroll = scroll.clamp(0, (total - (bottom - top).max(0)).max(0));
    let mut items = Vec::new();
    let (mut above, mut below) = (false, false);
    let mut y = top - scroll;
    for (n, r) in rows.iter().enumerate() {
        let h = h_of(r);
        if y + h > top && y < bottom {
            items.push((n, Rect { l: 0, t: y, r: width, b: y + h }));
        } else if matches!(r, Row::Line(..)) {
            *(if y < bottom { &mut above } else { &mut below }) = true;
        }
        y += h;
    }
    let close = popup::corner_of(Rect { l: 0, t: 0, r: width, b: height }, popup::FILL, s);
    Layout { scale: s, width, height, framed, close, top, bottom, total, scroll, items, above, below }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Hit {
    Close,
    /* an entry, as an index into the held ones */
    Line(usize),
    /* the header, which moves the window */
    Head,
}

pub fn hit(l: &Layout, rows: &[Row], x: i32, y: i32) -> Option<Hit> {
    if popup::in_corner(l.close, l.scale, x, y) {
        return Some(Hit::Close);
    }
    if y < l.top {
        return Some(Hit::Head);
    }
    if y >= l.bottom {
        return None;
    }
    let (n, _) = l.items.iter().find(|(_, r)| r.has(x, y))?;
    match rows.get(*n)? {
        Row::Line(e, _) => Some(Hit::Line(*e)),
        Row::Day(_) => None,
    }
}

/* ---- drawing ------------------------------------------------------------ */

pub struct Palette {
    pub back: u32,
    pub field: u32,
    pub hover: u32,
    pub edge: u32,
    pub text: u32,
    pub muted: u32,
    /* the mark's own way, from its tail to its corner */
    pub blue: u32,
    pub violet: u32,
    pub pink: u32,
    pub amber: u32,
}

/* the popup's palette and the mark's colours */
pub fn palette(light: bool) -> Palette {
    if light {
        Palette {
            back: 0xFFFFFF,
            field: 0xF6F5FA,
            hover: 0xF0EEF6,
            edge: 0xC6C1D6,
            text: 0x131321,
            muted: 0x5A6178,
            blue: 0x0096D6,
            violet: 0x7856CB,
            pink: 0xCE238E,
            amber: 0xE68A00,
        }
    } else {
        Palette {
            back: 0x202031,
            field: 0x1A1A28,
            hover: 0x2A2A40,
            edge: 0x4A5070,
            text: 0xFAF6FF,
            muted: 0xA8B3CB,
            blue: 0x3ACFFF,
            violet: 0x9B91FF,
            pink: 0xFF62C4,
            amber: 0xFFB300,
        }
    }
}

/* The window's outline and header and the list. `hot` is what the pointer is over;
   `empty` is what an empty list says. */
pub fn draw(entries: &[Entry], rows: &[Row], l: &Layout, light: bool, hot: Option<Hit>, empty: &str, m: &dyn Measure) -> Scene {
    let p = palette(light);
    let k = l.scale;
    let px = |n: i32| (n as f32 * k).round() as i32;
    let all = Rect { l: 0, t: 0, r: l.width, b: l.height };
    let right = l.width - px(PAD_R);
    let mut s = Scene::new(l.width, l.height, k, None);
    let line = (LINE as f32 * k).round();
    let shade = |c: u32| if hot == Some(Hit::Close) { popup::shade(c, light) } else { c };
    if l.framed {
        let body = popup::bubble(all, line, k, false);
        s.shape(body.clone(), p.back);
        let stops = [(0.0, p.blue), (0.5, p.violet), (1.0, p.pink)].map(|(at, c)| (at, Color::from(shade(c)))).to_vec();
        let ramp = Fill::Gradient { from: (0.0, 1.0), to: (1.0, 0.0), stops };
        /* the corner in the outline's own ramp, so that they are one colour where they meet */
        s.ops.push(Op::Path { shape: popup::corner_fill(l.close, line, k), area: all, fill: Some(ramp.clone()), line: None });
        s.ops.push(Op::Path { shape: body, area: all, fill: None, line: Some((line, ramp)) });
    } else {
        s.fill(all, p.back);
        s.shape(popup::corner_fill(l.close, 0.0, k), shade(p.pink));
    }
    popup::corner_sign(&mut s, l.close, popup::Mark::Cross, false, popup::sign_ink(p.pink, light));

    s.text("Activity", Rect { l: px(HEAD_X), t: px(FIELD_Y - 1), r: px(FIELD_X), b: px(FIELD_Y + FIELD_H - 1) }, HEAD, p.text, Align::Left);
    let field = field_rect(l.width, k);
    let radius = (field.b - field.t) as f32 / 2.0;
    s.ops.push(Op::Box { rect: field, radius, fill: Some(p.field.into()), border: Some(((2.5 * k).round(), p.edge.into())) });

    /* a scrolled row never shows past the list */
    let list = Rect { l: 0, t: l.top, r: l.width, b: l.bottom };
    s.ops.push(Op::Clip { rect: list, radius: 0.0 });
    let signs: Vec<(f32, Sign)> = l.items.iter().filter_map(|(n, r)| match rows[*n] {
        Row::Line(e, _) => Some(((r.t + px(16)) as f32, sign(entries.get(e)?))),
        Row::Day(_) => None,
    }).collect();
    track(&mut s, l, &p, list, &signs);
    for (n, r) in &l.items {
        match &rows[*n] {
            Row::Day(label) => s.text(label, Rect { l: px(TEXT_X), t: r.t + px(12), r: right, b: r.t + px(30) }, DAY, p.muted, Align::Left),
            Row::Line(at, count) => {
                let Some(e) = entries.get(*at) else { continue };
                if hot == Some(Hit::Line(*at)) {
                    let rect = Rect { l: px(TEXT_X - 10), t: r.t, r: right + px(8), b: r.b - px(2) };
                    s.ops.push(Op::Box { rect, radius: 10.0 * k, fill: Some(p.hover.into()), border: None });
                }
                let time = e.ts.get(11..16).unwrap_or("");
                let tw = m.width(time, SMALL, k) + px(10);
                let line1 = Rect { l: px(TEXT_X), t: r.t + px(5), r: right, b: r.t + px(25) };
                s.text(time, line1, SMALL, p.muted, Align::Right);
                s.text(&title(e), Rect { r: right - tw, ..line1 }, TITLE, p.text, Align::Left);
                let line2 = Rect { l: px(TEXT_X), t: r.t + px(24), r: right, b: r.t + px(41) };
                s.text(&what(e, *count), line2, SMALL, p.muted, Align::Left);
            }
        }
    }
    if l.items.is_empty() && !empty.is_empty() {
        let r = Rect { l: px(HEAD_X), t: l.top + px(12), r: right, b: l.top + px(32) };
        s.text(empty, r, TITLE, p.muted, Align::Left);
    }
    s.ops.push(Op::Unclip);
    /* a slim scroll mark when the list is longer than the window */
    let room = l.bottom - l.top;
    if l.total > room && room > 0 {
        let th = (room as i64 * room as i64 / l.total as i64).max(px(24) as i64) as i32;
        let tt = l.top + ((room - th) as i64 * l.scroll as i64 / (l.total - room).max(1) as i64) as i32;
        let r = l.width - px(LINE + 5);
        s.ops.push(Op::Box { rect: Rect { l: r - px(BAR), t: tt, r, b: tt + th }, radius: BAR as f32 * k / 2.0, fill: Some(p.edge.into()), border: None });
    }
    s
}

/* The one line through the events on screen and the sign of each: violet at the list's top
   to blue at its foot, wherever it is scrolled to. A check stands in a gap of it. */
fn track(s: &mut Scene, l: &Layout, p: &Palette, list: Rect, signs: &[(f32, Sign)]) {
    let k = s.scale;
    let x = TRACK_X as f32 * k;
    let gap = |sign: Sign| if sign == Sign::Settled { 15.0 * k } else { 0.0 };
    let (Some(first), Some(last)) = (signs.first(), signs.last()) else { return };
    let far = ROW_H as f32 * 2.0 * k;
    let mut stops: Vec<(f32, f32)> = signs.iter().map(|(y, sign)| (*y, gap(*sign))).collect();
    if l.above {
        stops.insert(0, (first.0 - far, 0.0));
    }
    if l.below {
        stops.push((last.0 + far, 0.0));
    }
    let ramp = Fill::Gradient { from: (0.0, 1.0), to: (0.0, 0.0), stops: vec![(0.0, p.blue.into()), (1.0, p.violet.into())] };
    for pair in stops.windows(2) {
        let shape = Shape::from((x, pair[0].0 + pair[0].1)).to((x, pair[1].0 - pair[1].1));
        s.ops.push(Op::Path { shape, area: list, fill: None, line: Some((TRACK as f32 * k, ramp.clone())) });
    }
    for (y, sign) in signs {
        let at = (x, *y);
        let mut ring = |tint: u32| {
            s.shape(Shape::circle(at, 7.0 * k), p.back);
            s.line(Shape::circle(at, 7.0 * k), 5.0 * k, tint);
        };
        match sign {
            Sign::Asked => ring(p.blue),
            Sign::Handoff => ring(p.pink),
            Sign::Waits => s.shape(Shape::circle(at, 9.0 * k), p.amber),
            Sign::Settled => s.line(popup::check(at, 0.85 * k), 4.8 * k, p.text),
            Sign::Other => s.shape(Shape::circle(at, 5.5 * k), p.text),
        }
    }
}

/* the filter's round field, device pixels */
pub fn field_rect(width: i32, k: f32) -> Rect {
    let px = |n: i32| (n as f32 * k).round() as i32;
    Rect { l: px(FIELD_X), t: px(FIELD_Y), r: width - px(PAD_R), b: px(FIELD_Y + FIELD_H) }
}

/* the system's text box inside it */
pub fn edit_rect(width: i32, dpi: u32) -> Rect {
    let k = scale_of(dpi);
    let px = |n: i32| (n as f32 * k).round() as i32;
    let f = field_rect(width, k);
    Rect { l: f.l + px(15), t: f.t + px(8), r: f.r - px(14), b: f.b - px(7) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(ts: &str, kind: &str, id: &str, name: &str, project: &str, ws: &str) -> Entry {
        let v: Value = serde_json::json!({
            "ts": ts, "verb": "create", "kind": kind, "id": id, "name": name,
            "project": project, "ws": ws, "at": format!("{ts}#{id}"),
        });
        entry_from(&v).unwrap()
    }

    fn sample() -> Vec<Entry> {
        let mut names = HashMap::new();
        names.insert("WS-11".to_string(), "the board".to_string());
        let mut held = Vec::new();
        merge(&mut held, vec![
            entry("2026-10-19T09:00:00-08:00", "task", "T-1", "old work", "C:\\Demo\\harbor", ""),
            entry("2026-10-21T16:36:29-08:00", "question", "Q508", "band chips", "C:\\Demo\\tidewatch", "WS-11"),
            entry("2026-10-20T08:00:00-08:00", "thread", "TH-4", "mod core", "C:/Demo/tidewatch/", "WS-11"),
        ], &names, 100);
        /* a line seen twice (a page and the stream) is one line */
        merge(&mut held, vec![entry("2026-10-21T16:36:29-08:00", "question", "Q508", "band chips", "", "")], &names, 100);
        held
    }

    #[test]
    fn lines_group_by_day_newest_first() {
        let held = sample();
        assert_eq!(held.len(), 3);
        let r = rows(&held, "", "2026-10-21");
        assert_eq!(r, vec![
            Row::Day("Today".into()), Row::Line(0, 1),
            Row::Day("Yesterday".into()), Row::Line(1, 1),
            Row::Day("Monday 19 October".into()), Row::Line(2, 1),
        ]);
        assert_eq!(day_label("2025-12-31", "2026-10-21"), "Wednesday 31 December 2025");
        assert_eq!(what(&held[0], 1), "question created \u{00B7} tidewatch \u{00B7} the board");
        /* one row per change, as the web feed folds them */
        let edit = |ts: &str, id: &str, status: &str, n: u32| {
            let mut v = serde_json::json!({ "ts": ts, "verb": "edit", "kind": "task", "id": id, "key": id, "at": format!("2026-10#{n}") });
            if !status.is_empty() {
                v["changes"] = serde_json::json!({ "status": ["open", status] });
            }
            entry_from(&v).unwrap()
        };
        let mut log = Vec::new();
        merge(&mut log, vec![
            edit("2026-10-28T21:14:50-08:00", "T-336", "", 9),
            edit("2026-10-28T21:14:30-08:00", "T-336", "", 8),
            edit("2026-10-28T21:14:10-08:00", "T-336", "", 7),
            edit("2026-10-28T21:12:40-08:00", "T-5", "", 6),
            edit("2026-10-28T21:12:20-08:00", "T-5", "in_progress", 5),
            edit("2026-10-28T21:11:40-08:00", "T-6", "completed", 4),
            edit("2026-10-28T21:11:20-08:00", "T-6", "in_progress", 3),
            edit("2026-10-28T21:09:59-08:00", "T-336", "", 2),
        ], &HashMap::new(), 100);
        let lines: Vec<(String, String, u32)> = rows(&log, "", "2026-10-28").iter()
            .filter_map(|r| if let Row::Line(n, c) = r { Some((log[*n].id.clone(), log[*n].status.clone(), *c)) } else { None })
            .collect();
        assert_eq!(lines, vec![
            ("T-336".into(), "".into(), 3),
            ("T-5".into(), "in_progress".into(), 1),
            ("T-6".into(), "completed".into(), 1),
            ("T-6".into(), "in_progress".into(), 1),
            ("T-336".into(), "".into(), 1),
        ], "repeats count, the echo folds into the move, two moves stay two, another minute is its own");
        assert!(what(&log[0], 3).contains("3 times"));
        /* an override's act is worded from its changes, as the feed does */
        let over = |changes: Value| {
            let v = serde_json::json!({ "ts": "2026-10-28T21:20:00-08:00", "verb": "override", "kind": "override", "id": "#3", "changes": changes });
            what(&entry_from(&v).unwrap(), 1)
        };
        assert!(over(serde_json::json!({ "decided": [null, "allow"] })).contains("allowed"));
        assert!(over(serde_json::json!({ "asked": [null, "K-7"] })).contains("asked"));
        assert!(!over(serde_json::json!({ "decided": [null, "keep"] })).contains("override override"));
        /* a join reads in words, naming the PC whose code it used */
        let join = serde_json::json!({ "ts": "2026-10-30T09:00:00-08:00", "verb": "join", "kind": "device", "id": "pc-two",
            "name": "pc-two", "changes": { "device": [null, "pc-two"], "mintedBy": [null, "home-pc"] } });
        let joined = what(&entry_from(&join).unwrap(), 1);
        assert!(joined.contains("joined") && joined.contains("home-pc") && !joined.contains("device join "), "{joined}");
        /* a profile's rows in words, its name once; the feed words them the same */
        let line = |verb: &str, id: &str, name: &str, changes: Value, n: u32| {
            let v = serde_json::json!({ "ts": "2026-10-29T10:06:00-08:00", "verb": verb, "kind": if verb == "edit" || verb == "run" { "task" } else { "profile" },
                "id": id, "key": id, "name": name, "changes": changes, "at": format!("2026-10#{n}") });
            entry_from(&v).unwrap()
        };
        let define = line("profile-define", "look5-marks", "look5-marks", serde_json::json!({}), 1);
        let add = line("profile-add", "TR-4", "look5-marks", serde_json::json!({ "profile": "look5-marks" }), 2);
        for e in [&define, &add] {
            let words = format!("{} {}", title(e), what(e, 1));
            assert!(!words.contains("profile profile") && words.matches("look5-marks").count() == 1, "{words}");
        }
        assert!(title(&add).contains("TR-4"), "an add names the record it went on");
        /* a take, a take-over and a let-go in one minute stay three rows in the hand's words; upkeep's status lines fold in */
        let mut hands = Vec::new();
        merge(&mut hands, vec![
            line("edit", "T-81", "", serde_json::json!({ "status": ["in_progress", "open"] }), 16),
            line("run", "T-81", "", serde_json::json!({ "run": [9, null], "worker": ["session", null], "how": [null, "handed_on"] }), 15),
            /* the take-over's two run lines, the new run's open and the old one's end, are one row */
            line("run", "T-81", "", serde_json::json!({ "run": [null, 9], "worker": [null, "session"] }), 14),
            line("run", "T-81", "", serde_json::json!({ "run": [8, null], "worker": ["session", null], "how": [null, "taken_over"], "session": ["s1", null] }), 13),
            line("edit", "T-81", "", serde_json::json!({ "status": ["open", "in_progress"] }), 12),
            line("run", "T-81", "", serde_json::json!({ "run": [null, 8], "worker": [null, "session"] }), 11),
        ], &HashMap::new(), 100);
        let acts: Vec<String> = rows(&hands, "", "2026-10-29").iter()
            .filter_map(|r| if let Row::Line(n, c) = r { Some(format!("{} x{c}", act(&hands[*n]))) } else { None })
            .collect();
        assert_eq!(acts.len(), 3, "{acts:?}");
        for (row, word) in acts.iter().zip(["let go", "taken over", "taken in hand"]) {
            assert!(row.contains(word) && !row.contains("now") && row.ends_with("x1"), "{acts:?}");
        }
    }

    #[test]
    fn the_filter_matches_project_workstream_and_kind_words() {
        let held = sample();
        let ids = |f: &str| rows(&held, f, "2026-10-21").iter()
            .filter_map(|r| if let Row::Line(n, _) = r { Some(held[*n].id.clone()) } else { None })
            .collect::<Vec<_>>();
        assert_eq!(ids("harbor"), vec!["T-1"]);
        assert_eq!(ids("The Board"), vec!["Q508", "TH-4"], "by the workstream's name");
        assert_eq!(ids("track tidewatch"), vec!["TH-4"], "every word must match; a thread's old line reads track");
        assert!(ids("nothing-like-this").is_empty());
    }

    #[test]
    fn the_layout_clamps_its_scroll_and_the_window_hears_each_part() {
        let held = sample();
        let r = rows(&held, "", "2026-10-21");
        let l = layout(&r, 520, 250, 10_000, 96, true);
        assert_eq!(l.total, 3 * DAY_H + 3 * ROW_H);
        assert_eq!(l.scroll, l.total - (l.bottom - l.top));
        assert!(l.above && !l.below, "the line comes from above and ends with the last event");
        let at = |n: usize| l.items.iter().find(|(i, _)| *i == n).map(|(_, r)| *r).unwrap();
        assert_eq!(at(5).b, l.bottom, "the end of the list is there to read");
        assert_eq!(hit(&l, &r, 90, at(5).t + 2), Some(Hit::Line(2)));
        assert_eq!(hit(&l, &r, 90, at(4).b - 2), None, "a day heading opens nothing");
        assert_eq!(hit(&l, &r, 90, l.bottom + 2), None, "nor does the outline");
        assert_eq!(hit(&l, &r, 60, 20), Some(Hit::Head));
        let c = l.close;
        assert_eq!(hit(&l, &r, (c.l + c.r) / 2, (c.t + c.b) / 2), Some(Hit::Close));
        assert!(c.r - c.l >= 24 && c.r <= 520);
        let e = edit_rect(520, 96);
        assert!(e.t > c.b - 6 && e.b < l.top, "the filter stands under the close button and over the list");
        let start = layout(&r, 1040, 500, 0, 192, true);
        assert!(!start.above && start.below);
        assert_eq!((start.top, start.items[0].1.t), (l.top * 2, l.top * 2));
    }

    #[test]
    fn an_event_wears_the_sign_of_what_happened() {
        let of = |kind: &str, verb: &str, status: &str| sign(&Entry { kind: kind.into(), verb: verb.into(), status: status.into(), ..Entry::default() });
        assert_eq!(of("question", "create", ""), Sign::Asked);
        assert_eq!(of("question", "answer", "answered"), Sign::Settled);
        assert_eq!(of("task", "edit", "done"), Sign::Settled);
        assert_eq!(of("task", "edit", "blocked"), Sign::Waits);
        assert_eq!(of("track", "handoff", ""), Sign::Handoff);
        assert_eq!(of("task", "create", ""), Sign::Other);
        assert_eq!(of("task", "note", ""), Sign::Other);
    }
}
