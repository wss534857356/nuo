#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod clipboard;
use nuo_renderer::Raster;
use nuo_studio::{H, Studio, W};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, BufRead, Write},
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};
use winit::{
    application::ApplicationHandler,
    dpi::{PhysicalPosition, PhysicalSize},
    event::{ElementState, Ime, MouseButton, MouseScrollDelta, WindowEvent},
    event_loop::{ActiveEventLoop, ControlFlow, EventLoop},
    keyboard::{Key, ModifiersState, NamedKey},
    window::{Window, WindowId},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const SIZE: PhysicalSize<u32> = PhysicalSize::new(W as u32, H as u32);
// Keep the existing desktop composition, but let the monitor supply the
// physical pixel density. Leave space for the title bar and taskbar.
fn display_size(window: &Window, dpi: f64) -> PhysicalSize<u32> {
    let mut scale = (dpi as f32).min(3.);
    if let Some(screen) = window.current_monitor() {
        let dims = screen.size();
        scale = scale
            .min((dims.width as f32 - 32. * scale) / W)
            .min((dims.height as f32 - 96. * scale) / H);
    }
    let scale = scale.max(0.5);
    PhysicalSize::new((W * scale).round() as u32, (H * scale).round() as u32)
}
struct App {
    last_frame: Option<Instant>,
    window: Option<Arc<Window>>,
    studio: Option<Studio>,
    cursor: (f32, f32),
    mods: ModifiersState,
    drag: bool,
    ime: bool,
    preedit: bool,
    last: Option<(Instant, f32, f32)>,
    down: (f32, f32),
    mode: String,
    store: Option<PathBuf>,
    save_at: Option<Instant>,
    error: Option<String>,
}

fn reply(app: &Studio) -> Result<()> {
    let mut msg: Value = serde_json::from_str(&app.inspect())?;
    msg["pid"] = json!(std::process::id());
    msg["backend"] = json!(app.surface().backend());
    msg["adapter"] = json!(app.surface().adapter());
    let mut out = io::stdout().lock();
    writeln!(out, "{msg}")?;
    out.flush()?;
    Ok(())
}

// Test-only line protocol. Interactive sessions never open stdin/stdout.
fn probe(app: &mut Studio, memory: bool) -> Result<()> {
    app.surface().wait_idle()?;
    reply(app)?;
    for line in io::stdin().lock().lines() {
        let line = line?;
        if line == "quit" || memory {
            break;
        }
        let packet: Value = serde_json::from_str(&line)?;
        let a = packet.get("event").unwrap_or(&packet);
        let s = |i: usize| a[i].as_str().unwrap_or("");
        let f = |i: usize| a[i].as_f64().unwrap_or(0.) as f32;
        let b = |i: usize| a[i].as_bool().unwrap_or(false);
        match s(0) {
            "tab" => app.switch(f(1) as usize),
            "key" => app.key(s(1), b(2), b(3)),
            "text" => app.text(s(1)),
            "shift" => app.shift(b(1)),
            "wheel" => app.wheel(f(1), f(2), f(3)),
            "blur" => app.blur(),
            "composition" => app.composition(s(1)),
            "capture" => fs::write("studio.rgba", app.surface().capture()?)?,
            "roundtrip" => {
                let data = app.save();
                app.load(&data)
            }
            kind => app.pointer(kind, f(1), f(2)),
        }
        if let Some(ms) = packet.get("dt").and_then(Value::as_f64) {
            app.tick(
                ms as f32,
                packet
                    .get("reduced")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            )?;
        } else {
            app.render()?;
        }
        reply(app)?;
    }
    Ok(())
}

impl App {
    fn save(&mut self) {
        self.save_at = None;
        if let (Some(path), Some(app)) = (&self.store, &self.studio) {
            let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
            if let Err(e) = fs::create_dir_all(path.parent().unwrap())
                .and_then(|_| fs::write(&tmp, app.save()))
                .and_then(|_| fs::rename(&tmp, path))
            {
                if let Some(w) = &self.window {
                    w.set_title(&format!("Nuo Studio · 保存失败 {e}"))
                }
            }
        }
    }
    fn open(&mut self, el: &ActiveEventLoop) -> Result<()> {
        let hidden = matches!(self.mode.as_str(), "--memory" | "--probe");
        let window = Arc::new(
            el.create_window(
                Window::default_attributes()
                    .with_inner_size(SIZE)
                    .with_title("Nuo Studio · 白板 / 文档 / 动态 / 短片")
                    .with_resizable(false)
                    .with_visible(false)
                    .with_active(!hidden),
            )?,
        );
        if !hidden {
            let _ = window.request_inner_size(display_size(&window, window.scale_factor()));
        }
        let size = window.inner_size();
        let gpu = pollster::block_on(Raster::for_window(
            window.clone(),
            size.width,
            size.height,
            W,
            H,
            true,
        ))?;
        let mut app = Studio::new(
            gpu,
            include_bytes!("../../fonts/board/Board.ttf").to_vec(),
            self.mode == "--memory" || self.mode == "--all",
        )?;
        if let Some(path) = &self.store
            && let Ok(data) = fs::read_to_string(path)
        {
            app.load(&data)
        }
        match self.mode.as_str() {
            "--doc" => app.switch(1),
            "--feed" => app.switch(2),
            "--video" => app.switch(3),
            _ => {}
        }
        app.render()?;
        if hidden {
            probe(&mut app, self.mode == "--memory")?;
            el.exit()
        } else {
            window.set_visible(true);
            window.request_redraw();
            self.window = Some(window);
            self.studio = Some(app);
        }
        Ok(())
    }
    fn input(&mut self, el: &ActiveEventLoop, event: WindowEvent) -> Result<()> {
        let (Some(app), Some(w)) = (&mut self.studio, &self.window) else {
            return Ok(());
        };
        let (x, y) = self.cursor;
        let [width, height] = app.surface().target_size();
        let (sx, sy) = (width as f32 / W, height as f32 / H);
        let mut persist = false;
        match event {
            WindowEvent::CloseRequested => {
                el.exit();
                return Ok(());
            }
            WindowEvent::RedrawRequested => {
                if w.inner_size().width == 0 {
                    return Ok(());
                }
                w.pre_present_notify();
                if app.dirty() {
                    let now = Instant::now();
                    let elapsed = self
                        .last_frame
                        .map_or(16.67, |old| now.duration_since(old).as_secs_f32() * 1000.);
                    app.tick(elapsed, reduce_motion())?;
                    self.last_frame = app.dirty().then_some(now);
                } else {
                    app.surface().redraw()?
                }
                let pos = app.caret();
                if self.ime != !pos.is_empty() {
                    self.ime = !pos.is_empty();
                    w.set_ime_allowed(self.ime);
                }
                if let [x, y, h] = pos.as_slice() {
                    w.set_ime_cursor_area(
                        PhysicalPosition::new(*x * sx, *y * sy),
                        PhysicalSize::new(2. * sx, *h * sy),
                    )
                }
            }
            WindowEvent::ModifiersChanged(m) => {
                self.mods = m.state();
                app.shift(self.mods.shift_key())
            }
            WindowEvent::CursorMoved { position, .. } => {
                self.cursor = (position.x as f32 / sx, position.y as f32 / sy);
                app.pointer("move", self.cursor.0, self.cursor.1);
                w.set_cursor(if app.hover() {
                    winit::window::CursorIcon::Pointer
                } else {
                    winit::window::CursorIcon::Default
                });
            }
            WindowEvent::CursorLeft { .. } if !self.drag => app.pointer("leave", 0., 0.),
            WindowEvent::MouseInput {
                button: MouseButton::Left,
                state,
                ..
            } => {
                if state.is_pressed() {
                    self.drag = true;
                    self.down = (x, y);
                    app.pointer("down", x, y)
                } else if self.drag {
                    self.drag = false;
                    app.pointer("up", x, y);
                    if (x - self.down.0).hypot(y - self.down.1) < 4. {
                        let now = Instant::now();
                        if self.last.take().is_some_and(|(t, u, v)| {
                            now.duration_since(t) < Duration::from_millis(470)
                                && (x - u).hypot(y - v) < 5.
                        }) {
                            app.pointer("double", x, y);
                        } else {
                            self.last = Some((now, x, y))
                        }
                    } else {
                        self.last = None
                    }
                    persist = true;
                }
            }
            WindowEvent::MouseWheel { delta, .. } => app.wheel(
                x,
                y,
                match delta {
                    MouseScrollDelta::LineDelta(_, dy) => -dy * 54.,
                    MouseScrollDelta::PixelDelta(p) => -p.y as f32 / sy,
                },
            ),
            WindowEvent::Ime(Ime::Preedit(s, _)) => {
                self.preedit = !s.is_empty();
                app.composition(&s)
            }
            WindowEvent::Ime(Ime::Commit(s)) => {
                self.preedit = false;
                app.composition("");
                app.text(&s);
                persist = true
            }
            WindowEvent::Ime(Ime::Disabled) => {
                self.preedit = false;
                app.composition("")
            }
            WindowEvent::KeyboardInput { event, .. }
                if event.state == ElementState::Pressed && !self.preedit =>
            {
                let ctrl = self.mods.control_key();
                let shift = self.mods.shift_key();
                let key = match &event.logical_key {
                    Key::Character(s) if ctrl => s.to_lowercase(),
                    Key::Named(NamedKey::Space) if !ctrl => " ".into(),
                    Key::Named(k) => format!("{k:?}"),
                    _ => String::new(),
                };
                if ctrl {
                    match key.as_str() {
                        "v" => {
                            if let Some(s) = clipboard::read(w) {
                                app.text(&s)
                            }
                        }
                        "x" | "c" => {
                            if clipboard::write(w, &app.selection()) && key == "x" {
                                app.cut()
                            }
                        }
                        _ => app.key(&key, true, shift),
                    }
                } else if key == " " && app.caret().is_empty() {
                    app.key(" ", false, shift)
                } else if !key.is_empty() && key != " " {
                    app.key(&key, false, shift)
                } else if let Some(s) = &event.text
                    && s.chars().all(|c| !c.is_control())
                {
                    app.text(s)
                }
                persist = true
            }
            WindowEvent::Focused(false) => {
                self.drag = false;
                self.preedit = false;
                self.last = None;
                app.blur();
                persist = true
            }
            WindowEvent::ScaleFactorChanged {
                mut inner_size_writer,
                scale_factor,
            } => inner_size_writer.request_inner_size(display_size(w, scale_factor))?,
            WindowEvent::Resized(size) if size.width > 0 && size.height > 0 => {
                app.resize(size.width, size.height)?;
            }
            _ => {}
        }
        if persist {
            self.save_at = Some(Instant::now() + Duration::from_millis(450))
        }
        if app.dirty() {
            w.request_redraw()
        }
        Ok(())
    }
}
impl ApplicationHandler for App {
    fn resumed(&mut self, el: &ActiveEventLoop) {
        if self.window.is_none()
            && let Err(e) = self.open(el)
        {
            self.error = Some(e.to_string());
            el.exit()
        }
    }
    fn window_event(&mut self, el: &ActiveEventLoop, _: WindowId, e: WindowEvent) {
        if let Err(e) = self.input(el, e) {
            self.error = Some(e.to_string());
            el.exit()
        }
    }
    fn about_to_wait(&mut self, el: &ActiveEventLoop) {
        if self.save_at.is_some_and(|t| t <= Instant::now()) {
            self.save()
        }
        el.set_control_flow(
            self.save_at
                .map(ControlFlow::WaitUntil)
                .unwrap_or(ControlFlow::Wait),
        )
    }
    fn exiting(&mut self, _: &ActiveEventLoop) {
        if let Some(app) = self.studio.as_mut() {
            app.blur()
        }
        if self.error.is_none() {
            self.save()
        }
    }
}

fn reduce_motion() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SPI_GETCLIENTAREAANIMATION, SystemParametersInfoW,
    };
    let mut enabled = 1i32;
    // SAFETY: SPI_GETCLIENTAREAANIMATION writes one Win32 BOOL to pvParam.
    let ok = unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            (&mut enabled as *mut i32).cast(),
            0,
        )
    };
    ok != 0 && enabled == 0
}
fn main() -> Result<()> {
    let mode = env::args().nth(1).unwrap_or_default();
    let store = if matches!(mode.as_str(), "--memory" | "--probe" | "--temporary") {
        None
    } else {
        env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Nuo/Studio/workspace-v1.json"))
    };
    let mut app = App {
        last_frame: None,
        window: None,
        studio: None,
        cursor: (0., 0.),
        mods: ModifiersState::empty(),
        drag: false,
        ime: false,
        preedit: false,
        last: None,
        down: (0., 0.),
        mode,
        store,
        save_at: None,
        error: None,
    };
    EventLoop::new()?.run_app(&mut app)?;
    if let Some(e) = app.error {
        return Err(e.into());
    }
    Ok(())
}
