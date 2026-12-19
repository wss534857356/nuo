//! Small retained animation state, keyed by component identity. Positions
//! remain in logical points; rendering and the platform clock stay separate.
use std::collections::HashMap;

#[derive(Default, Clone, Copy)]
struct Track {
    value: f32,
    velocity: f32,
    frame: u64,
    tag: usize,
}

impl Track {
    fn step(&mut self, target: f32, dt: f32, speed: f32, damping: f32) -> bool {
        if dt > 0. && dt <= 0.2 {
            // Exact underdamped solution. Changing the target preserves the
            // position and velocity, including a reversal between two frames.
            let a = speed * damping;
            let w = speed * (1. - damping * damping).sqrt();
            let (sin, cos) = (w * dt).sin_cos();
            let decay = (-a * dt).exp();
            let x = self.value - target;
            let v = self.velocity;
            self.value = target + decay * (x * cos + (a * x + v) * sin / w);
            self.velocity = decay * (v * cos - (a * v + speed * speed * x) * sin / w);
            if (self.value - target).abs() > 0.001 || self.velocity.abs() > 0.025 {
                return true;
            }
        }
        self.value = target;
        self.velocity = 0.;
        false
    }
}

#[derive(Default)]
pub struct Motion {
    tracks: HashMap<u64, Track>,
    zones: Vec<(u64, [f32; 4])>,
    hover: Option<u64>,
    down: Option<u64>,
    tap: Option<u64>,
    epoch: u64,
    dt: f32,
    pub active: bool,
}

impl Motion {
    pub fn start(&mut self, dt: f32) {
        self.dt = dt;
        self.epoch += 1;
        self.active = false;
        self.zones.clear();
    }
    pub fn end(&mut self) {
        self.tap = None;
        self.tracks.retain(|_, t| t.frame == self.epoch);
        if self
            .hover
            .is_some_and(|k| !self.zones.iter().any(|z| z.0 == k))
        {
            self.hover = None
        }
    }
    pub fn pointer(&mut self, kind: &str, x: f32, y: f32) -> bool {
        let hit = self
            .zones
            .iter()
            .rev()
            .find(|(_, r)| x >= r[0] && y >= r[1] && x < r[2] && y < r[3])
            .map(|z| z.0);
        let old = (self.hover, self.down);
        self.hover = hit;
        match kind {
            "down" => {
                self.down = hit;
                self.tap = hit
            }
            "up" => self.down = None,
            "leave" | "cancel" => {
                self.hover = None;
                self.down = None;
                self.tap = None
            }
            _ => {}
        }
        old != (self.hover, self.down)
    }
    pub fn hover(&self) -> bool {
        self.hover.is_some()
    }
    // A pointer drag owns position until release. A spring starting here
    // continues from the visible position rather than the previous target.
    pub fn follow(&mut self, id: u64, value: f32) {
        self.tracks.insert(
            id,
            Track {
                value,
                frame: self.epoch,
                ..Default::default()
            },
        );
    }
    pub fn block_underlay(&mut self) {
        self.zones.clear()
    }
    pub fn spring(&mut self, id: u64, target: f32) -> f32 {
        let t = self.tracks.entry(id).or_insert(Track {
            value: target,
            ..Default::default()
        });
        if t.frame != self.epoch {
            t.frame = self.epoch;
            self.active |= t.step(target, self.dt, 22., 0.84);
        }
        t.value
    }
    // A change of identity starts a short entrance. The initial mounted
    // state is settled, including restored selections and virtualized rows.
    pub fn enter(&mut self, id: u64, tag: usize) -> f32 {
        let t = self.tracks.entry(id).or_insert(Track {
            tag,
            value: 1.,
            ..Default::default()
        });
        if t.frame != self.epoch {
            t.frame = self.epoch;
            if t.tag != tag {
                t.value = 0.;
                t.velocity = 0.;
                t.tag = tag;
            }
            self.active |= t.step(1., self.dt, 21., 0.94)
        }
        t.value.clamp(0., 1.)
    }
    pub fn feedback(&mut self, id: u64, rect: [f32; 4]) -> (f32, f32) {
        self.zones.push((id, rect));
        let hover = self.spring(id | 1 << 62, if self.hover == Some(id) { 1. } else { 0. });
        let t = self.tracks.entry(id | 1 << 63).or_default();
        if t.frame != self.epoch {
            t.frame = self.epoch;
            if self.tap == Some(id) && self.dt > 0. {
                t.value = 0.65;
                t.velocity = 7.;
            }
            let target = if self.down == Some(id) { 1. } else { 0. };
            self.active |= t.step(target, self.dt, 34., 0.66);
        }
        (hover.clamp(0., 1.), t.value)
    }
}

// The logical scroll target accumulates wheel events. A direct manipulation
// (thumb, click, text input) can immediately take over the current position.
#[derive(Default)]
pub struct Glide(Option<(f32, f32)>);
impl Glide {
    pub fn stop(&mut self) {
        self.0 = None
    }
    pub fn to(&mut self, now: f32, to: f32) {
        self.0 = Some((self.0.map_or(now, |p| p.0), to));
    }
    pub fn wheel(&mut self, current: f32, delta: f32, limit: f32) -> f32 {
        let to = (self.0.map_or(current, |p| p.1) + delta).clamp(0., limit);
        self.to(current, to);
        to
    }
    pub fn tick(&mut self, dt: f32) -> Option<(f32, bool)> {
        let (value, target) = self.0?;
        let next = target + (value - target) * (-26. * dt).exp();
        if dt <= 0. || (next - target).abs() < 0.25 {
            self.stop();
            Some((target, false))
        } else {
            self.0 = Some((next, target));
            Some((next, true))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn spring_reverses_without_jumping_and_goes_idle() {
        let mut m = Motion::default();
        for target in [0., 100., 100., 100.] {
            m.start(1. / 60.);
            m.spring(2, target);
            m.end();
        }
        let x = m.tracks[&2].value;
        m.start(0.0001);
        assert!((m.spring(2, 0.) - x).abs() < 0.2);
        for _ in 0..90 {
            m.start(1. / 60.);
            m.spring(2, 0.);
            m.end()
        }
        assert!(!m.active);
        assert_eq!(m.tracks[&2].value, 0.);
    }
    #[test]
    fn reduced_motion_and_unmount() {
        let mut m = Motion::default();
        for i in 0..200 {
            m.start(0.);
            assert_eq!(m.enter(1, i), 1.);
            m.spring(100 + i as u64, i as f32);
            m.end()
        }
        assert!(!m.active);
        assert_eq!(m.tracks.len(), 2);
    }
}
