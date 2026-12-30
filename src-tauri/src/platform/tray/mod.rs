use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::state::AppState;

pub(crate) const TRAY_ID: &str = "tunnelde";

struct Labels {
    show: &'static str,
    settings: &'static str,
    updates: &'static str,
    about: &'static str,
    restart: &'static str,
    quit: &'static str,
}

fn labels(locale: &str) -> Labels {
    let t = |message| crate::platform::locale::text(locale, message);
    Labels {
        show: t("Show Tunnelde"),
        settings: t("Settings…"),
        updates: t("Check for Updates"),
        about: t("About Tunnelde"),
        restart: t("Restart Tunnelde…"),
        quit: t("Quit"),
    }
}

fn menu(app: &AppHandle, locale: &str) -> tauri::Result<Menu<tauri::Wry>> {
    let labels = labels(locale);
    Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "show", labels.show, true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "settings", labels.settings, true, None::<&str>)?,
            &MenuItem::with_id(app, "updates", labels.updates, true, None::<&str>)?,
            &MenuItem::with_id(app, "about", labels.about, true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "restart", labels.restart, true, None::<&str>)?,
            &MenuItem::with_id(app, "quit", labels.quit, true, None::<&str>)?,
        ],
    )
}

pub(super) fn built_in_icon() -> tauri::Result<tauri::image::Image<'static>> {
    #[cfg(target_os = "macos")]
    let icon_bytes: &[u8] = include_bytes!("../../../../assets/brand/trayTemplate@2x.png");
    #[cfg(not(target_os = "macos"))]
    let icon_bytes: &[u8] = include_bytes!("../../../../assets/brand/32x32.png");
    tauri::image::Image::from_bytes(icon_bytes)
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let locale = app.state::<AppState>().locale();
    let builder = TrayIconBuilder::with_id(TRAY_ID);
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(built_in_icon()?);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.icon(built_in_icon()?);

    builder
        .tooltip("Tunnelde")
        .menu(&menu(app, &locale)?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| handle_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::platform::window::show_main(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

/// Rebuilds the tray menu after the UI language changes.
pub fn set_language(app: &AppHandle, locale: &str) -> tauri::Result<()> {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_menu(Some(menu(app, locale)?))?;
    }
    Ok(())
}

fn handle_menu(app: &AppHandle, id: &str) {
    match id {
        "show" => crate::platform::window::show_main(app),
        "settings" => {
            crate::platform::background::navigate(app, "settings");
        }
        "about" => {
            crate::platform::background::navigate(app, "about");
        }
        "updates" => {
            crate::platform::background::navigate(app, "updates");
            crate::update::spawn_check(app.clone());
        }
        "restart" => {
            super::application_actions::request(app, super::application_actions::Action::Restart);
        }
        "quit" => {
            super::application_actions::request(app, super::application_actions::Action::Quit)
        }
        _ => {}
    }
}
