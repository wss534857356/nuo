//! CPU-side preparation shared by WebGL2 and wgpu. One instance is four vec4s.
use super::*;

pub(super) type Asset = [f32; 4];
// Space for 200 independent board titles, UI chrome and edits between repacks.
pub(super) const ATLAS_W: u32 = 2048;
pub(super) const ATLAS_H: u32 = 1024;
// Four vec4 attributes: geometry, unpremultiplied color, style, atlas rect.
pub(super) type Instance = [f32; 16];
pub(super) const STRIDE: usize = size_of::<Instance>();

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

pub(super) fn collect(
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

#[derive(Default)]
pub(super) struct Atlas {
    shelf: [u32; 3],
}

impl Atlas {
    pub(super) fn insert(
        &mut self,
        w: u32,
        h: u32,
        rgba: &[u8],
        write: impl FnOnce(u32, u32, &[u8]) -> Result<(), String>,
    ) -> Result<Asset, String> {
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
