//! Auto-update from GitHub Releases.
//!
//! Tauri's updater downloads a release signed with the project's updater key and verifies
//! it before installing. Windows: runs the new NSIS installer. macOS: swaps the .app
//! bundle in place, which also works for builds without an Apple signature; where the app
//! can't replace itself (run from a disk image, translocated, read-only folder) users get
//! "Download" instead, which opens the release page.

use crate::api::REPO_URL;
use serde::Serialize;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Serialize, Clone, Debug)]
pub struct UpdateState {
    pub status: &'static str,
    /// running version
    pub current: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// "install" = downloads and restarts in place; "download" = opens the release page
    pub mode: &'static str,
}

struct Inner {
    state: UpdateState,
    /// the downloaded update, ready to install
    ready: Option<(Update, Vec<u8>)>,
}

static STATE: LazyLock<Mutex<Inner>> = LazyLock::new(|| {
    Mutex::new(Inner {
        state: UpdateState { status: "idle", current: String::new(), version: None, percent: None, error: None, mode: "install" },
        ready: None,
    })
});

fn lock() -> std::sync::MutexGuard<'static, Inner> {
    STATE.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn current() -> UpdateState {
    lock().state.clone()
}

fn set(app: &AppHandle, f: impl FnOnce(&mut UpdateState)) {
    let s = {
        let mut g = lock();
        f(&mut g.state);
        g.state.clone()
    };
    let _ = app.emit("update-state", s);
}

/// Where updates can come from: only installed release builds (not dev, not the Windows zip).
fn updatable() -> bool {
    if cfg!(debug_assertions) {
        return false;
    }
    if cfg!(windows) {
        return std::env::current_exe().map(|exe| installed_by_nsis(&exe)).unwrap_or(false);
    }
    cfg!(target_os = "macos")
}

/// Windows: was this copy put there by our installer (and not, say, copied out of a zip)?
/// The NSIS installer leaves uninstall.exe next to the app, wherever the user installed it.
fn installed_by_nsis(exe: &std::path::Path) -> bool {
    exe.parent().is_some_and(|dir| dir.join("uninstall.exe").is_file())
}

/// macOS: can this app replace its own bundle?
fn can_replace_self() -> bool {
    if !cfg!(target_os = "macos") {
        return true;
    }
    let exe = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let Some(i) = exe.find(".app/Contents/MacOS/") else { return false };
    let bundle = &exe[..i + 4];
    if bundle.starts_with("/Volumes/") || bundle.contains("/AppTranslocation/") {
        return false;
    }
    let parent = std::path::Path::new(bundle).parent().map(|p| p.to_path_buf()).unwrap_or_default();
    writable(&parent) && writable(std::path::Path::new(bundle))
}

fn writable(dir: &std::path::Path) -> bool {
    let probe = dir.join(format!(".squidgit-write-test-{}", std::process::id()));
    let ok = std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

pub fn start(app: &AppHandle) {
    let version = app.package_info().version.to_string();
    {
        let mut g = lock();
        g.state.current = version;
        if !updatable() {
            g.state.status = "disabled";
            return;
        }
        g.state.mode = if can_replace_self() { "install" } else { "download" };
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(8)).await;
        loop {
            if crate::settings::prefs().auto_update && current().status != "ready" {
                check(&app).await;
            }
            tokio::time::sleep(Duration::from_secs(4 * 60 * 60)).await;
        }
    });
}

fn friendly(e: &str) -> String {
    let l = e.to_lowercase();
    if l.contains("404") || l.contains("could not fetch a valid release json") {
        return "No published release found yet.".into();
    }
    if l.contains("dns") || l.contains("timed out") || l.contains("connection") {
        return "Couldn't reach GitHub. Check your connection or proxy.".into();
    }
    e.lines().next().unwrap_or("").chars().take(200).collect()
}

pub async fn check(app: &AppHandle) -> UpdateState {
    let s = current();
    if matches!(s.status, "disabled" | "downloading" | "ready" | "checking") {
        return s;
    }
    set(app, |s| {
        s.status = "checking";
        s.error = None;
    });
    let found = async {
        let updater = app.updater().map_err(|e| e.to_string())?;
        updater.check().await.map_err(|e| e.to_string())
    }
    .await;
    match found {
        Err(e) => set(app, |s| {
            s.status = "error";
            s.error = Some(friendly(&e));
        }),
        Ok(None) => set(app, |s| s.status = "none"),
        Ok(Some(update)) => {
            let version = update.version.clone();
            if current().mode == "download" {
                set(app, |s| {
                    s.status = "available";
                    s.version = Some(version);
                });
            } else {
                set(app, |s| {
                    s.status = "downloading";
                    s.version = Some(version);
                    s.percent = Some(0);
                });
                let mut got: u64 = 0;
                let progress_app = app.clone();
                let bytes = update
                    .download(
                        move |chunk, total| {
                            got += chunk as u64;
                            if let Some(t) = total.filter(|t| *t > 0) {
                                let pct = ((got * 100) / t).min(99) as u32;
                                if current().percent != Some(pct) {
                                    set(&progress_app, |s| s.percent = Some(pct));
                                }
                            }
                        },
                        || {},
                    )
                    .await;
                match bytes {
                    Ok(b) => {
                        lock().ready = Some((update, b));
                        set(app, |s| {
                            s.status = "ready";
                            s.percent = Some(100);
                        });
                    }
                    Err(e) => set(app, |s| {
                        s.status = "error";
                        s.error = Some(friendly(&e.to_string()));
                    }),
                }
            }
        }
    }
    current()
}

/// Restart into the downloaded update, or open the release page.
pub fn install(app: &AppHandle) -> Result<(), String> {
    let ready = lock().ready.take();
    if let Some((update, bytes)) = ready {
        // Windows: starts the installer and exits; macOS: swaps the bundle, then we restart
        update.install(bytes).map_err(|e| e.to_string())?;
        app.restart();
    }
    let url = match current().version {
        Some(v) => format!("{REPO_URL}/releases/tag/v{v}"),
        None => format!("{REPO_URL}/releases/latest"),
    };
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_installs_are_found_by_their_uninstaller() {
        // 2.0.0 looked for \Programs\ in the path, but the installer puts the app in
        // %LOCALAPPDATA%\Squidgit, so installed copies never checked for updates
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("squidgit.exe");
        std::fs::write(&exe, b"").unwrap();
        assert!(!installed_by_nsis(&exe), "a copy without the installer's uninstaller");
        std::fs::write(dir.path().join("uninstall.exe"), b"").unwrap();
        assert!(installed_by_nsis(&exe), "an installed copy");
    }
}
