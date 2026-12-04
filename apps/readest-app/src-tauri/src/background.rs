//! Keep the app running with its window closed, so a computer that is sharing its
//! library with the person's other devices keeps doing so. On Windows the close
//! button hides the window and a tray icon (Open, Quit) stays. macOS already
//! keeps the app running when its window is closed. On Linux the runtime does not
//! offer a tray, so closing the window quits as before.

#[cfg(target_os = "windows")]
mod imp {
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri::menu::{MenuBuilder, MenuItemBuilder};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::{AppHandle, Manager, Runtime, Window, WindowEvent};

    static KEEP_RUNNING: AtomicBool = AtomicBool::new(false);
    const TRAY_ID: &str = "library-host";

    fn show_main<R: Runtime>(app: &AppHandle<R>) {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }

    fn build_tray<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
        let open = MenuItemBuilder::with_id("open", "Open BookCubby")
            .build(app)
            .map_err(|e| e.to_string())?;
        let quit = MenuItemBuilder::with_id("quit", "Quit (stop sharing)")
            .build(app)
            .map_err(|e| e.to_string())?;
        let menu = MenuBuilder::new(app)
            .items(&[&open, &quit])
            .build()
            .map_err(|e| e.to_string())?;
        let mut builder = TrayIconBuilder::with_id(TRAY_ID)
            .menu(&menu)
            .tooltip("BookCubby is sharing your library")
            .on_menu_event(|app, event| match event.id().as_ref() {
                "open" => show_main(app),
                "quit" => {
                    KEEP_RUNNING.store(false, Ordering::SeqCst);
                    app.exit(0);
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_main(tray.app_handle());
                }
            });
        if let Some(icon) = app.default_window_icon() {
            builder = builder.icon(icon.clone());
        }
        builder.build(app).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
        KEEP_RUNNING.store(enabled, Ordering::SeqCst);
        if enabled {
            if app.tray_by_id(TRAY_ID).is_none() {
                build_tray(app)?;
            }
        } else {
            let _ = app.remove_tray_by_id(TRAY_ID);
            // A window hidden while sharing was on must not stay out of reach.
            show_main(app);
        }
        Ok(())
    }

    pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
        if let WindowEvent::CloseRequested { api, .. } = event {
            if KEEP_RUNNING.load(Ordering::SeqCst) && window.label() == "main" {
                api.prevent_close();
                let _ = window.hide();
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub use imp::on_window_event;

/// Switch on or off keeping the app running with its window closed. Only Windows
/// acts on it; elsewhere it does nothing.
#[tauri::command]
pub fn set_background_hosting<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    enabled: bool,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        imp::set(&app, enabled)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, enabled);
        Ok(())
    }
}
