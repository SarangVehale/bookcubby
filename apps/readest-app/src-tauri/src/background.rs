//! Keep the app running with its window closed, so a computer that is sharing its
//! library with the person's other devices keeps doing so. On Windows the close
//! button hides the window and a tray icon (Open, Quit) stays. macOS already
//! keeps the app running when its window is closed. On Linux the runtime does not
//! offer a tray: the window is hidden, and opening the app again brings it back.
//! On Android the process stays after its window is closed while the device is
//! sharing.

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

    pub fn keeps_running() -> bool {
        KEEP_RUNNING.load(Ordering::SeqCst)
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

#[cfg(target_os = "linux")]
static LINUX_KEEP_RUNNING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

#[cfg(target_os = "linux")]
pub fn on_window_event<R: tauri::Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    use std::sync::atomic::Ordering;
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        if LINUX_KEEP_RUNNING.load(Ordering::SeqCst) && window.label() == "main" {
            api.prevent_close();
            let _ = window.hide();
        }
    }
}

/// Whether closing the main window only hides it. The page asks before it
/// destroys a window, which would get past the handlers above.
#[tauri::command]
pub fn hides_on_close() -> bool {
    #[cfg(target_os = "windows")]
    {
        imp::keeps_running()
    }
    #[cfg(target_os = "linux")]
    {
        LINUX_KEEP_RUNNING.load(std::sync::atomic::Ordering::SeqCst)
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        false
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchInfo {
    /// Started by the system at sign-in, so it should stay out of the way.
    at_login: bool,
    /// A Microsoft Store install, which the app cannot add to start-up itself.
    from_store: bool,
}

#[tauri::command]
pub fn launch_info() -> LaunchInfo {
    LaunchInfo {
        at_login: std::env::args().any(|arg| arg == "--minimized"),
        from_store: from_store(),
    }
}

pub fn from_store() -> bool {
    cfg!(windows)
        && std::env::current_exe()
            .is_ok_and(|path| path.to_string_lossy().contains("\\WindowsApps\\"))
}

#[cfg(target_os = "android")]
static ANDROID_SHARING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Android ends the whole process when the app's window is closed, for example
/// by swiping it out of recent apps. While sharing, stay alive so the person's
/// other devices can still sync (the foreground service holds the process).
/// When leaving for real, skip static destructors: running them while the
/// system's drawing threads are still alive crashes the app on the way out.
#[cfg(target_os = "android")]
pub fn on_run_event(event: &tauri::RunEvent) {
    use std::sync::atomic::Ordering;
    match event {
        tauri::RunEvent::ExitRequested {
            code: None, api, ..
        } if ANDROID_SHARING.load(Ordering::SeqCst) => api.prevent_exit(),
        // SAFETY: ends the process at once; nothing here runs afterwards.
        tauri::RunEvent::Exit => unsafe { libc::_exit(0) },
        _ => {}
    }
}

/// Switch on or off keeping the app running with its window closed. Windows,
/// Linux and Android act on it; macOS does so anyway.
#[tauri::command]
pub fn set_background_hosting<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    enabled: bool,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        imp::set(&app, enabled)
    }
    #[cfg(target_os = "android")]
    {
        let _ = app;
        ANDROID_SHARING.store(enabled, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        // Without a session bus a second launch cannot reach this one, and a
        // hidden window would be lost.
        #[cfg(feature = "cef")]
        let reachable = zbus::blocking::Connection::session().is_ok();
        #[cfg(not(feature = "cef"))]
        let reachable = true;
        LINUX_KEEP_RUNNING.store(enabled && reachable, std::sync::atomic::Ordering::SeqCst);
        if !enabled {
            if let Some(window) = tauri::Manager::get_webview_window(&app, "main") {
                let _ = window.show();
            }
        }
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "android")))]
    {
        let _ = (app, enabled);
        Ok(())
    }
}
