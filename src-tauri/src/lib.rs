mod api;
pub mod git;
pub mod paths;
pub mod git_rpc;
pub mod auth;
pub mod avatars;
pub mod history;
pub mod providers;
pub mod remote_url;
pub mod settings;

use tauri::{Emitter, WebviewUrl, WebviewWindowBuilder};

/// Node-style platform name, so the renderer keeps the values it used under Electron.
pub fn node_platform() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![api::api])
        .setup(|app| {
            git::set_auth_resolver(|repo, remote| Box::pin(auth::env_for_repo(repo, remote)));
            let handle = app.handle().clone();
            git::set_progress_sink(move |key, progress| {
                let _ = handle.emit("git-progress", serde_json::json!({ "key": key, "progress": progress }));
            });
            let init = format!("window.platform = {:?};", node_platform());
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Squidgit")
                .inner_size(1440.0, 900.0)
                .min_inner_size(960.0, 600.0)
                .initialization_script(&init)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Squidgit");
}
