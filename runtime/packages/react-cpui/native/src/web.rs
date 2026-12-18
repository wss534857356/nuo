use crate::Commit;
use cpui::{App, AppControl, FontSpec, Options, Ui, Waker};
use std::cell::RefCell;
use wasm_bindgen::prelude::*;

#[derive(Default)]
struct Pending {
    latest: Option<Commit>,
    wake: Option<Waker>,
}

thread_local! {
    static NEXT: RefCell<Pending> = RefCell::default();
}

struct Browser {
    current: Commit,
    emit: js_sys::Function,
}

impl App for Browser {
    fn update(&mut self, app: &mut AppControl<'_>) {
        NEXT.with_borrow_mut(|state| {
            state.wake.get_or_insert_with(|| app.waker());
            if let Some(commit) = state.latest.take() {
                self.current.replace(commit);
            }
        });
    }

    fn ui(&mut self, ui: &mut Ui<'_>) {
        if let Some(batch) = self.current.draw(ui) {
            // JS schedules dispatch in a microtask outside this frame.
            if let Err(err) = self.emit.call1(&JsValue::NULL, &batch.into()) {
                wasm_bindgen::throw_val(err);
            }
        }
    }
}

#[wasm_bindgen]
pub fn mount(canvas_id: &str, initial: &str, emit: js_sys::Function) -> Result<(), JsValue> {
    let app = Browser {
        current: Commit::parse(initial)?,
        emit,
    };
    let options = Options::new("React CPUI")
        .canvas(canvas_id)
        .font(FontSpec::Bytes(include_bytes!(
            "../../fonts/Inter-Regular.ttf"
        )))
        .font(FontSpec::Bytes(include_bytes!(
            "../../fonts/Inter-SemiBold.ttf"
        )));
    cpui::run(options, app).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn submit(json: &str) -> Result<(), JsValue> {
    let next = Commit::parse(json)?;
    let waker = NEXT.with_borrow_mut(|state| {
        state.latest = Some(next);
        state.wake.clone()
    });
    if let Some(waker) = waker {
        waker.wake();
    }
    Ok(())
}
