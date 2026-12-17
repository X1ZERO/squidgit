//! One command serves the whole `Api` interface (src/shared/api.ts): the renderer sends the
//! method name and its positional arguments, as the Electron preload did.

use serde_json::{json, Value};
use tauri::AppHandle;

type Result<T> = std::result::Result<T, String>;

#[tauri::command]
pub async fn api(app: AppHandle, method: String, args: Vec<Value>) -> Result<Value> {
    dispatch(&app, &method, &args).await
}

/// Api methods that call the git layer with the same arguments (src/main/index.ts maps
/// them straight to git.ts too). The rest need settings, undo history or the window.
const GIT_PASS_THROUGH: &[&str] = &[
    "log", "commitDetails", "diff", "status", "branches", "remotes", "stashes", "tags",
    "fileHistory", "blame", "fileAt", "listFiles", "listTree", "readWorkingFile", "searchChanges",
    "stage", "unstage", "resolveConflict", "conflictFile", "saveResolution", "restartConflict",
    "submodules", "submoduleUpdate", "submoduleDiff", "applyPatch", "lastCommitMessage",
    "deleteRemoteBranch", "setUpstream", "abortOperation", "fetch", "push", "addRemote",
    "removeRemote", "renameRemote", "setRemoteUrl", "stashSave", "stashApply", "stashDrop",
    "createTag", "deleteTag", "pushTag", "worktrees", "removeWorktree", "lockWorktree",
    "pruneWorktrees",
];

async fn dispatch(app: &AppHandle, method: &str, args: &[Value]) -> Result<Value> {
    if GIT_PASS_THROUGH.contains(&method) {
        return crate::git_rpc::call(method, args).await.unwrap_or_else(|| Err(format!("{method}: no git function")));
    }
    match method {
        "platform" => Ok(json!(crate::node_platform())),
        "appInfo" => Ok(json!({
            "version": app.package_info().version.to_string(),
            "electron": format!("Tauri {}", tauri::VERSION),
            "platform": crate::node_platform(),
            "arch": node_arch(),
            "repoUrl": "https://github.com/X1ZERO/squidgit",
        })),
        _ => Err(format!("{method} is not ported to Tauri yet")),
    }
}

fn node_arch() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    }
}
