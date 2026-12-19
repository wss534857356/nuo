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
    origin: [f32; 2],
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
const FRAME_ID: u32 = u32::MAX;
pub struct Ui {
    images: HashMap<u32, u32>,
    pub motion: crate::motion::Motion,
    scale: [f32; 2],
    font: Glyphs,
    glyphs: HashMap<String, Glyph>,
    serial: u32,
    pending: Vec<Upload>,
    clips: Vec<[f32; 4]>,
    current: Vec<Primitive>,
    previous: Vec<Primitive>,
}

impl Ui {
    pub fn new(font: Vec<u8>, [width, height]: [u32; 2]) -> Result<Self, String> {
        Ok(Self {
            motion: Default::default(),
            images: HashMap::new(),
            scale: [width as f32 / W, height as f32 / H],
            font: Glyphs::new(font)?,
            glyphs: HashMap::new(),
            serial: 0,
            pending: vec![],
            clips: vec![],
            current: vec![],
            previous: vec![],
        })
    }
    pub fn resize(&mut self, width: u32, height: u32) {
        self.scale = [width as f32 / W, height as f32 / H];
        // Old damage rectangles use a different coordinate system.
        self.previous.clear();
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
        let [sx, sy] = self.scale;
        let [x, y, a, b] = geometry;
        let brush = match brush {
            Brush::Surface {
                radius,
                opacity,
                blur,
                bottom,
            } => Brush::Surface {
                radius: radius * sy,
                opacity,
                blur: blur * sy,
                bottom,
            },
            Brush::Line(w) => Brush::Line(w * sy),
            Brush::Box { radius, border } => Brush::Box {
                radius: radius * sy,
                border: border * sy,
            },
            Brush::Image(_) | Brush::Frame(..) => brush,
        };
        self.physical([x * sx, y * sy, a * sx, b * sy], color, brush)
    }
    fn physical(&mut self, geometry: [f32; 4], color: u32, brush: Brush) {
        let [sx, sy] = self.scale;
        let [l, t, r, b] = self.clip_rect();
        let item = Primitive {
            geometry,
            clip: [
                (l * sx).round(),
                (t * sy).round(),
                (r * sx).round(),
                (b * sy).round(),
            ],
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
    pub fn layer(&mut self, r: [f32; 4], radius: f32, color: u32, opacity: f32) {
        if opacity > 0.001 {
            self.push(
                r,
                color,
                Brush::Surface {
                    radius,
                    opacity,
                    blur: 0.,
                    bottom: None,
                },
            )
        }
    }
    pub fn gradient(&mut self, r: [f32; 4], radius: f32, top: u32, bottom: u32) {
        self.push(
            r,
            top,
            Brush::Surface {
                radius,
                opacity: 1.,
                blur: 0.,
                bottom: Some(bottom),
            },
        )
    }
    pub fn shadow(&mut self, mut r: [f32; 4], radius: f32, depth: f32, alpha: f32) {
        r[1] += depth * 0.4;
        self.push(
            r,
            0x182343,
            Brush::Surface {
                radius,
                opacity: alpha,
                blur: depth,
                bottom: None,
            },
        )
    }
    pub fn feedback(&mut self, id: u64, [x, y, w, h]: [f32; 4]) -> (f32, f32) {
        let [l, t, r, b] = self.clip_rect();
        self.motion
            .feedback(id, [x.max(l), y.max(t), (x + w).min(r), (y + h).min(b)])
    }
    pub fn mark(&self) -> usize {
        self.current.len()
    }
    pub fn shift_since(&mut self, index: usize, dx: f32, dy: f32) {
        let (x, y) = ((dx * self.scale[0]).round(), (dy * self.scale[1]).round());
        if x == 0. && y == 0. {
            return;
        }
        for p in &mut self.current[index..] {
            p.geometry[0] += x;
            p.geometry[1] += y;
            if matches!(p.brush, Brush::Line(_)) {
                p.geometry[2] += x;
                p.geometry[3] += y;
            }
        }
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
        let mut mask = self.font.render(g, px as f32, 512, 0xffffffff).ok()?;
        // Preserve antialiasing while increasing the edge contrast of the
        // unhinted outlines at small sizes. No sharpening of the background.
        if px <= 24 {
            for alpha in mask.iter_mut().skip(3).step_by(4) {
                let a = *alpha as f32 / 255.;
                *alpha = ((a + 0.55 * a * (1. - a) * (2. * a - 1.)) * 255.).round() as u8;
            }
        }
        let w = self.font.width();
        let height = self.font.height();
        let skew = if italic { height / 5 } else { 0 };
        let weight = if bold && px >= 11 {
            (u32::from(px) / 22).clamp(1, 4)
        } else {
            0
        };
        let width = w + skew + weight;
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
                    for dx in 0..=weight {
                        let i = ((y * width + x + shift + dx) * 4) as usize;
                        pixels[i..i + 3].fill(255);
                        pixels[i + 3] = pixels[i + 3].max(a)
                    }
                }
            }
            pixels
        };
        // Only store the ink. A large glyph's transparent line box can
        // otherwise exhaust the shared atlas at 2x/3x display densities.
        let (mut l, mut t, mut r, mut b) = (width, height, 0, 0);
        for (i, alpha) in bytes.iter().skip(3).step_by(4).enumerate() {
            if *alpha != 0 {
                let x = i as u32 % width;
                let y = i as u32 / width;
                l = l.min(x);
                t = t.min(y);
                r = r.max(x + 1);
                b = b.max(y + 1);
            }
        }
        if l >= r || t >= b {
            return None;
        }
        let mut ink = Vec::with_capacity(((r - l) * (b - t) * 4) as usize);
        for y in t..b {
            ink.extend_from_slice(
                &bytes[((y * width + l) * 4) as usize..((y * width + r) * 4) as usize],
            );
        }
        self.serial += 1;
        let tile = Tile {
            id: self.serial,
            width: r - l,
            height: b - t,
            origin: [
                l as f32 - 2. - skew as f32 / 2.,
                t as f32 - height as f32 / 2.,
            ],
        };
        self.glyphs.get_mut(g)?.tiles.push((key, tile));
        self.pending.push(Upload { tile, bytes: ink });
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
        let [sx, sy] = self.scale;
        let px = (size * sy).round().clamp(1., 256.) as u16;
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
                // Snap the glyph's pen to the display grid, not its logical
                // advance. One atlas texel covers exactly one device pixel.
                self.physical(
                    [
                        (cursor * sx + tile.origin[0]).round(),
                        (y * sy + tile.origin[1]).round(),
                        tile.width as f32,
                        tile.height as f32,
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
    /// Cache one version per image slot. Changing the key replaces pixels in place.
    pub fn frame(
        &mut self,
        slot: u16,
        rect: [f32; 4],
        key: u32,
        [width, height]: [u32; 2],
        decode: impl FnOnce() -> Option<Vec<u8>>,
    ) -> bool {
        let id = FRAME_ID - slot as u32;
        if self.images.get(&id) != Some(&key) {
            let Some(bytes) = decode() else { return false };
            self.pending.push(Upload {
                tile: Tile {
                    id,
                    width,
                    height,
                    origin: [0., 0.],
                },
                bytes,
            });
            self.images.insert(id, key);
        }
        self.push(rect, 0xffffff, Brush::Frame(id, key));
        true
    }
    pub fn upload(&mut self, raster: &mut Raster) -> Result<bool, String> {
        for Upload { tile, bytes } in self.pending.drain(..) {
            let result = if self.images.contains_key(&tile.id) {
                raster.frame_asset(tile.id, tile.width, tile.height, &bytes)
            } else {
                raster.asset(tile.id, tile.width, tile.height, &bytes)
            };
            match result {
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
        self.images.clear();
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
    let mut area = [f32::INFINITY, f32::INFINITY, 0., 0.];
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
