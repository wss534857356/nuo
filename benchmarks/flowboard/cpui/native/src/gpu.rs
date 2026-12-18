//! WebGL2 renderer. The browser owns the context, this device owns its GL
//! resources and retained color buffer. No frame pixels travel back to JS.
use super::*;
use web_sys::{
    WebGl2RenderingContext as Gl, WebGlBuffer, WebGlFramebuffer, WebGlProgram, WebGlShader,
    WebGlTexture,
};

pub(super) type Asset = [f32; 4];
const ATLAS_W: u32 = 1024;
const ATLAS_H: u32 = 512;
// Four vec4 attributes: geometry, unpremultiplied color, style, atlas rect.
type Instance = [f32; 16];
const STRIDE: usize = size_of::<Instance>();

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

fn instance(geometry: [f32; 4], color: Color, style: [f32; 4], asset: Asset) -> Instance {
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

fn shader(gl: &Gl, kind: u32, source: &str) -> Result<WebGlShader, String> {
    let s = gl.create_shader(kind).ok_or("Missing WebGL shader")?;
    gl.shader_source(&s, source);
    gl.compile_shader(&s);
    if gl.get_shader_parameter(&s, Gl::COMPILE_STATUS).as_bool() != Some(true) {
        let reason = gl
            .get_shader_info_log(&s)
            .unwrap_or_else(|| "Shader compile failed".into());
        gl.delete_shader(Some(&s));
        return Err(reason);
    }
    Ok(s)
}

fn program(gl: &Gl) -> Result<WebGlProgram, String> {
    let vs = shader(gl, Gl::VERTEX_SHADER, include_str!("batch.vert"))?;
    let fs = shader(gl, Gl::FRAGMENT_SHADER, include_str!("batch.frag"))?;
    let p = gl.create_program().ok_or("Missing WebGL program")?;
    gl.attach_shader(&p, &vs);
    gl.attach_shader(&p, &fs);
    gl.link_program(&p);
    gl.delete_shader(Some(&vs));
    gl.delete_shader(Some(&fs));
    if gl.get_program_parameter(&p, Gl::LINK_STATUS).as_bool() != Some(true) {
        let reason = gl
            .get_program_info_log(&p)
            .unwrap_or_else(|| "WebGL link failed".into());
        gl.delete_program(Some(&p));
        return Err(reason);
    }
    Ok(p)
}

fn texture(gl: &Gl, width: u32, height: u32, filter: u32) -> Result<WebGlTexture, String> {
    let t = gl.create_texture().ok_or("Missing WebGL texture")?;
    gl.bind_texture(Gl::TEXTURE_2D, Some(&t));
    gl.tex_storage_2d(Gl::TEXTURE_2D, 1, Gl::RGBA8, width as i32, height as i32);
    for param in [Gl::TEXTURE_MIN_FILTER, Gl::TEXTURE_MAG_FILTER] {
        gl.tex_parameteri(Gl::TEXTURE_2D, param, filter as i32)
    }
    Ok(t)
}

pub(super) struct Device {
    gl: Gl,
    program: WebGlProgram,
    buffer: WebGlBuffer,
    fb: WebGlFramebuffer,
    backing: WebGlTexture,
    atlas: WebGlTexture,
    shelf: [u32; 3],
    pending_bytes: usize,
    batch: Vec<Instance>,
}

impl Device {
    fn new(gl: Gl, width: u32, height: u32) -> Result<Self, String> {
        let program = program(&gl)?;
        gl.use_program(Some(&program));
        let res = gl
            .get_uniform_location(&program, "resolution")
            .ok_or("Missing resolution")?;
        gl.uniform2f(Some(&res), width as f32, height as f32);
        gl.viewport(0, 0, width as i32, height as i32);
        gl.disable(Gl::DITHER);
        gl.enable(Gl::BLEND);
        gl.blend_func(Gl::ONE, Gl::ONE_MINUS_SRC_ALPHA);
        let buffer = gl.create_buffer().ok_or("Missing instance buffer")?;
        gl.bind_buffer(Gl::ARRAY_BUFFER, Some(&buffer));
        for i in 0..4 {
            gl.enable_vertex_attrib_array(i);
            gl.vertex_attrib_pointer_with_i32(i, 4, Gl::FLOAT, false, STRIDE as i32, i as i32 * 16);
            gl.vertex_attrib_divisor(i, 1);
        }
        let backing = texture(&gl, width, height, Gl::NEAREST)?;
        let fb = gl
            .create_framebuffer()
            .ok_or("Missing retained framebuffer")?;
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&fb));
        gl.framebuffer_texture_2d(
            Gl::FRAMEBUFFER,
            Gl::COLOR_ATTACHMENT0,
            Gl::TEXTURE_2D,
            Some(&backing),
            0,
        );
        if gl.check_framebuffer_status(Gl::FRAMEBUFFER) != Gl::FRAMEBUFFER_COMPLETE {
            return Err("Retained framebuffer unavailable".into());
        }
        gl.active_texture(Gl::TEXTURE0);
        let atlas = texture(&gl, ATLAS_W, ATLAS_H, Gl::LINEAR)?;
        if gl.get_error() != Gl::NO_ERROR {
            return Err("WebGL2 initialization failed".into());
        }
        Ok(Self {
            gl,
            program,
            buffer,
            fb,
            backing,
            atlas,
            shelf: [0; 3],
            pending_bytes: 0,
            batch: vec![],
        })
    }

    pub(super) fn upload(&mut self, w: u32, h: u32, rgba: &[u8]) -> Result<Asset, String> {
        let [mut x, mut y, mut row] = self.shelf;
        if x + w > ATLAS_W {
            x = 0;
            y += row;
            row = 0;
        }
        if w > ATLAS_W || y + h > ATLAS_H {
            return Err("Flowboard label atlas full".into());
        }
        let mut bytes = rgba.to_vec();
        for pixel in bytes.chunks_exact_mut(4) {
            let a = pixel[3] as u16;
            for channel in &mut pixel[..3] {
                *channel = ((*channel as u16 * a + 127) / 255) as u8;
            }
        }
        self.gl
            .tex_sub_image_2d_with_i32_and_i32_and_u32_and_type_and_opt_u8_array(
                Gl::TEXTURE_2D,
                0,
                x as i32,
                y as i32,
                w as i32,
                h as i32,
                Gl::RGBA,
                Gl::UNSIGNED_BYTE,
                Some(&bytes),
            )
            .map_err(|e| format!("Texture upload: {e:?}"))?;
        self.shelf = [x + w, y, row.max(h)];
        self.pending_bytes += bytes.len();
        Ok([x as f32, y as f32, w as f32, h as f32])
    }
}

impl Drop for Device {
    fn drop(&mut self) {
        let gl = &self.gl;
        gl.use_program(None);
        gl.delete_program(Some(&self.program));
        gl.delete_buffer(Some(&self.buffer));
        gl.delete_framebuffer(Some(&self.fb));
        gl.delete_texture(Some(&self.backing));
        gl.delete_texture(Some(&self.atlas));
    }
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
        gl: Gl,
    ) -> Result<Self, String> {
        Self::init(
            width,
            height,
            logical_width,
            logical_height,
            incremental,
            || Device::new(gl, width, height),
        )
    }
}

impl Raster {
    pub(super) fn paint(&mut self, dirty: Option<[usize; 4]>) -> Result<Stats, String> {
        let device = &mut self.device;
        let g = &device.gl;
        if g.is_context_lost() {
            return Err("WebGL2 context lost".into());
        }
        let w = self.width as i32;
        let h = self.height as i32;
        let [l, t, r, b] = dirty
            .unwrap_or([0, 0, self.width, self.height])
            .map(|v| v as i32);
        device.batch.clear();
        let mut painted = 0;
        for item in &self.list {
            let p = item.moved.as_ref().unwrap_or(&item.base);
            let box_ = p.bounds;
            if dirty.is_some()
                && (box_.right() <= l as f32
                    || box_.bottom() <= t as f32
                    || box_.x >= r as f32
                    || box_.y >= b as f32)
            {
                continue;
            }
            p.append(&mut device.batch, &self.assets);
            painted += 1;
        }
        g.bind_framebuffer(Gl::FRAMEBUFFER, Some(&device.fb));
        g.enable(Gl::SCISSOR_TEST);
        g.scissor(l, h - b, r - l, b - t);
        g.clear_color(227. / 255., 235. / 255., 231. / 255., 1.);
        g.clear(Gl::COLOR_BUFFER_BIT);
        let clip = self.fit.clip;
        let x0 = l.max(clip.x.round() as i32);
        let y0 = t.max(clip.y.round() as i32);
        let x1 = r.min(clip.right().round() as i32);
        let y1 = b.min(clip.bottom().round() as i32);
        g.scissor(x0, h - y1, (x1 - x0).max(0), (y1 - y0).max(0));
        let instances = device.batch.len();
        let bytes = bytemuck::cast_slice(&device.batch);
        let uploaded_bytes = bytes.len() + std::mem::take(&mut device.pending_bytes);
        let draws = usize::from(instances != 0);
        if draws > 0 {
            g.buffer_data_with_u8_array(Gl::ARRAY_BUFFER, bytes, Gl::STREAM_DRAW);
            g.draw_arrays_instanced(Gl::TRIANGLE_STRIP, 0, 4, instances as i32);
        }
        // Default WebGL buffers are disposable. Keep the authoritative pixels
        // in the FBO and present them with a single GPU-to-GPU blit.
        g.disable(Gl::SCISSOR_TEST);
        g.bind_framebuffer(Gl::DRAW_FRAMEBUFFER, None);
        g.blit_framebuffer(0, 0, w, h, 0, 0, w, h, Gl::COLOR_BUFFER_BIT, Gl::NEAREST);
        g.bind_framebuffer(Gl::READ_FRAMEBUFFER, None);
        g.flush();
        Ok(Stats {
            dirty,
            painted,
            total: self.list.len(),
            draws,
            instances,
            uploaded_bytes,
        })
    }
}
