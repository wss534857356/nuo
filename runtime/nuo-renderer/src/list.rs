//! Typed display list for Rust callers. No serialized frame or JS callback.
use super::{Color, Fit, Raster, Rect, batch::instance};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Brush {
    /// A rounded fill with optional vertical gradient or a soft shadow.
    Surface {
        radius: f32,
        opacity: f32,
        blur: f32,
        bottom: Option<u32>,
    },
    Box {
        radius: f32,
        border: f32,
    },
    Line(f32),
    Image(u32),
    /// Asset ID and frame number, so damage tracking sees in-place updates.
    Frame(u32, u32),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Primitive {
    /// x, y, width, height. Lines use x1, y1, x2, y2.
    pub geometry: [f32; 4],
    /// Left, top, right, bottom in target pixels.
    pub clip: [f32; 4],
    /// RGB tint, also applied to white glyph masks.
    pub color: u32,
    pub brush: Brush,
}

impl Primitive {
    pub fn bounds(&self) -> [f32; 4] {
        let [x, y, w, h] = self.geometry;
        let [l, t, r, b] = self.clip;
        let (x0, y0, x1, y1) = match self.brush {
            Brush::Surface { blur, .. } if blur > 0. => {
                let d = blur + 1.;
                (x - d, y - d, x + w + d, y + h + d)
            }
            Brush::Line(width) => {
                let d = width * 0.5 + 1.;
                (x.min(w) - d, y.min(h) - d, x.max(w) + d, y.max(h) + d)
            }
            _ => (x - 1., y - 1., x + w + 1., y + h + 1.),
        };
        [x0.max(l), y0.max(t), x1.min(r), y1.min(b)]
    }
}

impl Raster {
    /// Replace an opaque RGBA frame in place. The first upload reserves the slot.
    pub fn frame_asset(&mut self, id: u32, w: u32, h: u32, rgba: &[u8]) -> Result<(), String> {
        if rgba.chunks_exact(4).any(|p| p[3] != 255) {
            return Err("Expected opaque RGBA".into());
        }
        let Some(image) = self.assets.get(&id) else {
            return self.asset(id, w, h, rgba);
        };
        if w != image.width || h != image.height || rgba.len() != w as usize * h as usize * 4 {
            return Err("Invalid frame size".into());
        }
        self.device.write_asset(w, h, rgba, Some(image.data))?;
        Ok(())
    }

    pub fn target_size(&self) -> [u32; 2] {
        [self.width as u32, self.height as u32]
    }

    /// Resize the physical drawing target without recreating the GPU device.
    /// For a Rust display list only: its next frame must be a full repaint.
    pub fn resize_list_target(&mut self, width: u32, height: u32) -> Result<(), String> {
        if self.target_size() == [width, height] {
            return Ok(());
        }
        if width == 0 || height == 0 || width > 8192 || height > 8192 {
            return Err("Invalid display-list size".into());
        }
        if !self.list.is_empty() || !self.materials.is_empty() {
            return Err("Clear widget and material layers before resizing a display list".into());
        }
        self.device.resize(width, height)?;
        self.width = width as usize;
        self.height = height as usize;
        self.fit = Fit {
            scale: 1.,
            clip: Rect::new(0., 0., width as f32, height as f32),
        };
        Ok(())
    }

    /// Pass the full ordered scene, even for a dirty rectangle. The returned
    /// count excludes primitives rejected by the CPU clip and damage checks.
    pub fn draw_list(
        &mut self,
        list: &[Primitive],
        dirty: Option<[usize; 4]>,
    ) -> Result<usize, String> {
        let [l, t, r, b] = dirty.unwrap_or([0, 0, self.width, self.height]);
        if l >= r || t >= b || r > self.width || b > self.height {
            return Err("Invalid damage".into());
        }
        let batch = self.device.begin_batch(dirty.is_some())?;
        let start = batch.len();
        for item in list {
            let [x0, y0, x1, y1] = item.bounds();
            if x0 >= x1
                || y0 >= y1
                || x1 <= l as f32
                || y1 <= t as f32
                || x0 >= r as f32
                || y0 >= b as f32
            {
                continue;
            }
            let mut geom = item.geometry;
            let mut cell = item.clip;
            let mut color = Color::hex(item.color);
            let style = match item.brush {
                Brush::Surface {
                    radius,
                    opacity,
                    blur,
                    bottom,
                } => {
                    color = color.alpha(opacity.clamp(0., 1.));
                    if blur > 0. {
                        [3., radius, blur, 1.]
                    } else if let Some(rgb) = bottom {
                        [4., radius, (rgb & 0xffffff) as f32, 1.]
                    } else {
                        [0., radius, 0., 1.]
                    }
                }
                Brush::Box { radius, border } => [0., radius, border, 1.],
                Brush::Line(width) => [1., width, 0., 1.],
                Brush::Image(id) | Brush::Frame(id, _) => {
                    let [x, y, w, h] = geom;
                    let [left, top, right, bottom] = item.clip;
                    let (u, v) = (x.max(left), y.max(top));
                    let (a, b) = ((x + w).min(right) - u, (y + h).min(bottom) - v);
                    if a <= 0. || b <= 0. {
                        continue;
                    }
                    let [tx, ty, tw, th] = self.assets.get(&id).ok_or("Missing image")?.data;
                    geom = [u, v, a, b];
                    cell = [
                        tx + (u - x) * tw / w,
                        ty + (v - y) * th / h,
                        a * tw / w,
                        b * th / h,
                    ];
                    if cell[2] < 1. || cell[3] < 1. {
                        continue;
                    }
                    [2., 0., 0., 0.]
                }
            };
            batch.push(instance(geom, color, style, cell))
        }
        let count = batch.len() - start;
        let clip = Rect::new(0., 0., self.width as f32, self.height as f32);
        self.submit(dirty, clip, count, list.len())?;
        self.sprite_frame = true;
        Ok(count)
    }
}
