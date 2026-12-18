//! Flowboard-only adapter for cpui-render's CPU-backed offscreen target.
//! The host supplies already laid out widgets and shared straight RGBA labels.
use cpui_render::{
    Color, FillRule, FontSet, FontSpec, Frame, LineCap, LineJoin, Path, Rect, Renderer, StrokeStyle,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;
use zeno::{Command, PathData, Point};

#[derive(Deserialize)]
struct Commit {
    nodes: Vec<Widget>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Widget {
    token: u32,
    kind: String,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    radius: Option<f32>,
    opacity: Option<f32>,
    background: Option<String>,
    border_color: Option<String>,
    border_width: Option<f32>,
    shadow: Option<String>,
    shadow_y: Option<f32>,
    color: Option<String>,
    d: Option<String>,
    fill: Option<String>,
    stroke_width: Option<f32>,
    icon: Option<String>,
    icon_size: Option<f32>,
    text_align: Option<String>,
    asset: Option<u32>,
}

#[derive(Deserialize)]
struct Drag {
    dx: f32,
    dy: f32,
    tokens: Vec<u32>,
    paths: Vec<ChangedPath>,
}

#[derive(Deserialize)]
struct ChangedPath {
    token: u32,
    d: String,
}

#[derive(Serialize, Debug)]
struct Stats {
    dirty: Option<[usize; 4]>,
    painted: usize,
    total: usize,
}

struct Image {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

#[derive(Clone, Copy)]
struct Fit {
    scale: f32,
    clip: Rect,
}

impl Fit {
    fn rect(self, x: f32, y: f32, w: f32, h: f32) -> Rect {
        Rect::new(
            self.clip.x + x * self.scale,
            self.clip.y + y * self.scale,
            w * self.scale,
            h * self.scale,
        )
    }
}

fn union(a: Rect, b: Rect) -> Rect {
    let x = a.x.min(b.x);
    let y = a.y.min(b.y);
    Rect::new(
        x,
        y,
        a.right().max(b.right()) - x,
        a.bottom().max(b.bottom()) - y,
    )
}

fn color(text: &str) -> Result<Color, String> {
    let hex = text
        .strip_prefix('#')
        .ok_or_else(|| format!("Expected hex color: {text}"))?;
    let n = u32::from_str_radix(hex, 16).map_err(|e| e.to_string())?;
    match hex.len() {
        6 => Ok(Color::hex(n)),
        8 => Ok(Color::hex(n >> 8).alpha((n & 255) as f32 / 255.)),
        _ => Err(format!("Expected RGB or RGBA: {text}")),
    }
}

struct Vector {
    path: Path,
    stroke: Color,
    line: f32,
    fill: Option<Color>,
    bounds: Rect,
}

impl Vector {
    // Zeno is the SVG parser used by cpui-render's vector dependency. Expand
    // its commands into CPUI paths once, including circular arcs in icons.
    fn new(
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

struct Paint {
    rect: Rect,
    bounds: Rect,
    radius: f32,
    opacity: f32,
    shadow: Option<(Color, f32)>,
    background: Option<Color>,
    border: Option<(Color, f32)>,
    vector: Option<Vector>,
    image: Option<(u32, Rect)>,
}

impl Paint {
    fn prepare(
        w: &Widget,
        fit: Fit,
        assets: &HashMap<u32, Image>,
        dx: f32,
        dy: f32,
        path: Option<&str>,
    ) -> Result<Self, String> {
        let x = w.x + dx;
        let y = w.y + dy;
        let s = fit.scale;
        let rect = fit.rect(x, y, w.width, w.height);
        let opacity = w.opacity.unwrap_or(1.).clamp(0., 1.);
        let radius = w.radius.unwrap_or(0.).max(0.) * s;
        let shadow = w
            .shadow
            .as_deref()
            .map(color)
            .transpose()?
            .map(|c| (c, w.shadow_y.unwrap_or(0.) * s));
        let background = w.background.as_deref().map(color).transpose()?;
        let border = w
            .border_color
            .as_deref()
            .map(color)
            .transpose()?
            .zip(w.border_width.filter(|b| *b > 0.).map(|b| b * s));
        let mut bounds = rect;
        let mut vector = None;
        let mut image = None;
        if let Some((_, offset)) = shadow {
            bounds = union(bounds, Rect::new(rect.x, rect.y + offset, rect.w, rect.h));
        }
        if w.kind == "path" {
            let d = path.or(w.d.as_deref()).ok_or("Missing SVG")?;
            let shape = Vector::new(
                d,
                (rect.x, rect.y),
                s,
                color(w.color.as_deref().unwrap_or("#163c35"))?,
                w.stroke_width.unwrap_or(1.) * s,
                w.fill.as_deref().map(color).transpose()?,
            )?;
            // The PUI1 box for a connector covers the entire board. Only its
            // control polygon and stroke (including the arrow) can affect pixels.
            bounds = if background.is_none() && border.is_none() && shadow.is_none() {
                shape.bounds
            } else {
                union(bounds, shape.bounds)
            };
            vector = Some(shape);
        }
        if let Some(id) = w.asset {
            let asset = assets
                .get(&id)
                .ok_or_else(|| format!("Unknown asset {id}"))?;
            let destination = if w.kind == "image" {
                rect
            } else {
                let icon = w.icon.as_deref().filter(|d| !d.is_empty());
                let icon_width = icon.map(|_| w.icon_size.unwrap_or(18.) + 6.).unwrap_or(0.);
                let centered = w.kind == "button" || w.text_align.as_deref() == Some("center");
                let iw = asset.width as f32;
                let ih = asset.height as f32;
                let left = if centered {
                    x + (w.width - iw + icon_width) * 0.5
                } else {
                    x - 2.
                };
                if let Some(d) = icon {
                    let corner = fit.rect(
                        left - icon_width,
                        y + (w.height - icon_width + 6.) * 0.5,
                        0.,
                        0.,
                    );
                    let zoom = s * (icon_width - 6.) / 24.;
                    let shape = Vector::new(
                        d,
                        (corner.x, corner.y),
                        zoom,
                        color(w.color.as_deref().unwrap_or("#163c35"))?,
                        2. * zoom,
                        None,
                    )?;
                    bounds = union(bounds, shape.bounds);
                    vector = Some(shape);
                }
                // Match Math.round in logical units, including negative ties.
                fit.rect(
                    (left + 0.5).floor(),
                    (y + (w.height - ih) * 0.5 + 0.5).floor(),
                    iw,
                    ih,
                )
            };
            bounds = union(bounds, destination);
            image = Some((id, destination));
        }
        // Account for curve antialiasing and physical-pixel snapping.
        bounds = bounds.inset(-2., -2.);
        Ok(Self {
            rect,
            bounds,
            radius,
            opacity,
            shadow,
            background,
            border,
            vector,
            image,
        })
    }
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
                    f.pixels((dest.x, dest.y), img.width, img.height, &img.rgba, clip);
                } else {
                    f.pixels_scaled(dest, img.width, img.height, &img.rgba, clip);
                }
            });
        }
    }
}

struct Item {
    spec: Widget,
    base: Paint,
    moved: Option<Paint>,
}

#[wasm_bindgen]
pub struct Raster {
    renderer: Renderer,
    fit: Fit,
    assets: HashMap<u32, Image>,
    list: Vec<Item>,
    indices: HashMap<u32, usize>,
    changed: Vec<usize>,
    rgba: Vec<u32>,
    width: usize,
    height: usize,
    incremental: bool,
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
        if width == 0
            || height == 0
            || width > 8192
            || height > 8192
            || !logical_width.is_finite()
            || !logical_height.is_finite()
            || logical_width <= 0.
            || logical_height <= 0.
        {
            return Err("Invalid raster dimensions".into());
        }
        let scale = (width as f32 / logical_width).min(height as f32 / logical_height);
        let w = logical_width * scale;
        let h = logical_height * scale;
        let fit = Fit {
            scale,
            clip: Rect::new((width as f32 - w) * 0.5, (height as f32 - h) * 0.5, w, h),
        };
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
        Ok(Self {
            renderer,
            fit,
            assets: HashMap::new(),
            list: vec![],
            indices: HashMap::new(),
            changed: vec![],
            rgba: vec![0; width as usize * height as usize],
            width: width as usize,
            height: height as usize,
            incremental,
        })
    }
    pub fn asset(&mut self, id: u32, width: u32, height: u32, rgba: &[u8]) -> Result<(), String> {
        if id == 0
            || width == 0
            || height == 0
            || width > 8192
            || height > 8192
            || width as usize * height as usize * 4 != rgba.len()
            || self.assets.contains_key(&id)
        {
            return Err("Expected a new, nonempty RGBA asset".into());
        }
        self.assets.insert(
            id,
            Image {
                width,
                height,
                rgba: rgba.to_vec(),
            },
        );
        Ok(())
    }
    pub fn ptr(&self) -> *const u32 {
        self.rgba.as_ptr()
    }
    pub fn draw(&mut self, frame: &str, patch: &str) -> Result<String, String> {
        let full = !frame.is_empty();
        if full {
            let commit: Commit = serde_json::from_str(frame).map_err(|e| e.to_string())?;
            let mut list = Vec::with_capacity(commit.nodes.len());
            let mut indices = HashMap::with_capacity(commit.nodes.len());
            for spec in commit.nodes {
                let base = Paint::prepare(&spec, self.fit, &self.assets, 0., 0., None)?;
                if indices.insert(spec.token, list.len()).is_some() {
                    return Err("Duplicate token".into());
                }
                list.push(Item {
                    spec,
                    base,
                    moved: None,
                });
            }
            self.list = list;
            self.indices = indices;
            self.changed.clear();
        }
        let mut area = None;
        if !patch.is_empty() {
            let drag: Drag = serde_json::from_str(patch).map_err(|e| e.to_string())?;
            area = self.move_items(&drag)?;
        } else if !full {
            for i in self.changed.drain(..) {
                self.list[i].moved = None;
            }
        }
        let dirty = if !full && self.incremental {
            area
        } else {
            None
        };
        let stats = self.paint(dirty)?;
        serde_json::to_string(&stats).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests;

impl Raster {
    fn move_items(&mut self, patch: &Drag) -> Result<Option<Rect>, String> {
        let mut updates = HashMap::new();
        for token in &patch.tokens {
            if let Some(&i) = self.indices.get(token) {
                updates.insert(i, (patch.dx, patch.dy, None));
            }
        }
        for line in &patch.paths {
            if let Some(&i) = self.indices.get(&line.token) {
                updates.entry(i).or_insert((0., 0., None)).2 = Some(line.d.as_str());
            }
        }
        let mut pending = Vec::with_capacity(updates.len());
        for (&i, &(dx, dy, d)) in &updates {
            pending.push((
                i,
                Paint::prepare(&self.list[i].spec, self.fit, &self.assets, dx, dy, d)?,
            ));
        }
        let mut area: Option<Rect> = None;
        let mut include = |r| area = Some(area.map(|a| union(a, r)).unwrap_or(r));
        // Every patch refers to the original down commit. Union old and new
        // painted extents so even a jump or cancellation erases prior pixels.
        for i in self.changed.drain(..) {
            let item = &mut self.list[i];
            if let Some(old) = item.moved.take() {
                include(old.bounds);
            }
            if !updates.contains_key(&i) {
                include(item.base.bounds);
            }
        }
        for (i, next) in pending {
            let item = &mut self.list[i];
            include(item.base.bounds);
            include(next.bounds);
            item.moved = Some(next);
            self.changed.push(i);
        }
        Ok(area)
    }

    fn paint(&mut self, area: Option<Rect>) -> Result<Stats, String> {
        let dirty = area
            .map(|a| {
                [
                    a.x.floor().clamp(0., self.width as f32) as usize,
                    a.y.floor().clamp(0., self.height as f32) as usize,
                    a.right().ceil().clamp(0., self.width as f32) as usize,
                    a.bottom().ceil().clamp(0., self.height as f32) as usize,
                ]
            })
            .filter(|d| d[2] > d[0] && d[3] > d[1]);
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
            self.renderer.damage_next_frame(replay.intersect(Rect::new(
                0.,
                0.,
                self.width as f32,
                self.height as f32,
            )));
        }
        let clip = self.fit.clip;
        let mut painted = 0;
        let ok = self.renderer.draw(|f| {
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
        let snap = self.renderer.snapshot().ok_or("No offscreen image")?;
        let [l, t, r, b] = dirty.unwrap_or([0, 0, self.width, self.height]);
        // CPUI stores 0xAARRGGBB with unspecified high bits on opaque surfaces.
        // The destination is opaque, little-endian RGBA for JS ImageData.
        for y in t..b {
            let range = y * self.width + l..y * self.width + r;
            for (dst, &src) in self.rgba[range.clone()].iter_mut().zip(&snap.pixels[range]) {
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
