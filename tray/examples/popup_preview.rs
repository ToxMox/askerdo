/* A PREVIEW and not shipped code: draws the popup from canned alerts
 * into an offscreen bitmap and writes it as a PNG. No window, no identity, no
 * network, no store: popup.rs and the painter are included by path.
 * Run: cargo run --example popup_preview -- <out.png> [dark|light] [dpi] [named] [all|long|few]
 *   [over|close|board]
 * `named` draws alerts that say who asks; without it, the ones a sender gave no names.
 * `all` draws every kind, three to a stack as the cap allows: <out>-1.png and on; `long`
 * long titles, names and files in three languages; `few` the stack of the design's own
 * picture. The last word is where the pointer is: the last bubble, its corner, or the first Board pill. */
#![allow(dead_code)]

mod offscreen;
#[cfg_attr(windows, path = "../src/windows/paint.rs")]
#[cfg_attr(target_os = "macos", path = "../src/mac/paint.rs")]
mod paint;
#[path = "../src/popup.rs"]
mod popup;
#[path = "../src/scene.rs"]
mod scene;

use std::time::{Duration, SystemTime};

use popup::{Alert, File, Hit, Kind, MAX_VISIBLE, Stack, Who};

fn alert(now: SystemTime, kind: Kind, mins: u64, title: &str, place: &str, pick: &str, card: &str, files: Vec<File>) -> Alert {
    Alert {
        kind,
        title: title.into(),
        who: Who::default(),
        place: place.into(),
        pick: pick.into(),
        arrived: now - Duration::from_secs(mins * 60 + 5),
        blocking: kind == Kind::Blocker,
        t3: card == "r/Q41",
        /* the one titled T3 card: the local chat's title on its own line */
        t3_title: if card == "r/Q41" { "Gauge feed sources".into() } else { String::new() },
        /* a wait with no question, in a thread this PC runs */
        chat: if kind == Kind::NeedsYou { "t3code://threads/env-1/thread-1".into() } else { String::new() },
        wait: String::new(),
        card: if card.is_empty() { String::new() } else { format!("http://127.0.0.1:4321/s/{card}") },
        question: String::new(),
        files,
        sound: "Default".into(),
    }
}

fn f(id: &str, index: u32, name: &str) -> File {
    File {
        id: id.into(),
        index,
        name: name.into(),
    }
}

fn canned(now: SystemTime) -> Vec<Alert> {
    let a = |kind, mins, title: &str, place: &str, pick: &str, card: &str, files| alert(now, kind, mins, title, place, pick, card, files);
    /* two wait behind the "+2 more" pill */
    vec![
        a(Kind::Done, 9, "The tide chart export is finished", "Tidewatch \u{00B7} the gauges", "", "w/T-37", vec![]),
        a(
            Kind::Blocker,
            5,
            "Which source should the gauges read: the harbor feed, or the national tide tables?",
            "Tidewatch \u{00B7} the gauges \u{00B7} Q41",
            "the harbor feed",
            "r/Q41",
            vec![f("Q41", 0, "gauge-sources.md"), f("Q41", 2, "feed-notes.md")],
        ),
        a(
            Kind::Handoff,
            2,
            "Station sync handed off at 31 percent: next, retry a dropped reading",
            "Tidewatch \u{00B7} the gauges \u{00B7} track station sync",
            "",
            "r/TR-6.1",
            vec![],
        ),
        a(
            Kind::Track,
            0,
            "Station sync is waiting for you: write the retry tests",
            "Tidewatch \u{00B7} the gauges \u{00B7} track station sync",
            "",
            "r/TR-6",
            vec![],
        ),
        a(
            Kind::NeedsYou,
            0,
            "Station sync, permission to use Bash",
            "Tidewatch \u{00B7} the gauges \u{00B7} track station sync",
            "",
            "r/TR-6",
            vec![],
        ),
    ]
}

/* what overruns: long titles in three languages, long names, a long file name */
fn long(now: SystemTime) -> Vec<Alert> {
    let a = |kind, mins, title: &str, place: &str, pick: &str, card: &str, files| alert(now, kind, mins, title, place, pick, card, files);
    vec![
        Alert {
            t3_title: "Welche Quelle die Pegelanzeige im Hafen k\u{00FC}nftig lesen soll".into(),
            ..a(
                Kind::Blocker,
                61,
                "Soll die Gezeitenkalender-Exportfunktion die Wasserstandsvorhersagen des Bundesamtes verwenden, oder weiterhin die Messwerte der Hafenbeh\u{00F6}rde?",
                "Tidewatch \u{00B7} the gauges \u{00B7} Q41",
                "die Vorhersagen des Bundesamtes f\u{00FC}r Seeschifffahrt",
                "r/Q41",
                vec![f("Q41", 0, "vergleich-der-datenquellen-2026.md")],
            )
        },
        a(
            Kind::Question,
            7,
            "\u{6F6E}\u{6C50}\u{8868}\u{5E94}\u{8BE5}\u{663E}\u{793A}\u{8FC7}\u{53BB}\u{7684}\u{6F6E}\u{6C50}\u{FF0C}\u{8FD8}\u{662F}\u{53EA}\u{663E}\u{793A}\u{672A}\u{6765}\u{4E00}\u{5468}\u{7684}\u{9884}\u{62A5}\u{FF1F}\u{8BF7}\u{5728}\u{4ECA}\u{5929}\u{4E0B}\u{5348}\u{4E4B}\u{524D}\u{56DE}\u{7B54}",
            "Tidewatch \u{00B7} \u{6F6E}\u{6C50}\u{8868}",
            "\u{4E5F}\u{663E}\u{793A}\u{8FC7}\u{53BB}\u{7684}\u{6F6E}\u{6C50}",
            "r/Q518",
            (0..5).map(|n| f("Q518", n, "notes.md")).collect(),
        ),
        a(
            Kind::Done,
            0,
            "The tide chart export, the station map and every one of the offline readings are finished, checked and merged",
            "Tidewatch \u{00B7} the gauges \u{00B7} track station sync and the other long names it holds up",
            "",
            "w/T-37",
            vec![],
        ),
    ]
}

/* the three of the picture the look was picked from */
fn few(now: SystemTime) -> Vec<Alert> {
    let mut all = canned(now);
    let mut asks = all.remove(4);
    asks.title = "Station sync wants to use Bash".into();
    let blocks = all.remove(1);
    vec![all.remove(0), asks, blocks]
}

/* the canned five plus the other six, in the order Kind declares them */
fn every_kind(now: SystemTime) -> Vec<Alert> {
    let a = |kind, mins, title: &str, place: &str, pick: &str, card: &str, files| alert(now, kind, mins, title, place, pick, card, files);
    let board = "Tidewatch \u{00B7} the gauges";
    let track = "Tidewatch \u{00B7} the gauges \u{00B7} track station sync";
    let mut all = canned(now);
    all.extend([
        a(
            Kind::Question,
            14,
            "Should the chart show past tides too, or only the coming week?",
            board,
            "past tides too, in a lighter line",
            "r/Q518",
            vec![f("Q518", 0, "chart-notes.md")],
        ),
        a(Kind::Answer, 12, "Where the map shows the station in hand", board, "", "r/Q511", vec![]),
        a(Kind::Dropped, 11, "Paper chart printing dropped", board, "", "r/T-88", vec![]),
        a(Kind::Closed, 8, "The gauge fixes closed: every fault fixed and merged", board, "", "r/P-14", vec![]),
        a(Kind::Depth, 3, "Station sync is at 62 percent of its context: hand off at the next clean commit", track, "", "r/TR-6", vec![]),
        a(Kind::Info, 1, "4 more changes on the board", "", "", "", vec![]),
    ]);
    all.sort_by_key(|a| a.kind as u8);
    all
}

fn who(thread: &str, track: Option<(&str, &str)>, app: &str, pc: &str) -> Who {
    let (id, name) = track.unwrap_or_default();
    Who {
        thread: thread.into(),
        track_id: id.into(),
        track: name.into(),
        project: "Poster shop".into(),
        app: app.into(),
        pc: pc.into(),
        woken: String::new(),
    }
}

/* one of every kind with its names, the first three the ones drawn without `all` */
fn named(now: SystemTime) -> Vec<Alert> {
    let layout = Some(("TR-12", "Poster layout"));
    let prints = Some(("TR-7", "Print runs"));
    let a = |kind, mins, title: &str, who: Who, pick: &str, question: &str, files| {
        let card = if question.is_empty() { String::new() } else { format!("r/{question}") };
        Alert { who, question: question.into(), ..alert(now, kind, mins, title, "", pick, &card, files) }
    };
    let spring = || who("Spring poster layout", layout, "T3", "Studio PC");
    vec![
        a(Kind::Done, 9, "The proof sheets are finished", who("Proof sheets for the fair", prints, "Claude", "Studio PC"), "", "", vec![]),
        a(Kind::NeedsYou, 0, "Asks for permission to use Bash", who("Paper stock prices", prints, "T3", "Laptop"), "", "", vec![]),
        a(Kind::Blocker, 5, "May I send the poster to the printer?", spring(), "", "Q41", vec![]),
        /* woken, with a pick and a file */
        a(
            Kind::Question,
            14,
            "Should the spring poster show the opening hours of both shops, or only the address?",
            Who { woken: "Shop signs, done".into(), ..spring() },
            "both shops, in a small line",
            "Q52",
            vec![f("Q52", 0, "poster-text.md")],
        ),
        a(Kind::Answer, 12, "Which red the summer poster uses", spring(), "", "Q38", vec![]),
        /* no thread known: the track leads */
        a(Kind::Track, 2, "Ready to go on: the paper has arrived", who("", prints, "", ""), "", "", vec![]),
        a(Kind::Handoff, 2, "Handed off: next, cut the bleed marks", who("Bleed marks", prints, "Claude", "Laptop"), "", "", vec![]),
        a(Kind::Dropped, 11, "Gold ink test dropped", who("", None, "", ""), "", "", vec![]),
        a(Kind::Closed, 8, "The winter posters closed: every order printed", who("Winter orders", None, "T3", "Studio PC"), "", "", vec![]),
        a(Kind::Depth, 3, "At 62 percent of its context: hand off at the next clean commit", spring(), "", "", vec![]),
        a(Kind::Info, 1, "4 more changes on the board", who("", None, "", ""), "", "", vec![]),
    ]
}

/* long names, which are cut at one line, and a long question, which is not */
fn named_long(now: SystemTime) -> Vec<Alert> {
    let mut all = named(now);
    let mut done = all.remove(0);
    done.who = Who {
        project: "The poster shop on the harbor and its second shop in the old town".into(),
        pc: "The big PC beside the large format printer".into(),
        ..who("Proof sheets for the fair in the harbor halls, second round with the new paper", Some(("TR-1207", "Every print run of the spring and the summer season")), "Claude", "")
    };
    let mut asks = all.remove(1);
    asks.who = Who { project: "Plakatwerkstatt am Hafen und in der Altstadt".into(), ..done.who.clone() };
    asks.who.pc = "Laptop".into();
    asks.who.thread = "Fr\u{00FC}hlingsplakat f\u{00FC}r die Hafenausstellung, zweite Fassung".into();
    asks.title = "May I send the spring poster to the printer with the darker red and the heavier paper, or should the two proofs be hung in the shop window first, so that you can look at both in daylight before the whole run is paid for?".into();
    asks.pick = "hang both proofs in the window first".into();
    let mut wide = all.remove(1);
    wide.title = "\u{6625}\u{5B63}\u{6D77}\u{62A5}\u{5E94}\u{8BE5}\u{7528}\u{6DF1}\u{7EA2}\u{8272}\u{8FD8}\u{662F}\u{6D45}\u{7EA2}\u{8272}\u{FF1F}".into();
    wide.who.thread = "\u{6625}\u{5B63}\u{6D77}\u{62A5}\u{7684}\u{7248}\u{9762}".into();
    vec![done, wide, asks]
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let out = args.first().cloned().unwrap_or_else(|| "popup.png".into());
    /* the flags after the path in any order; a number is the dpi */
    let has = |w: &str| args.iter().skip(1).any(|s| s == w);
    let light = has("light");
    let dpi: u32 = args.iter().skip(1).find_map(|s| s.parse().ok()).unwrap_or(96);
    let spot = ["over", "close", "board"].into_iter().find(|w| has(w));

    let now = SystemTime::now();
    if !has("all") {
        let list = if has("named") && has("long") {
            named_long(now)
        } else if has("named") {
            named(now).into_iter().take(MAX_VISIBLE).collect()
        } else if has("long") { long(now) } else if has("few") { few(now) } else { canned(now) };
        let mut stack = Stack::default();
        for a in list {
            stack.push(a);
        }
        render(&stack, &out, light, dpi, spot, now);
        return;
    }
    let stem = out.strip_suffix(".png").unwrap_or(&out);
    let every = if has("named") { named(now) } else { every_kind(now) };
    for (n, page) in every.chunks(MAX_VISIBLE).enumerate() {
        /* pushed oldest first, as they would reach the tray */
        let mut page = page.to_vec();
        page.sort_by_key(|a| a.arrived);
        let mut stack = Stack::default();
        for a in page {
            stack.push(a);
        }
        render(&stack, &format!("{stem}-{}.png", n + 1), light, dpi, spot, now);
    }
}

fn render(stack: &Stack, out: &str, light: bool, dpi: u32, spot: Option<&str>, now: SystemTime) {
    let view = stack.visible();
    let painter = offscreen::painter();
    let layout = popup::layout(&view, stack.hidden(), dpi, 0, &painter);
    let hot = spot.and_then(|spot| {
        let board = layout.cards.iter().find(|c| c.board.is_some());
        let key = if spot == "board" { board } else { layout.cards.last() }?.key;
        Some(match spot {
            "close" => Hit::Close(key),
            "board" => Hit::Board(key),
            _ => Hit::Body(key),
        })
    });
    let scene = popup::draw(&view, &layout, light, hot, now, &painter);
    offscreen::write(&painter, &scene, if light { 0xB9C4CF } else { 0x414A55 }, out);
}
