//! WebGL2 renderer. The browser owns the context, this device owns its GL
//! resources and retained color buffer. No frame pixels travel back to JS.
use super::*;
use web_sys::{
    WebGl2RenderingContext as Gl, WebGlBuffer, WebGlFramebuffer, WebGlProgram, WebGlShader,
    WebGlTexture,
};

use crate::batch::{ATLAS_H, ATLAS_W, Atlas, Instance, STRIDE};

#[path = "gl_material.rs"]
mod effects;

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

fn program(gl: &Gl, vertex: &str, fragment: &str) -> Result<WebGlProgram, String> {
    let vs = shader(gl, Gl::VERTEX_SHADER, vertex)?;
    let fs = shader(gl, Gl::FRAGMENT_SHADER, fragment).inspect_err(|_| {
        gl.delete_shader(Some(&vs));
    })?;
    let Some(p) = gl.create_program() else {
        gl.delete_shader(Some(&vs));
        gl.delete_shader(Some(&fs));
        return Err("Missing WebGL program".into());
    };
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

// All render targets use the same physical pixel grid. A refracted sample
// outside the canvas must see the closest edge, never the opposite edge.
struct Target {
    gl: Gl,
    fb: WebGlFramebuffer,
    texture: WebGlTexture,
}

impl Target {
    fn new(gl: &Gl, width: u32, height: u32) -> Result<Self, String> {
        let texture = texture(gl, width, height, Gl::LINEAR)?;
        for axis in [Gl::TEXTURE_WRAP_S, Gl::TEXTURE_WRAP_T] {
            gl.tex_parameteri(Gl::TEXTURE_2D, axis, Gl::CLAMP_TO_EDGE as i32);
        }
        let Some(fb) = gl.create_framebuffer() else {
            gl.delete_texture(Some(&texture));
            return Err("Missing WebGL framebuffer".into());
        };
        let target = Self {
            gl: gl.clone(),
            fb,
            texture,
        };
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&target.fb));
        gl.framebuffer_texture_2d(
            Gl::FRAMEBUFFER,
            Gl::COLOR_ATTACHMENT0,
            Gl::TEXTURE_2D,
            Some(&target.texture),
            0,
        );
        if gl.check_framebuffer_status(Gl::FRAMEBUFFER) != Gl::FRAMEBUFFER_COMPLETE {
            return Err("Incomplete WebGL framebuffer".into());
        }
        Ok(target)
    }
}

impl Drop for Target {
    fn drop(&mut self) {
        self.gl.delete_framebuffer(Some(&self.fb));
        self.gl.delete_texture(Some(&self.texture));
    }
}

pub(super) struct Device {
    gl: Gl,
    program: WebGlProgram,
    buffer: WebGlBuffer,
    buffer_bytes: u64,
    backing: Target,
    effects: Option<effects::Pass>,
    showing_effects: bool,
    atlas: WebGlTexture,
    packing: Atlas,
    pending_bytes: usize,
    batch: Vec<Instance>,
}

impl Device {
    fn new(gl: Gl, width: u32, height: u32) -> Result<Self, String> {
        let program = program(&gl, include_str!("batch.vert"), include_str!("batch.frag"))?;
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
        gl.active_texture(Gl::TEXTURE0);
        let backing = Target::new(&gl, width, height)?;
        let atlas = texture(&gl, ATLAS_W, ATLAS_H, Gl::LINEAR)?;
        if gl.get_error() != Gl::NO_ERROR {
            return Err("WebGL2 initialization failed".into());
        }
        Ok(Self {
            gl,
            program,
            buffer,
            buffer_bytes: 0,
            backing,
            effects: None,
            showing_effects: false,
            atlas,
            packing: Atlas::default(),
            pending_bytes: 0,
            batch: vec![],
        })
    }

    pub(super) fn resize(&mut self, width: u32, height: u32) -> Result<(), String> {
        self.check()?;
        let gl = &self.gl;
        let res = gl
            .get_uniform_location(&self.program, "resolution")
            .ok_or("Missing resolution")?;
        gl.active_texture(Gl::TEXTURE0);
        let backing = Target::new(gl, width, height);
        gl.bind_framebuffer(Gl::FRAMEBUFFER, None);
        gl.bind_texture(Gl::TEXTURE_2D, Some(&self.atlas));
        self.backing = backing?;
        self.effects = None;
        self.showing_effects = false;
        gl.use_program(Some(&self.program));
        gl.uniform2f(Some(&res), width as f32, height as f32);
        gl.viewport(0, 0, width as i32, height as i32);
        Ok(())
    }

    pub(super) fn clear_assets(&mut self) {
        self.packing = Atlas::default();
        self.pending_bytes = 0;
    }

    fn check(&self) -> Result<(), String> {
        if self.gl.is_context_lost() {
            return Err("WebGL2 context lost".into());
        }
        Ok(())
    }

    pub(super) fn storage(&self) -> Result<(u64, bool, u64), String> {
        self.check()?;
        // The GL programs use ordinary uniforms, not uniform buffers.
        Ok((
            self.buffer_bytes,
            self.effects.is_some(),
            u64::from(ATLAS_W) * u64::from(ATLAS_H) * 4,
        ))
    }

    pub(super) fn release_material_cache(&mut self, count: usize) -> Result<(), String> {
        self.check()?;
        // The completed blit unbound both framebuffers, and compose restored
        // the scene program and atlas. Dropping the pass requires no bindings.
        material::release(&mut self.effects, count, self.showing_effects)
    }

    pub(super) fn begin_batch(&mut self, _partial: bool) -> Result<&mut Vec<Instance>, String> {
        self.check()?;
        self.batch.clear();
        Ok(&mut self.batch)
    }

    pub(super) fn upload(&mut self, w: u32, h: u32, rgba: &[u8]) -> Result<Asset, String> {
        self.write_asset(w, h, rgba, None)
    }
    pub(super) fn write_asset(
        &mut self,
        w: u32,
        h: u32,
        rgba: &[u8],
        slot: Option<Asset>,
    ) -> Result<Asset, String> {
        let uv = self.packing.write(w, h, rgba, slot, |x, y, bytes| {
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
                    Some(bytes),
                )
                .map_err(|e| format!("Texture upload: {e:?}"))?;
            Ok(())
        })?;
        self.pending_bytes += rgba.len();
        Ok(uv)
    }
}

impl Drop for Device {
    fn drop(&mut self) {
        let gl = &self.gl;
        gl.use_program(None);
        gl.delete_program(Some(&self.program));
        gl.delete_buffer(Some(&self.buffer));
        gl.delete_texture(Some(&self.atlas));
    }
}

impl Raster {
    // The caller has already bound the source to READ_FRAMEBUFFER.
    fn blit_to_screen(&mut self) {
        let g = &self.device.gl;
        let (w, h) = (self.width as i32, self.height as i32);
        g.bind_framebuffer(Gl::DRAW_FRAMEBUFFER, None);
        g.blit_framebuffer(0, 0, w, h, 0, 0, w, h, Gl::COLOR_BUFFER_BIT, Gl::NEAREST);
        g.bind_framebuffer(Gl::READ_FRAMEBUFFER, None);
        g.flush();
        self.device.showing_effects = !self.materials.is_empty();
    }

    pub(super) fn present_layers(&mut self) -> Result<(), String> {
        let d = &mut self.device;
        let g = &d.gl;
        d.check()?;
        if self.materials.is_empty() {
            // On a fresh OffscreenCanvas frame the first operation would be a
            // blit with no preceding draw. Initialize the disposable buffer
            // explicitly so a deferred browser clear cannot erase that blit.
            g.bind_framebuffer(Gl::DRAW_FRAMEBUFFER, None);
            g.disable(Gl::SCISSOR_TEST);
            g.clear(Gl::COLOR_BUFFER_BIT);
            g.bind_framebuffer(Gl::READ_FRAMEBUFFER, Some(&d.backing.fb));
        } else {
            if d.effects.is_none() {
                let pass = effects::Pass::new(g, self.width as u32, self.height as u32);
                // A failed shader or FBO allocation must not break the next
                // upload, scene batch, or unfiltered presentation.
                g.bind_framebuffer(Gl::FRAMEBUFFER, None);
                g.use_program(Some(&d.program));
                g.bind_texture(Gl::TEXTURE_2D, Some(&d.atlas));
                d.effects = Some(pass?);
            }
            if let Some(pass) = &d.effects {
                pass.compose(&d.backing, &self.materials);
                g.use_program(Some(&d.program));
                g.bind_texture(Gl::TEXTURE_2D, Some(&d.atlas));
            }
        }
        self.blit_to_screen();
        Ok(())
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
    pub(super) fn submit(
        &mut self,
        dirty: Option<[usize; 4]>,
        clip: Rect,
        painted: usize,
        total: usize,
    ) -> Result<Stats, String> {
        let device = &mut self.device;
        let g = &device.gl;
        let h = self.height as i32;
        let [l, t, r, b] = dirty
            .unwrap_or([0, 0, self.width, self.height])
            .map(|v| v as i32);
        g.bind_framebuffer(Gl::FRAMEBUFFER, Some(&device.backing.fb));
        g.enable(Gl::SCISSOR_TEST);
        g.scissor(l, h - b, r - l, b - t);
        g.clear_color(227. / 255., 235. / 255., 231. / 255., 1.);
        g.clear(Gl::COLOR_BUFFER_BIT);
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
            // bufferData replaces the store. Empty submits leave it intact.
            device.buffer_bytes = bytes.len() as u64;
            g.draw_arrays_instanced(Gl::TRIANGLE_STRIP, 0, 4, instances as i32);
        }
        // Default WebGL buffers are disposable. Keep the authoritative pixels
        // in the FBO and present them with a single GPU-to-GPU blit.
        g.disable(Gl::SCISSOR_TEST);
        if self.materials.is_empty() {
            self.blit_to_screen();
        } else {
            self.present_layers()?;
        }
        Ok(Stats {
            dirty,
            painted,
            total,
            draws,
            instances,
            uploaded_bytes,
        })
    }
}
