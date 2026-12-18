//! C ABI for the single-caller PUI1 buffers declared in layout.h.
//! The safe layout crate has no dependency on these globals or on the host.
#![no_std]
use nuo_layout::{Error, INPUT_CAPACITY, Layout, OUTPUT_CAPACITY};

// MSVC-target objects reference this floating point marker. Our DLL linker
// is Zig/MinGW, so it does not supply the MSVC CRT's definition.
#[cfg(all(windows, target_env = "msvc"))]
#[unsafe(no_mangle)]
pub static _fltused: i32 = 0x9875;

#[repr(C, align(4))]
struct Buffer<const N: usize>([u8; N]);

static mut INPUT: Buffer<INPUT_CAPACITY> = Buffer([0; INPUT_CAPACITY]);
static mut OUTPUT: Buffer<OUTPUT_CAPACITY> = Buffer([0; OUTPUT_CAPACITY]);
static mut SCRATCH: Layout = Layout::new();

#[unsafe(no_mangle)]
pub extern "C" fn pui_input() -> *mut u8 {
    (&raw mut INPUT).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn pui_output() -> *mut u8 {
    (&raw mut OUTPUT).cast()
}

/// # Safety
/// As in layout.h, serialize calls and do not access either buffer while
/// computing layout. A caller must finish writing its input before the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pui_layout(length: u32) -> i32 {
    let len = length as usize;
    if len > INPUT_CAPACITY {
        return Error::Frame as i32;
    }
    // SAFETY: Three disjoint statics, bounded lengths, and exclusive use
    // for the lifetime of this call under the serialized PUI1 contract.
    let result = unsafe {
        let input = core::slice::from_raw_parts(pui_input(), len);
        let output = core::slice::from_raw_parts_mut(pui_output(), OUTPUT_CAPACITY);
        (&mut *(&raw mut SCRATCH)).compute(input, output)
    };
    match result {
        Ok(_) => 0,
        Err(code) => code as i32,
    }
}

// Invalid packets return a status. An internal invariant failure must not
// unwind across the C boundary or require a Rust runtime in the host.
#[panic_handler]
fn panic(_: &core::panic::PanicInfo<'_>) -> ! {
    #[cfg(target_arch = "wasm32")]
    {
        core::arch::wasm32::unreachable()
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        unsafe extern "C" {
            fn abort() -> !;
        }
        unsafe { abort() }
    }
}
