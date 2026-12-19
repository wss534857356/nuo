//! CPU-side preparation shared by WebGL2 and wgpu. One instance is four vec4s.
use super::*;

pub(super) type Asset = [f32; 4];
// Space for 200 independent board titles, UI chrome and edits between repacks.
pub(super) const ATLAS_W: u32 = 2048;
pub(super) const ATLAS_H: u32 = 1024;
// Four vec4 attributes: geometry, unpremultiplied color, style, atlas rect.
pub(super) type Instance = [f32; 16];
pub(super) const STRIDE: usize = size_of::<Instance>();

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResourceStats {
    width: usize,
    height: usize,
    atlas_bytes: u64,
    backing_bytes: u64,
    material_bytes: u64,
    buffer_bytes: u64,
    material_count: usize,
    atlas_entries: usize,
}

fn resources(
    width: usize,
    height: usize,
    (buffer_bytes, material_targets, atlas_bytes): (u64, bool, u64),
    material_count: usize,
    atlas_entries: usize,
) -> ResourceStats {
    // Both devices use single-level RGBA8 textures. All layers share the
    // same scratch and output textures, retained after clearing the layers.
    let backing_bytes = width as u64 * height as u64 * 4;
    ResourceStats {
        width,
        height,
        atlas_bytes,
        backing_bytes,
        material_bytes: if material_targets {
            2 * backing_bytes
        } else {
            0
        },
        buffer_bytes,
        material_count,
        atlas_entries,
    }
}

pub(super) struct Vector {
    segments: Vec<[f32; 4]>,
    stroke: Color,
    line: f32,
    pub(super) bounds: Rect,
}

impl Vector {
    pub(super) fn new(
        d: &str,
        origin: (f32, f32),
        zoom: f32,
        stroke: Color,
        line: f32,
        fill: Option<Color>,
    ) -> Result<Self, String> {
        if fill.is_some() {
            return Err("The GPU board supports stroked paths only".into());
        }
        let segments = segments::flatten(d, origin, zoom)?;
        let mut bounds = None;
        for &[x, y, u, v] in &segments {
            let edge = Rect::new(x.min(u), y.min(v), (x - u).abs(), (y - v).abs());
            bounds = Some(bounds.map_or(edge, |old| union(old, edge)));
        }
        Ok(Self {
            segments,
            stroke,
            line,
            bounds: bounds.ok_or("Empty path")?.inset(-line / 2., -line / 2.),
        })
    }
}

pub(super) fn instance(
    geometry: [f32; 4],
    color: Color,
    style: [f32; 4],
    asset: Asset,
) -> Instance {
    let mut row = [0.; 16];
    row[0..4].copy_from_slice(&geometry);
    row[4..8].copy_from_slice(&[color.r, color.g, color.b, color.a]);
    row[8..12].copy_from_slice(&style);
    row[12..].copy_from_slice(&asset);
    row
}

impl Paint {
    // Keep paint order even when transparent shadows, images and curves overlap.
    fn append(&self, batch: &mut Vec<Instance>, assets: &HashMap<u32, Image>) {
        let r = self.rect;
        let faded = |c: Color| c.alpha(c.a * self.opacity);
        let mut rect = |color: Color, dy: f32, border: f32| {
            batch.push(instance(
                [r.x, r.y + dy, r.w, r.h],
                faded(color),
                [0., self.radius, border, 0.],
                [0.; 4],
            ));
        };
        if let Some((c, y)) = self.shadow {
            rect(c, y, 0.)
        }
        if let Some(c) = self.background {
            rect(c, 0., 0.)
        }
        if let Some((c, w)) = self.border {
            rect(c, 0., w)
        }
        if let Some(path) = &self.vector {
            for edge in &path.segments {
                batch.push(instance(
                    *edge,
                    faded(path.stroke),
                    [1., path.line, 0., 0.],
                    [0.; 4],
                ))
            }
        }
        if let Some((id, pos)) = self.image {
            batch.push(instance(
                [pos.x, pos.y, pos.w, pos.h],
                faded(Color::hex(0xffffff)),
                [2., 0., 0., 0.],
                assets[&id].data,
            ))
        }
    }
}

fn collect(
    list: &[Item],
    assets: &HashMap<u32, Image>,
    batch: &mut Vec<Instance>,
    dirty: Option<[usize; 4]>,
) -> usize {
    let mut painted = 0;
    for item in list {
        let p = item.moved.as_ref().unwrap_or(&item.base);
        let box_ = p.bounds;
        if let Some([l, t, r, b]) = dirty
            && (box_.right() <= l as f32
                || box_.bottom() <= t as f32
                || box_.x >= r as f32
                || box_.y >= b as f32)
        {
            continue;
        }
        p.append(batch, assets);
        painted += 1;
    }

    painted
}

impl Raster {
    pub(super) fn paint(&mut self, dirty: Option<[usize; 4]>) -> Result<Stats, String> {
        let dirty = if self.sprite_frame { None } else { dirty };
        let batch = self.device.begin_batch(dirty.is_some())?;
        let painted = collect(&self.list, &self.assets, batch, dirty);
        let stats = self.submit(dirty, self.fit.clip, painted, self.list.len())?;
        self.sprite_frame = false;
        Ok(stats)
    }
}

fn sprite_damage(
    bounds: [f64; 4],
    width: usize,
    height: usize,
) -> Result<Option<[usize; 4]>, String> {
    if bounds == [0.; 4] {
        return Ok(None);
    }
    let [l, t, r, b] = bounds;
    if !bounds.iter().all(|v| v.fract() == 0.)
        || l < 0.
        || t < 0.
        || r <= l
        || b <= t
        || r > width as f64
        || b > height as f64
    {
        return Err("Expected an in-bounds integer sprite scissor".into());
    }
    Ok(Some(bounds.map(|v| v as usize)))
}

// Bound staging to 64 MiB of sprite instances. The ID and coordinate limit
// is the end of the consecutive integer range of a Float32Array.
const MAX_SPRITES: usize = 1 << 20;
const MAX_EXACT: f32 = (1 << 24) as f32;

fn sprite(
    [id, x, y, u, v, opacity]: [f32; 6],
    assets: &HashMap<u32, Image>,
) -> Result<Instance, String> {
    let geometry = [x, y, u, v];
    if !geometry.iter().all(|n| n.abs() <= MAX_EXACT) || !(0.0..=1.0).contains(&opacity) {
        return Err("Invalid sprite geometry or opacity".into());
    }
    let (color, style, uv) = if id == 0. {
        // Both endpoint coordinates may be negative or in reverse order.
        (0x56827a, [1., 2., 0., 0.], [0.; 4])
    } else if u <= 0. || v <= 0. {
        return Err("Expected positive sprite dimensions".into());
    } else if id == -1. {
        (0xf3f6f5, [0.; 4], [0.; 4])
    } else {
        if !(1.0..=MAX_EXACT).contains(&id) || id.fract() != 0. {
            return Err("Expected an integer sprite asset ID".into());
        }
        let image = assets.get(&(id as u32)).ok_or("Unknown sprite asset")?;
        (0xffffff, [2., 0., 0., 0.], image.data)
    };
    Ok(instance(
        geometry,
        Color::hex(color).alpha(opacity),
        style,
        uv,
    ))
}

fn append_sprites(
    data: &[f32],
    assets: &HashMap<u32, Image>,
    batch: &mut Vec<Instance>,
) -> Result<usize, String> {
    let (rows, tail) = data.as_chunks::<6>();
    if !tail.is_empty() || rows.len() > MAX_SPRITES {
        return Err("Invalid sprite packet length".into());
    }
    batch.try_reserve(rows.len()).map_err(|e| e.to_string())?;
    let start = batch.len();
    for &row in rows {
        match sprite(row, assets) {
            Ok(instance) => batch.push(instance),
            Err(error) => {
                batch.truncate(start);
                return Err(error);
            }
        }
    }
    Ok(rows.len())
}

#[wasm_bindgen]
impl Raster {
    /// Logical storage retained by this raster, excluding the swapchain,
    /// transient uploads/readbacks and driver overhead. No GPU readback.
    #[wasm_bindgen(js_name = resourceStats)]
    pub fn resource_stats(&self) -> Result<String, String> {
        let stats = resources(
            self.width,
            self.height,
            self.device.storage()?,
            self.materials.len(),
            self.assets.len(),
        );
        serde_json::to_string(&stats).map_err(|e| e.to_string())
    }

    /// Ordered rows [asset, x, y, width, height, opacity] in physical pixels.
    /// -1 draws a solid rectangle and 0 uses the last two dimensions as the
    /// line endpoint. Four zeros repaint the whole surface. A nonempty
    /// scissor requires all intersecting sprites, in the same paint order.
    #[wasm_bindgen(js_name = drawSprites)]
    pub fn draw_sprites(
        &mut self,
        data: &[f32],
        left: f64,
        top: f64,
        right: f64,
        bottom: f64,
    ) -> Result<String, String> {
        let dirty = sprite_damage([left, top, right, bottom], self.width, self.height)?;
        let batch = self.device.begin_batch(dirty.is_some())?;
        // Stage the entire packet before touching the retained target or
        // consuming pending atlas upload statistics.
        let count = append_sprites(data, &self.assets, batch)?;
        let clip = Rect::new(0., 0., self.width as f32, self.height as f32);
        let stats = self.submit(dirty, clip, count, count)?;
        self.sprite_frame = true;
        serde_json::to_string(&stats).map_err(|e| e.to_string())
    }
}

#[derive(Default)]
pub(super) struct Atlas {
    shelf: [u32; 3],
}

impl Atlas {
    pub(super) fn write(
        &mut self,
        w: u32,
        h: u32,
        rgba: &[u8],
        slot: Option<Asset>,
        write: impl FnOnce(u32, u32, &[u8]) -> Result<(), String>,
    ) -> Result<Asset, String> {
        // An opaque frame may replace an existing asset without growing the atlas.
        if let Some(region @ [x, y, width, height]) = slot {
            if width != w as f32 || height != h as f32 {
                return Err("Image dimensions changed".into());
            }
            write(x as u32, y as u32, rgba)?;
            return Ok(region);
        }
        let [mut x, mut y, mut row] = self.shelf;
        if x + w > ATLAS_W {
            x = 0;
            y += row;
            row = 0;
        }
        if w > ATLAS_W || y + h > ATLAS_H {
            return Err("Label atlas full".into());
        }
        let mut bytes = rgba.to_vec();
        for pixel in bytes.chunks_exact_mut(4) {
            let a = pixel[3] as u16;
            for channel in &mut pixel[..3] {
                *channel = ((*channel as u16 * a + 127) / 255) as u8;
            }
        }

        write(x, y, &bytes)?;
        self.shelf = [x + w, y, row.max(h)];
        Ok([x as f32, y as f32, w as f32, h as f32])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resource_stats_distinguish_allocations_from_configured_layers() {
        // Layers may be set before the first presentation and cleared later.
        let empty = resources(800, 600, (65552, false, 4), 0, 0);
        assert_eq!(empty.atlas_bytes, 4);
        let pending = resources(800, 600, (65552, false, 8388608), 3, 7);
        assert_eq!(
            serde_json::to_value(pending).unwrap(),
            serde_json::json!({
                "width":800, "height":600, "atlasBytes":8_388_608,
                "backingBytes":1_920_000, "materialBytes":0,
                "bufferBytes":65552, "materialCount":3, "atlasEntries":7
            })
        );
        let active = resources(800, 600, (67088, true, 8388608), 3, 7);
        let cleared = resources(800, 600, (67088, true, 8388608), 0, 0);
        assert_eq!(active.material_bytes, 3_840_000);
        assert_eq!(cleared.material_bytes, active.material_bytes);
        assert_eq!(cleared.buffer_bytes, active.buffer_bytes);
        assert_eq!(cleared.atlas_bytes, active.atlas_bytes);
        assert_eq!((cleared.material_count, cleared.atlas_entries), (0, 0));
    }

    #[test]
    fn sprite_scissor_is_physical_and_never_wraps_invalid_coordinates() {
        let clip = |bounds| sprite_damage(bounds, 1140, 740);
        assert_eq!(clip([0.; 4]).unwrap(), None);
        assert_eq!(
            clip([0., 12., 1140., 740.]).unwrap(),
            Some([0, 12, 1140, 740])
        );
        for bounds in [
            [0., 0., 0., 1.],
            [0., 3., 1., 2.],
            [0., 0., 1141., 740.],
            [0., 0., 1140., 741.],
            [-1., 0., 50., 10.],
            [f64::NAN, 0., 5., 2.],
            [0., 0., f64::INFINITY, 5.],
            [0., 0., 1.5, 2.],
        ] {
            assert!(clip(bounds).is_err());
        }
    }

    #[test]
    fn sprites_share_widget_instances_and_preserve_paint_order() {
        let uv = [4., 7., 100., 30.];
        let assets = HashMap::from([(
            9,
            Image {
                width: 100,
                height: 30,
                data: uv,
            },
        )]);
        let mut batch = Vec::new();
        let rows = [
            [-1., 0., 0., 1140., 740., 1.],
            [0., 4.25, 12., -8., 0., 0.5],
            [9., 10., -5., 200., 60., 0.75],
        ];
        assert_eq!(
            append_sprites(rows.as_flattened(), &assets, &mut batch),
            Ok(3)
        );
        assert_eq!(batch.len(), 3);
        assert_eq!(
            batch[0],
            instance(
                [0., 0., 1140., 740.],
                Color::hex(0xf3f6f5),
                [0.; 4],
                [0.; 4]
            )
        );
        assert_eq!(
            batch[1],
            instance(
                [4.25, 12., -8., 0.],
                Color::hex(0x56827a).alpha(0.5),
                [1., 2., 0., 0.],
                [0.; 4]
            )
        );
        assert_eq!(
            batch[2],
            instance(
                [10., -5., 200., 60.],
                Color::hex(0xffffff).alpha(0.75),
                [2., 0., 0., 0.],
                uv
            )
        );
        assert_eq!(bytemuck::cast_slice::<_, u8>(&batch).len(), 3 * 64);
    }

    #[test]
    fn malformed_sprite_tail_cannot_publish_a_valid_prefix() {
        let assets = HashMap::new();
        let old = vec![[1.; 16]];
        let mut batch = old.clone();
        let good = [-1., 0., 0., 1140., 740., 1.];
        for bad in [
            [1., 0., 0., 10., 10., 1.], // no such asset
            [-2., 0., 0., 10., 10., 1.],
            [0.5, 0., 0., 10., 10., 1.],
            [f32::NAN, 0., 0., 10., 10., 1.],
            [-1., 0., 0., 0., 10., 1.],
            [-1., 0., 0., 10., -1., 1.],
            [0., 0., 0., f32::INFINITY, 10., 1.],
            [0., f32::NAN, 0., 10., 10., 1.],
            [0., 0., 0., 10., 10., f32::NAN],
            [0., 0., 0., 10., 10., -0.1],
            [0., 0., 0., 10., 10., 1.1],
        ] {
            assert!(append_sprites([good, bad].as_flattened(), &assets, &mut batch).is_err());
            assert_eq!(batch, old);
        }
        assert!(append_sprites(&good[..5], &assets, &mut batch).is_err());
        assert_eq!(append_sprites(&[], &assets, &mut batch), Ok(0));
        assert_eq!(batch, old);
    }
}
