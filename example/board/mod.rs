//! Retained Flowboard model. Camera changes never replace the graph or history.
use crate::{ACCENT, Event, H, INK, MUTED, Page, Ui, W};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use unicode_segmentation::UnicodeSegmentation;

type Point = (f32, f32);
const N: usize = 200;
const HUB: usize = 2;
const BAR: f32 = 64.;
const HALF_W: f32 = 112.;
const HALF_H: f32 = 47.;

const TITLES: [&str; 5] = ["灵感收集", "用户调研", "产品方案", "原型设计", "测试反馈"];
// Face, accent, symbol tile and symbol ink.
const PALETTE: [[u32; 4]; 5] = [
    [0xfff9ef, 0xe98a12, 0xffedce, 0xcc7100],
    [0xf8f5ff, 0x9355dd, 0xebdeff, 0x8645c7],
    [0x1474ec, 0x0960d7, 0x438efa, 0xffffff],
    [0xf0f8ff, 0x167bed, 0xddebff, 0x0069d9],
    [0xfff3f5, 0xee4d67, 0xffdfe5, 0xe43e60],
];
const CATEGORY: [&str; 5] = ["灵感", "研究", "方案", "设计", "验证"];
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Card {
    x: f32,
    y: f32,
    style: usize,
    title: String,
}
impl Card {
    fn label(&self) -> &str {
        if self.title.is_empty() {
            TITLES[self.style]
        } else {
            &self.title
        }
    }
}

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Wire {
    from: usize,
    to: usize,
    out: i8,
    into: i8,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Graph {
    cards: Vec<Card>,
    order: Vec<usize>,
    edges: Vec<Wire>,
}

impl Default for Graph {
    fn default() -> Self {
        // Keep the five original nodes and the 15-card close-up in the same
        // coordinates as the editable Flowboard fixture. All other cards
        // surround those rows on one continuous, pannable canvas.
        let seeds = [(-1, -2), (-1, 2), (0, 0), (1, -2), (1, 2)];
        let rest = (-6..=6)
            .flat_map(|y| (-7..=8).map(move |x| (x, y)))
            .filter(|p| !seeds.contains(p));
        let cards = seeds
            .into_iter()
            .chain(rest)
            .take(N)
            .enumerate()
            .map(|(i, (col, row))| {
                let (x, y) = (col as f32, row as f32);
                Card {
                    x: 570. + x * 260. + x.clamp(-2., 2.) * 100.,
                    y: 376. + y * 112. + if y.abs() > 2. { y.signum() * 84. } else { 0. },
                    style: if i < 5 { i } else { [0, 1, 3, 4][i % 4] },
                    title: String::new(),
                }
            })
            .collect();
        Self {
            cards,
            order: (0..N).collect(),
            edges: [(0, HUB), (1, HUB), (HUB, 3)]
                .map(|(from, to)| Wire {
                    from,
                    to,
                    out: 1,
                    into: -1,
                })
                .into(),
        }
    }
}

impl Graph {
    fn valid(&self) -> bool {
        if self.cards.len() != N || self.order.len() != N || self.edges.len() > N * (N - 1) / 2 {
            return false;
        }
        let mut seen = [false; N];
        let mut pairs = std::collections::HashSet::new();
        self.cards.iter().all(|c| {
            c.style < TITLES.len()
                && c.x.abs() <= 40000.
                && c.y.abs() <= 40000.
                && c.title.graphemes(true).count() <= 80
                && !c.title.chars().any(char::is_control)
        }) && self
            .order
            .iter()
            .all(|&id| id < N && !std::mem::replace(&mut seen[id], true))
            && self.edges.iter().all(|e| {
                e.from < N
                    && e.to < N
                    && e.from != e.to
                    && matches!(e.out, -1 | 1)
                    && matches!(e.into, -1 | 1)
                    && pairs.insert((e.from.min(e.to), e.from.max(e.to)))
            })
    }
}

#[derive(Clone, Copy)]
struct Camera {
    x: f32,
    y: f32,
    z: f32,
}
const NEAR: Camera = Camera {
    x: 0.,
    y: 0.,
    z: 1.,
};
impl Camera {
    fn point(self, c: &Card) -> Point {
        (self.x + c.x * self.z, self.y + c.y * self.z)
    }
    fn visible(self, c: &Card) -> bool {
        let (x, y) = self.point(c);
        let w = (HALF_W + 8.) * self.z;
        let h = (HALF_H + 8.) * self.z;
        x + w > 0. && x - w < W && y + h > BAR && y - h < H
    }
    fn zoom(&mut self, p: Point, scale: f32) {
        let z = scale.clamp(0.005, 2.5);
        self.x = p.0 + (self.x - p.0) * z / self.z;
        self.y = p.1 + (self.y - p.1) * z / self.z;
        self.z = z;
    }
}

enum Gesture {
    Move(Point, Graph),
    Pan(Point, Camera),
    Marquee(Point, Point, [bool; N]),
    Link(usize, i8, Point),
}

pub struct Board {
    // Offsets apply only to presentation; a history step commits once.
    returning: Vec<(usize, Point)>,
    flight: Option<(Camera, Camera, f32, f32)>,
    graph: Graph,
    camera: Camera,
    past: Vec<Graph>,
    future: Vec<Graph>,
    selected: [bool; N],
    drag: Option<Gesture>,
    editor: Option<Editor>,
    shift: bool,
}
impl Default for Board {
    fn default() -> Self {
        Self {
            graph: Graph::default(),
            camera: NEAR,
            flight: None,
            returning: Vec::new(),
            past: vec![],
            future: vec![],
            selected: [false; N],
            drag: None,
            editor: None,
            shift: false,
        }
    }
}

impl Board {
    fn fly(&mut self, to: Camera, duration: f32) {
        self.flight = Some((self.camera, to, 0., duration));
    }
    pub fn fit(&mut self) {
        let (mut l, mut t, mut r, mut b) = (
            f32::INFINITY,
            f32::INFINITY,
            f32::NEG_INFINITY,
            f32::NEG_INFINITY,
        );
        for c in &self.graph.cards {
            l = l.min(c.x - HALF_W);
            t = t.min(c.y - HALF_H);
            r = r.max(c.x + HALF_W);
            b = b.max(c.y + HALF_H);
        }
        let z = ((W - 56.) / (r - l))
            .min((H - BAR - 104.) / (b - t))
            .min(1.);
        self.camera = Camera {
            x: (W - (r + l) * z) * 0.5,
            y: (BAR + H - 62. - (b + t) * z) * 0.5,
            z,
        };
    }

    fn hit(&self, (x, y): Point) -> Option<(usize, i8)> {
        if y < BAR {
            return None;
        }
        let z = self.camera.z;
        for &id in self.graph.order.iter().rev() {
            let (cx, cy) = self.camera.point(&self.graph.cards[id]);
            let (dx, dy) = (x - cx, (y - cy).abs());
            let port = (15. * z).clamp(5., 22.);
            if (dx.abs() - HALF_W * z).abs() <= port && dy <= port {
                return Some((id, if dx < 0. { -1 } else { 1 }));
            }
            if dx.abs() <= HALF_W * z && dy <= HALF_H * z {
                return Some((id, 0));
            }
        }
        None
    }

    fn wire(&self, from: usize, out: i8, p: Point) -> Option<Wire> {
        let (to, side) = self.hit(p)?;
        if from == to
            || self
                .graph
                .edges
                .iter()
                .any(|e| (e.from == from && e.to == to) || (e.from == to && e.to == from))
        {
            return None;
        }
        let into = if side != 0 {
            side
        } else if self.graph.cards[from].x < self.graph.cards[to].x {
            -1
        } else {
            1
        };
        Some(Wire {
            from,
            to,
            out,
            into,
        })
    }

    fn remember(&mut self, before: Graph) {
        if self.graph == before {
            return;
        }
        if self.past.len() >= 50 {
            self.past.remove(0);
        }
        self.past.push(before);
        self.future.clear();
    }

    fn history(&mut self, redo: bool) {
        self.cancel();
        let (src, dst) = if redo {
            (&mut self.future, &mut self.past)
        } else {
            (&mut self.past, &mut self.future)
        };
        if let Some(next) = src.pop() {
            let old = std::mem::replace(&mut self.graph, next);
            let points = old.cards.iter().map(|c| (c.x, c.y)).collect();
            dst.push(old);
            self.selected.fill(false);
            self.restore_from(points)
        }
    }
    fn restore_from(&mut self, old: Vec<Point>) {
        let mut points = old;
        for (id, (dx, dy)) in self.returning.drain(..) {
            points[id].0 += dx;
            points[id].1 += dy;
        }
        for (id, (x, y)) in points.into_iter().enumerate() {
            let c = &self.graph.cards[id];
            if (x, y) != (c.x, c.y) {
                self.returning.push((id, (x - c.x, y - c.y)))
            }
        }
    }

    fn cancel(&mut self) {
        match self.drag.take() {
            Some(Gesture::Move(_, g)) => {
                let old = std::mem::replace(&mut self.graph, g);
                self.restore_from(old.cards.iter().map(|c| (c.x, c.y)).collect())
            }
            Some(Gesture::Pan(_, v)) => self.camera = v,
            Some(Gesture::Marquee(_, _, selected)) => self.selected = selected,
            _ => {}
        }
    }

    fn edit(&mut self, p: Point) {
        self.cancel();
        self.close_editor(true);
        if let Some((id, 0)) = self.hit(p) {
            self.selected.fill(false);
            self.selected[id] = true;
            let c = &self.graph.cards[id];
            let (x, y) = self.camera.point(c);
            self.editor = Some(Editor::new(
                id,
                c.label(),
                (x.clamp(126., W - 126.), y.clamp(BAR + 28., H - 28.)),
            ));
        }
    }

    fn close_editor(&mut self, commit: bool) {
        if let Some(edit) = self.editor.take()
            && commit
        {
            let text = edit.chars.concat();
            let title = text.trim();
            if !title.is_empty() && title != self.graph.cards[edit.id].label() {
                let before = self.graph.clone();
                self.graph.cards[edit.id].title = title.to_owned();
                self.remember(before);
            }
        }
    }

    fn down(&mut self, p: Point) {
        self.cancel();
        if let Some(e) = self.editor.as_mut()
            && e.click(p)
        {
            return;
        }
        self.close_editor(true);
        if p.1 < BAR {
            if (12. ..=52.).contains(&p.1) {
                let start = self.camera;
                self.camera = self.flight.map_or(start, |f| f.1);
                let center = (W * 0.5, 376.);
                match p.0 as i32 {
                    632..=669 => self.camera.zoom(center, self.camera.z / 1.2),
                    670..=721 => self.camera.zoom(center, 1.),
                    722..=757 => self.camera.zoom(center, self.camera.z * 1.2),
                    766..=842 => {
                        if self.camera.z < 0.5 {
                            self.camera = NEAR
                        } else {
                            self.fit()
                        }
                    }
                    852..=929 => self.history(false),
                    938..=1015 => self.history(true),
                    1024..=1118 => {
                        let before = std::mem::take(&mut self.graph);
                        self.restore_from(before.cards.iter().map(|c| (c.x, c.y)).collect());
                        self.remember(before);
                        self.selected.fill(false);
                        self.camera = NEAR;
                    }
                    _ => {}
                }
                let dest = self.camera;
                self.camera = start;
                if matches!(p.0 as i32,632..=842|1024..=1118) {
                    self.fly(
                        dest,
                        if (dest.z - start.z).abs() > 0.4 {
                            0.39
                        } else {
                            0.23
                        },
                    );
                }
            }
            return;
        }
        self.flight = None;
        self.returning.clear();
        self.drag = Some(match self.hit(p) {
            Some((id, 0)) => {
                if !self.selected[id] {
                    self.selected.fill(false);
                    self.selected[id] = true;
                }
                Gesture::Move(p, self.graph.clone())
            }
            Some((id, side)) => Gesture::Link(id, side, p),
            None if self.shift => {
                let prev = self.selected;
                self.selected.fill(false);
                Gesture::Marquee(p, p, prev)
            }
            None => {
                self.selected.fill(false);
                Gesture::Pan(p, self.camera)
            }
        });
    }

    fn update(&mut self, p: Point) {
        match self.drag.as_mut() {
            Some(Gesture::Move(origin, base)) => {
                let z = self.camera.z;
                let dx = p.0 - origin.0;
                let dy = p.1 - origin.1;
                if dx.hypot(dy) < 2. {
                    self.graph.clone_from(base);
                    return;
                }
                for (i, c) in self.graph.cards.iter_mut().enumerate() {
                    if self.selected[i] {
                        c.x = (base.cards[i].x + dx / z).clamp(-40000., 40000.);
                        c.y = (base.cards[i].y + dy / z).clamp(-40000., 40000.);
                    }
                }
                self.graph.order.sort_by_key(|&id| self.selected[id]);
            }
            Some(Gesture::Pan(origin, base)) => {
                self.camera.x = base.x + p.0 - origin.0;
                self.camera.y = base.y + p.1 - origin.1;
            }
            Some(Gesture::Marquee(a, b, _)) => {
                *b = p;
                for (id, c) in self.graph.cards.iter().enumerate() {
                    let (x, y) = self.camera.point(c);
                    self.selected[id] = x >= a.0.min(b.0)
                        && x <= a.0.max(b.0)
                        && y >= a.1.min(b.1).max(BAR)
                        && y <= a.1.max(b.1);
                }
            }
            Some(Gesture::Link(_, _, end)) => *end = p,
            None => {}
        }
    }

    fn up(&mut self, p: Point) {
        self.update(p);
        match self.drag.take() {
            Some(Gesture::Move(_, base)) => self.remember(base),
            Some(Gesture::Link(from, out, _)) => {
                if let Some(wire) = self.wire(from, out, p) {
                    let before = self.graph.clone();
                    self.graph.edges.push(wire);
                    self.remember(before);
                }
            }
            _ => {}
        }
    }
}

// Indices address grapheme clusters so Backspace and selections keep a
// composed character intact. Only the active card allocates editing state.
struct Editor {
    id: usize,
    pos: Point,
    chars: Vec<String>,
    anchor: usize,
    head: usize,
    stops: Vec<f32>,
    caret_x: f32,
}
impl Editor {
    fn new(id: usize, title: &str, pos: Point) -> Self {
        let mut e = Self {
            id,
            pos,
            chars: vec![],
            anchor: 0,
            head: 0,
            stops: vec![],
            caret_x: pos.0,
        };
        e.replace(title);
        e.anchor = 0;
        e
    }
    fn range(&self) -> std::ops::Range<usize> {
        self.anchor.min(self.head)..self.anchor.max(self.head)
    }
    fn replace(&mut self, input: &str) {
        let range = self.range();
        let cap = 80 - (self.chars.len() - range.len());
        let clean = input.replace(char::is_control, " ");
        let insert: Vec<_> = clean.graphemes(true).take(cap).map(str::to_owned).collect();
        self.head = range.start + insert.len();
        self.anchor = self.head;
        self.chars.splice(range, insert);
    }
    fn key(&mut self, key: &str, ctrl: bool, shift: bool) {
        let r = self.range();
        let n = self.chars.len();
        match key {
            "a" | "A" if ctrl => {
                self.anchor = 0;
                self.head = n;
                return;
            }
            "Backspace" | "Delete" => {
                if r.is_empty() {
                    self.anchor = if key == "Backspace" {
                        self.head.saturating_sub(1)
                    } else {
                        (self.head + 1).min(n)
                    };
                }
                self.replace("");
                return;
            }
            "Home" => self.head = 0,
            "End" => self.head = n,
            "ArrowLeft" => {
                self.head = if !shift && !r.is_empty() {
                    r.start
                } else {
                    self.head.saturating_sub(1)
                }
            }
            "ArrowRight" => {
                self.head = if !shift && !r.is_empty() {
                    r.end
                } else {
                    (self.head + 1).min(n)
                }
            }
            _ => return,
        }
        if !shift {
            self.anchor = self.head;
        }
    }
    fn click(&mut self, (x, y): Point) -> bool {
        if (x - self.pos.0).abs() > 120. || (y - self.pos.1).abs() > 22. {
            return false;
        }
        self.head = self
            .stops
            .windows(2)
            .take_while(|p| x > (p[0] + p[1]) * 0.5)
            .count()
            .min(self.chars.len());
        self.anchor = self.head;
        true
    }
    fn draw(&mut self, ui: &mut Ui) {
        let (x, y) = self.pos;
        let t = ui.motion.enter(721, self.id + 1);
        ui.shadow([x - 120., y - 22., 240., 44.], 14., 12., 0.17);
        ui.rect(x - 120., y - 22., 240., 44., 14., 0xffffff);
        ui.stroke(x - 120., y - 22., 240., 44., 14., 1.8 + t, ACCENT);
        let mut text = String::new();
        self.stops.clear();
        self.stops.push(0.);
        let mut pen = 0.;
        for piece in &self.chars {
            text.push_str(piece);
            pen += ui.measure(piece, 19.);
            self.stops.push(pen);
        }
        let left = x - 104. - (self.stops[self.head] - 205.).max(0.);
        for stop in &mut self.stops {
            *stop += left;
        }
        self.caret_x = self.stops[self.head];
        let r = self.range();
        ui.clip(x - 106., y - 17., 212., 34.);
        if !r.is_empty() {
            ui.rect(
                self.stops[r.start],
                y - 14.,
                self.stops[r.end] - self.stops[r.start],
                28.,
                2.,
                0xcce5ff,
            );
        }
        ui.text(left, y, 19., INK, &text);
        ui.line(self.caret_x, y - 12., self.caret_x, y + 12., 1.6, ACCENT);
        ui.unclip();
    }
}

fn icon(ui: &mut Ui, style: usize, (x, y): Point, z: f32, ink: u32) {
    let w = (2. * z).max(0.85);
    let line = |u: &mut Ui, x1: f32, y1: f32, x2: f32, y2: f32| {
        u.line(x + x1 * z, y + y1 * z, x + x2 * z, y + y2 * z, w, ink);
    };
    match style {
        0 => {
            ui.stroke(x - 7.5 * z, y - 10. * z, 15. * z, 15. * z, 7.5 * z, w, ink);
            line(ui, -4., 5., -3., 8.);
            line(ui, 4., 5., 3., 8.);
            line(ui, -2., 11., 2., 11.);
            line(ui, 0., 4., 0., -1.);
            line(ui, -3., -3., 0., 0.);
            line(ui, 3., -3., 0., 0.);
        }
        1 => {
            ui.stroke(x - 9. * z, y - 10. * z, 10. * z, 10. * z, 5. * z, w, ink);
            ui.stroke(x - 13. * z, y + 3. * z, 18. * z, 8. * z, 4. * z, w, ink);
            ui.stroke(x + 4. * z, y - 8. * z, 7. * z, 7. * z, 3.5 * z, w, ink);
            line(ui, 8., 2., 12., 5.);
            line(ui, 12., 5., 12., 9.);
        }
        2 => {
            line(ui, -11., -5., 0., -11.);
            line(ui, 0., -11., 11., -5.);
            for dy in [-5., 0., 5.] {
                line(ui, -11., dy, 0., dy + 6.);
                line(ui, 0., dy + 6., 11., dy);
            }
        }
        3 => {
            ui.stroke(x - 11. * z, y - 9. * z, 22. * z, 18. * z, 4. * z, w, ink);
            line(ui, -10., -3., 10., -3.);
            line(ui, -4., -3., -4., 8.);
        }
        _ => {
            ui.stroke(x - 11. * z, y - 10. * z, 22. * z, 17. * z, 4. * z, w, ink);
            line(ui, -6., 6., -6., 11.);
            line(ui, -6., 11., 0., 6.);
            line(ui, -5., -2., -1., 2.);
            line(ui, -1., 2., 6., -5.);
        }
    }
}

fn curve(ui: &mut Ui, a: Point, b: Point, out: i8, into: i8, z: f32, color: u32) {
    let arm = ((a.0 - b.0).abs() * 0.48).clamp(26. * z, 168. * z);
    let c = a.0 + arm * out as f32;
    let d = b.0 + arm * into as f32;
    let mut last = a;
    let weight = (2.5 * z).clamp(1., 4.);
    for i in 1..=22 {
        let t = i as f32 / 22.;
        let u = 1. - t;
        let x = u * u * u * a.0 + 3. * u * u * t * c + 3. * u * t * t * d + t * t * t * b.0;
        let y = a.1 + (b.1 - a.1) * t * t * (3. - 2. * t);
        ui.line(last.0, last.1, x, y, weight, color);
        last = (x, y);
    }
    let step = into as f32 * z;
    for dy in [-5., 5.] {
        ui.line(
            b.0 + 9. * step,
            b.1,
            b.0 + 16. * step,
            b.1 + dy * z,
            weight,
            color,
        );
    }
}

fn card(ui: &mut Ui, c: &Card, v: Camera, id: usize, selected: bool, drag: bool) {
    let (x, y) = v.point(c);
    let [paper, edge, tile, ink] = PALETTE[c.style];
    let key = 1000 + id as u64;
    let (over, down) = ui.feedback(
        key,
        [
            x - HALF_W * v.z,
            y - HALF_H * v.z,
            2. * HALF_W * v.z,
            2. * HALF_H * v.z,
        ],
    );
    let lift = ui
        .motion
        .spring(2000 + id as u64, if drag { 1. } else { 0. });
    let focus = ui
        .motion
        .spring(key, if selected { 1. } else { 0. })
        .clamp(0., 1.);
    let z = v.z * (1. + 0.028 * lift + 0.009 * over - 0.012 * down);
    let (w, h) = (HALF_W * z, HALF_H * z);
    let hub = c.style == HUB;
    let color = if hub { 0xffffff } else { INK };
    let radius = 22. * z;
    let shape = [x - w, y - h, w * 2., h * 2.];
    let depth = (10. + over * 6. + lift * 14.) * z;
    ui.shadow(
        shape,
        radius,
        depth,
        if hub { 0.24 } else { 0.12 + lift * 0.08 },
    );
    ui.shadow(shape, radius, 2. * z, 0.09);
    if hub {
        ui.gradient(shape, radius, 0x369cff, 0x175be1)
    } else {
        ui.gradient(shape, radius, 0xffffff, paper)
    }
    ui.stroke(
        x - w,
        y - h,
        w * 2.,
        h * 2.,
        radius,
        z.max(0.7),
        if hub {
            0x2888fa
        } else {
            crate::controls::blend(0xe6e7ee, edge, over * 0.5)
        },
    );
    if focus > 0.001 {
        let gap = z * (2. + focus * 3.);
        ui.stroke(
            x - w - gap,
            y - h - gap,
            2. * (w + gap),
            2. * (h + gap),
            radius + gap,
            2.2 * focus,
            ACCENT,
        );
    }
    let ix = x - 68. * z;
    ui.rect(ix - 22. * z, y - 22. * z, 44. * z, 44. * z, 14. * z, tile);
    icon(ui, c.style, (ix, y), z, ink);
    let label_detail = ((z - 0.50) / 0.27).clamp(0., 1.);
    if label_detail > 0. {
        let meta = format!("{}   /   {:03}", CATEGORY[c.style], id + 1);
        ui.text(
            x - 31. * z,
            y - 14. * z,
            11.5 * z,
            crate::controls::blend(
                if hub { paper } else { 0xffffff },
                if hub { 0xdbedff } else { MUTED },
                label_detail,
            ),
            &meta,
        );
    }
    let size = 19. * z;
    let label = c.label();
    if size >= 4. {
        let mut title = std::borrow::Cow::Borrowed(label);
        if ui.measure(label, size) > 111. * z {
            let mut width = 0.;
            let cut = label
                .graphemes(true)
                .take_while(|g| {
                    width += ui.measure(g, size);
                    width <= 90. * z
                })
                .collect::<String>();
            title = std::borrow::Cow::Owned(format!("{cut}…"));
        }
        ui.styled(
            x - 31. * z,
            y + 10. * z * label_detail,
            size,
            color,
            &title,
            true,
            false,
        );
    }
    for side in [-1., 1.] {
        let px = x + side * w;
        let r = ((5. + 2. * over + focus) * z).max(1.5);
        ui.circle(px, y, r, if selected || hub { ACCENT } else { 0xafbdce });
        ui.circle(px, y, r * 0.76, 0xffffff);
        if z > 0.45 {
            ui.circle(px, y, r * 0.35, edge);
        }
    }
}

impl Board {
    fn tools(&self, ui: &mut Ui) {
        ui.rect(632., 13., 125., 38., 19., crate::SURFACE);
        for (i, x) in [650., 696., 740.].into_iter().enumerate() {
            let r = [x - 16., 16., 32., 32.];
            let (hover, down) = ui.feedback(140 + i as u64, r);
            ui.layer(r, 16., ACCENT, hover * 0.08 + down * 0.12)
        }
        ui.line(644., 32., 656., 32., 1.8, INK);
        ui.line(733., 32., 745., 32., 1.8, INK);
        ui.line(739., 26., 739., 38., 1.8, INK);
        ui.center(
            695.,
            32.,
            14.,
            INK,
            &format!("{}%", (self.camera.z * 100.).round() as i32),
        );
        ui.capsule(143, [766., 13., 76., 38.], false, true);
        for (x, y, a, b) in [
            (781., 25., 4., 4.),
            (795., 25., -4., 4.),
            (781., 39., 4., -4.),
            (795., 39., -4., -4.),
        ] {
            ui.line(x, y, x + a, y, 1.7, ACCENT);
            ui.line(x, y, x, y + b, 1.7, ACCENT);
        }
        ui.text(
            804.,
            32.,
            14.,
            ACCENT,
            if self.camera.z < 0.5 {
                "近景"
            } else {
                "全览"
            },
        );
        for (x, side, label, enabled) in [
            (852., 1., "撤销", !self.past.is_empty()),
            (938., -1., "重做", !self.future.is_empty()),
        ] {
            let color = if enabled { INK } else { 0xa2a4ac };
            ui.capsule(
                if side > 0. { 144 } else { 145 },
                [x, 13., 77., 38.],
                false,
                enabled,
            );
            let a = x + 21. - 7. * side;
            let b = x + 21. + 7. * side;
            ui.line(a, 30., a + 5. * side, 25., 1.8, color);
            ui.line(a, 30., a + 5. * side, 35., 1.8, color);
            ui.line(a, 30., b - 4. * side, 30., 1.8, color);
            ui.line(b - 4. * side, 30., b, 34., 1.8, color);
            ui.line(b, 34., b, 39., 1.8, color);
            ui.text(x + 37., 32., 14., color, label);
        }
        ui.capsule(146, [1024., 13., 94., 38.], true, true);
        for i in 0..15 {
            let a = 3.5 + i as f32 * 0.35;
            let b = a + 0.35;
            ui.line(
                1050. + a.cos() * 8.,
                32. + a.sin() * 8.,
                1050. + b.cos() * 8.,
                32. + b.sin() * 8.,
                1.8,
                0xffffff,
            );
        }
        ui.line(1042., 24., 1042., 30., 1.7, 0xffffff);
        ui.line(1042., 30., 1048., 30., 1.7, 0xffffff);
        ui.text(1068., 32., 15., 0xffffff, "复位");
    }

    fn count(&self) -> usize {
        self.selected.iter().filter(|s| **s).count()
    }

    fn hint(&self, ui: &mut Ui, visible: usize, can_link: bool) {
        let hint = if self.editor.is_some() {
            "回车保存    ·    Esc 取消编辑"
        } else if matches!(self.drag, Some(Gesture::Link(..))) {
            if can_link {
                "松开鼠标完成连线"
            } else {
                "拖向另一张卡片，按 Esc 取消"
            }
        } else if self.shift || matches!(self.drag, Some(Gesture::Marquee(..))) {
            "拖动空白处框选，再拖动选中的卡片"
        } else if self.count() > 1 {
            "拖动选中的卡片一起移动    ·    按 Esc 取消选择"
        } else {
            "双击改名    ·    圆点连线    ·    Shift + 拖动框选    ·    滚轮缩放"
        };
        let lift = ui
            .motion
            .spring(168, if self.drag.is_some() { 1. } else { 0. });
        let start = ui.mark();
        ui.shadow([290., 672., 560., 50.], 25., 17., 0.12);
        ui.layer([290., 672., 560., 50.], 25., 0xffffff, 0.96);
        ui.stroke(290., 672., 560., 50., 25., 1.5, 0xffffff);
        ui.rect(303., 681., 110., 32., 16., crate::TINT);
        let status = if self.count() > 0 {
            format!("已选 {} 张", self.count())
        } else {
            format!("{visible} / {N} 张")
        };
        ui.center(358., 697., 13., ACCENT, &status);
        ui.center(624., 697., 14., MUTED, hint);
        ui.shift_since(start, 0., -4. * lift);
    }
}

impl Page for Board {
    fn advance(&mut self, dt: f32) -> bool {
        if dt <= 0. {
            self.returning.clear()
        }
        let decay = (-23. * dt).exp();
        self.returning.retain_mut(|(_, p)| {
            p.0 *= decay;
            p.1 *= decay;
            p.0.abs() + p.1.abs() > 0.1
        });
        let restoring = !self.returning.is_empty();
        let Some((a, b, at, duration)) = self.flight else {
            return restoring;
        };
        if dt <= 0. || at + dt >= duration {
            self.flight = None;
            self.camera = b;
            return restoring;
        }
        let t = (at + dt) / duration;
        let k = 1. - (1. - t).powi(3);
        self.camera = Camera {
            x: a.x + (b.x - a.x) * k,
            y: a.y + (b.y - a.y) * k,
            z: a.z + (b.z - a.z) * k,
        };
        self.flight = Some((a, b, at + dt, duration));
        true
    }
    fn draw(&mut self, ui: &mut Ui) {
        self.tools(ui);
        ui.clip(0., BAR, W, H - BAR);
        ui.gradient([0., BAR, W, H - BAR], 0., 0xf0f5ff, 0xf5f3fb);
        let v = self.camera;
        let step = (36. * v.z).clamp(24., 52.);
        let mut y = BAR + (v.y - BAR).rem_euclid(step);
        while y < H {
            let mut x = v.x.rem_euclid(step);
            while x < W {
                ui.circle(x, y, 1., 0xcad3e3);
                x += step;
            }
            y += step;
        }
        let mut cameras = [v; N];
        for &(id, (dx, dy)) in &self.returning {
            cameras[id].x += dx * v.z;
            cameras[id].y += dy * v.z;
        }
        let port = |id: usize, side: i8| {
            let (x, y) = cameras[id].point(&self.graph.cards[id]);
            (x + side as f32 * HALF_W * v.z, y)
        };
        for e in &self.graph.edges {
            curve(
                ui,
                port(e.from, e.out),
                port(e.to, e.into),
                e.out,
                e.into,
                v.z,
                0x7d9bd0,
            );
        }
        let mut target = None;
        if let Some(Gesture::Link(from, out, p)) = &self.drag {
            let (end, into) = if let Some(w) = self.wire(*from, *out, *p) {
                target = Some(w.to);
                (port(w.to, w.into), w.into)
            } else {
                (*p, -*out)
            };
            curve(ui, port(*from, *out), end, *out, into, v.z, ACCENT);
        }
        let mut visible = 0;
        for &id in &self.graph.order {
            let c = &self.graph.cards[id];
            let v = cameras[id];
            if v.visible(c) {
                visible += 1;
                card(
                    ui,
                    c,
                    v,
                    id,
                    self.selected[id] || target == Some(id),
                    self.selected[id] && matches!(self.drag, Some(Gesture::Move(..))),
                );
            }
        }
        if let Some(Gesture::Marquee(a, b, _)) = &self.drag {
            let (x, y) = (a.0.min(b.0), a.1.min(b.1));
            let (w, h) = ((a.0 - b.0).abs(), (a.1 - b.1).abs());
            if w > 1. && h > 1. {
                ui.layer([x, y, w, h], 7., ACCENT, 0.08);
                ui.stroke(x, y, w, h, 7., 1.5, ACCENT);
                for u in [a.0, b.0] {
                    for v in [a.1, b.1] {
                        ui.circle(u, v, 4., ACCENT);
                        ui.circle(u, v, 2., 0xffffff);
                    }
                }
            }
        }
        self.hint(ui, visible, target.is_some());
        if let Some(e) = self.editor.as_mut() {
            e.draw(ui);
        }
        ui.unclip();
    }

    fn event(&mut self, event: Event<'_>) -> bool {
        match event {
            Event::Down(x, y) => self.down((x, y)),
            Event::Move(x, y) if self.drag.is_some() => self.update((x, y)),
            Event::Up(x, y) if self.drag.is_some() => self.up((x, y)),
            Event::Double(x, y) => self.edit((x, y)),
            Event::Wheel(x, y, d) if y >= BAR && self.drag.is_none() => {
                self.close_editor(true);
                let mut dest = self.flight.map_or(self.camera, |f| f.1);
                dest.zoom((x, y), dest.z * (-d * 0.002).exp());
                self.fly(dest, 0.18);
            }
            Event::Key { key, ctrl, shift } if self.editor.is_some() => match key {
                "Enter" => self.close_editor(true),
                "Escape" => self.close_editor(false),
                _ => self.editor.as_mut().unwrap().key(key, ctrl, shift),
            },
            Event::Key { key, ctrl, shift } => match key {
                "Escape" => {
                    if self.drag.is_some() {
                        self.cancel();
                    } else {
                        self.selected.fill(false);
                    }
                }
                "z" | "Z" if ctrl => self.history(shift),
                "y" | "Y" if ctrl => self.history(true),
                "a" | "A" if ctrl => {
                    self.cancel();
                    self.selected.fill(true);
                }
                _ => return false,
            },
            Event::Text(t) if self.editor.is_some() => self.editor.as_mut().unwrap().replace(t),
            Event::Cut if self.editor.is_some() => self.editor.as_mut().unwrap().replace(""),
            Event::Shift(held) if self.shift != held => self.shift = held,
            Event::Cancel if self.drag.is_some() => self.cancel(),
            Event::Blur => {
                self.advance(0.);
                self.cancel();
                self.close_editor(true);
                self.shift = false;
            }
            _ => return false,
        }
        true
    }

    fn inspect(&self) -> Value {
        let c = &self.graph.cards[HUB];
        let (x, y) = self.camera.point(c);
        json!({"cards":self.graph.cards.len(),"edges":self.graph.edges.len(),
            "visible":self.graph.cards.iter().filter(|c|self.camera.visible(c)).count(),
            "x":x,"y":y,"title":c.label(),"selected":self.count(),"editing":self.editor.is_some(),
            "scale":self.camera.z,"undo":self.past.len(),"redo":self.future.len()})
    }
    fn caret(&self) -> Option<[f32; 3]> {
        self.editor
            .as_ref()
            .map(|e| [e.caret_x, e.pos.1 - 12., 24.])
    }
    fn selection(&self) -> String {
        self.editor
            .as_ref()
            .map(|e| e.chars[e.range()].concat())
            .unwrap_or_default()
    }
    fn save(&self) -> Value {
        // Pointer moves are previews until pointer up.
        let graph = if let Some(Gesture::Move(_, base)) = &self.drag {
            base
        } else {
            &self.graph
        };
        json!(graph)
    }
    fn load(&mut self, data: Value) {
        if let Ok(graph) = serde_json::from_value::<Graph>(data)
            && graph.valid()
        {
            *self = Self {
                graph,
                camera: self.camera,
                ..Self::default()
            };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drag(b: &mut Board, from: Point, to: Point) {
        b.event(Event::Down(from.0, from.1));
        b.event(Event::Move(to.0, to.1));
        b.event(Event::Up(to.0, to.1));
    }

    #[test]
    fn same_graph_at_both_scales() {
        let mut b = Board::default();
        let data = b.save();
        assert!(b.graph.valid());
        assert_eq!(b.inspect()["visible"], 15);
        assert_eq!(b.hit((570., 376.)), Some((HUB, 0)));
        b.fit();
        assert_eq!(b.inspect()["visible"], 200);
        assert_eq!(b.save(), data);
        let c = b.camera.point(&b.graph.cards[HUB]);
        b.event(Event::Wheel(c.0, c.1, -140.));
        let q = b.camera.point(&b.graph.cards[HUB]);
        assert!((c.0 - q.0).abs() + (c.1 - q.1).abs() < 0.01);
        let dx = 18. / b.camera.z;
        drag(&mut b, c, (c.0 + 18., c.1));
        assert!((b.graph.cards[HUB].x - 570. - dx).abs() < 0.01);
        b.history(false);
        assert_eq!(b.save(), data);
    }

    #[test]
    fn edit_cancel_unicode_and_persistence() {
        let mut b = Board::default();
        b.event(Event::Double(570., 376.));
        assert_eq!(b.selection(), "产品方案");
        b.event(Event::Text("发布计划e\u{301}"));
        b.event(Event::Key {
            key: "Backspace",
            ctrl: false,
            shift: false,
        });
        b.event(Event::Key {
            key: "Enter",
            ctrl: false,
            shift: false,
        });
        assert_eq!(b.inspect()["title"], "发布计划");
        let renamed = b.save();
        b.event(Event::Double(570., 376.));
        b.event(Event::Text("错误"));
        b.event(Event::Key {
            key: "Escape",
            ctrl: false,
            shift: false,
        });
        assert_eq!(renamed, b.save());
        let mut restored = Board::default();
        restored.load(renamed.clone());
        assert_eq!(restored.save(), renamed);
        let mut invalid = renamed.clone();
        invalid["order"][0] = json!(1);
        restored.load(invalid);
        assert_eq!(restored.save(), renamed);
    }

    #[test]
    fn marquee_move_is_one_reversible_action() {
        let mut b = Board::default();
        let original = b.save();
        b.event(Event::Shift(true));
        drag(&mut b, (714., 420.), (64., 90.));
        b.event(Event::Shift(false));
        assert_eq!(b.count(), 6);
        b.event(Event::Down(570., 376.));
        b.event(Event::Move(606., 392.));
        assert_eq!(b.save(), original);
        b.event(Event::Cancel);
        assert_eq!(b.save(), original);
        drag(&mut b, (570., 376.), (606., 392.));
        assert_eq!(b.graph.cards[0].x, 246.);
        assert_eq!(b.graph.cards[HUB].y, 392.);
        assert_eq!(b.graph.cards[3].x, 930.);
        let moved = b.save();
        assert_eq!(b.past.len(), 1);
        b.history(false);
        assert_eq!(b.save(), original);
        b.history(true);
        assert_eq!(b.save(), moved);
    }

    #[test]
    fn sockets_reject_self_and_duplicate_connections() {
        let mut b = Board::default();
        for p in [(570., 376.), (930., 152.), (210., 152.), (200., 700.)] {
            drag(&mut b, (682., 376.), p);
            assert_eq!(b.graph.edges.len(), 3);
        }
        drag(&mut b, (682., 376.), (930., 600.));
        assert_eq!(b.graph.edges.len(), 4);
        assert!(b.graph.valid());
        b.history(false);
        assert_eq!(b.graph.edges.len(), 3);
    }
}
