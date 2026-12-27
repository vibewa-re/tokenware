//! The panel a click on the tray icon opens: the endpoint, the token and how the last save went.
//! Follows the page: ../../public/style.css

use std::time::{Duration, Instant};

use rune::{
    Color, Cursor, Cx, DisplayTarget, El, Key, KeyEvent, KeyPolicy, OverlayHandle,
    OverlayPlacement, OverlaySpec, SecretInput, TextEdit, Tx, col, el, text, text_input,
    tok::{Family, TextStyle},
};

use crate::config::Config;

pub const SIZE: (f32, f32) = (440.0, 348.0);
/// Between the panel and the tray icon, or the edges of the screen.
const GAP: f32 = 8.0;
/// Clicking the icon while the panel is open first takes the panel's focus, which hides it.
/// The click itself arrives a moment later, and mustn't open it again.
const SAME_CLICK: Duration = Duration::from_millis(300);

const INK: u32 = 0x111111;
const MUTED: u32 = 0x6b6b6b;
const PAPER: u32 = 0xffffff;
const FOCUS: u32 = 0x3b82f6;
const FONT: TextStyle = TextStyle {
    family: Family::Named("Jersey 10"),
    line_height: 28.0,
    tracking: 1.0,
    ..TextStyle::new(18.6667, 400.0)
};

/// Saves an endpoint and token, tries them out, and reports back with [`Panel::saved`].
pub type Save = fn(String, String, OverlayHandle<Panel>);

pub struct Panel {
    url: TextEdit,
    token: SecretInput,
    status: String,
    saving: bool,
    open: bool,
    hidden_at: Option<Instant>,
    save: Save,
    handle: Option<OverlayHandle<Panel>>,
}

impl Panel {
    pub fn new(save: Save) -> Self {
        Self {
            url: TextEdit::new(""),
            token: SecretInput::empty(),
            status: String::new(),
            saving: false,
            open: false,
            hidden_at: None,
            save,
            handle: None,
        }
    }

    pub fn connect(&mut self, handle: OverlayHandle<Self>) {
        self.handle = Some(handle);
    }

    /// The tray icon was clicked. `icon` is where it is, where the system tells.
    pub fn toggle(&mut self, icon: Option<[i32; 4]>) {
        if self.open {
            return self.hide();
        }
        if self.hidden_at.is_some_and(|at| at.elapsed() < SAME_CLICK) {
            return;
        }
        if !self.saving {
            self.load(Config::load());
        }
        self.open = true;
        if let Some(handle) = &self.handle {
            let (display, placement) = place(icon);
            handle.set_display(display);
            handle.set_placement(Some(placement));
            handle.show();
            handle.request_keys();
        }
    }

    fn hide(&mut self) {
        self.open = false;
        self.hidden_at = Some(Instant::now());
        if let Some(handle) = &self.handle {
            handle.hide();
        }
    }

    fn load(&mut self, config: Result<Config, String>) {
        self.status.clear();
        match config {
            Ok(config) => {
                self.url = TextEdit::new(config.url.unwrap_or_default());
                self.token = SecretInput::new(config.token.unwrap_or_default());
            }
            Err(error) => self.status = error,
        }
    }

    fn submit(&mut self) {
        if self.saving {
            return;
        }
        let Some(handle) = self.handle.clone() else {
            return;
        };
        self.saving = true;
        self.status = "Pushing…".into();
        let token = self.token.expose_secret(str::to_owned);
        (self.save)(self.url.text.clone(), token, handle);
    }

    pub fn saved(&mut self, result: Result<u64, String>) {
        self.saving = false;
        self.status = match result {
            Ok(1) => "Pushed 1 day of usage.".into(),
            Ok(days) => format!("Pushed {days} days of usage."),
            Err(error) => error,
        };
    }
}

pub fn spec() -> OverlaySpec<Panel> {
    let mut spec = OverlaySpec::new("Tokenware", SIZE, view)
        .interactive(true)
        .release_gpu_when_hidden()
        .on_focus(|panel, focused, _| {
            if !focused && panel.open {
                panel.hide();
            }
        })
        .on_key(on_key)
        .scenes(&[
            ("empty", |_| {}),
            ("pushed", |panel| {
                panel.url = TextEdit::new("https://tokens.example.com");
                panel.token = SecretInput::new("exampletoken");
                panel.saved(Ok(42));
            }),
            ("pushing", |panel| {
                panel.url = TextEdit::new("https://tokens.example.com");
                panel.token = SecretInput::new("exampletoken");
                panel.saving = true;
                panel.status = "Pushing…".into();
            }),
            ("failed", |panel| {
                panel.url = TextEdit::new("https://tokens.example.com");
                panel.saved(Err(
                    "Can't reach https://tokens.example.com: connection refused".into(),
                ));
            }),
        ]);
    spec.options.keys = KeyPolicy::OnDemand;
    spec
}

fn on_key(panel: &mut Panel, event: &KeyEvent, _: &mut Tx) -> bool {
    let escape = event.key == Key::Escape;
    if escape {
        panel.hide();
    }
    escape
}

fn view(panel: &Panel, _: &mut Cx<Panel>) -> El {
    let label = |name| text(name).font(FONT).color(Color::srgb(MUTED));
    let field = |input: El| {
        el().w_full()
            .h(40.0)
            .px(12.0)
            .center_y()
            .border(2.0, Color::srgb(INK))
            .child(
                input
                    .single_line()
                    .w_full()
                    .color(Color::srgb(INK))
                    .on_submit(|panel: &mut Panel, _| panel.submit()),
            )
    };
    let button = el()
        .key("save")
        .role("button")
        .label("Save")
        .focusable(true)
        .disabled(panel.saving)
        .h(40.0)
        .px(24.0)
        .center()
        .fill(Color::srgb(INK))
        .opacity(if panel.saving { 0.5 } else { 1.0 })
        .cursor(Cursor::Pointer)
        .focus_ring(2.0, 0.0, Color::srgb(FOCUS))
        .on_press(|panel: &mut Panel| panel.submit())
        .child(text("Save").font(FONT).color(Color::srgb(PAPER)));

    col()
        .key("panel")
        .w_full()
        .h_full()
        .px(30.0)
        .py(22.0)
        .fill(Color::srgb(PAPER))
        .border(2.0, Color::srgb(INK))
        .items_start()
        .child(label("Endpoint"))
        .child(
            field(
                text_input(&panel.url, FONT)
                    .key("url")
                    .label("Endpoint")
                    .placeholder("https://", Color::srgb(MUTED))
                    .on_edit(|panel: &mut Panel| &mut panel.url),
            )
            .focus_ring_for("url", 2.0, 0.0, Color::srgb(FOCUS))
            .mt(4.0),
        )
        .child(label("Token").mt(16.0))
        .child(
            field(
                text_input(panel.token.as_secure_edit(), FONT)
                    .key("token")
                    .label("Token")
                    .on_secret_edit(|panel: &mut Panel| &mut panel.token),
            )
            .focus_ring_for("token", 2.0, 0.0, Color::srgb(FOCUS))
            .mt(4.0),
        )
        .child(button.mt(16.0))
        .child(
            text(panel.status.as_str())
                .key("status")
                .role("status")
                .font(FONT)
                .color(Color::srgb(INK))
                .w_full()
                .wrap()
                .mt(12.0),
        )
}

/// Next to the icon, or next to the pointer that just clicked it.
fn place(icon: Option<[i32; 4]>) -> (DisplayTarget, OverlayPlacement) {
    let displays = rune::displays();
    let found = icon.and_then(|[x, y, w, h]| {
        let middle = (x + w / 2, y + h / 2);
        let display = displays.iter().find(|display| {
            let (left, top) = display.position;
            let (width, height) = display.size;
            (left..left + width as i32).contains(&middle.0)
                && (top..top + height as i32).contains(&middle.1)
        })?;
        let id = display.id.clone()?;
        let to_points = |rect: [i32; 4]| {
            let scale = display.scale as f32;
            [
                (rect[0] - display.position.0) as f32 / scale,
                (rect[1] - display.position.1) as f32 / scale,
                rect[2] as f32 / scale,
                rect[3] as f32 / scale,
            ]
        };
        let ((left, top), (width, height)) = display.work_area();
        let (x, y) = beside(
            to_points([x, y, w, h]),
            to_points([left, top, width as i32, height as i32]),
        );
        Some((
            DisplayTarget::Id(id),
            OverlayPlacement::Rect {
                x,
                y,
                width: SIZE.0,
                height: SIZE.1,
            },
        ))
    });
    found.unwrap_or((
        DisplayTarget::UnderPointer,
        OverlayPlacement::AtPointer {
            offset: (-SIZE.0 / 2.0, GAP),
        },
    ))
}

/// Centres the panel on the icon and keeps it on the part of the screen that's free. A taskbar
/// isn't, so this puts the panel above, below or beside one, wherever it's docked.
fn beside(icon: [f32; 4], free: [f32; 4]) -> (f32, f32) {
    let along = |axis: usize, size: f32| {
        let first = free[axis] + GAP;
        let last = free[axis] + free[axis + 2] - size - GAP;
        (icon[axis] + (icon[axis + 2] - size) / 2.0)
            .min(last)
            .max(first)
    };
    (along(0, SIZE.0), along(1, SIZE.1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sits_beside_the_taskbar_on_every_edge() {
        let (w, h) = SIZE;
        for (edge, icon, free, expected) in [
            (
                "bottom",
                [1700.0, 1040.0, 24.0, 40.0],
                [0.0, 0.0, 1920.0, 1032.0],
                (1712.0 - w / 2.0 - 12.0, 1032.0 - h - GAP),
            ),
            (
                "top",
                [1000.0, 0.0, 24.0, 24.0],
                [0.0, 24.0, 1920.0, 1056.0],
                (1012.0 - w / 2.0, 24.0 + GAP),
            ),
            (
                "left",
                [10.0, 1000.0, 24.0, 24.0],
                [48.0, 0.0, 1872.0, 1080.0],
                (48.0 + GAP, 1080.0 - h - GAP),
            ),
            (
                "right",
                [1880.0, 1000.0, 24.0, 24.0],
                [0.0, 0.0, 1872.0, 1080.0],
                (1872.0 - w - GAP, 1080.0 - h - GAP),
            ),
        ] {
            let at = beside(icon, free);
            let expected = (expected.0.min(free[0] + free[2] - w - GAP), expected.1);
            assert_eq!(at, expected, "{edge}");
        }
    }

    #[test]
    fn the_click_that_hides_it_does_not_open_it_again() {
        let mut panel = Panel::new(|_, _, _| {});
        panel.open = true;
        panel.hide();
        panel.toggle(None);
        assert!(!panel.open);

        panel.hidden_at = Instant::now().checked_sub(SAME_CLICK);
        panel.toggle(None);
        assert!(panel.open);
        panel.toggle(None);
        assert!(!panel.open);
    }

    #[test]
    fn return_in_the_token_field_saves() {
        use rune::{Env, Runtime};
        use std::sync::Mutex;

        static SAVED: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());
        let mut panel = Panel::new(|url, token, _| SAVED.lock().unwrap().push((url, token)));
        panel.connect(OverlayHandle::disconnected());
        let env = Env {
            system_dark: false,
            scale: 1.0,
        };
        let mut runtime = Runtime::new(panel, view, SIZE, env);
        runtime.frame(0.0);
        for (field, typed) in [("url", "tokens.example.com"), ("token", "secret")] {
            let (x, y) = runtime.find(field).unwrap();
            runtime.pointer_down(x, y);
            runtime.pointer_up(x, y);
            runtime.frame(0.1);
            runtime.key(KeyEvent::from(Key::Text(typed.into())));
            runtime.frame(0.1);
        }
        runtime.key(KeyEvent::from(Key::Enter));
        runtime.frame(0.1);
        assert_eq!(
            *SAVED.lock().unwrap(),
            [("tokens.example.com".into(), "secret".into())]
        );
        assert_eq!(runtime.state.status, "Pushing…");
    }
}
