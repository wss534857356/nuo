use crate::{H, W};
use nuo_glyphs::Glyphs;
use nuo_renderer::{Brush, Primitive, Raster};
use std::collections::HashMap;
use unicode_segmentation::UnicodeSegmentation;

#[derive(Clone, Copy)]
struct Tile {
    id: u32,
    width: u32,
    height: u32,
    offset: f32,
}
#[derive(Default)]
struct Glyph {
    advance: f32,
    tiles: Vec<(u16, Tile)>,
}
struct Upload {
    tile: Tile,
    bytes: Vec<u8>,
}
pub struct Ui {
    font: Glyphs,
    glyphs: HashMap<String, Glyph>,
    serial: u32,
    pending: Vec<Upload>,
    clips: Vec<[f32; 4]>,
    current: Vec<Primitive>,
    previous: Vec<Primitive>,
}

impl Ui {
    pub fn new(font: Vec<u8>) -> Result<Self, String> {
        Ok(Self {
            font: Glyphs::new(font)?,
            glyphs: HashMap::new(),
            serial: 0,
            pending: vec![],
            clips: vec![],
            current: vec![],
            previous: vec![],
        })
    }
    pub fn begin(&mut self) {
        self.current.clear();
        self.unclip_all()
    }
    pub fn count(&self) -> usize {
        self.previous.len()
    }
    pub fn unclip_all(&mut self) {
        self.clips.clear()
    }
    fn clip_rect(&self) -> [f32; 4] {
        self.clips.last().copied().unwrap_or([0., 0., W, H])
    }
    pub fn clip(&mut self, x: f32, y: f32, w: f32, h: f32) {
        let [l, t, r, b] = self.clip_rect();
        self.clips
            .push([x.max(l), y.max(t), (x + w).min(r), (y + h).min(b)])
    }
    pub fn unclip(&mut self) {
        self.clips.pop();
    }
    fn push(&mut self, geometry: [f32; 4], color: u32, brush: Brush) {
        let item = Primitive {
            geometry,
            clip: self.clip_rect(),
            color,
            brush,
        };
        let [x, y, u, v] = item.bounds();
        if u > x && v > y {
            self.current.push(item)
        }
    }
    pub fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, radius: f32, color: u32) {
        self.push([x, y, w, h], color, Brush::Box { radius, border: 0. })
    }
    pub fn stroke(&mut self, x: f32, y: f32, w: f32, h: f32, radius: f32, border: f32, color: u32) {
        self.push([x, y, w, h], color, Brush::Box { radius, border })
    }
    pub fn line(&mut self, x: f32, y: f32, u: f32, v: f32, thickness: f32, color: u32) {
        self.push([x, y, u, v], color, Brush::Line(thickness))
    }
    pub fn circle(&mut self, x: f32, y: f32, r: f32, color: u32) {
        self.rect(x - r, y - r, 2. * r, 2. * r, r, color)
    }
    fn advance(&mut self, g: &str) -> f32 {
        if let Some(meta) = self.glyphs.get(g) {
            return meta.advance;
        }
        let advance = self.font.measure(g, 32.).unwrap_or(32.) / 32.;
        self.glyphs.insert(
            g.to_owned(),
            Glyph {
                advance,
                tiles: vec![],
            },
        );
        advance
    }
    pub fn measure(&mut self, s: &str, size: f32) -> f32 {
        s.graphemes(true).map(|g| self.advance(g) * size).sum()
    }
    fn tile(&mut self, g: &str, px: u16, bold: bool, italic: bool) -> Option<Tile> {
        let key = (px << 2) | ((bold as u16) << 1) | italic as u16;
        if let Some((_, t)) = self.glyphs.get(g)?.tiles.iter().find(|(k, _)| *k == key) {
            return Some(*t);
        }
        let mask = self.font.render(g, px as f32, 512, 0xffffffff).ok()?;
        let w = self.font.width();
        let height = self.font.height();
        let skew = if italic { height / 5 } else { 0 };
        let width = w + skew + u32::from(bold);
        let bytes = if !bold && !italic {
            mask
        } else {
            let mut pixels = vec![0; (width * height * 4) as usize];
            for y in 0..height {
                let shift = skew * (height - y) / height;
                for x in 0..w {
                    let a = mask[((y * w + x) * 4 + 3) as usize];
                    if a == 0 {
                        continue;
                    }
                    for dx in 0..=u32::from(bold) {
                        let i = ((y * width + x + shift + dx) * 4) as usize;
                        pixels[i..i + 3].fill(255);
                        pixels[i + 3] = pixels[i + 3].max(a)
                    }
                }
            }
            pixels
        };
        self.serial += 1;
        let tile = Tile {
            id: self.serial,
            width,
            height,
            offset: 2. + skew as f32 / 2.,
        };
        self.glyphs.get_mut(g)?.tiles.push((key, tile));
        self.pending.push(Upload { tile, bytes });
        Some(tile)
    }
    pub fn styled(
        &mut self,
        x: f32,
        y: f32,
        size: f32,
        color: u32,
        s: &str,
        bold: bool,
        italic: bool,
    ) -> f32 {
        let [l, t, r, b] = self.clip_rect();
        let px = size.round().clamp(14., 64.) as u16;
        let k = size / px as f32;
        let mut cursor = x;
        for g in s.graphemes(true) {
            let advance = self.advance(g) * size;
            if cursor + advance + size > l
                && cursor - size < r
                && y + size > t
                && y - size < b
                && !g.trim().is_empty()
                && let Some(tile) = self.tile(g, px, bold, italic)
            {
                let w = tile.width as f32 * k;
                let h = tile.height as f32 * k;
                self.push(
                    [
                        (cursor - tile.offset * k).round(),
                        (y - h / 2.).round(),
                        w,
                        h,
                    ],
                    color,
                    Brush::Image(tile.id),
                );
            }
            cursor += advance
        }
        cursor - x
    }
    pub fn text(&mut self, x: f32, y: f32, size: f32, color: u32, s: &str) -> f32 {
        self.styled(x, y, size, color, s, false, false)
    }
    pub fn center(&mut self, x: f32, y: f32, size: f32, color: u32, s: &str) {
        let left = x - self.measure(s, size) / 2.;
        self.text(left, y, size, color, s);
    }
    pub fn upload(&mut self, raster: &mut Raster) -> Result<bool, String> {
        for Upload { tile, bytes } in self.pending.drain(..) {
            match raster.asset(tile.id, tile.width, tile.height, &bytes) {
                Err(e) if e == "Label atlas full" => return Ok(false),
                Err(e) => return Err(e),
                Ok(()) => {}
            }
        }
        Ok(true)
    }
    pub fn reset(&mut self, raster: &mut Raster) {
        raster.clear_assets();
        self.glyphs.clear();
        self.previous.clear();
        self.serial = 0;
    }
    pub fn submit(&mut self, raster: &mut Raster) -> Result<Option<usize>, String> {
        let dirty = match damage(&self.previous, &self.current) {
            Some(area) => area,
            None => return Ok(None),
        };
        let n = raster.draw_list(&self.current, dirty)?;
        std::mem::swap(&mut self.current, &mut self.previous);
        Ok(Some(n))
    }
}

// Compare contiguous paint records. An insertion changes a range, not every
// record after it. Include old AND new bounds so moving text leaves no trails.
fn damage(old: &[Primitive], next: &[Primitive]) -> Option<Option<[usize; 4]>> {
    if old.is_empty() {
        return Some(None);
    }
    let start = old.iter().zip(next).take_while(|(a, b)| a == b).count();
    if start == old.len() && start == next.len() {
        return None;
    }
    let n = old[start..]
        .iter()
        .rev()
        .zip(next[start..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let mut area = [W, H, 0., 0.];
    for p in old[start..old.len() - n]
        .iter()
        .chain(&next[start..next.len() - n])
    {
        let [l, t, r, b] = p.bounds();
        area = [
            l.min(area[0]),
            t.min(area[1]),
            r.max(area[2]),
            b.max(area[3]),
        ];
    }
    let [l, t, r, b] = area;
    Some(Some([
        l.floor() as usize,
        t.floor() as usize,
        r.ceil() as usize,
        b.ceil() as usize,
    ]))
}
