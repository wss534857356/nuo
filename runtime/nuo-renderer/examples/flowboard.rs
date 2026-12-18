//! Winit presentation and input for the Node-hosted React Flowboard demo.
//! The renderer owns the swapchain and retained pixels. Only the UI thread
//! touches either of them, including in hidden capture mode.
use nuo_renderer::Raster;
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::sync::Arc;
use std::{env, fs, thread};
use winit::application::ApplicationHandler;
use winit::dpi::{PhysicalPosition, PhysicalSize};
use winit::event::{ElementState, MouseButton, WindowEvent};
use winit::event_loop::{ActiveEventLoop, EventLoop, EventLoopProxy};
use winit::keyboard::{Key, NamedKey};
use winit::window::{Window, WindowButtons, WindowId};

const SIZE: PhysicalSize<u32> = PhysicalSize::new(1140, 740);
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

struct Options {
    logical: (f32, f32),
    incremental: bool,
    output: Option<PathBuf>,
}

impl Options {
    fn parse() -> Result<Self> {
        let mut options = Self {
            logical: (SIZE.width as f32, SIZE.height as f32),
            incremental: true,
            output: None,
        };
        let mut args = env::args_os().skip(1);
        while let Some(arg) = args.next() {
            match arg.to_str() {
                Some("--all") => options.logical = (4160., 1760.),
                Some("--full") => options.incremental = false,
                Some("--verify") => {
                    let dir = args.next().ok_or("--verify requires a capture directory")?;
                    options.output = Some(PathBuf::from(dir));
                }
                _ => return Err("Usage: flowboard [--all] [--full] [--verify directory]".into()),
            }
        }
        if let Some(dir) = &options.output {
            fs::create_dir_all(dir)?;
        }
        Ok(options)
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Command {
    Asset {
        id: u32,
        width: u32,
        height: u32,
        rgba: Vec<u8>,
    },
    Draw {
        seq: u64,
        frame: String,
        patch: String,
    },
    Capture {
        name: String,
    },
    Close,
}

type Input = std::result::Result<Command, String>;

fn read_commands(proxy: EventLoopProxy<Input>) {
    for line in io::stdin().lock().lines() {
        let input = line
            .map_err(|e| e.to_string())
            .and_then(|s| serde_json::from_str(&s).map_err(|e| e.to_string()));
        let stop = matches!(input, Err(_) | Ok(Command::Close));
        if proxy.send_event(input).is_err() || stop {
            return;
        }
    }
    // The parent may exit without an explicit close.
    let _ = proxy.send_event(Ok(Command::Close));
}

fn send(message: Value) -> Result<()> {
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, &message)?;
    out.write_all(b"\n")?;
    out.flush()?;
    Ok(())
}

struct Viewer {
    renderer: Raster,
    window: Arc<Window>,
    output: Option<PathBuf>,
    scale: f64,
    offset: (f64, f64),
    cursor: Option<PhysicalPosition<f64>>,
    dragging: bool,
    presented: bool,
}

impl Viewer {
    fn create(events: &ActiveEventLoop, options: &Options) -> Result<Self> {
        let attrs = Window::default_attributes()
            .with_title("Nuo Flowboard · wgpu")
            .with_inner_size(SIZE)
            .with_min_inner_size(SIZE)
            .with_max_inner_size(SIZE)
            .with_resizable(false)
            .with_enabled_buttons(WindowButtons::CLOSE | WindowButtons::MINIMIZE)
            .with_visible(false)
            .with_active(options.output.is_none());
        let window = Arc::new(events.create_window(attrs)?);
        let (w, h) = options.logical;
        let renderer = pollster::block_on(Raster::for_window(
            window.clone(),
            SIZE.width,
            SIZE.height,
            w,
            h,
            options.incremental,
        ))?;
        let (width, height) = (f64::from(SIZE.width), f64::from(SIZE.height));
        let scale = (width / f64::from(w)).min(height / f64::from(h));
        let offset = (
            (width - f64::from(w) * scale) / 2.,
            (height - f64::from(h) * scale) / 2.,
        );
        send(json!({
            "type": "ready", "backend": renderer.backend(), "adapter": renderer.adapter()
        }))?;
        Ok(Self {
            renderer,
            window,
            output: options.output.clone(),
            scale,
            offset,
            cursor: None,
            dragging: false,
            presented: false,
        })
    }

    fn command(&mut self, events: &ActiveEventLoop, command: Command) -> Result<()> {
        match command {
            Command::Close => events.exit(),
            Command::Asset {
                id,
                width,
                height,
                rgba,
            } => {
                self.renderer.asset(id, width, height, &rgba)?;
            }
            Command::Draw { seq, frame, patch } => {
                if !self.presented && frame.is_empty() {
                    return Err("Expected a full scene before the first patch".into());
                }
                self.window.pre_present_notify();
                let stats: Value = serde_json::from_str(&self.renderer.draw(&frame, &patch)?)?;
                if !self.presented {
                    self.presented = true;
                    if self.output.is_none() {
                        self.window.set_visible(true);
                        self.window.request_redraw();
                    }
                }
                send(json!({"type":"present", "seq":seq, "stats":stats}))?;
            }
            Command::Capture { name } => {
                let dir = self.output.as_ref().ok_or("Capture requires --verify")?;
                if !self.presented
                    || name.is_empty()
                    || name.len() > 64
                    || !name
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
                {
                    return Err("Expected a presented frame and a simple capture name".into());
                }
                let pixels = self.renderer.capture()?;
                if pixels.len() != (4 * SIZE.width * SIZE.height) as usize {
                    return Err("Expected tightly packed RGBA8 data".into());
                }
                fs::write(dir.join(format!("{name}.rgba")), pixels)?;
                send(json!({"type":"captured", "name":name}))?;
            }
        }
        Ok(())
    }

    fn pointer(&mut self, phase: &str) -> Result<()> {
        let Some(p) = self.cursor else { return Ok(()) };
        if self.output.is_some() || !self.presented {
            return Ok(());
        }
        match (phase, self.dragging) {
            ("down", false) => self.dragging = true,
            ("move", true) => {}
            ("up" | "cancel", true) => self.dragging = false,
            _ => return Ok(()),
        }
        send(json!({
            "type":"pointer", "phase":phase,
            "x":(p.x - self.offset.0) / self.scale, "y":(p.y - self.offset.1) / self.scale
        }))
    }

    fn event(&mut self, events: &ActiveEventLoop, event: WindowEvent) -> Result<()> {
        match event {
            WindowEvent::CloseRequested | WindowEvent::Destroyed => events.exit(),
            WindowEvent::RedrawRequested if self.presented => {
                let size = self.window.inner_size();
                if size.width != 0 && size.height != 0 {
                    self.window.pre_present_notify();
                    self.renderer.redraw()?;
                }
            }
            WindowEvent::ScaleFactorChanged {
                mut inner_size_writer,
                ..
            } => {
                inner_size_writer.request_inner_size(SIZE)?;
            }
            WindowEvent::Resized(size) if size.width > 0 && size.height > 0 => {
                if size != SIZE {
                    let _ = self.window.request_inner_size(SIZE);
                }
                self.window.request_redraw();
            }
            WindowEvent::Occluded(false) => self.window.request_redraw(),
            // Winit uses mouse capture on Windows. Keep tracking outside the
            // client area until release, even after a CursorLeft event.
            WindowEvent::CursorMoved { position, .. } => {
                self.cursor = Some(position);
                self.pointer("move")?;
            }
            WindowEvent::MouseInput {
                button: MouseButton::Left,
                state,
                ..
            } => {
                self.pointer(if state.is_pressed() { "down" } else { "up" })?;
            }
            WindowEvent::KeyboardInput { event, .. }
                if event.state == ElementState::Pressed
                    && event.logical_key == Key::Named(NamedKey::Escape) =>
            {
                self.pointer("cancel")?;
            }
            WindowEvent::Focused(false) | WindowEvent::Resized(_) | WindowEvent::Occluded(true) => {
                self.pointer("cancel")?;
            }
            _ => {}
        }
        Ok(())
    }
}

struct App {
    options: Options,
    viewer: Option<Viewer>,
    status: Result<()>,
}

impl App {
    fn fail(&mut self, events: &ActiveEventLoop, error: Box<dyn std::error::Error>) {
        self.status = Err(error);
        events.exit();
    }
}

impl ApplicationHandler<Input> for App {
    fn resumed(&mut self, events: &ActiveEventLoop) {
        if let Some(viewer) = &self.viewer {
            viewer.window.request_redraw();
            return;
        }
        match Viewer::create(events, &self.options) {
            Ok(viewer) => self.viewer = Some(viewer),
            Err(e) => self.fail(events, e),
        }
    }

    fn user_event(&mut self, events: &ActiveEventLoop, input: Input) {
        if events.exiting() {
            return;
        }
        let result = match (&mut self.viewer, input) {
            (_, Err(message)) => Err(message.into()),
            (Some(viewer), Ok(command)) => viewer.command(events, command),
            (None, _) => Err("Window has not resumed".into()),
        };
        if let Err(e) = result {
            self.fail(events, e);
        }
    }

    fn window_event(&mut self, events: &ActiveEventLoop, id: WindowId, event: WindowEvent) {
        if events.exiting() {
            return;
        }
        if let Some(viewer) = &mut self.viewer
            && viewer.window.id() == id
            && let Err(e) = viewer.event(events, event)
        {
            self.fail(events, e);
        }
    }
}

fn main() -> Result<()> {
    let mut app = App {
        options: Options::parse()?,
        viewer: None,
        status: Ok(()),
    };
    let event_loop = EventLoop::<Input>::with_user_event().build()?;
    let proxy = event_loop.create_proxy();
    thread::Builder::new()
        .name("flowboard-input".into())
        .spawn(move || read_commands(proxy))?;
    event_loop.run_app(&mut app)?;
    app.status
}
