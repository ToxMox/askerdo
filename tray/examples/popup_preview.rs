/* A PREVIEW and not shipped code: draws the popup from canned alerts
 * into an offscreen bitmap and writes it as a PNG. No window, no identity, no
 * network, no store: popup.rs and the painter are included by path.
 * Run: cargo run --example popup_preview -- <out.png> [dark|light] [dpi] [all|long|few]
 *   [over|close|board]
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

use popup::{Alert, File, Hit, Kind, MAX_VISIBLE, Stack};

fn alert(now: SystemTime, kind: Kind, mins: u64, title: &str, place: &str, pick: &str, card: &str, files: Vec<File>) -> Alert {
    Alert {
        kind,
        title: title.into(),
        place: place.into(),
        pick: pick.into(),
        arrived: now - Duration::from_secs(mins * 60 + 5),
        blocking: kind == Kind::Blocker,
        t3: card == "r/Q41",
        /* the one titled T3 card: the local chat's title on its own line */
        t3_title: if card == "r/Q41" { "Gauge feed sources".into() } else { String::new() },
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
        let list = if has("long") { long(now) } else if has("few") { few(now) } else { canned(now) };
        let mut stack = Stack::default();
        for a in list {
            stack.push(a);
        }
        render(&stack, &out, light, dpi, spot, now);
        return;
    }
    let stem = out.strip_suffix(".png").unwrap_or(&out);
    for (n, page) in every_kind(now).chunks(MAX_VISIBLE).enumerate() {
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
