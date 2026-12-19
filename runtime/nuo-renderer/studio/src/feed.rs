//! A local timeline. Only ids and offsets are indexed. Body text, portraits
//! and illustrations are generated for the visible slice of that index.
use crate::{ACCENT, Event, H, INK, LINE, MUTED, Page, Ui, W};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use unicode_segmentation::UnicodeSegmentation;

const SEEDS: usize = 10_000;
const TOP: f32 = 145.;
const END: f32 = 718.;
const THREAD_END: f32 = 565.;
const WHITE: u32 = 0xffffff;
const WASH: u32 = 0xf3f4f8;
const MINT: u32 = 0xe5f1ff;
const RED: u32 = 0xf32d56;
const PEOPLE: [(&str, &str); 9] = [
    ("夏天有风", "xiafeng"),
    ("阿禾", "he_studio"),
    ("陆遥", "luy"),
    ("橘子汽水", "oranges"),
    ("田页", "tianye"),
    ("小麦", "mugi"),
    ("南岸", "nanan"),
    ("乔木", "wood"),
    ("海盐面包", "local"),
];
const ME: usize = PEOPLE.len() - 1;
const TOPICS: [&str; 4] = ["海边散步", "街角见闻", "我的工作台", "今日食堂"];
const FILTERS: [&str; 5] = ["新鲜动态", "关注中", "我的发布", "喜欢", "收藏"];
const FEATURED: [usize; 4] = [0, 1, 3, 6];

// Each topic has interchangeable location notes and observations. Avoid
// retaining ten thousand Strings in the model or in the save file.
const OPENINGS: [[&str; 6]; 4] = [
    [
        "错过了六点的渡轮。",
        "沿着旧码头往北走了二十分钟。",
        "今天背着一盒水彩去了港口。",
        "在岛上借了一辆叮当响的单车。",
        "咸味的风把本子吹翻了三次。",
        "赶在潮水涨起来前抵达了防波堤。",
    ],
    [
        "巷口的书店换了一块手写招牌。",
        "在车站旁边躲了一场阵雨。",
        "拐进了一条地图上没标的小路。",
        "今天提前两站下了车。",
        "散步时跟着一只橘猫过了桥。",
        "背着相机去逛周日市集。",
    ],
    [
        "把桌子转了九十度，刚好能看见一棵树。",
        "终于收好了散落一桌的纸样。",
        "给画室搬来一盏旧台灯。",
        "给自己留了个不用开会的下午。",
        "在旧纸袋背面试了几种颜色。",
        "关掉手机，开始本周的速写练习。",
    ],
    [
        "早市最后一把罗勒被我买到了。",
        "把厨房的窗户推开，风正好。",
        "朋友来家里小坐，临时加了一双筷子。",
        "今天只买了刚好够一顿饭的菜。",
        "从外婆家带回一罐腌柠檬。",
        "菜谱翻了半天，最后还是随手做了。",
    ],
];
const NOTES: [[&str; 6]; 4] = [
    [
        "下一班还要等四十分钟，刚好够我把这座灯塔画完。",
        "岛上有两种钟，一种是船笛，另一种是潮水。",
        "灯塔旁的白房子很小，在画里只用了一笔。",
        "往回走的时候，鞋里已经藏了一小片沙滩。",
        "买了张明信片，画的就是眼前这片水面。",
        "听见汽笛才抬头，船已经开出去好远。",
    ],
    [
        "门口的猫有自己的名牌，职务是“店长助理”。",
        "修鞋摊旁的收音机，刚好放到我会唱的那一句。",
        "有人把落花扫成了一颗很圆的心。",
        "遇到一家只卖一种面包的小店，门口排了七个人。",
        "一扇窗里探出了两只一模一样的狗头。",
        "卖花的人把最后三朵洋桔梗送给了等车的小朋友。",
    ],
    [
        "新一页先画个歪歪扭扭的圆，下笔就没那么难了。",
        "试着用两种颜色画完一整页，意外地很自由。",
        "笔筒里翻出一张旧车票，拿来当书签正合适。",
        "画了一下午，最满意的是调色盘边的那抹绿色。",
        "重新削了六支铅笔，闻起来像刚开学。",
        "旧笔记里有个没做完的小点子，今天接着画。",
    ],
    [
        "烤面包的边角别扔，切成小丁做汤里的脆面包。",
        "出锅前刨一点柠檬皮，厨房一下子就亮了。",
        "煎蛋只撒海盐和黑胡椒，边缘要焦一点。",
        "番茄在锅里慢慢变软的时候最香。",
        "白盘子里装一点绿色的菜，眼睛就先吃饱了。",
        "端上桌的那一刻才想起，米饭还没按开始。",
    ],
];
const RESPONSES: [&str; 4] = [
    "喜欢这片海的颜色。下次去码头我也带上速写本。",
    "这就是我不舍得戴耳机散步的原因。",
    "看完也想把那本一直舍不得用的本子翻开了。",
    "记下了，周末就试试！",
];

fn topic(id: usize) -> usize {
    id % TOPICS.len()
}
fn author(id: usize) -> usize {
    if id >= SEEDS {
        ME
    } else {
        (id + id / 4 * 3) % ME
    }
}
fn has_art(id: usize) -> bool {
    id < SEEDS && topic(id) == 0
}
fn height(id: usize) -> f32 {
    if has_art(id) { 350. } else { 148. }
}
fn ago(id: usize) -> String {
    if id >= SEEDS {
        return "本地发布".into();
    }
    let minutes = 6 + id * 13;
    if minutes < 60 {
        format!("{minutes} 分钟前")
    } else if minutes < 1440 {
        format!("{} 小时前", minutes / 60)
    } else {
        format!("{} 天前", minutes / 1440)
    }
}
fn seed_body(id: usize) -> String {
    let k = topic(id);
    let n = id / 4;
    let a = OPENINGS[k][n % 6];
    let b = NOTES[k][(n * 5 + n / 6) % 6];
    format!("{a}\n{b}")
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Library {
    posts: Vec<String>,
    replies: BTreeMap<usize, Vec<String>>,
    liked: BTreeSet<usize>,
    saved: BTreeSet<usize>,
    following: BTreeSet<usize>,
}
impl Library {
    fn valid(&self) -> bool {
        let max = SEEDS + self.posts.len();
        let valid =
            |s: &str, n| !s.trim().is_empty() && s.len() <= 4096 && s.graphemes(true).count() <= n;
        self.posts.iter().all(|s| valid(s, 240))
            && self
                .replies
                .iter()
                .all(|(&k, v)| k < max && v.iter().all(|s| valid(s, 100)))
            && self.liked.iter().chain(&self.saved).all(|&k| k < max)
            && self.following.iter().all(|&k| k < ME)
    }
    fn body(&self, id: usize) -> String {
        if id < SEEDS {
            seed_body(id)
        } else {
            self.posts[id - SEEDS].clone()
        }
    }
    fn replies(&self, id: usize) -> &[String] {
        self.replies.get(&id).map_or(&[], Vec::as_slice)
    }
    fn reply_count(&self, id: usize) -> usize {
        self.replies(id).len() + usize::from(id < SEEDS)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum View {
    Timeline,
    Write,
    Thread(usize),
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Action {
    Filter(usize),
    Topic(usize),
    Follow(usize),
    Compose,
    Back,
    Send,
    Like(usize),
    Save(usize),
    Open(usize),
    Reverse,
    Home,
    End,
}
#[derive(Clone, Copy)]
enum Drag {
    Thumb(f32),
    Select,
    Sheet(f32),
}
#[derive(Clone, Copy)]
struct Row {
    id: usize,
    top: f32,
}

pub struct Feed {
    sheet_y: f32,
    draft: Option<Editor>,
    glide: crate::motion::Glide,
    data: Library,
    view: View,
    filter: usize, // 0..5 navigation, 5..9 topics
    reversed: bool,
    rows: Vec<Row>,
    list_height: f32,
    scroll: f32,
    thread_scroll: f32,
    thread_height: f32,
    post_height: f32,
    editor: Editor,
    pressed: Option<Action>,
    drag: Option<Drag>,
    hover: Option<Action>,
    shift: bool,
}

impl Default for Feed {
    fn default() -> Self {
        let mut feed = Self {
            sheet_y: 0.,
            draft: None,
            glide: Default::default(),
            data: Library::default(),
            view: View::Timeline,
            filter: 0,
            reversed: false,
            rows: Vec::new(),
            list_height: 0.,
            scroll: 0.,
            thread_scroll: 0.,
            thread_height: 0.,
            post_height: 0.,
            editor: Editor::default(),
            pressed: None,
            drag: None,
            hover: None,
            shift: false,
        };
        feed.rebuild();
        feed
    }
}

impl Feed {
    fn hit(&self, x: f32, y: f32) -> Option<Action> {
        if self.view == View::Write && !(231.0..822.).contains(&x) {
            return None;
        }
        if y < 64. {
            return ((977.0..1116.).contains(&x) && (11.0..53.).contains(&y))
                .then_some(Action::Compose);
        }
        if (21.0..208.).contains(&x) {
            for i in 0..5 {
                if (y - (188. + 51. * i as f32)).abs() < 22. {
                    return Some(Action::Filter(i));
                }
            }
            if (y - 498.).abs() <= 18. {
                if (x - 139.).abs() < 18. {
                    return Some(Action::Home);
                }
                if (x - 179.).abs() < 18. {
                    return Some(Action::End);
                }
            }
        }
        if (865.0..1108.).contains(&x) {
            for (i, &id) in FEATURED.iter().enumerate() {
                if (y - (168. + 46. * i as f32)).abs() < 21. {
                    return Some(Action::Topic(i));
                }
                if x >= 1021. && (y - (448. + 58. * i as f32)).abs() < 20. {
                    return Some(Action::Follow(id));
                }
            }
        }
        if !(231.0..822.).contains(&x) {
            return None;
        }
        if (86.0..TOP).contains(&y) {
            return match self.view {
                View::Timeline if x >= 685. => Some(Action::Reverse),
                View::Thread(_) | View::Write if x < 350. => Some(Action::Back),
                _ => None,
            };
        }
        if y < TOP {
            return None;
        }
        let (id, cy, h) = match self.view {
            View::Write => {
                return ((693.0..810.).contains(&x) && (y - 556.).abs() < 22.)
                    .then_some(Action::Send);
            }
            View::Thread(_) if y >= THREAD_END => {
                return ((693.0..810.).contains(&x) && (y - 675.).abs() < 22.)
                    .then_some(Action::Send);
            }
            View::Thread(id) => (id, y - TOP + self.thread_scroll, self.post_height),
            View::Timeline if y < END => {
                let pos = y - TOP + self.scroll;
                let row = self
                    .visible()
                    .iter()
                    .find(|r| r.top <= pos && pos < r.top + height(r.id))?;
                (row.id, pos - row.top, height(row.id))
            }
            _ => return None,
        };
        if cy >= h {
            return None;
        }
        if (cy - (h - 28.)).abs() <= 21. {
            if (294.0..385.).contains(&x) {
                return Some(Action::Like(id));
            }
            if x >= 706. {
                return Some(Action::Save(id));
            }
        }
        if self.view != View::Timeline {
            return None;
        }
        if id < SEEDS && x >= 697. && (cy - 30.).abs() < 16. {
            return Some(Action::Topic(topic(id)));
        }
        Some(Action::Open(id))
    }
    fn editor_hit(&self, x: f32, y: f32) -> bool {
        (254.0..810.).contains(&x)
            && match self.view {
                View::Write => (233.0..509.).contains(&y),
                View::Thread(_) => (574.0..633.).contains(&y),
                _ => false,
            }
    }
    fn change_limit(&self) -> usize {
        if self.view == View::Write { 240 } else { 100 }
    }
    fn move_pointer(&mut self, x: f32, y: f32) -> bool {
        match self.drag {
            Some(Drag::Sheet(origin)) => {
                self.sheet_y = (y - origin).clamp(0., 500.);
                true
            }
            Some(Drag::Thumb(grab)) => {
                if let Some((_, _, travel)) = self.bar() {
                    self.set_scroll((y - TOP - grab) / travel * self.limit())
                }
                true
            }
            Some(Drag::Select) => {
                let p = self.editor.nearest(x, y);
                self.editor.place(p, true);
                true
            }
            None => {
                let old = self.hover;
                self.hover = self.hit(x, y);
                old != self.hover
            }
        }
    }
    fn down(&mut self, x: f32, y: f32) {
        self.pressed = None;
        self.drag = None;
        if self.view == View::Write
            && (364. ..704.).contains(&x)
            && (84. ..143.).contains(&(y - self.sheet_y))
        {
            self.drag = Some(Drag::Sheet(y - self.sheet_y));
            return;
        }
        if self.editor_hit(x, y) {
            let p = self.editor.nearest(x, y);
            self.editor.place(p, self.shift);
            self.drag = Some(Drag::Select);
        } else if let Some((bar, h, travel)) = self.bar()
            && (821.0..836.).contains(&x)
            && (TOP..TOP + h + travel).contains(&y)
        {
            let grab = if (bar..bar + h).contains(&y) {
                y - bar
            } else {
                h / 2.
            };
            self.drag = Some(Drag::Thumb(grab));
            self.move_pointer(x, y);
        } else {
            self.pressed = self.hit(x, y)
        }
    }
    fn key(&mut self, key: &str, ctrl: bool, shift: bool) -> bool {
        if self.view != View::Timeline {
            match key {
                "Escape" => self.act(Action::Back),
                "Enter" if !shift => self.act(Action::Send),
                "PageUp" => self.set_scroll(self.offset() - 330.),
                "PageDown" => self.set_scroll(self.offset() + 330.),
                _ => return self.editor.key(key, ctrl, shift, self.change_limit()),
            }
        } else {
            match key {
                "Home" => self.act(Action::Home),
                "End" => self.act(Action::End),
                "ArrowUp" => self.set_scroll(self.scroll - 56.),
                "ArrowDown" => self.set_scroll(self.scroll + 56.),
                "PageUp" => self.set_scroll(self.scroll - 490.),
                "PageDown" | " " => self.set_scroll(self.scroll + 490.),
                "n" | "N" if !ctrl => self.act(Action::Compose),
                _ => return false,
            }
        }
        true
    }
}

impl Page for Feed {
    fn advance(&mut self, dt: f32) -> bool {
        if let Some((next, busy)) = self.glide.tick(dt) {
            self.set_scroll(next);
            return busy;
        }
        false
    }
    fn draw(&mut self, ui: &mut Ui) {
        self.sides(ui);
        if matches!(self.drag, Some(Drag::Sheet(_))) {
            ui.motion.follow(8011, 1. - self.sheet_y / 660.);
        }
        let sheet = ui
            .motion
            .spring(8011, if self.view == View::Write { 1. } else { 0. })
            .clamp(0., 1.);
        self.sheet_y = (1. - sheet) * 660.;
        if self.view == View::Write {
            // Keep the timeline visible beneath the local composer.
            ui.panel([230., 85., 606., 635.], 24.);
            ui.clip(231., 93., 596., 614.);
            for row in self.visible() {
                self.draw_post(ui, row.id, TOP + row.top - self.scroll, false);
            }
            ui.unclip();
            ui.motion.block_underlay();
        } else {
            self.center(ui);
        }
        if sheet > 0.001 {
            ui.layer([0., 64., W, H - 64.], 0., 0x15203a, 0.23 * sheet);
            let at = ui.mark();
            ui.shadow([229., 84., 608., 529.], 28., 32., 0.24);
            ui.gradient([229., 84., 608., 529.], 28., WHITE, 0xfbfaff);
            let (over, down) = ui.feedback(8032, [364., 84. + self.sheet_y, 340., 59.]);
            let width = 40. + over * 10. + down * 7.;
            ui.rect(
                533. - width / 2.,
                94.,
                width,
                5.,
                2.5,
                crate::controls::blend(0xd1d3da, 0x686872, over),
            );
            ui.center(532., 119., 17., INK, "新动态");
            let (over, down) = ui.feedback(8031, [248., 97., 88., 41.]);
            ui.layer(
                [248., 98., 70., 39.],
                19.,
                ACCENT,
                0.08 * over + 0.13 * down,
            );
            ui.center(282., 118., 15., ACCENT, "取消");
            ui.line(249., 144., 816., 144., 1., LINE);
            avatar(ui, ME, 278., 191., 22.);
            ui.styled(315., 183., 16., INK, PEOPLE[ME].0, true, false);
            ui.text(315., 205., 13., MUTED, "仅保存在当前设备");
            self.editor.draw(ui, false);
            ui.shift_since(at, 0., self.sheet_y);
        }
    }
    fn event(&mut self, e: Event<'_>) -> bool {
        if matches!(
            e,
            Event::Down(..) | Event::Key { .. } | Event::Text(..) | Event::Blur
        ) {
            self.glide.stop()
        }
        match e {
            Event::Down(x, y) => self.down(x, y),
            Event::Move(x, y) => return self.move_pointer(x, y),
            Event::Up(x, y) => {
                if let Some(Drag::Sheet(origin)) = self.drag
                    && y - origin >= 125.
                {
                    self.draft = Some(std::mem::take(&mut self.editor));
                    self.act(Action::Back);
                }
                if let Some(action) = self.pressed.take()
                    && self.hit(x, y) == Some(action)
                {
                    self.act(action);
                }
                self.drag = None;
            }
            Event::Double(x, y) if self.editor_hit(x, y) => {
                self.editor.anchor = 0;
                self.editor.cursor = self.editor.text.len();
            }
            Event::Wheel(_, _, d) => {
                self.pressed = None;
                self.hover = None;
                let dest = self.glide.wheel(self.offset(), d, self.limit());
                self.set_scroll(dest);
            }
            Event::Key { key, ctrl, shift } => return self.key(key, ctrl, shift),
            Event::Text(s) if self.view != View::Timeline => {
                self.editor.replace(s, self.change_limit())
            }
            Event::Cut if !self.editor.range().is_empty() => {
                self.editor.replace("", self.change_limit())
            }
            Event::Shift(on) => {
                self.shift = on;
                return false;
            }
            Event::Cancel | Event::Blur => {
                self.pressed = None;
                self.drag = None;
                self.hover = None;
                self.shift = false
            }
            _ => return false,
        }
        true
    }
    fn caret(&self) -> Option<[f32; 3]> {
        if self.view == View::Timeline {
            return None;
        }
        self.editor.caret().or(Some([
            267.,
            if self.view == View::Write { 239. } else { 579. },
            24.,
        ]))
    }
    fn selection(&self) -> String {
        self.editor.text[self.editor.range()].to_owned()
    }
    fn inspect(&self) -> Value {
        let visible = self.visible();
        json!({
            "total":SEEDS+self.data.posts.len(),"count":self.rows.len(),"visible":visible.len(),
            "first":visible.first().map(|r|r.id),"scroll":self.offset(),"filter":self.filter,
            "view":match self.view{View::Timeline=>"feed",View::Write=>"compose",View::Thread(_)=>"thread"},
            "thread":if let View::Thread(id)=self.view{Some(id)}else{None},
            "posts":self.data.posts.len(),"latest":self.data.posts.last(),"draft":self.editor.text,
            "liked":self.data.liked.len(),"saved":self.data.saved.len(),"following":self.data.following.len(),
            "replies":self.data.replies.values().map(Vec::len).sum::<usize>(),
            "reply":if let View::Thread(id)=self.view{self.data.replies(id).last()}else{None},
        })
    }
    fn save(&self) -> Value {
        json!(&self.data)
    }
    fn load(&mut self, v: Value) {
        if let Ok(data) = serde_json::from_value::<Library>(v)
            && data.valid()
        {
            self.data = data;
            self.select(0);
        }
    }
}

fn toggle(set: &mut BTreeSet<usize>, id: usize) {
    if !set.remove(&id) {
        set.insert(id);
    }
}

// All editor offsets are UTF-8 byte positions at grapheme boundaries.
#[derive(Default)]
struct Editor {
    text: String,
    anchor: usize,
    cursor: usize,
    points: Vec<(usize, f32, f32)>,
    first_line: usize,
}
impl Editor {
    fn range(&self) -> std::ops::Range<usize> {
        self.anchor.min(self.cursor)..self.anchor.max(self.cursor)
    }
    fn place(&mut self, p: usize, extend: bool) {
        self.cursor = p;
        if !extend {
            self.anchor = p
        }
    }
    fn replace(&mut self, s: &str, limit: usize) {
        let range = self.range();
        let room = limit.saturating_sub(
            self.text.graphemes(true).count() - self.text[range.clone()].graphemes(true).count(),
        );
        let size = self.text.len() - range.len();
        let mut input = String::new();
        let normalized = s.replace("\r\n", "\n").replace('\r', "\n");
        for cluster in normalized
            .graphemes(true)
            .filter(|g| *g == "\n" || !g.chars().any(char::is_control))
            .take(room)
        {
            if size + input.len() + cluster.len() > 4096 {
                break;
            }
            input.push_str(cluster);
        }
        let end = range.start + input.len();
        self.text.replace_range(range, &input);
        // Inserting a joiner can merge the old suffix into the last cluster.
        let p = self
            .text
            .grapheme_indices(true)
            .find(|(i, _)| *i >= end)
            .map_or(self.text.len(), |(i, _)| i);
        self.place(p, false);
        self.points.clear();
    }
    fn nearest(&self, x: f32, y: f32) -> usize {
        let distance = |&(_, px, py): &(usize, f32, f32)| {
            let rows = ((py + 12. - y) / 24.).round().abs();
            rows * 10000. + (px - x).abs()
        };
        self.points
            .iter()
            .min_by(|a, b| distance(a).total_cmp(&distance(b)))
            .map_or(self.cursor, |p| p.0)
    }
    fn key(&mut self, key: &str, ctrl: bool, shift: bool, limit: usize) -> bool {
        let range = self.range();
        let prev = self.text[..self.cursor]
            .grapheme_indices(true)
            .next_back()
            .map_or(0, |(i, _)| i);
        let next = self.cursor
            + self.text[self.cursor..]
                .graphemes(true)
                .next()
                .map_or(0, str::len);
        match key {
            "a" | "A" if ctrl => {
                self.anchor = 0;
                self.cursor = self.text.len()
            }
            "ArrowLeft" => self.place(
                if ctrl {
                    0
                } else if !shift && !range.is_empty() {
                    range.start
                } else {
                    prev
                },
                shift,
            ),
            "ArrowRight" => self.place(
                if ctrl {
                    self.text.len()
                } else if !shift && !range.is_empty() {
                    range.end
                } else {
                    next
                },
                shift,
            ),
            "Backspace" | "Delete" => {
                if range.is_empty() {
                    self.anchor = if key == "Backspace" { prev } else { next }
                }
                self.replace("", limit);
            }
            "Enter" if shift => self.replace("\n", limit),
            "Home" | "End" | "ArrowUp" | "ArrowDown" => {
                if let Some(&(_, x, y)) = self.points.iter().find(|p| p.0 == self.cursor) {
                    let p = match key {
                        "Home" if ctrl => 0,
                        "End" if ctrl => self.text.len(),
                        "Home" => self.nearest(0., y + 12.),
                        "End" => self.nearest(W, y + 12.),
                        "ArrowUp" => self.nearest(x, y - 12.),
                        _ => self.nearest(x, y + 36.),
                    };
                    self.place(p, shift);
                }
            }
            _ => return false,
        }
        true
    }
    fn caret(&self) -> Option<[f32; 3]> {
        self.points
            .iter()
            .find(|p| p.0 == self.cursor)
            .map(|&(_, x, y)| [x, y, 24.])
    }
    fn draw(&mut self, ui: &mut Ui, reply: bool) {
        let (top, rows, limit, hint) = if reply {
            (579., 2, 100, "写下你的回复…")
        } else {
            (239., 11, 240, "分享今天遇到的小事…")
        };
        let (x, w) = (267., 531.);
        let h = 24. * rows as f32;
        ui.rect(x - 12., top - 5., w + 24., h + 10., 11., 0xf6f8fc);
        ui.stroke(x - 12., top - 5., w + 24., h + 10., 11., 1.4, 0x7cb1ff);
        let lines = wrap(ui, &self.text, 16., w);
        let active = lines
            .partition_point(|r| r.start <= self.cursor)
            .saturating_sub(1);
        self.first_line = self
            .first_line
            .min(active)
            .max((active + 1).saturating_sub(rows));
        self.points.clear();
        let selection = self.range();
        for (n, line) in lines.iter().enumerate() {
            let y = top + (n as f32 - self.first_line as f32) * 24.;
            let mut px = x;
            let visible = y >= top && y < top + h;
            for (off, g) in self.text[line.clone()].grapheme_indices(true) {
                let index = line.start + off;
                self.points.push((index, px, y));
                let width = ui.measure(g, 16.);
                if visible && selection.contains(&index) {
                    ui.rect(px, y + 1., width, 22., 0., 0xc0ddff)
                }
                px += width;
            }
            if lines.get(n + 1).is_none_or(|next| next.start > line.end) {
                self.points.push((line.end, px, y))
            }
            if visible {
                ui.text(x, y + 12., 16., INK, &self.text[line.clone()]);
            }
        }
        if self.text.is_empty() {
            ui.text(x, top + 12., 16., 0x839690, hint);
        }
        if selection.is_empty()
            && let Some([cx, cy, _]) = self.caret()
        {
            ui.rect(cx, cy + 2., 1.8, 20., 0., ACCENT)
        }
        let by = if reply { 675. } else { 556. };
        ui.text(256., by, 13., MUTED, "回车发送   ·   Shift + 回车换行");
        ui.text(
            605.,
            by,
            13.,
            MUTED,
            &format!("{} / {limit}", self.text.graphemes(true).count()),
        );
        let live = !self.text.trim().is_empty();
        ui.capsule(8401, [693., by - 20., 115., 40.], true, live);
        ui.center(
            750.,
            by,
            15.,
            if live { WHITE } else { MUTED },
            if reply {
                "发送回复"
            } else {
                "发布动态"
            },
        );
    }
}

fn wrap(ui: &mut Ui, text: &str, size: f32, width: f32) -> Vec<std::ops::Range<usize>> {
    let mut lines = Vec::new();
    let mut start = 0;
    let mut used = 0.;
    for (i, g) in text.grapheme_indices(true) {
        if g == "\n" {
            lines.push(start..i);
            start = i + 1;
            used = 0.;
            continue;
        }
        let advance = ui.measure(g, size);
        if i > start && used + advance > width {
            lines.push(start..i);
            start = i;
            used = 0.
        }
        used += advance;
    }
    lines.push(start..text.len());
    lines
}

impl Feed {
    fn rebuild(&mut self) {
        let total = SEEDS + self.data.posts.len();
        self.rows.clear();
        self.list_height = 0.;
        for pos in 0..total {
            let p = if self.reversed { total - 1 - pos } else { pos };
            let id = if p < self.data.posts.len() {
                total - 1 - p
            } else {
                p - self.data.posts.len()
            };
            let include = match self.filter {
                0 => true,
                1 => self.data.following.contains(&author(id)),
                2 => id >= SEEDS,
                3 => self.data.liked.contains(&id),
                4 => self.data.saved.contains(&id),
                n => id < SEEDS && topic(id) == n - 5,
            };
            if include {
                self.rows.push(Row {
                    id,
                    top: self.list_height,
                });
                self.list_height += height(id);
            }
        }
        self.scroll = self.scroll.min(self.max_list_scroll());
    }
    fn max_list_scroll(&self) -> f32 {
        (self.list_height - (END - TOP)).max(0.)
    }
    fn visible(&self) -> &[Row] {
        let first = self
            .rows
            .partition_point(|r| r.top + height(r.id) <= self.scroll);
        let last = self
            .rows
            .partition_point(|r| r.top < self.scroll + END - TOP);
        &self.rows[first..last]
    }
    fn offset(&self) -> f32 {
        if matches!(self.view, View::Thread(_)) {
            self.thread_scroll
        } else {
            self.scroll
        }
    }
    fn limit(&self) -> f32 {
        match self.view {
            View::Thread(_) => (self.thread_height - (THREAD_END - TOP)).max(0.),
            View::Timeline => self.max_list_scroll(),
            View::Write => 0.,
        }
    }
    fn set_scroll(&mut self, y: f32) {
        let y = y.clamp(0., self.limit());
        if self.view == View::Timeline {
            self.scroll = y
        } else if matches!(self.view, View::Thread(_)) {
            self.thread_scroll = y
        }
    }
    fn bar(&self) -> Option<(f32, f32, f32)> {
        let max = self.limit();
        if max == 0. {
            return None;
        }
        let h = if self.view == View::Timeline {
            END - TOP
        } else {
            THREAD_END - TOP
        };
        let size = (h * h / (max + h)).max(35.);
        Some((TOP + self.offset() / max * (h - size), size, h - size))
    }
    fn select(&mut self, filter: usize) {
        self.filter = filter;
        self.view = View::Timeline;
        self.scroll = 0.;
        self.reversed = false;
        self.editor = Editor::default();
        self.rebuild();
    }
    fn act(&mut self, a: Action) {
        self.hover = None;
        match a {
            Action::Filter(n) => self.select(n),
            Action::Topic(n) => self.select(if self.filter == 5 + n { 0 } else { 5 + n }),
            Action::Follow(n) => {
                toggle(&mut self.data.following, n);
                if self.filter == 1 {
                    self.rebuild()
                }
            }
            Action::Compose => {
                if self.view != View::Write {
                    self.view = View::Write;
                    self.editor = self.draft.take().unwrap_or_default();
                }
            }
            Action::Open(id) => {
                self.view = View::Thread(id);
                self.thread_scroll = 0.;
                self.thread_height = 0.;
                self.post_height = height(id);
                self.editor = Editor::default();
            }
            Action::Back => {
                self.view = View::Timeline;
                self.editor = Editor::default();
            }
            Action::Like(id) => {
                toggle(&mut self.data.liked, id);
                if self.filter == 3 {
                    self.rebuild()
                }
            }
            Action::Save(id) => {
                toggle(&mut self.data.saved, id);
                if self.filter == 4 {
                    self.rebuild()
                }
            }
            Action::Send => {
                let body = self.editor.text.trim().to_owned();
                if body.is_empty() {
                    return;
                }
                match self.view {
                    View::Write => {
                        self.data.posts.push(body);
                        self.select(0);
                    }
                    View::Thread(id) => {
                        self.data.replies.entry(id).or_default().push(body);
                        self.editor = Editor::default();
                        self.thread_scroll = self.post_height;
                    }
                    _ => {}
                }
            }
            Action::Reverse => {
                self.reversed = !self.reversed;
                self.scroll = 0.;
                self.rebuild()
            }
            Action::Home => self.set_scroll(0.),
            Action::End => self.set_scroll(self.limit()),
        }
    }
}

fn avatar(ui: &mut Ui, id: usize, x: f32, y: f32, r: f32) {
    let base = [
        0xf8bb8c, 0xa6dcd0, 0xa9c6ee, 0xf6d687, 0xd3c1e6, 0xa9d19d, 0xeab7b8, 0xc4d2b0, 0xf4cd8c,
    ][id];
    let hair = [0x3c353c, 0x855244, 0x2a4657][id % 3];
    let skin = if id % 3 == 0 { 0xffd6ad } else { 0xffe1c4 };
    ui.circle(x, y, r, base);
    ui.circle(x, y - r * 0.15, r * 0.67, hair);
    ui.rect(
        x - 0.56 * r,
        y + 0.43 * r,
        1.12 * r,
        0.41 * r,
        0.22 * r,
        if id % 2 == 0 { ACCENT } else { 0xfef6e6 },
    );
    ui.circle(x, y, r * 0.54, skin);
    for sign in [-1., 1.] {
        ui.circle(x + sign * r * 0.23, y, 1.15, hair);
        ui.circle(x + sign * r * 0.35, y + r * 0.16, 1.6, 0xf4a184);
        if id % 3 == 1 {
            ui.stroke(
                x + sign * r * 0.23 - r * 0.18,
                y - r * 0.13,
                r * 0.36,
                r * 0.30,
                2.8,
                1.,
                hair,
            )
        }
    }
    ui.line(x - 1.8, y + r * 0.28, x + 1.8, y + r * 0.28, 1.1, 0xb16550);
    if id % 2 == 0 {
        ui.circle(x - r * 0.24, y - r * 0.47, r * 0.28, hair);
        ui.circle(x + r * 0.24, y - r * 0.51, r * 0.30, hair);
    } else {
        ui.rect(
            x - r * 0.62,
            y - r * 0.79,
            r * 1.24,
            r * 0.54,
            r * 0.29,
            0xc15c42,
        );
        ui.rect(
            x - r * 0.66,
            y - r * 0.49,
            r * 1.32,
            r * 0.24,
            r * 0.1,
            0xee8364,
        );
    }
}

fn path(ui: &mut Ui, x: f32, y: f32, pts: &[(f32, f32)], w: f32, color: u32) {
    for pair in pts.windows(2) {
        ui.line(
            x + pair[0].0,
            y + pair[0].1,
            x + pair[1].0,
            y + pair[1].1,
            w,
            color,
        )
    }
}

fn icon(ui: &mut Ui, x: f32, y: f32, kind: usize, c: u32) {
    let stroke = |ui: &mut Ui, p: &[(f32, f32)]| path(ui, x, y, p, 1.8, c);
    match kind {
        0 => stroke(
            ui,
            &[
                (-9., -1.),
                (0., -9.),
                (9., -1.),
                (8., 8.),
                (3., 8.),
                (3., 2.),
                (-3., 2.),
                (-3., 8.),
                (-8., 8.),
                (-9., -1.),
            ],
        ),
        1 | 2 => {
            ui.stroke(x - 4., y - 9., 8., 8., 4., 1.8, c);
            ui.stroke(x - 8., y + 2., 16., 7., 4., 1.8, c);
            if kind == 1 {
                ui.line(x + 6., y - 5., x + 12., y - 5., 1.6, c);
                ui.line(x + 9., y - 8., x + 9., y - 2., 1.6, c)
            }
        }
        3 => stroke(
            ui,
            &[
                (0., -4.),
                (-3., -7.),
                (-7., -7.),
                (-9., -4.),
                (-9., 0.),
                (0., 8.),
                (9., 0.),
                (9., -4.),
                (7., -7.),
                (3., -7.),
                (0., -4.),
            ],
        ),
        4 => stroke(
            ui,
            &[
                (-7., 9.),
                (-7., -8.),
                (7., -8.),
                (7., 9.),
                (0., 4.),
                (-7., 9.),
            ],
        ),
        5 => {
            ui.stroke(x - 9., y - 8., 18., 14., 6., 1.7, c);
            stroke(ui, &[(-4., 6.), (-6., 9.), (0., 6.)]);
        }
        _ => stroke(ui, &[(2., -6.), (-4., 0.), (2., 6.)]),
    }
}

fn mix(a: u32, b: u32, t: f32) -> u32 {
    let channel = |k: u32| {
        ((((a >> k) & 255) as f32 * (1. - t) + ((b >> k) & 255) as f32 * t).round() as u32) << k
    };
    channel(16) | channel(8) | channel(0)
}

// Poster of an island at four times of day, built entirely from UI primitives.
fn harbor(ui: &mut Ui, y: f32, id: usize) {
    let x = 304.;
    let (sky, horizon, water, deep, land, sun) = match id / 4 % 4 {
        0 => (0xe39283, 0xffd696, 0x82c8bd, 0x236475, 0x244859, 0xfff4c2),
        1 => (0x70bace, 0xffe8c1, 0x41b5b4, 0x16537b, 0x24475e, 0xfff1ae),
        2 => (0x333d77, 0xd0828e, 0x84749b, 0x23345b, 0x172840, 0xffcfaf),
        _ => (0x264159, 0x6aa6b0, 0x538397, 0x1f384b, 0x182f40, 0xfff7cf),
    };
    ui.clip(x, y, 504., 190.);
    ui.rect(x, y, 504., 190., 14., sky);
    for i in 0..27 {
        ui.rect(
            x,
            y + 13. + i as f32 * 4.,
            504.,
            4.,
            0.,
            mix(sky, horizon, i as f32 / 26.),
        );
    }
    let sx = x + 145. + (id / 4 % 4) as f32 * 30.;
    ui.circle(sx, y + 70., 35., sun);
    for (cx, cy, w) in [
        (23., 40., 70.),
        (231., 67., 84.),
        (307., 25., 47.),
        (99., 82., 66.),
    ] {
        ui.rect(x + cx, y + cy, w, 3., 2., horizon);
        ui.rect(x + cx + w * 0.31, y + cy - 3., w * 0.48, 5., 3., horizon);
    }
    for (dx, dy, r, c) in [
        (-12., 178., 105., 0x92),
        (82., 169., 70., 0x91),
        (212., 172., 68., 0x69),
        (282., 193., 101., 0x77),
        (390., 211., 136., 0x95),
        (485., 200., 112., 0xaa),
    ] {
        ui.clip(x, y + 10., 504., 104.);
        ui.circle(x + dx, y + dy, r, mix(horizon, land, c as f32 / 255.));
        ui.unclip();
    }
    // Cover the lower arcs and preserve rounded bottom corners.
    ui.rect(x, y + 112., 504., 78., 14., deep);
    for i in 0..16 {
        ui.rect(
            x,
            y + 112. + i as f32 * 4.,
            504.,
            4.,
            0.,
            mix(water, deep, i as f32 / 15.),
        );
    }
    for n in 0..65 {
        let a = ((n * 89 + 17) % 458) as f32;
        let b = ((n * 57 + 3) % 67) as f32;
        ui.rect(
            x + 8. + a,
            y + 115. + b,
            6. + (n * 13 % 24) as f32,
            1.2,
            0.6,
            mix(water, deep, 0.43),
        )
    }
    for n in 0..16 {
        let span = (n * 17 % 25) as f32;
        ui.rect(
            sx + span - 25.,
            y + 113. + n as f32 * 3.,
            43. - n as f32 * 1.8,
            1.8,
            0.9,
            mix(sun, water, n as f32 / 18.),
        )
    }
    for (dx, dy, s) in [(218., 37., 1.), (241., 25., 0.75), (253., 46., 0.52)] {
        path(
            ui,
            x + dx,
            y + dy,
            &[
                (-9. * s, -3. * s),
                (-4. * s, -3. * s),
                (0., 0.),
                (3. * s, -4. * s),
                (8. * s, -6. * s),
            ],
            1.8,
            land,
        );
    }
    // Rocky spit, lighthouse and lantern gallery.
    ui.clip(x + 326., y + 78., 178., 61.);
    for (dx, dy, r) in [
        (493., 141., 53.),
        (446., 149., 48.),
        (396., 146., 51.),
        (360., 154., 31.),
    ] {
        ui.circle(x + dx, y + dy, r, land);
    }
    ui.unclip();
    ui.rect(x + 345., y + 138., 159., 3., 1., land);
    let lx = x + 395.;
    ui.rect(lx - 12., y + 46., 24., 56., 2., 0xfff4d9);
    for n in [53., 76.] {
        ui.rect(lx - 12., y + n, 24., 10., 0., 0xe56346);
    }
    ui.rect(lx - 10., y + 31., 20., 15., 1., land);
    ui.rect(lx - 7., y + 33., 14., 10., 0., sun);
    ui.line(lx, y + 34., lx, y + 43., 2., land);
    ui.rect(lx - 16., y + 44., 32., 4., 1., land);
    ui.rect(lx - 12., y + 28., 24., 5., 2., land);
    ui.rect(lx - 7., y + 24., 14., 6., 3., land);
    ui.line(lx, y + 20., lx, y + 26., 2., land);
    ui.rect(lx - 3., y + 88., 6., 13., 2., land);
    ui.rect(lx + 19., y + 86., 24., 16., 2., 0xfff4d9);
    ui.rect(lx + 16., y + 82., 30., 6., 3., 0xe56346);
    // A tiny ferry and its wake.
    let b = x + 273.;
    ui.rect(b - 40., y + 153., 111., 2., 1., 0xc3e6d2);
    ui.rect(b - 26., y + 142., 58., 11., 6., land);
    ui.rect(b - 17., y + 133., 40., 12., 2., 0xfff7de);
    ui.rect(b - 10., y + 127., 22., 7., 2., 0xfff7de);
    ui.rect(b - 5., y + 121., 6., 7., 1., 0xe56346);
    for i in 0..5 {
        ui.rect(b - 14. + i as f32 * 7., y + 136., 4., 5., 1., land)
    }
    ui.unclip();
}

fn pill(ui: &mut Ui, x: f32, y: f32, w: f32, txt: &str, bg: u32, fg: u32) {
    ui.rect(x, y - 15., w, 30., 15., bg);
    ui.center(x + w / 2., y, 13., fg, txt);
}
impl Feed {
    fn sides(&self, ui: &mut Ui) {
        ui.rect(0., 64., W, H - 64., 0., WASH);
        ui.circle(779., 32., 4., 0x56ad86);
        ui.text(
            792.,
            32.,
            14.,
            MUTED,
            &format!("本地演示  ·  {} 条动态", SEEDS + self.data.posts.len()),
        );
        ui.capsule(8001, [977., 12., 138., 40.], true, true);
        ui.line(1001., 32., 1013., 32., 1.8, WHITE);
        ui.line(1007., 26., 1007., 38., 1.8, WHITE);
        ui.center(1058., 32., 16., WHITE, "发动态");

        ui.gradient([33., 94., 44., 44.], 22., 0xffd56e, 0xff752e);
        ui.clip(32., 116., 46., 23.);
        ui.circle(55., 116., 22., ACCENT);
        ui.unclip();
        path(
            ui,
            55.,
            115.,
            &[(-14., -4.), (-7., -4.), (0., 0.), (5., -6.), (13., -8.)],
            3.1,
            WHITE,
        );
        ui.styled(87., 113., 25., INK, "浮岛", true, false);
        ui.text(146., 116., 12., MUTED, "ISLE");
        if self.filter < 5 {
            let selected_y = ui.motion.spring(8002, 188. + self.filter as f32 * 51.);
            ui.panel([20., selected_y - 22., 188., 44.], 16.);
        }
        for (i, label) in FILTERS.iter().enumerate() {
            let y = 188. + 51. * i as f32;
            let active = self.filter == i;
            let area = [20., y - 22., 188., 44.];
            let (over, press) = ui.feedback(8100 + i as u64, area);
            ui.layer(area, 16., ACCENT, 0.065 * over + 0.09 * press);
            let c = if active { ACCENT } else { INK };
            icon(ui, 49., y, i, c);
            ui.styled(73., y, 16., c, label, active, false);
            let n = match i {
                1 => self.data.following.len(),
                2 => self.data.posts.len(),
                3 => self.data.liked.len(),
                4 => self.data.saved.len(),
                _ => 0,
            };
            if n > 0 {
                ui.center(180., y, 13., MUTED, &n.to_string());
            }
        }
        ui.rect(31., 435., 166., 1., 0., LINE);
        ui.text(34., 469., 14., MUTED, "浏览位置");
        let at = self
            .visible()
            .first()
            .map_or(0, |r| self.rows.partition_point(|row| row.top < r.top) + 1);
        ui.text(34., 500., 17., INK, &format!("{at} / {}", self.rows.len()));
        for (cx, up) in [(139., true), (179., false)] {
            let k = if up { -1. } else { 1. };
            let a = if up { Action::Home } else { Action::End };
            ui.circle(
                cx,
                498.,
                16.,
                if self.hover == Some(a) { MINT } else { WHITE },
            );
            ui.line(cx, 498. - 6. * k, cx, 498. + 6. * k, 1.7, ACCENT);
            path(
                ui,
                cx,
                498.,
                &[(-5., k), (0., 6. * k), (5., k)],
                1.6,
                ACCENT,
            );
        }
        ui.panel([22., 643., 185., 70.], 21.);
        avatar(ui, ME, 54., 678., 21.);
        ui.text(86., 668., 15., INK, PEOPLE[ME].0);
        ui.text(86., 690., 12., MUTED, "我的本地账号");

        ui.panel([855., 85., 262., 259.], 23.);
        ui.styled(877., 117., 18., INK, "话题广场", true, false);
        for (i, tag) in TOPICS.iter().enumerate() {
            let y = 168. + 46. * i as f32;
            let r = [865., y - 21., 242., 42.];
            let (over, push) = ui.feedback(8200 + i as u64, r);
            let on = ui
                .motion
                .spring(8200 + i as u64, if self.filter == 5 + i { 1. } else { 0. });
            ui.layer(r, 12., ACCENT, 0.1 * on + 0.055 * over + 0.10 * push);
            let (bg, c) = [
                (0xe0f1ee, 0x298373),
                (0xffedd6, 0xb76728),
                (0xeae6f6, 0x775a98),
                (0xfbe3df, 0xbc5552),
            ][i];
            ui.rect(876., y - 14., 28., 28., 9., bg);
            ui.center(890., y, 15., c, "#");
            ui.text(916., y, 15., INK, tag);
            ui.text(1032., y, 12., MUTED, "2500 条");
            path(ui, 1091., y, &[(-2., -4.), (2., 0.), (-2., 4.)], 1.4, MUTED);
        }
        ui.panel([855., 362., 262., 309.], 23.);
        ui.styled(877., 395., 18., INK, "岛上作者", true, false);
        for (i, &n) in FEATURED.iter().enumerate() {
            let y = 448. + 58. * i as f32;
            avatar(ui, n, 893., y, 18.);
            ui.text(923., y - 9., 15., INK, PEOPLE[n].0);
            ui.text(923., y + 11., 12., MUTED, &format!("@{}", PEOPLE[n].1));
            let followed = self.data.following.contains(&n);
            let key = 8300 + i as u64;
            let (over, press) = ui.feedback(key, [1025., y - 15., 72., 30.]);
            let amount = ui.motion.spring(key, if followed { 1. } else { 0. });
            let w = 69. + 3. * amount - 5. * press;
            pill(
                ui,
                1061. - w / 2.,
                y,
                w,
                if followed { "已关注" } else { "关注" },
                crate::controls::blend(ACCENT, 0xe9eaf0, amount - over * 0.12),
                crate::controls::blend(WHITE, 0x565966, amount),
            );
        }
        ui.center(986., 698., 13., MUTED, "内容为虚构，操作仅保存在本机");
    }

    fn draw_post(&self, ui: &mut Ui, id: usize, y: f32, full: bool) -> f32 {
        let who = author(id);
        let body = self.data.body(id);
        let lines = wrap(ui, &body, 16., 499.);
        let extra = if full {
            lines.len().saturating_sub(2) as f32 * 23.
        } else {
            0.
        };
        let h = height(id) + extra;
        avatar(ui, who, 268., y + 34., 21.);
        let width = ui.styled(304., y + 30., 16., INK, PEOPLE[who].0, true, false);
        ui.text(
            316. + width,
            y + 30.,
            13.,
            MUTED,
            &format!("@{}  ·  {}", PEOPLE[who].1, ago(id)),
        );
        if id < SEEDS {
            let tag = topic(id);
            ui.center(754., y + 30., 13., ACCENT, &format!("# {}", TOPICS[tag]));
        }
        for (i, range) in lines.iter().enumerate() {
            if !full && i == 2 {
                break;
            }
            let text = &body[range.clone()];
            let cy = y + 62. + i as f32 * 23.;
            if !full && i == 1 && lines.len() > 2 {
                ui.clip(304., cy - 12., 407., 24.);
                ui.text(304., cy, 16., INK, text);
                ui.unclip();
                ui.text(719., cy, 14., ACCENT, "… 展开全文");
            } else {
                ui.text(304., cy, 16., INK, text);
            }
        }
        if has_art(id) {
            harbor(ui, y + 104. + extra, id)
        }
        let by = y + h - 28.;
        let liked = self.data.liked.contains(&id);
        let saved = self.data.saved.contains(&id);
        let likes = if id < SEEDS {
            28 + (id * 73 + 100) % 291
        } else {
            0
        };
        let k = 100000 + id as u64 * 4;
        let (over, down) = ui.feedback(k, [298., by - 19., 76., 38.]);
        let (save_hover, save_down) = ui.feedback(k + 1, [706., by - 19., 100., 38.]);
        let bounce = 1. - ui.motion.enter(k, liked as usize);
        let save_bounce = 1. - ui.motion.enter(k + 1, saved as usize);
        let pulse = (bounce * std::f32::consts::PI).sin();
        let lift = (save_bounce * std::f32::consts::PI).sin();
        let r = 16. + pulse * 7. - 2. * down;
        ui.layer(
            [318. - r, by - r, r * 2., r * 2.],
            r,
            RED,
            0.09 * over + 0.24 * down + 0.16 * pulse,
        );
        ui.layer(
            [770., by - 18., 36., 36.],
            18.,
            ACCENT,
            0.1 * save_hover + 0.16 * lift + 0.1 * save_down,
        );
        if liked && bounce > 0.02 {
            for j in 0..7 {
                let a = std::f32::consts::TAU * j as f32 / 7.;
                ui.circle(
                    318. + a.cos() * (15. + 11. * (1. - bounce)),
                    by + a.sin() * (15. + 11. * (1. - bounce)),
                    2. * bounce,
                    RED,
                )
            }
        }
        let at = ui.mark();
        let color = if liked || self.hover == Some(Action::Like(id)) {
            RED
        } else {
            MUTED
        };
        icon(ui, 318., by, 3, color);
        if liked {
            ui.circle(315., by - 2., 4., RED);
            ui.circle(321., by - 2., 4., RED);
            ui.circle(318., by + 1., 4., RED)
        }
        ui.text(
            336.,
            by,
            14.,
            color,
            &(likes + usize::from(liked)).to_string(),
        );
        ui.shift_since(at, 0., -5. * pulse + down * 2.);
        let (over, down) = ui.feedback(k + 2, [388., by - 18., 227., 36.]);
        ui.layer(
            [388., by - 18., 108., 36.],
            18.,
            ACCENT,
            over * 0.065 + down * 0.10,
        );
        icon(ui, 409., by, 5, if over > 0.4 { ACCENT } else { MUTED });
        ui.text(
            427.,
            by,
            14.,
            MUTED,
            &format!("回复 {}", self.data.reply_count(id)),
        );
        if !full {
            let c = if self.hover == Some(Action::Open(id)) {
                ACCENT
            } else {
                MUTED
            };
            ui.text(535., by, 13., c, "查看对话");
            path(ui, 600., by, &[(-2., -4.), (2., 0.), (-2., 4.)], 1.4, c);
        }
        let at = ui.mark();
        if saved {
            ui.rect(782., by - 8., 12., 12., 1., ACCENT);
            ui.text(714., by, 13., ACCENT, "已收藏");
        }
        icon(
            ui,
            788.,
            by,
            4,
            if saved || self.hover == Some(Action::Save(id)) {
                ACCENT
            } else {
                MUTED
            },
        );
        ui.shift_since(at, 0., -5. * lift + 2. * save_down);
        ui.rect(250., y + h - 1., 561., 1., 0., LINE);
        h
    }
    fn detail(&mut self, ui: &mut Ui, id: usize) {
        let entries = self
            .data
            .replies(id)
            .iter()
            .rev()
            .map(|s| (ME, s.as_str()))
            .chain((id < SEEDS).then(|| ((author(id) + 1) % ME, RESPONSES[topic(id)])));
        let replies: Vec<_> = entries
            .map(|(person, text)| (person, text, wrap(ui, text, 15., 445.)))
            .collect();
        let post = height(id)
            + wrap(ui, &self.data.body(id), 16., 499.)
                .len()
                .saturating_sub(2) as f32
                * 23.;
        self.post_height = post;
        self.thread_height = post
            + replies
                .iter()
                .map(|(_, _, lines)| 51. + lines.len() as f32 * 22.)
                .sum::<f32>();
        self.thread_scroll = self.thread_scroll.min(self.limit());
        let mut y = TOP - self.thread_scroll;
        ui.clip(232., TOP, 592., THREAD_END - TOP);
        y += self.draw_post(ui, id, y, true);
        let entry = ui.motion.enter(8012, self.data.replies(id).len());
        for (index, (person, text, lines)) in replies.into_iter().enumerate() {
            let h = 51. + lines.len() as f32 * 22.;
            if y >= THREAD_END {
                break;
            }
            if y + h > TOP {
                if index == 0 {
                    ui.layer([298., y, 508., h], 12., ACCENT, 0.17 * (1. - entry));
                }
                avatar(ui, person, 318., y + 28., 16.);
                ui.styled(347., y + 22., 14., ACCENT, PEOPLE[person].0, true, false);
                for (i, line) in lines.iter().enumerate() {
                    ui.text(
                        347.,
                        y + 47. + i as f32 * 22.,
                        15.,
                        INK,
                        &text[line.clone()],
                    );
                }
                ui.rect(304., y + h - 1., 505., 1., 0., LINE);
            }
            y += h;
        }
        ui.unclip();
        ui.rect(240., THREAD_END, 580., 1., 0., LINE);
        self.editor.draw(ui, true);
    }
    fn center(&mut self, ui: &mut Ui) {
        ui.panel([230., 85., 606., 635.], 24.);
        let start = ui.mark();
        let tag = match self.view {
            View::Timeline => self.filter * 2 + self.reversed as usize,
            View::Write => 21,
            View::Thread(n) => 22 + n,
        };
        let arrival = ui.motion.enter(8010, tag);
        ui.rect(230., 144., 606., 1., 0., LINE);
        if self.view == View::Timeline {
            let (hover, down) = ui.feedback(8013, [696., 94., 116., 40.]);
            ui.layer(
                [696., 96., 116., 36.],
                18.,
                ACCENT,
                0.06 * hover + 0.12 * down,
            );
            let name = if self.filter < 5 {
                FILTERS[self.filter]
            } else {
                TOPICS[self.filter - 5]
            };
            ui.styled(255., 114., 19., INK, name, true, false);
            ui.text(
                709.,
                114.,
                13.,
                MUTED,
                if self.reversed {
                    "最早在前"
                } else {
                    "最新在前"
                },
            );
            for (i, w) in [17., 12., 7.].iter().enumerate() {
                let sign = if self.reversed { -1. } else { 1. };
                let y = 114. + (i as f32 - 1.) * 5. * sign;
                ui.line(782., y, 782. + w, y, 1.7, MUTED);
            }
        } else {
            let (hover, down) = ui.feedback(8014, [238., 94., 96., 40.]);
            ui.layer(
                [238., 96., 96., 36.],
                18.,
                ACCENT,
                0.06 * hover + 0.12 * down,
            );
            icon(ui, 263., 114., 6, ACCENT);
            ui.text(279., 114., 15., ACCENT, "返回");
            ui.center(
                532.,
                114.,
                18.,
                INK,
                if self.view == View::Write {
                    "写动态"
                } else {
                    "查看对话"
                },
            );
        }
        match self.view {
            View::Timeline => {
                ui.clip(231., TOP, 592., END - TOP);
                for row in self.visible() {
                    self.draw_post(ui, row.id, TOP + row.top - self.scroll, false);
                }
                if self.rows.is_empty() {
                    let msg = match self.filter {
                        1 => "关注右侧作者，就能在这里看到他们的动态。",
                        2 => "点击右上角的「发动态」，分享第一件小事。",
                        3 => "点击动态下方的爱心，在这里重温喜欢的内容。",
                        _ => "点击动态右下角的书签，在这里留住好内容。",
                    };
                    ui.center(533., 360., 19., INK, "这里还没有动态");
                    ui.center(533., 397., 15., MUTED, msg);
                }
                ui.unclip();
            }
            View::Write => unreachable!("Composer is a separate overlay"),
            View::Thread(id) => self.detail(ui, id),
        }
        if let Some((y, h, _)) = self.bar() {
            ui.rect(824., y, 5., h, 2.5, 0xc6c8d1)
        }
        if arrival < 1. {
            let (dx, dy) = match self.view {
                View::Thread(_) => (22., 0.),
                View::Write => (0., 26.),
                _ => (0., -10.),
            };
            ui.shift_since(start, dx * (1. - arrival), dy * (1. - arrival));
            ui.layer([230., 85., 606., 635.], 24., WHITE, (1. - arrival) * 0.82);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn click(feed: &mut Feed, x: f32, y: f32) {
        feed.event(Event::Down(x, y));
        feed.event(Event::Up(x, y));
    }
    fn key(feed: &mut Feed, k: &str) {
        feed.event(Event::Key {
            key: k,
            ctrl: false,
            shift: false,
        });
    }
    #[test]
    fn view_is_bounded_at_both_ends_and_after_filtering() {
        let mut f = Feed::default();
        assert_eq!(f.rows.len(), SEEDS);
        assert_eq!(f.visible().len(), 3);
        f.event(Event::Wheel(470., 470., 350.));
        assert_eq!(f.visible()[0].id, 1);
        key(&mut f, "End");
        assert_eq!(f.visible().last().unwrap().id, SEEDS - 1);
        assert!(f.visible().len() <= 5);
        click(&mut f, 110., 392.);
        assert!(f.visible().is_empty());
        assert_eq!(f.scroll, 0.);
        click(&mut f, 954., 168.);
        assert_eq!(f.rows.len(), 2500);
        assert!(f.rows.iter().all(|r| topic(r.id) == 0));
        click(&mut f, 1060., 448.);
        click(&mut f, 110., 239.);
        assert!(f.rows.iter().all(|r| author(r.id) == 0));
        assert!(!f.rows.is_empty());
        click(&mut f, 1060., 448.);
        assert!(f.rows.is_empty());
    }
    #[test]
    fn send_reply_react_and_restore_only_local_changes() {
        let mut f = Feed::default();
        click(&mut f, 320., 467.);
        click(&mut f, 789., 467.);
        click(&mut f, 410., 467.);
        assert_eq!(f.view, View::Thread(0));
        f.event(Event::Text("下回见！"));
        click(&mut f, 750., 675.);
        assert_eq!(f.inspect()["reply"], "下回见！");
        key(&mut f, "Escape");
        click(&mut f, 1048., 32.);
        f.event(Event::Text("走走停停"));
        f.event(Event::Key {
            key: "Enter",
            ctrl: false,
            shift: true,
        });
        f.event(Event::Text("坐末班船回家"));
        key(&mut f, "Enter");
        assert_eq!(f.visible()[0].id, SEEDS);
        assert_eq!(f.inspect()["latest"], "走走停停\n坐末班船回家");
        let value = f.save();
        assert!(value.to_string().len() < 512);
        let mut g = Feed::default();
        g.load(value.clone());
        assert_eq!(g.save(), value);
        assert!(g.data.saved.contains(&0) && g.data.liked.contains(&0));
        click(&mut g, 110., 392.);
        assert_eq!(g.rows.len(), 1);
        click(&mut g, 789., 467.);
        assert!(g.rows.is_empty());
        let prior = g.save();
        g.load(json!({"posts":[""],"saved":[90000]}));
        assert_eq!(g.save(), prior);
    }
    #[test]
    fn editing_uses_graphemes_and_blank_submissions_are_ignored() {
        let mut f = Feed::default();
        f.act(Action::Compose);
        f.event(Event::Text("   "));
        key(&mut f, "Enter");
        assert!(f.data.posts.is_empty());
        f.event(Event::Key {
            key: "a",
            ctrl: true,
            shift: false,
        });
        f.event(Event::Text("岸e\u{301}"));
        key(&mut f, "Backspace");
        assert_eq!(f.editor.text, "岸");
        f.event(Event::Text(&"潮".repeat(300)));
        assert_eq!(f.editor.text.graphemes(true).count(), 240);
        f.event(Event::Key {
            key: "a",
            ctrl: true,
            shift: false,
        });
        assert_eq!(f.selection(), f.editor.text);
        f.event(Event::Cut);
        assert!(f.editor.text.is_empty());
        key(&mut f, "Escape");
        assert_eq!(f.view, View::Timeline);
    }
}
