/* A PREVIEW and not shipped code: AskerDo's mark as a Mac's menu bar shows it, the five
 * states across, on a dark bar above and a light one below, at a plain screen's size, a
 * Retina one's and eight times that. The menu bar itself colours the shape; here it is
 * white and black. A Mac's alone: the tray's own icons are files (assets/tray-*.ico).
 * Run: cargo run --example mark_preview -- <out.png> */
#![allow(dead_code)]

#[cfg(target_os = "macos")]
#[path = "../src/mac/mark.rs"]
mod mark;
#[cfg(target_os = "macos")]
mod offscreen;
#[cfg(target_os = "macos")]
#[path = "../src/mac/paint.rs"]
mod paint;
#[cfg(target_os = "macos")]
#[path = "../src/scene.rs"]
mod scene;

#[cfg(target_os = "macos")]
fn main() {
    use objc2_core_foundation::CGPoint;
    use scene::{Rect, Scene};

    let out = std::env::args().nth(1).unwrap_or_else(|| "mark.png".into());
    const CELL: usize = 176;
    const BAR: usize = 260;
    let (w, h) = (CELL * 5, BAR * 2);
    let cg = paint::bitmap(w, h).expect("a bitmap");
    let mut bars = Scene::new(w as i32, h as i32, 1.0, Some(0x1E1E24.into()));
    bars.fill(Rect { l: 0, t: BAR as i32, r: w as i32, b: h as i32 }, 0xECECF0);
    offscreen::painter().paint(&cg, &bars);
    for light in [false, true] {
        let top = if light { BAR } else { 0 } as f64;
        for art in 0..5 {
            let left = (art * CELL) as f64 + 16.0;
            for (x, y, side) in [(0.0, 12.0, mark::SIDE), (40.0, 12.0, mark::SIDE * 2.0), (0.0, 64.0, mark::SIDE * 8.0)] {
                let at = CGPoint { x: left + x, y: top + y };
                mark::shape(&cg, at, side, if light { 0x000000 } else { 0xFFFFFF });
                mark::marker(&cg, at, side, art, light);
            }
        }
    }
    offscreen::png(w, h, &offscreen::bytes(&cg), &out);
}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("this preview draws with Core Graphics, on a Mac");
}
