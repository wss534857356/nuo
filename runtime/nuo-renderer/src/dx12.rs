//! Native allocation policy. Browser WebGPU uses its own device defaults.
use super::Raster;
use serde_json::{Value, json};

pub(super) fn descriptor() -> wgpu::DeviceDescriptor<'static> {
    // The batch and material pipelines share a handful of views across all
    // instances. A new sprite consumes vertex data, not a new descriptor.
    let desc = wgpu::DeviceDescriptor {
        label: Some("Nuo renderer"),
        memory_hints: wgpu::MemoryHints::MemoryUsage,
        required_limits: wgpu::Limits {
            max_non_sampler_bindings: 4096,
            ..Default::default()
        },
        ..Default::default()
    };
    #[cfg(feature = "dx12-probe")]
    let desc = probe::override_policy(desc);
    desc
}

pub(super) fn preload_atlas() -> bool {
    #[cfg(feature = "dx12-probe")]
    return matches!(
        std::env::var("NUO_DX12_PROFILE").as_deref(),
        Ok("legacy" | "blocks" | "bindings" | "balanced")
    );
    #[cfg(not(feature = "dx12-probe"))]
    false
}

fn allocator(gpu: &wgpu::Device) -> Value {
    let Some(report) = gpu.generate_allocator_report() else {
        return Value::Null;
    };
    let blocks: Vec<_> = report.blocks.iter().map(|b| b.size).collect();
    json!({
        "allocatedBytes":report.total_allocated_bytes,
        "reservedBytes":report.total_reserved_bytes,
        "blocks":blocks,
        "bindingLimit":gpu.limits().max_non_sampler_bindings
    })
}

impl Raster {
    /// Snapshot of wgpu-managed heaps. Excludes swapchain, descriptors and
    /// other driver resources. Returns JSON null where reporting is unsupported.
    pub fn allocator_stats(&self) -> Value {
        allocator(&self.device.gpu)
    }

    /// Only for diagnostics, never needed in the normal render loop.
    pub fn wait_idle(&self) -> Result<(), String> {
        self.device
            .gpu
            .poll(wgpu::PollType::Wait {
                submission_index: None,
                timeout: Some(std::time::Duration::from_secs(12)),
            })
            .map_err(|e| e.to_string())?;
        self.device.check()
    }
}

// Only the profiling build understands these switches. Production builds
// neither look at environment variables nor wait for a measuring process.
#[cfg(feature = "dx12-probe")]
pub(super) mod probe {
    use super::*;
    use std::io::{self, Write};
    pub(super) fn override_policy(
        mut desc: wgpu::DeviceDescriptor<'static>,
    ) -> wgpu::DeviceDescriptor<'static> {
        match std::env::var("NUO_DX12_PROFILE").as_deref() {
            Ok("legacy") => {
                desc.memory_hints = Default::default();
                desc.required_limits = Default::default();
            }
            Ok("blocks") => desc.required_limits = Default::default(),
            Ok("bindings") => desc.memory_hints = Default::default(),
            Ok("small") => {
                desc.memory_hints = wgpu::MemoryHints::Manual {
                    suballocated_device_memory_block_size: (4 << 20)..(8 << 20),
                }
            }
            _ => {}
        }
        desc
    }
    pub(crate) fn stage(phase: &str, gpu: Option<&wgpu::Device>) -> Result<(), String> {
        if std::env::var("NUO_DX12_TRACE").as_deref() != Ok("1") {
            return Ok(());
        }
        let mut out = io::stdout().lock();
        writeln!(
            out,
            "{}",
            json!({"phase":phase,"allocator":gpu.map(allocator)})
        )
        .map_err(|e| e.to_string())?;
        out.flush().map_err(|e| e.to_string())?;
        if io::stdin()
            .read_line(&mut String::new())
            .map_err(|e| e.to_string())?
            == 0
        {
            return Err("DX12 stage probe disconnected".into());
        }
        Ok(())
    }
}
