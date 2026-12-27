//! A tray icon that pushes this machine's token usage to a Tokenware server.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod push;
mod toktrack;

use std::{
    sync::{Mutex, PoisonError},
    thread,
    time::Duration,
};

use chrono::Local;
use config::Config;
use tauri::{
    AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, Wry,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use toktrack::Toktrack;

const PUSH_EVERY: Duration = Duration::from_secs(10 * 60);
const TRAY: &str = "tray";
const SETTINGS: &str = "settings";

/// The menu's first line. The lock keeps pushes one at a time.
struct Status {
    line: MenuItem<Wry>,
    toktrack: Mutex<Toktrack>,
}

fn show_status(app: &AppHandle, text: &str) {
    let _ = app.state::<Status>().line.set_text(text);
    if let Some(tray) = app.tray_by_id(TRAY) {
        let _ = tray.set_tooltip(Some(format!("Tokenware: {text}")));
    }
}

/// Pushes with the saved settings, or returns None if there aren't any yet.
fn push_saved(app: &AppHandle) -> Option<Result<u64, String>> {
    let status = app.state::<Status>();
    let mut toktrack = status
        .toktrack
        .lock()
        .unwrap_or_else(PoisonError::into_inner);

    let mut push = || {
        let mut config = Config::load()?;
        let (Some(url), Some(token)) = (config.url.clone(), config.token.clone()) else {
            return Ok(None);
        };
        show_status(app, "Pushing…");
        let device = match &config.device {
            Some(device) => device.clone(),
            None => {
                let device = uuid::Uuid::new_v4().to_string();
                config.device = Some(device.clone());
                config.save()?;
                device
            }
        };
        push::push(&toktrack.path()?, &url, &token, &device).map(Some)
    };
    let result = push();
    show_status(
        app,
        &match &result {
            Ok(Some(_)) => format!("Last push {}", Local::now().format("%H:%M")),
            Ok(None) => "Not set up".into(),
            Err(error) => error.clone(),
        },
    );
    result.transpose()
}

fn open_settings(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(SETTINGS) {
        let _ = window.unminimize();
        let _ = window.set_focus();
        return;
    }
    // Building a window inside an event handler deadlocks on Windows.
    let app = app.clone();
    thread::spawn(move || {
        let window = WebviewWindowBuilder::new(&app, SETTINGS, WebviewUrl::default())
            .title("Tokenware")
            .inner_size(440.0, 344.0)
            .resizable(false)
            .maximizable(false)
            .center()
            .build();
        match window {
            Ok(window) => _ = window.set_focus(),
            Err(error) => show_status(&app, &format!("Can't open settings: {error}")),
        }
    });
}

#[tauri::command]
fn settings() -> Result<Config, String> {
    Config::load()
}

/// Saves the settings and tries them out. `async` keeps the push off the main thread.
#[tauri::command(async)]
fn save(app: AppHandle, url: &str, token: &str) -> Result<u64, String> {
    let url = config::parse_endpoint(url)?;
    let token = token.trim();
    if token.is_empty() {
        return Err("Enter your token".into());
    }
    let config = Config {
        url: Some(url),
        token: Some(token.into()),
        ..Config::load()?
    };
    config.save()?;
    push_saved(&app).unwrap_or_else(|| Err("The settings weren't saved".into()))
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            open_settings(app)
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .invoke_handler(tauri::generate_handler![settings, save])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let handle = app.handle().clone();
            let autostart = handle.autolaunch().is_enabled().unwrap_or(false);
            let line = MenuItem::new(app, "Not set up", false, None::<&str>)?;
            let login = CheckMenuItem::with_id(
                app,
                "login",
                "Start at login",
                true,
                autostart,
                None::<&str>,
            )?;
            let menu = Menu::with_items(
                app,
                &[
                    &line,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, "push", "Push now", true, None::<&str>)?,
                    &MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?,
                    &login,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
                ],
            )?;
            app.manage(Status {
                line,
                toktrack: Mutex::new(Toktrack::new(app.path().app_local_data_dir()?)),
            });

            TrayIconBuilder::with_id(TRAY)
                .icon(
                    app.default_window_icon()
                        .expect("the app has an icon")
                        .clone(),
                )
                .tooltip("Tokenware")
                .menu(&menu)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "push" => {
                        let app = app.clone();
                        thread::spawn(move || {
                            if push_saved(&app).is_none() {
                                open_settings(&app);
                            }
                        });
                    }
                    "settings" => open_settings(app),
                    "login" => {
                        // The tick has already changed by now.
                        let launch = app.autolaunch();
                        let on = login.is_checked().unwrap_or(false);
                        if let Err(error) = if on {
                            launch.enable()
                        } else {
                            launch.disable()
                        } {
                            let _ = login.set_checked(!on);
                            show_status(app, &format!("Can't change start at login: {error}"));
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;

            thread::spawn(move || {
                if push_saved(&handle).is_none() {
                    open_settings(&handle);
                }
                loop {
                    thread::sleep(PUSH_EVERY);
                    push_saved(&handle);
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Tokenware couldn't start")
        .run(|_, event| {
            // Closing the settings window leaves the tray icon running.
            if let RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                api.prevent_exit();
            }
        });
}
