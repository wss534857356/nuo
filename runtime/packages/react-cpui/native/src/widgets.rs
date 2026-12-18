//! Stateless React node -> CPUI declarations. CPUI keeps transient focus and
//! input state under the node key. The application owns the controlled values.
use crate::{Event, Node};
use cpui::{Align, Color, Container, Element, FontWeight, Sizing, Tone, Ui, Widget};
use serde_json::Value;

pub fn supports(kind: &str) -> bool {
    matches!(
        kind,
        "Column"
            | "Row"
            | "Card"
            | "Flow"
            | "Grid"
            | "Stack"
            | "Scroll"
            | "Skeleton"
            | "Separator"
            | "Spacer"
            | "LineBreak"
            | "Text"
            | "Heading"
            | "Title"
            | "Badge"
            | "Alert"
            | "Button"
            | "Checkbox"
            | "Switch"
            | "Toggle"
            | "RadioGroup"
            | "Segmented"
            | "Tabs"
            | "Select"
            | "Slider"
            | "RangeSlider"
            | "Progress"
            | "TextInput"
            | "Textarea"
            | "NumberInput"
            | "Spinner"
            | "Avatar"
            | "AvatarGroup"
            | "Kbd"
            | "Empty"
            | "Collapsible"
            | "Pagination"
    )
}

#[derive(Clone, Copy)]
struct Props<'p>(&'p Value);

impl<'p> Props<'p> {
    fn string(self, key: &str) -> Option<&'p str> {
        self.0.get(key)?.as_str()
    }
    fn flag(self, key: &str) -> bool {
        self.0.get(key).and_then(Value::as_bool) == Some(true)
    }
    fn num(self, key: &str) -> Option<f64> {
        self.0.get(key)?.as_f64().filter(|x| x.is_finite())
    }
    fn uint(self, key: &str) -> Option<u32> {
        self.0.get(key)?.as_u64()?.try_into().ok()
    }
    fn px(self, key: &str) -> Option<f32> {
        let n = self.num(key)? as f32;
        (n.is_finite() && n >= 0.).then_some(n)
    }
    fn size(self, key: &str) -> Option<Sizing> {
        if self.string(key) == Some("fill") {
            Some(Sizing::FILL)
        } else {
            self.px(key).map(Sizing::Fixed)
        }
    }
    fn color(self, key: &str) -> Option<Color> {
        let hex = self.string(key)?.strip_prefix('#')?;
        let value = u32::from_str_radix(hex, 16).ok()?;
        match hex.len() {
            6 => Some(Color::hex(value)),
            8 => Some(Color::hex(value >> 8).alpha((value & 255) as f32 / 255.)),
            _ => None,
        }
    }
    fn tone(self) -> Tone {
        match self.string("tone") {
            Some("accent") => Tone::Accent,
            Some("success") => Tone::Success,
            Some("warning") => Tone::Warning,
            Some("danger") => Tone::Danger,
            _ => Tone::Neutral,
        }
    }
}

fn emit(node: &Node, events: &mut Vec<Event>, name: &str, value: impl Into<Value>) {
    let p = Props(&node.props);
    if p.flag(name) && !p.flag("disabled") {
        events.push(Event {
            id: node.id,
            name: name.to_owned(),
            value: value.into(),
        });
    }
}

fn control<'u, 'a, W: Widget>(el: Element<'u, 'a, W>, p: Props<'_>) -> Element<'u, 'a, W> {
    el.disabled(p.flag("disabled"))
        .when_some(p.string("tooltip"), |w, t| w.tooltip(t))
        .when_some(p.string("ariaLabel"), |w, t| w.aria_label(t))
}

fn style<'u, 'a>(el: Container<'u, 'a>, p: Props<'_>) -> Container<'u, 'a> {
    let mut el = el
        .when_some(p.size("width"), |w, v| w.w(v))
        .when_some(p.size("height"), |w, v| w.h(v))
        .when_some(p.px("minWidth"), |w, v| w.min_w(v))
        .when_some(p.px("maxWidth"), |w, v| w.max_w(v))
        .when_some(p.px("minHeight"), |w, v| w.min_h(v))
        .when_some(p.px("maxHeight"), |w, v| w.max_h(v))
        .when_some(p.px("padding"), |w, v| w.p(v))
        .when_some(p.px("paddingX"), |w, v| w.px(v))
        .when_some(p.px("paddingY"), |w, v| w.py(v))
        .when_some(p.px("gap"), |w, v| w.gap(v))
        .when_some(p.px("gapX"), |w, v| w.gap_x(v))
        .when_some(p.px("gapY"), |w, v| w.gap_y(v))
        .when_some(p.px("radius"), |w, v| w.rounded(v))
        .when_some(p.color("background"), |w, v| w.bg(v))
        .when_some(p.color("color"), |w, v| w.text_color(v))
        .when_some(p.color("borderColor"), |w, v| {
            w.border(p.px("borderWidth").unwrap_or(1.), v)
        })
        .when(p.flag("wrap"), |w| w.flex_wrap())
        .disabled(p.flag("disabled"));
    el = match p.string("align") {
        Some("start") => el.items_start(),
        Some("center") => el.items_center(),
        Some("end") => el.items_end(),
        Some("stretch") => el.items_stretch(),
        Some("baseline") => el.items_baseline(),
        _ => el,
    };
    match p.string("justify") {
        Some("start") => el.justify_start(),
        Some("center") => el.justify_center(),
        Some("end") => el.justify_end(),
        Some("between") => el.justify_between(),
        Some("around") => el.justify_around(),
        Some("evenly") => el.justify_evenly(),
        _ => el,
    }
}

// These concrete builders expose the same methods without a common size trait.
macro_rules! sized {
    ($widget:expr, $props:expr) => {{
        let widget = $widget;
        match $props.string("size") {
            Some("small") => widget.small(),
            Some("large") => widget.large(),
            _ => widget,
        }
    }};
}

fn choices(ui: &mut Ui<'_>, node: &Node, events: &mut Vec<Event>) {
    let p = Props(&node.props);
    let Some(options) = node.props.get("options").and_then(Value::as_array) else {
        return;
    };
    let mut off = Vec::new();
    let mut items = Vec::with_capacity(options.len());
    for option in options {
        if let Some(text) = option.as_str() {
            items.push((option, text));
        } else if let (Some(value), Some(text)) =
            (option.get("value"), Props(option).string("label"))
        {
            if !value.is_number() && !value.is_string() {
                continue;
            }
            if Props(option).flag("disabled") {
                off.push(value)
            }
            items.push((value, text));
        }
    }
    if items.is_empty() {
        return;
    }
    // Reference the JSON values directly to preserve their exact string or
    // number representation, including after reordering the option list.
    let mut selected = node.props.get("value").unwrap_or(&Value::Null);
    let disabled = p.flag("disabled");
    let changed = match node.kind.as_str() {
        "RadioGroup" => {
            let mut group = ui.radio_group(&mut selected);
            if p.flag("horizontal") {
                group = group.horizontal()
            }
            if let Some(s) = p.string("ariaLabel") {
                group = group.aria_label(s)
            }
            group.children(|g| {
                for &(value, text) in &items {
                    g.item(value, text)
                        .disabled(disabled || off.contains(&value));
                }
            })
        }
        "Segmented" => {
            let mut group = sized!(ui.segmented(&mut selected), p);
            if p.string("width") == Some("fill") {
                group = group.w_fill()
            }
            if let Some(s) = p.string("ariaLabel") {
                group = group.aria_label(s)
            }
            group.children(|g| {
                for &(value, text) in &items {
                    g.item(value, text)
                        .disabled(disabled || off.contains(&value));
                }
            })
        }
        "Select" => sized!(control(ui.select(&mut selected, &items), p), p)
            .when_some(p.size("width"), |w, v| w.w(v))
            .disabled_options(&off)
            .changed(),
        "Tabs" => control(ui.tabs(&mut selected, &items), p)
            .when(p.flag("line"), |w| w.line())
            .disabled_tabs(&off)
            .changed(),
        _ => unreachable!(),
    };
    if changed {
        emit(node, events, "onChange", selected.clone())
    }
}

fn input(ui: &mut Ui<'_>, node: &Node, events: &mut Vec<Event>) {
    let p = Props(&node.props);
    let mut value = p.string("value").unwrap_or_default().to_owned();
    let multiline = node.kind == "Textarea";
    let field = if multiline {
        ui.textarea(&mut value)
    } else {
        ui.text_input(&mut value)
    };
    let response = sized!(control(field, p), p)
        .when_some(p.size("width"), |w, v| w.w(v))
        .when_some(p.size("height"), |w, v| w.h(v))
        .when_some(p.string("placeholder"), |w, v| w.placeholder(v))
        .when_some(p.uint("maxLength"), |w, v| w.max_length(v as usize))
        .when(multiline, |w| {
            w.multiline(p.uint("rows").unwrap_or(3).clamp(1, 1000))
        })
        .when_some(p.uint("maxRows"), |w, v| w.max_rows(v.clamp(1, 1000)))
        .when(p.flag("readOnly"), |w| w.read_only())
        .when(p.flag("autofocus"), |w| w.autofocus())
        .when(p.flag("clearable"), |w| w.clearable())
        .when(p.flag("mono"), |w| w.mono())
        .when(p.flag("noWrap"), |w| w.no_wrap())
        .when(!multiline && p.flag("password"), |w| w.password())
        .when(!multiline && p.flag("revealable"), |w| w.revealable())
        .response();
    if response.changed() {
        emit(node, events, "onChange", value.as_str())
    }
    if response.submitted() {
        emit(node, events, "onSubmit", value)
    }
}

fn number(ui: &mut Ui<'_>, node: &Node, events: &mut Vec<Event>) {
    let p = Props(&node.props);
    let min = p.num("min").unwrap_or(0.);
    let max = p.num("max").unwrap_or(100.);
    let step = p.num("step").filter(|v| *v > 0.);
    let width = p.size("width");
    if node.kind == "RangeSlider" {
        let pair = &node.props["value"];
        let mut lo = pair[0].as_f64().unwrap_or(min);
        let mut hi = pair[1].as_f64().unwrap_or(max);
        if control(ui.range_slider(&mut lo, &mut hi, min..=max), p)
            .when_some(width, |w, v| w.w(v))
            .when_some(step, |w, v| w.step(v))
            .changed()
        {
            emit(node, events, "onChange", vec![lo, hi])
        }
        return;
    }
    let mut value = p.num("value").unwrap_or(min);
    let changed = if node.kind == "Slider" {
        control(ui.slider(&mut value, min..=max), p)
            .when_some(width, |w, v| w.w(v))
            .when_some(step, |w, v| w.step(v))
            .changed()
    } else {
        sized!(control(ui.number_input(&mut value, min..=max), p), p)
            .when_some(width, |w, v| w.w(v))
            .when_some(step, |w, v| w.step(v))
            .when_some(p.uint("decimals"), |w, v| w.decimals(v as usize))
            .changed()
    };
    if changed {
        emit(node, events, "onChange", value)
    }
}

fn draw_one(ui: &mut Ui<'_>, node: &Node, events: &mut Vec<Event>) {
    let p = Props(&node.props);
    let text = p.string("text").unwrap_or_default();
    let kind = node.kind.as_str();
    match kind {
        "Column" | "Row" | "Card" | "Flow" | "Grid" | "Scroll" | "Stack" | "Skeleton" => {
            let container = match kind {
                "Row" => ui.row(),
                "Card" => ui.card(),
                "Flow" => ui.flow(),
                "Grid" => match p.uint("columns") {
                    Some(n) => ui.grid_cols(n.clamp(1, 1024)),
                    None => ui.grid(p.px("minColumnWidth").unwrap_or(160.).max(1.)),
                },
                "Scroll" => ui.scroll(),
                "Stack" => ui.stack(),
                "Skeleton" => ui.skeleton(),
                _ => ui.column(),
            };
            style(container, p).children(|ui| draw(ui, &node.children, events));
        }
        "Spacer" => match p.px("size") {
            Some(size) => ui.column().size(size, size).children(|_| {}),
            None => ui.spacer(),
        },
        "Separator" => ui.separator(),
        "LineBreak" => ui.line_break(),
        "AvatarGroup" => {
            let mut group = ui.avatar_group();
            if let Some(n) = p.uint("max") {
                group = group.max(n as usize)
            }
            group.children(|ui| draw(ui, &node.children, events));
        }
        "Empty" => {
            let mut empty = ui.empty(p.string("title").unwrap_or(text));
            if let Some(desc) = p.string("description") {
                empty = empty.description(desc)
            }
            // CPUI omits the action row and its gap when the builder drops.
            if !node.children.is_empty() {
                empty.children(|ui| draw(ui, &node.children, events));
            }
        }
        "Collapsible" => {
            let previous = p.flag("value");
            let mut open = previous;
            ui.collapsible(p.string("title").unwrap_or(text))
                .open(&mut open)
                .children(|ui| draw(ui, &node.children, events));
            if open != previous {
                emit(node, events, "onChange", open)
            }
        }
        "Text" | "Heading" | "Title" => {
            let el = match kind {
                "Heading" => ui.heading(text),
                "Title" => ui.title(text),
                _ => ui.text(text),
            };
            let align = match p.string("textAlign") {
                Some("center") => Align::Center,
                Some("right") => Align::End,
                _ => Align::Start,
            };
            control(el, p)
                .when_some(p.size("width"), |w, v| w.w(v))
                .when_some(p.px("fontSize"), |w, v| w.text_size(v.max(1.)))
                .when_some(p.px("lineHeight"), |w, v| w.line_height(v.max(1.)))
                .when_some(p.uint("weight"), |w, v| {
                    w.font_weight(FontWeight(v.clamp(1, 1000) as u16))
                })
                .when_some(p.uint("maxLines"), |w, v| w.line_clamp(v.max(1)))
                .when(p.flag("muted"), |w| w.muted())
                .when(p.flag("mono"), |w| w.mono())
                .when(p.flag("italic"), |w| w.italic())
                .when(p.flag("selectable"), |w| w.selectable())
                .when_some(p.color("color"), |w, c| w.text_color(c))
                .text_align(align);
        }
        "Button" => {
            let button = control(ui.button(text), p);
            let button = match p.string("variant") {
                Some("primary") => button.primary(),
                Some("outline") => button.outline(),
                Some("ghost") => button.ghost(),
                Some("danger") => button.danger(),
                Some("link") => button.link(),
                _ => button,
            };
            if sized!(button, p)
                .when_some(p.size("width"), |w, v| w.w(v))
                .loading(p.flag("loading"))
                .clicked()
            {
                emit(node, events, "onClick", Value::Null)
            }
        }
        "Checkbox" | "Switch" | "Toggle" => {
            let label = p.string("label").unwrap_or(text);
            let mut checked = p.flag("value");
            let changed = match kind {
                "Checkbox" => control(ui.checkbox(&mut checked, label), p)
                    .indeterminate(p.flag("indeterminate"))
                    .changed(),
                "Switch" => control(ui.switch(&mut checked, label), p).changed(),
                _ => sized!(control(ui.toggle(&mut checked, label), p), p)
                    .when(p.flag("outline"), |w| w.outline())
                    .changed(),
            };
            if changed {
                emit(node, events, "onChange", checked)
            }
        }
        "TextInput" | "Textarea" => input(ui, node, events),
        "RadioGroup" | "Segmented" | "Select" | "Tabs" => choices(ui, node, events),
        "NumberInput" | "Slider" | "RangeSlider" => number(ui, node, events),
        "Pagination" => {
            let mut page = p.uint("value").unwrap_or(0) as usize;
            let pages = p.uint("pages").unwrap_or(1) as usize;
            if control(ui.pagination(&mut page, pages), p)
                .when(p.flag("simple"), |w| w.simple())
                .when_some(p.uint("siblings"), |w, v| w.siblings(v as usize))
                .changed()
            {
                emit(node, events, "onChange", page)
            }
        }
        "Badge" | "Alert" => {
            let closed = if kind == "Badge" {
                control(ui.badge(text), p)
                    .tone(p.tone())
                    .when(p.flag("onClose"), |w| w.closable())
                    .closed()
            } else {
                control(ui.alert(text), p)
                    .tone(p.tone())
                    .when_some(p.string("title"), |w, v| w.title(v))
                    .when(p.flag("onClose"), |w| w.closable())
                    .closed()
            };
            if closed {
                emit(node, events, "onClose", Value::Null)
            }
        }
        "Progress" => {
            control(ui.progress(p.num("value").map(|n| n.clamp(0., 1.))), p)
                .when_some(p.size("width"), |w, v| w.w(v));
        }
        "Spinner" => {
            control(ui.spinner(), p).when_some(p.px("size"), |w, v| w.size(v));
        }
        "Avatar" => {
            control(ui.avatar(p.string("name").unwrap_or(text)), p)
                .when_some(p.px("size"), |w, v| w.size(v))
                .when_some(p.color("background"), |w, v| w.bg(v))
                .when_some(p.color("color"), |w, v| w.text_color(v));
        }
        "Kbd" => {
            control(ui.kbd(text), p).response();
        }
        _ => debug_assert!(!supports(kind), "missing CPUI mapping for {kind}"),
    }
}

pub fn draw(ui: &mut Ui<'_>, nodes: &[Node], events: &mut Vec<Event>) {
    for node in nodes {
        ui.key(node.id, |ui| draw_one(ui, node, events));
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use cpui::{App, Context, Key, Offscreen, Theme};
    use serde_json::json;

    struct Fixture {
        nodes: Vec<Node>,
        events: Vec<Event>,
    }

    impl App for Fixture {
        fn ui(&mut self, ui: &mut Ui<'_>) {
            draw(ui, &self.nodes, &mut self.events);
        }
    }

    fn node(id: u32, kind: &str, props: Value) -> Node {
        assert!(supports(kind));
        Node {
            id,
            kind: kind.into(),
            props,
            children: vec![],
        }
    }

    struct Screen {
        target: Offscreen,
        context: Context,
        app: Fixture,
    }
    impl Screen {
        fn new(nodes: Vec<Node>) -> Self {
            let mut screen = Self {
                target: Offscreen::new(280., 160., 1.).unwrap(),
                context: Context::new(Theme::light()),
                app: Fixture {
                    nodes,
                    events: vec![],
                },
            };
            screen.frame();
            assert!(screen.app.events.is_empty());
            screen
        }
        fn frame(&mut self) {
            self.context.frame(&mut self.target, &mut self.app);
        }
        fn click(&mut self, x: f32, y: f32) {
            self.context.input.pointer = Some((x, y));
            self.context.input.pressed = true;
            self.context.input.down = true;
            self.frame();
            self.context.input.down = false;
            self.context.input.released = true;
            self.frame();
        }
        fn take(&mut self) -> Value {
            let batch = json!(self.app.events);
            self.app.events.clear();
            batch
        }
    }

    #[test]
    fn button_uses_stable_node_id_and_respects_disabled() {
        let mut screen = Screen::new(vec![node(
            77,
            "Button",
            json!({"text":"Add","onClick":true}),
        )]);
        screen.click(10., 10.);
        assert_eq!(
            screen.take(),
            json!([{"id":77,"name":"onClick","value":null}])
        );
        screen.app.nodes[0].props["disabled"] = Value::Bool(true);
        screen.frame();
        screen.click(10., 10.);
        assert_eq!(screen.take(), json!([]));
    }

    #[test]
    fn checked_value_changes_only_after_react_provides_new_props() {
        let mut screen = Screen::new(vec![node(
            87,
            "Checkbox",
            json!({"label":"Text","value":false,"onChange":true}),
        )]);
        screen.click(10., 10.);
        assert_eq!(
            screen.take(),
            json!([{"id":87,"name":"onChange","value":true}])
        );
        assert_eq!(screen.app.nodes[0].props["value"], false);
        screen.app.nodes[0].props["value"] = Value::Bool(true);
        screen.frame();
        screen.click(10., 10.);
        assert_eq!(
            screen.take(),
            json!([{"id":87,"name":"onChange","value":false}])
        );
    }

    #[test]
    fn editing_and_submitting_on_one_frame_delivers_both_values() {
        let mut screen = Screen::new(vec![node(
            93,
            "TextInput",
            json!({"width":200,"value":"","onChange":true,"onSubmit":true}),
        )]);
        screen.click(12., 12.);
        screen.context.input.text.push_str("会议草图");
        screen.context.input.push_key(Key::Enter);
        screen.frame();
        assert_eq!(
            screen.take(),
            json!([
                {"id":93,"name":"onChange","value":"会议草图"},
                {"id":93,"name":"onSubmit","value":"会议草图"}
            ])
        );
    }

    #[test]
    fn segmented_preserves_numeric_values_and_disabled_options() {
        let mut screen = Screen::new(vec![node(
            51,
            "Segmented",
            json!({
                "width":"fill","value":1,"onChange":true,
                "options":[{"label":"A","value":1},{"label":"B","value":25},{"label":"C","value":31,"disabled":true}]
            }),
        )]);
        screen.click(140., 14.);
        assert_eq!(
            screen.take(),
            json!([{"id":51,"name":"onChange","value":25}])
        );
        screen.click(240., 14.);
        assert_eq!(screen.take(), json!([]));
    }

    #[test]
    fn keyed_input_keeps_keyboard_focus_when_a_sibling_is_inserted() {
        let mut screen = Screen::new(vec![node(
            93,
            "TextInput",
            json!({"width":200,"value":"","onChange":true}),
        )]);
        screen.click(12., 12.);
        screen
            .app
            .nodes
            .insert(0, node(27, "Spacer", json!({"size":10})));
        screen.frame();
        screen.context.input.text.push_str("Hello");
        screen.frame();
        assert_eq!(
            screen.take(),
            json!([{"id":93,"name":"onChange","value":"Hello"}])
        );
    }

    #[test]
    fn all_supported_controls_draw_without_phantom_changes() {
        let mut screen = Screen::new(vec![]);
        let controls = [
            "Column",
            "Row",
            "Flow",
            "Card",
            "Grid",
            "Stack",
            "Scroll",
            "Skeleton",
            "Separator",
            "Spacer",
            "LineBreak",
            "Text",
            "Heading",
            "Title",
            "Badge",
            "Alert",
            "Kbd",
            "Button",
            "Checkbox",
            "Switch",
            "Toggle",
            "TextInput",
            "Textarea",
            "Slider",
            "NumberInput",
            "RangeSlider",
            "RadioGroup",
            "Tabs",
            "Segmented",
            "Select",
            "Progress",
            "Spinner",
            "Avatar",
            "AvatarGroup",
            "Collapsible",
            "Empty",
            "Pagination",
        ];
        for (i, kind) in controls.iter().enumerate() {
            let mut props = json!({
                "text":"Sample","title":"Title","label":"Label","description":"Overview",
                "width":"fill","padding":4,"gap":3,"options":["Left","Right"],"pages":4,
                "onChange":true,"onClick":true,"onClose":true,"onSubmit":true,
            });
            props["value"] = match *kind {
                "TextInput" | "Textarea" | "RadioGroup" | "Tabs" | "Segmented" | "Select" => {
                    json!("Left")
                }
                "Toggle" | "Switch" | "Checkbox" | "Collapsible" => json!(true),
                "RangeSlider" => json!([20, 80]),
                _ => json!(1),
            };
            let mut view = node(i as u32 + 1, kind, props);
            match *kind {
                "AvatarGroup" => view
                    .children
                    .push(node(51, "Avatar", json!({"name":"Ada"}))),
                "Column" | "Row" | "Card" | "Grid" | "Flow" | "Stack" | "Scroll"
                | "Collapsible" | "Empty" => {
                    view.children
                        .push(node(51, "Text", json!({"text":"Child"})))
                }
                _ => {}
            }
            screen.app.nodes = vec![view];
            screen.frame();
            assert_eq!(screen.take(), json!([]), "{kind}");
        }
        assert!(!supports("UnknownControl"));
    }
}
