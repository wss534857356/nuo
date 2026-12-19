//! Offline, fixed-rate Motion JPEG, using Nuo's own screen recordings.
use crate::{ACCENT, Event, H, INK, MUTED, Page, SURFACE, Ui, W};
use serde_json::{Value, json};
use std::borrow::Cow;

const NAMES: [&str; 3] = ["浮光玻璃", "万卡白板", "工作室漫游"];
const DETAILS: [&str; 3] = ["折射、模糊与高光", "编辑、拖动与缩放", "页面切换与交互反馈"];
const COVERS: [&[u8]; 3] = [
    include_bytes!("glass.jpg"),
    include_bytes!("board.jpg"),
    include_bytes!("studio.jpg"),
];
const FPS: f32 = 18.;
const FRAMES: usize = 108;
const LENGTH: f32 = FRAMES as f32 / FPS;
const SPEED: [f32; 4] = [1., 1.5, 2., 0.5];
const WHITE: u32 = 0xffffff;
const SCREEN: [f32; 4] = [28., 116., 736., 420.];
const SIZE: [u32; 2] = [736, 420];
const TRACK: [f32; 4] = [58., 565., 676., 32.];

#[cfg(target_arch = "wasm32")]
fn source(index: usize) -> Cow<'static, [u8]> {
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen]
    extern "C" {
        #[wasm_bindgen(js_name=nuoClip)]
        fn clip(id: u32) -> Vec<u8>;
    }
    Cow::Owned(clip(index as u32))
}
#[cfg(not(target_arch = "wasm32"))]
fn source(index: usize) -> Cow<'static, [u8]> {
    const CLIPS: [&[u8]; 3] = [
        include_bytes!("glass.mjpeg"),
        include_bytes!("board.mjpeg"),
        include_bytes!("studio.mjpeg"),
    ];
    Cow::Borrowed(CLIPS[index])
}

fn decode(bytes: &[u8], size: [u32; 2]) -> Option<Vec<u8>> {
    let mut decoder = jpeg_decoder::Decoder::new(bytes);
    decoder.read_info().ok()?;
    let info = decoder.info()?;
    if [info.width as u32, info.height as u32] != size
        || info.pixel_format != jpeg_decoder::PixelFormat::RGB24
    {
        return None;
    }
    let rgb = decoder.decode().ok()?;
    let mut pixels = Vec::with_capacity(rgb.len() / 3 * 4);
    for p in rgb.chunks_exact(3) {
        pixels.extend_from_slice(&[p[0], p[1], p[2], 255]);
    }
    Some(pixels)
}

struct Clip {
    bytes: Cow<'static, [u8]>,
    offsets: Vec<usize>,
}
impl Clip {
    fn new(index: usize) -> Self {
        let bytes = source(index);
        // Our bundled streams are consecutive baseline JPEGs without metadata.
        let mut offsets = vec![0];
        offsets.extend(
            bytes
                .windows(2)
                .enumerate()
                .filter_map(|(i, p)| (p == [255, 217]).then_some(i + 2)),
        );
        Self { bytes, offsets }
    }
    fn frame(&self, n: usize) -> Option<Vec<u8>> {
        decode(
            self.bytes
                .get(*self.offsets.get(n)?..*self.offsets.get(n + 1)?)?,
            SIZE,
        )
    }
}

pub struct Player {
    index: usize,
    time: f32,
    playing: bool,
    speed: usize,
    seeking: bool,
    clip: Option<Clip>,
}
impl Default for Player {
    fn default() -> Self {
        Self {
            index: 0,
            time: 0.,
            playing: true,
            speed: 0,
            seeking: false,
            clip: None,
        }
    }
}

fn inside([l, t, w, h]: [f32; 4], x: f32, y: f32) -> bool {
    (l..l + w).contains(&x) && (t..t + h).contains(&y)
}
fn row(i: usize) -> [f32; 4] {
    [798., 186. + i as f32 * 108., 314., 96.]
}
fn triangle(ui: &mut Ui, x: f32, y: f32, d: f32, color: u32) {
    for i in 0..15 {
        let dx = i as f32;
        let h = (15. - dx) * 0.65;
        ui.line(
            x + (dx - 6.) * d,
            y - h,
            x + (dx - 6.) * d,
            y + h,
            1.5,
            color,
        );
    }
}
impl Player {
    fn frame_number(&self) -> usize {
        ((self.time * FPS) as usize).min(FRAMES - 1)
    }
    fn select(&mut self, i: usize) {
        let next = i % NAMES.len();
        if self.index != next {
            self.clip = None;
        }
        self.index = next;
        self.time = 0.;
        self.seeking = false;
        self.playing = true;
    }
    fn seek(&mut self, x: f32) {
        self.time = ((x - TRACK[0]) / TRACK[2]).clamp(0., 1.) * LENGTH;
    }
    fn toggle(&mut self) {
        self.playing = !self.playing;
        if self.playing && self.time >= LENGTH {
            self.time = 0.;
        }
    }
}

impl Page for Player {
    fn playback(&mut self, seconds: f32) -> bool {
        if !self.playing || self.seeking {
            return false;
        }
        let total = self.time + seconds * SPEED[self.speed];
        if total >= LENGTH {
            self.select(self.index + ((total / LENGTH) as usize % NAMES.len()));
        }
        self.time = total % LENGTH;
        true
    }
    fn draw(&mut self, ui: &mut Ui) {
        ui.rect(0., 64., W, H - 64., 0., SURFACE);
        ui.text(978., 32., 14., MUTED, "本地播放  /  3 部短片");
        ui.shadow([28., 90., 736., 620.], 22., 18., 0.14);
        ui.rect(28., 90., 736., 620., 22., 0x16171b);
        let frame = self.frame_number();
        let clip = self.clip.get_or_insert_with(|| Clip::new(self.index));
        let ok = ui.frame(
            0,
            SCREEN,
            (self.index * FRAMES + frame) as u32,
            SIZE,
            || clip.frame(frame),
        );
        if !ok {
            self.playing = false;
            ui.center(396., 328., 18., WHITE, "无法读取短片");
        }
        let progress = self.time / LENGTH;
        let (hover, down) = ui.feedback(701, TRACK);
        ui.rect(58., 579., 676., 4., 2., 0x505157);
        ui.rect(58., 579., 676. * progress, 4., 2., WHITE);
        ui.circle(58. + 676. * progress, 581., 5. + hover * 2. + down, WHITE);
        ui.text(
            58.,
            605.,
            13.,
            0xd1d2d7,
            &format!("0:0{}", self.time.floor() as u32),
        );
        ui.text(703., 605., 13., 0xd1d2d7, "0:06");
        ui.styled(58., 651., 20., WHITE, NAMES[self.index], true, false);
        for (i, (x, d)) in [(321., -1.), (471., 1.)].into_iter().enumerate() {
            let (over, _) = ui.feedback(702 + i as u64, [x - 26., 625., 52., 52.]);
            ui.layer([x - 24., 627., 48., 48.], 24., WHITE, over * 0.12);
            triangle(ui, x - d * 2., 651., d, WHITE);
            ui.rect(x + d * 10. - 1.5, 641., 3., 20., 1., WHITE);
        }
        let (_, press) = ui.feedback(704, [364., 619., 64., 64.]);
        ui.circle(396., 651., 30. - press * 2., WHITE);
        if self.playing {
            for x in [388., 399.] {
                ui.rect(x, 641., 5., 20., 1.5, INK);
            }
        } else {
            triangle(ui, 396., 651., 1., INK);
        }
        let (over, _) = ui.feedback(705, [662., 631., 72., 40.]);
        ui.layer([662., 631., 72., 40.], 20., WHITE, 0.12 + over * 0.1);
        ui.center(698., 651., 15., WHITE, &format!("{}×", SPEED[self.speed]));

        ui.styled(808., 125., 28., INK, "播放列表", true, false);
        ui.text(808., 157., 14., MUTED, "Nuo Studio   /   00:18");
        for i in 0..NAMES.len() {
            let rect = row(i);
            let [x, y, ..] = rect;
            let (over, _) = ui.feedback(710 + i as u64, rect);
            let active = self.index == i;
            ui.layer(rect, 17., WHITE, if active { 1. } else { over * 0.6 });
            if active {
                ui.stroke(x, y, 314., 96., 17., 1.6, ACCENT);
            }
            ui.frame(
                1 + i as u16,
                [x + 14., y + 13., 112., 70.],
                0,
                [224, 140],
                || decode(COVERS[i], [224, 140]),
            );
            ui.styled(
                x + 142.,
                y + 34.,
                18.,
                if active { ACCENT } else { INK },
                NAMES[i],
                true,
                false,
            );
            ui.text(x + 142., y + 62., 14., MUTED, DETAILS[i]);
        }
        ui.rect(808., 552., 294., 1., 0., 0xdcdde3);
        for (i, (key, label)) in [
            ("空格", "播放或暂停"),
            ("←   →", "后退或前进一秒"),
            ("↑   ↓", "切换短片"),
        ]
        .into_iter()
        .enumerate()
        {
            let y = 588. + i as f32 * 43.;
            ui.rect(808., y - 15., 68., 30., 8., WHITE);
            ui.center(842., y, 14., INK, key);
            ui.text(894., y, 15., MUTED, label);
        }
    }

    fn event(&mut self, event: Event<'_>) -> bool {
        match event {
            Event::Down(x, y) if inside(TRACK, x, y) => {
                self.seeking = true;
                self.seek(x);
            }
            Event::Move(x, _) if self.seeking => self.seek(x),
            Event::Up(x, _) if self.seeking => {
                self.seek(x);
                self.seeking = false;
            }
            Event::Down(x, y) => {
                if inside(SCREEN, x, y) || inside([364., 619., 64., 64.], x, y) {
                    self.toggle()
                } else if inside([295., 625., 52., 52.], x, y) {
                    self.select(self.index + NAMES.len() - 1)
                } else if inside([445., 625., 52., 52.], x, y) {
                    self.select(self.index + 1)
                } else if inside([662., 631., 72., 40.], x, y) {
                    self.speed = (self.speed + 1) % SPEED.len()
                } else if let Some(i) = (0..NAMES.len()).find(|&i| inside(row(i), x, y)) {
                    self.select(i)
                } else {
                    return false;
                }
            }
            Event::Key {
                key, ctrl: false, ..
            } => match key {
                " " => self.toggle(),
                "ArrowLeft" => self.time = (self.time - 1.).max(0.),
                "ArrowRight" => self.time = (self.time + 1.).min(LENGTH),
                "ArrowUp" => self.select(self.index + NAMES.len() - 1),
                "ArrowDown" => self.select(self.index + 1),
                _ => return false,
            },
            Event::Blur => {
                self.playing = false;
                self.seeking = false;
            }
            Event::Cancel => self.seeking = false,
            _ => return false,
        }
        true
    }
    fn inspect(&self) -> Value {
        json!({"clip":self.index,"frame":self.frame_number(),"time":self.time,"playing":self.playing,"speed":SPEED[self.speed],"seeking":self.seeking})
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn streams_and_covers_are_decodable() {
        for (i, cover) in COVERS.iter().enumerate() {
            let clip = Clip::new(i);
            assert_eq!(clip.offsets.len(), FRAMES + 1);
            assert!(decode(cover, [224, 140]).is_some());
            for n in 0..FRAMES {
                assert!(clip.frame(n).is_some());
            }
        }
    }
    #[test]
    fn scrubbing_stops_the_clock_and_blur_pauses() {
        let mut p = Player::default();
        p.event(Event::Down(396., 581.));
        assert!(!p.playback(2.));
        assert_eq!(p.time, 3.);
        p.event(Event::Up(396., 581.));
        assert!(p.playback(3.5));
        assert_eq!((p.index, p.time), (1, 0.5));
        p.event(Event::Blur);
        assert!(!p.playback(2.));
    }
}
