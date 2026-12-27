//! A tray icon that pushes this machine's token usage to a Tokenware server.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod icon;
mod panel;
mod push;
mod toktrack;

use std::{
    sync::{LazyLock, Mutex, OnceLock, PoisonError},
    thread,
    time::Duration,
};

use chrono::Local;
use config::Config;
use panel::Panel;
use rune::{App, AppSpec, LoginItemStatus, OverlayHandle, Tray, TrayEvent, TrayItem, TraySpec, el};
use toktrack::Toktrack;

/// Also in rune.toml, and what the installer registers the app as.
const ID: &str = "re.vibewa.tokenware";
const PUSH_EVERY: Duration = Duration::from_secs(10 * 60);

static TRAY: OnceLock<Tray> = OnceLock::new();
static MENU: Mutex<Menu> = Mutex::new(Menu {
    status: String::new(),
    login: false,
    monochrome: false,
});
/// The lock keeps pushes one at a time. Without a data folder there's no home folder
/// either, so the settings can't be read and nothing gets this far.
static TOKTRACK: LazyLock<Mutex<Toktrack>> = LazyLock::new(|| {
    Mutex::new(Toktrack::new(
        dirs::data_local_dir().unwrap_or_default().join(ID),
    ))
});

/// What changes in the tray icon's menu.
struct Menu {
    status: String,
    login: bool,
    monochrome: bool,
}

impl Menu {
    fn items(&self) -> Vec<TrayItem> {
        let mut items = vec![
            TrayItem::Action {
                id: "status".into(),
                label: self.status.clone(),
                enabled: false,
            },
            TrayItem::Separator,
            TrayItem::action("push", "Push now"),
        ];
        // Some Linux trays open this menu on every click, so the panel needs a way in from here.
        if cfg!(target_os = "linux") {
            items.push(TrayItem::action("settings", "Settings…"));
        }
        items.extend([
            TrayItem::check("login", "Start at login", self.login),
            TrayItem::check("monochrome", "Use monochrome icon", self.monochrome),
            TrayItem::Separator,
            TrayItem::action("quit", "Quit"),
        ]);
        items
    }
}

fn update_menu(change: impl FnOnce(&mut Menu)) {
    let mut menu = MENU.lock().unwrap_or_else(PoisonError::into_inner);
    change(&mut menu);
    if let Some(tray) = TRAY.get() {
        tray.set_menu(menu.items());
        tray.set_tooltip(format!("Tokenware: {}", menu.status));
    }
}

fn show_status(text: &str) {
    update_menu(|menu| menu.status = text.into());
}

/// Pushes with the saved settings, or returns None if there aren't any yet.
fn push_saved() -> Option<Result<u64, String>> {
    let mut toktrack = TOKTRACK.lock().unwrap_or_else(PoisonError::into_inner);

    let mut push = || {
        let config = Config::load()?;
        let (Some(url), Some(token)) = (config.url.clone(), config.token.clone()) else {
            return Ok(None);
        };
        show_status("Pushing…");
        let device = match &config.device {
            Some(device) => device.clone(),
            None => {
                let device = uuid::Uuid::new_v4().to_string();
                Config::update(|config| config.device = Some(device.clone()))?;
                device
            }
        };
        push::push(&toktrack.path()?, &url, &token, &device).map(Some)
    };
    let result = push();
    show_status(&match &result {
        Ok(Some(_)) => format!("Last push {}", Local::now().format("%H:%M")),
        Ok(None) => "Not set up".into(),
        Err(error) => error.clone(),
    });
    result.transpose()
}

/// Saves the settings and tries them out.
fn save(url: &str, token: &str) -> Result<u64, String> {
    let url = config::parse_endpoint(url)?;
    let token = token.trim();
    if token.is_empty() {
        return Err("Enter your token".into());
    }
    Config::update(|config| {
        config.url = Some(url);
        config.token = Some(token.into());
    })?;
    push_saved().unwrap_or_else(|| Err("The settings weren't saved".into()))
}

fn save_from_panel(url: String, token: String, panel: OverlayHandle<Panel>) {
    thread::spawn(move || {
        let result = save(&url, &token);
        panel.update(move |panel, _| panel.saved(result));
    });
}

fn toggle_login() {
    let on = !rune::login_item_status().is_enabled();
    let result = rune::set_login_item(on);
    let login = rune::login_item_status();
    update_menu(|menu| menu.login = login.is_enabled());
    match result {
        Err(error) => show_status(&format!("Can't change start at login: {error}")),
        Ok(LoginItemStatus::RequiresApproval) => {
            show_status("Allow Tokenware to start at login in your system's settings");
        }
        Ok(_) => {}
    }
}

fn toggle_monochrome() {
    let config = match Config::update(|config| config.monochrome = !config.monochrome) {
        Ok(config) => config,
        Err(error) => return show_status(&error),
    };
    if let Some(tray) = TRAY.get()
        && let Err(error) = tray.set_icon(icon::tray(config.monochrome))
    {
        return show_status(&format!("Can't change the icon: {error}"));
    }
    update_menu(|menu| menu.monochrome = config.monochrome);
}

fn main() {
    // The installer is this exe too, and so is the uninstaller.
    #[cfg(windows)]
    rune_update::win_install::cli::run_if_asked_with_product(
        || {
            let spec = rune_update::win_install::ProductSpec::new(
                "Tokenware",
                ID,
                "tokenware.exe",
                env!("CARGO_PKG_VERSION"),
            );
            // It would otherwise register tokenware:// links.
            Some(spec.with_scheme(""))
        },
        || None,
    );
    rune::set_app_id(ID);
    let headless = rune::is_headless();
    if !headless && !rune::single_instance(ID) {
        return;
    }

    // The app has no window of its own, only the panel.
    let mut app = App::new(AppSpec::<()> {
        fonts: &[include_bytes!("../ui/jersey-10.woff2")],
        ..AppSpec::new("Tokenware", panel::SIZE, || (), |_, _| el())
    })
    .windowless()
    .accessory()
    // Starting the app again changes nothing: only the icon opens the panel.
    .on_reopen(|_, _, _| true);
    let panel = app.overlay(panel::spec(), Panel::new(save_from_panel));
    let handle = panel.clone();
    panel.update(move |panel, _| panel.connect(handle));

    if !headless {
        start_tray(app.handle(), panel);
        thread::spawn(|| {
            let login = rune::login_item_status().is_enabled();
            update_menu(|menu| menu.login = login);
            loop {
                push_saved();
                thread::sleep(PUSH_EVERY);
            }
        });
    }
    app.run();
}

fn start_tray(app: rune::AppHandle<()>, panel: OverlayHandle<Panel>) {
    // An unreadable file shows up in the menu when the first push fails.
    let monochrome = Config::load().is_ok_and(|config| config.monochrome);
    update_menu(|menu| menu.monochrome = monochrome);
    let open = move || {
        let icon = TRAY.get().and_then(Tray::rect);
        panel.update(move |panel, _| panel.toggle(icon));
    };
    let tray = Tray::new(
        TraySpec::new(ID, "Tokenware", icon::tray(monochrome)).tooltip("Tokenware"),
        move |event| match event {
            TrayEvent::Activate { .. } => open(),
            TrayEvent::Menu(id) => match id.as_str() {
                "push" => _ = thread::spawn(push_saved),
                "settings" => open(),
                "login" => _ = thread::spawn(toggle_login),
                "monochrome" => _ = thread::spawn(toggle_monochrome),
                "quit" => app.quit(),
                _ => {}
            },
            _ => {}
        },
    )
    .expect("Tokenware needs a tray");
    let _ = TRAY.set(tray);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_menu_shows_the_status_and_ticks_what_is_on() {
        let items = Menu {
            status: "Last push 14:20".into(),
            login: false,
            monochrome: true,
        }
        .items();
        assert_eq!(
            items[0],
            TrayItem::Action {
                id: "status".into(),
                label: "Last push 14:20".into(),
                enabled: false,
            }
        );
        assert!(items.contains(&TrayItem::check("login", "Start at login", false)));
        assert!(items.contains(&TrayItem::check("monochrome", "Use monochrome icon", true)));
        assert_eq!(items.last(), Some(&TrayItem::action("quit", "Quit")));
    }
}
