/* A drawing list into a PNG through the system's own painter, for the previews: a
 * bitmap in memory, no window. */
use std::io::Write;

use crate::paint::Painter;
use crate::scene::Scene;

#[cfg(windows)]
pub fn painter() -> Painter {
    Painter::new().expect("Direct2D is here")
}

#[cfg(target_os = "macos")]
pub fn painter() -> Painter {
    Painter::new()
}

/* `desk` is what shows through where the scene draws nothing, with a margin of it around. */
pub fn write(painter: &Painter, scene: &Scene, desk: u32, out: &str) {
    let (w, h) = (scene.width as usize, scene.height as usize);
    let m = (16.0 * scene.scale) as usize;
    let (dw, dh) = (w + 2 * m, h + 2 * m);
    let under = desk.to_le_bytes();
    let mut all: Vec<u8> = under.iter().copied().cycle().take(dw * dh * 4).collect();
    let drawn = pixels(painter, scene);
    for (n, p) in drawn.chunks_exact(4).enumerate() {
        let to = ((n / w + m) * dw + n % w + m) * 4;
        for c in 0..3 {
            all[to + c] = (p[c] as u32 + under[c] as u32 * (255 - p[3] as u32) / 255).min(255) as u8;
        }
    }
    png(dw, dh, &all, out);
}

/* BGRA bytes, top row first */
#[cfg(windows)]
fn pixels(painter: &Painter, scene: &Scene) -> Vec<u8> {
    painter.image(scene).expect("the scene was drawn").bytes().to_vec()
}

#[cfg(target_os = "macos")]
fn pixels(painter: &Painter, scene: &Scene) -> Vec<u8> {
    let cg = crate::paint::bitmap(scene.width as usize, scene.height as usize).expect("a bitmap");
    painter.paint(&cg, scene);
    bytes(&cg)
}

/* what a bitmap of paint.rs holds */
#[cfg(target_os = "macos")]
pub fn bytes(cg: &objc2_core_graphics::CGContext) -> Vec<u8> {
    use objc2_core_graphics::{CGBitmapContextGetBytesPerRow, CGBitmapContextGetData, CGBitmapContextGetHeight};
    let len = CGBitmapContextGetBytesPerRow(Some(cg)) * CGBitmapContextGetHeight(Some(cg));
    unsafe { std::slice::from_raw_parts(CGBitmapContextGetData(Some(cg)) as *const u8, len).to_vec() }
}

pub fn png(w: usize, h: usize, bgra: &[u8], out: &str) {
    let png = encode(w as u32, h as u32, bgra);
    std::fs::File::create(out)
        .and_then(|mut f| f.write_all(&png))
        .expect("the PNG was written");
    println!("{out}: {w}x{h}");
}

/* ---- a stored-deflate PNG, enough for a preview ------------------------- */

fn encode(w: u32, h: u32, bgra: &[u8]) -> Vec<u8> {
    let mut raw = Vec::with_capacity((w * h * 3 + h) as usize);
    for y in 0..h {
        raw.push(0);
        for x in 0..w {
            let i = ((y * w + x) * 4) as usize;
            raw.extend_from_slice(&[bgra[i + 2], bgra[i + 1], bgra[i]]);
        }
    }
    let mut z = vec![0x78, 0x01];
    for (n, block) in raw.chunks(65535).enumerate() {
        let last = (n + 1) * 65535 >= raw.len();
        z.push(last as u8);
        let len = block.len() as u16;
        z.extend_from_slice(&len.to_le_bytes());
        z.extend_from_slice(&(!len).to_le_bytes());
        z.extend_from_slice(block);
    }
    z.extend_from_slice(&adler(&raw).to_be_bytes());

    let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
    chunk(&mut png, b"IHDR", &ihdr);
    chunk(&mut png, b"IDAT", &z);
    chunk(&mut png, b"IEND", &[]);
    png
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let mut body = kind.to_vec();
    body.extend_from_slice(data);
    out.extend_from_slice(&body);
    out.extend_from_slice(&crc(&body).to_be_bytes());
}

fn crc(data: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &b in data {
        c ^= b as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}

fn adler(data: &[u8]) -> u32 {
    let (mut a, mut b) = (1u32, 0u32);
    for &x in data {
        a = (a + x as u32) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}
