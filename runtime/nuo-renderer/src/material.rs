//! Bounded, persistent screen-space effects. All layers sample the same
//! unmodified retained scene, including during an incremental sprite update.
use super::{Deserialize, Raster, wasm_bindgen};

pub(crate) const MAX_LAYERS: usize = 16;

#[derive(Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Filter,
    Frosted,
    Liquid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Shape {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    radius: Option<f32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Spec {
    kind: Kind,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    radius: Option<f32>,
    sigma: Option<f32>,
    saturation: Option<f32>,
    tint: Option<String>,
    refraction: Option<f32>,
    light: Option<[f32; 2]>,
    press: Option<f32>,
    secondary: Option<Shape>,
    merge: Option<f32>,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct Layer {
    pub rect: [f32; 4],
    pub params: [f32; 4],
    pub tint: [f32; 4],
    pub optics: [f32; 4],
    pub secondary: [f32; 4],
    pub join: [f32; 4],
}

fn range(value: f32, min: f32, max: f32, field: &str) -> Result<f32, String> {
    if !(min..=max).contains(&value) {
        return Err(format!("Expected {field} within {min}..{max}"));
    }
    Ok(value)
}

impl Shape {
    fn checked(self, default_radius: f32) -> Result<([f32; 4], f32), String> {
        let rect = [
            range(self.x, -65536., 65536., "x")?,
            range(self.y, -65536., 65536., "y")?,
            range(self.width, 0.01, 65536., "width")?,
            range(self.height, 0.01, 65536., "height")?,
        ];
        let radius = range(self.radius.unwrap_or(default_radius), 0., 65536., "radius")?;
        Ok((rect, radius.min(self.width.min(self.height) * 0.5)))
    }
}

fn rgba(s: &str) -> Result<[f32; 4], String> {
    let hex = s.strip_prefix('#').ok_or("Expected #rrggbb or #rrggbbaa")?;
    if !matches!(hex.len(), 6 | 8) || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Expected #rrggbb or #rrggbbaa".into());
    }
    let n = u32::from_str_radix(hex, 16).map_err(|e| e.to_string())?;
    let color = if hex.len() == 6 { n << 8 | 255 } else { n };
    Ok(color.to_be_bytes().map(|v| v as f32 / 255.))
}

impl TryFrom<Spec> for Layer {
    type Error = String;
    fn try_from(m: Spec) -> Result<Self, String> {
        let (kind, radius, sigma, sat, refraction, tint) = match m.kind {
            Kind::Filter => (0., 0., 8., 1., 0., "#00000000"),
            Kind::Frosted => (1., 24., 12., 1.2, 0., "#f5fbff5c"),
            Kind::Liquid => (2., 48., 2., 1.12, 18., "#effaff19"),
        };
        let (rect, r) = Shape {
            x: m.x,
            y: m.y,
            width: m.width,
            height: m.height,
            radius: m.radius,
        }
        .checked(radius)?;
        if m.kind != Kind::Liquid
            && (m.secondary.is_some()
                || m.merge.is_some()
                || m.refraction.is_some()
                || m.press.is_some()
                || m.light.is_some())
        {
            return Err("Only liquid materials support optics or a second shape".into());
        }
        if m.merge.is_some() && m.secondary.is_none() {
            return Err("merge requires a secondary shape".into());
        }
        let (secondary, r2) = match m.secondary {
            Some(other) => other.checked(r)?,
            None => ([0.; 4], 0.),
        };
        let light = m.light.unwrap_or([-0.6, -0.8]);
        Ok(Self {
            rect,
            params: [
                r,
                range(m.sigma.unwrap_or(sigma), 0., 24., "sigma")?,
                range(m.saturation.unwrap_or(sat), 0., 4., "saturation")?,
                range(m.refraction.unwrap_or(refraction), 0., 64., "refraction")?,
            ],
            tint: rgba(m.tint.as_deref().unwrap_or(tint))?,
            optics: [
                kind,
                range(light[0], -1., 1., "light x")?,
                range(light[1], -1., 1., "light y")?,
                range(m.press.unwrap_or(0.), 0., 1., "press")?,
            ],
            secondary,
            join: [
                r2,
                range(m.merge.unwrap_or(48.), 0., 160., "merge")?,
                0.,
                0.,
            ],
        })
    }
}

impl Layer {
    // Output fringe includes the maximum expansion of polynomial smooth-min.
    // Horizontal blur must also cover every refracted vertical tap, including
    // linear filtering at the boundaries, even if the shape is partly offscreen.
    pub(crate) fn bounds(&self, width: u32, height: u32, horizontal: bool) -> Option<[u32; 4]> {
        let [mut x, mut y, w, h] = self.rect;
        let (mut right, mut bottom) = (x + w, y + h);
        let mut pad = 1.;
        let [u, v, bw, bh] = self.secondary;
        if bw > 0. {
            x = x.min(u);
            y = y.min(v);
            right = right.max(u + bw);
            bottom = bottom.max(v + bh);
            pad += self.join[1] * 0.25;
        }
        let dx = if horizontal && self.optics[0] == 2. {
            1.2 * self.params[3] + 5.
        } else {
            0.
        };
        let dy = dx
            + if horizontal {
                (3. * self.params[1]).ceil() + 1.
            } else {
                0.
            };
        let l = (x - pad - dx).floor().max(0.) as u32;
        let t = (y - pad - dy).floor().max(0.) as u32;
        let r = ((right + pad + dx).ceil() as u32).min(width);
        let b = ((bottom + pad + dy).ceil() as u32).min(height);
        if r <= l || b <= t {
            return None;
        }
        Some([l, t, r - l, b - t])
    }
}

fn parse(json: &str) -> Result<Vec<Layer>, String> {
    if json.len() > 32768 {
        return Err("Material configuration exceeds 32 KiB".into());
    }
    let specs: Vec<Spec> = serde_json::from_str(json).map_err(|e| e.to_string())?;
    if specs.len() > MAX_LAYERS {
        return Err(format!("At most {MAX_LAYERS} material layers"));
    }
    specs.into_iter().map(Layer::try_from).collect()
}

// A pending configuration and the last presented image are independent.
// In particular, redraw and capture can still need the previous composition
// after set_materials("[]") but before presenting the unfiltered scene.
pub(super) fn release<T>(
    cache: &mut Option<T>,
    configured: usize,
    showing: bool,
) -> Result<(), String> {
    if configured != 0 || showing {
        return Err("Clear materials and present the unfiltered scene before releasing".into());
    }
    *cache = None;
    Ok(())
}

#[wasm_bindgen]
impl Raster {
    /// Replace all overlays atomically. The next scene submit or explicit
    /// presentMaterials() applies them. Use "[]" to clear.
    #[wasm_bindgen(js_name=setMaterials)]
    pub fn set_materials(&mut self, json: &str) -> Result<(), String> {
        self.materials = parse(json)?;
        Ok(())
    }

    /// Recompose the retained scene without resubmitting sprites.
    #[wasm_bindgen(js_name=presentMaterials)]
    pub fn present_materials(&mut self) -> Result<(), String> {
        self.present_layers()
    }

    /// Drop the optional composition resources after clearing and presenting.
    /// The next filtered presentation allocates them again on demand.
    #[wasm_bindgen(js_name=releaseMaterialCache)]
    pub fn release_material_cache(&mut self) -> Result<(), String> {
        self.device.release_material_cache(self.materials.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_keeps_configured_or_presented_materials_alive() {
        let mut cache = Some(42);
        for (count, showing) in [(1, false), (1, true), (0, true)] {
            assert!(release(&mut cache, count, showing).is_err());
            assert_eq!(cache, Some(42));
        }
        release(&mut cache, 0, false).unwrap();
        assert!(cache.is_none());
        release(&mut cache, 0, false).unwrap();
    }

    #[test]
    fn defaults_and_validation() {
        let base = r#"{"kind":"frosted","x":20,"y":5,"width":88,"height":24}"#;
        let layer = parse(&format!("[{base}]")).unwrap()[0];
        assert_eq!(layer.params, [12., 12., 1.2, 0.]);
        assert_eq!(layer.bounds(100, 100, false), Some([19, 4, 81, 26]));
        assert_eq!(layer.bounds(100, 100, true), Some([19, 0, 81, 67]));
        assert_eq!(rgba("#00ff00").unwrap(), [0., 1., 0., 1.]);
        assert!(rgba("#%%%222").is_err());
        assert!(parse(&format!("[{}]", [base; 17].join(","))).is_err());
        for bad in [
            r#""sigma":-1"#,
            r#""refraction":1"#,
            r#""hue":4"#,
            r#""saturation":7"#,
        ] {
            assert!(parse(&format!("[{},{}{}]", &base[..base.len() - 1], bad, "}")).is_err());
        }
    }
    #[test]
    fn liquid_bounds_cover_both_shapes_and_sampling() {
        let l = parse(
            r#"[{"kind":"liquid","x":-100,"y":-100,"width":20,"height":20,
            "secondary":{"x":80,"y":70,"width":10,"height":20},"merge":40}]"#,
        )
        .unwrap()[0];
        assert_eq!(l.bounds(200, 200, false), Some([0, 0, 101, 101]));
        assert_eq!(l.bounds(200, 200, true), Some([0, 0, 128, 135]));
        assert_eq!(
            Layer {
                secondary: [0.; 4],
                ..l
            }
            .bounds(200, 200, false),
            None
        );
    }
}
