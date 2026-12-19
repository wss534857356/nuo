//! A Rust-only application loop shared by WebAssembly and Windows.
mod api;
#[path = "../../../../example/board/mod.rs"]
mod board;
mod controls;
#[path = "../../../../example/document/mod.rs"]
mod document;
#[path = "../../../../example/feed/mod.rs"]
mod feed;
mod motion;
mod ui;
#[path = "../../../../example/short-video/mod.rs"]
mod video;

pub use api::*;
use board::Board;
use document::Document;
use feed::Feed;
use nuo_renderer::Raster;
use serde_json::{Value, json};
pub use ui::Ui;
use wasm_bindgen::prelude::*;

const TABS: [(&str, f32); 4] = [
    ("白板", 152.),
    ("文档", 252.),
    ("动态", 352.),
    ("短片", 452.),
];
#[wasm_bindgen]
pub struct Studio {
    surface: Raster,
    ui: Ui,
    pages: [Box<dyn Page>; 4],
    tab: usize,
    dirty: bool,
    preedit: String,
    frames: usize,
    painted: usize,
    changes: usize,
    direction: f32,
    reduced: bool,
    system_reduced: bool,
}

impl Studio {
    pub fn dispatch(&mut self, e: Event<'_>) {
        match e {
            Event::Down(x, y) if y < 64. && x < 624. => {
                if (550. ..623.).contains(&x) && (10. ..54.).contains(&y) && !self.system_reduced {
                    self.reduced = !self.reduced;
                    self.dirty = true;
                }
                for (i, &(_, left)) in TABS.iter().enumerate() {
                    if x >= left && x < left + 98. {
                        self.switch(i);
                        break;
                    }
                }
                return;
            }
            Event::Double(_, y) if y < 64. => return,
            Event::Key {
                key, ctrl: true, ..
            } if matches!(key, "1" | "2" | "3" | "4") => {
                self.switch(key.as_bytes()[0] as usize - 49);
                return;
            }
            _ => {}
        }
        if matches!(
            e,
            Event::Blur | Event::Down(..) | Event::Text(..) | Event::Cancel
        ) && !self.preedit.is_empty()
        {
            self.preedit.clear();
            self.dirty = true;
        }
        if self.pages[self.tab].event(e) {
            self.dirty = true;
            self.changes += 1;
        }
    }
    fn paint(&mut self) {
        let ui = &mut self.ui;
        ui.begin();
        ui.rect(0., 0., W, H, 0., 0xffffff);
        self.pages[self.tab].draw(ui);
        ui.unclip_all();
        let entry = ui.motion.enter(3, self.tab);
        if entry < 1. {
            ui.shift_since(1, self.direction * (1. - entry) * 16., 0.);
            ui.layer([0., 64., W, H - 64.], 0., 0xffffff, (1. - entry) * 0.76);
        }
        controls::chrome(
            ui,
            self.tab,
            !self.reduced && !self.system_reduced,
            self.system_reduced,
        );
        if let Some([x, y, h]) = self.pages[self.tab]
            .caret()
            .filter(|_| !self.preedit.is_empty())
        {
            let w = (ui.measure(&self.preedit, 16.) + 22.).min(360.);
            let x = x.clamp(2., W - w - 2.);
            let y = if y + h + 38. > H { y - 40. } else { y + h + 4. };
            ui.rect(x, y, w, 34., 7., 0xffffff);
            ui.stroke(x, y, w, 34., 7., 1.5, ACCENT);
            ui.clip(x, y, w, 34.);
            ui.text(x + 10., y + 17., 16., INK, &self.preedit);
            ui.unclip();
        }
    }
}

#[wasm_bindgen]
impl Studio {
    #[wasm_bindgen(constructor)]
    pub fn new(surface: Raster, font: Vec<u8>, all: bool) -> Result<Studio, String> {
        let mut board = Board::default();
        if all {
            board.fit()
        }
        Ok(Self {
            ui: Ui::new(font, surface.target_size())?,
            surface,
            pages: [
                Box::new(board),
                Box::new(Document::default()),
                Box::new(Feed::default()),
                Box::new(video::Player::default()),
            ],
            tab: 0,
            dirty: true,
            preedit: String::new(),
            frames: 0,
            painted: 0,
            changes: 0,
            direction: 1.,
            reduced: false,
            system_reduced: false,
        })
    }
    pub fn resize(&mut self, width: u32, height: u32) -> Result<(), String> {
        if self.surface.target_size() != [width, height] {
            self.surface.resize_list_target(width, height)?;
            self.ui.resize(width, height);
            self.dirty = true;
        }
        Ok(())
    }
    pub fn switch(&mut self, tab: usize) {
        if tab >= self.pages.len() || tab == self.tab {
            return;
        }
        self.dispatch(Event::Cancel);
        self.dispatch(Event::Blur);
        self.dispatch(Event::Shift(false));
        self.direction = if tab > self.tab { 1. } else { -1. };
        self.tab = tab;
        self.dirty = true;
    }
    pub fn tab(&self) -> usize {
        self.tab
    }
    pub fn pointer(&mut self, kind: &str, x: f32, y: f32) {
        if !x.is_finite() || !y.is_finite() {
            return;
        }
        self.dirty |= self.ui.motion.pointer(kind, x, y);
        self.dispatch(match kind {
            "down" => Event::Down(x, y),
            "up" => Event::Up(x, y),
            "move" => Event::Move(x, y),
            "double" => Event::Double(x, y),
            "cancel" => Event::Cancel,
            _ => return,
        })
    }
    pub fn wheel(&mut self, x: f32, y: f32, delta: f32) {
        if [x, y, delta].iter().all(|n| n.is_finite()) {
            self.dispatch(Event::Wheel(x, y, delta.clamp(-5000., 5000.)))
        }
    }
    pub fn key(&mut self, key: &str, ctrl: bool, shift: bool) {
        self.dispatch(Event::Key { key, ctrl, shift })
    }
    pub fn shift(&mut self, on: bool) {
        self.dispatch(Event::Shift(on))
    }
    pub fn text(&mut self, text: &str) {
        if !text.is_empty() {
            self.dispatch(Event::Text(text))
        }
    }
    pub fn cut(&mut self) {
        self.dispatch(Event::Cut)
    }
    pub fn blur(&mut self) {
        self.dirty |= self.ui.motion.pointer("cancel", 0., 0.);
        self.dispatch(Event::Cancel);
        self.dispatch(Event::Blur);
        self.shift(false)
    }
    pub fn composition(&mut self, text: &str) {
        self.preedit = text.to_string();
        self.dirty = true
    }
    pub fn selection(&self) -> String {
        self.pages[self.tab].selection()
    }
    pub fn caret(&self) -> Vec<f32> {
        self.pages[self.tab]
            .caret()
            .map(|p| p.to_vec())
            .unwrap_or_default()
    }
    pub fn dirty(&self) -> bool {
        self.dirty
    }
    pub fn hover(&self) -> bool {
        self.ui.motion.hover()
    }
    pub fn render(&mut self) -> Result<(), String> {
        self.tick(0., self.system_reduced)
    }
    pub fn tick(&mut self, elapsed_ms: f32, system_reduced: bool) -> Result<(), String> {
        if self.system_reduced != system_reduced {
            self.dirty = true;
            self.system_reduced = system_reduced;
        }
        if !self.dirty {
            return Ok(());
        }
        let dt = if self.reduced || system_reduced || elapsed_ms <= 0. {
            0.
        } else {
            (elapsed_ms / 1000.).min(0.064)
        };
        self.ui.motion.start(dt);
        let page = &mut self.pages[self.tab];
        let changing = page.advance(dt);
        let playing = page.playback(elapsed_ms.max(0.) * 0.001);
        self.paint();
        if !self.ui.upload(&mut self.surface)? {
            self.ui.reset(&mut self.surface);
            self.paint();
            if !self.ui.upload(&mut self.surface)? {
                return Err("One frame exceeds the glyph atlas".into());
            }
        }
        if let Some(n) = self.ui.submit(&mut self.surface)? {
            self.frames += 1;
            self.painted = n
        }
        self.ui.motion.end();
        self.dirty = changing || playing || self.ui.motion.active;
        Ok(())
    }
    pub fn save(&self) -> String {
        json!({"version":1,"reduceMotion":self.reduced,"pages":self.pages.iter().map(|p|p.save()).collect::<Vec<_>>()})
            .to_string()
    }
    pub fn load(&mut self, text: &str) {
        if text.len() > 16 * 1024 * 1024 {
            return;
        }
        if let Ok(mut data) = serde_json::from_str::<Value>(text) {
            if data.get("version") == Some(&json!(1)) {
                self.reduced = data
                    .get("reduceMotion")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                if let Some(pages) = data.get_mut("pages").and_then(Value::as_array_mut) {
                    for (p, d) in self.pages.iter_mut().zip(pages.drain(..)) {
                        p.load(d)
                    }
                    self.dirty = true
                }
            }
        }
    }
    pub fn inspect(&self) -> String {
        json!({"tab":self.tab,"motion":!self.reduced&&!self.system_reduced,"animating":self.dirty,"page":self.pages[self.tab].inspect(),"frames":self.frames,"submitted":self.painted,
               "primitives":self.ui.count(),"changes":self.changes,"caret":self.caret(),
               "resources":self.surface.resource_stats().ok().and_then(|s|serde_json::from_str::<Value>(&s).ok())}).to_string()
    }
}

#[cfg(feature = "desktop")]
impl Studio {
    pub fn surface(&self) -> &Raster {
        &self.surface
    }
}
