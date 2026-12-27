/* A PREVIEW and not shipped code: draws the activity console from a
 * fixed sample of activity lines into an offscreen bitmap and writes a PNG. No
 * window, no network, no store: console_view.rs is included by path. The EDIT
 * control is a child window, so the preview draws its text in the box itself.
 * Run: cargo run --example console_preview -- <out.png> [dark|light] [dpi] [filter] [scroll] [close|full]
 * `scroll` is in logical pixels; `close` puts the pointer on the corner, `full` is the window
 * over a whole screen. */
#![allow(dead_code)]

#[path = "../src/console_view.rs"]
mod console_view;
mod offscreen;
#[cfg_attr(windows, path = "../src/windows/paint.rs")]
#[cfg_attr(target_os = "macos", path = "../src/mac/paint.rs")]
mod paint;
#[path = "../src/popup.rs"]
mod popup;
#[path = "../src/scene.rs"]
mod scene;

use std::collections::HashMap;

use console_view as view;
use serde_json::json;
use scene::{Align, Style, scale_of};

const TODAY: &str = "2026-10-21";

fn sample() -> Vec<view::Entry> {
    let tw = "C:/Demo/tidewatch";
    let rows = [
        ("2026-10-21T17:23:39-08:00", "create", "question", "Q41", "0pakgysx", "gauge refresh rate", tw, "WS-2", None),
        ("2026-10-21T16:58:02-08:00", "answer", "question", "Q40", "pxmdpty2", "chart colors", tw, "WS-2", Some("answered")),
        /* three notes in one minute fold into one row with its count */
        ("2026-10-21T16:20:41-08:00", "note", "task", "T-36", "h2v8c4tw", "calibrate the harbor gauge", tw, "WS-1", None),
        ("2026-10-21T16:20:20-08:00", "note", "task", "T-36", "h2v8c4tw", "calibrate the harbor gauge", tw, "WS-1", None),
        ("2026-10-21T16:20:05-08:00", "note", "task", "T-36", "h2v8c4tw", "calibrate the harbor gauge", tw, "WS-1", None),
        /* a plain echo folds into the line that says what it moved to */
        ("2026-10-21T15:12:55-08:00", "update", "task", "T-37", "k3m9q2ra", "tide chart export", tw, "WS-1", None),
        ("2026-10-21T15:12:40-08:00", "update", "task", "T-37", "k3m9q2ra", "tide chart export", tw, "WS-1", Some("in_progress")),
        ("2026-10-21T14:05:11-08:00", "handoff", "track", "TR-4", "w7c2n5pe", "station sync", tw, "WS-1", None),
        ("2026-10-21T09:41:27-08:00", "note", "workstream", "WS-1", "r8d4t6ya", "the gauges", tw, "WS-1", None),
        ("2026-10-20T22:17:03-08:00", "update", "task", "T-31", "b5x8m2kq", "offline cache for readings", tw, "WS-1", Some("completed")),
        ("2026-10-20T18:30:55-08:00", "create", "track", "TR-5", "f2n7v9sd", "station map, two lanes", tw, "WS-1", None),
        ("2026-10-20T11:02:16-08:00", "close", "question", "Q38", "c9p3w6zh", "alert wording", tw, "WS-1", Some("closed")),
        ("2026-10-19T16:44:08-08:00", "update", "task", "T-88", "m4k7r2xb", "pier camera feed", "C:/Demo/harbor", "WS-7", Some("blocked")),
        ("2026-10-19T10:20:31-08:00", "create", "task", "T-89", "q6h3y8nd", "login screen", "C:/Demo/harbor", "WS-7", None),
        ("2026-10-16T13:55:47-08:00", "create", "workstream", "WS-2", "z9w5k3mr", "the station map", tw, "WS-2", None),
    ];
    let lines: Vec<view::Entry> = rows
        .iter()
        .enumerate()
        .filter_map(|(n, (ts, verb, kind, id, key, name, project, ws, status))| {
            let mut v = json!({
                "ts": ts, "verb": verb, "kind": kind, "id": id, "key": key, "name": name,
                "project": project, "ws": ws, "at": format!("2026-10#{}", 100 - n),
            });
            if let Some(s) = status {
                v["changes"] = json!({ "status": ["open", s] });
            }
            view::entry_from(&v)
        })
        .collect();
    let mut names = HashMap::new();
    names.insert("WS-1".to_string(), "the gauges".to_string());
    names.insert("WS-2".to_string(), "the station map".to_string());
    names.insert("WS-7".to_string(), "Harbor app".to_string());
    let mut held = Vec::new();
    view::merge(&mut held, lines, &names, 1000);
    held
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let out = args.first().cloned().unwrap_or_else(|| "console.png".into());
    let light = args.get(1).map(|s| s == "light").unwrap_or(false);
    let dpi: u32 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(96);
    let filter = args.get(3).cloned().unwrap_or_default();

    let scroll: i32 = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(0);
    let mode = args.get(5).map_or("", String::as_str);

    let held = sample();
    let rows = view::rows(&held, &filter, TODAY);
    let s = scale_of(dpi);
    let px = |n: i32| (n as f32 * s).round() as i32;
    let (w, h) = (px(view::WIDTH), px(view::HEIGHT));
    let layout = view::layout(&rows, w, h, px(scroll), dpi, mode != "full");
    /* the second line drawn hovered, as the pointer would leave it */
    let line = rows.iter().filter_map(|r| if let view::Row::Line(n, _) = r { Some(view::Hit::Line(*n)) } else { None }).nth(1);
    let hot = if mode == "close" { Some(view::Hit::Close) } else { line };

    let painter = offscreen::painter();
    let mut scene = view::draw(&held, &rows, &layout, light, hot, "Nothing matches the filter.", &painter);
    /* the box's text, where the EDIT control would draw it */
    let p = view::palette(light);
    let (word, colour) = if filter.is_empty() { (view::CUE, p.muted) } else { (filter.as_str(), p.text) };
    scene.text(word, view::edit_rect(w, dpi), Style::new(view::EDIT_PX, 400), colour, Align::Left);
    offscreen::write(&painter, &scene, if light { 0xB9C4CF } else { 0x414A55 }, &out);
}
