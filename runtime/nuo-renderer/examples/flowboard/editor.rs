//! One transient, single-line Win32 control. No native objects per card.
use super::{Result, SIZE};
use serde::Deserialize;
use serde_json::{Value, json};
use std::ptr::{null, null_mut};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    CLEARTYPE_QUALITY, CreateFontW, DEFAULT_CHARSET, DeleteObject, HFONT,
};
use windows_sys::Win32::UI::Controls::{EM_SETLIMITTEXT, EM_SETMARGINS, EM_SETSEL};
use windows_sys::Win32::UI::Input::Ime::{
    GCS_COMPSTR, ImmGetCompositionStringW, ImmGetContext, ImmReleaseContext,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetDoubleClickTime, GetFocus, SetFocus, VK_ESCAPE, VK_RETURN,
};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::*;
use windows_sys::core::w;
use winit::dpi::PhysicalPosition;
use winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
use winit::window::Window;

type Point = PhysicalPosition<f64>;

#[derive(Default)]
pub struct Clicks {
    down: Option<(Instant, Point)>,
    previous: Option<(Instant, Point)>,
}

impl Clicks {
    pub fn reset(&mut self) {
        *self = Self::default();
    }

    pub fn update(&mut self, phase: &str, point: Point) -> bool {
        match phase {
            "down" => self.down = Some((Instant::now(), point)),
            "up" => {
                let Some((time, start)) = self.down.take() else {
                    return false;
                };
                if start != point {
                    self.reset();
                    return false;
                }
                // SAFETY: these accessors only read the user's click settings.
                if let Some((previous_time, previous)) = self.previous.take()
                    && unsafe {
                        time.duration_since(previous_time)
                            <= Duration::from_millis(GetDoubleClickTime() as u64)
                            && 2. * (point.x - previous.x).abs()
                                <= GetSystemMetrics(SM_CXDOUBLECLK) as f64
                            && 2. * (point.y - previous.y).abs()
                                <= GetSystemMetrics(SM_CYDOUBLECLK) as f64
                    }
                {
                    return true;
                }
                self.previous = Some((time, point));
            }
            // A drag, including one ending at its origin, is never a click.
            _ => self.reset(),
        }
        false
    }
}

#[derive(Deserialize)]
pub struct Card {
    pub id: String,
    value: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

// GWLP_USERDATA stores flags, never a borrowed pointer to the Rust viewer.
const COMPOSING: isize = 1;
const ACCEPT: isize = 2;
const CANCEL: isize = 4;

unsafe fn composing(hwnd: HWND, flags: isize) -> bool {
    if flags & COMPOSING != 0 {
        return true;
    }
    // SAFETY: inspect the active input context without changing the IME.
    unsafe {
        let context = ImmGetContext(hwnd);
        if context.is_null() {
            return false;
        }
        let len = ImmGetCompositionStringW(context, GCS_COMPSTR, null_mut(), 0);
        ImmReleaseContext(hwnd, context);
        len > 0
    }
}

unsafe extern "system" fn edit_proc(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    subclass: usize,
    _: usize,
) -> LRESULT {
    // SAFETY: comctl32 invokes this on the owner thread for this EDIT only.
    // The normal EDIT procedure handles composition, selection and clipboard.
    unsafe {
        let flags = GetWindowLongPtrW(hwnd, GWLP_USERDATA);
        match msg {
            WM_IME_STARTCOMPOSITION => {
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, flags | COMPOSING);
            }
            WM_IME_ENDCOMPOSITION => {
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, flags & !COMPOSING);
            }
            WM_KEYDOWN if matches!(wp as u16, VK_RETURN | VK_ESCAPE) && !composing(hwnd, flags) => {
                let action = if wp as u16 == VK_ESCAPE {
                    CANCEL
                } else {
                    ACCEPT
                };
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, action);
                return 0;
            }
            WM_CHAR if matches!(wp as u16, VK_RETURN | VK_ESCAPE) && !composing(hwnd, flags) => {
                return 0;
            }
            WM_CHAR if wp == 1 && !composing(hwnd, flags) => {
                SendMessageW(hwnd, EM_SETSEL, 0, -1); // Ctrl+A
                return 0;
            }
            WM_KILLFOCUS if flags & CANCEL == 0 => {
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, flags | ACCEPT);
            }
            WM_NCDESTROY => {
                RemoveWindowSubclass(hwnd, Some(edit_proc), subclass);
            }
            _ => {}
        }
        DefSubclassProc(hwnd, msg, wp, lp)
    }
}

pub struct Editor {
    hwnd: HWND,
    parent: HWND,
    font: HFONT,
    id: String,
}

impl Editor {
    pub fn open(window: &Window, card: Card, scale: f64, offset: (f64, f64)) -> Result<Self> {
        let RawWindowHandle::Win32(handle) = window.window_handle()?.as_raw() else {
            return Err("Expected a Win32 board".into());
        };
        let parent = handle.hwnd.get() as HWND;
        let instance = handle.hinstance.map_or(null_mut(), |h| h.get() as _);
        // Keep the title legible at overview scale and inside the client rect.
        let width = ((card.width - 24.) * scale)
            .round()
            .clamp(170., SIZE.width as f64) as i32;
        let height = (32. * scale).round().clamp(26., 32.) as i32;
        let x = offset.0 + (card.x + card.width / 2.) * scale - width as f64 / 2.;
        let y = offset.1 + (card.y + card.height / 2.) * scale - height as f64 / 2.;
        let value: Vec<_> = card.value.encode_utf16().chain([0]).collect();
        // SAFETY: parent and instance belong to this thread's live Winit window.
        // The control copies the null-terminated title before returning.
        unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_CLIENTEDGE,
                w!("EDIT"),
                value.as_ptr(),
                WS_CHILD | ES_AUTOHSCROLL as u32,
                (x.round() as i32).clamp(0, SIZE.width as i32 - width),
                (y.round() as i32).clamp(0, SIZE.height as i32 - height),
                width,
                height,
                parent,
                null_mut(),
                instance,
                null(),
            );
            if hwnd.is_null() {
                return Err(std::io::Error::last_os_error().into());
            }
            let font = CreateFontW(
                -(height - 10),
                0,
                0,
                0,
                500,
                0,
                0,
                0,
                DEFAULT_CHARSET as u32,
                0,
                0,
                CLEARTYPE_QUALITY as u32,
                0,
                w!("Microsoft YaHei UI"),
            );
            let editor = Self {
                hwnd,
                parent,
                font,
                id: card.id,
            };
            if SetWindowSubclass(hwnd, Some(edit_proc), 1, 0) == 0 {
                return Err("Cannot attach the title editor".into());
            }
            SendMessageW(hwnd, WM_SETFONT, font as WPARAM, 0);
            SendMessageW(hwnd, EM_SETLIMITTEXT, 80, 0);
            SendMessageW(
                hwnd,
                EM_SETMARGINS,
                (EC_LEFTMARGIN | EC_RIGHTMARGIN) as WPARAM,
                0x50005,
            );
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            SetFocus(hwnd);
            SendMessageW(hwnd, EM_SETSEL, 0, -1);
            Ok(editor)
        }
    }

    pub fn finished(&self) -> bool {
        // SAFETY: this UI-thread-owned control is alive until Drop.
        let flags = unsafe { GetWindowLongPtrW(self.hwnd, GWLP_USERDATA) };
        flags & (ACCEPT | CANCEL) != 0 && flags & COMPOSING == 0
    }

    pub fn finish(self) -> Value {
        // SAFETY: release focus before reading text to settle any pending IME
        // result. Never steal focus back from another window on blur.
        unsafe {
            if GetFocus() == self.hwnd {
                SetFocus(self.parent);
            }
            if GetWindowLongPtrW(self.hwnd, GWLP_USERDATA) & CANCEL != 0 {
                return json!({"type":"cancelEdit"});
            }
            let mut text = [0u16; 81];
            let len = GetWindowTextW(self.hwnd, text.as_mut_ptr(), text.len() as i32);
            let value = String::from_utf16_lossy(&text[..len as usize]);
            json!({"type":"rename", "id":self.id, "value":value})
        }
    }
}

impl Drop for Editor {
    fn drop(&mut self) {
        // SAFETY: the EDIT borrows its font, so release the child first.
        unsafe {
            DestroyWindow(self.hwnd);
            if !self.font.is_null() {
                DeleteObject(self.font);
            }
        }
    }
}
