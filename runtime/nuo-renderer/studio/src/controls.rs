use crate::{ACCENT, INK, MUTED, SURFACE, TABS, Ui};

pub fn blend(a: u32, b: u32, t: f32) -> u32 {
    let t = t.clamp(0., 1.);
    let channel = |s: u32| {
        ((((a >> s) & 255) as f32 * (1. - t) + ((b >> s) & 255) as f32 * t).round() as u32) << s
    };
    channel(16) | channel(8) | channel(0)
}

impl Ui {
    pub fn panel(&mut self, r: [f32; 4], radius: f32) {
        self.shadow(r, radius, 14., 0.055);
        self.shadow(r, radius, 3., 0.06);
        self.layer(r, radius, 0xffffff, 1.);
    }
    pub fn capsule(&mut self, id: u64, r: [f32; 4], primary: bool, enabled: bool) {
        let (over, down) = if enabled {
            self.feedback(id, r)
        } else {
            (0., 0.)
        };
        let [x, y, w, h] = r;
        let s = down * 1.6 - over * 0.45;
        let shape = [x + s * 1.5, y + s, w - 3. * s, h - 2. * s];
        let base = if !enabled {
            0xe9ebf1
        } else if primary {
            ACCENT
        } else {
            SURFACE
        };
        let tint = if primary { 0x0050c9 } else { 0xd3ddf0 };
        let color = blend(base, tint, over * 0.46 + down * 0.5);
        if primary && enabled {
            self.shadow(shape, h / 2., 7., 0.13)
        }
        self.gradient(shape, h / 2., blend(color, 0xffffff, 0.075), color)
    }
    pub fn checked(&mut self, key: u64, x: f32, y: f32, checked: bool) {
        let t = self
            .motion
            .spring(key, if checked { 1. } else { 0. })
            .clamp(0., 1.);
        let (hover, down) = self.feedback(key, [x - 13., y - 13., 26., 26.]);
        let r = 9.5 + hover - 1.6 * down + 2.3 * (t * std::f32::consts::PI).sin();
        self.circle(x, y, r, blend(blend(0xb9bec8, ACCENT, hover), ACCENT, t));
        if t < 1. {
            self.circle(x, y, (r - 1.6) * (1. - t), 0xffffff)
        }
        let a = (t * 2.7).min(1.);
        let b = ((t - 0.37) / 0.63).clamp(0., 1.);
        if a > 0. {
            self.line(x - 4.7, y, x - 4.7 + 3.5 * a, y + 3.4 * a, 2., 0xffffff)
        }
        if b > 0. {
            self.line(
                x - 1.2,
                y + 3.4,
                x - 1.2 + 6. * b,
                y + 3.4 - 7. * b,
                2.,
                0xffffff,
            )
        }
    }
}

pub fn chrome(ui: &mut Ui, tab: usize, enabled: bool, system: bool) {
    ui.rect(0., 0., 624., 64., 0., 0xffffff);
    ui.shadow([23., 14., 36., 36.], 11., 5., 0.14);
    ui.gradient([23., 14., 36., 36.], 11., 0x64baff, 0x1955dc);
    for (x, y, u, v) in [
        (33., 39., 33., 25.),
        (33., 25., 49., 39.),
        (49., 39., 49., 25.),
    ] {
        ui.line(x, y, u, v, 3.4, 0xffffff)
    }
    ui.circle(49., 25., 2.35, 0xc9f5ff);
    ui.styled(70., 32., 22., INK, "Nuo", true, false);
    ui.rect(148., 10., 402., 44., 22., 0xeff0f5);
    let xpos = ui.motion.spring(1, tab as f32) * 100. + 152.;
    ui.shadow([xpos, 14., 94., 36.], 18., 4., 0.16);
    ui.rect(xpos, 14., 94., 36., 18., 0xffffff);
    for (i, &(name, x)) in TABS.iter().enumerate() {
        let (hover, down) = ui.feedback(10 + i as u64, [x, 12., 98., 40.]);
        let selected = (1. - (xpos - x).abs() / 100.).clamp(0., 1.);
        let c = blend(blend(MUTED, INK, hover), ACCENT, selected);
        ui.layer(
            [x, 14., 94., 36.],
            18.,
            ACCENT,
            down * 0.105 + hover * 0.045,
        );
        let k = x + 23.;
        match i {
            0 => {
                ui.stroke(k - 9., 24., 13., 11., 3., 1.65, c);
                ui.stroke(k - 4., 30., 13., 10., 3., 1.65, c);
            }
            1 => {
                ui.stroke(k - 7., 23., 14., 18., 3., 1.65, c);
                for y in [28., 32., 36.] {
                    ui.line(k - 3., y, k + 3., y, 1.5, c)
                }
            }
            2 => {
                for (y, w) in [(26., 10.), (32., 12.), (38., 8.)] {
                    ui.circle(k - 7., y, 1.5, c);
                    ui.line(k - 3., y, k - 3. + w, y, 1.8, c)
                }
            }
            _ => {
                ui.line(k - 5., 25., k - 5., 39., 2., c);
                for y in [25., 39.] {
                    ui.line(k - 5., y, k + 7., 32., 2., c)
                }
            }
        }
        ui.text(x + 39., 32., 15., c, name);
    }
    ui.text(554., 32., 12., MUTED, if system { "减弱" } else { "动效" });
    let (hover, down) = if system {
        (0., 0.)
    } else {
        ui.feedback(8, [550., 10., 73., 44.])
    };
    let t = ui
        .motion
        .spring(2, if enabled { 1. } else { 0. })
        .clamp(0., 1.);
    ui.rect(581., 20., 40., 24., 12., blend(0xd1d1d6, 0x31bd62, t));
    let k = 593. + 16. * t;
    let r = 10. + hover * 0.3 + down * 0.65;
    ui.shadow([k - r, 32. - r, 2. * r, 2. * r], r, 2., 0.19);
    ui.circle(k, 32., r, 0xffffff);
    ui.rect(0., 63., crate::W, 1., 0., 0xe0e1e8);
}
