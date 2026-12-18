//! CPUI's CPU presentation path, including the offscreen RGBA conversion.
use super::*;
use cpui_render::{
    FillRule, FontSet, FontSpec, Frame, LineCap, LineJoin, Path, Renderer, StrokeStyle,
};
use zeno::{Command, PathData, Point};

pub(super) type Asset = Vec<u8>;

pub(super) struct Vector {
    path: Path,
    stroke: Color,
    line: f32,
    fill: Option<Color>,
    pub(super) bounds: Rect,
}

impl Vector {
    // Zeno is the SVG parser used by cpui-render's vector dependency. Expand
    // its commands into CPUI paths once, including circular arcs in icons.
    pub(super) fn new(
        d: &str,
        origin: (f32, f32),
        zoom: f32,
        stroke: Color,
        line: f32,
        fill: Option<Color>,
    ) -> Result<Self, String> {
        zeno::validate_svg(d).map_err(|at| format!("Invalid SVG at {at}"))?;
        let mut path = Path::new();
        let mut left = f32::INFINITY;
        let mut right = f32::NEG_INFINITY;
        let mut top = f32::INFINITY;
        let mut bottom = f32::NEG_INFINITY;
        let mut point = |p: Point| {
            let x = origin.0 + p.x * zoom;
            let y = origin.1 + p.y * zoom;
            left = left.min(x);
            right = right.max(x);
            top = top.min(y);
            bottom = bottom.max(y);
            (x, y)
        };
        for command in d.commands() {
            match command {
                Command::MoveTo(p) => {
                    let (x, y) = point(p);
                    path.move_to(x, y);
                }
                Command::LineTo(p) => {
                    let (x, y) = point(p);
                    path.line_to(x, y);
                }
                Command::QuadTo(a, p) => {
                    let (ax, ay) = point(a);
                    let (x, y) = point(p);
                    path.quad_to(ax, ay, x, y);
                }
                Command::CurveTo(a, b, p) => {
                    let (ax, ay) = point(a);
                    let (bx, by) = point(b);
                    let (x, y) = point(p);
                    path.cubic_to(ax, ay, bx, by, x, y);
                }
                Command::Close => {
                    path.close();
                }
            }
        }
        if ![left, right, top, bottom, line]
            .iter()
            .all(|v| v.is_finite())
        {
            return Err("Invalid path extent".into());
        }
        let pad = line / 2.;
        let bounds = Rect::new(
            left - pad,
            top - pad,
            right - left + 2. * pad,
            bottom - top + 2. * pad,
        );
        Ok(Self {
            path,
            stroke,
            line,
            fill,
            bounds,
        })
    }
    fn paint(&self, frame: &mut Frame<'_>, clip: Rect) {
        if let Some(fill) = self.fill {
            frame.fill_path(&self.path, FillRule::NonZero, fill, clip)
        }
        let style = StrokeStyle::new(self.line)
            .cap(LineCap::Round)
            .join(LineJoin::Round);
        frame.stroke_path(&self.path, style, self.stroke, clip);
    }
}

impl Paint {
    fn draw(&self, f: &mut Frame<'_>, clip: Rect, assets: &HashMap<u32, Image>) {
        let r = self.rect;
        let faded = |c: Color| c.alpha(c.a * self.opacity);
        if let Some((color, y)) = self.shadow {
            f.rounded(Rect::new(r.x, r.y + y, r.w, r.h), self.radius, faded(color));
        }
        if let Some(color) = self.background {
            f.rounded(r, self.radius, faded(color));
        }
        if let Some((color, width)) = self.border {
            let inset = width * 0.5;
            f.stroke_rounded(
                r.inset(inset, inset),
                (self.radius - inset).max(0.),
                StrokeStyle::new(width).join(LineJoin::Round),
                faded(color),
                clip,
            );
        }
        if let Some(vector) = &self.vector {
            vector.paint(f, clip)
        }
        if let Some((id, dest)) = self.image {
            let img = &assets[&id];
            f.with_opacity(self.opacity, |f| {
                if dest.w == img.width as f32 && dest.h == img.height as f32 {
                    f.pixels((dest.x, dest.y), img.width, img.height, &img.data, clip);
                } else {
                    f.pixels_scaled(dest, img.width, img.height, &img.data, clip);
                }
            });
        }
    }
}

pub(super) struct Device {
    renderer: Renderer,
    pub(super) rgba: Vec<u32>,
}

#[wasm_bindgen]
impl Raster {
    #[wasm_bindgen(constructor)]
    pub fn new(
        width: u32,
        height: u32,
        logical_width: f32,
        logical_height: f32,
        incremental: bool,
    ) -> Result<Self, String> {
        Self::init(
            width,
            height,
            logical_width,
            logical_height,
            incremental,
            || {
                // Offscreen initialization requires a font, even with only path and
                // image commands. Labels themselves come from the shared JS raster.
                let mut fonts = FontSet::default();
                fonts.ui = vec![FontSpec::Bytes(include_bytes!(
                    "../../../../../runtime/packages/react-cpui/fonts/Inter-Regular.ttf"
                ))];
                let renderer = Renderer::offscreen_with(
                    width as f32,
                    height as f32,
                    1.,
                    Color::hex(0xe3ebe7),
                    &fonts,
                )
                .map_err(|e| e.to_string())?
                .with_threads(1);

                Ok(Device {
                    renderer,
                    rgba: vec![0; width as usize * height as usize],
                })
            },
        )
    }

    pub fn ptr(&self) -> *const u32 {
        self.device.rgba.as_ptr()
    }
}

impl Device {
    pub(super) fn upload(
        &mut self,
        _width: u32,
        _height: u32,
        rgba: &[u8],
    ) -> Result<Asset, String> {
        Ok(rgba.to_vec())
    }
}

impl Raster {
    pub(super) fn paint(&mut self, dirty: Option<[usize; 4]>) -> Result<Stats, String> {
        let interior =
            dirty.map(|[l, t, r, b]| Rect::new(l as f32, t as f32, (r - l) as f32, (b - t) as f32));
        let overlaps = |a: Rect, b: Rect| {
            a.x < b.right() && a.right() > b.x && a.y < b.bottom() && a.bottom() > b.y
        };
        if let Some(publish) = interior {
            // CPUI vector coverage is relative to the clipped mask's origin.
            // Keep that origin identical to a full draw, including for shapes
            // that merely overlap the moved item. The presentation buffer
            // receives only the interior, never the scratch margin.
            let mut replay = publish;
            for item in &self.list {
                let p = item.moved.as_ref().unwrap_or(&item.base);
                if (p.vector.is_some() || p.border.is_some() || p.radius > 0.)
                    && overlaps(p.bounds, publish)
                {
                    replay = union(replay, p.bounds);
                }
            }
            self.device
                .renderer
                .damage_next_frame(replay.intersect(Rect::new(
                    0.,
                    0.,
                    self.width as f32,
                    self.height as f32,
                )));
        }
        let clip = self.fit.clip;
        let mut painted = 0;
        let ok = self.device.renderer.draw(|f| {
            f.within(clip, |f| {
                for item in &self.list {
                    let p = item.moved.as_ref().unwrap_or(&item.base);
                    if interior
                        .is_some_and(|area| !overlaps(p.bounds, area) || !f.damaged(p.bounds))
                    {
                        continue;
                    }
                    painted += 1;
                    p.draw(f, clip, &self.assets);
                }
            })
        });
        if !ok {
            return Err("No offscreen buffer".into());
        }
        let snap = self
            .device
            .renderer
            .snapshot()
            .ok_or("No offscreen image")?;
        let [l, t, r, b] = dirty.unwrap_or([0, 0, self.width, self.height]);
        // CPUI stores 0xAARRGGBB with unspecified high bits on opaque surfaces.
        // The destination is opaque, little-endian RGBA for JS ImageData.
        for y in t..b {
            let range = y * self.width + l..y * self.width + r;
            for (dst, &src) in self.device.rgba[range.clone()]
                .iter_mut()
                .zip(&snap.pixels[range])
            {
                *dst = 0xff00_0000 | (src & 0x00ff00) | ((src & 255) << 16) | ((src >> 16) & 255);
            }
        }
        Ok(Stats {
            dirty,
            painted,
            total: self.list.len(),
        })
    }
}
