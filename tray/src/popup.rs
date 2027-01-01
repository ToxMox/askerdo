/* The popup's model, layout and drawing: each alert a speech bubble in the
 * shape of AskerDo's mark, its corner saying the state, with what happened, the names it
 * is about and its presses. Blockers do not auto-hide; the rest stack in a queue.
 *
 * It fills scene.rs's drawing list and names no system call, so every system draws
 * the one popup, and examples/popup_preview.rs renders it offscreen. The window and
 * its clicks live beside each system's painter.
 */
use std::time::{Duration, Instant, SystemTime};

use crate::scene::{Align, Fill, Measure, Op, Scene, Shape, Style, scale_of, wrap};
pub use crate::scene::Rect;

/* three cards on screen at most; the rest wait behind a "+N more" pill */
pub const MAX_VISIBLE: usize = 3;
/* a burst past this drops its oldest non-blocking alert rather than growing */
pub const QUEUE_MAX: usize = 20;
/* a non-blocking card leaves on its own this long after it was first drawn */
pub const AUTO_HIDE: Duration = Duration::from_secs(8);
pub const FILES_MAX: usize = 5;

/* logical pixels at 96 dpi, scaled at layout time */
pub const WIDTH: i32 = 372;
/* from one body to the next, which holds the tail and the air under it */
const GAP: i32 = 27;
const TAIL_X: i32 = 24;
const TAIL_W: i32 = 30;
const TAIL_H: i32 = 19;
/* the outline: its width, a blocker's, the reach of its round corners */
const LINE: i32 = 6;
const LINE_BIG: i32 = 7;
const ROUND: i32 = 24;
/* the filled corner: the reach of its disc, a blocker's, and how far in its middle lies from
   both edges; then its sign's middle from them, a blocker's: that of the largest circle the
   corner holds */
pub const FILL: i32 = 43;
const FILL_BIG: i32 = 50;
const IN: i32 = 4;
const SIGN: f32 = 21.5;
const SIGN_BIG: f32 = 24.0;
const TEXT_X: i32 = 23;
const TEXT_R: i32 = WIDTH - 23;
const PAD_T: i32 = 16;
const LABEL_H: i32 = 17;
const LINE_H: i32 = 18;
const PILL_H: i32 = 32;
const PILL_PAD: i32 = 15;
const PILL_GAP: i32 = 8;
const PAD_B: i32 = 18;
const MORE_H: i32 = 30;
/* a title's size and its line's height, and a blocker's */
const TITLE: (Style, i32) = (Style::new(15, 600), 21);
const TITLE_BIG: (Style, i32) = (Style::new(19, 600), 25);
const SMALL: Style = Style::new(12, 400);
const PICK: Style = Style::new(13, 400);
const PICK_NAME: Style = Style::new(13, 600);
const PILL: Style = Style::new(13, 600);
/* who asks, above the title of a card that was handed names, and a blocker's */
const LEAD: (Style, i32) = (Style::new(14, 700), 20);
const LEAD_BIG: (Style, i32) = (Style::new(16, 700), 22);
const STRONG: Style = Style::new(12, 600);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Question,
    Blocker,
    Answer,
    Track,
    Handoff,
    Done,
    Dropped,
    Closed,
    Depth,
    Info,
    NeedsYou,
}

impl Kind {
    /* lib/notify.mjs ALERT_KINDS, kept equal by hand; "thread" is the senders'
       old word for a track, read until they send "track" */
    pub fn parse(s: &str) -> Option<Kind> {
        Some(match s {
            "question" => Kind::Question,
            "blocker" => Kind::Blocker,
            "answer" => Kind::Answer,
            "track" | "thread" => Kind::Track,
            "handoff" => Kind::Handoff,
            "done" => Kind::Done,
            "dropped" => Kind::Dropped,
            "closed" => Kind::Closed,
            "depth" => Kind::Depth,
            "info" => Kind::Info,
            "needs-you" => Kind::NeedsYou,
            _ => return None,
        })
    }

    /* the icon package's own colours (assets/icons/README.md), dark then light;
       Done and Closed read finished in a clean green, 5 to 1 on the light card */
    pub fn colour(self, light: bool) -> u32 {
        let (dark, lit) = match self {
            /* a session waiting wears the waiting marker's sky blue, as a question does */
            Kind::Question | Kind::Info | Kind::NeedsYou => (0x39C9FF, 0x008AC7),
            Kind::Blocker | Kind::Depth => (0xFFB300, 0xE68A00),
            Kind::Answer | Kind::Track => (0x9B91FF, 0x7856CB),
            Kind::Handoff => (0xFF62C4, 0xCE238E),
            Kind::Done | Kind::Closed => (0x86EFAC, 0x15803D),
            Kind::Dropped => (0xA8B3CB, 0x5A6178),
        };
        if light { lit } else { dark }
    }

    /* the label line's words: what kind of news this is, before any detail */
    pub fn label(self) -> &'static str {
        match self {
            Kind::Question => "Question",
            Kind::Blocker => "Stopped until you answer",
            Kind::Answer => "Answer",
            Kind::Track => "Track waiting",
            Kind::Handoff => "Handoff written",
            Kind::Done => "Finished",
            Kind::Dropped => "Dropped",
            Kind::Closed => "Closed",
            Kind::Depth => "Depth mark reached",
            Kind::Info => "Notice",
            Kind::NeedsYou => "Waiting on you",
        }
    }

    /* the one obvious action's words, for a card that names a record */
    pub fn verb(self) -> &'static str {
        match self {
            Kind::Question | Kind::Blocker => "Answer",
            Kind::Track | Kind::Handoff | Kind::NeedsYou => "Open track",
            _ => "Open card",
        }
    }
}

/* The sign in a bubble's filled corner. */
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mark {
    /* work stands still until it is answered */
    Stop,
    /* someone is asked */
    Ask,
    Check,
    /* the close button, under the pointer */
    Cross,
}

/* none for news alone, whose corner is as the others are */
fn mark(a: &Alert) -> Option<Mark> {
    match a.kind {
        _ if a.blocking => Some(Mark::Stop),
        Kind::Question | Kind::Blocker | Kind::Track | Kind::NeedsYou => Some(Mark::Ask),
        Kind::Done | Kind::Closed | Kind::Answer => Some(Mark::Check),
        Kind::Handoff | Kind::Dropped | Kind::Depth | Kind::Info => None,
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct File {
    pub id: String,
    pub index: u32,
    pub name: String,
}

/* Who an alert is from, in the names of the frame's `whereNames`; each may be empty. */
#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct Who {
    pub thread: String,
    /* the track's number, then its name */
    pub track_id: String,
    pub track: String,
    pub project: String,
    /* "T3" or "Claude", and the PC the thread runs on */
    pub app: String,
    pub pc: String,
    /* what woke a snoozed question */
    pub woken: String,
}

impl Who {
    fn full_track(&self) -> String {
        joined(&[&self.track_id, &self.track], " ")
    }

    /* the card's first line: the thread, else the track, else the project; empty draws the
       card without names */
    pub fn lead(&self) -> String {
        [self.thread.clone(), self.full_track(), self.project.clone()].into_iter().find(|s| !s.is_empty()).unwrap_or_default()
    }

    /* the track's own line, where the track does not lead */
    fn has_track_line(&self) -> bool {
        !self.thread.is_empty() && !self.full_track().is_empty()
    }

    /* the project, where it does not lead, then the app and its PC */
    fn from(&self) -> (&str, String) {
        let leads = self.thread.is_empty() && self.full_track().is_empty();
        (if leads { "" } else { &self.project }, joined(&[&self.app, &self.pc], " on "))
    }
}

fn joined(parts: &[&str], with: &str) -> String {
    parts.iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join(with)
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Alert {
    pub kind: Kind,
    pub title: String,
    pub who: Who,
    /* the context line of a card without names: the sender's line, else its `where` */
    pub place: String,
    /* a question's recommended option, by name; empty for none */
    pub pick: String,
    /* when the alert reached the tray, for the label line's age: by the wall clock, since a
       Mac's Instant stands still while it sleeps */
    pub arrived: SystemTime,
    pub blocking: bool,
    /* a URL under the board root, or empty for the board itself */
    pub card: String,
    pub t3: bool,
    /* the local T3 chat's title, drawn only on a T3 card; empty for none */
    pub t3_title: String,
    /* the link that opens the thread a card without a question is about, where this PC
       runs it; empty for none */
    pub chat: String,
    /* the question the card is about, empty for none: a retract names it */
    pub question: String,
    /* the thread's wait the card is about, empty for none: a retract names it */
    pub wait: String,
    pub files: Vec<File>,
    pub sound: String,
}

struct Item {
    key: u64,
    alert: Alert,
    shown: Option<Instant>,
}

#[derive(Default)]
pub struct Stack {
    items: Vec<Item>,
    next: u64,
    hover: bool,
}

impl Stack {
    /* A repeat of the same kind for the same card replaces the older one, so a
       chatty sender is one card. Returns what the cap pushed out. */
    pub fn push(&mut self, alert: Alert) -> Vec<Alert> {
        if !alert.card.is_empty()
            && let Some(at) = self
                .items
                .iter()
                .position(|i| i.alert.kind == alert.kind && i.alert.card == alert.card)
        {
            self.items.remove(at);
        }
        self.next += 1;
        self.items.push(Item {
            key: self.next,
            alert,
            shown: None,
        });
        let mut out = Vec::new();
        while self.items.len() > QUEUE_MAX {
            let at = self.items.iter().position(|i| !i.alert.blocking).unwrap_or(0);
            out.push(self.items.remove(at).alert);
        }
        out
    }

    /* Blockers claim the slots first, newest first, then everything else; drawn
       in arrival order, so the newest sits nearest the tray. */
    pub fn visible(&self) -> Vec<(u64, &Alert)> {
        let mut pick: Vec<usize> = Vec::new();
        for want in [true, false] {
            for (n, item) in self.items.iter().enumerate().rev() {
                if pick.len() == MAX_VISIBLE {
                    break;
                }
                if item.alert.blocking == want {
                    pick.push(n);
                }
            }
        }
        pick.sort_unstable();
        pick.iter()
            .map(|&n| (self.items[n].key, &self.items[n].alert))
            .collect()
    }

    pub fn hidden(&self) -> usize {
        self.items.len().saturating_sub(MAX_VISIBLE)
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn get(&self, key: u64) -> Option<&Alert> {
        self.items.iter().find(|i| i.key == key).map(|i| &i.alert)
    }

    pub fn dismiss(&mut self, key: u64) -> Option<Alert> {
        let at = self.items.iter().position(|i| i.key == key)?;
        Some(self.items.remove(at).alert)
    }

    /* A question settled elsewhere, or a wait that ended, takes every card about it,
       blockers too; returns how many left. */
    pub fn retract(&mut self, about: &str) -> usize {
        let before = self.items.len();
        if !about.is_empty() {
            self.items.retain(|i| i.alert.question != about && i.alert.wait != about);
        }
        before - self.items.len()
    }

    /* the clock of a card starts when it is first drawn, not when it queued;
       the tests' shorthand for marking every visible card */
    #[cfg(test)]
    pub fn mark_shown(&mut self, now: Instant) {
        let keys: Vec<u64> = self.visible().iter().map(|(k, _)| *k).collect();
        self.mark_drawn(&keys, now);
    }

    /* the layout may draw fewer than visible() on a short screen, so the
       window marks the cards it laid out */
    pub fn mark_drawn(&mut self, keys: &[u64], now: Instant) {
        for item in self.items.iter_mut() {
            if item.shown.is_none() && keys.contains(&item.key) {
                item.shown = Some(now);
            }
        }
    }

    /* Hovering holds every card, and leaving gives the drawn ones their full
       time again, so a card is never pulled from under the pointer. */
    pub fn set_hover(&mut self, on: bool, now: Instant) {
        if self.hover && !on {
            for item in self.items.iter_mut() {
                if item.shown.is_some() {
                    item.shown = Some(now);
                }
            }
        }
        self.hover = on;
    }

    /* drops the drawn non-blocking cards whose time is up; true when any went */
    pub fn expire(&mut self, now: Instant) -> bool {
        if self.hover {
            return false;
        }
        let before = self.items.len();
        self.items.retain(|i| {
            i.alert.blocking || !matches!(i.shown, Some(at) if now.duration_since(at) >= AUTO_HIDE)
        });
        self.items.len() != before
    }

    /* a timer is wanted only while a drawn card can still leave on its own */
    pub fn needs_timer(&self) -> bool {
        self.visible().iter().any(|(_, a)| !a.blocking)
    }
}

/* ---- layout and hit test ------------------------------------------------ */

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct CardBox {
    pub key: u64,
    /* the body with its outline; the tail hangs below it */
    pub card: Rect,
    pub tail: Rect,
    /* who asks, the track, and the project, app and PC with the age: a card with names */
    pub lead: Option<Rect>,
    pub track: Option<Rect>,
    pub from: Option<Rect>,
    /* the kind of news: under the title on a card with names, else the first line */
    pub label: Rect,
    /* what happened, line by line */
    pub title: Vec<(Rect, String)>,
    pub names: Option<Rect>,
    pub pick: Option<Rect>,
    /* the presses drawn as pills; none where the whole bubble is the one press */
    pub action: Option<Rect>,
    pub board: Option<Rect>,
    pub files: Option<Rect>,
    /* the corner, which closes the card */
    pub close: Rect,
}

impl CardBox {
    fn down(&mut self, by: i32) {
        let lines = self.title.iter_mut().map(|(r, _)| r);
        let rows = [&mut self.lead, &mut self.track, &mut self.from, &mut self.names, &mut self.pick, &mut self.action, &mut self.board, &mut self.files].into_iter().flatten();
        for r in [&mut self.card, &mut self.tail, &mut self.label, &mut self.close].into_iter().chain(lines).chain(rows) {
            r.t += by;
            r.b += by;
        }
    }
}

#[derive(Clone, PartialEq, Debug, Default)]
pub struct Layout {
    pub width: i32,
    pub height: i32,
    pub cards: Vec<CardBox>,
    pub more: Option<Rect>,
    /* the cards queued but not drawn, the "+N more" count */
    pub hidden: usize,
    pub scale: f32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Hit {
    Close(u64),
    Action(u64),
    Board(u64),
    Files(u64),
    Body(u64),
    More,
}

/* the desktop app's toast zone over its window's bottom edge, logical pixels: the
   tallest toast measured, three lines, has its top 131 and 132 above the window's
   bottom (at full scale and at half); the rest is rounding */
pub const APP_TOAST_ZONE: i32 = 136;

/* One top-level window of the desktop app (its exe and Electron's class). */
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct AppWin {
    pub rect: Rect,
    /* visible, and not cloaked onto another virtual desktop */
    pub shown: bool,
    pub minimized: bool,
    pub foreground: bool,
}

fn rect_words(r: &Rect) -> String {
    format!("{},{} {}x{}", r.l, r.t, r.r - r.l, r.b - r.t)
}

/* The stack's bottom right, device pixels, and why, for the journal: the work
   area's corner less the gap, or, while the largest shown and not minimized app
   window over that corner, foreground or not, lifts it above its toast zone. */
pub fn corner(work: Rect, gap: i32, wins: &[AppWin], zone: i32) -> (i32, i32, String) {
    let (x, y) = (work.r - gap, work.b - gap);
    let area = |w: &&AppWin| (w.rect.r - w.rect.l) as i64 * (w.rect.b - w.rect.t) as i64;
    let open = || wins.iter().filter(|w| w.shown && !w.minimized);
    if let Some(w) = open().filter(|w| w.rect.has(x - 1, y - 1)).max_by_key(area) {
        let side = if w.foreground { "the foreground" } else { "behind another window" };
        return (x, y.min(w.rect.b - zone - gap), format!("lifted over the app's window {} ({side})", rect_words(&w.rect)));
    }
    let why = match open().max_by_key(area) {
        Some(w) => format!("the app's window {} is off the corner", rect_words(&w.rect)),
        None if wins.iter().any(|w| w.minimized) => "the app is minimized".into(),
        None if wins.is_empty() => "no app window".into(),
        None => "the app's windows are hidden".into(),
    };
    (x, y, why)
}

/* the line of names: a T3 card's chat title, then where the alert is from */
pub fn names_line(a: &Alert) -> String {
    let chat = if a.t3 { a.t3_title.as_str() } else { "" };
    joined(&[chat, &a.place], DOT)
}

/* the line under the title of a card with names: the kind of news, the question's number
   and what woke it */
pub fn state_line(a: &Alert) -> String {
    let woken = if a.who.woken.is_empty() { String::new() } else { format!("woken by {}", a.who.woken) };
    joined(&[a.kind.label(), &a.question, &woken], DOT)
}

/* a title's lines at most: the whole question where the card says who asks */
fn lines_of(a: &Alert) -> usize {
    match (!a.who.lead().is_empty(), a.blocking) {
        (true, true) => 7,
        (true, false) => 5,
        (false, true) => 3,
        (false, false) => 2,
    }
}

/* One card with its top at 0, its title on `most` lines at most. */
fn card_box(key: u64, a: &Alert, most: usize, s: f32, m: &dyn Measure) -> CardBox {
    let px = |n: i32| (n as f32 * s).round() as i32;
    let at = |l: i32, t: i32, r: i32, h: i32| Rect { l: px(l), t: px(t), r: px(r), b: px(t + h) };
    let (style, line_h) = if a.blocking { TITLE_BIG } else { TITLE };
    let reach = if a.blocking { FILL_BIG } else { FILL };
    /* where a line with its top at `y` ends: before the corner, which any bubble can get */
    let end = |y: i32| {
        let up = (reach * reach - (y - IN) * (y - IN)).max(0) as f32;
        TEXT_R.min(WIDTH - IN - up.sqrt() as i32 - 9)
    };
    let named = !a.who.lead().is_empty();
    let mut y = PAD_T;
    let mut head = |there: bool, h: i32| {
        there.then(|| {
            y += h;
            at(TEXT_X, y - h, end(y - h), h)
        })
    };
    let lead = head(named, if a.blocking { LEAD_BIG.1 } else { LEAD.1 });
    let track = head(named && a.who.has_track_line(), LABEL_H);
    let from = head(named, LABEL_H);
    let above = head(!named, LABEL_H);
    y += match (named, a.blocking) {
        (true, true) => 8,
        (true, false) => 5,
        (false, true) => 4,
        (false, false) => 1,
    };
    let mut right = end(y);
    let title = wrap(&a.title, px(right) - px(TEXT_X), px(TEXT_R) - px(TEXT_X), most, &|t: &str| m.width(t, style, s))
        .into_iter()
        .map(|line| {
            let r = at(TEXT_X, y, right, line_h);
            (y, right) = (y + line_h, TEXT_R);
            (r, line)
        })
        .collect();
    y += if a.blocking { 3 } else { 1 };
    let mut row = |there: bool, h: i32| {
        there.then(|| {
            y += h;
            at(TEXT_X, y - h, TEXT_R, h)
        })
    };
    let below = row(named, LINE_H);
    let names = row(!named && !names_line(a).is_empty(), LINE_H);
    let pick = row(!a.pick.is_empty(), LINE_H + 3);

    let (mut action, mut board, mut files) = (None, None, None);
    if a.blocking || in_t3(a) || !a.files.is_empty() {
        y += 10;
        let mut x = px(TEXT_X);
        /* the last one gives way when the row is full: a file's name */
        let mut pill = |label: &str| {
            let r = Rect { l: x, t: px(y), r: (x + m.width(label, PILL, s) + 2 * px(PILL_PAD)).min(px(TEXT_R)), b: px(y + PILL_H) };
            x = r.r + px(PILL_GAP);
            Some(r)
        };
        action = pill(action_label(a));
        if in_t3(a) {
            board = pill("Board");
        }
        if !a.files.is_empty() {
            files = pill(&files_label(a));
        }
        y += PILL_H + 2;
    }
    y += PAD_B;
    let card = at(0, 0, WIDTH, y);
    CardBox {
        key,
        card,
        tail: at(TAIL_X, y, TAIL_X + TAIL_W, TAIL_H),
        lead,
        track,
        from,
        label: above.or(below).unwrap_or_default(),
        title,
        names,
        pick,
        action,
        board,
        files,
        close: corner_of(card, reach, s),
    }
}

/* `max_h` is the room on screen, 0 for none. A stack taller than the room leaves its oldest
   non-blocking cards to the "+N more" pill, and a last card taller than it cuts its title. */
pub fn layout(view: &[(u64, &Alert)], hidden: usize, dpi: u32, max_h: i32, m: &dyn Measure) -> Layout {
    let s = scale_of(dpi);
    let px = |n: i32| (n as f32 * s).round() as i32;
    let mut keep: Vec<(&Alert, CardBox)> = view.iter().map(|(k, a)| (*a, card_box(*k, a, lines_of(a), s, m))).collect();
    let mut hidden = hidden;
    /* under the last body: its tail, or beside that the pill */
    let foot = |hidden: usize| if hidden > 0 { px(GAP - TAIL_H + MORE_H) } else { px(TAIL_H) };
    let total = |keep: &[(&Alert, CardBox)], hidden: usize| -> i32 {
        keep.iter().map(|(_, c)| c.card.b + px(GAP)).sum::<i32>() - px(GAP) + foot(hidden)
    };
    while max_h > 0 && keep.len() > 1 && total(&keep, hidden) > max_h {
        let at = keep.iter().position(|(a, _)| !a.blocking).unwrap_or(0);
        keep.remove(at);
        hidden += 1;
    }
    if let [(a, c)] = keep.as_mut_slice() {
        for most in (1..lines_of(a)).rev() {
            if max_h > 0 && c.card.b + foot(hidden) > max_h {
                *c = card_box(c.key, a, most, s, m);
            }
        }
    }

    let mut y = 0;
    let mut cards = Vec::new();
    for (_, mut c) in keep {
        c.down(y);
        y = c.card.b + px(GAP);
        cards.push(c);
    }
    let last = y - px(GAP);
    let more = (hidden > 0).then(|| {
        let t = last + px(GAP - TAIL_H);
        Rect { l: px(WIDTH) - m.width(&more_label(hidden), PILL, s) - 2 * px(PILL_PAD), t, r: px(WIDTH), b: t + px(MORE_H) }
    });
    Layout { width: px(WIDTH), height: last + foot(hidden), cards, more, hidden, scale: s }
}

pub fn hit(l: &Layout, x: i32, y: i32) -> Option<Hit> {
    if let Some(m) = l.more
        && m.has(x, y)
    {
        return Some(Hit::More);
    }
    for c in &l.cards {
        let over = |r: Option<Rect>| r.is_some_and(|r| r.has(x, y));
        if in_corner(c.close, l.scale, x, y) {
            return Some(Hit::Close(c.key));
        }
        if !c.card.has(x, y) && !c.tail.has(x, y) {
            continue;
        }
        return Some(if over(c.board) {
            Hit::Board(c.key)
        } else if over(c.files) {
            Hit::Files(c.key)
        } else if over(c.action) {
            Hit::Action(c.key)
        } else {
            Hit::Body(c.key)
        });
    }
    None
}

/* ---- the words ---------------------------------------------------------- */

/* the age beside the label, from when the alert reached the tray */
pub fn age_label(age: Duration) -> String {
    let m = age.as_secs() / 60;
    match m {
        0 => "now".to_string(),
        1..=59 => format!("{m} min"),
        60..=1439 => format!("{} hr", m / 60),
        1440..=2879 => "1 day".to_string(),
        _ => format!("{} days", m / 1440),
    }
}

/* a card's age in words, the only text on it that changes: the windows' timers compare it */
pub fn age(a: &Alert, now: SystemTime) -> String {
    age_label(now.duration_since(a.arrived).unwrap_or_default())
}

/* the first line of a card without names */
pub fn label_line(a: &Alert, now: SystemTime) -> String {
    format!("{}   {}", a.kind.label(), age(a, now))
}

pub const DOT: &str = " \u{00B7} ";
const PICK_HEAD: &str = "Suggested: ";

/* a card whose click opens T3, so the board gets a press of its own */
fn in_t3(a: &Alert) -> bool {
    a.t3 || !a.chat.is_empty()
}

pub fn action_label(a: &Alert) -> &'static str {
    if a.t3 { return "Answer in T3"; }
    if !a.chat.is_empty() { return "Open in T3"; }
    if a.card.is_empty() { "Open board" } else { a.kind.verb() }
}

/* One file is named; more are counted, and the click lists them. */
pub fn files_label(a: &Alert) -> String {
    match a.files.len() {
        0 => String::new(),
        1 => a.files[0].name.clone(),
        n => format!("{n} files"),
    }
}

pub fn more_label(hidden: usize) -> String {
    format!("+{hidden} more")
}

/* ---- drawing ------------------------------------------------------------ */

pub struct Palette {
    pub back: u32,
    pub hover: u32,
    /* an outlined pill's own line */
    pub edge: u32,
    pub text: u32,
    pub muted: u32,
}

/* the icon package's preview panels, dark; a plain light twin */
pub fn palette(light: bool) -> Palette {
    if light {
        Palette { back: 0xFFFFFF, hover: 0xF3F1F8, edge: 0xC6C1D6, text: 0x131321, muted: 0x5A6178 }
    } else {
        Palette { back: 0x202031, hover: 0x2A2A40, edge: 0x4A5070, text: 0xFAF6FF, muted: 0xA8B3CB }
    }
}

fn light_of(c: u32) -> f32 {
    let part = |shift: u32| (((c >> shift) & 0xFF) as f32 / 255.0).powf(2.2);
    0.2126 * part(16) + 0.7152 * part(8) + 0.0722 * part(0)
}

/* words on a filled shape: dark or white, whichever stands out more */
pub fn ink(on: u32) -> u32 {
    if (light_of(on) + 0.05).powi(2) > 1.05 * 0.0572 { 0x131321 } else { 0xFFFFFF }
}

/* who asks: the kind's own colour where it reads as text on the card (4.5 to 1), else the text's */
pub fn lead_ink(own: u32, p: &Palette) -> u32 {
    let (a, b) = (light_of(own) + 0.05, light_of(p.back) + 0.05);
    if a.max(b) / a.min(b) >= 4.5 { own } else { p.text }
}

/* a sign in a filled corner: dark, or in light mode white wherever that is 3 to 1 */
pub fn sign_ink(on: u32, light: bool) -> u32 {
    if light && 1.05 / (light_of(on) + 0.05) >= 3.0 { 0xFFFFFF } else { ink(on) }
}

/* a filled corner under the pointer: a shade further from its sign */
pub fn shade(c: u32, light: bool) -> u32 {
    let away = if sign_ink(c, light) == 0xFFFFFF { 0x131321 } else { 0xFFFFFF };
    let part = |shift: u32| {
        let of = |c: u32| ((c >> shift) & 0xFF) as f32;
        ((of(c) + (of(away) - of(c)) * 0.28).round() as u32) << shift
    };
    part(16) | part(8) | part(0)
}

/* the mark's own check, a line of 6 in a drawing 17.6 wide; its middle at `at` */
pub fn check(at: (f32, f32), k: f32) -> Shape {
    Shape::read("M-8.8,-.1l6.2,6.2,11.4-12", k, at)
}

fn cross(at: (f32, f32), k: f32) -> Shape {
    Shape::read("M-1-1L1 1M1-1L-1 1", k, at)
}

/* The middle of a rounded body's outline, `line` wide inside `r`; the body is what it holds.
   A `tail` hangs at the bottom left. */
pub fn bubble(r: Rect, line: f32, k: f32, tail: bool) -> Shape {
    let i = line / 2.0;
    let (l, t, r, b) = (r.l as f32 + i, r.t as f32 + i, r.r as f32 - i, r.b as f32 - i);
    let c = ROUND as f32 * k;
    let mut s = Shape::from((r - c, t)).round((l + c, t), (l, t), (l, t + c)).round((l, b - c), (l, b), (l + c, b));
    if tail {
        s = s.to((l + c, b + TAIL_H as f32 * k)).to((l + c + TAIL_W as f32 * k, b));
    }
    s.round((r - c, b), (r, b), (r, b - c)).round((r, t + c), (r, t), (r - c, t)).close()
}

/* The filled corner's square in a body, and whether a point is on its disc: the press. */
pub fn corner_of(r: Rect, reach: i32, k: f32) -> Rect {
    let side = ((reach + IN) as f32 * k).round() as i32;
    Rect { l: r.r - side, b: r.t + side, ..r }
}

pub fn in_corner(c: Rect, k: f32, x: i32, y: i32) -> bool {
    let i = IN as f32 * k;
    let far = (x as f32 + 0.5 - (c.r as f32 - i)).hypot(y as f32 + 0.5 - (c.t as f32 + i));
    c.has(x, y) && far <= (c.r - c.l) as f32 - i
}

/* The filled corner itself: as far out as the middle of the outline, which is drawn over it,
   so that the two are one piece. With no outline (`line` 0) it is square. */
pub fn corner_fill(c: Rect, line: f32, k: f32) -> Shape {
    let (i, d) = (line / 2.0, IN as f32 * k);
    let (r, t, reach) = (c.r as f32 - i, c.t as f32 + i, (c.r - c.l) as f32 - d);
    let side = (reach * reach - (d - i) * (d - i)).sqrt();
    let top = (c.r as f32 - d - side, t);
    let s = Shape::from(top);
    let turn = if line > 0.0 { ROUND as f32 * k } else { 0.0 };
    s.round((r - turn, t), (r, t), (r, t + turn)).to((r, c.t as f32 + d + side)).arc(reach, top).close()
}

/* the sign in the corner `c`, drawn along with round ends; each one's own middle, its line's
   width counted, is its zero point */
pub fn corner_sign(s: &mut Scene, c: Rect, mark: Mark, big: bool, ink: u32) {
    let d = if big { SIGN_BIG } else { SIGN } * s.scale;
    let at = (c.r as f32 - d, c.t as f32 + d);
    let k = 1.15 * s.scale;
    let mut dot = |y: f32, r: f32| s.shape(Shape::circle((at.0, at.1 + y * k), r * k), ink);
    let (shape, width) = match mark {
        Mark::Stop => {
            dot(7.6, 2.6);
            (Shape::read("M0-7.8V1.4", k, at), 4.6)
        }
        Mark::Ask => {
            dot(6.9, 2.1);
            (Shape::read("M-3.9-3.3A3.9 3.9 0 1 1 1.7 .2C.5 .8 0 1.3 0 2.3", k, at), 3.4)
        }
        Mark::Check => (check(at, 0.8 * k), 4.4),
        Mark::Cross => (cross(at, 5.0 * k), 3.6),
    };
    s.line(shape, width * k, ink);
}

/* one press: filled in `full`, or outlined; under the pointer its line takes the words' colour */
fn pill(s: &mut Scene, r: Rect, label: &str, full: Option<u32>, hot: bool, p: &Palette) {
    let k = s.scale;
    let line = if hot { p.text } else { full.unwrap_or(p.edge) };
    let radius = (r.b - r.t) as f32 / 2.0;
    s.ops.push(Op::Box { rect: r, radius, fill: full.map(Fill::from), border: Some(((2.5 * k).round(), line.into())) });
    let pad = (10.0 * k).round() as i32;
    s.text(label, Rect { l: r.l + pad, r: r.r - pad, ..r }, PILL, full.map_or(p.text, ink), Align::Center);
}

/* The project, then the app on its PC, then the age. A name too long for the line is cut
   itself, so that the PC and the age always show. */
fn from_line(s: &mut Scene, r: Rect, who: &Who, age: &str, color: u32, m: &dyn Measure) {
    let (project, on) = who.from();
    let (a, b) = (project.to_string(), if project.is_empty() || on.is_empty() { on } else { format!("{DOT}{on}") });
    let last = if a.is_empty() && b.is_empty() { age.to_string() } else { format!("{DOT}{age}") };
    let wide = |t: &str| if t.is_empty() { 0 } else { m.width(t, SMALL, s.scale) };
    let room = (r.r - r.l - wide(&last)).max(0);
    let (wa, wb) = (wide(&a), wide(&b));
    let ends = if wa + wb <= room { (wa, wb) } else if wb <= room / 2 { (room - wb, wb) } else { (wa.min(room / 2), room - wa.min(room / 2)) };
    let mut l = r.l;
    for (text, width) in [(a, ends.0), (b, ends.1), (last, r.r)] {
        let end = (l + width).min(r.r);
        if !text.is_empty() {
            s.text(&text, Rect { l, r: end, ..r }, SMALL, color, Align::Left);
        }
        l = end;
    }
}

/* The whole stack at the layout's own scale, see-through between the bubbles. `hot` is what
   the pointer is over: its bubble is lifted a shade and its corner is the close button. `now` dates
   the label line's age. */
pub fn draw(view: &[(u64, &Alert)], l: &Layout, light: bool, hot: Option<Hit>, now: SystemTime, m: &dyn Measure) -> Scene {
    let p = palette(light);
    let k = l.scale;
    let on = |h: Hit| hot == Some(h);
    let mut s = Scene::new(l.width, l.height, k, None);
    for cb in &l.cards {
        let Some((_, a)) = view.iter().find(|(key, _)| *key == cb.key) else {
            continue;
        };
        let over = matches!(hot, Some(Hit::Body(n) | Hit::Action(n) | Hit::Board(n) | Hit::Files(n) | Hit::Close(n)) if n == cb.key);
        let own = a.kind.colour(light);
        /* the corner and its outline are one piece under the pointer too */
        let tint = if on(Hit::Close(cb.key)) { shade(own, light) } else { own };
        let line = (if a.blocking { LINE_BIG } else { LINE } as f32 * k).round();
        let body = bubble(cb.card, line, k, true);
        s.shape(body.clone(), if over { p.hover } else { p.back });
        let mark = if over { Some(Mark::Cross) } else { mark(a) };
        if mark.is_some() {
            s.shape(corner_fill(cb.close, line, k), tint);
        }
        s.line(body, line, tint);
        if let Some(mark) = mark {
            corner_sign(&mut s, cb.close, mark, a.blocking, sign_ink(own, light));
        }
        if let Some(r) = cb.lead {
            let style = if a.blocking { LEAD_BIG.0 } else { LEAD.0 };
            s.text(&a.who.lead(), r, style, lead_ink(own, &p), Align::Left);
        }
        if let Some(r) = cb.track {
            let gap = if a.who.track_id.is_empty() { "" } else { " " };
            s.runs(&[(&a.who.track_id, STRONG, p.text), (gap, SMALL, p.muted), (&a.who.track, SMALL, p.muted)], r, m);
        }
        if let Some(r) = cb.from {
            from_line(&mut s, r, &a.who, &age(a, now), p.muted, m);
        }
        let label = if cb.lead.is_some() { state_line(a) } else { label_line(a, now) };
        s.text(&label, cb.label, SMALL, p.muted, Align::Left);
        let title = if a.blocking { TITLE_BIG.0 } else { TITLE.0 };
        for (r, words) in &cb.title {
            s.text(words, *r, title, p.text, Align::Left);
        }
        if let Some(r) = cb.names {
            s.text(&names_line(a), r, SMALL, p.muted, Align::Left);
        }
        if let Some(r) = cb.pick {
            s.runs(&[(PICK_HEAD, PICK, p.text), (&a.pick, PICK_NAME, p.text)], r, m);
        }
        if let Some(r) = cb.action {
            pill(&mut s, r, action_label(a), Some(own), on(Hit::Action(cb.key)) || on(Hit::Body(cb.key)), &p);
        }
        if let Some(r) = cb.board {
            pill(&mut s, r, "Board", None, on(Hit::Board(cb.key)), &p);
        }
        if let Some(r) = cb.files {
            pill(&mut s, r, &files_label(a), None, on(Hit::Files(cb.key)), &p);
        }
    }
    if let Some(r) = l.more {
        let line = if on(Hit::More) { p.text } else { p.muted };
        let back = if on(Hit::More) { p.hover } else { p.back };
        let radius = (r.b - r.t) as f32 / 2.0;
        s.ops.push(Op::Box { rect: r, radius, fill: Some(back.into()), border: Some(((3.0 * k).round(), line.into())) });
        s.text(&more_label(l.hidden), r, PILL, p.text, Align::Center);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alert(kind: Kind, blocking: bool, card: &str) -> Alert {
        Alert {
            kind,
            title: "t".into(),
            who: Who::default(),
            place: String::new(),
            pick: String::new(),
            arrived: SystemTime::now(),
            blocking,
            card: card.into(),
            t3: false,
            t3_title: String::new(),
            chat: String::new(),
            question: String::new(),
            wait: String::new(),
            files: Vec::new(),
            sound: String::new(),
        }
    }

    /* a fixed-pitch stand-in for the system's font: 7 logical pixels a char */
    struct Mono;
    impl Measure for Mono {
        fn width(&self, text: &str, _: Style, scale: f32) -> i32 {
            (text.chars().count() as f32 * 7.0 * scale) as i32
        }
    }

    #[test]
    fn every_kind_the_server_sends_parses_and_nothing_else_does() {
        for k in [
            "question", "blocker", "answer", "track", "thread", "handoff", "done", "dropped",
            "closed", "depth", "info", "needs-you",
        ] {
            let kind = Kind::parse(k).unwrap_or_else(|| panic!("{k}"));
            assert_ne!(kind.colour(false), kind.colour(true), "{k} has a light twin");
        }
        assert_eq!(Kind::parse("thread"), Kind::parse("track"), "the senders' old word reads track");
        assert_eq!(Kind::parse("leg"), None, "auto-continue's kind is gone (T-51)");
        assert_eq!(Kind::parse("Blocker"), None);
        assert_eq!(Kind::parse(""), None);
    }

    #[test]
    fn three_cards_show_and_blockers_claim_the_slots_first() {
        let mut s = Stack::default();
        s.push(alert(Kind::Blocker, true, "b"));
        for n in 0..4 {
            s.push(alert(Kind::Done, false, &format!("d{n}")));
        }
        let v = s.visible();
        assert_eq!(v.len(), MAX_VISIBLE);
        assert!(v[0].1.blocking, "the old blocker is still on screen, drawn first");
        assert_eq!(v[1].1.card, "d2");
        assert_eq!(v[2].1.card, "d3", "the newest sits nearest the tray");
        assert_eq!(s.hidden(), 2);
    }

    #[test]
    fn a_repeat_for_the_same_card_replaces_the_older() {
        let mut s = Stack::default();
        s.push(alert(Kind::Done, false, "x"));
        s.push(alert(Kind::Done, false, "x"));
        s.push(alert(Kind::Answer, false, "x"));
        s.push(alert(Kind::Info, false, ""));
        s.push(alert(Kind::Info, false, ""));
        assert_eq!(s.visible().len() + s.hidden(), 4, "a different kind or no card is its own card");
    }

    #[test]
    fn a_retract_takes_every_card_for_its_question_blockers_too() {
        let about = |kind, blocking, card: &str, q: &str| Alert { question: q.into(), ..alert(kind, blocking, card) };
        let mut s = Stack::default();
        s.push(about(Kind::Blocker, true, "q12", "Q12"));
        s.push(about(Kind::Question, false, "q12b", "Q12"));
        s.push(about(Kind::Question, false, "q13", "Q13"));
        s.push(alert(Kind::Done, false, "d"));
        assert_eq!(s.retract("Q12"), 2);
        let left: Vec<&str> = s.visible().iter().map(|(_, a)| a.card.as_str()).collect();
        assert_eq!(left, ["q13", "d"]);
        assert_eq!(s.retract("Q12"), 0, "a card already gone stays gone");
        assert_eq!(s.retract(""), 0, "a card about no question is never taken");
        s.push(Alert { wait: "t3-1a".into(), ..alert(Kind::NeedsYou, false, "") });
        assert_eq!(s.retract("t3-1a"), 1, "a wait that ended takes its own card");
    }

    #[test]
    fn blockers_never_expire_and_others_do_once_drawn() {
        let t0 = Instant::now();
        let mut s = Stack::default();
        s.push(alert(Kind::Blocker, true, "b"));
        s.push(alert(Kind::Done, false, "d"));
        assert!(!s.expire(t0 + AUTO_HIDE * 2), "nothing drawn, nothing timed");
        s.mark_shown(t0);
        assert!(s.needs_timer());
        assert!(!s.expire(t0 + AUTO_HIDE / 2));
        assert!(s.expire(t0 + AUTO_HIDE));
        assert_eq!(s.visible().len(), 1);
        assert!(s.visible()[0].1.blocking);
        assert!(!s.needs_timer(), "a blocker alone wants no timer");
        assert!(!s.expire(t0 + AUTO_HIDE * 100));
    }

    #[test]
    fn hover_holds_the_cards_and_leaving_restarts_their_time() {
        let t0 = Instant::now();
        let mut s = Stack::default();
        s.push(alert(Kind::Done, false, "d"));
        s.mark_shown(t0);
        s.set_hover(true, t0 + AUTO_HIDE / 2);
        assert!(!s.expire(t0 + AUTO_HIDE * 3));
        let left = t0 + AUTO_HIDE * 3;
        s.set_hover(false, left);
        assert!(!s.expire(left + AUTO_HIDE / 2));
        assert!(s.expire(left + AUTO_HIDE));
    }

    #[test]
    fn a_hidden_card_starts_its_clock_only_when_it_is_drawn() {
        let t0 = Instant::now();
        let mut s = Stack::default();
        for n in 0..4 {
            s.push(alert(Kind::Done, false, &format!("d{n}")));
        }
        s.mark_shown(t0);
        let first = s.visible()[0].0;
        s.dismiss(first);
        let later = t0 + AUTO_HIDE - Duration::from_secs(1);
        s.mark_shown(later);
        assert!(s.expire(t0 + AUTO_HIDE));
        assert_eq!(s.visible().len(), 1, "the card that surfaced late keeps its own time");
        assert_eq!(s.visible()[0].1.card, "d0");
    }

    #[test]
    fn the_cap_drops_the_oldest_card_that_does_not_block() {
        let mut s = Stack::default();
        s.push(alert(Kind::Blocker, true, "b"));
        for n in 0..QUEUE_MAX {
            s.push(alert(Kind::Done, false, &format!("d{n}")));
        }
        assert_eq!(s.visible().len() + s.hidden(), QUEUE_MAX);
        assert!(s.visible().iter().any(|(_, a)| a.blocking));
    }

    fn mid(r: Rect) -> (i32, i32) {
        ((r.l + r.r) / 2, (r.t + r.b) / 2)
    }

    #[test]
    fn the_presses_and_the_corner_hit_and_the_air_between_does_not() {
        let file = File { id: "Q1".into(), index: 0, name: "a.md".into() };
        let a = Alert { t3: true, files: vec![file], ..alert(Kind::Blocker, true, "http://127.0.0.1:1/s/q/Q1") };
        let b = alert(Kind::Done, false, "");
        let view = vec![(1, &a), (2, &b)];
        let l = layout(&view, 1, 96, 0, &Mono);
        let at = |r: Rect| hit(&l, mid(r).0, mid(r).1);
        let (c, d) = (&l.cards[0], &l.cards[1]);
        assert_eq!(at(c.action.unwrap()), Some(Hit::Action(1)));
        assert_eq!(at(c.board.unwrap()), Some(Hit::Board(1)));
        assert_eq!(at(c.files.unwrap()), Some(Hit::Files(1)));
        assert!(c.action.unwrap().r < c.board.unwrap().l && c.board.unwrap().r < c.files.unwrap().l);
        assert!(d.action.is_none() && d.board.is_none() && d.files.is_none(), "one press is the whole bubble");
        assert_eq!(at(d.label), Some(Hit::Body(2)));
        for c in [c, d] {
            assert_eq!(at(c.close), Some(Hit::Close(c.key)));
            assert!(c.close.r - c.close.l >= 24 && c.close.b - c.close.t >= 24);
            assert_eq!(hit(&l, c.close.l + 3, c.close.b - 3), Some(Hit::Body(c.key)), "the corner is round");
            assert_eq!(at(c.tail), Some(Hit::Body(c.key)), "the tail is the bubble's");
        }
        assert_eq!(hit(&l, WIDTH / 2, (c.card.b + d.card.t) / 2), None);
        assert_eq!(at(l.more.unwrap()), Some(Hit::More));
        assert_eq!(hit(&l, WIDTH / 2, l.height - 5), None, "beside the pill is air too");
        assert_eq!(l.hidden, 1);
        assert!(l.more.unwrap().b <= l.height && d.tail.b <= l.height);
        let big = layout(&view, 1, 192, 0, &Mono);
        assert_eq!((big.width, big.height), (l.width * 2, l.height * 2));
        assert!(layout(&view, 0, 96, 0, &Mono).more.is_none());
    }

    #[test]
    fn every_line_of_a_full_card_has_its_own_row() {
        let a = Alert {
            title: "Q512 needs you: which carrier for the band, the output style or a hook that rewrites each turn of the chat?".into(),
            place: "tidewatch \u{00B7} the board".into(),
            pick: "the output style".into(),
            files: vec![File { id: "Q1".into(), index: 0, name: "a-long-file-name-".repeat(6) }],
            ..alert(Kind::Blocker, true, "u")
        };
        let l = layout(&[(1, &a)], 0, 96, 0, &Mono);
        let c = &l.cards[0];
        assert_eq!(c.title.len(), 3, "a blocker's title takes three lines");
        let rows: Vec<Rect> = [c.label].into_iter().chain(c.title.iter().map(|(r, _)| *r)).chain([c.names.unwrap(), c.pick.unwrap(), c.action.unwrap()]).collect();
        assert!(rows.windows(2).all(|w| w[0].b <= w[1].t), "{rows:?}");
        assert!(c.action.unwrap().b < c.card.b);
        let clear = |r: Rect| !in_corner(c.close, 1.0, r.r + 4, r.t);
        assert!(clear(c.label) && clear(c.title[0].0) && c.title[1].0.r == TEXT_R, "only the lines beside the corner end before it");
        assert!(c.files.unwrap().r <= TEXT_R, "a long file name gives way");
        let calm = Alert { blocking: false, kind: Kind::Done, ..a.clone() };
        assert_eq!(layout(&[(1, &calm)], 0, 96, 0, &Mono).cards[0].title.len(), 2);
        /* a chat title reaches a card only through the T3 path, and adds no line */
        let stray = Alert { t3_title: "Gauge feeds".into(), ..a.clone() };
        assert_eq!(names_line(&stray), a.place);
        let t3 = Alert { t3: true, ..stray };
        assert!(names_line(&t3).starts_with("Gauge feeds") && names_line(&t3).ends_with(&a.place));
        assert_eq!(layout(&[(1, &t3)], 0, 96, 0, &Mono).height, l.height);
    }

    #[test]
    fn a_card_with_names_says_who_asks_first_and_keeps_the_pc_and_the_age() {
        let who = Who {
            thread: "Spring poster layout".into(),
            track_id: "TR-12".into(),
            track: "Poster layout".into(),
            project: "Poster shop".into(),
            app: "T3".into(),
            pc: "Studio PC".into(),
            woken: String::new(),
        };
        let a = Alert { who: who.clone(), question: "Q41".into(), pick: "q".into(), ..alert(Kind::Blocker, true, "u") };
        let words = |a: &Alert| {
            let view = [(1, a)];
            let l = layout(&view, 0, 96, 0, &Mono);
            let s = draw(&view, &l, false, None, a.arrived, &Mono);
            let drawn: Vec<(String, Rect)> = s.ops.into_iter().filter_map(|op| match op {
                Op::Text { text, rect, .. } => Some((text, rect)),
                _ => None,
            }).collect();
            (l.cards[0].clone(), drawn)
        };
        let (c, drawn) = words(&a);
        let rows = [c.lead.unwrap(), c.track.unwrap(), c.from.unwrap(), c.title[0].0, c.label, c.pick.unwrap(), c.action.unwrap()];
        assert!(rows.windows(2).all(|w| w[0].b <= w[1].t), "{rows:?}");
        assert!(rows[..3].iter().all(|r| !in_corner(c.close, 1.0, r.r + 4, r.t)), "the lines beside the corner end before it");
        let all = drawn.iter().map(|(t, _)| t.as_str()).collect::<String>();
        for name in ["Spring poster layout", "TR-12", "Poster layout", "Poster shop", "T3 on Studio PC", "Q41"] {
            assert!(all.contains(name), "{name} in {all}");
        }

        /* with no thread the track leads, then the project, and neither is said twice */
        let track = Alert { who: Who { thread: String::new(), ..who.clone() }, ..a.clone() };
        assert!(track.who.lead().contains("TR-12") && words(&track).0.track.is_none());
        let project = Who { thread: String::new(), track_id: String::new(), track: String::new(), ..who.clone() };
        assert_eq!((project.lead().as_str(), project.from().0), ("Poster shop", ""));

        /* long names give way to what stands after them */
        let long = Alert { who: Who { project: "p".repeat(60), pc: "c".repeat(60), ..who }, ..a.clone() };
        let (c, drawn) = words(&long);
        let (r, now) = (c.from.unwrap(), age(&long, long.arrived));
        let line: Vec<&(String, Rect)> = drawn.iter().filter(|(_, at)| at.t == r.t).collect();
        assert!(line.len() == 3 && line.windows(2).all(|w| w[0].1.r <= w[1].1.l && w[0].1.l < w[0].1.r));
        let (text, at) = line[2];
        assert!(text.ends_with(&now) && at.r <= r.r && at.r - at.l >= Mono.width(text, SMALL, 1.0), "the age is whole");
    }

    #[test]
    fn who_asks_reads_as_text_in_light_and_dark() {
        for light in [false, true] {
            let p = palette(light);
            for k in [Kind::Question, Kind::Blocker, Kind::Track, Kind::Handoff, Kind::Done, Kind::Dropped] {
                let (a, b) = (light_of(lead_ink(k.colour(light), &p)) + 0.05, light_of(p.back) + 0.05);
                assert!(a.max(b) / a.min(b) >= 4.5, "{k:?}, light {light}");
            }
        }
        assert_eq!(lead_ink(Kind::Blocker.colour(false), &palette(false)), Kind::Blocker.colour(false));
    }

    #[test]
    fn a_stack_taller_than_the_room_waits_behind_the_pill() {
        let full = |k, blocking| Alert { title: "x ".repeat(80), place: "p".into(), pick: "q".into(), ..alert(k, blocking, "u") };
        let (a, b, c) = (full(Kind::Blocker, true), full(Kind::Question, false), full(Kind::Track, false));
        let view = vec![(1, &a), (2, &b), (3, &c)];
        let l = layout(&view, 1, 96, 0, &Mono);
        /* 1366x768 at 100 percent leaves about 728 above the taskbar */
        assert!(l.height <= 728 - 2 * 12, "{} logical pixels", l.height);
        let short = layout(&view, 0, 96, l.height - 60, &Mono);
        assert_eq!(short.cards.iter().map(|c| c.key).collect::<Vec<_>>(), [1, 3], "the oldest that does not block went first");
        assert_eq!(short.hidden, 1);
        assert!(short.height <= l.height - 60);
        /* one card always draws, and in less room than it wants its title gives way */
        let alone = layout(&view[..1], 0, 96, 0, &Mono);
        let tight = layout(&view[..1], 0, 96, alone.height - 30, &Mono);
        assert!(tight.height <= alone.height - 30 && !tight.cards[0].title.is_empty());
        assert_eq!(layout(&view, 0, 96, 50, &Mono).cards.len(), 1);
    }

    #[test]
    fn the_corner_stands_over_the_app_s_own_toast() {
        let work = Rect { l: 0, t: 0, r: 2560, b: 1392 };
        let at = |wins: &[AppWin]| {
            let (x, y, _) = corner(work, 12, wins, APP_TOAST_ZONE);
            (x, y)
        };
        assert_eq!(at(&[]), (2548, 1380), "no app window: the corner as before");
        let app = AppWin { rect: work, shown: true, ..AppWin::default() };
        /* the app's window behind another one still lifts, and its three-line toast stands 132 tall */
        let (x, y) = at(&[app]);
        assert_eq!(x, 2548);
        assert!(y + 12 <= 1392 - 132, "the stack's bottom and its gap stand above a three-line toast: {y}");
        let left_half = AppWin { rect: Rect { r: 1280, ..work }, foreground: true, ..app };
        assert_eq!(at(&[left_half, app]), (2548, y), "the covering window wins over a foreground one off the corner");
        assert_eq!(at(&[left_half]), (2548, 1380), "an app window off the corner leaves it");
        assert_eq!(at(&[AppWin { minimized: true, ..app }]), (2548, 1380), "a minimized app leaves it");
    }

    #[test]
    fn the_label_line_names_the_kind_and_its_age() {
        let age = |s: u64| age_label(Duration::from_secs(s));
        assert_eq!(age(59), age(0));
        assert_ne!(age(60), age(59));
        for (secs, says) in [(150, "2 min"), (3600 * 3, "3 hr"), (86400, "1 day"), (86400 * 3, "3 days")] {
            assert_eq!(age(secs), says);
        }
        let mut a = alert(Kind::Blocker, true, "");
        let t0 = SystemTime::now();
        a.arrived = t0;
        let later = label_line(&a, t0 + Duration::from_secs(125));
        assert!(later.starts_with(Kind::Blocker.label()) && later.ends_with("2 min"));
        assert_ne!(label_line(&a, t0), later, "the timer repaints on this");
        let words: Vec<&str> = [
            Kind::Question, Kind::Blocker, Kind::Answer, Kind::Track, Kind::Handoff,
            Kind::Done, Kind::Dropped, Kind::Closed, Kind::Depth, Kind::Info, Kind::NeedsYou,
        ]
        .iter()
        .map(|k| k.label())
        .collect();
        let mut unique = words.clone();
        unique.sort_unstable();
        unique.dedup();
        assert_eq!(unique.len(), words.len(), "one label per kind");
    }

    #[test]
    fn the_words_on_a_card() {
        let mut a = alert(Kind::Blocker, true, "u");
        assert_eq!(action_label(&a), "Answer");
        assert_eq!(files_label(&a), "");
        a.files.push(File {
            id: "Q1".into(),
            index: 0,
            name: "plan.md".into(),
        });
        assert_eq!(files_label(&a), "plan.md");
        a.files.push(a.files[0].clone());
        assert_eq!(files_label(&a), "2 files");
        assert_eq!(action_label(&alert(Kind::Done, false, "")), "Open board");
        assert_eq!(action_label(&alert(Kind::Handoff, false, "u")), action_label(&alert(Kind::Track, false, "u")));
        assert!(more_label(4).contains("+4"));
    }
}
