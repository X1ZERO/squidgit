mod api;
pub mod auth;
pub mod avatars;
pub mod git;
pub mod git_rpc;
pub mod history;
pub mod paths;
pub mod providers;
pub mod remote_url;
pub mod settings;
mod updater;
mod window;

use tauri::Emitter;

/// Node-style platform name, so the renderer keeps the values it used under Electron.
pub fn node_platform() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

pub fn run() {
    // Apps launched from Finder get a minimal PATH; make Homebrew / MacPorts git visible.
    #[cfg(target_os = "macos")]
    {
        let path = std::env::var("PATH").unwrap_or_default();
        std::env::set_var("PATH", format!("/opt/homebrew/bin:/usr/local/bin:/opt/local/bin:{path}"));
    }
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![api::api, window::zoom])
        .on_menu_event(|app, e| window::on_menu(app, e.id().as_ref()));
    #[cfg(target_os = "macos")]
    {
        builder = builder.menu(window::menu);
    }
    builder
        .setup(|app| {
            git::set_auth_resolver(|repo, remote| Box::pin(auth::env_for_repo(repo, remote)));
            let handle = app.handle().clone();
            git::set_progress_sink(move |key, progress| {
                let _ = handle.emit("git-progress", serde_json::json!({ "key": key, "progress": progress }));
            });
            window::create(app.handle())?;
            updater::start(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Squidgit");
}
