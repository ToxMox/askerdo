/* The drawing list both of the tray's windows are made of (docs/t3/mac.md, way A):
 * popup.rs and console_view.rs fill one, and each system's painter draws it. No
 * system type in here. Sizes are device pixels, and a text style's are logical.
 */

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Rect {
    pub l: i32,
    pub t: i32,
    pub r: i32,
    pub b: i32,
}

impl Rect {
    pub fn has(&self, x: i32, y: i32) -> bool {
        x >= self.l && x < self.r && y >= self.t && y < self.b
    }
}

pub fn scale_of(dpi: u32) -> f32 {
    if dpi == 0 { 1.0 } else { dpi as f32 / 96.0 }
}

/* ---- colours ------------------------------------------------------------- */

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Color {
    /* 0xRRGGBB */
    pub rgb: u32,
    pub alpha: f32,
}

impl From<u32> for Color {
    fn from(rgb: u32) -> Color {
        Color { rgb, alpha: 1.0 }
    }
}

#[derive(Clone, PartialEq, Debug)]
pub enum Fill {
    Flat(Color),
    /* a straight gradient between two points, each a share of the shape's own box */
    Gradient { from: (f32, f32), to: (f32, f32), stops: Vec<(f32, Color)> },
}

impl From<u32> for Fill {
    fn from(rgb: u32) -> Fill {
        Fill::Flat(rgb.into())
    }
}

impl From<Color> for Fill {
    fn from(c: Color) -> Fill {
        Fill::Flat(c)
    }
}

/* ---- text ---------------------------------------------------------------- */

/* A text style in the system's own font: a logical size and a weight (400 to 700). */
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Style {
    pub size: i32,
    pub weight: i32,
}

impl Style {
    pub const fn new(size: i32, weight: i32) -> Style {
        Style { size, weight }
    }

    /* whole pixels, so one style is one size on a screen */
    pub fn px(self, scale: f32) -> i32 {
        (self.size as f32 * scale).round() as i32
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Align {
    Left,
    Center,
    Right,
}

/* What a layout asks of the painter's system: how wide one line is, device pixels. */
pub trait Measure {
    fn width(&self, text: &str, style: Style, scale: f32) -> i32;
}

/* Whether a line may break between two characters with no space there: Chinese and
   Japanese put none, and never start a line with a closing mark nor end one with an
   opening one. A joined word breaks after its hyphen, an id does not. */
fn breaks(before: char, after: char) -> bool {
    let wide = |c: char| ('\u{2E80}'..='\u{9FFF}').contains(&c) || ('\u{F900}'..='\u{FAFF}').contains(&c) || ('\u{FF00}'..='\u{FF60}').contains(&c);
    before == '-' && after.is_alphabetic() || (wide(before) || wide(after)) && !"、。，．！？：；）」』】》〉,.!?:;)]}".contains(after) && !"（「『【《〈([{".contains(before)
}

/* `text` as at most `max` lines of `width`, the first of `first`: each breaks at a space or between two wide
   characters (or mid-word for a word wider than the line), and the last is the rest, which
   the painter ends with an ellipsis when it still overflows. */
pub fn wrap(text: &str, first: i32, width: i32, max: usize, measure: &dyn Fn(&str) -> i32) -> Vec<String> {
    let mut rest = text.trim();
    let mut out = Vec::new();
    while out.len() + 1 < max && !rest.is_empty() {
        let width = if out.is_empty() { first } else { width };
        if measure(rest) <= width {
            break;
        }
        let (mut word, mut any) = (0, rest.chars().next().map_or(0, char::len_utf8));
        let mut before = ' ';
        for (at, c) in rest.char_indices() {
            if at > 0 {
                if measure(rest[..at].trim_end()) > width {
                    break;
                }
                any = at;
                if c == ' ' || breaks(before, c) {
                    word = at;
                }
            }
            before = c;
        }
        let used = if word > 0 { word } else { any };
        out.push(rest[..used].trim_end().to_string());
        rest = rest[used..].trim();
    }
    if !rest.is_empty() || out.is_empty() {
        out.push(rest.to_string());
    }
    out
}

/* ---- shapes -------------------------------------------------------------- */

type P = (f32, f32);

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Seg {
    Move(P),
    Line(P),
    Curve(P, P, P),
    Close,
}

/* A shape made by hand or read from SVG path data, in device pixels once placed. */
#[derive(Clone, PartialEq, Debug, Default)]
pub struct Shape(pub Vec<Seg>);

impl Shape {
    /* SVG path data `k` times its size, its zero point at `at` */
    pub fn read(data: &str, k: f32, at: P) -> Shape {
        let p = |p: P| (at.0 + k * p.0, at.1 + k * p.1);
        Shape(segments(data).into_iter().map(|s| match s {
            Seg::Move(a) => Seg::Move(p(a)),
            Seg::Line(a) => Seg::Line(p(a)),
            Seg::Curve(a, b, c) => Seg::Curve(p(a), p(b), p(c)),
            Seg::Close => Seg::Close,
        }).collect())
    }

    pub fn from(at: P) -> Shape {
        Shape(vec![Seg::Move(at)])
    }

    pub fn to(mut self, at: P) -> Shape {
        self.0.push(Seg::Line(at));
        self
    }

    /* round the corner at `by` to `to`, the curve of the mark's own bubble */
    pub fn round(mut self, from: P, by: P, to: P) -> Shape {
        let pull = |p: P| (p.0 + (by.0 - p.0) * 2.0 / 3.0, p.1 + (by.1 - p.1) * 2.0 / 3.0);
        self.0.push(Seg::Line(from));
        self.0.push(Seg::Curve(pull(from), pull(to), to));
        self
    }

    pub fn close(mut self) -> Shape {
        self.0.push(Seg::Close);
        self
    }

    /* along a circle of `r` to `to`, clockwise, a half turn at most */
    pub fn arc(mut self, r: f32, to: P) -> Shape {
        let from = match self.0.last() {
            Some(Seg::Move(p) | Seg::Line(p) | Seg::Curve(_, _, p)) => *p,
            _ => to,
        };
        arc(&mut self.0, from, to, &[r, r, 0.0, 0.0, 1.0]);
        self
    }

    pub fn circle(at: P, r: f32) -> Shape {
        Shape::read("M1 0A1 1 0 0 1 -1 0A1 1 0 0 1 1 0Z", r, at)
    }
}

/* SVG path data (M L H V C S A Z, either case) as moves, lines and curves; empty for
   data that does not read. */
pub fn segments(data: &str) -> Vec<Seg> {
    read_path(data).unwrap_or_default()
}

fn read_path(data: &str) -> Option<Vec<Seg>> {
    let mut out: Vec<Seg> = Vec::new();
    let mut rest = data.trim_start();
    let (mut at, mut start): (P, P) = ((0.0, 0.0), (0.0, 0.0));
    while let Some(c) = rest.chars().next() {
        if !c.is_ascii_alphabetic() {
            return None;
        }
        rest = &rest[1..];
        let end = rest.find(|c: char| c.is_ascii_alphabetic()).unwrap_or(rest.len());
        let n = numbers(&rest[..end])?;
        rest = &rest[end..];
        let by = if c.is_ascii_lowercase() { 1.0 } else { 0.0 };
        let size = match c.to_ascii_uppercase() {
            'M' | 'L' => 2,
            'H' | 'V' => 1,
            'C' => 6,
            'S' => 4,
            'A' => 7,
            'Z' if n.is_empty() => {
                out.push(Seg::Close);
                at = start;
                continue;
            }
            _ => return None,
        };
        if n.is_empty() || n.len() % size != 0 {
            return None;
        }
        for (i, a) in n.chunks(size).enumerate() {
            let p = |k: usize| (a[k] + by * at.0, a[k + 1] + by * at.1);
            match c.to_ascii_uppercase() {
                'M' if i == 0 => {
                    at = p(0);
                    start = at;
                    out.push(Seg::Move(at));
                }
                'M' | 'L' => {
                    at = p(0);
                    out.push(Seg::Line(at));
                }
                'H' => {
                    at.0 = a[0] + by * at.0;
                    out.push(Seg::Line(at));
                }
                'V' => {
                    at.1 = a[0] + by * at.1;
                    out.push(Seg::Line(at));
                }
                'C' => {
                    out.push(Seg::Curve(p(0), p(2), p(4)));
                    at = p(4);
                }
                'S' => {
                    let first = match out.last() {
                        Some(Seg::Curve(_, c, _)) => (2.0 * at.0 - c.0, 2.0 * at.1 - c.1),
                        _ => at,
                    };
                    out.push(Seg::Curve(first, p(0), p(2)));
                    at = p(2);
                }
                _ => {
                    let to = p(5);
                    arc(&mut out, at, to, a);
                    at = to;
                }
            }
        }
    }
    matches!(out.first(), Some(Seg::Move(_))).then_some(out)
}

/* the numbers of one command: apart by spaces, commas, a sign or a second point */
fn numbers(s: &str) -> Option<Vec<f32>> {
    let mut out = Vec::new();
    let mut from = 0;
    let mut push = |word: &str| -> Option<()> {
        if !word.is_empty() {
            out.push(word.parse().ok()?);
        }
        Some(())
    };
    for (i, c) in s.char_indices() {
        let split = c == '-' || (c == '.' && s[from..i].contains('.'));
        if c == ',' || c.is_whitespace() || split {
            push(&s[from..i])?;
            from = if split { i } else { i + 1 };
        }
    }
    push(&s[from..])?;
    Some(out)
}

/* An SVG arc as curves of a quarter turn at most, by the SVG notes' own formula. */
fn arc(out: &mut Vec<Seg>, from: P, to: P, a: &[f32]) {
    let (mut rx, mut ry) = (a[0].abs(), a[1].abs());
    if rx == 0.0 || ry == 0.0 || from == to {
        out.push(Seg::Line(to));
        return;
    }
    let (sin, cos) = a[2].to_radians().sin_cos();
    let (dx, dy) = ((from.0 - to.0) / 2.0, (from.1 - to.1) / 2.0);
    let (x, y) = (cos * dx + sin * dy, cos * dy - sin * dx);
    let grow = (x / rx).powi(2) + (y / ry).powi(2);
    if grow > 1.0 {
        rx *= grow.sqrt();
        ry *= grow.sqrt();
    }
    let k = (rx * y).powi(2) + (ry * x).powi(2);
    let side = if (a[3] != 0.0) == (a[4] != 0.0) { -1.0 } else { 1.0 };
    let f = side * (((rx * ry).powi(2) - k).max(0.0) / k).sqrt();
    let (ux, uy) = (f * rx * y / ry, -f * ry * x / rx);
    let mid = (cos * ux - sin * uy + (from.0 + to.0) / 2.0, sin * ux + cos * uy + (from.1 + to.1) / 2.0);
    let first = ((y - uy) / ry).atan2((x - ux) / rx);
    let mut turn = ((-y - uy) / ry).atan2((-x - ux) / rx) - first;
    let full = std::f32::consts::TAU;
    if a[4] != 0.0 && turn < 0.0 {
        turn += full;
    } else if a[4] == 0.0 && turn > 0.0 {
        turn -= full;
    }
    let count = (turn.abs() / (full / 4.0) - 0.001).ceil().max(1.0);
    let step = turn / count;
    let pull = 4.0 / 3.0 * (step / 4.0).tan();
    /* a point of the unit circle, out in the arc's own ellipse */
    let place = |u: f32, v: f32| (mid.0 + cos * rx * u - sin * ry * v, mid.1 + sin * rx * u + cos * ry * v);
    for n in 0..count as i32 {
        let ((s1, c1), (s2, c2)) = ((first + n as f32 * step).sin_cos(), (first + (n + 1) as f32 * step).sin_cos());
        let end = if n + 1 == count as i32 { to } else { place(c2, s2) };
        out.push(Seg::Curve(place(c1 - pull * s1, s1 + pull * c1), place(c2 + pull * s2, s2 - pull * c2), end));
    }
}

/* ---- the list ------------------------------------------------------------ */

pub enum Op {
    /* a rounded rectangle; the border lies inside the rect */
    Box { rect: Rect, radius: f32, fill: Option<Fill>, border: Option<(f32, Color)> },
    /* a shape filled, then drawn along with round ends; a gradient's shares are of `area` */
    Path { shape: Shape, area: Rect, fill: Option<Fill>, line: Option<(f32, Fill)> },
    /* one line, centred in the rect's height, ending in an ellipsis when it is too wide */
    Text { text: String, rect: Rect, style: Style, color: Color, align: Align },
    /* everything up to the matching Unclip stays inside the rounded rect */
    Clip { rect: Rect, radius: f32 },
    Unclip,
}

pub struct Scene {
    pub width: i32,
    pub height: i32,
    pub scale: f32,
    /* None leaves the back see-through, for a window with its own shape */
    pub back: Option<Color>,
    pub ops: Vec<Op>,
}

impl Scene {
    pub fn new(width: i32, height: i32, scale: f32, back: Option<Color>) -> Scene {
        Scene { width, height, scale, back, ops: Vec::new() }
    }

    pub fn fill(&mut self, rect: Rect, fill: impl Into<Fill>) {
        self.ops.push(Op::Box { rect, radius: 0.0, fill: Some(fill.into()), border: None });
    }

    pub fn shape(&mut self, shape: Shape, fill: impl Into<Fill>) {
        self.ops.push(Op::Path { shape, area: Rect::default(), fill: Some(fill.into()), line: None });
    }

    pub fn line(&mut self, shape: Shape, width: f32, color: impl Into<Fill>) {
        self.ops.push(Op::Path { shape, area: Rect::default(), fill: None, line: Some((width, color.into())) });
    }

    pub fn text(&mut self, text: &str, rect: Rect, style: Style, color: impl Into<Color>, align: Align) {
        self.ops.push(Op::Text { text: text.to_string(), rect, style, color: color.into(), align });
    }

    /* Runs of different styles after one another on one line, from the left. */
    pub fn runs(&mut self, runs: &[(&str, Style, u32)], mut rect: Rect, m: &dyn Measure) {
        for (text, style, color) in runs {
            if rect.l >= rect.r {
                break;
            }
            self.text(text, rect, *style, *color, Align::Left);
            rect.l += m.width(text, *style, self.scale);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wrap_breaks_at_a_space_and_hands_the_rest_to_the_last_line() {
        let mono = |s: &str| s.chars().count() as i32 * 7;
        let two = |s: &str, width: i32| wrap(s, width, width, 2, &mono);
        assert_eq!(two("short", 100), vec!["short"]);
        assert_eq!(two("", 100), vec![""]);
        /* 14 chars fit in 100 px */
        assert_eq!(two("one two three four five", 100), vec!["one two three", "four five"]);
        assert_eq!(two("abcdefghijklmnopqrstuvwxyz end", 100), vec!["abcdefghijklmn", "opqrstuvwxyz end"]);
        assert_eq!(two(&"word ".repeat(40), 100).len(), 2, "never a third line; the painter ends line two with an ellipsis");
        assert_eq!(wrap(&"word ".repeat(40), 100, 100, 3, &mono).len(), 3);
        assert_eq!(two("\u{00E9}\u{00E9}\u{00E9}", 14), vec!["\u{00E9}\u{00E9}", "\u{00E9}"], "cuts on a char boundary");
        assert_eq!(two("Q41 潮汐表应该显示过去", 63), vec!["Q41 潮汐表应该", "显示过去"], "Chinese has no spaces to wait for");
        assert_eq!(two("潮汐表应该，显示", 35), vec!["潮汐表应", "该，显示"], "a line never starts with a comma");
    }

    #[test]
    fn a_path_from_an_art_file_reads() {
        /* the mark's own check, with numbers that touch */
        assert_eq!(
            segments("M22.8,30.6l6.2,6.2,11.4-12"),
            vec![Seg::Move((22.8, 30.6)), Seg::Line((29.0, 36.8)), Seg::Line((40.4, 24.8))]
        );
        /* a circle as two arcs stays on its circle and closes where it began */
        let ring = segments("M10 5A5 5 0 0 1 0 5A5 5 0 0 1 10 5Z");
        assert_eq!(ring.len(), 6);
        for s in &ring {
            if let Seg::Curve(_, _, p) = s {
                assert!(((p.0 - 5.0).hypot(p.1 - 5.0) - 5.0).abs() < 0.001, "{p:?}");
            }
        }
        assert!(segments("M1 2 L3").is_empty() && segments("L1 2").is_empty(), "broken data draws nothing");
    }
}
