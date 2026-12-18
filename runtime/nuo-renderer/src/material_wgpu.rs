//! GPU-only material composition, allocated lazily on the first filtered frame.
use super::{Device, FORMAT, Layer, MAX_LAYERS, attachment, buffer, texture};

pub(super) struct Passes {
    horizontal: wgpu::RenderPipeline,
    composite: wgpu::RenderPipeline,
    from_scene: wgpu::BindGroup,
    from_both: wgpu::BindGroup,
    scratch: wgpu::TextureView,
    target: wgpu::TextureView,
    pub(super) instances: wgpu::Buffer,
    pub(super) output: wgpu::Texture,
    pub(super) screen: wgpu::BindGroup,
}

impl Passes {
    pub(super) fn new(d: &Device) -> Self {
        let gpu = &d.gpu;
        let shader = gpu.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Nuo materials"),
            source: wgpu::ShaderSource::Wgsl(include_str!("material.wgsl").into()),
        });
        let attributes = wgpu::vertex_attr_array![
            0 => Float32x4, 1 => Float32x4, 2 => Float32x4,
            3 => Float32x4, 4 => Float32x4, 5 => Float32x4,
        ];
        let pipeline = |name: &str, blend| {
            gpu.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(name),
                layout: None,
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[wgpu::VertexBufferLayout {
                        array_stride: size_of::<Layer>() as u64,
                        step_mode: wgpu::VertexStepMode::Instance,
                        attributes: &attributes,
                    }],
                },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                multiview: None,
                cache: None,
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some(name),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: FORMAT,
                        blend,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
            })
        };
        let horizontal = pipeline("horizontal", None);
        let composite = pipeline(
            "composite",
            Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
        );
        let w = d.config.width;
        let h = d.config.height;
        let scratch = texture(
            gpu,
            "Nuo horizontal blur",
            w,
            h,
            wgpu::TextureUsages::RENDER_ATTACHMENT,
        )
        .create_view(&Default::default());
        let output = texture(
            gpu,
            "Nuo composite",
            w,
            h,
            wgpu::TextureUsages::RENDER_ATTACHMENT
                | wgpu::TextureUsages::COPY_DST
                | wgpu::TextureUsages::COPY_SRC,
        );
        let target = output.create_view(&Default::default());
        let sampler = gpu.create_sampler(&wgpu::SamplerDescriptor {
            min_filter: wgpu::FilterMode::Linear,
            mag_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let inputs = [
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&d.view),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::Sampler(&sampler),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::TextureView(&scratch),
            },
        ];
        let bind = |pipeline: &wgpu::RenderPipeline, entries: &[wgpu::BindGroupEntry]| {
            gpu.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Nuo material bindings"),
                layout: &pipeline.get_bind_group_layout(0),
                entries,
            })
        };
        let from_scene = bind(&horizontal, &inputs[..2]);
        let from_both = bind(&composite, &inputs);
        let screen = bind(
            &d.screen,
            &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&target),
            }],
        );
        Self {
            horizontal,
            composite,
            from_scene,
            from_both,
            scratch,
            target,
            output,
            screen,
            instances: buffer(gpu, (size_of::<Layer>() * MAX_LAYERS) as u64),
        }
    }

    pub(super) fn draw(&self, d: &Device, encoder: &mut wgpu::CommandEncoder, layers: &[Layer]) {
        d.queue
            .write_buffer(&self.instances, 0, bytemuck::cast_slice(layers));
        encoder.copy_texture_to_texture(
            d.backing.as_image_copy(),
            self.output.as_image_copy(),
            d.backing.size(),
        );
        let (w, h) = (d.config.width, d.config.height);
        for (i, layer) in layers.iter().enumerate() {
            let Some(region) = layer.bounds(w, h, false) else {
                continue;
            };
            let mut draw = |horizontal: bool, [x, y, width, height]: [u32; 4]| {
                let (label, target, program, group) = if horizontal {
                    (
                        "Nuo blur X",
                        &self.scratch,
                        &self.horizontal,
                        &self.from_scene,
                    )
                } else {
                    (
                        "Nuo blur Y and material",
                        &self.target,
                        &self.composite,
                        &self.from_both,
                    )
                };
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some(label),
                    color_attachments: &[attachment(target, wgpu::LoadOp::Load)],
                    ..Default::default()
                });
                pass.set_pipeline(program);
                pass.set_scissor_rect(x, y, width, height);
                pass.set_bind_group(0, group, &[]);
                pass.set_vertex_buffer(0, self.instances.slice(..));
                pass.draw(0..3, i as u32..i as u32 + 1);
            };
            if layer.params[1] > 0. {
                draw(true, layer.bounds(w, h, true).unwrap());
            }
            draw(false, region);
        }
    }
}
