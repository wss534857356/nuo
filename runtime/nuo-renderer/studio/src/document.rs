//! A small block editor. A single layout supplies paint, hit testing, navigation
//! and the system IME anchor. The host only exchanges committed plain text.
use crate::{ACCENT, Event, H, INK, LINE, MUTED, Page, Ui, W};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::VecDeque, sync::Arc};
use unicode_segmentation::UnicodeSegmentation;

const BOLD: u8 = 1;
const ITALIC: u8 = 2;
const HIGHLIGHT: u8 = 4;
const TOP: f32 = 64.;
const SIDE: f32 = 232.;
const LEFT: f32 = 306.;
const RIGHT: f32 = 1064.;
const PAPER: u32 = 0xffffff;
const MAX_BLOCKS: usize = 2048;
const MAX_BYTES: usize = 256 * 1024;
const TOOLS: [(f32, f32, &str); 10] = [
    (656., 46., "正文"),
    (704., 46., "标题"),
    (752., 46., "列表"),
    (800., 46., "待办"),
    (848., 46., "引用"),
    (904., 36., "B"),
    (942., 36., "I"),
    (988., 52., "高亮"),
    (1051., 40., "撤销"),
    (1095., 40., "重做"),
];
const KINDS: [Kind; 5] = [
    Kind::Paragraph,
    Kind::Heading,
    Kind::Bullet,
    Kind::Todo,
    Kind::Quote,
];
const MARKS: [u8; 3] = [BOLD, ITALIC, HIGHLIGHT];

// Ordered by block, then by UTF-8 byte offset at a grapheme boundary.
type Pos = (usize, usize);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Paragraph,
    Heading,
    Bullet,
    Todo,
    Quote,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Block {
    kind: Kind,
    text: String,
    // One mask per byte lets a text range and its formatting use the same
    // indices. A grapheme always has one style, even after a combining edit.
    marks: Vec<u8>,
    done: bool,
}

impl Block {
    fn new(kind: Kind, text: &str) -> Self {
        Self {
            kind,
            text: text.into(),
            marks: vec![0; text.len()],
            done: false,
        }
    }

    fn valid(&self) -> bool {
        self.marks.len() == self.text.len()
            && !self.text.contains(['\n', '\r'])
            && (!self.done || self.kind == Kind::Todo)
            && self.text.grapheme_indices(true).all(|(i, g)| {
                self.marks[i] <= 7
                    && self.marks[i..i + g.len()]
                        .iter()
                        .all(|&m| m == self.marks[i])
            })
    }

    fn next_kind(&self) -> Kind {
        match self.kind {
            Kind::Todo | Kind::Bullet => self.kind,
            _ => Kind::Paragraph,
        }
    }

    fn normalize(&mut self, mut cursor: usize) -> usize {
        for (i, g) in self.text.grapheme_indices(true) {
            let end = i + g.len();
            let style = self.marks[i];
            self.marks[i..end].fill(style);
            if i < cursor && cursor < end {
                cursor = end;
            }
        }
        cursor
    }
}

#[derive(Clone)]
struct State {
    blocks: Vec<Arc<Block>>,
    anchor: Pos,
    focus: Pos,
}

impl State {
    fn range(&self) -> (Pos, Pos) {
        (self.anchor.min(self.focus), self.anchor.max(self.focus))
    }

    fn end(&self) -> Pos {
        (
            self.blocks.len() - 1,
            self.blocks.last().unwrap().text.len(),
        )
    }

    fn adjacent(&self, (i, at): Pos, forward: bool) -> Pos {
        let text = &self.blocks[i].text;
        if forward {
            if let Some(g) = text[at..].graphemes(true).next() {
                (i, at + g.len())
            } else if i + 1 < self.blocks.len() {
                (i + 1, 0)
            } else {
                (i, at)
            }
        } else if let Some(g) = text[..at].graphemes(true).next_back() {
            (i, at - g.len())
        } else if i > 0 {
            (i - 1, self.blocks[i - 1].text.len())
        } else {
            (0, 0)
        }
    }

    fn selected(&self) -> String {
        let (a, b) = self.range();
        let mut text = String::new();
        for i in a.0..=b.0 {
            if i != a.0 {
                text.push('\n');
            }
            let block = &self.blocks[i];
            let start = if i == a.0 { a.1 } else { 0 };
            let end = if i == b.0 { b.1 } else { block.text.len() };
            text.push_str(&block.text[start..end]);
        }
        text
    }

    fn inserted_style(&self) -> u8 {
        let (i, at) = self.range().0;
        self.blocks[i]
            .marks
            .get(at.saturating_sub(1))
            .copied()
            .unwrap_or(0)
    }

    fn marked(&self, flag: u8) -> bool {
        let (a, b) = self.range();
        let mut any = false;
        for i in a.0..=b.0 {
            let masks = &self.blocks[i].marks;
            let from = if i == a.0 { a.1 } else { 0 };
            let to = if i == b.0 { b.1 } else { masks.len() };
            any |= to > from;
            if masks[from..to].iter().any(|m| m & flag == 0) {
                return false;
            }
        }
        any
    }
}

struct Row {
    block: usize,
    top: f32,
    size: f32,
    height: f32,
    // (byte boundary, logical x), including both endpoints.
    stops: Vec<(usize, f32)>,
}

impl Row {
    fn start(&self) -> usize {
        self.stops[0].0
    }
    fn end(&self) -> usize {
        self.stops.last().unwrap().0
    }
    fn x(&self, at: usize) -> f32 {
        let i = self.stops.partition_point(|&(byte, _)| byte < at);
        self.stops[i.min(self.stops.len() - 1)].1
    }
    fn hit(&self, x: f32) -> Pos {
        let idx = self.stops.partition_point(|&(_, px)| px < x);
        let ceil = idx.min(self.stops.len() - 1);
        let floor = ceil.saturating_sub(1);
        let at = if (x - self.stops[floor].1).abs() < (self.stops[ceil].1 - x).abs() {
            floor
        } else {
            ceil
        };
        (self.block, self.stops[at].0)
    }
}

#[derive(Clone, Copy)]
enum Drag {
    Select,
    Scroll(f32),
}

// A shallow illustrated cover. All coordinates here are local to its viewport.
fn coast(ui: &mut Ui, top: f32) {
    let w = RIGHT - LEFT;
    ui.clip(LEFT, top, w, 108.);
    ui.gradient([LEFT, top, w, 108.], 0., 0xbcd9ff, 0xffdfbb);
    ui.circle(LEFT + 504., top + 48., 35., 0xffa16e);
    for (x, y, r) in [
        (23., 75., 33.),
        (67., 82., 50.),
        (132., 91., 48.),
        (673., 97., 47.),
        (740., 95., 66.),
    ] {
        ui.circle(LEFT + x, top + y, r, 0xb2d1bc);
    }
    ui.gradient([LEFT, top + 62., w, 46.], 0., 0x78badc, 0x4084c2);
    for (x, y, width) in [
        (100., 74., 70.),
        (175., 74., 22.),
        (260., 86., 112.),
        (391., 97., 50.),
        (583., 76., 54.),
        (46., 96., 131.),
    ] {
        ui.rect(LEFT + x, top + y, width, 2., 1., 0xa2d7be);
    }
    for (x, y, width) in [
        (471., 63., 64.),
        (482., 67., 54.),
        (492., 72., 35.),
        (480., 77., 42.),
        (498., 83., 17.),
        (489., 90., 22.),
    ] {
        ui.rect(LEFT + x, top + y, width, 2., 1., 0xffdfae);
    }
    // White stone tower and its red lantern.
    let x = LEFT + 642.;
    ui.rect(x - 10., top + 27., 20., 54., 2., 0xffffee);
    ui.rect(x + 4., top + 27., 6., 51., 0., 0xf3d6ae);
    ui.rect(x - 10., top + 44., 20., 10., 0., 0xe06443);
    ui.rect(x - 7., top + 16., 14., 10., 1., 0x18554c);
    ui.rect(x - 3., top + 17., 6., 7., 1., 0xffcb66);
    ui.rect(x - 13., top + 25., 26., 4., 2., 0x27685a);
    ui.circle(x, top + 14., 6., 0xe06443);
    ui.rect(x - 10., top + 14., 20., 3., 1., 0xdc5339);
    ui.rect(x - 5., top + 33., 4., 6., 1., 0x307768);
    for (x, y, r, c) in [
        (604., 115., 33., 0x378e7c),
        (652., 136., 72., 0x378e7c),
        (730., 124., 79., 0x216958),
        (566., 132., 34., 0x216958),
        (672., 145., 59., 0x195749),
        (16., 119., 64., 0x277d69),
        (67., 128., 54., 0x195749),
        (128., 132., 33., 0x195749),
    ] {
        ui.circle(LEFT + x, top + y, r, c);
    }
    for (x, y, s) in [(279., 24., 1.), (306., 32., 0.7), (330., 18., 0.6)] {
        let x = LEFT + x;
        ui.line(x - 9. * s, top + y - 4. * s, x, top + y, 1.8, 0x365d54);
        ui.line(x, top + y, x + 8. * s, top + y - 6. * s, 1.8, 0x365d54);
    }
    ui.unclip();
}

pub struct Document {
    glide: crate::motion::Glide,
    state: State,
    undo: VecDeque<State>,
    redo: Vec<State>,
    rows: Vec<Row>,
    dirty: bool,
    scroll: f32,
    limit: f32,
    reveal: bool,
    focused: bool,
    shift: bool,
    drag: Option<Drag>,
    // At a soft wrap the end of one row is also the start of the next.
    upstream: bool,
    goal: Option<f32>,
    typing: Option<u8>,
    grouped: bool,
}

impl Default for Document {
    fn default() -> Self {
        use Kind::*;
        let mut blocks = [
            (Heading, "海边的周末"),
            (
                Paragraph,
                "这次去东山岛，只订一间面朝港口的房间。剩下的时间，留给海风和日落。",
            ),
            (Quote, "不设闹钟。听到第一艘渔船出港，就起来煮咖啡。"),
            (Heading, "两天，沿着海岸走"),
            (
                Bullet,
                "周六上午　穿过铜陵老街，买两份烧麦，沿海堤走到灯塔。",
            ),
            (Bullet, "周日下午　在渔港挑张明信片，写给明年夏天的自己。"),
            (Heading, "出发前"),
            (Todo, "确认民宿入住时间和接站地点"),
            (Todo, "下载离线地图，标出码头和返程车站"),
            (Todo, "装好相机、薄外套和两卷胶片"),
            (Heading, "想拍下来的画面"),
            (Bullet, "清晨鱼摊上，银白的鱼鳞和碎冰。"),
            (Bullet, "傍晚，收网的人把落日切成很多小格。"),
            (Bullet, "天刚黑时第一盏亮起来的船灯。"),
            (Heading, "回程随记"),
            (Paragraph, "把最想记住的那个瞬间写在这里。"),
        ]
        .map(|(kind, text)| Block::new(kind, text));
        for (i, word, mark) in [
            (1, "海风和日落", HIGHLIGHT),
            (2, "第一艘渔船", ITALIC),
            (4, "周六上午", BOLD),
            (5, "周日下午", BOLD),
        ] {
            let start = blocks[i].text.find(word).unwrap();
            blocks[i].marks[start..start + word.len()].fill(mark);
        }
        blocks[7].done = true;
        Self::from_blocks(Vec::from(blocks))
    }
}

impl Document {
    fn from_blocks(blocks: Vec<Block>) -> Self {
        let state = State {
            blocks: blocks.into_iter().map(Arc::new).collect(),
            anchor: (0, 0),
            focus: (0, 0),
        };
        Self {
            state,
            glide: Default::default(),
            undo: VecDeque::new(),
            redo: Vec::new(),
            rows: Vec::new(),
            dirty: true,
            scroll: 0.,
            limit: 0.,
            reveal: false,
            focused: false,
            shift: false,
            drag: None,
            upstream: false,
            goal: None,
            typing: None,
            grouped: false,
        }
    }

    fn checkpoint(&mut self, group: bool) {
        if !group || !self.grouped {
            if self.undo.len() >= 80 {
                self.undo.pop_front();
            }
            self.undo.push_back(self.state.clone());
        }
        self.grouped = group;
        self.redo.clear();
        self.dirty = true;
        self.reveal = true;
        self.goal = None;
        self.upstream = false;
        self.focused = true;
    }

    fn history(&mut self, redo: bool) {
        let next = if redo {
            self.redo.pop()
        } else {
            self.undo.pop_back()
        };
        if let Some(next) = next {
            let old = std::mem::replace(&mut self.state, next);
            if redo {
                self.undo.push_back(old);
            } else {
                self.redo.push(old);
            }
            self.dirty = true;
            self.place(self.state.focus, true, false);
        }
    }

    fn place(&mut self, p: Pos, extend: bool, upstream: bool) {
        if !extend {
            self.state.anchor = p;
        }
        self.state.focus = p;
        self.focused = true;
        self.upstream = upstream;
        self.typing = None;
        self.goal = None;
        self.grouped = false;
        self.reveal = true;
    }

    fn replace(&mut self, a: Pos, b: Pos, text: &str) {
        if a == b && text.is_empty() {
            return;
        }
        let input = text
            .replace("\r\n", "\n")
            .replace(['\r', '\u{2028}', '\u{2029}'], "\n");
        let extra = input.matches('\n').count();
        let remaining = self.state.blocks.len() - (b.0 - a.0);
        if remaining + extra > MAX_BLOCKS {
            return;
        }
        let bytes = self
            .state
            .blocks
            .iter()
            .enumerate()
            .map(|(i, block)| {
                if i < a.0 || i > b.0 {
                    return block.text.len();
                }
                let prefix = if i == a.0 { a.1 } else { 0 };
                prefix + if i == b.0 { block.text.len() - b.1 } else { 0 }
            })
            .sum::<usize>();
        if bytes + input.len() - extra > MAX_BYTES {
            return;
        }
        let mark = self.typing.unwrap_or_else(|| self.state.inserted_style());
        let group = a == b && extra == 0 && input.graphemes(true).nth(1).is_none();
        self.checkpoint(group);
        let mut first = (*self.state.blocks[a.0]).clone();
        first.text.truncate(a.1);
        first.marks.truncate(a.1);
        let kind = first.next_kind();
        let mut replacement = vec![first];
        for (i, part) in input.split('\n').enumerate() {
            if i != 0 {
                replacement.push(Block::new(kind, ""));
            }
            let block = replacement.last_mut().unwrap();
            block.text.push_str(part);
            block.marks.resize(block.text.len(), mark);
        }
        let last = replacement.last_mut().unwrap();
        let cursor = last.text.len();
        let suffix = &self.state.blocks[b.0];
        last.text.push_str(&suffix.text[b.1..]);
        last.marks.extend_from_slice(&suffix.marks[b.1..]);
        let cursor = last.normalize(cursor);
        if extra > 0 {
            replacement[0].normalize(0);
        }
        self.state
            .blocks
            .splice(a.0..=b.0, replacement.into_iter().map(Arc::new));
        self.state.focus = (a.0 + extra, cursor);
        self.state.anchor = self.state.focus;
        if input.is_empty() || extra > 0 {
            self.typing = None;
        }
    }

    fn insert(&mut self, text: &str) {
        let (a, b) = self.state.range();
        self.replace(a, b, text);
    }

    fn erase(&mut self, forward: bool) {
        let (mut a, mut b) = self.state.range();
        if a == b {
            if forward {
                b = self.state.adjacent(b, true);
            } else {
                a = self.state.adjacent(a, false);
            }
        }
        self.replace(a, b, "");
    }

    fn marked(&self, flag: u8) -> bool {
        if self.state.anchor == self.state.focus {
            self.typing.unwrap_or_else(|| self.state.inserted_style()) & flag != 0
        } else {
            self.state.marked(flag)
        }
    }

    fn format(&mut self, flag: u8) {
        let (a, b) = self.state.range();
        if a == b {
            self.typing = Some(self.typing.unwrap_or_else(|| self.state.inserted_style()) ^ flag);
            self.grouped = false;
            self.focused = true;
            return;
        }
        let remove = self.marked(flag);
        self.checkpoint(false);
        for i in a.0..=b.0 {
            let block = Arc::make_mut(&mut self.state.blocks[i]);
            let from = if i == a.0 { a.1 } else { 0 };
            let to = if i == b.0 { b.1 } else { block.text.len() };
            for m in &mut block.marks[from..to] {
                if remove {
                    *m &= !flag;
                } else {
                    *m |= flag;
                }
            }
        }
    }

    fn chosen_blocks(&self) -> std::ops::RangeInclusive<usize> {
        let (a, b) = self.state.range();
        a.0..=if b.0 > a.0 && b.1 == 0 { b.0 - 1 } else { b.0 }
    }

    fn change_kind(&mut self, kind: Kind) {
        let chosen = self.chosen_blocks();
        let remove = chosen.clone().all(|i| self.state.blocks[i].kind == kind);
        self.checkpoint(false);
        for i in chosen {
            let block = Arc::make_mut(&mut self.state.blocks[i]);
            block.kind = if remove { Kind::Paragraph } else { kind };
            if block.kind != Kind::Todo {
                block.done = false;
            }
        }
    }

    fn enter(&mut self) {
        let line = &self.state.blocks[self.state.focus.0];
        if self.state.anchor == self.state.focus
            && line.text.is_empty()
            && line.kind != Kind::Paragraph
        {
            self.change_kind(Kind::Paragraph);
        } else {
            self.insert("\n");
        }
    }
}

impl Document {
    fn reflow(&mut self, mut measure: impl FnMut(&str, f32) -> f32) {
        let mut top = 218.;
        self.rows.clear();
        for (i, block) in self.state.blocks.iter().enumerate() {
            let (size, height, indent) = match block.kind {
                Kind::Heading if i == 0 => (35., 54., 0.),
                Kind::Heading => {
                    top += 12.;
                    (23., 42., 0.)
                }
                Kind::Quote => {
                    top += 7.;
                    (17., 43., 26.)
                }
                Kind::Paragraph => (17., 31., 0.),
                Kind::Todo | Kind::Bullet => (17., 30., 32.),
            };
            let x = LEFT + indent;
            let right = RIGHT - if block.kind == Kind::Quote { 16. } else { 0. };
            let mut stops = vec![(0, x)];
            let mut next = x;
            for (byte, g) in block.text.grapheme_indices(true) {
                let advance = measure(g, size);
                if next + advance > right && stops.len() > 1 {
                    self.rows.push(Row {
                        block: i,
                        top,
                        size,
                        height,
                        stops,
                    });
                    top += height;
                    stops = vec![(byte, x)];
                    next = x;
                }
                next += advance;
                stops.push((byte + g.len(), next));
            }
            self.rows.push(Row {
                block: i,
                top,
                size,
                height,
                stops,
            });
            top += height + 8.;
        }
        self.limit = (top + 90. - H).max(0.);
        self.dirty = false;
    }

    fn row_index(&self, p: Pos, upstream: bool) -> Option<usize> {
        if self.dirty || self.rows.is_empty() {
            return None;
        }
        let mut i = self
            .rows
            .partition_point(|r| (r.block, r.start()) <= p)
            .saturating_sub(1);
        if upstream && i > 0 && self.rows[i].start() == p.1 && self.rows[i - 1].block == p.0 {
            i -= 1;
        }
        Some(i)
    }

    fn follow(&mut self) {
        if self.reveal
            && let Some(i) = self.row_index(self.state.focus, self.upstream)
        {
            let row = &self.rows[i];
            self.scroll = self
                .scroll
                .min(row.top - TOP - 14.)
                .max(row.top + row.height + 14. - H);
        }
        self.scroll = self.scroll.clamp(0., self.limit);
        self.reveal = false;
    }

    fn thumb(&self) -> (f32, f32, f32) {
        let span = H - TOP - 20.;
        let h = (span * span / (span + self.limit)).max(36.);
        let scale = (span - h) / self.limit.max(1.);
        (TOP + 10. + self.scroll * scale, h, scale)
    }

    fn outline(&self) -> impl Iterator<Item = (usize, f32)> + '_ {
        self.state
            .blocks
            .iter()
            .enumerate()
            .filter(|(_, b)| b.kind == Kind::Heading)
            .take(7)
            .enumerate()
            .map(|(i, (block, _))| (block, 201. + i as f32 * 36.))
    }

    fn hit_row(&self, y: f32) -> usize {
        let y = y + self.scroll;
        let i = self.rows.partition_point(|r| r.top + r.height < y);
        if i == 0 {
            0
        } else if i == self.rows.len()
            || y - self.rows[i - 1].top - self.rows[i - 1].height < self.rows[i].top - y
        {
            i - 1
        } else {
            i
        }
    }

    fn tools(&mut self, x: f32, y: f32) -> bool {
        if !(12. ..=52.).contains(&y) {
            return false;
        }
        let Some(i) = TOOLS.iter().position(|(cx, w, _)| (cx - x).abs() < w / 2.) else {
            return false;
        };
        match i {
            0..=4 => self.change_kind(KINDS[i]),
            5..=7 => self.format(MARKS[i - 5]),
            _ => self.history(i == 9),
        }
        true
    }

    fn down(&mut self, x: f32, y: f32, double: bool) -> bool {
        self.drag = None;
        if y < TOP {
            return self.tools(x, y);
        }
        if self.dirty {
            return false;
        }
        if x < SIDE {
            let jump = self.outline().find(|&(_, cy)| (y - cy).abs() < 18.);
            if let Some((i, _)) = jump {
                self.place((i, 0), false, false);
                let row = self.row_index((i, 0), false).unwrap();
                let dest = if i == 0 {
                    0.
                } else {
                    (self.rows[row].top - TOP - 18.).min(self.limit)
                };
                self.glide.to(self.scroll, dest);
                self.reveal = false;
                return true;
            }
            return false;
        }
        if x > W - 18. && self.limit > 0. {
            let (top, h, _) = self.thumb();
            self.drag = Some(Drag::Scroll(if y >= top && y <= top + h {
                y - top
            } else {
                h / 2.
            }));
            return self.drag_to(x, y);
        }
        let row = &self.rows[self.hit_row(y)];
        let block = row.block;
        if row.start() == 0
            && (x - LEFT - 8.).abs() <= 13.
            && (y + self.scroll - row.top - row.height / 2.).abs() <= 14.
            && self.state.blocks[block].kind == Kind::Todo
        {
            self.place((block, 0), false, false);
            self.checkpoint(false);
            let item = Arc::make_mut(&mut self.state.blocks[block]);
            item.done = !item.done;
        } else if double {
            self.place((block, 0), false, false);
            self.place((block, self.state.blocks[block].text.len()), true, false);
        } else {
            let p = row.hit(x);
            self.place(p, self.shift, p.1 == row.end());
            self.drag = Some(Drag::Select);
        }
        true
    }

    fn drag_to(&mut self, x: f32, y: f32) -> bool {
        match self.drag {
            Some(Drag::Scroll(offset)) => {
                let (_, _, scale) = self.thumb();
                self.scroll = ((y - offset - TOP - 10.) / scale.max(0.00001)).clamp(0., self.limit);
                self.reveal = false;
            }
            Some(Drag::Select) if !self.dirty => {
                if y < TOP + 8. {
                    self.scroll = (self.scroll - 22.).max(0.);
                }
                if y > H - 8. {
                    self.scroll = (self.scroll + 22.).min(self.limit);
                }
                let row = &self.rows[self.hit_row(y)];
                let p = row.hit(x);
                self.place(p, true, p.1 == row.end());
            }
            _ => return false,
        }
        true
    }

    fn key(&mut self, key: &str, ctrl: bool, shift: bool) -> bool {
        if ctrl {
            match key {
                "a" | "A" => {
                    self.place((0, 0), false, false);
                    self.place(self.state.end(), true, false);
                }
                "z" | "Z" => self.history(shift),
                "y" | "Y" => self.history(true),
                "b" | "B" => self.format(BOLD),
                "i" | "I" => self.format(ITALIC),
                "h" | "H" => self.format(HIGHLIGHT),
                "Home" => self.place((0, 0), shift, false),
                "End" => self.place(self.state.end(), shift, false),
                _ => return false,
            }
            return true;
        }
        let focus = self.state.focus;
        match key {
            "Enter" => self.enter(),
            "Backspace" | "Delete" => self.erase(key == "Delete"),
            "Escape" => {
                self.drag = None;
                self.place(focus, false, self.upstream);
            }
            "ArrowLeft" | "ArrowRight" => {
                let (a, b) = self.state.range();
                let forward = key == "ArrowRight";
                let next = if a != b && !shift {
                    if forward { b } else { a }
                } else {
                    self.state.adjacent(focus, forward)
                };
                self.place(next, shift, false);
            }
            "Home" | "End" | "ArrowUp" | "ArrowDown" => {
                let Some(i) = self.row_index(focus, self.upstream) else {
                    let at = if matches!(key, "Home" | "ArrowUp") {
                        0
                    } else {
                        self.state.blocks[focus.0].text.len()
                    };
                    self.place((focus.0, at), shift, false);
                    return true;
                };
                let row = &self.rows[i];
                if matches!(key, "Home" | "End") {
                    let end = key == "End";
                    self.place(
                        (row.block, if end { row.end() } else { row.start() }),
                        shift,
                        end,
                    );
                } else {
                    let x = self.goal.unwrap_or_else(|| row.x(focus.1));
                    let up = key == "ArrowUp";
                    let target = if up {
                        i.saturating_sub(1)
                    } else {
                        (i + 1).min(self.rows.len() - 1)
                    };
                    let row = &self.rows[target];
                    let p = if target != i {
                        row.hit(x)
                    } else if up {
                        (0, 0)
                    } else {
                        self.state.end()
                    };
                    self.place(p, shift, p.1 == row.end());
                    self.goal = Some(x);
                }
            }
            _ => return false,
        }
        true
    }
}

impl Document {
    fn toolbar(&self, ui: &mut Ui) {
        ui.rect(624., 0., W - 624., TOP, 0., 0xffffff);
        for (x, w) in [(632., 241.), (883., 133.), (1026., 94.)] {
            ui.rect(x, 13., w, 38., 19., crate::SURFACE);
        }
        for (i, (cx, w, name)) in TOOLS.into_iter().enumerate() {
            let on = match i {
                0..=4 => self
                    .chosen_blocks()
                    .all(|k| self.state.blocks[k].kind == KINDS[i]),
                5..=7 => self.marked(MARKS[i - 5]),
                _ => false,
            };
            let dim = i == 8 && self.undo.is_empty() || i == 9 && self.redo.is_empty();
            let key = 4100 + i as u64;
            let r = [cx - w / 2. + 1., 16., w - 2., 32.];
            let (hover, down) = if dim { (0., 0.) } else { ui.feedback(key, r) };
            let k = ui
                .motion
                .spring(key, if on { 1. } else { 0. })
                .clamp(0., 1.);
            let color = if dim {
                0xa3a5ae
            } else {
                crate::controls::blend(INK, ACCENT, k)
            };
            if k > 0. {
                ui.shadow(r, 16., 4., 0.12 * k)
            }
            ui.layer(r, 16., 0xffffff, k);
            ui.layer(r, 16., ACCENT, hover * 0.08 + down * 0.12);
            if i == 7 {
                ui.rect(cx - 16., 35., 32., 6., 2., 0xffdc82);
            }
            let size = if i == 5 || i == 6 { 18. } else { 14. };
            let x = cx - ui.measure(name, size) / 2.;
            ui.styled(x, 32., size, color, name, i == 5, i == 6);
        }
    }

    fn sidebar(&self, ui: &mut Ui) {
        ui.gradient([0., TOP, SIDE, H - TOP], 0., 0xf2f5fb, 0xf7f7fa);
        ui.rect(SIDE - 1., TOP, 1., H - TOP, 0., LINE);
        ui.gradient([22., 91., 39., 42.], 12., 0xffc147, 0xff9500);
        ui.stroke(33., 100., 18., 23., 3., 1.8, 0xffffff);
        ui.line(38., 101., 38., 121., 1.5, 0xffffff);
        ui.line(42., 106., 47., 106., 1.5, 0xffffff);
        ui.styled(73., 103., 17., INK, "随行手记", true, false);
        let count: usize = self
            .state
            .blocks
            .iter()
            .map(|b| b.text.graphemes(true).count())
            .sum();
        ui.text(
            73.,
            124.,
            13.,
            MUTED,
            &format!("{} 个块 · {} 字", self.state.blocks.len(), count),
        );
        ui.text(25., 166., 13., MUTED, "文档大纲");
        let current = self.state.blocks[..=self.state.focus.0]
            .iter()
            .rposition(|b| b.kind == Kind::Heading);
        let mut headings = 0;
        if let Some((_, y)) = self.outline().find(|(i, _)| Some(*i) == current) {
            let y = ui.motion.spring(4250, y);
            ui.rect(14., y - 16., SIDE - 28., 32., 11., 0xdce9ff)
        }
        for (i, cy) in self.outline() {
            headings += 1;
            let active = current == Some(i);
            let bounds = [14., cy - 16., SIDE - 28., 32.];
            let (hover, down) = ui.feedback(10000 + i as u64, bounds);
            ui.layer(bounds, 11., ACCENT, hover * 0.06 + down * 0.14);
            let x = if i == 0 { 28. } else { 40. };
            ui.circle(
                x,
                cy,
                if active { 3. } else { 2. },
                if active { ACCENT } else { 0x9da5b1 },
            );
            let title = &self.state.blocks[i].text;
            let mut short = title.graphemes(true).take(10).collect::<String>();
            if short.len() < title.len() {
                short.push('…');
            }
            if short.is_empty() {
                short.push_str("未命名标题");
            }
            ui.clip(x + 10., cy - 16., SIDE - x - 27., 32.);
            ui.text(
                x + 12.,
                cy,
                14.,
                if active { ACCENT } else { 0x4b4f58 },
                &short,
            );
            ui.unclip();
        }
        if headings == 0 {
            ui.text(25., 201., 14., MUTED, "添加标题以生成目录");
        }
        let total = self
            .state
            .blocks
            .iter()
            .filter(|b| b.kind == Kind::Todo)
            .count();
        let checked = self.state.blocks.iter().filter(|b| b.done).count();
        if total > 0 {
            ui.panel([18., 465., 196., 82.], 18.);
            ui.text(32., 490., 14., INK, "待办进度");
            ui.center(170., 490., 14., ACCENT, &format!("{checked} / {total}"));
            ui.rect(32., 515., 166., 7., 3.5, 0xe9edf4);
            let progress = ui
                .motion
                .spring(4400, checked as f32 / total as f32)
                .clamp(0., 1.);
            if progress > 0. {
                ui.rect(32., 515., 166. * progress, 7., 3.5, ACCENT);
            }
        }
        ui.line(23., 571., 208., 571., 1., LINE);
        ui.text(25., 598., 13., MUTED, "快捷键");
        for (cy, action, key) in [
            (633., "粗体", "Ctrl + B"),
            (668., "斜体", "Ctrl + I"),
            (703., "撤销", "Ctrl + Z"),
        ] {
            ui.text(25., cy, 14., 0x545867, action);
            ui.rect(128., cy - 12., 78., 24., 6., 0xffffff);
            ui.stroke(128., cy - 12., 78., 24., 6., 1., LINE);
            ui.center(167., cy, 13., MUTED, key);
        }
    }

    fn paint_row(&self, ui: &mut Ui, row: &Row) {
        let block = &self.state.blocks[row.block];
        let y = row.top - self.scroll;
        let cy = y + row.height / 2.;
        let heading = block.kind == Kind::Heading;
        let color = match block.kind {
            Kind::Heading => INK,
            Kind::Quote => 0x3c4a67,
            _ if block.done => 0x81858f,
            _ => 0x292934,
        };
        if block.kind == Kind::Quote {
            ui.rect(LEFT, y, RIGHT - LEFT, row.height, 0., 0xf2f6ff);
            ui.rect(LEFT, y, 4., row.height, 0., ACCENT);
        }
        if row.start() == 0 {
            match block.kind {
                Kind::Bullet => ui.circle(LEFT + 8., cy, 3.5, ACCENT),
                Kind::Todo => ui.checked(5100 + row.block as u64, LEFT + 8., cy, block.done),
                _ => {}
            }
        }
        let (a, b) = self.state.range();
        let h = row.size + 7.;
        // Paint ranges before glyphs so italic overhangs are never obscured.
        for bg in [true, false] {
            let mut k = 0;
            while k + 1 < row.stops.len() {
                let (byte, x) = row.stops[k];
                let mark = block.marks[byte];
                let start = k;
                k += 1;
                while k + 1 < row.stops.len() && block.marks[row.stops[k].0] == mark {
                    k += 1;
                }
                let (end, right) = row.stops[k];
                if bg {
                    if mark & HIGHLIGHT != 0 {
                        ui.rect(x, cy - h / 2., right - x, h, 3., 0xffe7a8);
                    }
                } else {
                    ui.styled(
                        row.stops[start].1,
                        cy,
                        row.size,
                        color,
                        &block.text[byte..end],
                        heading || mark & BOLD != 0,
                        mark & ITALIC != 0,
                    );
                }
            }
            if bg && a != b && a <= (row.block, row.end()) && b > (row.block, row.start()) {
                let start = if a.0 == row.block {
                    a.1.max(row.start())
                } else {
                    row.start()
                };
                let end = if b.0 == row.block {
                    b.1.min(row.end())
                } else {
                    row.end()
                };
                let tail = if row.end() == block.text.len() && b.0 > row.block {
                    7.
                } else {
                    0.
                };
                let width = row.x(end) - row.x(start) + tail;
                if width > 0. {
                    ui.rect(row.x(start), cy - h / 2., width, h, 2., 0xc1ddff);
                }
            }
        }
        if block.kind == Kind::Todo && !block.text.is_empty() {
            let fraction = ui
                .motion
                .spring(15000 + row.block as u64, if block.done { 1. } else { 0. })
                .clamp(0., 1.);
            if fraction > 0.001 {
                let start = row.x(row.start());
                ui.line(
                    start,
                    cy,
                    start + (row.x(row.end()) - start) * fraction,
                    cy,
                    1.3,
                    color,
                );
            }
        }
        if block.text.is_empty() && self.state.focus.0 == row.block {
            ui.text(
                row.stops[0].1 + 2.,
                cy,
                row.size.min(17.),
                0x91a49c,
                if heading {
                    "输入标题"
                } else {
                    "输入文字…"
                },
            );
        }
    }
}

impl Page for Document {
    fn advance(&mut self, dt: f32) -> bool {
        if let Some((next, busy)) = self.glide.tick(dt) {
            self.scroll = next;
            return busy;
        }
        false
    }
    fn draw(&mut self, ui: &mut Ui) {
        if self.dirty {
            self.reflow(|s, size| ui.measure(s, size));
        }
        self.follow();
        ui.rect(0., TOP, W, H - TOP, 0., PAPER);
        self.toolbar(ui);
        self.sidebar(ui);
        ui.clip(SIDE, TOP, W - SIDE, H - TOP);
        if self.scroll < 140. {
            coast(ui, 92. - self.scroll);
        }
        for row in &self.rows {
            let y = row.top - self.scroll;
            if y > H {
                break;
            }
            if y + row.height >= TOP {
                self.paint_row(ui, row);
            }
        }
        if self.state.anchor == self.state.focus
            && let Some([x, y, h]) = self.caret()
        {
            ui.rect(x, y, 2., h, 1., ACCENT);
        }
        if self.limit > 0. {
            let (y, h, _) = self.thumb();
            ui.rect(W - 11., y, 5., h, 2.5, 0xc7cad4);
        }
        ui.unclip();
    }

    fn event(&mut self, e: Event<'_>) -> bool {
        if matches!(
            e,
            Event::Down(..) | Event::Key { .. } | Event::Text(..) | Event::Blur
        ) {
            self.glide.stop()
        }
        match e {
            Event::Down(x, y) => return self.down(x, y, false),
            Event::Double(x, y) => return self.down(x, y, true),
            Event::Move(x, y) => return self.drag_to(x, y),
            Event::Up(x, y) => {
                let changed = self.drag_to(x, y);
                self.drag = None;
                return changed;
            }
            Event::Wheel(_, _, dy) => {
                self.scroll = self.glide.wheel(self.scroll, dy, self.limit);
                self.reveal = false;
            }
            Event::Shift(on) => {
                self.shift = on;
                return false;
            }
            Event::Key { key, ctrl, shift } => return self.key(key, ctrl, shift),
            Event::Text(text) if !text.is_empty() => self.insert(text),
            Event::Cut if self.state.anchor != self.state.focus => self.insert(""),
            Event::Cancel => {
                self.drag = None;
                return false;
            }
            Event::Blur => {
                self.focused = false;
                self.drag = None;
                self.shift = false;
                self.grouped = false;
            }
            _ => return false,
        }
        true
    }

    fn caret(&self) -> Option<[f32; 3]> {
        if !self.focused {
            return None;
        }
        let p = self.state.focus;
        let row = &self.rows[self.row_index(p, self.upstream)?];
        let h = row.size + 6.;
        Some([row.x(p.1), row.top - self.scroll + (row.height - h) / 2., h])
    }

    fn selection(&self) -> String {
        self.state.selected()
    }

    fn inspect(&self) -> Value {
        let blocks = self
            .state
            .blocks
            .iter()
            .enumerate()
            .map(|(i, b)| {
                let row = self.row_index((i, 0), false).map(|id| &self.rows[id]);
                json!({"kind":b.kind,"text":b.text,"done":b.done,
                "x":row.map(|r|r.stops[0].1),"y":row.map(|r|r.top-self.scroll+r.height/2.)})
            })
            .collect::<Vec<_>>();
        json!({"blocks":blocks,"text":self.state.blocks.iter().map(|b|b.text.as_str()).collect::<Vec<_>>().join("\n"),
            "selection":self.selection(),"caret":self.caret(),"anchor":self.state.anchor,"focus":self.state.focus,
            "bold":self.marked(BOLD),"italic":self.marked(ITALIC),"highlight":self.marked(HIGHLIGHT),
            "scroll":self.scroll,"undo":self.undo.len(),"redo":self.redo.len(),
            "checked":self.state.blocks.iter().filter(|b|b.done).count()})
    }

    fn save(&self) -> Value {
        json!({"blocks":self.state.blocks.iter().map(Arc::as_ref).collect::<Vec<_>>()})
    }

    fn load(&mut self, mut data: Value) {
        let Some(raw) = data.get_mut("blocks") else {
            return;
        };
        let Some(1..=MAX_BLOCKS) = raw.as_array().map(Vec::len) else {
            return;
        };
        let Ok(blocks) = serde_json::from_value::<Vec<Block>>(raw.take()) else {
            return;
        };
        if blocks.iter().map(|b| b.text.len()).sum::<usize>() <= MAX_BYTES
            && blocks.iter().all(Block::valid)
        {
            *self = Self::from_blocks(blocks);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layout(doc: &mut Document) {
        doc.reflow(|_, size| size);
        doc.follow();
    }

    #[test]
    fn mouse_formatting_and_history_round_trip() {
        let mut d = Document::default();
        layout(&mut d);
        d.event(Event::Down(LEFT, 296.));
        d.event(Event::Move(LEFT + 68., 296.));
        d.event(Event::Up(LEFT + 68., 296.));
        assert_eq!(d.selection(), "这次去东");
        for x in [904., 942., 988.] {
            d.event(Event::Down(x, 32.));
        }
        let end = d.selection().len();
        assert!(d.state.blocks[1].marks[..end].iter().all(|m| *m == 7));
        assert_eq!(d.state.blocks[1].marks[end], 0);
        let saved = d.save();
        d.key("z", true, false);
        assert!(!d.marked(HIGHLIGHT));
        d.key("z", true, true);
        assert_eq!(d.save(), saved);
        let mut restored = Document::default();
        restored.load(saved.clone());
        assert_eq!(restored.save(), saved);
        let mut broken = saved.clone();
        broken["blocks"][1]["marks"][1] = json!(128);
        restored.load(broken);
        restored.load(json!({"blocks":[]}));
        assert_eq!(restored.save(), saved);
    }

    #[test]
    fn split_merge_cut_and_paste_keep_styled_suffix() {
        let mut d = Document::from_blocks(vec![Block::new(Kind::Bullet, "春夏秋冬")]);
        d.place((0, 6), false, false);
        d.place((0, 12), true, false);
        d.format(BOLD);
        d.place((0, 6), false, false);
        let saved = d.save();
        d.enter();
        assert_eq!(d.state.blocks[1].kind, Kind::Bullet);
        assert_eq!(d.state.blocks[1].text, "秋冬");
        d.erase(false);
        assert_eq!(d.save(), saved);
        d.place((0, 3), false, false);
        d.event(Event::Text("雨\r\n雪\n"));
        assert_eq!(d.state.focus, (2, 0));
        assert_eq!(d.state.blocks[2].text, "夏秋冬");
        d.place((0, 3), true, false);
        assert_eq!(d.selection(), "雨\n雪\n");
        d.event(Event::Cut);
        assert_eq!(d.save(), saved);
        d.history(false);
        assert_eq!(d.selection(), "雨\n雪\n");
        d.insert("风");
        assert_eq!(d.state.blocks[0].text, "春风夏秋冬");
        assert_eq!(d.state.blocks[0].marks[9], BOLD);
        assert!(d.redo.is_empty());
    }

    #[test]
    fn movement_and_deletion_follow_extended_graphemes() {
        let mut d = Document::from_blocks(vec![Block::new(Kind::Paragraph, "")]);
        d.insert("A");
        d.format(ITALIC);
        d.insert("\u{301}");
        d.insert("👩‍💻海");
        assert!(d.state.blocks[0].valid());
        d.key("ArrowLeft", false, false);
        d.key("ArrowLeft", false, true);
        assert_eq!(d.selection(), "👩‍💻");
        d.erase(true);
        d.erase(false);
        assert_eq!(d.state.blocks[0].text, "海");
        d.erase(false);
        d.erase(true);
        assert!(d.state.blocks[0].text.is_empty());
    }

    #[test]
    fn wrapped_caret_todo_scroll_and_undo() {
        let mut d = Document::default();
        layout(&mut d);
        d.event(Event::Down(314., 633.));
        assert!(d.state.blocks[8].done);
        d.history(false);
        assert!(!d.state.blocks[8].done);
        d.key("a", true, false);
        d.insert(&"岛".repeat(1000));
        layout(&mut d);
        assert!(d.scroll > 0.);
        let [_, y, h] = d.caret().unwrap();
        assert!(y > TOP && y + h < H);
        d.key("Home", true, false);
        d.follow();
        assert_eq!(d.state.focus, (0, 0));
        d.key("End", false, false);
        let edge = d.caret().unwrap();
        assert!(edge[0] > RIGHT - 36.);
        d.key("ArrowDown", false, false);
        assert!(d.caret().unwrap()[1] > edge[1]);
        d.key("Home", false, true);
        assert!(!d.selection().is_empty());
        d.event(Event::Blur);
        assert!(d.caret().is_none());
    }
}
