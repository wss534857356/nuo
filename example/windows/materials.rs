//! Drag either lens. Keys 1, 2, 3 select filter, frosted and liquid respectively.
//! In liquid mode the cursor steers the light and M toggles the second lens.
//! `materials --check [directory]` exercises the same DX12 surface without showing it.
//! `materials --memory` presents one stdin command at a time, without GPU readback.
//! Set NUO_DX12_TRACE=1 to pause for one input line at each startup checkpoint.
use nuo_renderer::Raster;
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use std::{env, fs, thread};
use winit::application::ApplicationHandler;
use winit::dpi::PhysicalSize;
use winit::event::{ElementState, MouseButton, WindowEvent};
use winit::event_loop::{ActiveEventLoop, EventLoop, EventLoopProxy};
use winit::keyboard::{Key, NamedKey};
use winit::window::{Window, WindowButtons, WindowId};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const W: u32 = 1080;
const H: u32 = 660;
const LENS: (i32, i32) = (340, 248);
const HOME: (i32, i32) = (370, 206);
const SECOND: (i32, i32) = (730, 234);
const DIAMETER: i32 = 176;
const MERGE: i32 = 96;
const LIGHT: [f32; 2] = [-0.6, -0.8];
const KINDS: [&str; 3] = ["filter", "frosted", "liquid"];

// A single retained scene. The thin strokes provide high-frequency detail for
// measuring blur, while the solid discs make displaced edges easy to see.
fn scene() -> String {
    let mut nodes = Vec::new();
    let mut rect = |x: i32, y: i32, w: i32, h: i32, r: i32, color: &str| {
        nodes.push(json!({"kind":"box","token":nodes.len()+1,"x":x,"y":y,
            "width":w,"height":h,"radius":r,"background":color}));
    };
    rect(0, 0, W as i32, H as i32, 0, "#101533");
    for x in (0..W as i32).step_by(36) {
        rect(x, 0, 1, H as i32, 0, "#aebcff27");
    }
    for y in (6..H as i32).step_by(36) {
        rect(0, y, W as i32, 1, 0, "#aebcff27");
    }
    for (x, y, r, color) in [
        (310, 239, 196, "#ff6554"),
        (310, 239, 147, "#ff9656"),
        (310, 239, 98, "#ffce73"),
        (310, 239, 49, "#fff2b3"),
        (783, 437, 186, "#5840d5"),
        (783, 437, 140, "#8b62f8"),
        (783, 437, 94, "#c482ff"),
        (783, 437, 48, "#ff9acb"),
        (717, 157, 24, "#ffd76d"),
        (399, 531, 14, "#69f2e0"),
    ] {
        rect(x - r, y - r, 2 * r, 2 * r, r, color);
    }
    for x in 0..8 {
        for y in 0..5 {
            rect(844 + 20 * x, 66 + 20 * y, 5, 5, 3, "#b4bef1");
        }
    }
    // A ribbon of parallel curves runs through the initial and moved lenses.
    let inks = [
        "#ceffdb", "#94fddc", "#5ae9e9", "#43c3f6", "#528dfa", "#6968ec",
    ];
    for i in 0..24 {
        let d = format!(
            "M-12 {} C330 {} 304 {} 540 {} S823 {} 1092 {}",
            422 + i * 7,
            420 + i * 7,
            129 + i * 9,
            228 + i * 9,
            525 + i * 7,
            192 + i * 7
        );
        nodes.push(json!({"kind":"path","token":nodes.len()+1,"x":0,"y":0,
            "width":W,"height":H,"d":d,"strokeWidth":4,"color":inks[i as usize/4]}));
    }
    json!({"nodes":nodes}).to_string()
}

fn lens(
    kind: &str,
    (x, y): (i32, i32),
    pressed: bool,
    light: [f32; 2],
    secondary: Option<((i32, i32), i32)>,
) -> String {
    let mut layer = json!({"kind":kind,"x":x,"y":y,"width":LENS.0,"height":LENS.1,"radius":72});
    if kind == "liquid" {
        layer["press"] = json!(if pressed { 1.0 } else { 0.0 });
        layer["light"] = json!(light);
        if let Some(((u, v), merge)) = secondary {
            layer["secondary"] = json!({"x":u,"y":v,"width":DIAMETER,
                "height":DIAMETER,"radius":DIAMETER/2});
            layer["merge"] = json!(merge);
        }
    }
    json!([layer]).to_string()
}

// Top-down 32-bit BMP uses BGRA. No image codec or external process is needed.
fn snapshot(view: &Raster, dir: &Path, name: &str) -> Result<Vec<u8>> {
    let rgba = view.capture()?;
    if rgba.len() != (W * H * 4) as usize {
        return Err("Expected a tightly packed RGBA8 capture".into());
    }
    let mut bmp = Vec::with_capacity(54 + rgba.len());
    bmp.extend_from_slice(b"BM");
    for field in [
        54 + W * H * 4,
        0,
        54,
        40,
        W,
        (-(H as i32)) as u32,
        1 | (32 << 16),
        0,
        W * H * 4,
        0,
        0,
        0,
        0,
    ] {
        bmp.extend_from_slice(&field.to_le_bytes());
    }
    for p in rgba.chunks_exact(4) {
        bmp.extend_from_slice(&[p[2], p[1], p[0], p[3]]);
    }
    fs::write(dir.join(format!("{name}.bmp")), bmp)?;
    Ok(rgba)
}

fn pixel(data: &[u8], x: i32, y: i32) -> &[u8] {
    let at = 4 * (x + y * W as i32) as usize;
    &data[at..at + 3]
}

// Average RGB step across consecutive scan lines in the middle of the ribbon.
fn detail(data: &[u8]) -> f64 {
    let mut sum = 0u32;
    for y in 272..388 {
        for x in 470..610 {
            for (a, b) in pixel(data, x, y).iter().zip(pixel(data, x, y + 1)) {
                sum += a.abs_diff(*b) as u32;
            }
        }
    }
    sum as f64 / (116. * 140. * 3.)
}

fn check(view: &mut Raster, dir: &Path) -> Result<()> {
    fs::create_dir_all(dir)?;
    if view.backend() != "Dx12" {
        return Err(format!("Expected Dx12, got {}", view.backend()).into());
    }
    let source = snapshot(view, dir, "original")?;
    let sharp = detail(&source);
    if sharp < 8. {
        return Err("Original ribbon missing".into());
    }
    let mut report = json!({"backend":view.backend(),"adapter":view.adapter(),
        "width":W,"height":H,"originalDetail":sharp});
    let mut samples: Vec<Vec<u8>> = Vec::new();
    for kind in KINDS {
        view.set_materials(&lens(kind, HOME, false, LIGHT, None))?;
        view.present_materials()?;
        let frame = snapshot(view, dir, kind)?;
        let mut changed = 0;
        for y in 0..H as i32 {
            for x in 0..W as i32 {
                if pixel(&frame, x, y) != pixel(&source, x, y) {
                    if x < HOME.0 - 2
                        || x >= HOME.0 + LENS.0 + 2
                        || y < HOME.1 - 2
                        || y >= HOME.1 + LENS.1 + 2
                    {
                        return Err(format!("{kind} leaked outside the lens at {x},{y}").into());
                    }
                    changed += 1;
                }
            }
        }
        let energy = detail(&frame);
        if changed < 2000 || samples.contains(&frame) || (kind != "liquid" && energy >= sharp * 0.7)
        {
            return Err(format!(
                "{kind} did not produce a distinct effect ({changed} pixels, detail {energy})"
            )
            .into());
        }
        report[kind] = json!({"changed":changed,"detail":energy});
        samples.push(frame);
    }
    let target = (732, 350);
    view.set_materials(&lens("liquid", target, true, LIGHT, None))?;
    view.present_materials()?;
    let moved = snapshot(view, dir, "moved")?;
    let mut displaced = 0;
    for y in 0..LENS.1 {
        for x in 0..LENS.0 {
            let old = (HOME.0 + x, HOME.1 + y);
            if pixel(&source, old.0, old.1) != pixel(&moved, old.0, old.1) {
                return Err("A previous lens pixel remained after dragging".into());
            }
            let new = (target.0 + x, target.1 + y);
            if pixel(&source, new.0, new.1) != pixel(&moved, new.0, new.1) {
                displaced += 1;
            }
        }
    }
    if displaced < 2000 {
        return Err("Lens missing at the drop position".into());
    }
    // The two bounding boxes have a 20 px gap. With merge disabled that gap
    // must match the scene exactly. Only the smooth union can bridge it.
    view.set_materials(&lens("liquid", HOME, false, LIGHT, Some((SECOND, 0))))?;
    view.present_materials()?;
    let separate = snapshot(view, dir, "separate")?;
    view.set_materials(&lens("liquid", HOME, false, LIGHT, Some((SECOND, MERGE))))?;
    view.present_materials()?;
    let merged = snapshot(view, dir, "merged")?;
    let mut bridge = 0;
    for y in 294..350 {
        for x in HOME.0 + LENS.0..SECOND.0 {
            if pixel(&separate, x, y) != pixel(&source, x, y) {
                return Err("The hard union filled a pixel between the lenses".into());
            }
            if pixel(&merged, x, y) != pixel(&separate, x, y) {
                bridge += 1;
            }
        }
    }
    if bridge < 500 {
        return Err(format!("Missing liquid bridge ({bridge} pixels)").into());
    }
    view.set_materials(&lens(
        "liquid",
        HOME,
        false,
        [0.6, 0.8],
        Some((SECOND, MERGE)),
    ))?;
    view.present_materials()?;
    let relit = view.capture()?;
    let highlights = merged
        .chunks_exact(4)
        .zip(relit.chunks_exact(4))
        .filter(|(a, b)| a != b)
        .count();
    if highlights < 1000 {
        return Err("Moving the light did not change the rim".into());
    }
    report["fusion"] = json!({"bridgePixels":bridge,"merge":MERGE,"relitPixels":highlights});
    view.set_materials("[]")?;
    view.present_materials()?;
    if snapshot(view, dir, "cleared")? != source {
        return Err("Clearing the materials did not restore the original RGBA".into());
    }
    report["moved"] = json!({"changed":displaced,"restored":true});
    report["cleared"] = Value::Bool(true);
    view.release_material_cache()?;
    view.set_materials(&lens("liquid", HOME, false, LIGHT, None))?;
    view.present_materials()?;
    if snapshot(view, dir, "recreated")? != samples[2] {
        return Err("Recreating the material cache changed the liquid image".into());
    }
    report["recreated"] = Value::Bool(true);
    view.set_materials("[]")?;
    report["firstAsset"] = check_first_asset(view, dir)?;
    fs::write(
        dir.join("checks.json"),
        serde_json::to_string_pretty(&report)?,
    )?;
    println!("{report}");
    Ok(())
}

// The original scene has no images. Exercise the first atlas allocation and
// shader binding by drawing four distinct texels over the retained geometry.
fn check_first_asset(view: &mut Raster, dir: &Path) -> Result<Value> {
    let before: Value = serde_json::from_str(&view.resource_stats()?)?;
    let texels: [u8; 16] = [
        228, 41, 99, 255, 52, 238, 149, 255, 66, 123, 247, 255, 241, 218, 51, 255,
    ];
    view.asset(1, 2, 2, &texels)?;
    let mut frame: Value = serde_json::from_str(&scene())?;
    let nodes = frame["nodes"].as_array_mut().ok_or("Scene has no nodes")?;
    nodes.push(json!({"kind":"image","asset":1,"token":nodes.len()+1,
        "x":32,"y":32,"width":64,"height":64}));
    view.draw(&frame.to_string(), "")?;
    let image = snapshot(view, dir, "first-asset")?;
    for (i, (x, y)) in [(40, 40), (88, 40), (40, 88), (88, 88)]
        .into_iter()
        .enumerate()
    {
        let at = (x + y * W) as usize * 4;
        if image[at..at + 4] != texels[4 * i..4 * i + 4] {
            return Err(format!("First atlas image mismatch at ({x}, {y})").into());
        }
    }
    let after: Value = serde_json::from_str(&view.resource_stats()?)?;
    // Baseline devices eagerly reserve the full atlas. The optimized path
    // starts with a 1x1 placeholder and binds the full texture on first use.
    const FULL: u64 = 2048 * 1024 * 4;
    if before["atlasEntries"] != 0
        || after["atlasEntries"] != 1
        || !matches!(before["atlasBytes"].as_u64(), Some(4 | FULL))
        || after["atlasBytes"] != FULL
    {
        return Err("Inconsistent first atlas allocation".into());
    }
    Ok(
        json!({"beforeBytes":before["atlasBytes"],"afterBytes":after["atlasBytes"],"texelsChecked":4}),
    )
}

type Command = io::Result<String>;

enum Mode {
    Interactive,
    Check(PathBuf),
    Memory(EventLoopProxy<Command>),
}

fn read_commands(proxy: EventLoopProxy<Command>) {
    for line in io::stdin().lock().lines() {
        let stop = match &line {
            Ok(s) => s.trim() == "quit",
            Err(_) => true,
        };
        if proxy.send_event(line).is_err() || stop {
            return;
        }
    }
    let _ = proxy.send_event(Ok("quit".into()));
}

fn reply(message: Value) -> Result<()> {
    let mut out = io::stdout().lock();
    writeln!(out, "{message}")?;
    out.flush()?;
    Ok(())
}

// These handshakes run before the stdin forwarding thread is started.
fn checkpoint(phase: &str) -> Result<()> {
    reply(json!({"phase":phase}))?;
    if io::stdin().read_line(&mut String::new())? == 0 {
        return Err(format!("Missing acknowledgement for {phase}").into());
    }
    Ok(())
}

fn apply_phase(view: &mut Raster, phase: &str) -> Result<()> {
    match phase {
        "plain" | "bypass" | "release" => view.set_materials("[]")?,
        "filter" | "frosted" | "liquid" => {
            view.set_materials(&lens(phase, HOME, false, LIGHT, None))?;
        }
        "merged" => {
            view.set_materials(&lens("liquid", HOME, false, LIGHT, Some((SECOND, MERGE))))?;
        }
        _ => return Err(format!("Unknown memory command: {phase}").into()),
    }
    view.present_materials()?;
    if phase == "release" {
        view.release_material_cache()?;
    }
    Ok(())
}

// Prepare deterministic inputs ahead of time. Each measurement covers parsing,
// updating the pair and presenting it, including any swapchain backpressure.
fn motion(view: &mut Raster) -> Result<Value> {
    const STEPS: usize = 60;
    const WARMUP: usize = 8;
    let frames: Vec<_> = (0..STEPS)
        .map(|i| {
            let t = std::f32::consts::TAU * i as f32 / STEPS as f32;
            let (sin, cos) = t.sin_cos();
            let primary = (
                HOME.0 + (86. * sin).round() as i32,
                HOME.1 + (68. * sin * cos).round() as i32,
            );
            let secondary = (
                SECOND.0 - (58. * sin).round() as i32,
                SECOND.1 + (42. * cos).round() as i32,
            );
            lens(
                "liquid",
                primary,
                true,
                [0.72 * cos, 0.72 * sin],
                Some((secondary, MERGE)),
            )
        })
        .collect();
    // Warm up with the tail so the measured trajectory begins continuously.
    for frame in &frames[STEPS - WARMUP..] {
        view.set_materials(frame)?;
        view.present_materials()?;
    }
    let mut submit_us = Vec::with_capacity(STEPS);
    view.wait_idle()?;
    let start = Instant::now();
    for frame in &frames {
        let step = Instant::now();
        view.set_materials(frame)?;
        view.present_materials()?;
        submit_us.push(step.elapsed().as_secs_f64() * 1e6);
    }
    view.wait_idle()?;
    let elapsed_us = start.elapsed().as_secs_f64() * 1e6;
    Ok(json!({"phase":"motion","submitUs":submit_us,"elapsedUs":elapsed_us}))
}

fn measure(view: &mut Raster, phase: &str) -> Result<()> {
    let mut row = if phase == "motion" {
        motion(view)?
    } else {
        apply_phase(view, phase)?;
        view.wait_idle()?;
        json!({"phase":phase})
    };
    row["resources"] = serde_json::from_str(&view.resource_stats()?)?;
    row["allocator"] = view.allocator_stats();
    reply(row)
}

struct Demo {
    view: Raster,
    window: Arc<Window>,
    kind: &'static str,
    pos: [(i32, i32); 2],
    paired: bool,
    cursor: (i32, i32),
    grab: Option<(usize, i32, i32)>,
}

impl Demo {
    fn open(el: &ActiveEventLoop, mode: &Mode) -> Result<Self> {
        let size = PhysicalSize::new(W, H);
        let attrs = Window::default_attributes()
            .with_inner_size(size)
            .with_resizable(false)
            .with_visible(false)
            .with_active(matches!(mode, Mode::Interactive))
            .with_enabled_buttons(WindowButtons::CLOSE | WindowButtons::MINIMIZE);
        let window = Arc::new(el.create_window(attrs)?);
        let trace =
            matches!(mode, Mode::Memory(_)) && env::var("NUO_DX12_TRACE").as_deref() == Ok("1");
        if trace {
            checkpoint("window")?;
        }
        let mut view = pollster::block_on(Raster::for_window(
            window.clone(),
            W,
            H,
            W as f32,
            H as f32,
            true,
        ))?;
        if trace {
            checkpoint("renderer")?;
        }
        view.draw(&scene(), "")?;
        let mut demo = Self {
            view,
            window,
            kind: "liquid",
            pos: [HOME, SECOND],
            paired: true,
            cursor: (216, 66),
            grab: None,
        };
        match mode {
            Mode::Check(dir) => {
                check(&mut demo.view, dir)?;
                el.exit();
            }
            Mode::Memory(proxy) => {
                demo.view.wait_idle()?;
                let proxy = proxy.clone();
                thread::Builder::new()
                    .name("materials-input".into())
                    .spawn(move || read_commands(proxy))?;
                reply(json!({
                    "phase":"ready", "pid":std::process::id(),
                    "backend":demo.view.backend(), "adapter":demo.view.adapter(),
                    "allocator":demo.view.allocator_stats()
                }))?;
            }
            Mode::Interactive => {
                demo.title();
                demo.draw()?;
                demo.window.set_visible(true);
                demo.window.request_redraw();
            }
        }
        Ok(demo)
    }
    fn title(&self) {
        self.window.set_title(&format!(
            "Nuo · {}     |     1 Filter    2 Frosted    3 Liquid    M Merge     |     Drag to move",
            self.kind
        ));
    }
    fn draw(&mut self) -> Result<()> {
        let light = [
            (2. * self.cursor.0 as f32 / W as f32 - 1.).clamp(-1., 1.),
            (2. * self.cursor.1 as f32 / H as f32 - 1.).clamp(-1., 1.),
        ];
        self.view.set_materials(&lens(
            self.kind,
            self.pos[0],
            self.grab.is_some(),
            light,
            self.paired.then_some((self.pos[1], MERGE)),
        ))?;
        self.window.pre_present_notify();
        self.view.present_materials()?;
        Ok(())
    }
    fn event(&mut self, el: &ActiveEventLoop, event: WindowEvent) -> Result<()> {
        match event {
            WindowEvent::CloseRequested => el.exit(),
            WindowEvent::RedrawRequested => return self.draw(),
            WindowEvent::KeyboardInput { event, .. } if event.state.is_pressed() => {
                match event.logical_key.as_ref() {
                    Key::Named(NamedKey::Escape) => el.exit(),
                    Key::Character("1") => self.kind = KINDS[0],
                    Key::Character("2") => self.kind = KINDS[1],
                    Key::Character("3") => self.kind = KINDS[2],
                    Key::Character("m" | "M") if !event.repeat => {
                        self.paired = self.kind != "liquid" || !self.paired;
                        self.kind = "liquid";
                    }
                    _ => return Ok(()),
                }
                self.grab = None;
                self.title();
            }
            WindowEvent::CursorMoved { position, .. } => {
                self.cursor = (position.x as i32, position.y as i32);
                if let Some((i, dx, dy)) = self.grab {
                    let (w, h) = if i == 0 { LENS } else { (DIAMETER, DIAMETER) };
                    self.pos[i] = (
                        (self.cursor.0 - dx).clamp(0, W as i32 - w),
                        (self.cursor.1 - dy).clamp(0, H as i32 - h),
                    );
                } else if self.kind != "liquid" {
                    return Ok(());
                }
            }
            WindowEvent::MouseInput {
                button: MouseButton::Left,
                state: ElementState::Pressed,
                ..
            } => {
                // Hit the smaller disc first so it can be separated even
                // when it is completely inside the larger lens.
                for (i, w, h, r) in [
                    (1, DIAMETER, DIAMETER, DIAMETER / 2),
                    (0, LENS.0, LENS.1, 72),
                ] {
                    if i == 1 && (!self.paired || self.kind != "liquid") {
                        continue;
                    }
                    let dx = self.cursor.0 - self.pos[i].0;
                    let dy = self.cursor.1 - self.pos[i].1;
                    let corner_x = dx - dx.clamp(r, w - r);
                    let corner_y = dy - dy.clamp(r, h - r);
                    if corner_x * corner_x + corner_y * corner_y <= r * r {
                        self.grab = Some((i, dx, dy));
                        break;
                    }
                }
            }
            WindowEvent::MouseInput {
                button: MouseButton::Left,
                state: ElementState::Released,
                ..
            }
            | WindowEvent::Focused(false) => self.grab = None,
            _ => return Ok(()),
        }
        self.window.request_redraw();
        Ok(())
    }
}

struct App {
    demo: Option<Demo>,
    mode: Mode,
    status: Result<()>,
}

impl ApplicationHandler<Command> for App {
    fn resumed(&mut self, el: &ActiveEventLoop) {
        if self.demo.is_none() {
            match Demo::open(el, &self.mode) {
                Ok(demo) => self.demo = Some(demo),
                Err(e) => {
                    self.status = Err(e);
                    el.exit();
                }
            }
        }
    }
    fn user_event(&mut self, el: &ActiveEventLoop, command: Command) {
        if el.exiting() {
            return;
        }
        let result = match (command, &mut self.demo) {
            (Ok(line), _) if line.trim() == "quit" => return el.exit(),
            (Ok(line), Some(demo)) => measure(&mut demo.view, line.trim()),
            (Err(e), _) => Err(e.into()),
            _ => Err("Memory command before initialization".into()),
        };
        if let Err(e) = result {
            self.status = Err(e);
            el.exit();
        }
    }
    fn window_event(&mut self, el: &ActiveEventLoop, id: WindowId, event: WindowEvent) {
        // Winit may request a redraw even for a hidden window. The normal
        // redraw path would allocate liquid effects before the plain sample.
        if matches!(self.mode, Mode::Memory(_)) {
            if matches!(event, WindowEvent::CloseRequested | WindowEvent::Destroyed) {
                el.exit();
            }
            return;
        }
        if !el.exiting()
            && let Some(demo) = &mut self.demo
            && demo.window.id() == id
            && let Err(e) = demo.event(el, event)
        {
            self.status = Err(e);
            el.exit();
        }
    }
}

fn main() -> Result<()> {
    const USAGE: &str = "Usage: materials [--check [directory] | --memory]";
    let mut args = env::args_os().skip(1);
    let event_loop = EventLoop::<Command>::with_user_event().build()?;
    let mode = match args.next() {
        None => Mode::Interactive,
        Some(arg) if arg == "--memory" => Mode::Memory(event_loop.create_proxy()),
        Some(arg) if arg == "--check" => Mode::Check(
            args.next()
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("build/materials-windows")),
        ),
        _ => return Err(USAGE.into()),
    };
    if args.next().is_some() {
        return Err(USAGE.into());
    }
    let mut app = App {
        demo: None,
        mode,
        status: Ok(()),
    };
    event_loop.run_app(&mut app)?;
    app.status
}
