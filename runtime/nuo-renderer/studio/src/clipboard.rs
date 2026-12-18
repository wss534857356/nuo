//! Win32 clipboard, Unicode plain text. Read/write only on explicit shortcuts.
use std::ptr::copy_nonoverlapping;
use windows_sys::Win32::{
    Foundation::GlobalFree,
    System::{DataExchange::*, Memory::*},
};
use winit::{
    raw_window_handle::{HasWindowHandle, RawWindowHandle},
    window::Window,
};

const UNICODE: u32 = 13;
struct Clipboard;
impl Clipboard {
    fn open(window: &Window) -> Option<Self> {
        let RawWindowHandle::Win32(id) = window.window_handle().ok()?.as_raw() else {
            return None;
        };
        // SAFETY: the window lives throughout this operation on its owner thread.
        (unsafe { OpenClipboard(id.hwnd.get() as _) } != 0).then(|| Self)
    }
}
impl Drop for Clipboard {
    fn drop(&mut self) {
        // SAFETY: only created after a successful OpenClipboard.
        unsafe {
            CloseClipboard();
        }
    }
}

pub fn read(window: &Window) -> Option<String> {
    let _lock = Clipboard::open(window)?;
    // SAFETY: the clipboard owns this handle. Limit the slice to the size of
    // the allocation and copy out the text before unlocking it.
    unsafe {
        let handle = GetClipboardData(UNICODE);
        if handle.is_null() {
            return None;
        }
        let len = GlobalSize(handle) / 2;
        if len == 0 || len > 1_048_576 {
            return None;
        }
        let ptr = GlobalLock(handle) as *const u16;
        if ptr.is_null() {
            return None;
        }
        let all = std::slice::from_raw_parts(ptr, len);
        let text =
            String::from_utf16_lossy(&all[..all.iter().position(|&c| c == 0).unwrap_or(len)]);
        GlobalUnlock(handle);
        Some(text.replace("\r\n", "\n").replace('\r', "\n"))
    }
}

pub fn write(window: &Window, s: &str) -> bool {
    if s.is_empty() {
        return false;
    }
    let Some(_lock) = Clipboard::open(window) else {
        return false;
    };
    let data: Vec<_> = s.replace('\n', "\r\n").encode_utf16().chain([0]).collect();
    // SAFETY: the movable block is ours until SetClipboardData succeeds.
    unsafe {
        let block = GlobalAlloc(GMEM_MOVEABLE, data.len() * 2);
        if block.is_null() {
            return false;
        }
        let dst = GlobalLock(block) as *mut u16;
        if !dst.is_null() {
            copy_nonoverlapping(data.as_ptr(), dst, data.len());
            GlobalUnlock(block);
            if EmptyClipboard() != 0 && !SetClipboardData(UNICODE, block).is_null() {
                return true;
            }
        }
        GlobalFree(block);
    }
    false
}
