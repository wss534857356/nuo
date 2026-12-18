//! Cached monochrome outline masks and a one-line RGBA compositor for Nuo.
//! Targets horizontal Chinese and Latin board labels in a single static face.
//! Pair kerning and grapheme truncation do not provide complex script shaping.

mod mask;
#[cfg(test)]
mod tests;

use mask::Mask;
use std::collections::HashMap;
use ttf_parser::gpos::{PairAdjustment, PositioningSubtable};
use ttf_parser::{Face, GlyphId, Tag};
use unicode_segmentation::UnicodeSegmentation;
use wasm_bindgen::prelude::*;

const PAD: u32 = 2;
const MAX_WIDTH: u32 = 8192 - 2 * PAD;
const MAX_MASK_BYTES: usize = 16 * 1024 * 1024;
type Pairs = HashMap<(GlyphId, GlyphId), i16>;

fn parse(font: &[u8]) -> Result<Face<'_>, String> {
    Face::parse(font, 0).map_err(|_| "Invalid board font".into())
}

// Modern Latin faces generally store horizontal advance adjustments in
// GPOS. Use the legacy kern table only if no applicable pair is present.
fn kerning(face: &Face<'_>, left: GlyphId, right: GlyphId) -> i16 {
    if let Some(table) = face.tables().gpos {
        for feature in table.features {
            if feature.tag != Tag::from_bytes(b"kern") {
                continue;
            }
            for index in feature.lookup_indices {
                let Some(lookup) = table.lookups.get(index) else {
                    continue;
                };
                for sub in lookup.subtables.into_iter::<PositioningSubtable>() {
                    let PositioningSubtable::Pair(pair) = sub else {
                        continue;
                    };
                    let record = match pair {
                        PairAdjustment::Format1 { coverage, sets } => coverage
                            .get(left)
                            .and_then(|i| sets.get(i))
                            .and_then(|set| set.get(right)),
                        PairAdjustment::Format2 {
                            coverage,
                            classes,
                            matrix,
                        } if coverage.contains(left) => {
                            matrix.get((classes.0.get(left), classes.1.get(right)))
                        }
                        _ => None,
                    };
                    if let Some((first, _)) = record {
                        return first.x_advance;
                    }
                }
            }
        }
    }
    if let Some(table) = face.tables().kern {
        for sub in table.subtables {
            if sub.horizontal
                && !sub.has_cross_stream
                && !sub.variable
                && let Some(value) = sub.glyphs_kerning(left, right)
            {
                return value;
            }
        }
    }
    0
}

struct Placed {
    id: GlyphId,
    cluster: usize,
    x: f64,
    end: f64,
}

struct Line {
    glyphs: Vec<Placed>,
    scale: f64,
}

impl Line {
    fn width(&self) -> f32 {
        // Keep exact-width Han labels (e.g. 3 em at 16px) from acquiring
        // a spurious extra pixel when a font uses 1000 units per em.
        self.glyphs
            .last()
            .map_or(0., |g| (g.end * self.scale) as f32)
    }

    fn push(&mut self, face: &Face<'_>, pairs: &mut Pairs, id: GlyphId, cluster: usize) {
        let x = self.glyphs.last().map_or(0., |g| {
            if pairs.len() >= 16384 {
                pairs.clear();
            }
            let kern = pairs
                .entry((g.id, id))
                .or_insert_with(|| kerning(face, g.id, id));
            g.end + f64::from(*kern)
        });
        let end = x + f64::from(face.glyph_hor_advance(id).unwrap_or(face.units_per_em()));
        self.glyphs.push(Placed {
            id,
            cluster,
            x,
            end,
        });
    }

    fn remove_last_cluster(&mut self) {
        if let Some(last) = self.glyphs.pop() {
            self.glyphs.truncate(last.cluster);
        }
    }

    fn shape(
        face: &Face<'_>,
        pairs: &mut Pairs,
        fallback: GlyphId,
        text: &str,
        size: f32,
        limit: f32,
    ) -> Result<Self, String> {
        if !(size > 0. && size <= 256.) || text.len() > 65536 {
            return Err("Expected a board label up to 64 KiB at 0 < size <= 256".into());
        }
        let mut line = Self {
            glyphs: vec![],
            scale: f64::from(size) / f64::from(face.units_per_em()),
        };
        for cluster in text.graphemes(true) {
            let start = line.glyphs.len();
            let cluster = if cluster == "\r\n" { " " } else { cluster };
            for ch in cluster.chars() {
                let ch = match ch {
                    '\u{200b}'..='\u{200f}'
                    | '\u{2060}'
                    | '\u{fe00}'..='\u{fe0f}'
                    | '\u{feff}'
                    | '\u{e0100}'..='\u{e01ef}' => continue,
                    '\r' | '\n' | '\t' => ' ',
                    _ => ch,
                };
                let Some(id) = face.glyph_index(ch) else {
                    // One replacement for a missing cluster, including ZWJ emoji.
                    line.glyphs.truncate(start);
                    line.push(face, pairs, fallback, start);
                    break;
                };
                line.push(face, pairs, id, start);
            }
            if line.width() <= limit {
                continue;
            }
            line.glyphs.truncate(start);
            // Fit the complete suffix, including pair kerning at the boundary.
            let (dot, count) = match (face.glyph_index('…'), face.glyph_index('.')) {
                (Some(id), _) => (id, 1),
                (_, Some(id)) => (id, 3),
                _ => (fallback, 1),
            };
            loop {
                let cut = line.glyphs.len();
                for _ in 0..count {
                    line.push(face, pairs, dot, cut);
                }
                if line.width() <= limit {
                    break;
                }
                line.glyphs.truncate(cut);
                if cut == 0 {
                    break;
                }
                line.remove_last_cluster();
            }
            break;
        }
        Ok(line)
    }
}

#[wasm_bindgen]
pub struct Glyphs {
    font: Vec<u8>,
    fallback: GlyphId,
    middle: f32,
    pairs: Pairs,
    masks: HashMap<(u32, GlyphId), Mask>,
    mask_bytes: usize,
    width: u32,
    height: u32,
}

#[wasm_bindgen]
impl Glyphs {
    #[wasm_bindgen(constructor)]
    pub fn new(font: Vec<u8>) -> Result<Self, String> {
        let face = parse(&font)?;
        if face.tables().cmap.is_none() || face.tables().hmtx.is_none() {
            return Err("Missing font character or advance table".into());
        }
        let fallback = ['�', '□', '?']
            .into_iter()
            .find_map(|c| face.glyph_index(c))
            .unwrap_or(GlyphId(0));
        // Keep the baseline stable across labels, including punctuation-only
        // runs. Use the Chinese visual center if the board font provides it.
        let middle = ['中', '国', 'H']
            .into_iter()
            .find_map(|c| face.glyph_bounding_box(face.glyph_index(c)?))
            .map_or_else(
                || f32::from(face.ascender()) + f32::from(face.descender()),
                |b| f32::from(b.y_min) + f32::from(b.y_max),
            )
            * 0.5;
        Ok(Self {
            font,
            fallback,
            middle,
            pairs: HashMap::new(),
            masks: HashMap::new(),
            mask_bytes: 0,
            width: 0,
            height: 0,
        })
    }

    /// Untruncated pixel advance, without padding. No mask generation.
    pub fn measure(&mut self, text: &str, size: f32) -> Result<f32, String> {
        let face = parse(&self.font)?;
        Ok(Line::shape(
            &face,
            &mut self.pairs,
            self.fallback,
            text,
            size,
            f32::INFINITY,
        )?
        .width())
    }

    /// Straight RGBA bytes. Input color is 0xRRGGBBAA. max_width bounds
    /// content only, with two extra transparent pixels per side for overhang.
    pub fn render(
        &mut self,
        text: &str,
        size: f32,
        max_width: u32,
        rgba: u32,
    ) -> Result<Vec<u8>, String> {
        if max_width > MAX_WIDTH {
            return Err("Board content width exceeds 8188 px".into());
        }
        let face = parse(&self.font)?;
        let line = Line::shape(
            &face,
            &mut self.pairs,
            self.fallback,
            text,
            size,
            max_width as f32,
        )?;
        let width = line.width().ceil() as u32 + 2 * PAD;
        let height = (size * 1.6).ceil() as u32 + 2 * PAD;
        let baseline = (height as f32 * 0.5 + self.middle * line.scale as f32).round() as i32;
        let mut pixels = vec![0; (width * height * 4) as usize];
        for glyph in line.glyphs {
            let key = (size.to_bits(), glyph.id);
            if !self.masks.contains_key(&key) {
                let mask = Mask::new(&face, glyph.id, line.scale as f32)?;
                if self.masks.len() >= 16384 || self.mask_bytes + mask.alpha.len() > MAX_MASK_BYTES
                {
                    self.masks.clear();
                    self.mask_bytes = 0;
                }
                self.mask_bytes += mask.alpha.len();
                self.masks.insert(key, mask);
            }
            let x = PAD as i32 + (glyph.x * line.scale).round() as i32;
            self.masks[&key].blit(&mut pixels, width as usize, x, baseline, rgba.to_be_bytes());
        }
        self.width = width;
        self.height = height;
        Ok(pixels)
    }

    pub fn width(&self) -> u32 {
        self.width
    }
    pub fn height(&self) -> u32 {
        self.height
    }
    pub fn cached(&self) -> usize {
        self.masks.len()
    }
}
