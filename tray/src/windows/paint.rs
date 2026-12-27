/* The drawing list on Windows: Direct2D shapes and DirectWrite text into a bitmap in
 * memory, which a window shows and a preview saves. Always Direct2D's software way: it is the one
 * way a PC with no graphics card has, and the graphics driver would cost the tray
 * some 50 MB (measured) for small windows that stand still.
 */
use std::cell::{Cell, RefCell};
use std::ffi::c_void;
use std::mem::ManuallyDrop;
use std::rc::Rc;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{E_FAIL, RECT};
use windows::Win32::Graphics::Direct2D::Common::{
    D2D_RECT_F, D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_BEZIER_SEGMENT, D2D1_COLOR_F,
    D2D1_FIGURE_BEGIN_FILLED, D2D1_FIGURE_END_CLOSED, D2D1_FIGURE_END_OPEN, D2D1_FILL_MODE_WINDING,
    D2D1_GRADIENT_STOP, D2D1_PIXEL_FORMAT,
};
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Gdi::HDC;
use windows::core::{GUID, HRESULT, Interface, PCWSTR, Result, w};
use windows_numerics::{Matrix3x2, Vector2};
use windows_sys::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject, GdiFlush,
    HGDIOBJ, SelectObject,
};
use windows_sys::Win32::Globalization::GetUserDefaultLocaleName;
use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW};
use windows_sys::Win32::System::Memory::{HeapOptimizeResources, HeapSetInformation};

use crate::scene::{Align, Color, Fill, Measure, Op, Rect, Scene, Seg, Shape, Style};

/* Segoe UI's own ascent and line height, a share of its size: every line stands the
   same, whatever font an emoji or a symbol in it comes from */
const ASCENT: f32 = 1.079;
const LINE: f32 = 1.33;
const IDLE: Duration = Duration::from_secs(2);

pub struct Painter {
    d2d: ID2D1Factory,
    dwrite: IDWriteFactory,
    locale: Vec<u16>,
    round: ID2D1StrokeStyle,
    target: RefCell<Option<ID2D1DCRenderTarget>>,
    /* one format per size and weight */
    formats: RefCell<Vec<((i32, i32), IDWriteTextFormat)>>,
    used: Cell<Instant>,
}

thread_local! {
    static PAINTER: RefCell<Option<Rc<Painter>>> = const { RefCell::new(None) };
}

/* The message loop's one painter, made when a window first needs it. */
pub fn painter() -> Result<Rc<Painter>> {
    PAINTER.with(|c| {
        let mut held = c.borrow_mut();
        if held.is_none() {
            *held = Some(Rc::new(Painter::new()?));
        }
        held.clone().ok_or(E_FAIL.into())
    })
}

/* Lets the painter go, and the 5 to 10 MB it holds; the next paint makes another in
   some 10 ms. */
pub fn rest() {
    PAINTER.with(|c| *c.borrow_mut() = None);
    /* the heaps keep some 2 MB of what it freed until asked */
    let version_and_flags = [1u32, 0];
    unsafe { HeapSetInformation(std::ptr::null_mut(), HeapOptimizeResources, version_and_flags.as_ptr().cast(), 8) };
}

/* The same once nothing was drawn for a while: a blocking card can stay up all day. */
pub fn rest_when_idle() {
    let idle = PAINTER.with(|c| c.borrow().as_ref().is_some_and(|p| p.used.get().elapsed() > IDLE));
    if idle {
        rest();
    }
}

/* A factory out of its system library, found by name: linked, both libraries would
   load at every start of the tray, long before anything is drawn. */
unsafe fn entry(library: PCWSTR, name: &core::ffi::CStr) -> Result<unsafe extern "system" fn() -> isize> {
    unsafe {
        let lib = LoadLibraryExW(library.0, std::ptr::null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32);
        GetProcAddress(lib, name.as_ptr().cast()).ok_or_else(windows::core::Error::from_thread)
    }
}

type MakeD2d = unsafe extern "system" fn(D2D1_FACTORY_TYPE, *const GUID, *const D2D1_FACTORY_OPTIONS, *mut *mut c_void) -> HRESULT;
type MakeDwrite = unsafe extern "system" fn(DWRITE_FACTORY_TYPE, *const GUID, *mut *mut c_void) -> HRESULT;

impl Painter {
    pub fn new() -> Result<Painter> {
        unsafe {
            let make: MakeD2d = std::mem::transmute(entry(w!("d2d1.dll"), c"D2D1CreateFactory")?);
            let mut raw = std::ptr::null_mut();
            make(D2D1_FACTORY_TYPE_SINGLE_THREADED, &ID2D1Factory::IID, std::ptr::null(), &mut raw).ok()?;
            let d2d = ID2D1Factory::from_raw(raw);
            let make: MakeDwrite = std::mem::transmute(entry(w!("dwrite.dll"), c"DWriteCreateFactory")?);
            let mut raw = std::ptr::null_mut();
            make(DWRITE_FACTORY_TYPE_SHARED, &IDWriteFactory::IID, &mut raw).ok()?;
            let dwrite = IDWriteFactory::from_raw(raw);
            let round = d2d.CreateStrokeStyle(
                &D2D1_STROKE_STYLE_PROPERTIES {
                    startCap: D2D1_CAP_STYLE_ROUND,
                    endCap: D2D1_CAP_STYLE_ROUND,
                    dashCap: D2D1_CAP_STYLE_ROUND,
                    lineJoin: D2D1_LINE_JOIN_ROUND,
                    miterLimit: 10.0,
                    dashStyle: D2D1_DASH_STYLE_SOLID,
                    dashOffset: 0.0,
                },
                None,
            )?;
            let mut locale = vec![0u16; 85];
            GetUserDefaultLocaleName(locale.as_mut_ptr(), locale.len() as i32);
            Ok(Painter { d2d, dwrite, locale, round, target: RefCell::default(), formats: RefCell::default(), used: Cell::new(Instant::now()) })
        }
    }

    fn target(&self) -> Result<ID2D1DCRenderTarget> {
        if let Some(t) = self.target.borrow().as_ref() {
            return Ok(t.clone());
        }
        let made = unsafe {
            self.d2d.CreateDCRenderTarget(&D2D1_RENDER_TARGET_PROPERTIES {
                r#type: D2D1_RENDER_TARGET_TYPE_SOFTWARE,
                pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED },
                /* one unit is one device pixel */
                dpiX: 96.0,
                dpiY: 96.0,
                usage: D2D1_RENDER_TARGET_USAGE_NONE,
                minLevel: D2D1_FEATURE_LEVEL_DEFAULT,
            })?
        };
        *self.target.borrow_mut() = Some(made.clone());
        Ok(made)
    }

    fn format(&self, style: Style, px: i32) -> Result<IDWriteTextFormat> {
        let key = (px, style.weight);
        if let Some((_, f)) = self.formats.borrow().iter().find(|(k, _)| *k == key) {
            return Ok(f.clone());
        }
        let size = px as f32;
        let f = unsafe {
            let f = self.dwrite.CreateTextFormat(
                w!("Segoe UI"),
                None,
                DWRITE_FONT_WEIGHT(style.weight),
                DWRITE_FONT_STYLE_NORMAL,
                DWRITE_FONT_STRETCH_NORMAL,
                size,
                PCWSTR(self.locale.as_ptr()),
            )?;
            f.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
            f.SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER)?;
            f.SetLineSpacing(DWRITE_LINE_SPACING_METHOD_UNIFORM, LINE * size, ASCENT * size)?;
            let dots = self.dwrite.CreateEllipsisTrimmingSign(&f)?;
            f.SetTrimming(&DWRITE_TRIMMING { granularity: DWRITE_TRIMMING_GRANULARITY_CHARACTER, delimiter: 0, delimiterCount: 0 }, &dots)?;
            f
        };
        self.formats.borrow_mut().push((key, f.clone()));
        Ok(f)
    }

    fn line(&self, text: &str, style: Style, scale: f32, width: f32, height: f32) -> Result<IDWriteTextLayout> {
        let wide: Vec<u16> = text.encode_utf16().collect();
        unsafe {
            self.dwrite.CreateTextLayout(&wide, &self.format(style, style.px(scale))?, width, height)
        }
    }

    pub fn image(&self, scene: &Scene) -> Result<Image> {
        self.used.set(Instant::now());
        let image = Image::new(scene.width, scene.height)?;
        let mut drawn = unsafe { self.once(image.dc, scene) };
        if drawn.is_err() {
            /* a lost target is made anew at once: the window is not asked to paint again */
            *self.target.borrow_mut() = None;
            drawn = unsafe { self.once(image.dc, scene) };
        }
        if drawn.is_err() {
            *self.target.borrow_mut() = None;
        }
        unsafe { GdiFlush() };
        drawn.map(|()| image)
    }

    unsafe fn once(&self, dc: *mut c_void, scene: &Scene) -> Result<()> {
        let t = self.target()?;
        unsafe {
            t.BindDC(HDC(dc), &RECT { left: 0, top: 0, right: scene.width.max(1), bottom: scene.height.max(1) })?;
            t.BeginDraw();
            t.SetTransform(&Matrix3x2::identity());
            t.Clear(Some(&scene.back.map_or(D2D1_COLOR_F::default(), color)));
            /* text smoothed by colour stripes needs a solid back under it */
            t.SetTextAntialiasMode(if scene.back.is_some() { D2D1_TEXT_ANTIALIAS_MODE_CLEARTYPE } else { D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE });
            self.ops(&t, scene).and(t.EndDraw(None, None))
        }
    }

    unsafe fn ops(&self, t: &ID2D1RenderTarget, scene: &Scene) -> Result<()> {
        /* what each open clip was pushed as: a layer when it is rounded */
        let mut clips: Vec<bool> = Vec::new();
        for op in &scene.ops {
            unsafe {
                match op {
                    Op::Box { rect, radius, fill, border } => {
                        let r = edges(rect);
                        if let Some(f) = fill {
                            let b = brush(t, f, r)?;
                            if *radius > 0.0 {
                                t.FillRoundedRectangle(&D2D1_ROUNDED_RECT { rect: r, radiusX: *radius, radiusY: *radius }, &b);
                            } else {
                                t.FillRectangle(&r, &b);
                            }
                        }
                        if let Some((width, c)) = border {
                            let b = brush(t, &Fill::Flat(*c), r)?;
                            let half = width / 2.0;
                            let rect = D2D_RECT_F { left: r.left + half, top: r.top + half, right: r.right - half, bottom: r.bottom - half };
                            let radius = (radius - half).max(0.0);
                            t.DrawRoundedRectangle(&D2D1_ROUNDED_RECT { rect, radiusX: radius, radiusY: radius }, &b, *width, None);
                        }
                    }
                    Op::Path { shape, area, fill, line } => {
                        let path = self.shape(shape)?;
                        if let Some(f) = fill {
                            t.FillGeometry(&path, &brush(t, f, edges(area))?, None);
                        }
                        if let Some((width, f)) = line {
                            t.DrawGeometry(&path, &brush(t, f, edges(area))?, *width, &self.round);
                        }
                    }
                    Op::Text { text, rect, style, color, align } => {
                        let r = edges(rect);
                        let (width, height) = ((r.right - r.left).max(0.0), (r.bottom - r.top).max(0.0));
                        let line = self.line(text, *style, scene.scale, width, height)?;
                        line.SetTextAlignment(match align {
                            Align::Left => DWRITE_TEXT_ALIGNMENT_LEADING,
                            Align::Center => DWRITE_TEXT_ALIGNMENT_CENTER,
                            Align::Right => DWRITE_TEXT_ALIGNMENT_TRAILING,
                        })?;
                        let b = brush(t, &Fill::Flat(*color), r)?;
                        t.DrawTextLayout(Vector2::new(r.left, r.top), &line, &b, D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT);
                    }
                    Op::Clip { rect, radius } => {
                        let r = edges(rect);
                        if *radius > 0.0 {
                            let shape = self.d2d.CreateRoundedRectangleGeometry(&D2D1_ROUNDED_RECT { rect: r, radiusX: *radius, radiusY: *radius })?;
                            let mut layer = D2D1_LAYER_PARAMETERS {
                                contentBounds: r,
                                geometricMask: ManuallyDrop::new(Some(shape.cast()?)),
                                maskAntialiasMode: D2D1_ANTIALIAS_MODE_PER_PRIMITIVE,
                                maskTransform: Matrix3x2::identity(),
                                opacity: 1.0,
                                opacityBrush: ManuallyDrop::new(None),
                                layerOptions: D2D1_LAYER_OPTIONS_NONE,
                            };
                            t.PushLayer(&layer, None);
                            ManuallyDrop::drop(&mut layer.geometricMask);
                        } else {
                            t.PushAxisAlignedClip(&r, D2D1_ANTIALIAS_MODE_ALIASED);
                        }
                        clips.push(*radius > 0.0);
                    }
                    Op::Unclip => unclip(t, clips.pop()),
                }
            }
        }
        /* an unmatched clip would fail the whole drawing */
        while let Some(c) = clips.pop() {
            unsafe { unclip(t, Some(c)) };
        }
        Ok(())
    }

    unsafe fn shape(&self, path: &Shape) -> Result<ID2D1PathGeometry> {
        unsafe {
            let shape = self.d2d.CreatePathGeometry()?;
            let sink = shape.Open()?;
            sink.SetFillMode(D2D1_FILL_MODE_WINDING);
            let mut open = false;
            let at = |p: (f32, f32)| Vector2::new(p.0, p.1);
            let mut start = (0.0, 0.0);
            for s in path.0.iter().copied() {
                /* a line straight after a close goes on from where that shape began */
                if !open && !matches!(s, Seg::Move(_) | Seg::Close) {
                    sink.BeginFigure(at(start), D2D1_FIGURE_BEGIN_FILLED);
                    open = true;
                }
                match s {
                    Seg::Move(p) => {
                        if open {
                            sink.EndFigure(D2D1_FIGURE_END_OPEN);
                        }
                        sink.BeginFigure(at(p), D2D1_FIGURE_BEGIN_FILLED);
                        open = true;
                        start = p;
                    }
                    Seg::Line(p) => sink.AddLine(at(p)),
                    Seg::Curve(a, b, p) => sink.AddBezier(&D2D1_BEZIER_SEGMENT { point1: at(a), point2: at(b), point3: at(p) }),
                    Seg::Close => {
                        if open {
                            sink.EndFigure(D2D1_FIGURE_END_CLOSED);
                        }
                        open = false;
                    }
                }
            }
            if open {
                sink.EndFigure(D2D1_FIGURE_END_OPEN);
            }
            sink.Close()?;
            Ok(shape)
        }
    }
}

/* A drawn scene as a bitmap in memory, its see-through parts kept: what a window with a
   shape of its own hands to the system. */
pub struct Image {
    pub dc: *mut c_void,
    pub width: i32,
    pub height: i32,
    bitmap: HGDIOBJ,
    before: HGDIOBJ,
    bits: *mut c_void,
}

impl Image {
    fn new(width: i32, height: i32) -> Result<Image> {
        let (width, height) = (width.max(1), height.max(1));
        unsafe {
            let dc = CreateCompatibleDC(std::ptr::null_mut());
            let mut info: BITMAPINFO = std::mem::zeroed();
            info.bmiHeader = BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..std::mem::zeroed()
            };
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
            if bitmap.is_null() {
                DeleteDC(dc);
                return Err(windows::core::Error::from_thread());
            }
            Ok(Image { dc, width, height, bitmap, before: SelectObject(dc, bitmap), bits })
        }
    }

    /* BGRA bytes, top row first, each colour already times its alpha */
    #[allow(dead_code)] // the previews read them
    pub fn bytes(&self) -> &[u8] {
        unsafe { std::slice::from_raw_parts(self.bits.cast(), (self.width * self.height * 4) as usize) }
    }
}

impl Drop for Image {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.before);
            DeleteObject(self.bitmap);
            DeleteDC(self.dc);
        }
    }
}

impl Measure for Painter {
    fn width(&self, text: &str, style: Style, scale: f32) -> i32 {
        let mut m = DWRITE_TEXT_METRICS::default();
        let read = self.line(text, style, scale, f32::MAX, 0.0).and_then(|l| unsafe { l.GetMetrics(&mut m) });
        if read.is_ok() { m.widthIncludingTrailingWhitespace.ceil() as i32 } else { 0 }
    }
}

unsafe fn unclip(t: &ID2D1RenderTarget, layer: Option<bool>) {
    unsafe {
        match layer {
            Some(true) => t.PopLayer(),
            Some(false) => t.PopAxisAlignedClip(),
            None => {}
        }
    }
}

fn edges(r: &Rect) -> D2D_RECT_F {
    D2D_RECT_F { left: r.l as f32, top: r.t as f32, right: r.r as f32, bottom: r.b as f32 }
}

fn color(c: Color) -> D2D1_COLOR_F {
    let part = |shift: u32| ((c.rgb >> shift) & 0xFF) as f32 / 255.0;
    D2D1_COLOR_F { r: part(16), g: part(8), b: part(0), a: c.alpha }
}

/* the brush for a fill over `r`, the box a gradient's shares are of */
unsafe fn brush(t: &ID2D1RenderTarget, fill: &Fill, r: D2D_RECT_F) -> Result<ID2D1Brush> {
    unsafe {
        match fill {
            Fill::Flat(c) => t.CreateSolidColorBrush(&color(*c), None)?.cast(),
            Fill::Gradient { from, to, stops } => {
                let list: Vec<D2D1_GRADIENT_STOP> = stops.iter().map(|(at, c)| D2D1_GRADIENT_STOP { position: *at, color: color(*c) }).collect();
                let stops = t.CreateGradientStopCollection(&list, D2D1_GAMMA_2_2, D2D1_EXTEND_MODE_CLAMP)?;
                let at = |p: &(f32, f32)| Vector2::new(r.left + p.0 * (r.right - r.left), r.top + p.1 * (r.bottom - r.top));
                let ends = D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES { startPoint: at(from), endPoint: at(to) };
                t.CreateLinearGradientBrush(&ends, None, &stops)?.cast()
            }
        }
    }
}
