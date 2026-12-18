use ab_glyph_rasterizer::{Point, Rasterizer, point};
use ttf_parser::{Face, GlyphId, OutlineBuilder};

/// The outline is in font units with y up. The reusable mask is relative to
/// the pen's baseline, in pixels with y down.
struct Pen {
    scale: f32,
    origin: Point,
    start: Point,
    last: Point,
    raster: Rasterizer,
}

impl Pen {
    fn at(&self, x: f32, y: f32) -> Point {
        point(x * self.scale, -y * self.scale) - self.origin
    }
}

impl OutlineBuilder for Pen {
    fn move_to(&mut self, x: f32, y: f32) {
        self.start = self.at(x, y);
        self.last = self.start;
    }

    fn line_to(&mut self, x: f32, y: f32) {
        let end = self.at(x, y);
        self.raster.draw_line(self.last, end);
        self.last = end;
    }

    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let end = self.at(x, y);
        self.raster.draw_quad(self.last, self.at(x1, y1), end);
        self.last = end;
    }

    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let end = self.at(x, y);
        self.raster
            .draw_cubic(self.last, self.at(x1, y1), self.at(x2, y2), end);
        self.last = end;
    }

    fn close(&mut self) {
        self.raster.draw_line(self.last, self.start);
        self.last = self.start;
    }
}

#[derive(Default)]
pub(super) struct Mask {
    x: i32,
    y: i32,
    width: usize,
    pub(super) alpha: Vec<u8>,
}

impl Mask {
    pub(super) fn new(face: &Face<'_>, glyph: GlyphId, scale: f32) -> Result<Self, String> {
        let Some(bounds) = face.glyph_bounding_box(glyph) else {
            return Ok(Self::default()); // Spaces have an advance but no contours.
        };
        let x = (bounds.x_min as f32 * scale).floor();
        let y = (-f32::from(bounds.y_max) * scale).floor();
        let width = ((bounds.x_max as f32 * scale).ceil() - x) as usize;
        let height = ((-f32::from(bounds.y_min) * scale).ceil() - y) as usize;
        if width == 0 || height == 0 {
            return Ok(Self::default());
        }
        if width > 1024 || height > 1024 {
            return Err("Oversized glyph outline".into());
        }
        let mut pen = Pen {
            scale,
            origin: point(x, y),
            start: point(0., 0.),
            last: point(0., 0.),
            raster: Rasterizer::new(width, height),
        };
        face.outline_glyph(glyph, &mut pen)
            .ok_or("Invalid outline")?;
        let mut alpha = vec![0; width * height];
        pen.raster.for_each_pixel(|i, value| {
            alpha[i] = (value * 255.).round() as u8;
        });
        Ok(Self {
            x: x as i32,
            y: y as i32,
            width,
            alpha,
        })
    }

    pub(super) fn blit(&self, pixels: &mut [u8], width: usize, x: i32, y: i32, color: [u8; 4]) {
        if self.width == 0 || color[3] == 0 {
            return;
        }
        let height = pixels.len() / (width * 4);
        let [r, g, b, a] = color;
        for (dy, row) in self.alpha.chunks_exact(self.width).enumerate() {
            let py = (y + self.y + dy as i32) as usize;
            if py >= height {
                continue;
            }
            for (dx, &coverage) in row.iter().enumerate() {
                let px = (x + self.x + dx as i32) as usize;
                if px >= width || coverage == 0 {
                    continue;
                }
                let i = (py * width + px) * 4;
                // Union coverage before applying opacity. Overlapping marks
                // share the run color and never exceed its alpha.
                let old = pixels[i + 3];
                let alpha = old + (((a - old) as u16 * coverage as u16 + 127) / 255) as u8;
                if alpha != 0 {
                    pixels[i..i + 4].copy_from_slice(&[r, g, b, alpha]);
                }
            }
        }
    }
}
