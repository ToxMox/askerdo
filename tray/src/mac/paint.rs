/* The drawing list on a Mac: Core Graphics shapes and Core Text lines, into a view's
 * context or a bitmap's. Everything here reckons from the top left, one unit to a device
 * pixel: `in_points` and `bitmap` turn the context that way round. Colours are sRGB.
 */
use std::cell::RefCell;
use std::ptr::{null, null_mut};
use std::rc::Rc;

use objc2::rc::Retained;
use objc2_app_kit::{
    NSFont, NSFontWeightBold, NSFontWeightMedium, NSFontWeightRegular, NSFontWeightSemibold,
};
use objc2_core_foundation::{
    CFAttributedString, CFDictionary, CFRetained, CFString, CFType, CGFloat, CGPoint, CGRect, CGSize,
};
use objc2_core_graphics::{
    CGBitmapContextCreate, CGBitmapInfo, CGColor, CGColorSpace, CGContext, CGGradient, CGGradientDrawingOptions,
    CGImageAlphaInfo, CGImageByteOrderInfo, CGLineCap, CGLineJoin, CGPath, kCGColorSpaceSRGB,
};
use objc2_core_text::{
    CTFont, CTLine, CTLineTruncationType, kCTFontAttributeName, kCTForegroundColorAttributeName,
};

use crate::scene::{Align, Color, Fill, Measure, Op, Rect, Scene, Seg, Shape, Style};

pub struct Painter {
    space: Option<CFRetained<CGColorSpace>>,
    /* one font per size and weight */
    fonts: RefCell<Vec<((i32, i32), Retained<NSFont>)>>,
}

thread_local! {
    static PAINTER: Rc<Painter> = Rc::new(Painter::new());
}

pub fn painter() -> Rc<Painter> {
    PAINTER.with(Rc::clone)
}

fn srgb() -> Option<CFRetained<CGColorSpace>> {
    CGColorSpace::with_name(Some(unsafe { kCGColorSpaceSRGB }))
}

/* A see-through bitmap of BGRA bytes, rows `w * 4` apart, top row first. */
pub fn bitmap(w: usize, h: usize) -> Option<CFRetained<CGContext>> {
    let info = CGBitmapInfo(CGImageAlphaInfo::PremultipliedFirst.0 | CGImageByteOrderInfo::Order32Little.0);
    let cg = unsafe { CGBitmapContextCreate(null_mut(), w, h, 8, w * 4, srgb().as_deref(), info.0) }?;
    CGContext::translate_ctm(Some(&cg), 0.0, h as CGFloat);
    CGContext::scale_ctm(Some(&cg), 1.0, -1.0);
    Some(cg)
}

impl Painter {
    pub fn new() -> Painter {
        Painter { space: srgb(), fonts: RefCell::default() }
    }

    /* Draws the scene into the top left of a flipped view, whose units are points. */
    pub fn in_points(&self, cg: &CGContext, scene: &Scene) {
        let k = 1.0 / scene.scale.max(0.1) as CGFloat;
        CGContext::save_g_state(Some(cg));
        CGContext::scale_ctm(Some(cg), k, k);
        self.paint(cg, scene);
        CGContext::restore_g_state(Some(cg));
    }

    pub fn paint(&self, cg: &CGContext, scene: &Scene) {
        let c = Some(cg);
        CGContext::save_g_state(c);
        /* the system stopped smoothing by colour stripes; asked for, it only fattens text */
        CGContext::set_should_smooth_fonts(c, false);
        if let Some(back) = scene.back {
            CGContext::set_fill_color_with_color(c, Some(&color(back)));
            CGContext::fill_rect(c, rect(0.0, 0.0, scene.width as CGFloat, scene.height as CGFloat));
        }
        let mut clips = 0;
        for op in &scene.ops {
            match op {
                Op::Box { rect, radius, fill, border } => {
                    let r = edges(rect);
                    if let Some(f) = fill {
                        round_rect(cg, r, *radius as CGFloat);
                        self.pour(cg, f, r, None);
                    }
                    if let Some((width, c)) = border {
                        let (w, half) = (*width as CGFloat, *width as CGFloat / 2.0);
                        let inner = CGRect {
                            origin: CGPoint { x: r.origin.x + half, y: r.origin.y + half },
                            size: CGSize { width: r.size.width - w, height: r.size.height - w },
                        };
                        round_rect(cg, inner, *radius as CGFloat - half);
                        self.pour(cg, &Fill::Flat(*c), r, Some(w));
                    }
                }
                Op::Path { shape, area, fill, line } => {
                    if let Some(f) = fill {
                        self.path(cg, shape, 0.0, f, edges(area));
                    }
                    if let Some((width, f)) = line {
                        self.path(cg, shape, *width, f, edges(area));
                    }
                }
                Op::Text { text, rect, style, color, align } => self.text(cg, text, edges(rect), *style, *color, *align, scene.scale),
                Op::Clip { rect, radius } => {
                    CGContext::save_g_state(c);
                    round_rect(cg, edges(rect), *radius as CGFloat);
                    CGContext::clip(c);
                    clips += 1;
                }
                Op::Unclip if clips > 0 => {
                    CGContext::restore_g_state(c);
                    clips -= 1;
                }
                Op::Unclip => {}
            }
        }
        for _ in 0..=clips {
            CGContext::restore_g_state(c);
        }
    }

    /* The current path in a fill, inside it or along it; a gradient's shares are of `r`. */
    fn pour(&self, cg: &CGContext, fill: &Fill, r: CGRect, stroke: Option<CGFloat>) {
        let c = Some(cg);
        if let Some(w) = stroke {
            CGContext::set_line_width(c, w);
        }
        match (fill, stroke) {
            (Fill::Flat(f), None) => {
                CGContext::set_fill_color_with_color(c, Some(&color(*f)));
                CGContext::fill_path(c);
            }
            (Fill::Flat(f), Some(_)) => {
                CGContext::set_stroke_color_with_color(c, Some(&color(*f)));
                CGContext::stroke_path(c);
            }
            (Fill::Gradient { from, to, stops }, _) => {
                let parts: Vec<CGFloat> = stops.iter().flat_map(|(_, c)| rgba(*c)).collect();
                let at: Vec<CGFloat> = stops.iter().map(|(at, _)| *at as CGFloat).collect();
                let ramp = unsafe { CGGradient::with_color_components(self.space.as_deref(), parts.as_ptr(), at.as_ptr(), at.len()) };
                let point = |p: &(f32, f32)| CGPoint {
                    x: r.origin.x + p.0 as CGFloat * r.size.width,
                    y: r.origin.y + p.1 as CGFloat * r.size.height,
                };
                CGContext::save_g_state(c);
                if stroke.is_some() {
                    CGContext::replace_path_with_stroked_path(c);
                }
                CGContext::clip(c);
                let ends = CGGradientDrawingOptions::DrawsBeforeStartLocation | CGGradientDrawingOptions::DrawsAfterEndLocation;
                CGContext::draw_linear_gradient(c, ramp.as_deref(), point(from), point(to), ends);
                CGContext::restore_g_state(c);
            }
        }
    }

    /* One shape in the context's own units, along it with round ends, or at a stroke of 0
       filled. */
    pub fn path(&self, cg: &CGContext, shape: &Shape, stroke: f32, fill: &Fill, whole: CGRect) {
        let c = Some(cg);
        CGContext::save_g_state(c);
        CGContext::begin_path(c);
        for s in &shape.0 {
            match *s {
                Seg::Move(p) => CGContext::move_to_point(c, p.0 as CGFloat, p.1 as CGFloat),
                Seg::Line(p) => CGContext::add_line_to_point(c, p.0 as CGFloat, p.1 as CGFloat),
                Seg::Curve(a, b, p) => CGContext::add_curve_to_point(
                    c,
                    a.0 as CGFloat,
                    a.1 as CGFloat,
                    b.0 as CGFloat,
                    b.1 as CGFloat,
                    p.0 as CGFloat,
                    p.1 as CGFloat,
                ),
                Seg::Close => CGContext::close_path(c),
            }
        }
        CGContext::set_line_cap(c, CGLineCap::Round);
        CGContext::set_line_join(c, CGLineJoin::Round);
        self.pour(cg, fill, whole, (stroke > 0.0).then_some(stroke as CGFloat));
        CGContext::restore_g_state(c);
    }

    /* The system's font at its logical size, never at the pixels': San Francisco spaces and
       cuts its letters by the size asked for, so a line is made small and drawn larger. */
    fn font(&self, style: Style) -> Retained<NSFont> {
        let key = (style.size, style.weight);
        if let Some((_, f)) = self.fonts.borrow().iter().find(|(k, _)| *k == key) {
            return f.clone();
        }
        let weight = unsafe {
            match style.weight {
                700.. => NSFontWeightBold,
                600.. => NSFontWeightSemibold,
                500.. => NSFontWeightMedium,
                _ => NSFontWeightRegular,
            }
        };
        let f = NSFont::systemFontOfSize_weight(style.size as CGFloat, weight);
        self.fonts.borrow_mut().push((key, f.clone()));
        f
    }

    fn line(&self, text: &str, style: Style, ink: Color) -> Option<CFRetained<CTLine>> {
        let font = self.font(style);
        let font = as_ct(&font);
        let ink = color(ink);
        let keys: [&CFString; 2] = unsafe { [kCTFontAttributeName, kCTForegroundColorAttributeName] };
        let values: [&CFType; 2] = [font.as_ref(), ink.as_ref()];
        let looks = CFDictionary::from_slices(&keys, &values);
        let words = CFString::from_str(text);
        let s = unsafe { CFAttributedString::new(None, Some(&words), Some(looks.as_opaque())) }?;
        Some(unsafe { CTLine::with_attributed_string(&s) })
    }

    #[allow(clippy::too_many_arguments)]
    fn text(&self, cg: &CGContext, text: &str, r: CGRect, style: Style, ink: Color, align: Align, scale: f32) {
        let k = scale as CGFloat;
        let room = r.size.width / k;
        let Some(mut line) = self.line(text, style, ink) else { return };
        if width_of(&line) > room {
            /* no room for the dots themselves draws nothing */
            let dots = self.line("\u{2026}", style, ink);
            match unsafe { line.truncated_line(room, CTLineTruncationType::End, dots.as_deref()) } {
                Some(short) => line = short,
                None => return,
            }
        }
        let spare = room - width_of(&line);
        let x = match align {
            Align::Left => 0.0,
            Align::Center => spare / 2.0,
            Align::Right => spare,
        };
        /* the style's own font places the line, so an emoji in it moves nothing */
        let font = self.font(style);
        let font = as_ct(&font);
        let (up, down) = unsafe { (font.ascent(), font.descent()) };
        let base = (r.origin.y + r.size.height / 2.0 + (up - down) / 2.0 * k).round();
        let c = Some(cg);
        CGContext::save_g_state(c);
        /* Core Text draws upwards */
        CGContext::translate_ctm(c, r.origin.x + x * k, base);
        CGContext::scale_ctm(c, k, -k);
        CGContext::set_text_matrix(c, unsafe { objc2_core_graphics::CGAffineTransformIdentity });
        CGContext::set_text_position(c, 0.0, 0.0);
        unsafe { line.draw(cg) };
        CGContext::restore_g_state(c);
    }
}

impl Measure for Painter {
    fn width(&self, text: &str, style: Style, scale: f32) -> i32 {
        self.line(text, style, 0.into()).map_or(0, |l| (width_of(&l) * scale as f64).ceil() as i32)
    }
}

/* NSFont and CTFont are one object under two names (Apple calls it toll-free bridged) */
fn as_ct(font: &NSFont) -> &CTFont {
    unsafe { &*(font as *const NSFont).cast::<CTFont>() }
}

fn width_of(line: &CTLine) -> f64 {
    unsafe { line.typographic_bounds(null_mut(), null_mut(), null_mut()) }
}

fn rect(x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat) -> CGRect {
    CGRect { origin: CGPoint { x, y }, size: CGSize { width, height } }
}

fn edges(r: &Rect) -> CGRect {
    rect(r.l as CGFloat, r.t as CGFloat, (r.r - r.l).max(0) as CGFloat, (r.b - r.t).max(0) as CGFloat)
}

/* the path of a rounded rectangle; Core Graphics stops the program at a radius over half the side */
fn round_rect(cg: &CGContext, r: CGRect, radius: CGFloat) {
    CGContext::begin_path(Some(cg));
    let radius = radius.min(r.size.width / 2.0).min(r.size.height / 2.0);
    if radius <= 0.0 {
        CGContext::add_rect(Some(cg), r);
        return;
    }
    let path = unsafe { CGPath::with_rounded_rect(r, radius, radius, null()) };
    CGContext::add_path(Some(cg), Some(&path));
}

fn rgba(c: Color) -> [CGFloat; 4] {
    let part = |shift: u32| ((c.rgb >> shift) & 0xFF) as CGFloat / 255.0;
    [part(16), part(8), part(0), c.alpha as CGFloat]
}

fn color(c: Color) -> CFRetained<CGColor> {
    let [r, g, b, a] = rgba(c);
    CGColor::new_srgb(r, g, b, a)
}
