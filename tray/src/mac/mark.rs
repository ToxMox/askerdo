/* AskerDo's mark in the menu bar: the bubble and its check as one shape the system
 * colours, and the state's marker over it in colour. The shapes are the icon package's
 * own (assets/icons/app-mark-dark.svg; the crescent is the tray art's), never redrawn.
 */
use objc2_core_foundation::{CFRetained, CGFloat, CGPoint, CGRect, CGSize};
use objc2_core_graphics::{CGBitmapContextCreateImage, CGContext, CGImage};

use super::paint::{bitmap, painter};
use crate::scene::{Fill, Shape};

/* the mark's side in the menu bar, points */
pub const SIDE: f64 = 18.0;

/* One shape as SVG path data: filled at a stroke of 0, else a line of that width. */
struct Part {
    path: &'static str,
    stroke: f32,
}

/* the part of the drawing the package's own frame shows: its left, top and side */
const LEFT: CGFloat = 9.45;
const TOP: CGFloat = 5.15;
const VIEW: CGFloat = 51.6;

const SHAPE: [Part; 2] = [
    Part { stroke: 5.7, path: "M35.6,14.5h-13.9c-5.5,0-8.3,2.8-8.3,8.3v14.5c0,5.5,2.8,8.3,8.3,8.3h2.1v8.3l11.4-8.3h7.2c5.5,0,8.3-2.8,8.3-8.3v-7.7" },
    Part { stroke: 6.0, path: "M22.8,30.6l6.2,6.2,11.4-12" },
];
const DOT: Part = Part { stroke: 0.0, path: "M59.95 14.5A9.35 9.35 0 1 1 41.25 14.5A9.35 9.35 0 1 1 59.95 14.5Z" };
const RING: Part = Part { stroke: 5.7, path: "M57.1 14.5A6.5 6.5 0 1 1 44.1 14.5A6.5 6.5 0 1 1 57.1 14.5Z" };
const MOON: Part = Part { stroke: 0.0, path: "M50.39 5.15A9.35 9.35 0 1 0 59.77 16.3A7.29 7.29 0 0 1 50.39 5.15Z" };

/* tray::art_index's order: waiting, quiet, blocking, asleep, waiting with some asleep;
   each its shape and its colour on a dark bar and on a light one */
const FACES: [(&Part, u32, u32); 5] = [
    (&DOT, 0x39C9FF, 0x008AC7),
    (&RING, 0xFF6AC8, 0xDF1989),
    (&DOT, 0xFFB300, 0xE68A00),
    (&MOON, 0xFFE08A, 0x9E7C00),
    (&MOON, 0x39C9FF, 0x008AC7),
];

fn draw(cg: &CGContext, at: CGPoint, side: CGFloat, parts: &[&Part], rgb: u32) {
    let c = Some(cg);
    let k = side / VIEW;
    CGContext::save_g_state(c);
    CGContext::translate_ctm(c, at.x, at.y);
    CGContext::scale_ctm(c, k, k);
    CGContext::translate_ctm(c, -LEFT, -TOP);
    let whole = CGRect { origin: CGPoint { x: LEFT, y: TOP }, size: CGSize { width: VIEW, height: VIEW } };
    for p in parts {
        painter().path(cg, &Shape::read(p.path, 1.0, (0.0, 0.0)), p.stroke, &Fill::from(rgb), whole);
    }
    CGContext::restore_g_state(c);
}

/* the bubble and its check in one colour, `side` wide from `at`, y running down */
pub fn shape(cg: &CGContext, at: CGPoint, side: CGFloat, rgb: u32) {
    draw(cg, at, side, &[&SHAPE[0], &SHAPE[1]], rgb);
}

/* the state's marker, where the same mark's own marker sits */
pub fn marker(cg: &CGContext, at: CGPoint, side: CGFloat, art: usize, light: bool) {
    let (part, dark, lit) = FACES[art.min(FACES.len() - 1)];
    draw(cg, at, side, &[part], if light { lit } else { dark });
}

/* the shape in black on nothing, `px` pixels wide: what a template image is made of */
pub fn template(px: usize) -> Option<CFRetained<CGImage>> {
    let cg = bitmap(px, px)?;
    shape(&cg, CGPoint { x: 0.0, y: 0.0 }, px as CGFloat, 0);
    CGBitmapContextCreateImage(Some(&cg))
}
