//! The main window, the macOS menu, zoom and the macOS window buttons
//! (port of the window parts of src/main/index.ts).

use crate::settings;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const ZOOM_MIN: f64 = -3.0;
const ZOOM_MAX: f64 = 4.0;
const ZOOM_STEP: f64 = 0.5;

/// Where the macOS buttons sit, in points from the top-left of the content (src/shared/trafficLights.ts).
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHTS: (f64, f64) = (16.0, 19.0);
/// The corner that reveals them: the buttons (about 52 x 14 points) plus room around.
#[cfg(target_os = "macos")]
const REVEAL_ZONE: (f64, f64) = (96.0, 52.0);

/// Zoom level (Electron's scale: 0 = 100%, each step is about 20%) → webview scale factor.
fn scale(level: f64) -> f64 {
    1.2f64.powf(level)
}

fn percent(level: f64) -> u32 {
    (scale(level) * 100.0).round() as u32
}

pub fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let prefs = settings::prefs();
    let mut init = format!("window.platform = {:?};", crate::node_platform());
    if crate::api::e2e() {
        // app tests read window.__errors at the end: every uncaught error from page load on
        init.push_str(
            "window.__errors = []; \
             addEventListener('error', (e) => window.__errors.push(String(e.message))); \
             addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason && e.reason.message || e.reason)));",
        );
    }
    let dark = prefs.theme == "dark";
    let bg = if dark { tauri::window::Color(0x1c, 0x1a, 0x2e, 0xff) } else { tauri::window::Color(0xfb, 0xf8, 0xff, 0xff) };
    #[allow(unused_mut)]
    let mut b = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Squidgit")
        .inner_size(1440.0, 900.0)
        .min_inner_size(960.0, 600.0)
        .background_color(bg)
        .initialization_script(&init)
        // Tauri's file-drop handler swallows the page's own drag and drop on Windows, so
        // tabs couldn't be reordered and branches couldn't be dropped onto each other.
        // Squidgit doesn't take files dropped from outside, so it's off everywhere.
        .disable_drag_drop_handler();
    #[cfg(target_os = "macos")]
    {
        b = b
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(TRAFFIC_LIGHTS.0, TRAFFIC_LIGHTS.1));
    }
    let win = b.build()?;
    let _ = win.set_zoom(scale(prefs.zoom));
    #[cfg(target_os = "macos")]
    reveal_traffic_lights_on_hover(win.clone());
    Ok(win)
}

/// Ctrl/Cmd + '+' / '-' / '0' and Ctrl+wheel, sent by the renderer (tauriBridge.ts).
#[tauri::command]
pub fn zoom(app: AppHandle, action: String) -> Result<u32, String> {
    let cur = settings::prefs().zoom;
    let target = match action.as_str() {
        "reset" => 0.0,
        "in" => cur + ZOOM_STEP,
        "out" => cur - ZOOM_STEP,
        other => return Err(format!("Unknown zoom action: {other}")),
    };
    let z = ((target * 2.0).round() / 2.0).clamp(ZOOM_MIN, ZOOM_MAX);
    if let Some(w) = app.get_webview_window("main") {
        w.set_zoom(scale(z)).map_err(|e| e.to_string())?;
    }
    let mut patch = serde_json::Map::new();
    patch.insert("zoom".into(), serde_json::json!(z));
    settings::set_prefs(patch)?;
    let p = percent(z);
    let _ = app.emit("zoom-changed", p);
    Ok(p)
}

/// macOS: our own shortcuts use Cmd+W (close tab), +T (new tab) and +R (refresh), so the
/// menu leaves them alone. Zoom items carry no shortcut: the renderer handles the keys by
/// physical key code, which works with any keyboard layout.
#[cfg(target_os = "macos")]
pub fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let app_menu = SubmenuBuilder::new(app, "Squidgit")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all().build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&MenuItemBuilder::with_id("zoom-reset", "Actual Size").build(app)?)
        .item(&MenuItemBuilder::with_id("zoom-in", "Zoom In").build(app)?)
        .item(&MenuItemBuilder::with_id("zoom-out", "Zoom Out").build(app)?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().maximize().build()?;
    MenuBuilder::new(app).items(&[&app_menu, &edit, &view, &window]).build()
}

pub fn on_menu(app: &AppHandle, id: &str) {
    let action = match id {
        "zoom-reset" => "reset",
        "zoom-in" => "in",
        "zoom-out" => "out",
        _ => return,
    };
    let _ = zoom(app.clone(), action.into());
}

/// macOS: hide the close / minimize / zoom buttons until the pointer reaches the top-left
/// corner, so they don't push the logo and tabs aside. The pointer position is polled
/// because the page gets no mouse events while the pointer is over the native buttons.
#[cfg(target_os = "macos")]
fn reveal_traffic_lights_on_hover(win: WebviewWindow) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    let shown = Arc::new(AtomicBool::new(true));
    let set = move |w: &WebviewWindow, show: bool, shown: &AtomicBool| {
        if shown.swap(show, Ordering::Relaxed) == show {
            return;
        }
        let w2 = w.clone();
        let _ = w.run_on_main_thread(move || set_buttons_hidden(&w2, !show));
    };
    set(&win, false, &shown);
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
            let Ok(visible) = win.is_visible() else { break }; // window closed
            // full screen has its own buttons in the menu bar that slides down
            if win.is_fullscreen().unwrap_or(false) {
                set(&win, true, &shown);
                continue;
            }
            let (Ok(cursor), Ok(pos), Ok(sf)) = (win.cursor_position(), win.inner_position(), win.scale_factor()) else { continue };
            let x = (cursor.x - pos.x as f64) / sf;
            let y = (cursor.y - pos.y as f64) / sf;
            let inside = x >= 0.0 && y >= 0.0 && x < REVEAL_ZONE.0 && y < REVEAL_ZONE.1;
            set(&win, visible && inside, &shown);
        }
    });
}

#[cfg(target_os = "macos")]
fn set_buttons_hidden(win: &WebviewWindow, hidden: bool) {
    use objc2_app_kit::{NSWindow, NSWindowButton};
    let Ok(ptr) = win.ns_window() else { return };
    // SAFETY: ns_window() is the live NSWindow of this webview window; we are on the main thread.
    let ns: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
    for b in [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton] {
        if let Some(button) = ns.standardWindowButton(b) {
            button.setHidden(hidden);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zoom_percent_matches_electron() {
        // src/shared/zoomKeys.ts: Math.round(1.2 ** level * 100)
        assert_eq!(percent(0.0), 100);
        assert_eq!(percent(1.0), 120);
        assert_eq!(percent(-3.0), 58);
        assert_eq!(percent(4.0), 207);
    }
}
