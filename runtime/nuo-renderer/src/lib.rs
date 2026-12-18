//! Nuo renderer. The same retained scene and drag patches feed all devices.
//! Only the chosen device and its draw code are linked in each Wasm module.
use cpui_render::{Color, Rect};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

/// PUI1 geometry is available separately from drawing, including to native
/// Rust hosts that want to lay out their scene without the C ABI.
pub use nuo_layout as layout;

#[cfg_attr(feature = "wgpu", path = "portable.rs")]
#[cfg_attr(all(feature = "gpu", not(feature = "wgpu")), path = "gpu.rs")]
#[cfg_attr(not(any(feature = "gpu", feature = "wgpu")), path = "cpu.rs")]
mod backend;
use backend::Device;
#[cfg(not(any(feature = "gpu", feature = "wgpu")))]
use backend::{Asset, Vector};
#[cfg(any(feature = "gpu", feature = "wgpu"))]
mod batch;
#[cfg(any(feature = "gpu", feature = "wgpu"))]
mod list;
#[cfg(any(feature = "gpu", feature = "wgpu"))]
pub use list::{Brush, Primitive};
#[cfg(any(feature = "gpu", feature = "wgpu"))]
mod material;
#[cfg(any(feature = "gpu", feature = "wgpu"))]
mod segments;
#[cfg(any(feature = "gpu", feature = "wgpu"))]
use batch::{Asset, Vector};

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
    #[cfg(any(feature = "gpu", feature = "wgpu"))]
    draws: usize,
    #[cfg(any(feature = "gpu", feature = "wgpu"))]
    instances: usize,
    #[cfg(any(feature = "gpu", feature = "wgpu"))]
    #[serde(rename = "uploadedBytes")]
    uploaded_bytes: usize,
}

struct Image {
    width: u32,
    height: u32,
    data: Asset,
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
}

struct Item {
    spec: Widget,
    base: Paint,
    moved: Option<Paint>,
}

#[wasm_bindgen]
pub struct Raster {
    device: Device,
    fit: Fit,
    assets: HashMap<u32, Image>,
    list: Vec<Item>,
    indices: HashMap<u32, usize>,
    changed: Vec<usize>,
    width: usize,
    height: usize,
    incremental: bool,
    // Sprite packets share the backing texture, but never replace the
    // retained widget model. Redraw that model in full when switching back.
    #[cfg(any(feature = "gpu", feature = "wgpu"))]
    sprite_frame: bool,
    #[cfg(any(feature = "gpu", feature = "wgpu"))]
    materials: Vec<material::Layer>,
}

impl Raster {
    fn init(
        width: u32,
        height: u32,
        logical_width: f32,
        logical_height: f32,
        incremental: bool,
        make: impl FnOnce() -> Result<Device, String>,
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
        Ok(Self {
            device: make()?,
            fit,
            assets: HashMap::new(),
            list: vec![],
            indices: HashMap::new(),
            changed: vec![],
            width: width as usize,
            height: height as usize,
            incremental,
            #[cfg(any(feature = "gpu", feature = "wgpu"))]
            sprite_frame: false,
            #[cfg(any(feature = "gpu", feature = "wgpu"))]
            materials: Vec::new(),
        })
    }
}

#[wasm_bindgen]
impl Raster {
    /// Invalidate the asset generation before uploading a replacement scene.
    /// Slots can be reused only after all references to their old UVs expire.
    pub fn clear_assets(&mut self) {
        self.assets.clear();
        self.list.clear();
        self.indices.clear();
        self.changed.clear();
        #[cfg(any(feature = "gpu", feature = "wgpu"))]
        self.device.clear_assets();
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
                data: self.device.upload(width, height, rgba)?,
            },
        );
        Ok(())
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
        let stats = self.paint(self.clip_damage(dirty))?;
        serde_json::to_string(&stats).map_err(|e| e.to_string())
    }
}

#[cfg(all(test, not(any(feature = "gpu", feature = "wgpu"))))]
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

    fn clip_damage(&self, area: Option<Rect>) -> Option<[usize; 4]> {
        area.map(|a| {
            [
                a.x.floor().clamp(0., self.width as f32) as usize,
                a.y.floor().clamp(0., self.height as f32) as usize,
                a.right().ceil().clamp(0., self.width as f32) as usize,
                a.bottom().ceil().clamp(0., self.height as f32) as usize,
            ]
        })
        .filter(|d| d[2] > d[0] && d[3] > d[1])
    }
}
