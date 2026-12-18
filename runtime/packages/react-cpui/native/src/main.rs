use cpui::{App, AppControl, Options, Ui};
use react_cpui::Commit;
use std::io::{self, BufRead, Write};
use std::sync::mpsc::{self, Receiver};

struct Desktop {
    current: Commit,
    input: Option<Receiver<Commit>>,
}

impl App for Desktop {
    fn update(&mut self, app: &mut AppControl<'_>) {
        if app.windows().is_empty() {
            app.quit();
            return;
        }
        let rx = self.input.get_or_insert_with(|| {
            let (tx, rx) = mpsc::channel();
            let wake = app.waker();
            std::thread::spawn(move || {
                for line in io::stdin().lock().lines() {
                    let Ok(line) = line else { break };
                    let next = match Commit::parse(&line) {
                        Ok(frame) => frame,
                        Err(e) => {
                            eprintln!("Invalid React commit: {e}");
                            break;
                        }
                    };
                    if tx.send(next).is_err() {
                        return;
                    }
                    wake.wake();
                }
                drop(tx);
                wake.wake();
            });
            rx
        });
        loop {
            match rx.try_recv() {
                Ok(next) => self.current.replace(next),
                Err(mpsc::TryRecvError::Empty) => break,
                Err(mpsc::TryRecvError::Disconnected) => {
                    app.quit();
                    break;
                }
            }
        }
    }

    fn ui(&mut self, ui: &mut Ui<'_>) {
        if let Some(batch) = self.current.draw(ui) {
            let mut out = io::stdout().lock();
            if writeln!(out, "{batch}").and_then(|_| out.flush()).is_err() {
                ui.quit();
            }
        }
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut first = String::new();
    io::stdin().read_line(&mut first)?;
    let current = Commit::parse(&first)?;
    let title = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "React CPUI".into());
    let options = Options::new(title).size(840, 620).min_size(800, 600);
    cpui::run(
        options,
        Desktop {
            current,
            input: None,
        },
    )?;
    Ok(())
}
