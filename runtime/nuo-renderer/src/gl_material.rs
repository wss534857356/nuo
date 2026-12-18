//! Allocated only on the first material presentation. Every layer samples
//! the untouched scene, never another layer or a previous composition.
use super::{Gl, Target, WebGlProgram, program};
use crate::material::Layer;
use web_sys::WebGlUniformLocation;

pub(super) struct Pass {
    horizontal: Target,
    output: Target,
    program: WebGlProgram,
    layer: WebGlUniformLocation,
    blur: WebGlUniformLocation,
    width: u32,
    height: u32,
}

impl Pass {
    pub(super) fn new(g: &Gl, width: u32, height: u32) -> Result<Self, String> {
        let horizontal = Target::new(g, width, height)?;
        let output = Target::new(g, width, height)?;
        let program = program(
            g,
            include_str!("gl_material.vert"),
            include_str!("gl_material.frag"),
        )?;
        let location = |name| g.get_uniform_location(&program, name);
        let (Some(layer), Some(blur), Some(scene), Some(blurred)) = (
            location("layer[0]"),
            location("horizontal"),
            location("scene"),
            location("blurred_x"),
        ) else {
            g.delete_program(Some(&program));
            return Err("Missing WebGL material uniforms".into());
        };
        g.use_program(Some(&program));
        g.uniform1i(Some(&scene), 0);
        g.uniform1i(Some(&blurred), 1);
        Ok(Self {
            horizontal,
            output,
            program,
            layer,
            blur,
            width,
            height,
        })
    }

    fn draw(&self, g: &Gl, target: &Target, [x, y, w, h]: [u32; 4], horizontal: bool) {
        g.bind_framebuffer(Gl::DRAW_FRAMEBUFFER, Some(&target.fb));
        g.scissor(x as i32, (self.height - y - h) as i32, w as i32, h as i32);
        g.uniform1i(Some(&self.blur), i32::from(horizontal));
        g.draw_arrays(Gl::TRIANGLES, 0, 3);
    }

    pub(super) fn compose(&self, backing: &Target, layers: &[Layer]) {
        let g = &backing.gl;
        let (w, h) = (self.width as i32, self.height as i32);
        g.bind_framebuffer(Gl::READ_FRAMEBUFFER, Some(&backing.fb));
        g.bind_framebuffer(Gl::DRAW_FRAMEBUFFER, Some(&self.output.fb));
        g.blit_framebuffer(0, 0, w, h, 0, 0, w, h, Gl::COLOR_BUFFER_BIT, Gl::NEAREST);
        g.use_program(Some(&self.program));
        for i in 0..4 {
            g.disable_vertex_attrib_array(i);
        }
        g.bind_texture(Gl::TEXTURE_2D, Some(&backing.texture));
        g.active_texture(Gl::TEXTURE1);
        g.enable(Gl::SCISSOR_TEST);
        for layer in layers {
            let Some(bounds) = layer.bounds(self.width, self.height, false) else {
                continue;
            };
            let values = bytemuck::cast_slice(std::slice::from_ref(layer));
            g.uniform4fv_with_f32_array(Some(&self.layer), values);
            if layer.params[1] > 0.0
                && let Some(region) = layer.bounds(self.width, self.height, true)
            {
                // Both active samplers must be complete and distinct from
                // the draw target, even when a shader branch skips a sample.
                g.bind_texture(Gl::TEXTURE_2D, Some(&backing.texture));
                g.disable(Gl::BLEND);
                self.draw(g, &self.horizontal, region, true);
                g.enable(Gl::BLEND);
            }
            g.bind_texture(Gl::TEXTURE_2D, Some(&self.horizontal.texture));
            self.draw(g, &self.output, bounds, false);
        }
        g.disable(Gl::SCISSOR_TEST);
        g.bind_texture(Gl::TEXTURE_2D, None);
        g.active_texture(Gl::TEXTURE0);
        for i in 0..4 {
            g.enable_vertex_attrib_array(i);
        }
        // The caller restores the scene program and atlas and blits this source.
        g.bind_framebuffer(Gl::READ_FRAMEBUFFER, Some(&self.output.fb));
    }
}

impl Drop for Pass {
    fn drop(&mut self) {
        self.output.gl.delete_program(Some(&self.program));
    }
}
