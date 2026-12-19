//! One retained scene with optional material passes on both targets.
//! The last pass is necessary because swapchain textures need not retain pixels.
use super::*;
use crate::batch::{self, ATLAS_H, ATLAS_W, Atlas, Instance, STRIDE};
use crate::material::{Layer, MAX_LAYERS};
use std::sync::{Arc, Mutex};
use wgpu::util::DeviceExt;
#[cfg(not(target_arch = "wasm32"))]
#[path = "dx12.rs"]
mod dx12;
#[path = "material_wgpu.rs"]
mod effects;

const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
const CLEAR: u32 = 0xe3ebe7;

pub(super) struct Device {
    gpu: wgpu::Device,
    queue: wgpu::Queue,
    info: wgpu::AdapterInfo,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    backing: wgpu::Texture,
    view: wgpu::TextureView,
    atlas: wgpu::Texture,
    sampler: wgpu::Sampler,
    shapes: wgpu::RenderPipeline,
    screen: wgpu::RenderPipeline,
    shape_bindings: wgpu::BindGroup,
    screen_bindings: wgpu::BindGroup,
    effects: Option<effects::Passes>,
    showing_effects: bool,
    resolution: wgpu::Buffer,
    vertices: wgpu::Buffer,
    packing: Atlas,
    batch: Vec<Instance>,
    pending_bytes: usize,
    fault: Arc<Mutex<Option<String>>>,
}

fn texture(
    gpu: &wgpu::Device,
    label: &str,
    width: u32,
    height: u32,
    usage: wgpu::TextureUsages,
) -> wgpu::Texture {
    gpu.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: FORMAT,
        usage: usage | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    })
}

fn bind_screen(
    gpu: &wgpu::Device,
    screen: &wgpu::RenderPipeline,
    view: &wgpu::TextureView,
) -> wgpu::BindGroup {
    gpu.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("Nuo present"),
        layout: &screen.get_bind_group_layout(0),
        entries: &[wgpu::BindGroupEntry {
            binding: 0,
            resource: wgpu::BindingResource::TextureView(view),
        }],
    })
}

fn bind_shapes(
    gpu: &wgpu::Device,
    shapes: &wgpu::RenderPipeline,
    resolution: &wgpu::Buffer,
    atlas: &wgpu::Texture,
    sampler: &wgpu::Sampler,
) -> wgpu::BindGroup {
    let atlas_view = atlas.create_view(&Default::default());
    gpu.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("Nuo batch"),
        layout: &shapes.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: resolution.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::TextureView(&atlas_view),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::Sampler(sampler),
            },
        ],
    })
}

fn buffer(gpu: &wgpu::Device, size: u64) -> wgpu::Buffer {
    gpu.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Nuo instances"),
        size,
        mapped_at_creation: false,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
    })
}

fn pipeline(gpu: &wgpu::Device, format: wgpu::TextureFormat, scene: bool) -> wgpu::RenderPipeline {
    let label = Some(if scene { "Nuo batch" } else { "Nuo present" });
    let source = if scene {
        include_str!("batch.wgsl")
    } else {
        include_str!("present.wgsl")
    };
    let module = gpu.create_shader_module(wgpu::ShaderModuleDescriptor {
        label,
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let layouts = [wgpu::VertexBufferLayout {
        array_stride: STRIDE as u64,
        step_mode: wgpu::VertexStepMode::Instance,
        attributes: &wgpu::vertex_attr_array![0=>Float32x4,1=>Float32x4,2=>Float32x4,3=>Float32x4],
    }];
    gpu.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label,
        layout: None,
        vertex: wgpu::VertexState {
            module: &module,
            entry_point: Some("vs"),
            compilation_options: Default::default(),
            buffers: if scene { &layouts } else { &[] },
        },
        primitive: wgpu::PrimitiveState {
            topology: if scene {
                wgpu::PrimitiveTopology::TriangleStrip
            } else {
                wgpu::PrimitiveTopology::TriangleList
            },
            ..Default::default()
        },
        depth_stencil: None,
        multisample: Default::default(),
        multiview: None,
        cache: None,
        fragment: Some(wgpu::FragmentState {
            module: &module,
            entry_point: Some(if format.is_srgb() { "fs_srgb" } else { "fs" }),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format,
                blend: scene.then_some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
    })
}

fn attachment(
    view: &wgpu::TextureView,
    load: wgpu::LoadOp<wgpu::Color>,
) -> Option<wgpu::RenderPassColorAttachment<'_>> {
    Some(wgpu::RenderPassColorAttachment {
        view,
        depth_slice: None,
        resolve_target: None,
        ops: wgpu::Operations {
            load,
            store: wgpu::StoreOp::Store,
        },
    })
}

impl Device {
    async fn open(
        target: wgpu::SurfaceTarget<'static>,
        width: u32,
        height: u32,
    ) -> Result<Self, String> {
        let backends = if cfg!(target_arch = "wasm32") {
            wgpu::Backends::BROWSER_WEBGPU
        } else {
            wgpu::Backends::DX12
        };
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends,
            ..Default::default()
        });
        let surface = instance.create_surface(target).map_err(|e| e.to_string())?;
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: Some(&surface),
                force_fallback_adapter: false,
            })
            .await
            .map_err(|e| format!("No compatible wgpu adapter: {e}"))?;
        let info = adapter.get_info();
        #[cfg(all(feature = "dx12-probe", not(target_arch = "wasm32")))]
        dx12::probe::stage("adapter", None)?;
        #[cfg(not(target_arch = "wasm32"))]
        let descriptor = dx12::descriptor();
        #[cfg(target_arch = "wasm32")]
        let descriptor = wgpu::DeviceDescriptor {
            label: Some("Nuo renderer"),
            ..Default::default()
        };
        let (gpu, queue) = adapter
            .request_device(&descriptor)
            .await
            .map_err(|e| e.to_string())?;
        #[cfg(all(feature = "dx12-probe", not(target_arch = "wasm32")))]
        dx12::probe::stage("device", Some(&gpu))?;
        if width == 0
            || height == 0
            || width.max(height) > gpu.limits().max_texture_dimension_2d.min(8192)
        {
            return Err("Invalid surface size".into());
        }
        let fault = Arc::new(Mutex::new(None));
        let sink = fault.clone();
        gpu.on_uncaptured_error(Arc::new(move |e: wgpu::Error| {
            *sink.lock().unwrap() = Some(e.to_string())
        }));
        let sink = fault.clone();
        gpu.set_device_lost_callback(move |reason, msg| {
            *sink.lock().unwrap() = Some(format!("GPU lost ({reason:?}): {msg}"))
        });
        let mut config = surface
            .get_default_config(&adapter, width, height)
            .ok_or("No compatible surface format")?;
        if let Some(fmt) = surface
            .get_capabilities(&adapter)
            .formats
            .into_iter()
            .find(|f| !f.is_srgb())
        {
            config.format = fmt;
        }
        config.present_mode = wgpu::PresentMode::Fifo;
        gpu.push_error_scope(wgpu::ErrorFilter::Validation);
        surface.configure(&gpu, &config);
        #[cfg(all(feature = "dx12-probe", not(target_arch = "wasm32")))]
        dx12::probe::stage("surface", Some(&gpu))?;
        let backing = texture(
            &gpu,
            "Nuo retained scene",
            width,
            height,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        );
        let view = backing.create_view(&Default::default());
        // Even a shape-only batch requires a valid texture binding. Do not
        // allocate the full glyph atlas until the first asset arrives on DX12.
        #[cfg(not(target_arch = "wasm32"))]
        let eager = dx12::preload_atlas();
        #[cfg(target_arch = "wasm32")]
        let eager = true;
        let atlas = texture(
            &gpu,
            "Nuo glyphs",
            if eager { ATLAS_W } else { 1 },
            if eager { ATLAS_H } else { 1 },
            wgpu::TextureUsages::COPY_DST,
        );
        let resolution = gpu.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Nuo resolution"),
            contents: bytemuck::cast_slice(&[width as f32, height as f32, 0., 0.]),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });
        let sampler = gpu.create_sampler(&wgpu::SamplerDescriptor {
            min_filter: wgpu::FilterMode::Linear,
            mag_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let shapes = pipeline(&gpu, FORMAT, true);
        let screen = pipeline(&gpu, config.format, false);
        if let Some(e) = gpu.pop_error_scope().await {
            return Err(e.to_string());
        }
        gpu.push_error_scope(wgpu::ErrorFilter::Validation);
        let shape_bindings = bind_shapes(&gpu, &shapes, &resolution, &atlas, &sampler);
        let screen_bindings = bind_screen(&gpu, &screen, &view);
        let vertices = buffer(&gpu, 65536);
        if let Some(e) = gpu.pop_error_scope().await {
            return Err(e.to_string());
        }
        Ok(Self {
            gpu,
            queue,
            info,
            surface,
            config,
            backing,
            view,
            atlas,
            sampler,
            shapes,
            screen,
            shape_bindings,
            screen_bindings,
            effects: None,
            showing_effects: false,
            resolution,
            vertices,
            packing: Atlas::default(),
            batch: Vec::new(),
            pending_bytes: 0,
            fault,
        })
    }

    pub(super) fn resize(&mut self, width: u32, height: u32) -> Result<(), String> {
        self.check()?;
        if width.max(height) > self.gpu.limits().max_texture_dimension_2d {
            return Err("Display list exceeds GPU limits".into());
        }
        self.effects = None;
        self.showing_effects = false;
        self.config.width = width;
        self.config.height = height;
        self.surface.configure(&self.gpu, &self.config);
        self.backing = texture(
            &self.gpu,
            "Nuo retained scene",
            width,
            height,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        );
        self.view = self.backing.create_view(&Default::default());
        self.screen_bindings = bind_screen(&self.gpu, &self.screen, &self.view);
        self.queue.write_buffer(
            &self.resolution,
            0,
            bytemuck::cast_slice(&[width as f32, height as f32, 0., 0.]),
        );
        self.check()
    }

    pub(super) fn clear_assets(&mut self) {
        self.packing = Atlas::default();
        self.pending_bytes = 0;
    }

    pub(super) fn storage(&self) -> Result<(u64, bool, u64), String> {
        self.check()?;
        let mut bytes = self.resolution.size() + self.vertices.size();
        if let Some(effects) = &self.effects {
            bytes += effects.instances.size();
        }
        let atlas_bytes = u64::from(self.atlas.width()) * u64::from(self.atlas.height()) * 4;
        Ok((bytes, self.effects.is_some(), atlas_bytes))
    }

    pub(super) fn release_material_cache(&mut self, count: usize) -> Result<(), String> {
        self.check()?;
        material::release(&mut self.effects, count, self.showing_effects)
    }

    pub(super) fn begin_batch(&mut self, partial: bool) -> Result<&mut Vec<Instance>, String> {
        self.check()?;
        self.batch.clear();
        // Load preserves the exterior. The first opaque quad clears only the
        // scissored interior, even for a scene without an opaque root node.
        if partial {
            self.batch.push(batch::instance(
                [0., 0., self.config.width as f32, self.config.height as f32],
                Color::hex(CLEAR),
                [0.; 4],
                [0.; 4],
            ));
        }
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
            // Atlas::insert validated the dimensions and packing before calling
            // us. Reuse the allocated texture across subsequent clear_assets().
            if self.atlas.width() == 1 {
                self.atlas = texture(
                    &self.gpu,
                    "Nuo glyphs",
                    ATLAS_W,
                    ATLAS_H,
                    wgpu::TextureUsages::COPY_DST,
                );
                self.shape_bindings = bind_shapes(
                    &self.gpu,
                    &self.shapes,
                    &self.resolution,
                    &self.atlas,
                    &self.sampler,
                );
            }
            self.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    origin: wgpu::Origin3d { x, y, z: 0 },
                    ..self.atlas.as_image_copy()
                },
                bytes,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(4 * w),
                    rows_per_image: Some(h),
                },
                wgpu::Extent3d {
                    width: w,
                    height: h,
                    depth_or_array_layers: 1,
                },
            );
            Ok(())
        })?;
        self.pending_bytes += rgba.len();
        Ok(uv)
    }

    fn check(&self) -> Result<(), String> {
        if let Some(message) = self.fault.lock().unwrap().as_ref() {
            return Err(message.clone());
        }
        Ok(())
    }

    fn present(
        &mut self,
        mut encoder: wgpu::CommandEncoder,
        layers: &[Layer],
    ) -> Result<(), String> {
        self.check()?;
        if !layers.is_empty() {
            if self.effects.is_none() {
                self.effects = Some(effects::Passes::new(self));
            }
            self.effects
                .as_ref()
                .unwrap()
                .draw(self, &mut encoder, layers);
        }
        self.finish(encoder, !layers.is_empty())?;
        self.showing_effects = !layers.is_empty();
        Ok(())
    }

    fn finish(&self, mut encoder: wgpu::CommandEncoder, filtered: bool) -> Result<(), String> {
        let next = match self.surface.get_current_texture() {
            Err(wgpu::SurfaceError::Outdated | wgpu::SurfaceError::Lost) => {
                self.surface.configure(&self.gpu, &self.config);
                self.surface.get_current_texture()
            }
            frame => frame,
        }
        .map_err(|e| format!("Surface acquisition: {e}"))?;
        let out = next.texture.create_view(&Default::default());
        let bindings = if filtered {
            &self.effects.as_ref().unwrap().screen
        } else {
            &self.screen_bindings
        };
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Nuo present"),
                color_attachments: &[attachment(&out, wgpu::LoadOp::Clear(wgpu::Color::BLACK))],
                ..Default::default()
            });
            pass.set_pipeline(&self.screen);
            pass.set_bind_group(0, bindings, &[]);
            pass.draw(0..3, 0..1);
        }
        self.queue.submit([encoder.finish()]);
        next.present();
        self.check()
    }
}

impl Raster {
    pub(super) fn present_layers(&mut self) -> Result<(), String> {
        let encoder = self.device.gpu.create_command_encoder(&Default::default());
        self.device.present(encoder, &self.materials)
    }
    /// Create a renderer from an owned surface target without depending on
    /// the example window loop. Recreate it if physical dimensions change.
    pub async fn for_surface(
        target: wgpu::SurfaceTarget<'static>,
        width: u32,
        height: u32,
        logical_width: f32,
        logical_height: f32,
        incremental: bool,
    ) -> Result<Self, String> {
        let device = Device::open(target, width, height).await?;
        Self::init(
            width,
            height,
            logical_width,
            logical_height,
            incremental,
            || Ok(device),
        )
    }
    #[cfg(all(feature = "desktop", not(target_arch = "wasm32")))]
    pub async fn for_window(
        window: Arc<winit::window::Window>,
        width: u32,
        height: u32,
        logical_width: f32,
        logical_height: f32,
        incremental: bool,
    ) -> Result<Self, String> {
        Self::for_surface(
            window.into(),
            width,
            height,
            logical_width,
            logical_height,
            incremental,
        )
        .await
    }

    pub(super) fn submit(
        &mut self,
        dirty: Option<[usize; 4]>,
        clip: Rect,
        painted: usize,
        total: usize,
    ) -> Result<Stats, String> {
        let d = &mut self.device;
        let mut encoder = d.gpu.create_command_encoder(&Default::default());
        let [l, t, r, b] = dirty
            .unwrap_or([0, 0, self.width, self.height])
            .map(|n| n as u32);
        let x = l.max(clip.x.round() as u32);
        let y = t.max(clip.y.round() as u32);
        let w = r.min(clip.right().round() as u32).saturating_sub(x);
        let h = b.min(clip.bottom().round() as u32).saturating_sub(y);
        let bytes = bytemuck::cast_slice(&d.batch);
        let instances = d.batch.len();
        let draws = usize::from(w > 0 && h > 0 && instances > 0);
        let load = if dirty.is_none() {
            wgpu::LoadOp::Clear(wgpu::Color {
                r: 227. / 255.,
                g: 235. / 255.,
                b: 231. / 255.,
                a: 1.,
            })
        } else {
            wgpu::LoadOp::Load
        };
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Nuo retained batch"),
                color_attachments: &[attachment(&d.view, load)],
                ..Default::default()
            });
            if draws != 0 {
                if bytes.len() as u64 > d.gpu.limits().max_buffer_size {
                    return Err("Too many Nuo instances".into());
                }
                if d.vertices.size() < bytes.len() as u64 {
                    d.vertices = buffer(&d.gpu, bytes.len().next_power_of_two() as u64)
                }
                d.queue.write_buffer(&d.vertices, 0, bytes);
                pass.set_pipeline(&d.shapes);
                pass.set_bind_group(0, &d.shape_bindings, &[]);
                pass.set_scissor_rect(x, y, w, h);
                pass.set_vertex_buffer(0, d.vertices.slice(..));
                pass.draw(0..4, 0..instances as u32);
            }
        }
        let vertex_bytes = if draws != 0 { bytes.len() } else { 0 };
        d.present(encoder, &self.materials)?;
        Ok(Stats {
            dirty,
            painted,
            total,
            draws,
            instances,
            uploaded_bytes: vertex_bytes + std::mem::take(&mut d.pending_bytes),
        })
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub fn capture(&self) -> Result<Vec<u8>, String> {
        let d = &self.device;
        let pitch = (self.width as u32 * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let out = d.gpu.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Nuo capture"),
            size: pitch as u64 * self.height as u64,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut encoder = d.gpu.create_command_encoder(&Default::default());
        let source = if d.showing_effects {
            &d.effects.as_ref().unwrap().output
        } else {
            &d.backing
        };
        encoder.copy_texture_to_buffer(
            source.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &out,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(pitch),
                    rows_per_image: Some(self.height as u32),
                },
            },
            d.backing.size(),
        );
        let index = d.queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        out.slice(..).map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        d.gpu
            .poll(wgpu::PollType::Wait {
                submission_index: Some(index),
                timeout: Some(std::time::Duration::from_secs(12)),
            })
            .map_err(|e| e.to_string())?;
        rx.recv_timeout(std::time::Duration::from_secs(2))
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        let pixels = out
            .slice(..)
            .get_mapped_range()
            .chunks_exact(pitch as usize)
            .flat_map(|row| row[..self.width * 4].iter().copied())
            .collect();
        out.unmap();
        d.check()?;
        Ok(pixels)
    }
}

#[wasm_bindgen]
impl Raster {
    #[cfg(target_arch = "wasm32")]
    #[wasm_bindgen(js_name=forCanvas)]
    pub async fn for_canvas(
        canvas: web_sys::OffscreenCanvas,
        logical_width: f32,
        logical_height: f32,
        incremental: bool,
    ) -> Result<Raster, String> {
        let (width, height) = (canvas.width(), canvas.height());
        Self::for_surface(
            wgpu::SurfaceTarget::OffscreenCanvas(canvas),
            width,
            height,
            logical_width,
            logical_height,
            incremental,
        )
        .await
    }

    pub fn backend(&self) -> String {
        format!("{:?}", self.device.info.backend)
    }
    pub fn adapter(&self) -> String {
        self.device.info.name.clone()
    }
    pub fn redraw(&self) -> Result<(), String> {
        self.device.check()?;
        self.device.finish(
            self.device.gpu.create_command_encoder(&Default::default()),
            self.device.showing_effects,
        )
    }
}
