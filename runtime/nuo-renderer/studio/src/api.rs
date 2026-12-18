use crate::Ui;
use serde_json::Value;

pub const W: f32 = 1140.;
pub const H: f32 = 740.;
pub const INK: u32 = 0x183e38;
pub const GREEN: u32 = 0x116858;
pub const MUTED: u32 = 0x647a75;
pub const LINE: u32 = 0xdce5e1;

#[derive(Debug, Clone, Copy)]
pub enum Event<'a> {
    Down(f32, f32),
    Move(f32, f32),
    Up(f32, f32),
    Double(f32, f32),
    Wheel(f32, f32, f32), // x, y, deltaY in logical pixels; positive = scroll down
    Key {
        key: &'a str,
        ctrl: bool,
        shift: bool,
    }, // DOM names e.g. ArrowLeft, Enter, Escape, Backspace, 'a' for Ctrl+A
    Text(&'a str),        // typing, committed composition, paste. Host sends Enter via Key.
    Cut,                  // host already copied selection()
    Shift(bool),
    Cancel, // interrupted drag
    Blur,   // page switch or window focus lost
}

pub trait Page {
    fn draw(&mut self, ui: &mut Ui);
    fn event(&mut self, event: Event<'_>) -> bool; // true requests a redraw
    fn inspect(&self) -> Value; // test/UI state
    fn caret(&self) -> Option<[f32; 3]> {
        None
    } // [x, top y, line height] if wants IME, even when selection exists
    fn selection(&self) -> String {
        String::new()
    }
    fn save(&self) -> Value {
        Value::Null
    } // authored data for persistence
    fn load(&mut self, _data: Value) {} // reject malformed values
}

// Ui API (all f32 except RGB u32, &str and bool). Coordinates logical, no
// alpha in colors. Each call paints above earlier ones. All methods &mut self.
// rect(x,y,w,h,radius,color)
// stroke(x,y,w,h,radius,thickness,color)
// line(x1,y1,x2,y2,thickness,color)
// circle(cx,cy,radius,color)
// text(x,center_y,size,color,text:&str) -> f32  // left aligned, returns advance
// center(cx,center_y,size,color,text:&str)      // returns ()
// measure(text:&str,size) -> f32
// styled(x,center_y,size,color,text:&str,bold:bool,italic:bool) -> f32
// clip(x,y,w,h)  /  unclip() // nesting supported, previous clip restored
// The app overlays a white nav from x0 to 624, y0..64, plus a bottom hairline.
// Fill starting y64; draw page actions at x>=630 in the 0..64 white area.
// use crate::{Ui,Page,Event,W,H,INK,GREEN,MUTED,LINE}; use serde_json::{Value,json};
