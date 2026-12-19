//! A Rust-only application loop shared by WebAssembly and Windows.
mod api;
mod board;
mod document;
mod feed;
mod ui;

pub use api::*;
use board::Board;
use document::Document;
use feed::Feed;
use nuo_renderer::Raster;
use serde_json::{Value, json};
pub use ui::Ui;
use wasm_bindgen::prelude::*;

const TABS: [(&str, f32); 3] = [("白板", 168.), ("文档", 280.), ("动态", 392.)];
#[wasm_bindgen]
pub struct Studio {
    surface: Raster,
    ui: Ui,
    pages: [Box<dyn Page>; 3],
    tab: usize,
    dirty: bool,
    preedit: String,
    frames: usize,
    painted: usize,
    changes: usize,
}

impl Studio {
    pub fn dispatch(&mut self, e: Event<'_>) {
        match e {
            Event::Down(x, y) if y < 64. && x < 624. => {
                for (i, &(_, left)) in TABS.iter().enumerate() {
                    if x >= left && x < left + 106. {
                        self.switch(i);
                        break;
                    }
                }
                return;
            }
            Event::Double(_, y) if y < 64. => return,
            Event::Key {
                key, ctrl: true, ..
            } if matches!(key, "1" | "2" | "3") => {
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
        ui.rect(0., 0., 624., 64., 0., 0xffffff);
        ui.rect(24., 15., 34., 34., 10., GREEN);
        for (x, y, x2, y2) in [
            (34., 39., 34., 25.),
            (34., 25., 48., 39.),
            (48., 39., 48., 25.),
        ] {
            ui.line(x, y, x2, y2, 3., 0xffffff)
        }
        ui.circle(48., 25., 2.4, 0xffc36e);
        ui.styled(68., 32., 23., INK, "Nuo", true, false);
        ui.line(144., 21., 144., 43., 1., LINE);
        for (i, &(name, left)) in TABS.iter().enumerate() {
            let c = if i == self.tab {
                ui.rect(left, 13., 104., 38., 11., 0xe3f3eb);
                GREEN
            } else {
                MUTED
            };
            let x = left + 27.;
            match i {
                0 => {
                    ui.stroke(x - 9., 25., 13., 10., 2., 1.6, c);
                    ui.stroke(x - 4., 30., 13., 10., 2., 1.6, c);
                }
                1 => {
                    ui.stroke(x - 7., 23., 14., 18., 2., 1.5, c);
                    for y in [28., 32., 36.] {
                        ui.line(x - 3., y, x + 3., y, 1.4, c)
                    }
                }
                _ => {
                    for (y, w) in [(26., 10.), (32., 12.), (38., 8.)] {
                        ui.circle(x - 7., y, 1.5, c);
                        ui.line(x - 3., y, x - 3. + w, y, 1.7, c)
                    }
                }
            }
            ui.text(left + 46., 32., 15., c, name);
        }
        ui.rect(0., 63., W, 1., 0., LINE);
        if let Some([x, y, h]) = self.pages[self.tab]
            .caret()
            .filter(|_| !self.preedit.is_empty())
        {
            let w = (ui.measure(&self.preedit, 16.) + 22.).min(360.);
            let x = x.clamp(2., W - w - 2.);
            let y = if y + h + 38. > H { y - 40. } else { y + h + 4. };
            ui.rect(x, y, w, 34., 7., 0xffffff);
            ui.stroke(x, y, w, 34., 7., 1.5, GREEN);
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
            ],
            tab: 0,
            dirty: true,
            preedit: String::new(),
            frames: 0,
            painted: 0,
            changes: 0,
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
    pub fn render(&mut self) -> Result<(), String> {
        if !self.dirty {
            return Ok(());
        }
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
        self.dirty = false;
        Ok(())
    }
    pub fn save(&self) -> String {
        json!({"version":1,"pages":self.pages.iter().map(|p|p.save()).collect::<Vec<_>>()})
            .to_string()
    }
    pub fn load(&mut self, text: &str) {
        if text.len() > 16 * 1024 * 1024 {
            return;
        }
        if let Ok(mut data) = serde_json::from_str::<Value>(text) {
            if data.get("version") == Some(&json!(1)) {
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
        json!({"tab":self.tab,"page":self.pages[self.tab].inspect(),"frames":self.frames,"submitted":self.painted,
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
